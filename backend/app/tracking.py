"""Live vehicle tracking.

Vehicles on active plans move along their routes by elapsed time. Each plan
keeps the time of its last update (route["tick_at"]), so positions can be
brought up to date either by the background task (normal servers, with
WebSocket broadcasts) or on demand by API requests (serverless hosts such as
Vercel, where clients poll /api/tracking/snapshot).

Replace the simulation with your GPS/telematics feed in production: write the
vehicle's lat/lng/heading/speed and the plan's progress_km, set
TRACKING_INTERVAL_S=0 and DEMO_LOOP=false, and the map, ETAs and alerts work
unchanged.
"""
import asyncio
import logging
import random
import threading
import time
from datetime import datetime, timezone

from fastapi import WebSocket
from shapely.geometry import Point, shape
from sqlalchemy import select

from .config import settings
from .db import SessionLocal
from .models import Hazard, Plan, Vehicle
from .routing import circle, point_at_km
from .services import _touches_hazards, hazard_dicts, plan_eta, reroute_plan

log = logging.getLogger("terrafleet.tracking")
MAX_STEP_S = 300  # never jump more than 5 real minutes at once
DEMO_RESTART_S = 20  # a finished demo run starts again after this many seconds
MAX_RESTARTS_PER_TICK = 6
_lock = threading.Lock()
_last_catch_up = 0.0


class Hub:
    def __init__(self):
        self.clients: dict[int, set[WebSocket]] = {}

    async def join(self, org: int, ws: WebSocket):
        self.clients.setdefault(org, set()).add(ws)

    def leave(self, org: int, ws: WebSocket):
        self.clients.get(org, set()).discard(ws)

    async def send(self, org: int, msg: dict):
        for ws in list(self.clients.get(org, set())):
            try:
                await ws.send_json(msg)
            except Exception:  # client went away
                self.leave(org, ws)


hub = Hub()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _ts(value, fallback: datetime) -> datetime:
    if not value:
        return fallback
    try:
        d = datetime.fromisoformat(value)
        return d if d.tzinfo else d.replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
        return fallback


def _move(db, p: Plan, dt_real: float, areas: list) -> None:
    v = db.get(Vehicle, p.vehicle_id) if p.vehicle_id else None
    route = dict(p.route or {})
    final = route.get("final") or []
    if not v or len(final) < 2:
        return
    pos, _ = point_at_km(final, p.progress_km)
    in_hazard = any(a.contains(Point(pos)) for a in areas)
    speed = settings.avg_speed_kmh * (0.55 if in_hazard else random.uniform(0.9, 1.1))
    p.progress_km += speed * dt_real * settings.sim_speedup / 3600
    total = route.get("metrics", {}).get("final_km", 0)
    if p.progress_km >= total:
        p.progress_km = total
        p.status = "completed"
        route["completed_at"] = _now().isoformat()
        v.status, v.speed_kmh = "idle", 0
    else:
        v.status = "delayed" if (in_hazard or route.get("metrics", {}).get("extra_min", 0) > 30) else "en_route"
        v.speed_kmh = round(speed, 1)
    pos, heading = point_at_km(final, p.progress_km)
    v.lng, v.lat, v.heading = pos[0], pos[1], round(heading, 1)
    route["tick_at"] = _now().isoformat()
    p.route = route


