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

if not settings.database_url.startswith("sqlite"):
    import logging
    import socket

    from sqlalchemy import event

    @event.listens_for(engine, "do_connect")
    def _prefer_ipv4(dialect, conn_rec, cargs, cparams):
        """Connect over IPv4. Serverless hosts such as Vercel have no IPv6 route, and a database host
        that also publishes an IPv6 address (Neon does) otherwise fails now and then with
        "Cannot assign requested address". The host name is kept for TLS (SNI), only the address is pinned."""
        host = cparams.get("host") or engine.url.host
        if not host or cparams.get("hostaddr"):
            return
        try:
            infos = socket.getaddrinfo(host, cparams.get("port") or engine.url.port or 5432, socket.AF_INET, socket.SOCK_STREAM)
            if infos:
                cparams["hostaddr"] = infos[0][4][0]
        except OSError:
            logging.getLogger("terrafleet").warning("IPv4 lookup failed for %s; using default resolution", host)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
