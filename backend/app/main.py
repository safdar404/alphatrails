import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path

import jwt
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from .auth import decode_token
from .config import settings
from .db import Base, SessionLocal, engine
from .routers.api import router
from .seed import seed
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
    _ready = True


@asynccontextmanager
async def lifespan(app: FastAPI):
    ensure_init()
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
        await asyncio.to_thread(ensure_init)
    return await call_next(request)


app.include_router(router)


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
