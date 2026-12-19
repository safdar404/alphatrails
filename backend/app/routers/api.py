import time
from collections import defaultdict, deque
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from shapely.geometry import LineString
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import schemas as S
from ..auth import PERMISSIONS, create_token, current_user, hash_password, require, verify_password
from ..config import settings
from ..db import get_db
from ..models import Closure, DropPoint, Hazard, Inquiry, Organization, Plan, User, Vehicle, Warehouse
from ..routing import point_at_km
from ..tracking import catch_up, snapshot
from ..services import alerts, compute, load_stops, plan_eta, reroute_open_plans, reroute_plan
from .crud import make_crud

router = APIRouter(prefix="/api")


# ---------------- auth ----------------
@router.post("/auth/login", response_model=S.TokenOut, tags=["auth"])
def login(data: S.LoginIn, request: Request, db: Session = Depends(get_db)):
    _rate_limit(request, limit=10, window=60.0, bucket="login")
    request.state.audit_user = data.email.lower()
    user = db.scalars(select(User).where(func.lower(User.email) == data.email.lower())).first()
    if not user or not user.active or not verify_password(data.password, user.hashed_password):
        raise HTTPException(401, "Incorrect email or password")
    org = db.get(Organization, user.org_id)
    return {"access_token": create_token(user), "user": user, "permissions": PERMISSIONS[user.role],
            "organization": org.name if org else ""}


@router.get("/auth/me", response_model=S.TokenOut, tags=["auth"])
def me(user: User = Depends(current_user), db: Session = Depends(get_db)):
    org = db.get(Organization, user.org_id)
    return {"access_token": create_token(user), "user": user, "permissions": PERMISSIONS[user.role],
            "organization": org.name if org else ""}


# ---------------- users ----------------
@router.get("/users", response_model=list[S.UserOut], tags=["users"])
def list_users(db: Session = Depends(get_db), user: User = Depends(require("manage_users"))):
    return db.scalars(select(User).where(User.org_id == user.org_id).order_by(User.name)).all()


@router.get("/roles", tags=["users"])
def roles(_: User = Depends(current_user)):
    return PERMISSIONS


@router.post("/users", response_model=S.UserOut, status_code=201, tags=["users"])
def create_user(data: S.UserIn, db: Session = Depends(get_db), user: User = Depends(require("manage_users"))):
    if db.scalars(select(User).where(func.lower(User.email) == data.email.lower())).first():
        raise HTTPException(409, "A user with this email already exists")
    u = User(org_id=user.org_id, email=data.email.lower(), name=data.name, role=data.role,
             hashed_password=hash_password(data.password))
    db.add(u)
    db.commit()
    db.refresh(u)
    return u


@router.patch("/users/{uid}", response_model=S.UserOut, tags=["users"])
def update_user(uid: int, data: S.UserPatch, db: Session = Depends(get_db), user: User = Depends(require("manage_users"))):
    u = db.get(User, uid)
    if not u or u.org_id != user.org_id:
        raise HTTPException(404, "User not found")
    if u.id == user.id and (data.role not in (None, "admin") or data.active is False):
        raise HTTPException(400, "You cannot remove your own admin access")
    for k, v in data.model_dump(exclude_unset=True).items():
        if k == "password":
            u.hashed_password = hash_password(v)
        else:
            setattr(u, k, v)
    db.commit()
    db.refresh(u)
    return u


@router.delete("/users/{uid}", status_code=204, tags=["users"])
def delete_user(uid: int, db: Session = Depends(get_db), user: User = Depends(require("manage_users"))):
    u = db.get(User, uid)
    if not u or u.org_id != user.org_id:
        raise HTTPException(404, "User not found")
    if u.id == user.id:
        raise HTTPException(400, "You cannot delete your own account")
    db.delete(u)
    db.commit()


# ---------------- places, fleet, closures ----------------
router.include_router(make_crud(Warehouse, S.WarehouseIn, S.WarehouseOut, "/warehouses", "Warehouse",
                                search_fields=("code", "name", "address")))
router.include_router(make_crud(DropPoint, S.DropPointIn, S.DropPointOut, "/drop-points", "Drop point",
                                search_fields=("code", "name", "address")))


