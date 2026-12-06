"""Backoffice: item cost sheet and profit per booking.

A booking's profit is worked out from the items on the cost sheet. Its package
counts when the package name equals an item name for the booking's duration
(1 hr, 1.5 hr...), falling back to an "any duration" row. Older bookings saved no
duration; for those the row whose price equals the charged package price is
used (BASIC at ₹999 is the 1 hr rate). Each add-on line counts
when its text starts with an item name ("Fog Entry - ₹750" matches "Fog Entry").
Lines like "Extra guests: 3 × ₹100" count 3 times. Anything not on the sheet
adds no profit and is listed as unmatched so it can be added.

Discounts: a line's charged price can be changed per booking (Fog Entry ₹750 ->
₹600). The item's cost (price - profit) stays the same, so the whole discount
comes out of the profit: BASIC ₹999 with ₹500 profit costs ₹499; sold for ₹899
it earns ₹400, sold for ₹100 it loses ₹399.

Discounts change the booking itself: its line price and payment_total drop to
the discounted amount, so the dashboard and booking pages show the same figure.
BackofficeLineOverride remembers the original price so the discount can be shown
and undone. If the booking is later edited elsewhere (the line's text or price
no longer match), the override is ignored and the booking's prices are used.
"""
import re
from datetime import date, datetime, timezone

from sqlalchemy.orm import Session

from db.models.sqlalchemy_models import BackofficeExpense, BackofficeItem, BackofficeLineOverride, Booking, Customer, Packages
from services.booking_status_service import is_active
from utils.db_utils import get_user_by_username

QTY_RE = re.compile(r"(\d+)\s*[×x]", re.IGNORECASE)


def profit_percent(profit: float, amount: float) -> float:
    return round(profit / amount * 100, 2) if amount else 0.0


def item_to_dict(item: BackofficeItem) -> dict:
    return {
        "item_id": item.item_id,
        "name": item.name,
        "duration": item.duration,
        "price": item.price,
        "profit": item.profit,
        "profit_percent": profit_percent(item.profit, item.price),
    }


def list_items(db: Session) -> list[dict]:
    items = db.query(BackofficeItem).order_by(BackofficeItem.name, BackofficeItem.duration).all()
    return [item_to_dict(i) for i in items]


def _check_unique(db: Session, name: str, duration: str | None, exclude_id: int | None = None) -> None:
    q = db.query(BackofficeItem).filter(BackofficeItem.name.ilike(name))
    q = q.filter(BackofficeItem.duration.is_(None) if duration is None else BackofficeItem.duration == duration)
    if exclude_id is not None:
        q = q.filter(BackofficeItem.item_id != exclude_id)
    if q.first():
        when = f" for {duration}" if duration else " for any duration"
        raise ValueError(f'"{name}"{when} already exists.')


def add_item(db: Session, name: str, duration: str | None, price: float, profit: float) -> dict:
    _check_unique(db, name, duration)
    item = BackofficeItem(name=name, duration=duration, price=price, profit=profit)
    db.add(item)
    db.commit()
    db.refresh(item)
    return item_to_dict(item)


def update_item(db: Session, item_id: int, name: str, duration: str | None, price: float, profit: float) -> dict | None:
    item = db.get(BackofficeItem, item_id)
    if not item:
        return None
    _check_unique(db, name, duration, exclude_id=item_id)
    item.name, item.duration, item.price, item.profit = name, duration, price, profit
    db.commit()
    db.refresh(item)
    return item_to_dict(item)


def delete_item(db: Session, item_id: int) -> bool:
    item = db.get(BackofficeItem, item_id)
    if not item:
        return False
    db.delete(item)
    db.commit()
    return True


def _match_package(package_name: str, duration: str | None, charged: float | None,
                   items: list[BackofficeItem]) -> BackofficeItem | None:
    """Cost-sheet row for a booked package (see module docstring for the order)."""
    n = package_name.strip().lower()
    rows = [i for i in items if i.name.strip().lower() == n]
    if duration:
        exact = next((i for i in rows if i.duration == duration), None)
        if exact:
            return exact
    elif charged is not None:
        by_price = next((i for i in rows if i.duration and i.price == charged), None)
        if by_price:
            return by_price
    return next((i for i in rows if i.duration is None), None)