def _restart_demo_runs(db) -> None:
    if not settings.demo_loop:
        return
    now = _now()
    restarted = 0
    for p in db.scalars(select(Plan).where(Plan.status == "completed")).all():
        r = p.route or {}
        # on a demo server every run that finished by driving (has completed_at) loops, not only seeded ones
        if not r.get("demo_loop", True) or (now - _ts(r.get("completed_at"), now)).total_seconds() < DEMO_RESTART_S:
            continue
        if restarted >= MAX_RESTARTS_PER_TICK:  # keep each request short on serverless hosts
            break
        busy = db.scalars(select(Plan).where(Plan.vehicle_id == p.vehicle_id, Plan.status == "active")).first()
        if busy:
            continue
        p.status, p.progress_km = "planned", 0.0
        p.route = {k: v for k, v in r.items() if k not in ("completed", "done_km", "completed_at")}
        hazards, closures = hazard_dicts(db, p.org_id)
        areas = [shape(h["geometry"]) for h in hazards] + [circle(c["lng"], c["lat"], c["radius_km"]) for c in closures]
        if r.get("rerouted_at") or _touches_hazards(p, areas):
            try:
                reroute_plan(db, p)  # weather changed or the run was re-planned mid-way: plan a fresh road route
            except ValueError:
                continue
        restarted += 1
        p.route = {**p.route, "demo_loop": True, "tick_at": now.isoformat()}
        p.status, p.started_at = "active", now
        v = db.get(Vehicle, p.vehicle_id) if p.vehicle_id else None
        if v:
            v.status, (v.lng, v.lat) = "en_route", p.route["final"][0]


def catch_up(min_interval: float = 1.5) -> bool:
    """Bring every active plan up to the current time. Safe to call often."""
    global _last_catch_up
    if settings.tracking_mode == "off":
        return False
    t = time.monotonic()
    if t - _last_catch_up < min_interval:
        return False
    with _lock:
        if time.monotonic() - _last_catch_up < min_interval:
            return False
        _last_catch_up = time.monotonic()
        with SessionLocal() as db:
            now = _now()
            areas: dict[int, list] = {}
            for p in db.scalars(select(Plan).where(Plan.status == "active")).all():
                last = _ts((p.route or {}).get("tick_at"), p.started_at or now)
                dt = min(MAX_STEP_S, max(0.0, (now - last).total_seconds()))
                if dt <= 0:
                    continue
                if p.org_id not in areas:
                    areas[p.org_id] = [shape(h.geometry) for h in db.scalars(
                        select(Hazard).where(Hazard.org_id == p.org_id, Hazard.active.is_(True))).all()]
                _move(db, p, dt, areas[p.org_id])
            _restart_demo_runs(db)
            db.commit()
    return True


def snapshot(org_id: int | None = None) -> dict[int, dict]:
    """Current positions and plan progress, one message per organisation."""
    out: dict[int, dict] = {}
    with SessionLocal() as db:
        q = select(Vehicle) if org_id is None else select(Vehicle).where(Vehicle.org_id == org_id)
        for v in db.scalars(q).all():
            msg = out.setdefault(v.org_id, {"type": "tick", "at": _now().isoformat(), "vehicles": [], "plans": []})
            msg["vehicles"].append({"id": v.id, "code": v.code, "lat": v.lat, "lng": v.lng, "heading": v.heading,
                                    "speed_kmh": v.speed_kmh, "status": v.status})
        pq = select(Plan).where(Plan.status.in_(["active", "completed"]))
        if org_id is not None:
            pq = pq.where(Plan.org_id == org_id)
        for p in db.scalars(pq).all():
            out.setdefault(p.org_id, {"type": "tick", "at": _now().isoformat(), "vehicles": [], "plans": []})
            out[p.org_id]["plans"].append({**plan_eta(p, settings.avg_speed_kmh), "status": p.status})
    return out


def advance(dt_real: float) -> dict[int, dict]:
    """Move vehicles forward by dt_real seconds (used by tests and tools)."""
    with SessionLocal() as db:
        for p in db.scalars(select(Plan).where(Plan.status == "active")).all():
            areas = [shape(h.geometry) for h in db.scalars(
                select(Hazard).where(Hazard.org_id == p.org_id, Hazard.active.is_(True))).all()]
            _move(db, p, dt_real, areas)
        db.commit()
    return snapshot()


async def run_tracker(stop: asyncio.Event):
    while not stop.is_set():
        try:
            await asyncio.to_thread(catch_up, 0)
            for org, msg in (await asyncio.to_thread(snapshot)).items():
                await hub.send(org, msg)
        except Exception:  # keep the loop alive; log and continue
            log.exception("tracking tick failed")
        try:
            await asyncio.wait_for(stop.wait(), timeout=settings.tracking_interval_s)
        except asyncio.TimeoutError:
            pass
