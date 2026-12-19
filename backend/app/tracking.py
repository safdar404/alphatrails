"""Live vehicle tracking.

A background task moves each vehicle on an active plan along its route and
broadcasts positions to WebSocket clients of the same organisation.
Replace `advance()` with your GPS/telematics feed in production: write the
vehicle's lat/lng/heading/speed and the plan's progress_km, and the rest
of the system (map, ETAs, alerts) works unchanged.
"""
import asyncio
import logging
import random
from datetime import datetime, timezone

from fastapi import WebSocket
from shapely.geometry import LineString, Point, shape
from sqlalchemy import select

from .config import settings
from .db import SessionLocal
from .models import Hazard, Plan, Vehicle
from .routing import point_at_km
from .services import plan_eta

log = logging.getLogger("terrafleet.tracking")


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


def advance(dt_real: float) -> dict[int, dict]:
    """Move vehicles one tick. Returns a message per organisation."""
    out: dict[int, dict] = {}
    with SessionLocal() as db:
        plans = db.scalars(select(Plan).where(Plan.status == "active")).all()
        slow_areas: dict[int, list] = {}
        for p in plans:
            v = db.get(Vehicle, p.vehicle_id) if p.vehicle_id else None
            route = p.route or {}
            final = route.get("final") or []
            if not v or len(final) < 2:
                continue
            if p.org_id not in slow_areas:
                slow_areas[p.org_id] = [shape(h.geometry) for h in db.scalars(
                    select(Hazard).where(Hazard.org_id == p.org_id, Hazard.active.is_(True))).all()]
            pos, _ = point_at_km(final, p.progress_km)
            in_hazard = any(a.contains(Point(pos)) for a in slow_areas[p.org_id])
            speed = settings.avg_speed_kmh * (0.55 if in_hazard else random.uniform(0.9, 1.1))
            p.progress_km += speed * dt_real * settings.sim_speedup / 3600
            total = route.get("metrics", {}).get("final_km", 0)
            if p.progress_km >= total:
                p.progress_km = total
                p.status = "completed"
                v.status, v.speed_kmh = "idle", 0
            else:
                extra = route.get("metrics", {}).get("extra_min", 0)
                v.status = "delayed" if (in_hazard or extra > 30) else "en_route"
                v.speed_kmh = round(speed, 1)
            pos, heading = point_at_km(final, p.progress_km)
            v.lng, v.lat, v.heading = pos[0], pos[1], round(heading, 1)
        db.commit()
        for v in db.scalars(select(Vehicle)).all():
            msg = out.setdefault(v.org_id, {"type": "tick", "at": datetime.now(timezone.utc).isoformat(),
                                            "vehicles": [], "plans": []})
            msg["vehicles"].append({"id": v.id, "code": v.code, "lat": v.lat, "lng": v.lng, "heading": v.heading,
                                    "speed_kmh": v.speed_kmh, "status": v.status})
        for p in db.scalars(select(Plan).where(Plan.status.in_(["active", "completed"]))).all():
            if p.org_id in out:
                out[p.org_id]["plans"].append({**plan_eta(p, settings.avg_speed_kmh), "status": p.status})
    return out


async def run_tracker(stop: asyncio.Event):
    while not stop.is_set():
        try:
            msgs = await asyncio.to_thread(advance, settings.tracking_interval_s)
            for org, msg in msgs.items():
                await hub.send(org, msg)
        except Exception:  # keep the loop alive; log and continue
            log.exception("tracking tick failed")
        try:
            await asyncio.wait_for(stop.wait(), timeout=settings.tracking_interval_s)
        except asyncio.TimeoutError:
            pass


__all__ = ["hub", "run_tracker", "advance", "LineString"]
