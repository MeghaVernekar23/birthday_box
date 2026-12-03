"""Backoffice: item cost sheet and profit per booking.

A booking's profit is worked out from the items on the cost sheet. Its package
counts when the package name equals an item name for the booking's duration
(1 hr, 1.5 hr...), falling back to an "any duration" row. Older bookings saved no
duration; for those the row whose price equals the charged package price is
used (BASIC at ₹999 is the 1 hr rate). Each add-on line counts
when its text starts with an item name ("Fog Entry - ₹750" matches "Fog Entry").
Lines like "Extra guests: 3 × ₹100" count 3 times. Anything not on the sheet
adds no profit and is listed as unmatched so it can be added.
"""
import re
from datetime import date

from sqlalchemy.orm import Session

from db.models.sqlalchemy_models import BackofficeItem, Booking, Customer, Packages
from services.booking_status_service import is_active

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


def _totals(bookings: list[dict]) -> dict:
    amount = round(sum(b["amount"] for b in bookings), 2)
    profit = round(sum(b["profit"] for b in bookings), 2)
    return {
        "bookings": len(bookings),
        "amount": amount,
        "profit": profit,
        "profit_percent": profit_percent(profit, amount),
    }


def booking_profits(db: Session, month: str | None = None) -> dict:
    """Profit per active booking for one month ("YYYY-MM"), plus overall totals.

    With no month given, the current month is used. Only that month's bookings
    are returned; "overall" covers every active booking.
    """
    items = db.query(BackofficeItem).all()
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

        if package:
            item = _match_package(package.package_name, booking.duration, booking.package_price, items)
            charged = booking.package_price if booking.package_price is not None else package.price
            lines.append({
                "kind": "package",
                "label": package.package_name,
                "detail": booking.duration or "no duration saved",
                "matched_item": (f"{item.name} ({item.duration})" if item and item.duration else item.name if item else None),
                "quantity": 1,
                "amount": charged or 0.0,
                "profit": item.profit if item else 0.0,
            })

        for line in booking.additional_items or []:
            desc = (line or {}).get("description", "")
            if not desc:
                continue
            item = _match(desc, items)
            m = QTY_RE.search(desc)
            qty = int(m.group(1)) if m else 1
            lines.append({
                "kind": "addon",
                "label": desc,
                "detail": None,
                "matched_item": item.name if item else None,
                "quantity": qty,
                "amount": float((line or {}).get("price") or 0.0),
                "profit": item.profit * qty if item else 0.0,
            })

        for ln in lines:
            ln["profit"] = round(ln["profit"], 2)
            ln["profit_percent"] = profit_percent(ln["profit"], ln["amount"])
        profit = sum(ln["profit"] for ln in lines)
        unmatched = [
            f"Package: {ln['label']} ({ln['detail']})" if ln["kind"] == "package" else ln["label"]
            for ln in lines if ln["matched_item"] is None
        ]

        amount = booking.payment_total or 0.0
        bookings.append({
            "booking_id": booking.booking_id,
            "customer_name": booking.celebrant_name or (customer.name if customer else ""),
            "event_date": booking.event_date.isoformat() if booking.event_date else None,
            "status": booking.status,
            "package_name": package.package_name if package else None,
            "duration": booking.duration,
            "amount": amount,
            "paid": booking.payment_paid or 0.0,
            "profit": round(profit, 2),
            "profit_percent": profit_percent(profit, amount),
            "unmatched_items": unmatched,
            "lines": lines,
        })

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
