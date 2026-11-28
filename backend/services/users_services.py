
from sqlalchemy.orm import Session
from db.models.sqlalchemy_models import Users
from utils.exceptions import InvalidCredentialException
from services.oauth import create_access_token, verify_password
from fastapi.security import OAuth2PasswordRequestForm
from utils.db_utils import get_user_by_username

def check_credentials(user: OAuth2PasswordRequestForm, db: Session):
    """Return the user row if the username and password match, else raise InvalidCredentialException."""
    user_detail = get_user_by_username(user.username, db)
    if not user_detail or not verify_password(user.password, user_detail.password_hash):
        raise InvalidCredentialException("Invalid credential. Please enter a valid username and password.")
    return user_detail


def authenticate_user(user: OAuth2PasswordRequestForm, db: Session) -> dict:
    """
    Authenticate a user based on username and password.

    Args:
        user (OAuth2PasswordRequestForm): Login form containing username and password.
        db (Session): SQLAlchemy database session.

    Returns:
        dict: Access token details including token, type, and role.

    Raises:
        InvalidCredentialException: If username or password is invalid.
        Exception: For unexpected errors.
    """
    try:
        
        user_detail = get_user_by_username(user.username, db)
        if not user_detail:
            raise InvalidCredentialException("Invalid credential. Please enter a valid username and password.")

        
        if not verify_password(user.password, user_detail.password_hash):
            raise InvalidCredentialException("Invalid credential. Please enter a valid username and password.")

        
        access_token = create_access_token(
            data={"sub": user_detail.username, "role": user_detail.role}
        )

        
        return {
            "access_token": access_token,
            "token_type": "bearer",
            "role": user_detail.role,
        }

    except InvalidCredentialException as e:
        raise e
    except Exception as e:
        raise Exception(f"An error occurred while authenticating the user: {e}")