def _match(text: str, items: list[BackofficeItem]) -> BackofficeItem | None:
    """Longest item name the text starts with, so "Fog Entry XL" beats "Fog Entry"."""
    t = (text or "").strip().lower()
    best = None
    for item in items:
        if item.duration:  # add-ons are priced the same whatever the duration
            continue
        n = item.name.strip().lower()
        if n and t.startswith(n) and (best is None or len(n) > len(best.name.strip())):
            best = item
    return best


def _booking_lines(booking: Booking, package: Packages | None) -> list[tuple[str, str, float]]:
    """(line_key, description, listed price) for each line a booking can have."""
    out = []
    if package:
        charged = booking.package_price if booking.package_price is not None else package.price
        out.append(("package", package.package_name, float(charged or 0.0)))
    for idx, line in enumerate(booking.additional_items or []):
        desc = (line or {}).get("description", "")
        if desc:
            out.append((f"addon:{idx}", desc, float((line or {}).get("price") or 0.0)))
    return out


def _is_live(ov: BackofficeLineOverride | None, desc: str, current: float) -> bool:
    """The override still describes the booking (not edited elsewhere since)."""
    return (ov is not None and ov.listed is not None
            and ov.description == desc and ov.charged == current)


def _set_line_price(booking: Booking, line_key: str, current: float, price: float) -> None:
    """Change one line's price on the booking and move payment_total by the same amount."""
    if line_key == "package":
        booking.package_price = float(price)
    else:
        idx = int(line_key.split(":")[1])
        items = [dict(i or {}) for i in (booking.additional_items or [])]
        items[idx]["price"] = float(price)
        booking.additional_items = items  # new list so SQLAlchemy saves the JSON
    booking.payment_total = round((booking.payment_total or 0.0) + (price - current), 2)


def _touch(db: Session, booking: Booking, username: str | None) -> None:
    booking.updated_at = datetime.now(timezone.utc)
    user = get_user_by_username(username, db) if username else None
    if user:
        booking.updated_by = user.id


def _find_line(db: Session, booking_id: int, line_key: str) -> tuple[Booking, tuple[str, str, float]]:
    booking = db.get(Booking, booking_id)
    if not booking:
        raise LookupError("Booking not found.")
    package = db.get(Packages, booking.package_id) if booking.package_id else None
    line = next((l for l in _booking_lines(booking, package) if l[0] == line_key), None)
    if not line:
        raise LookupError("That line isn't on this booking any more. Refresh and try again.")
    return booking, line


def set_line_override(db: Session, booking_id: int, line_key: str, charged: float,
                      username: str | None = None) -> None:
    """Discount one line: the booking's price and total change, the original is remembered."""
    booking, (_, desc, current) = _find_line(db, booking_id, line_key)
    ov = db.query(BackofficeLineOverride).filter_by(booking_id=booking_id, line_key=line_key).first()
    if ov and not _is_live(ov, desc, current):
        # Booking was edited elsewhere since: its current price is the new starting point.
        db.delete(ov)
        db.flush()
        ov = None
    listed = ov.listed if ov else current

    _set_line_price(booking, line_key, current, charged)
    if charged == listed:
        # Back to the original price: nothing to remember.
        if ov:
            db.delete(ov)
    elif ov:
        ov.charged = charged
    else:
        db.add(BackofficeLineOverride(booking_id=booking_id, line_key=line_key,
                                      description=desc, charged=charged, listed=listed))
    _touch(db, booking, username)
    db.commit()


def clear_line_override(db: Session, booking_id: int, line_key: str, username: str | None = None) -> bool:
    """Undo a discount: the booking goes back to the original price."""
    ov = db.query(BackofficeLineOverride).filter_by(booking_id=booking_id, line_key=line_key).first()
    if not ov:
        return False
    try:
        booking, (_, desc, current) = _find_line(db, booking_id, line_key)
    except LookupError:
        booking = None
    if booking and _is_live(ov, desc, current):
        _set_line_price(booking, line_key, current, ov.listed)
        _touch(db, booking, username)
    db.delete(ov)
    db.commit()
    return True


def _totals(bookings: list[dict]) -> dict:
    amount = round(sum(b["amount"] for b in bookings), 2)
    profit = round(sum(b["profit"] for b in bookings), 2)
    return {
        "bookings": len(bookings),
        "amount": amount,
        "profit": profit,
        "profit_percent": profit_percent(profit, amount),
    }


