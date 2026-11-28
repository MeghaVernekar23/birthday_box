from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session
from fastapi.security import OAuth2PasswordRequestForm

from db.sessions import get_db
from db.models.user_pydantic_model import Token, UserResponse
from services.users_services import check_credentials
from services.oauth import get_current_user, create_access_token, STAFF_LOGIN_EXPIRE
from services.otp_service import start_otp_login, verify_otp, OtpSendError, OtpInvalidError
from utils.exceptions import InvalidCredentialException

# Initialize the router
users_router = APIRouter(
    prefix="/users",
    tags=["User"],
    responses={404: {"description": "Not found"}},
)

@users_router.get(
    "/me",
    response_model=UserResponse,
    description="Return the current authenticated user's details",
)
async def read_protected_data(
    current_user: dict = Depends(get_current_user),
) -> dict:
    """
    Retrieve the currently authenticated user's details.

    Args:
        current_user (dict): User information retrieved from dependency.

    Returns:
        dict: The user's username and role.
    """
    return current_user


@users_router.post(
    "/login",
    description=(
        "Step 1 of sign-in: check username and password. Staff and admin accounts then get a "
        "6-digit code in the Telegram group and must call /users/login/verify-otp. The 'customer' "
        "service account used by the public booking page gets its token straight away."
    ),
)
async def login(
    form_data: OAuth2PasswordRequestForm = Depends(),
    db: Session = Depends(get_db),
) -> dict:
    try:
        user = check_credentials(user=form_data, db=db)
    except InvalidCredentialException as e:
        raise HTTPException(status_code=401, detail=str(e)) from e
    except Exception as e:
        raise HTTPException(status_code=500, detail="Internal server error") from e

    if user.role == "customer":
        # Booking-page service account: no OTP, short-lived token (unchanged behaviour).
        token = create_access_token(data={"sub": user.username, "role": user.role})
        return {"access_token": token, "token_type": "bearer", "role": user.role}

    try:
        otp = start_otp_login(user.username, user.role)
    except OtpSendError as e:
        raise HTTPException(status_code=503, detail=str(e)) from e
    return {"otp_required": True, **otp}


class OtpVerify(BaseModel):
    otp_session: str
    otp: str


@users_router.post(
    "/login/verify-otp",
    response_model=Token,
    description="Step 2 of sign-in: the 6-digit code from Telegram. Returns a token valid for 72 hours.",
)
async def login_verify_otp(body: OtpVerify) -> Token:
    try:
        user = verify_otp(body.otp_session, body.otp)
    except OtpInvalidError as e:
        # 400, not 401: the frontend treats 401 as "session expired" and redirects.
        raise HTTPException(status_code=400, detail=str(e)) from e
    token = create_access_token(
        data={"sub": user["username"], "role": user["role"]},
        expires_delta=STAFF_LOGIN_EXPIRE,
    )
    return {"access_token": token, "token_type": "bearer", "role": user["role"]}
