import asyncio
import logging
import time
from contextlib import asynccontextmanager
from pathlib import Path

import jwt
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from .auth import decode_token
from .config import settings
from .db import Base, SessionLocal, engine
from .models import AuditLog, User
from .routers.admin import router as admin_router
from .routers.api import router
from .seed import seed, sync_admin
from .tracking import hub, run_tracker

logging.basicConfig(level=logging.INFO)


_ready = False


def ensure_init():
    """Create tables and load demo data once per process (also works on serverless hosts)."""
    global _ready
    if _ready:
        return
    Base.metadata.create_all(engine)
    if settings.seed_demo:
        with SessionLocal() as db:
            if seed(db):
                logging.getLogger("terrafleet").info("Demo data loaded")
    with SessionLocal() as db:
        if sync_admin(db, settings.admin_email, settings.admin_password, settings.keep_demo_logins):
            logging.getLogger("terrafleet").info("Private admin account set from ADMIN_EMAIL / ADMIN_PASSWORD")
    _ready = True


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        ensure_init()
    except Exception:  # a database hiccup at start-up must not kill the process: the first request retries
        logging.getLogger("terrafleet").exception("start-up initialisation failed; retrying on first request")
    stop = asyncio.Event()
    task = asyncio.create_task(run_tracker(stop)) if settings.tracking_mode == "background" else None
    yield
    stop.set()
    if task:
        await task


app = FastAPI(title="TerraFleet API", version="1.0.0", lifespan=lifespan,
              description="Logistics GIS platform: warehouses, drop points, fleet, hazards, routing and live tracking.")
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_methods=["*"], allow_headers=["*"],
                   allow_credentials=settings.cors_origins != ["*"])


@app.middleware("http")
async def init_on_first_request(request, call_next):
    if not _ready:
        try:
            await asyncio.to_thread(ensure_init)
        except Exception:
            logging.getLogger("terrafleet").exception("database initialisation failed")
            from fastapi.responses import JSONResponse
            return JSONResponse({"detail": "The service is starting up. Please try again in a moment."}, status_code=503,
                                headers={"Retry-After": "3", "Access-Control-Allow-Origin": "*"})
    t0 = time.perf_counter()
    response = await call_next(request)
    path = request.url.path
    # Public read endpoints are the same for every visitor: let the CDN answer repeat requests for a few
    # seconds so the database is queried at most once per window, however many people are watching.
    if request.method == "GET" and response.status_code == 200 and path.startswith("/api/public/") and "cache-control" not in response.headers:
        ttl = 60 if path.startswith("/api/public/network") else 4
        response.headers["Cache-Control"] = f"public, max-age=0, s-maxage={ttl}, stale-while-revalidate={ttl * 5}"
        # public data, no credentials: one cached copy must work for every site that embeds it
        response.headers["Access-Control-Allow-Origin"] = "*"
        if "vary" in response.headers:
            del response.headers["vary"]
    if request.method in ("POST", "PUT", "PATCH", "DELETE") and path.startswith("/api/"):
        email = getattr(request.state, "audit_user", "")
        auth = request.headers.get("authorization", "") if not email else ""
        if auth.lower().startswith("bearer "):
            try:
                uid = int(decode_token(auth[7:])["sub"])
                with SessionLocal() as db:
                    u = db.get(User, uid)
                    email = u.email if u else ""
            except Exception:
                email = ""
        record = AuditLog(user_email=email, method=request.method, path=path[:300], status=response.status_code,
                          ms=int((time.perf_counter() - t0) * 1000))
        try:
            await asyncio.to_thread(_save_audit, record)
        except Exception:  # logging must never break a request
            logging.getLogger("terrafleet").exception("audit log failed")
    return response


def _save_audit(record):
    with SessionLocal() as db:
        db.add(record)
        db.commit()


app.include_router(router)
app.include_router(admin_router)


@app.websocket("/ws/tracking")
async def tracking_ws(ws: WebSocket, token: str = ""):
    try:
        claims = decode_token(token)
        org = int(claims["org"])
    except (jwt.PyJWTError, KeyError, ValueError):
        await ws.close(code=4401)
        return
    await ws.accept()
    await hub.join(org, ws)
    try:
        while True:
            await ws.receive_text()  # keep-alive pings from the client
    except WebSocketDisconnect:
        pass
    finally:
        hub.leave(org, ws)


FRONTEND = Path(__file__).resolve().parents[2] / "frontend"
if settings.serve_frontend and FRONTEND.exists():
    app.mount("/", StaticFiles(directory=FRONTEND, html=True), name="frontend")
