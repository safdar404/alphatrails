"""Shared logic: planning a Plan's route, re-routing, stats and alerts."""
from datetime import datetime, timezone

from shapely.geometry import LineString, Point, shape
from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import Closure, DropPoint, Hazard, Plan, Vehicle, Warehouse
from .routing import circle, haversine_km, plan_route, point_at_km


def place(obj) -> dict:
    return {"id": obj.id, "code": obj.code, "name": obj.name, "lng": obj.lng, "lat": obj.lat}


def hazard_dicts(db: Session, org_id: int) -> tuple[list, list]:
    hz = db.scalars(select(Hazard).where(Hazard.org_id == org_id, Hazard.active.is_(True))).all()
    cl = db.scalars(select(Closure).where(Closure.org_id == org_id, Closure.active.is_(True))).all()
    return ([{"name": h.name, "kind": h.kind, "severity": h.severity, "geometry": h.geometry, "active": True} for h in hz],
            [{"name": c.name, "lat": c.lat, "lng": c.lng, "radius_km": c.radius_km, "active": True} for c in cl])


def load_stops(db: Session, org_id: int, ids: list[int]) -> list[DropPoint]:
    stops = []
    for i in ids:
        dp = db.get(DropPoint, i)
        if not dp or dp.org_id != org_id:
            raise ValueError(f"Drop point {i} not found")
        stops.append(dp)
    if len(set(ids)) != len(ids):
        raise ValueError("A drop point is listed more than once")
    return stops


def compute(db: Session, org_id: int, warehouse: Warehouse, stops: list[DropPoint], optimize: bool) -> dict:
    hazards, closures = hazard_dicts(db, org_id)
    return plan_route(place(warehouse), [place(s) for s in stops], hazards, closures, optimize=optimize)


def reroute_plan(db: Session, plan: Plan) -> None:
    """Recompute a plan with the current hazards.

    For an active plan, the new route starts at the vehicle's current
    position and covers only the stops not yet reached.
    """
    wh = db.get(Warehouse, plan.warehouse_id)
    if not wh:
        return
    route = plan.route or {}
    keep = {k: route[k] for k in ("demo_loop", "tick_at") if k in route}
    done = list(route.get("completed", []))
    if plan.status == "active" and plan.progress_km > 0 and route.get("final"):
        for leg in route.get("legs", []):
            if leg["end_km"] <= plan.progress_km and leg.get("to_id") not in done:
                done.append(leg["to_id"])
        pos, _ = point_at_km(route["final"], plan.progress_km)
        remaining_ids = [i for i in route.get("order", plan.stop_ids) if i not in done]
        if not remaining_ids:
            return
        start = {"id": None, "code": "Vehicle", "name": "Current position", "lng": pos[0], "lat": pos[1]}
        hazards, closures = hazard_dicts(db, plan.org_id)
        stops = load_stops(db, plan.org_id, remaining_ids)
        new = plan_route(start, [place(s) for s in stops], hazards, closures, optimize=False)
        new["order"] = done + new["order"]
        new["completed"] = done
        new["done_km"] = round(route.get("done_km", 0) + plan.progress_km, 2)
        new["rerouted_at"] = datetime.now(timezone.utc).isoformat()
        plan.route = {**new, **keep}
        plan.progress_km = 0.0
    else:
        stops = load_stops(db, plan.org_id, plan.stop_ids)
        plan.route = {**compute(db, plan.org_id, wh, stops, optimize=True), **keep}
    db.add(plan)


def _touches_hazards(plan: Plan, areas: list) -> bool:
    """True when a plan needs re-planning: its road crosses a hazard, or it carries detours/cautions that may be stale."""
    r = plan.route or {}
    if r.get("diversions") or r.get("blocked") or r.get("caution"):
        return True
    final = r.get("final") or []
    if len(final) < 2:
        return True
    line = LineString(final)
    return any(line.intersects(a) for a in areas)


def reroute_open_plans(db: Session, org_id: int) -> None:
    """Re-plan only the open plans that a hazard or closure can affect (keeps hazard edits fast)."""
    hazards, closures = hazard_dicts(db, org_id)
    areas = [shape(h["geometry"]) for h in hazards] + [circle(c["lng"], c["lat"], c["radius_km"]) for c in closures]
    plans = db.scalars(select(Plan).where(Plan.org_id == org_id, Plan.status.in_(["planned", "active"]))).all()
    for p in plans:
        if not _touches_hazards(p, areas):
            continue
        try:
            reroute_plan(db, p)
        except ValueError:
            continue
    db.commit()


def alerts(db: Session, org_id: int) -> list[dict]:
    out = []
    hz = db.scalars(select(Hazard).where(Hazard.org_id == org_id, Hazard.active.is_(True))).all()
    cl = db.scalars(select(Closure).where(Closure.org_id == org_id, Closure.active.is_(True))).all()
    areas = [(h.name, h.severity, shape(h.geometry)) for h in hz] + [(c.name, "high", circle(c.lng, c.lat, c.radius_km)) for c in cl]
    for v in db.scalars(select(Vehicle).where(Vehicle.org_id == org_id)).all():
        if v.lat is None:
            continue
        p = Point(v.lng, v.lat)
        for name, sev, geom in areas:
            if geom.contains(p):
                out.append({"level": "danger" if sev == "high" else "warning", "text": f"{v.code} is inside {name}"})
        if v.status == "delayed":
            out.append({"level": "warning", "text": f"{v.code} is running late"})
    for p in db.scalars(select(Plan).where(Plan.org_id == org_id, Plan.status.in_(["planned", "active"]))).all():
        m = (p.route or {}).get("metrics", {})
        for d in (p.route or {}).get("diversions", []):
            out.append({"level": "info", "text": f"{p.code} diverted around {d['around']} (+{d['extra_km']} km)"})
        for w in (p.route or {}).get("warnings", []):
            out.append({"level": "warning", "text": f"{p.code}: {w}"})
        if m.get("extra_min", 0) > 30:
            out.append({"level": "warning", "text": f"{p.code} adds {m['extra_min']} min because of diversions"})
    return out


def plan_eta(plan: Plan, speed_kmh: float) -> dict:
    """Next stop and ETAs (real clock) for an active plan."""
    route = plan.route or {}
    legs = route.get("legs", [])
    now = datetime.now(timezone.utc)
    etas, nxt = [], None
    for leg in legs:
        if leg["end_km"] > plan.progress_km:
            hours = (leg["end_km"] - plan.progress_km) / max(1.0, speed_kmh)
            eta = now.timestamp() + hours * 3600
            etas.append({"stop": leg["to"], "stop_id": leg.get("to_id"), "eta": datetime.fromtimestamp(eta, timezone.utc).isoformat()})
            nxt = nxt or leg["to"]
    total = route.get("metrics", {}).get("final_km", 0) or 0
    before = route.get("done_km", 0) or 0
    return {"plan_id": plan.id, "code": plan.code, "progress_km": round(plan.progress_km, 2),
            "total_km": total, "pct": round(100 * (before + plan.progress_km) / (before + total), 1) if total else 0,
            "next_stop": nxt, "etas": etas, "completed": route.get("completed", [])}


__all__ = ["compute", "reroute_plan", "reroute_open_plans", "alerts", "plan_eta", "load_stops", "haversine_km"]