def _all_bookings(db: Session) -> list[dict]:
    """Every active booking with its amount, profit and per-line breakdown, newest first."""
    items = db.query(BackofficeItem).all()
    overrides = {(o.booking_id, o.line_key): o for o in db.query(BackofficeLineOverride).all()}
    rows = (
        db.query(Booking, Customer, Packages)
        .outerjoin(Customer, Booking.customer_id == Customer.customer_id)
        .outerjoin(Packages, Booking.package_id == Packages.package_id)
        .order_by(Booking.event_date.desc(), Booking.booking_id.desc())
        .all()
    )

    bookings = []
    for booking, customer, package in rows:
        if not is_active(booking.status):
            continue
        # One line per thing sold, so the booking can be opened to see where the profit comes from.
        lines = []
        for key, desc, listed in _booking_lines(booking, package):
            if key == "package":
                item = _match_package(package.package_name, booking.duration, booking.package_price, items)
                qty = 1
                matched = f"{item.name} ({item.duration})" if item and item.duration else item.name if item else None
            else:
                item = _match(desc, items)
                m = QTY_RE.search(desc)
                qty = int(m.group(1)) if m else 1
                matched = item.name if item else None

            # The booking already holds the discounted price; the override gives the original.
            ov = overrides.get((booking.booking_id, key))
            discounted = _is_live(ov, desc, listed)
            charged = listed
            if discounted:
                listed = ov.listed
            if not item:
                line_profit = 0.0
            elif discounted:
                # Cost is fixed, so the discount comes straight off the profit (can go negative).
                line_profit = charged - (item.price - item.profit) * qty
            else:
                line_profit = item.profit * qty

            lines.append({
                "line_key": key,
                "kind": key.split(":")[0],
                "label": desc,
                "detail": (booking.duration or "no duration saved") if key == "package" else None,
                "matched_item": matched,
                "quantity": qty,
                "listed_amount": listed,
                "amount": charged,
                "discounted": discounted,
                "profit": line_profit,
            })

        for ln in lines:
            ln["profit"] = round(ln["profit"], 2)
            ln["profit_percent"] = profit_percent(ln["profit"], ln["amount"])
        profit = sum(ln["profit"] for ln in lines)
        unmatched = [
            f"Package: {ln['label']} ({ln['detail']})" if ln["kind"] == "package" else ln["label"]
            for ln in lines if ln["matched_item"] is None
        ]

        # payment_total already has the discounts taken off.
        discount = sum(ln["listed_amount"] - ln["amount"] for ln in lines)
        amount = round(booking.payment_total or 0.0, 2)
        listed_total = round(amount + discount, 2)
        bookings.append({
            "booking_id": booking.booking_id,
            "customer_name": booking.celebrant_name or (customer.name if customer else ""),
            "event_date": booking.event_date.isoformat() if booking.event_date else None,
            "status": booking.status,
            "package_name": package.package_name if package else None,
            "duration": booking.duration,
            "amount": amount,
            "listed_amount": listed_total,
            "discount": round(discount, 2),
            "paid": booking.payment_paid or 0.0,
            "profit": round(profit, 2),
            "profit_percent": profit_percent(profit, amount),
            "unmatched_items": unmatched,
            "lines": lines,
        })

    return bookings


def booking_profits(db: Session, month: str | None = None) -> dict:
    """Profit per active booking for one month ("YYYY-MM"), plus overall totals.

    With no month given, the current month is used. Only that month's bookings
    are returned; "overall" covers every active booking.
    """
    bookings = _all_bookings(db)
    if not month:
        month = date.today().strftime("%Y-%m")

    # Months that have bookings, newest first, for the month picker.
    counts: dict[str, int] = {}
    for b in bookings:
        if b["event_date"]:
            counts[b["event_date"][:7]] = counts.get(b["event_date"][:7], 0) + 1
    counts.setdefault(month, 0)
    months = [{"month": m, "bookings": n} for m, n in sorted(counts.items(), reverse=True)]

    in_month = [b for b in bookings if (b["event_date"] or "").startswith(month)]
    return {
        "month": month,
        "months": months,
        "bookings": in_month,
        "month_totals": _totals(in_month),
        "overall_totals": _totals(bookings),
    }


# ---- Expenses ---------------------------------------------------------------
# Fixed expenses (rent...) count in every month from start_month through end_month
# (NULL = ongoing); one-off expenses count only in start_month. Net profit for a
# month = profit from that month's bookings - that month's expenses.

FIXED, ONE_OFF = "fixed", "one_off"


def _this_month() -> str:
    return date.today().strftime("%Y-%m")


