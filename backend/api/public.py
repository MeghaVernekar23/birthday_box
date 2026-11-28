from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.orm import Session

from db.sessions import get_db
from db.models.sqlalchemy_models import Booking, CelebrationType, Customer, Packages
from services.booking_status_service import INACTIVE_STATUSES
from services.public_booking_service import get_public_booking


public_router = APIRouter(prefix="/public", tags=["Public"])


class PublicBookingAccess(BaseModel):
    password: str


@public_router.post(
    "/booking/{token}",
    description="Customer-facing booking details, unlocked with the booking password. No login required.",
)
def view_public_booking(token: str, body: PublicBookingAccess, db: Session = Depends(get_db)) -> dict:
    return get_public_booking(token, body.password, db)


def _phone_last4(phone):
    """Only the last 4 digits of a phone number go out publicly."""
    digits = "".join(ch for ch in (phone or "") if ch.isdigit())
    return digits[-4:] if len(digits) >= 4 else None


def _slot_sort_key(time_slot):
    for fmt in ("%I:%M %p", "%H:%M"):
        try:
            return datetime.strptime((time_slot or "").strip(), fmt).time()
        except ValueError:
            pass
    return datetime.max.time()


@public_router.get(
    "/availability",
    description=(
        "Active bookings on an event date (YYYY-MM-DD). No login required: returns the "
        "schedule, celebrant name and only the last 4 digits of the phone number. No payments."
    ),
)
def booking_availability(
    date: str = Query(..., description="Event date, YYYY-MM-DD"),
    db: Session = Depends(get_db),
) -> dict:
    try:
        target = datetime.strptime(date, "%Y-%m-%d").date()
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date. Use YYYY-MM-DD.")
    rows = (
        db.query(Booking, Packages.package_name, CelebrationType.celebration_name, Customer.name, Customer.phone_number)
        .outerjoin(Customer, Booking.customer_id == Customer.customer_id)
        .outerjoin(Packages, Booking.package_id == Packages.package_id)
        .outerjoin(CelebrationType, Booking.celebration_id == CelebrationType.celebration_id)
        .filter(
            Booking.event_date == target,
            ~func.lower(func.coalesce(Booking.status, "")).in_(INACTIVE_STATUSES),
        )
        .all()
    )
    bookings = sorted(
        (
            {
                "booking_id": b.booking_id,
                "time_slot": b.event_time,
                "duration": b.duration,
                "package_name": package_name,
                "celebration_name": celebration_name,
                "status": b.status,
                "celebrant_name": b.celebrant_name or customer_name,
                "phone_last4": _phone_last4(phone),
            }
            for b, package_name, celebration_name, customer_name, phone in rows
        ),
        key=lambda x: _slot_sort_key(x["time_slot"]),
    )
    return {"date": date, "count": len(bookings), "bookings": bookings}


@public_router.get(
    "/availability/month",
    description="Days in a month (YYYY-MM) that have active bookings, with a count per day. No login required.",
)
def booking_availability_month(
    month: str = Query(..., description="Month, YYYY-MM"),
    db: Session = Depends(get_db),
) -> dict:
    try:
        first = datetime.strptime(month, "%Y-%m").date()
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid month. Use YYYY-MM.")
    next_first = first.replace(year=first.year + 1, month=1) if first.month == 12 else first.replace(month=first.month + 1)
    rows = (
        db.query(Booking.event_date, func.count(Booking.booking_id))
        .filter(
            Booking.event_date >= first,
            Booking.event_date < next_first,
            ~func.lower(func.coalesce(Booking.status, "")).in_(INACTIVE_STATUSES),
        )
        .group_by(Booking.event_date)
        .all()
    )
    return {"month": month, "days": {d.isoformat(): n for d, n in rows}}
