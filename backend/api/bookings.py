from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from typing import List

from db.models.booking_pydantic_model import (
    BookingDetails,
    CelebrationDetails,
    PackageDetails,
    EditPackageDetails,
    AddBookingDetails,
    EditBookingDetails,
    CustomerBookingSummary
)
from db.sessions import get_db
from services.bookings_service import (
    get_bookings_details,
    get_celebration_type,
    get_package,
    update_package,
    delete_package,
    add_booking_details,
    delete_booking_detail,
    get_booking_details_by_id,
    update_booking_detail,
    get_booking_summary_by_customer_id,
    get_bookings_by_date,
    get_next_upcoming_booking,
    update_payment_detail
)
from services.telegram_service import build_booking_message, _send_message_sync
from services.oauth import get_current_user
from services.public_booking_service import ensure_public_access, public_link_and_password
from db.models.sqlalchemy_models import Booking
from utils.exceptions import BookingDetailsNotFoundException, InvalidFilterException


bookings_router = APIRouter(
    prefix="/bookings",
    tags=["Booking"],
    responses={404: {"description": "Not Found"}},
)


@bookings_router.get(
    "/celebration-type",
    response_model=List[CelebrationDetails],
    description="Get all available celebration types.",
)
def get_celebration_type_details(db: Session = Depends(get_db)) -> List[CelebrationDetails]:
    """
    Retrieve all available celebration types.

    Args:
        db (Session): SQLAlchemy database session.

    Returns:
        List[CelebrationDetails]: Celebration types.
    """
    try:
        return get_celebration_type(db=db)
    except Exception:
        raise HTTPException(status_code=500, detail="Internal server error")


@bookings_router.get(
    "/package",
    response_model=List[PackageDetails],
    description="Get all available packages.",
)
def get_package_details(db: Session = Depends(get_db)) -> List[PackageDetails]:
    """
    Retrieve all available packages.

    Args:
        db (Session): SQLAlchemy database session.

    Returns:
        List[PackageDetails]: Package details.
    """
    try:
        return get_package(db=db)
    except Exception:
        raise HTTPException(status_code=500, detail="Internal server error")
    


@bookings_router.get(
    "/by-filter",
    response_model=List[BookingDetails],
    dependencies=[Depends(get_current_user)],
    description="Fetch bookings based on a filter (e.g., status, date).",
)
def get_bookings(
    filter: str = Query(..., description="Filter to fetch booking details"),
    db: Session = Depends(get_db),
) -> List[BookingDetails]:
    """
    Retrieve bookings matching a specific filter.

    Args:
        filter (str): Filter criteria (e.g., status, date).
        db (Session): SQLAlchemy database session.

    Returns:
        List[BookingDetails]: List of bookings matching the filter.
    """
    try:
        return get_bookings_details(filter=filter, db=db)
    except InvalidFilterException as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception:
        raise HTTPException(status_code=500, detail="Internal server error")
    

@bookings_router.get(
    "/by-date",
    response_model=List[BookingDetails],
    dependencies=[Depends(get_current_user)],
    description="Fetch bookings based on a filter (e.g., status, date).",
)
def get_bookings_details_by_date(
    date: str = Query(..., description="date to fetch booking details"),
    db: Session = Depends(get_db),
) -> List[BookingDetails]:
    """
    Retrieve bookings matching a specific filter.

    Args:
        filter (str): Filter criteria (e.g., status, date).
        db (Session): SQLAlchemy database session.

    Returns:
        List[BookingDetails]: List of bookings matching the filter.
    """
    try:
        return get_bookings_by_date(date=date, db=db)
    except InvalidFilterException as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception:
        raise HTTPException(status_code=500, detail="Internal server error")    
    

@bookings_router.get(
    "/contacts-by-event-date",
    dependencies=[Depends(get_current_user)],
    description="Celebrant name and phone number for each booking on an event date (YYYY-MM-DD), keyed by booking ID. Login required.",
)
def get_contacts_by_event_date(
    date: str = Query(..., description="Event date, YYYY-MM-DD"),
    db: Session = Depends(get_db),
) -> dict:
    from datetime import datetime
    from db.models.sqlalchemy_models import Customer
    try:
        target = datetime.strptime(date, "%Y-%m-%d").date()
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date. Use YYYY-MM-DD.")
    rows = (
        db.query(Booking.booking_id, Booking.celebrant_name, Customer.name, Customer.phone_number)
        .outerjoin(Customer, Booking.customer_id == Customer.customer_id)
        .filter(Booking.event_date == target)
        .all()
    )
    return {
        str(booking_id): {"name": celebrant or customer_name, "phone_number": phone}
        for booking_id, celebrant, customer_name, phone in rows
    }


