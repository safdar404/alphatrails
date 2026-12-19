import json
import tempfile

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.auth import verify_password
from app.models import Base, User
from app.seed import SEED, seed, sync_admin


def _db():
    f = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
    eng = create_engine(f"sqlite:///{f.name}")
    Base.metadata.create_all(eng)
    return Session(eng)


def test_private_admin_replaces_demo_logins():
    db = _db()
    seed(db)
    assert sync_admin(db, "owner@example.com", "a-private-test-value") is True
    owner = db.scalars(select(User).where(User.email == "owner@example.com")).one()
    assert owner.role == "admin" and owner.active and verify_password("a-private-test-value", owner.hashed_password)
    demo = [u["email"] for u in json.loads(SEED.read_text())["users"]]
    assert not any(u.active for u in db.scalars(select(User).where(User.email.in_(demo))))


def test_no_password_changes_nothing():
    db = _db()
    seed(db)
    assert sync_admin(db, "owner@example.com", "") is False
    assert all(u.active for u in db.scalars(select(User)))