def _vehicle_values(data: S.VehicleIn) -> dict:
    return data.model_dump()


router.include_router(make_crud(Vehicle, S.VehicleIn, S.VehicleOut, "/vehicles", "Vehicle",
                                to_model=_vehicle_values, search_fields=("code", "name", "plate", "type")))
router.include_router(make_crud(Closure, S.ClosureIn, S.ClosureOut, "/closures", "Closure",
                                after_change=reroute_open_plans, search_fields=("name", "reason")))


def _hazard_values(data: S.HazardIn) -> dict:
    v = data.model_dump()
    v["geometry"] = {"type": "Polygon", "coordinates": [v.pop("coordinates")]}
    return v


router.include_router(make_crud(Hazard, S.HazardIn, S.HazardOut, "/hazards", "Hazard",
                                to_model=_hazard_values, after_change=reroute_open_plans,
                                search_fields=("name", "kind", "detail")))


# ---------------- plans ----------------
def _owned_plan(db, user, pid) -> Plan:
    p = db.get(Plan, pid)
    if not p or p.org_id != user.org_id:
        raise HTTPException(404, "Plan not found")
    return p


def _wh(db, user, wid) -> Warehouse:
    wh = db.get(Warehouse, wid)
    if not wh or wh.org_id != user.org_id:
        raise HTTPException(404, "Warehouse not found")
    return wh


@router.get("/plans", response_model=list[S.PlanOut], tags=["plans"])
def list_plans(status: str = "", db: Session = Depends(get_db), user: User = Depends(current_user)):
    catch_up()
    db.expire_all()
    q = select(Plan).where(Plan.org_id == user.org_id)
    if status:
        q = q.where(Plan.status == status)
    return db.scalars(q.order_by(Plan.id.desc())).all()