@bookings_router.get(
    "/next-booking",
    response_model=BookingDetails,
    dependencies=[Depends(get_current_user)],
    description="Fetch the next upcoming booking for today.",
)
def get_next_booking(
    db: Session = Depends(get_db),
) -> BookingDetails:
    """
    Retrieve the next upcoming booking for today.

    Args:
        db (Session): SQLAlchemy database session.

    Returns:
        BookingDetails: Next upcoming booking today.
    """
    try:
        return get_next_upcoming_booking(db=db)
    except BookingDetailsNotFoundException as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception:
        raise HTTPException(status_code=500, detail=str(e))    


@bookings_router.put(
    "/package/{package_id}",
    response_model=dict,
    dependencies=[Depends(get_current_user)],
    description="Update a package by ID.",
)
def update_package_details(
    package_id: int,
    package_details: EditPackageDetails,
    db: Session = Depends(get_db),
) -> dict:
    try:
        return update_package(package_id=package_id, package_details=package_details, db=db)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@bookings_router.delete(
    "/package/{package_id}",
    response_model=dict,
    dependencies=[Depends(get_current_user)],
    description="Delete a package by ID.",
)
def delete_package_details(
    package_id: int,
    db: Session = Depends(get_db),
) -> dict:
    try:
        return delete_package(package_id=package_id, db=db)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@bookings_router.get(
    "/{booking_id}",
    response_model=BookingDetails,
    dependencies=[Depends(get_current_user)],
    description="Fetch booking details by ID.",
)
def get_booking_by_id(
    booking_id: int,
    db: Session = Depends(get_db),
) -> BookingDetails:
    """
    Retrieve booking details by ID.

    Args:
        booking_id (int): ID of the booking.
        db (Session): SQLAlchemy database session.

    Returns:
        EditBookingDetails: Booking details.
    """
    try:
        return get_booking_details_by_id(booking_id=booking_id, db=db)
    except BookingDetailsNotFoundException as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception:
        raise HTTPException(status_code=500, detail="Internal server error")




@bookings_router.post(
    "/submit",
    response_model=dict,
    dependencies=[Depends(get_current_user)],
    description="Submit a new booking.",
)
def submit_booking_details(
    booking_details: AddBookingDetails,
    db: Session = Depends(get_db),
) -> dict:
    """
    Submit a new booking.

    Args:
        booking_details (AddBookingDetails): Details of the booking to add.
        db (Session): SQLAlchemy database session.

    Returns:
        str: Confirmation message.
    """
    try:
        return add_booking_details(bookingDetails=booking_details, db=db)
    except Exception as e:
        raise HTTPException(status_code=500, detail={str(e)})


@bookings_router.delete(
    "/delete/{booking_id}",
    response_model=dict,
    dependencies=[Depends(get_current_user)],
    description="Delete a booking by ID.",
)
async def delete_booking(
    booking_id: int,
    db: Session = Depends(get_db),
) -> dict:
    """
    Delete a booking by ID.

    Args:
        booking_id (int): ID of the booking to delete.
        db (Session): SQLAlchemy database session.

    Returns:
        str: Confirmation message.
    """
    try:
        return delete_booking_detail(booking_id=booking_id, db=db)
    except BookingDetailsNotFoundException as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@bookings_router.put(
    "/update/{booking_id}",
    response_model=dict,
    dependencies=[Depends(get_current_user)],
    description="Update a booking by ID.",
)
async def update_booking(
    booking_id: int,
    booking_details: EditBookingDetails,
    db: Session = Depends(get_db),
) -> dict:
    """
    Update an existing booking by ID.

    Args:
        booking_id (int): ID of the booking to update.
        booking_details (EditBookingDetails): Updated booking details.
        db (Session): SQLAlchemy database session.

    Returns:
        str: Confirmation message.
    """
    try:
        return update_booking_detail(booking_id=booking_id, booking_details=booking_details, db=db)
    except BookingDetailsNotFoundException as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
    

