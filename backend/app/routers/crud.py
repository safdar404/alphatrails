"""Generic organisation-scoped CRUD router for simple map entities."""
from typing import Callable

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from ..auth import current_user, require
from ..db import get_db
from ..models import User


def make_crud(model, schema_in, schema_out, prefix: str, label: str,
              to_model: Callable | None = None, after_change: Callable | None = None,
              search_fields=("code", "name")) -> APIRouter:
    r = APIRouter(prefix=prefix, tags=[label])
    convert = to_model or (lambda data: data.model_dump())

    def get_owned(db: Session, user: User, item_id: int):
        obj = db.get(model, item_id)
        if not obj or obj.org_id != user.org_id:
            raise HTTPException(404, f"{label} not found")
        return obj

    def check_code(db, user, code, exclude_id=None):
        if not hasattr(model, "code"):
            return
        q = select(model).where(model.org_id == user.org_id, model.code == code)
        found = db.scalars(q).first()
        if found and found.id != exclude_id:
            raise HTTPException(409, f"{label} code '{code}' is already in use")

    @r.get("", response_model=list[schema_out])
    def list_items(q: str = Query("", max_length=80), db: Session = Depends(get_db), user: User = Depends(current_user)):
        stmt = select(model).where(model.org_id == user.org_id)
        if q:
            like = f"%{q.strip()}%"
            cols = [getattr(model, f) for f in search_fields if hasattr(model, f)]
            stmt = stmt.where(or_(*[c.ilike(like) for c in cols]))
        order = model.code if hasattr(model, "code") else model.id
        return db.scalars(stmt.order_by(order)).all()

    @r.get("/{item_id}", response_model=schema_out)
    def get_item(item_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
        return get_owned(db, user, item_id)

    @r.post("", response_model=schema_out, status_code=201)
    def create_item(data: schema_in, db: Session = Depends(get_db), user: User = Depends(require("edit"))):
        values = convert(data)
        if "code" in values:
            check_code(db, user, values["code"])
        obj = model(org_id=user.org_id, **values)
        db.add(obj)
        db.commit()
        db.refresh(obj)
        if after_change:
            after_change(db, user.org_id)
        return obj

    @r.put("/{item_id}", response_model=schema_out)
    def update_item(item_id: int, data: schema_in, db: Session = Depends(get_db), user: User = Depends(require("edit"))):
        obj = get_owned(db, user, item_id)
        values = convert(data)
        if "code" in values:
            check_code(db, user, values["code"], exclude_id=obj.id)
        for k, v in values.items():
            setattr(obj, k, v)
        db.commit()
        db.refresh(obj)
        if after_change:
            after_change(db, user.org_id)
        return obj

    @r.delete("/{item_id}", status_code=204)
    def delete_item(item_id: int, db: Session = Depends(get_db), user: User = Depends(require("edit"))):
        obj = get_owned(db, user, item_id)
        db.delete(obj)
        db.commit()
        if after_change:
            after_change(db, user.org_id)
        return None

    return r