def expense_to_dict(e: BackofficeExpense) -> dict:
    return {
        "expense_id": e.expense_id,
        "name": e.name,
        "amount": e.amount,
        "kind": e.kind,
        "start_month": e.start_month,
        "end_month": e.end_month,
    }


def _applies(e: BackofficeExpense, month: str) -> bool:
    if e.kind == ONE_OFF:
        return e.start_month == month
    return e.start_month <= month and (e.end_month is None or month <= e.end_month)


def _check_expense(kind: str, start_month: str, end_month: str | None) -> None:
    if kind not in (FIXED, ONE_OFF):
        raise ValueError("Type must be fixed or one-off.")
    if end_month and end_month < start_month:
        raise ValueError("The end month can't be before the start month.")


def add_expense(db: Session, name: str, amount: float, kind: str, start_month: str,
                end_month: str | None) -> dict:
    _check_expense(kind, start_month, end_month)
    e = BackofficeExpense(name=name, amount=amount, kind=kind, start_month=start_month,
                          end_month=end_month if kind == FIXED else None)
    db.add(e)
    db.commit()
    db.refresh(e)
    return expense_to_dict(e)


def update_expense(db: Session, expense_id: int, name: str, amount: float, kind: str,
                   start_month: str, end_month: str | None) -> dict | None:
    e = db.get(BackofficeExpense, expense_id)
    if not e:
        return None
    _check_expense(kind, start_month, end_month)
    e.name, e.amount, e.kind, e.start_month = name, amount, kind, start_month
    e.end_month = end_month if kind == FIXED else None
    db.commit()
    db.refresh(e)
    return expense_to_dict(e)


def delete_expense(db: Session, expense_id: int) -> bool:
    e = db.get(BackofficeExpense, expense_id)
    if not e:
        return False
    db.delete(e)
    db.commit()
    return True


def _month_range(first: str, last: str) -> list[str]:
    y, m = map(int, first.split("-"))
    out = []
    while f"{y:04d}-{m:02d}" <= last:
        out.append(f"{y:04d}-{m:02d}")
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


def finance(db: Session, month: str | None = None) -> dict:
    """One month's revenue, booking profit, expenses and net profit, plus a row per month.

    The month table has every month with a booking or an expense (fixed costs
    show in months with no bookings too), newest first.
    """
    month = month or _this_month()
    bookings = _all_bookings(db)
    expenses = db.query(BackofficeExpense).order_by(BackofficeExpense.kind, BackofficeExpense.name).all()

    by_month: dict[str, list[dict]] = {}
    for b in bookings:
        if b["event_date"]:
            by_month.setdefault(b["event_date"][:7], []).append(b)

    # Months with bookings, plus every month a fixed expense covers (up to the later of
    # this month and the last booked month), so rent shows in months with no bookings.
    last = max(list(by_month) + [month, _this_month()])
    wanted = set(by_month) | {month, _this_month()}
    for e in expenses:
        if e.kind == ONE_OFF:
            wanted.add(e.start_month)
        elif e.start_month <= last:
            wanted.update(_month_range(e.start_month, min(e.end_month or last, last)))
    months = sorted(wanted)

    def row(m: str) -> dict:
        t = _totals(by_month.get(m, []))
        fixed = round(sum(e.amount for e in expenses if e.kind == FIXED and _applies(e, m)), 2)
        other = round(sum(e.amount for e in expenses if e.kind == ONE_OFF and _applies(e, m)), 2)
        net = round(t["profit"] - fixed - other, 2)
        return {
            "month": m,
            "bookings": t["bookings"],
            "amount": t["amount"],
            "profit": t["profit"],
            "fixed_expenses": fixed,
            "other_expenses": other,
            "expenses": round(fixed + other, 2),
            "net_profit": net,
            "net_percent": profit_percent(net, t["amount"]),
        }

    rows = [row(m) for m in reversed(months)]
    keys = ("bookings", "amount", "profit", "fixed_expenses", "other_expenses", "expenses", "net_profit")
    overall = {k: round(sum(r[k] for r in rows), 2) for k in keys}
    overall["net_percent"] = profit_percent(overall["net_profit"], overall["amount"])

    return {
        "month": month,
        "summary": next(r for r in rows if r["month"] == month),
        "expenses": [expense_to_dict(e) for e in expenses if _applies(e, month)],
        "months": rows,
        "overall": overall,
    }
