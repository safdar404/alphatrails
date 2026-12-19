"""Admin-only backend dashboard API: system status, table counts, read-only table browser, activity log."""
import platform
import time
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, inspect, select, text
from sqlalchemy.orm import Session

from ..auth import require
from ..config import settings
from ..db import engine, get_db
from ..models import AuditLog, Closure, DropPoint, Hazard, Inquiry, Organization, Plan, User, Vehicle, Warehouse

router = APIRouter(prefix="/api/admin", tags=["admin"])
STARTED = time.time()

# Tables the dashboard may show, and columns never shown (secrets, bulky geometry).
TABLES = {"organizations": Organization, "users": User, "warehouses": Warehouse, "drop_points": DropPoint,
          "vehicles": Vehicle, "hazards": Hazard, "closures": Closure, "plans": Plan, "inquiries": Inquiry,
          "audit_log": AuditLog}
HIDDEN = {"hashed_password"}
SUMMARISE = {"route", "geometry", "details", "stop_ids"}


def _iso(d):
    if d is None:
        return None
    return (d if d.tzinfo else d.replace(tzinfo=timezone.utc)).isoformat()


def _value(col, v):
    if col in SUMMARISE and v is not None:
        if isinstance(v, dict):
            return "{" + ", ".join(list(v.keys())[:6]) + ("…" if len(v) > 6 else "") + "}"
        if isinstance(v, list):
            return f"[{len(v)} items]"
    if isinstance(v, datetime):
        return _iso(v)
    return v


@router.get("/overview")
def overview(db: Session = Depends(get_db), user: User = Depends(require("manage_users"))):
    t0 = time.perf_counter()
    db.execute(text("SELECT 1"))
    db_ms = round((time.perf_counter() - t0) * 1000, 1)
    counts = {name: db.scalar(select(func.count()).select_from(model)) or 0 for name, model in TABLES.items()}
    url = engine.url
    since = datetime.now(timezone.utc).timestamp() - 86400
    recent = db.scalars(select(AuditLog).order_by(AuditLog.id.desc()).limit(500)).all()
    last24 = [a for a in recent if a.at and a.at.replace(tzinfo=a.at.tzinfo or timezone.utc).timestamp() >= since]
    errors = sum(1 for a in last24 if a.status >= 400)
    return {
        "server_time": _iso(datetime.now(timezone.utc)),
        "instance_uptime_s": round(time.time() - STARTED),
        "python": platform.python_version(),
        "host": "Vercel (serverless)" if settings.serverless else "Server",
        "database": {"engine": url.get_backend_name(), "host": (url.host or "local file").split(".")[0] + ("…" if url.host else ""),
                     "name": url.database if url.get_backend_name() != "sqlite" else url.database.rsplit("/", 1)[-1],
                     "ping_ms": db_ms, "tables": sorted(inspect(engine).get_table_names())},
        "counts": counts,
        "settings": {"tracking_mode": settings.tracking_mode, "demo_loop": settings.demo_loop, "seed_demo": settings.seed_demo,
                     "cors_origins": settings.cors_origins, "osrm_routing": bool(settings.osrm_url),
                     "avg_speed_kmh": settings.avg_speed_kmh, "sim_speedup": settings.sim_speedup,
                     "token_minutes": settings.token_minutes},
        "activity_24h": {"changes": len(last24), "errors": errors,
                         "by_user": _group(last24, lambda a: a.user_email or "public"),
                         "by_area": _group(last24, lambda a: a.path.split("/")[2] if a.path.count("/") >= 2 else a.path)},
    }


def _group(items, key):
    out: dict[str, int] = {}
    for a in items:
        k = key(a)
        out[k] = out.get(k, 0) + 1
    return dict(sorted(out.items(), key=lambda kv: -kv[1])[:8])


@router.get("/tables/{name}")
def table_rows(name: str, limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0),
               db: Session = Depends(get_db), _: User = Depends(require("manage_users"))):
    model = TABLES.get(name)
    if not model:
        raise HTTPException(404, "Unknown table")
    cols = [c.key for c in model.__table__.columns if c.key not in HIDDEN]
    total = db.scalar(select(func.count()).select_from(model)) or 0
    rows = db.scalars(select(model).order_by(model.id.desc()).offset(offset).limit(limit)).all()
    return {"table": name, "columns": cols, "total": total, "offset": offset,
            "rows": [{c: _value(c, getattr(r, c)) for c in cols} for r in rows]}


@router.get("/activity")
def activity(limit: int = Query(100, ge=1, le=500), db: Session = Depends(get_db), _: User = Depends(require("manage_users"))):
    rows = db.scalars(select(AuditLog).order_by(AuditLog.id.desc()).limit(limit)).all()
    return [{"id": a.id, "at": _iso(a.at), "user": a.user_email, "method": a.method,
             "path": a.path, "status": a.status, "ms": a.ms} for a in rows]
