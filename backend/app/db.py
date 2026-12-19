from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from .config import settings

from sqlalchemy.pool import NullPool

if settings.database_url.startswith("sqlite"):
    connect_args = {"check_same_thread": False}
else:
    # prepare_threshold=None keeps psycopg compatible with PgBouncer-style poolers (e.g. Neon "-pooler" hosts)
    connect_args = {"prepare_threshold": None}
engine_kwargs = {"connect_args": connect_args, "pool_pre_ping": True}
if settings.serverless:
    engine_kwargs["poolclass"] = NullPool  # each serverless invocation opens its own short-lived connection
engine = create_engine(settings.database_url, **engine_kwargs)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
