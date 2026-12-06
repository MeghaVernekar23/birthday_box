from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from db.sessions import get_db
from services.oauth import get_current_user
from services import backoffice_service as svc

# Only this account may open the backoffice.
BACKOFFICE_USERS = {"rohit"}


def require_backoffice_user(current_user: dict = Depends(get_current_user)) -> dict:
    if current_user["username"] not in BACKOFFICE_USERS:
        raise HTTPException(status_code=403, detail="You don't have access to the backoffice.")
    return current_user


backoffice_router = APIRouter(
    prefix="/backoffice",
    tags=["Backoffice"],
    dependencies=[Depends(require_backoffice_user)],
)


class ItemIn(BaseModel):
    name: str = Field(min_length=1)
    # Booking duration this applies to (e.g. "1.5 Hours (Classic)"); empty = any duration.
    duration: str | None = None
    price: float = Field(gt=0)
    profit: float

    @field_validator("name")
    @classmethod
    def strip_name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Name is required.")
        return v

    @field_validator("duration")
    @classmethod
    def blank_duration_is_any(cls, v: str | None) -> str | None:
        return (v or "").strip() or None


@backoffice_router.get("/items", description="All items on the cost sheet, with profit percentage.")
def get_items(db: Session = Depends(get_db)) -> list[dict]:
    return svc.list_items(db)


@backoffice_router.post("/items", description="Add an item (e.g. Fog Entry) with its price and profit.")
def create_item(body: ItemIn, db: Session = Depends(get_db)) -> dict:
    try:
        return svc.add_item(db, body.name, body.duration, body.price, body.profit)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@backoffice_router.put("/items/{item_id}")
def edit_item(item_id: int, body: ItemIn, db: Session = Depends(get_db)) -> dict:
    try:
        item = svc.update_item(db, item_id, body.name, body.duration, body.price, body.profit)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    if not item:
        raise HTTPException(status_code=404, detail="Item not found.")
    return item


@backoffice_router.delete("/items/{item_id}")
def remove_item(item_id: int, db: Session = Depends(get_db)) -> dict:
    if not svc.delete_item(db, item_id):
        raise HTTPException(status_code=404, detail="Item not found.")
    return {"deleted": item_id}


@backoffice_router.get(
    "/booking-profits",
    description=(
        "Active bookings for one month (month=YYYY-MM, default this month) with amount, profit and "
        "profit percentage, that month's totals, overall totals, and the months that have bookings."
    ),
)
def get_booking_profits(
    month: str | None = Query(None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$"),
    db: Session = Depends(get_db),
) -> dict:
    return svc.booking_profits(db, month)


class LineOverrideIn(BaseModel):
    line_key: str = Field(pattern=r"^(package|addon:\d+)$")
    charged: float = Field(ge=0)


@backoffice_router.put(
    "/bookings/{booking_id}/discount",
    description=(
        "Set what the customer was really charged for one line of a booking (e.g. Fog Entry ₹600 instead "
        "of ₹750). The item's cost stays the same, so the discount comes off the profit (it can go negative). "
        "The booking's line price and total are changed to the discounted amount."
    ),
)
def set_discount(booking_id: int, body: LineOverrideIn, db: Session = Depends(get_db),
                 user: dict = Depends(require_backoffice_user)) -> dict:
    try:
        svc.set_line_override(db, booking_id, body.line_key, body.charged, user["username"])
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    return {"booking_id": booking_id, "line_key": body.line_key, "charged": body.charged}


@backoffice_router.delete("/bookings/{booking_id}/discount", description="Remove a line's discount: the booking goes back to the original price.")
def clear_discount(
    booking_id: int,
    line_key: str = Query(pattern=r"^(package|addon:\d+)$"),
    db: Session = Depends(get_db),
    user: dict = Depends(require_backoffice_user),
) -> dict:
    svc.clear_line_override(db, booking_id, line_key, user["username"])
    return {"booking_id": booking_id, "line_key": line_key, "cleared": True}


MONTH_PATTERN = r"^\d{4}-(0[1-9]|1[0-2])$"


class ExpenseIn(BaseModel):
    name: str = Field(min_length=1)
    amount: float = Field(gt=0)
    # "fixed" = every month from start_month (through end_month if set); "one_off" = start_month only.
    kind: str = Field(pattern=r"^(fixed|one_off)$")
    start_month: str = Field(pattern=MONTH_PATTERN)
    end_month: str | None = Field(None, pattern=MONTH_PATTERN)

    @field_validator("name")
    @classmethod
    def strip_name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Name is required.")
        return v

    @field_validator("end_month", mode="before")
    @classmethod
    def blank_end_is_ongoing(cls, v: str | None) -> str | None:
        return (v or "").strip() or None


@backoffice_router.get(
    "/finance",
    description=(
        "One month's (month=YYYY-MM, default this month) revenue, booking profit, expenses and net "
        "profit, the expenses counted in it, and the same figures for every month."
    ),
)
def get_finance(month: str | None = Query(None, pattern=MONTH_PATTERN), db: Session = Depends(get_db)) -> dict:
    return svc.finance(db, month)


@backoffice_router.post("/expenses", description="Add an expense: fixed (e.g. rent, every month) or one-off.")
def create_expense(body: ExpenseIn, db: Session = Depends(get_db)) -> dict:
    try:
        return svc.add_expense(db, body.name, body.amount, body.kind, body.start_month, body.end_month)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@backoffice_router.put("/expenses/{expense_id}")
def edit_expense(expense_id: int, body: ExpenseIn, db: Session = Depends(get_db)) -> dict:
    try:
        e = svc.update_expense(db, expense_id, body.name, body.amount, body.kind, body.start_month, body.end_month)
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err)) from err
    if not e:
        raise HTTPException(status_code=404, detail="Expense not found.")
    return e


@backoffice_router.delete("/expenses/{expense_id}")
def remove_expense(expense_id: int, db: Session = Depends(get_db)) -> dict:
    if not svc.delete_expense(db, expense_id):
        raise HTTPException(status_code=404, detail="Expense not found.")
    return {"deleted": expense_id}
