"""Load the demo data set (app/seed.json) into an empty database."""
import json
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from .auth import hash_password
from .models import Closure, DropPoint, Hazard, Organization, Plan, User, Vehicle, Warehouse
from .services import compute

SEED = Path(__file__).with_name("seed.json")


def seed(db: Session) -> bool:
    if db.scalars(select(Organization)).first():
        return False
    data = json.loads(SEED.read_text())
    org = Organization(name=data["organization"]["name"])
    db.add(org)
    db.flush()
    for u in data["users"]:
        db.add(User(org_id=org.id, email=u["email"], name=u["name"], role=u["role"],
                    hashed_password=hash_password(u["password"])))
    whs = {}
    for w in data["warehouses"]:
        whs[w["code"]] = Warehouse(org_id=org.id, **w)
        db.add(whs[w["code"]])
    dps = {}
    for d in data["drop_points"]:
        dps[d["code"]] = DropPoint(org_id=org.id, **d)
        db.add(dps[d["code"]])
    db.flush()
    vs = {}
    for v in data["vehicles"]:
        wh = whs[v["warehouse"]]
        vs[v["code"]] = Vehicle(org_id=org.id, code=v["code"], name=v["name"], type=v["type"], plate=v["plate"],
                                capacity_kg=v["capacity_kg"], warehouse_id=wh.id, lat=wh.lat, lng=wh.lng)
        db.add(vs[v["code"]])
    for h in data["hazards"]:
        db.add(Hazard(org_id=org.id, name=h["name"], kind=h["kind"], severity=h["severity"], movement=h["movement"],
                      detail=h["detail"], geometry={"type": "Polygon", "coordinates": [h["coords"]]}))
    for c in data["closures"]:
        db.add(Closure(org_id=org.id, **c))
    db.flush()
    for p in data["plans"]:
        wh, v = whs[p["warehouse"]], vs[p["vehicle"]]
        stops = [dps[c] for c in p["stops"]]
        route = compute(db, org.id, wh, stops, optimize=False)
        plan = Plan(org_id=org.id, code=p["code"], name=p["name"], warehouse_id=wh.id, vehicle_id=v.id,
                    stop_ids=route["order"], route=route, status=p["status"])
        if p["status"] == "active":
            plan.started_at = datetime.now(timezone.utc)
            plan.route = {**route, "demo_loop": True, "tick_at": plan.started_at.isoformat()}
            plan.progress_km = round(route["metrics"]["final_km"] * 0.18, 2)  # already on the road
            v.status = "en_route"
        db.add(plan)
    db.commit()
    return True


def sync_admin(db: Session, email: str, password: str, keep_demo: bool = False) -> bool:
    """Create or update the private admin from environment settings and switch off the public demo logins."""
    if not password:
        return False
    org = db.scalars(select(Organization)).first()
    if not org:
        org = Organization(name="TerraFleet")
        db.add(org)
        db.flush()
    user = db.scalars(select(User).where(User.email == email)).first()
    if user is None:
        user = User(org_id=org.id, email=email, name="Administrator", role="admin", hashed_password="")
        db.add(user)
    user.role, user.active, user.hashed_password = "admin", True, hash_password(password)
    if not keep_demo:
        demo = {u["email"] for u in json.loads(SEED.read_text())["users"]} - {email}
        for u in db.scalars(select(User).where(User.email.in_(demo))):
            u.active = False
    db.commit()
    return True
