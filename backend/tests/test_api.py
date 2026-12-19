import os
import tempfile

_db = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
os.environ["DATABASE_URL"] = f"sqlite:///{_db.name}"
os.environ["SECRET_KEY"] = "test-secret-key-for-terrafleet-tests-0123456789"
os.environ["TRACKING_INTERVAL_S"] = "0"  # drive ticks manually in tests
os.environ["TRACKING_MODE"] = "off"
os.environ["OSRM_URL"] = ""  # straight-line routing keeps tests offline and deterministic

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402
from app.tracking import advance  # noqa: E402


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture(autouse=True)
def reset_rate_limit_state():
    # Each test gets a clean in-memory throttle; the dedicated rate-limit test
    # still verifies that repeated attempts within one test are blocked.
    from app.routers.api import _hits

    _hits.clear()
    yield
    _hits.clear()


def token(client, email="admin@terrafleet.io", pw="Admin@123"):
    r = client.post("/api/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_login_and_me(client):
    assert client.post("/api/auth/login", json={"email": "admin@terrafleet.io", "password": "nope"}).status_code == 401
    h = token(client)
    me = client.get("/api/auth/me", headers=h).json()
    assert me["user"]["role"] == "admin" and "manage_users" in me["permissions"]
    assert client.get("/api/warehouses").status_code == 401


def test_login_rate_limit(client):
    from app.routers.api import _hits

    _hits.clear()
    payload = {"email": "admin@terrafleet.io", "password": "incorrect"}
    for _ in range(10):
        assert client.post("/api/auth/login", json=payload).status_code == 401
    assert client.post("/api/auth/login", json=payload).status_code == 429
    _hits.clear()


def test_seed_and_stats(client):
    h = token(client)
    s = client.get("/api/stats", headers=h).json()
    assert s["warehouses"] == 46 and s["drop_points"] == 76 and s["vehicles"] == 53
    assert s["plans_active"] == 53 and s["hazards"] == 14 and s["closures"] == 4
    assert any("diverted" in a["text"] for a in s["alerts"])


def test_seeded_plan_has_diversion(client):
    h = token(client)
    plans = client.get("/api/plans", headers=h).json()
    p1001 = next(p for p in plans if p["code"] == "P-1001")
    r = p1001["route"]
    assert r["diversions"] and r["blocked"]
    assert r["metrics"]["final_km"] > r["metrics"]["planned_km"]
    assert len(r["legs"]) == 4


def test_crud_and_search(client):
    h = token(client)
    body = {"code": "WH-99", "name": "Test Yard", "address": "Test", "lat": 30.0, "lng": -95.0, "capacity": 10}
    r = client.post("/api/warehouses", json=body, headers=h)
    assert r.status_code == 201
    wid = r.json()["id"]
    assert client.post("/api/warehouses", json=body, headers=h).status_code == 409  # duplicate code
    assert [w["code"] for w in client.get("/api/warehouses?q=test yard", headers=h).json()] == ["WH-99"]
    assert client.get("/api/warehouses?q=zzzz<script>", headers=h).json() == []
    body["name"] = "Renamed"
    assert client.put(f"/api/warehouses/{wid}", json=body, headers=h).json()["name"] == "Renamed"
    assert client.delete(f"/api/warehouses/{wid}", headers=h).status_code == 204
    assert client.get(f"/api/warehouses/{wid}", headers=h).status_code == 404
    bad = {**body, "lat": 123}
    assert client.post("/api/warehouses", json=bad, headers=h).status_code == 422


def test_roles(client):
    v = token(client, "viewer@terrafleet.io", "Viewer@123")
    assert client.get("/api/vehicles", headers=v).status_code == 200
    assert client.post("/api/vehicles", json={"code": "X", "name": "X"}, headers=v).status_code == 403
    assert client.get("/api/users", headers=v).status_code == 403
    d = token(client, "dispatch@terrafleet.io", "Dispatch@123")
    assert client.post("/api/vehicles", json={"code": "V-900", "name": "Test"}, headers=d).status_code == 201
    assert client.get("/api/users", headers=d).status_code == 403


def test_user_management(client):
    h = token(client)
    r = client.post("/api/users", json={"email": "new@terrafleet.io", "name": "New", "role": "dispatcher",
                                        "password": "Password1!"}, headers=h)
    assert r.status_code == 201
    uid = r.json()["id"]
    assert client.patch(f"/api/users/{uid}", json={"role": "viewer"}, headers=h).json()["role"] == "viewer"
    me = client.get("/api/auth/me", headers=h).json()["user"]["id"]
    assert client.patch(f"/api/users/{me}", json={"role": "viewer"}, headers=h).status_code == 400
    assert client.delete(f"/api/users/{uid}", headers=h).status_code == 204


def test_plan_lifecycle_and_tracking(client):
    h = token(client)
    whs = client.get("/api/warehouses", headers=h).json()
    dps = {d["code"]: d["id"] for d in client.get("/api/drop-points", headers=h).json()}
    wh = next(w for w in whs if w["code"] == "WH-01")
    veh = client.post("/api/vehicles", json={"code": "V-T1", "name": "Test Van", "warehouse_id": wh["id"]}, headers=h).json()
    stops = [dps["DP-07"], dps["DP-03"], dps["DP-01"]]
    prev = client.post("/api/plans/preview", json={"warehouse_id": wh["id"], "stop_ids": stops}, headers=h).json()
    assert prev["order_codes"][0] in ("DP-07", "DP-01")  # nearest first
    r = client.post("/api/plans", json={"name": "Test run", "warehouse_id": wh["id"], "vehicle_id": veh["id"],
                                        "stop_ids": stops}, headers=h)
    assert r.status_code == 201
    pid = r.json()["id"]
    assert r.json()["code"].startswith("P-10")
    assert client.post(f"/api/plans/{pid}/dispatch", headers=h).json()["status"] == "active"
    assert client.post(f"/api/plans/{pid}/dispatch", headers=h).status_code == 400
    msgs = advance(60)
    org_msg = next(iter(msgs.values()))
    moved = next(v for v in org_msg["vehicles"] if v["code"] == "V-T1")
    assert moved["status"] in ("en_route", "delayed") and moved["speed_kmh"] > 0
    plan = client.get(f"/api/plans/{pid}", headers=h).json()
    assert plan["progress_km"] > 0
    # a new closure on the route triggers re-routing of the active plan from the vehicle's position
    rr = client.post(f"/api/plans/{pid}/reroute", headers=h).json()
    assert rr["route"]["final"] and rr["status"] == "active"
    assert client.post(f"/api/plans/{pid}/cancel", headers=h).json()["status"] == "cancelled"
    assert client.delete(f"/api/plans/{pid}", headers=h).status_code == 204


def test_hazard_triggers_reroute(client):
    h = token(client)
    p3 = next(p for p in client.get("/api/plans", headers=h).json() if p["code"] == "P-1003")
    before = p3["route"]["metrics"]["final_km"]
    # high-severity storm across the Austin -> San Antonio leg
    poly = [[-98.2, 30.1], [-97.6, 30.1], [-97.6, 29.7], [-98.2, 29.7]]
    r = client.post("/api/hazards", json={"name": "Test Cell", "kind": "storm", "severity": "high", "coordinates": poly},
                    headers=h)
    assert r.status_code == 201
    after = next(p for p in client.get("/api/plans", headers=h).json() if p["code"] == "P-1003")
    assert after["route"]["metrics"]["extra_km"] > 0 or after["route"]["metrics"]["final_km"] > before
    assert any(d["around"] == "Test Cell" for d in after["route"]["diversions"])
    client.delete(f"/api/hazards/{r.json()['id']}", headers=h)
    bad = client.post("/api/hazards", json={"name": "x", "coordinates": [[0, 0], [1, 1]]}, headers=h)
    assert bad.status_code == 422


def test_websocket_requires_token(client):
    from starlette.websockets import WebSocketDisconnect
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws/tracking?token=bad") as ws:
            ws.receive_json()


def test_public_site(client):
    net = client.get("/api/public/network").json()
    assert net["warehouses"] == len(net["hubs"]) >= 3
    tr = client.get("/api/public/track/p-1001").json()
    assert tr["code"] == "P-1001" and tr["stops"] and "position" in tr
    assert client.get("/api/public/track/NOPE").status_code == 404
    r = client.post("/api/public/inquiries", json={"kind": "quote", "name": "Ali", "email": "ali@example.com",
                                                   "details": {"from": "Houston", "to": "Dubai"}})
    assert r.status_code == 201
    assert client.post("/api/public/inquiries", json={"name": "x", "email": "bad"}).status_code == 422
    h = token(client)
    items = client.get("/api/inquiries", headers=h).json()
    assert items[0]["email"] == "ali@example.com"
    assert client.patch(f"/api/inquiries/{items[0]['id']}", json={"status": "contacted"}, headers=h).json()["status"] == "contacted"
    v = token(client, "viewer@terrafleet.io", "Viewer@123")
    assert client.get("/api/inquiries", headers=v).status_code == 403


def test_on_request_tracking_and_demo_loop(client, monkeypatch):
    from datetime import datetime, timedelta, timezone
    from app import tracking
    from app.config import settings
    from app.db import SessionLocal
    from app.models import Plan
    monkeypatch.setattr(settings, "tracking_mode", "on_request")
    monkeypatch.setattr(tracking, "_last_catch_up", 0.0)
    h = token(client)
    assert client.get("/api/health").json()["realtime"] == "poll"
    with SessionLocal() as db:  # pretend 60 s passed since the last update of P-1002
        p = db.query(Plan).filter_by(code="P-1002").one()
        before = p.progress_km
        p.route = {**p.route, "tick_at": (datetime.now(timezone.utc) - timedelta(seconds=60)).isoformat()}
        db.commit()
    snap = client.get("/api/tracking/snapshot", headers=h).json()
    after = next(x for x in snap["plans"] if x["code"] == "P-1002")["progress_km"]
    assert after > before
    with SessionLocal() as db:  # finish it long ago: the demo loop restarts it
        p = db.query(Plan).filter_by(code="P-1002").one()
        p.status = "completed"
        p.route = {**p.route, "completed_at": (datetime.now(timezone.utc) - timedelta(seconds=120)).isoformat()}
        db.commit()
    monkeypatch.setattr(tracking, "_last_catch_up", 0.0)
    client.get("/api/tracking/snapshot", headers=h)
    with SessionLocal() as db:
        p = db.query(Plan).filter_by(code="P-1002").one()
        assert p.status == "active" and p.route.get("demo_loop")


def test_admin_dashboard(client):
    h = token(client)
    client.post("/api/warehouses", json={"code": "WH-77", "name": "Audit Yard", "lat": 30, "lng": -95}, headers=h)
    ov = client.get("/api/admin/overview", headers=h).json()
    assert ov["database"]["engine"] == "sqlite" and ov["counts"]["warehouses"] >= 4
    assert "audit_log" in ov["database"]["tables"] and ov["activity_24h"]["changes"] >= 1
    act = client.get("/api/admin/activity", headers=h).json()
    assert act[0]["method"] in ("POST", "PUT", "PATCH", "DELETE") and act[0]["user"]
    assert act[0]["at"].endswith("+00:00")
    assert any(a["path"] == "/api/auth/login" and a["user"] == "admin@terrafleet.io" for a in act)
    users = client.get("/api/admin/tables/users", headers=h).json()
    assert "hashed_password" not in users["columns"] and users["total"] >= 3
    plans = client.get("/api/admin/tables/plans?limit=5", headers=h).json()
    assert isinstance(plans["rows"][0]["route"], str)
    assert client.get("/api/admin/tables/secrets", headers=h).status_code == 404
    d = token(client, "dispatch@terrafleet.io", "Dispatch@123")
    assert client.get("/api/admin/overview", headers=d).status_code == 403


def test_public_live_fleet(client):
    live = client.get("/api/public/live?routes=true").json()
    assert live["trucks"] and live["hubs"] and "routes" in live
    moving = [t for t in live["trucks"] if t.get("plan")]
    assert moving and {"route", "next_stop", "pct", "road_km"} <= set(moving[0])
    assert "routes" not in client.get("/api/public/live").json()
