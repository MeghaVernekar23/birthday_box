"""Second login step: a 6-digit one-time code sent to the staff Telegram group.

Flow: /users/login checks the password, then calls ``start_otp_login`` which sends a
code to Telegram and returns an opaque ``otp_session`` id. /users/login/verify-otp
calls ``verify_otp`` with that id and the code; on success the caller issues a
72-hour access token.

Pending codes live in memory (the backend runs as a single process). A restart only
means a code that was in flight has to be requested again by signing in again.
"""
import hashlib
import hmac
import secrets
import threading
from datetime import datetime, timedelta

from services.telegram_service import _get_chat_ids, _get_token, send_telegram_message

OTP_TTL = timedelta(minutes=5)
MAX_ATTEMPTS = 5

_pending: dict[str, dict] = {}
_lock = threading.Lock()


class OtpSendError(Exception):
    """The code could not be delivered to Telegram."""


class OtpInvalidError(Exception):
    """Wrong, expired or unknown code / session."""


def _hash(session_id: str, code: str) -> str:
    # Keyed by the session id so a leaked store can't be matched against a code table.
    return hmac.new(session_id.encode(), code.encode(), hashlib.sha256).hexdigest()


def _purge_expired(now: datetime) -> None:
    for sid in [s for s, p in _pending.items() if p["expires"] <= now]:
        del _pending[sid]


def start_otp_login(username: str, role: str) -> dict:
    """Create a code, send it to the Telegram group and return the session to verify against."""
    token, chat_ids = _get_token(), _get_chat_ids()
    if not token or not chat_ids:
        raise OtpSendError("Telegram is not configured, so the login code can't be sent.")

    code = f"{secrets.randbelow(1_000_000):06d}"
    session_id = secrets.token_urlsafe(32)
    now = datetime.utcnow()

    message = (
        "🔐 <b>Birthday Box login code</b>\n\n"
        f"<code>{code}</code>\n\n"
        f"For user: <b>{username}</b>\n"
        f"Expires in {int(OTP_TTL.total_seconds() // 60)} minutes. "
        "If nobody on the team is signing in right now, someone else has this user's password: change it."
    )
    delivered = 0
    for chat_id in chat_ids:
        try:
            send_telegram_message(message, chat_id, token)
            delivered += 1
        except Exception as e:  # noqa: BLE001 - one bad chat shouldn't block the others
            print(f"[OTP] Telegram send failed for {chat_id}: {type(e).__name__}")
    if not delivered:
        raise OtpSendError("Couldn't send the login code to Telegram. Please try again.")

    with _lock:
        _purge_expired(now)
        _pending[session_id] = {
            "username": username,
            "role": role,
            "code_hash": _hash(session_id, code),
            "expires": now + OTP_TTL,
            "attempts": 0,
        }
    return {"otp_session": session_id, "expires_in": int(OTP_TTL.total_seconds())}


def verify_otp(session_id: str, code: str) -> dict:
    """Return {"username", "role"} if the code is right. Each session allows MAX_ATTEMPTS tries."""
    code = (code or "").strip()
    now = datetime.utcnow()
    with _lock:
        _purge_expired(now)
        pending = _pending.get(session_id or "")
        if not pending:
            raise OtpInvalidError("This code has expired. Please sign in again to get a new one.")

        if len(code) == 6 and code.isdigit() and hmac.compare_digest(pending["code_hash"], _hash(session_id, code)):
            del _pending[session_id]  # one-time: a used code can't be replayed
            return {"username": pending["username"], "role": pending["role"]}

        pending["attempts"] += 1
        left = MAX_ATTEMPTS - pending["attempts"]
        if left <= 0:
            del _pending[session_id]
            raise OtpInvalidError("Too many wrong codes. Please sign in again to get a new one.")
        raise OtpInvalidError(f"Wrong code. {left} attempt{'s' if left != 1 else ''} left.")
