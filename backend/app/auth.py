from datetime import datetime, timedelta, timezone

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from passlib.context import CryptContext
from sqlalchemy.orm import Session

from .config import settings
from .db import get_db
from .models import User

pwd = CryptContext(schemes=["bcrypt"], deprecated="auto")
oauth2 = OAuth2PasswordBearer(tokenUrl="/api/auth/login")
ALGO = "HS256"

# What each role may do. Used by the API and shown in the Users screen.
PERMISSIONS = {
    "admin": ["view", "edit", "dispatch", "manage_users"],
    "dispatcher": ["view", "edit", "dispatch"],
    "viewer": ["view"],
}


def hash_password(p: str) -> str:
    return pwd.hash(p)


def verify_password(p: str, h: str) -> bool:
    try:
        return pwd.verify(p, h)
    except ValueError:
        return False


def create_token(user: User) -> str:
    exp = datetime.now(timezone.utc) + timedelta(minutes=settings.token_minutes)
    return jwt.encode({"sub": str(user.id), "role": user.role, "org": user.org_id, "exp": exp},
                      settings.secret_key, algorithm=ALGO)


def decode_token(token: str) -> dict:
    return jwt.decode(token, settings.secret_key, algorithms=[ALGO])


def current_user(token: str = Depends(oauth2), db: Session = Depends(get_db)) -> User:
    err = HTTPException(status.HTTP_401_UNAUTHORIZED, "Session expired. Please sign in again.",
                        headers={"WWW-Authenticate": "Bearer"})
    try:
        uid = int(decode_token(token)["sub"])
    except (jwt.PyJWTError, KeyError, ValueError):
        raise err
    user = db.get(User, uid)
    if not user or not user.active:
        raise err
    return user


def require(permission: str):
    def dep(user: User = Depends(current_user)) -> User:
        if permission not in PERMISSIONS.get(user.role, []):
            raise HTTPException(status.HTTP_403_FORBIDDEN, f"Your role ({user.role}) cannot {permission.replace('_', ' ')}.")
        return user
    return dep
