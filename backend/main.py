from dotenv import load_dotenv
from pathlib import Path
load_dotenv(dotenv_path=Path(__file__).resolve().parent / ".env")

from fastapi import FastAPI
from api.users import users_router
from api.bookings import bookings_router
from api.customers import customer_router
from api.holidays import holidays_router
from api.health import health_router
from api.public import public_router
from api.scheduler import scheduler_router
from api.backoffice import backoffice_router
from fastapi.middleware.cors import CORSMiddleware
import asyncio
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from db.sessions import create_tables
from services.telegram_service import run_daily_birthday_reminders, run_daily_morning_digest
from services.scheduler_service import start_scheduler, stop_scheduler

@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    create_tables()
    start_scheduler()
    reminder_task = asyncio.create_task(run_daily_birthday_reminders())
    digest_task = asyncio.create_task(run_daily_morning_digest())
    yield
    reminder_task.cancel()
    digest_task.cancel()
    stop_scheduler()

app = FastAPI(
    title="Birthday Box API",
    version="0.1.0",
    lifespan=lifespan,
    root_path="/api",
    description="API implementation for managing Birthday Box events, bookings, and customer data.",
    contact={"name": "Megha Vernekar"},
    openapi_tags=[
        {
            "name": "Health",
            "description": "Minimal API for checking the backend health status.",
        },
        {
            "name": "User",
            "description": "APIs for user validations.",
        },
        {
            "name": "Booking",
            "description": "APIs for booking validations.",
        },
        {
            "name": "Customer",
            "description": "APIs for customer validations.",
        },
        {
            "name": "Holidays",
            "description": "APIs for Holidays validations.",
        },
    ],
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health_router)
app.include_router(users_router)
app.include_router(bookings_router)
app.include_router(customer_router)
app.include_router(holidays_router)
app.include_router(public_router)
app.include_router(scheduler_router)
app.include_router(backoffice_router)