@bookings_router.put(
    "/update-payment/{booking_id}",
    response_model=dict,
    dependencies=[Depends(get_current_user)],
    description="Update a payment by booking ID.",
)
async def update_payment(
    booking_id: int,
    booking_details: EditBookingDetails,
    db: Session = Depends(get_db),
) -> dict:
    """
    Update payment details for existing booking by ID.

    Args:
        booking_id (int): ID of the booking to update.
        booking_details (EditBookingDetails): Updated payment details.
        db (Session): SQLAlchemy database session.

    Returns:
        str: Confirmation message.
    """
    try:
        return update_payment_detail(booking_id=booking_id, booking_details=booking_details, db=db)
    except BookingDetailsNotFoundException as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))    


@bookings_router.put(
    "/{booking_id}/confirm",
    response_model=dict,
    dependencies=[Depends(get_current_user)],
    description="Confirm a pending (or unconfirmed) booking.",
)
def confirm(booking_id: int, db: Session = Depends(get_db)) -> dict:
    from services.booking_status_service import confirm_booking
    try:
        booking = confirm_booking(booking_id, db)
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"message": "Booking confirmed", "booking_id": booking.booking_id, "status": booking.status}


@bookings_router.put(
    "/{booking_id}/unconfirm",
    response_model=dict,
    dependencies=[Depends(get_current_user)],
    description="Unconfirm a booking: no Telegram reminders, excluded from dashboard figures.",
)
def unconfirm(booking_id: int, db: Session = Depends(get_db)) -> dict:
    from services.booking_status_service import unconfirm_booking
    try:
        booking = unconfirm_booking(booking_id, db)
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    return {"message": "Booking unconfirmed", "booking_id": booking.booking_id, "status": booking.status}


@bookings_router.put(
    "/{booking_id}/reactivate",
    response_model=dict,
    dependencies=[Depends(get_current_user)],
    description="Reactivate an unconfirmed booking (it becomes confirmed and gets reminders again).",
)
def reactivate(booking_id: int, db: Session = Depends(get_db)) -> dict:
    from services.booking_status_service import reactivate_booking, event_datetime
    from services.scheduler_service import schedule_booking_reminders
    try:
        booking = reactivate_booking(booking_id, db)
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    try:
        ev = event_datetime(booking.event_date, booking.event_time)
        if ev:
            # re-arm whichever reminders are still in the future (usually the 4h one)
            schedule_booking_reminders({"booking_id": booking.booking_id}, ev)
    except Exception as e:
        print(f"Reminder reschedule failed (non-fatal): {e}")
    return {"message": "Booking reactivated", "booking_id": booking.booking_id, "status": booking.status}


@bookings_router.post(
    "/{booking_id}/send-telegram",
    dependencies=[Depends(get_current_user)],
    description="Send booking details to Telegram chats.",
)
def send_booking_telegram(
    booking_id: int,
    db: Session = Depends(get_db)
):
    try:
        booking = get_booking_details_by_id(booking_id, db)
        booking_data = {
            "customer_name": booking.customer_name,
            "phone_number": booking.phone_number,
            "email": booking.email,
            "address": booking.address,
            "event_date": str(booking.event_date),
            "time_slot": booking.time_slot,
            "package_name": booking.package_name,
            "celebration_name": booking.celebration_name,
            "addons_note": booking.addons_note,
            "payment_total": booking.payment_total,
            "payment_paid": booking.payment_paid,
            "payment_mode": booking.payment_mode,
            "status": booking.status,
            "booking_id": booking.booking_id,
        }
        row = db.get(Booking, booking_id)
        ensure_public_access(row, db)
        booking_data.update(public_link_and_password(row, booking.phone_number))
        message = build_booking_message(booking_data, label="📋 Booking Details")
        _send_message_sync(message)
        return {"status": "sent"}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@bookings_router.get(
    "/by-customer-id/{customer_id}",
    response_model=List[CustomerBookingSummary],
    dependencies=[Depends(get_current_user)],
    description="Fetch all bookings for a given customer ID."
)
def get_bookings_by_customer(
    customer_id: int,
    db: Session = Depends(get_db)
) -> List[CustomerBookingSummary]:
    """
    Retrieve all booking records associated with a specific customer ID.

    Args:
        customer_id (int): The unique identifier of the customer.
        db (Session): SQLAlchemy session to interact with the database.

    Returns:
        List[CustomerBookingSummary]: A list of bookings related to the provided customer.

    Raises:
        HTTPException: 
            - 500 if there is an internal server error or DB access failure.
    """
    try:
        return get_booking_summary_by_customer_id(customer_id, db)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
    