@router.get("/plans/{pid}", response_model=S.PlanOut, tags=["plans"])
def get_plan(pid: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    return _owned_plan(db, user, pid)


@router.post("/plans/preview", tags=["plans"])
def preview(data: S.PreviewIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    wh = _wh(db, user, data.warehouse_id)
    try:
        stops = load_stops(db, user.org_id, data.stop_ids)
    except ValueError as e:
        raise HTTPException(422, str(e))
    return compute(db, user.org_id, wh, stops, data.optimize)


@router.post("/plans", response_model=S.PlanOut, status_code=201, tags=["plans"])
def create_plan(data: S.PlanIn, db: Session = Depends(get_db), user: User = Depends(require("dispatch"))):
    wh = _wh(db, user, data.warehouse_id)
    if data.vehicle_id is not None:
        v = db.get(Vehicle, data.vehicle_id)
        if not v or v.org_id != user.org_id:
            raise HTTPException(404, "Vehicle not found")
    try:
        stops = load_stops(db, user.org_id, data.stop_ids)
    except ValueError as e:
        raise HTTPException(422, str(e))
    route = compute(db, user.org_id, wh, stops, data.optimize)
    n = (db.scalar(select(func.max(Plan.id))) or 0) + 1
    plan = Plan(org_id=user.org_id, code=f"P-{1000 + n}", name=data.name,
                warehouse_id=wh.id, vehicle_id=data.vehicle_id, stop_ids=route["order"],
                route=route, notes=data.notes)
    db.add(plan)
    db.commit()
    db.refresh(plan)
    return plan


@router.post("/plans/{pid}/dispatch", response_model=S.PlanOut, tags=["plans"])
def dispatch(pid: int, db: Session = Depends(get_db), user: User = Depends(require("dispatch"))):
    p = _owned_plan(db, user, pid)
    if p.status != "planned":
        raise HTTPException(400, f"Only planned routes can be dispatched (this one is {p.status})")
    if p.vehicle_id is None:
        raise HTTPException(400, "Assign a vehicle before dispatching")
    busy = db.scalars(select(Plan).where(Plan.vehicle_id == p.vehicle_id, Plan.status == "active")).first()
    if busy:
        raise HTTPException(409, f"Vehicle is already on {busy.code}")
    reroute_plan(db, p)  # use the latest hazards
    p.status, p.progress_km, p.started_at = "active", 0.0, datetime.now(timezone.utc)
    v = db.get(Vehicle, p.vehicle_id)
    if v:
        v.status = "en_route"
        v.lng, v.lat = p.route["final"][0]
    db.commit()
    db.refresh(p)
    return p


@router.post("/plans/{pid}/reroute", response_model=S.PlanOut, tags=["plans"])
def reroute(pid: int, db: Session = Depends(get_db), user: User = Depends(require("dispatch"))):
    p = _owned_plan(db, user, pid)
    if p.status not in ("planned", "active"):
        raise HTTPException(400, "Only planned or active routes can be re-routed")
    try:
        reroute_plan(db, p)
    except ValueError as e:
        raise HTTPException(422, str(e))
    db.commit()
    db.refresh(p)
    return p


@router.post("/plans/{pid}/{action}", response_model=S.PlanOut, tags=["plans"])
def finish(pid: int, action: str, db: Session = Depends(get_db), user: User = Depends(require("dispatch"))):
    if action not in ("complete", "cancel"):
        raise HTTPException(404, "Unknown action")
    p = _owned_plan(db, user, pid)
    if p.status in ("completed", "cancelled"):
        raise HTTPException(400, f"Plan is already {p.status}")
    p.status = "completed" if action == "complete" else "cancelled"
    if p.vehicle_id:
        v = db.get(Vehicle, p.vehicle_id)
        if v:
            v.status, v.speed_kmh = "idle", 0
    db.commit()
    db.refresh(p)
    return p


@router.delete("/plans/{pid}", status_code=204, tags=["plans"])
def delete_plan(pid: int, db: Session = Depends(get_db), user: User = Depends(require("dispatch"))):
    p = _owned_plan(db, user, pid)
    if p.status == "active":
        raise HTTPException(400, "Cancel the plan before deleting it")
    db.delete(p)
    db.commit()


# ---------------- dashboard ----------------
@router.get("/stats", tags=["dashboard"])
def stats(db: Session = Depends(get_db), user: User = Depends(current_user)):
    catch_up()
    db.expire_all()
    org = user.org_id

    def count(model, *where):
        return db.scalar(select(func.count()).select_from(model).where(model.org_id == org, *where)) or 0

    vehicles = db.scalars(select(Vehicle).where(Vehicle.org_id == org)).all()
    by_status = {}
    for v in vehicles:
        by_status[v.status] = by_status.get(v.status, 0) + 1
    active = db.scalars(select(Plan).where(Plan.org_id == org, Plan.status == "active")).all()
    return {
        "warehouses": count(Warehouse), "drop_points": count(DropPoint), "vehicles": len(vehicles),
        "vehicles_by_status": by_status,
        "plans_active": len(active), "plans_planned": count(Plan, Plan.status == "planned"),
        "plans_completed": count(Plan, Plan.status == "completed"),
        "hazards": count(Hazard, Hazard.active.is_(True)), "closures": count(Closure, Closure.active.is_(True)),
        "active_plans": [plan_eta(p, settings.avg_speed_kmh) for p in active],
        "alerts": alerts(db, org),
    }


@router.get("/health", tags=["dashboard"])
def health():
    return {"status": "ok", "realtime": "websocket" if settings.tracking_mode == "background" else "poll"}


@router.get("/tracking/snapshot", tags=["dashboard"])
def tracking_snapshot(user: User = Depends(current_user)):
    catch_up()
    return snapshot(user.org_id).get(user.org_id) or {"type": "tick", "vehicles": [], "plans": []}


# ---------------- public website ----------------
_hits: dict[str, deque] = defaultdict(deque)


def _rate_limit(request: Request, limit: int = 5, window: float = 60.0, bucket: str = "public"):
    ip = request.client.host if request.client else "unknown"
    key = f"{bucket}:{ip}"
    q, t = _hits[key], time.monotonic()
    while q and t - q[0] > window:
        q.popleft()
    if len(q) >= limit:
        raise HTTPException(429, "Too many requests. Please try again in a minute.")
    q.append(t)


def _public_org(db: Session) -> Organization:
    org = db.scalars(select(Organization).order_by(Organization.id)).first()
    if not org:
        raise HTTPException(404, "No organisation configured")
    return org


@router.get("/public/network", tags=["public"])
def public_network(db: Session = Depends(get_db)):
    catch_up()
    db.expire_all()
    org = _public_org(db)

    def count(model, *where):
        return db.scalar(select(func.count()).select_from(model).where(model.org_id == org.id, *where)) or 0

    hubs = db.scalars(select(Warehouse).where(Warehouse.org_id == org.id).order_by(Warehouse.code)).all()
    return {"organization": org.name, "warehouses": len(hubs), "drop_points": count(DropPoint), "vehicles": count(Vehicle),
            "active_routes": count(Plan, Plan.status == "active"), "completed_routes": count(Plan, Plan.status == "completed"),
            "hubs": [{"code": h.code, "name": h.name, "lat": round(h.lat, 3), "lng": round(h.lng, 3)} for h in hubs]}


@router.get("/public/live", tags=["public"])
def public_live(request: Request, routes: bool = False, db: Session = Depends(get_db)):
    """Live road-fleet picture for the public website: truck positions, current runs, hazards and closures."""
    _rate_limit(request, limit=40)
    catch_up()
    db.expire_all()
    org = _public_org(db)
    whs = {w.id: w for w in db.scalars(select(Warehouse).where(Warehouse.org_id == org.id)).all()}
    drops = {d.id: d.name for d in db.scalars(select(DropPoint).where(DropPoint.org_id == org.id)).all()}
    active = {p.vehicle_id: p for p in db.scalars(select(Plan).where(Plan.org_id == org.id, Plan.status == "active")).all()}
    trucks, lines = [], []
    for v in db.scalars(select(Vehicle).where(Vehicle.org_id == org.id).order_by(Vehicle.code)).all():
        if v.lat is None or v.lng is None:
            continue
        t = {"code": v.code, "name": v.name, "type": v.type, "status": v.status, "lat": round(v.lat, 4), "lng": round(v.lng, 4),
             "heading": round(v.heading or 0, 1), "speed_kmh": round(v.speed_kmh or 0, 1)}
        p = active.get(v.id)
        if p:
            eta = plan_eta(p, settings.avg_speed_kmh)
            nxt = next((x["stop_id"] for x in eta["etas"]), None)
            wh = whs.get(p.warehouse_id)
            t.update({"plan": p.code, "route": p.name, "origin": wh.name if wh else "", "next_stop": drops.get(nxt),
                      "eta": eta["etas"][0]["eta"] if eta["etas"] else None, "pct": round(eta["pct"], 1),
                      "delivered": len(eta["completed"]), "stops": len(p.stop_ids or []),
                      "road_km": (p.route or {}).get("metrics", {}).get("final_km"),
                      "detour": [d["around"] for d in (p.route or {}).get("diversions", [])]})
            if routes and (p.route or {}).get("final"):
                ln = LineString(p.route["final"]).simplify(0.01, preserve_topology=False)
                lines.append({"plan": p.code, "coords": [[round(x, 3), round(y, 3)] for x, y in ln.coords]})
        trucks.append(t)
    hz = db.scalars(select(Hazard).where(Hazard.org_id == org.id, Hazard.active.is_(True))).all()
    cl = db.scalars(select(Closure).where(Closure.org_id == org.id, Closure.active.is_(True))).all()
    out = {"at": datetime.now(timezone.utc).isoformat(), "organization": org.name, "trucks": trucks,
           "hazards": [{"name": h.name, "kind": h.kind, "severity": h.severity, "detail": h.detail,
                        "coords": h.geometry["coordinates"][0]} for h in hz],
           "closures": [{"name": c.name, "reason": c.reason, "lat": c.lat, "lng": c.lng, "radius_km": c.radius_km} for c in cl],
           "hubs": [{"code": w.code, "name": w.name, "lat": round(w.lat, 3), "lng": round(w.lng, 3)} for w in whs.values()]}
    if routes:
        out["routes"] = lines
    return out


@router.get("/public/track/{code}", tags=["public"])
def public_track(code: str, request: Request, db: Session = Depends(get_db)):
    _rate_limit(request, limit=30)
    catch_up()
    db.expire_all()
    org = _public_org(db)
    p = db.scalars(select(Plan).where(Plan.org_id == org.id, func.upper(Plan.code) == code.strip().upper())).first()
    if not p:
        raise HTTPException(404, "No shipment found with that tracking number")
    route = p.route or {}
    wh = db.get(Warehouse, p.warehouse_id)
    eta = plan_eta(p, settings.avg_speed_kmh)
    names = {d.id: d.name for d in db.scalars(select(DropPoint).where(DropPoint.id.in_(p.stop_ids or [0]))).all()}
    pos, path = None, None
    if route.get("final"):
        line = route["final"]
        if p.status == "active":
            at, heading = point_at_km(line, p.progress_km)
            v = db.get(Vehicle, p.vehicle_id) if p.vehicle_id else None
            pos = {"lat": round(at[1], 6), "lng": round(at[0], 6), "heading": round(heading, 1),
                   "speed_kmh": round(v.speed_kmh or 0, 1) if v else 0, "vehicle": v.code if v else None,
                   "vehicle_name": v.name if v else None, "progress_km": round(p.progress_km, 2)}
        # road geometry of the run (lightly simplified) so the map can draw the route the truck is driving
        path = [[round(x, 5), round(y, 5)] for x, y in LineString(line).simplify(0.0001, preserve_topology=False).coords]
    stops = []
    coords = {d.id: (d.lat, d.lng) for d in db.scalars(select(DropPoint).where(DropPoint.id.in_(p.stop_ids or [0]))).all()}
    for leg in route.get("legs", []):
        if leg.get("to_id") is None:
            continue
        done = p.status == "completed" or leg["to_id"] in eta["completed"] or (p.status == "active" and leg["end_km"] <= p.progress_km)
        e = next((x["eta"] for x in eta["etas"] if x["stop_id"] == leg["to_id"]), None)
        ll = coords.get(leg["to_id"])
        stops.append({"code": leg["to"], "name": names.get(leg["to_id"], leg["to"]), "delivered": bool(done), "eta": None if done else e,
                      "lat": ll[0] if ll else None, "lng": ll[1] if ll else None, "km": leg.get("end_km")})
    diverted = [d["around"] for d in route.get("diversions", [])]
    return {"code": p.code, "status": p.status, "origin": wh.name if wh else "", "pct": 100.0 if p.status == "completed" else eta["pct"],
            "next_stop": names.get(next((x["stop_id"] for x in eta["etas"]), None)), "stops": stops, "position": pos,
            "diverted_around": diverted, "distance_km": route.get("metrics", {}).get("final_km"), "path": path,
            "origin_point": {"lat": wh.lat, "lng": wh.lng} if wh else None}


@router.post("/public/inquiries", status_code=201, tags=["public"])
def create_inquiry(data: S.InquiryIn, request: Request, db: Session = Depends(get_db)):
    _rate_limit(request)
    if data.website:  # spam trap filled in by bots
        return {"ok": True}
    inq = Inquiry(kind=data.kind, name=data.name.strip(), email=data.email.lower(), company=data.company.strip(),
                  message=data.message.strip(), details=data.details)
    db.add(inq)
    db.commit()
    return {"ok": True, "id": inq.id}


@router.get("/inquiries", response_model=list[S.InquiryOut], tags=["inquiries"])
def list_inquiries(db: Session = Depends(get_db), _: User = Depends(require("edit"))):
    return db.scalars(select(Inquiry).order_by(Inquiry.id.desc()).limit(500)).all()


@router.patch("/inquiries/{iid}", response_model=S.InquiryOut, tags=["inquiries"])
def update_inquiry(iid: int, data: S.InquiryPatch, db: Session = Depends(get_db), _: User = Depends(require("edit"))):
    inq = db.get(Inquiry, iid)
    if not inq:
        raise HTTPException(404, "Request not found")
    inq.status = data.status
    db.commit()
    db.refresh(inq)
    return inq
