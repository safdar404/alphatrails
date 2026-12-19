from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

Lat = Field(ge=-90, le=90)
Lng = Field(ge=-180, le=180)


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---- auth / users ----
class LoginIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1)


class UserOut(ORM):
    id: int
    email: str
    name: str
    role: str
    active: bool


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut
    permissions: list[str]
    organization: str


class UserIn(BaseModel):
    email: EmailStr
    name: str = Field(min_length=1, max_length=120)
    role: Literal["admin", "dispatcher", "viewer"] = "viewer"
    password: str = Field(min_length=8, max_length=128)


class UserPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    role: Literal["admin", "dispatcher", "viewer"] | None = None
    active: bool | None = None
    password: str | None = Field(default=None, min_length=8, max_length=128)


# ---- places ----
class WarehouseIn(BaseModel):
    code: str = Field(min_length=1, max_length=20)
    name: str = Field(min_length=1, max_length=120)
    address: str = Field(default="", max_length=240)
    lat: float = Lat
    lng: float = Lng
    capacity: int = Field(default=0, ge=0)
    contact: str = Field(default="", max_length=60)


class WarehouseOut(WarehouseIn, ORM):
    id: int


class DropPointIn(BaseModel):
    code: str = Field(min_length=1, max_length=20)
    name: str = Field(min_length=1, max_length=120)
    address: str = Field(default="", max_length=240)
    lat: float = Lat
    lng: float = Lng
    window: str = Field(default="", max_length=40)


class DropPointOut(DropPointIn, ORM):
    id: int


class VehicleIn(BaseModel):
    code: str = Field(min_length=1, max_length=20)
    name: str = Field(min_length=1, max_length=120)
    type: Literal["Truck", "Van", "Pickup", "Trailer", "Bike"] = "Truck"
    plate: str = Field(default="", max_length=30)
    capacity_kg: int = Field(default=0, ge=0)
    warehouse_id: int | None = None
    status: Literal["idle", "en_route", "delayed", "maintenance"] = "idle"


class VehicleOut(ORM):
    id: int
    code: str
    name: str
    type: str
    plate: str
    capacity_kg: int
    warehouse_id: int | None
    status: str
    lat: float | None
    lng: float | None
    heading: float
    speed_kmh: float


# ---- hazards ----
class HazardIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    kind: Literal["storm", "snow", "rain", "wind", "flood", "fire"] = "storm"
    severity: Literal["low", "medium", "high"] = "medium"
    movement: str = Field(default="", max_length=60)
    detail: str = Field(default="", max_length=200)
    coordinates: list[list[float]] = Field(min_length=3, description="Outer ring as [lng, lat] pairs")
    active: bool = True

    @field_validator("coordinates")
    @classmethod
    def ring(cls, v):
        for p in v:
            if len(p) != 2 or not (-180 <= p[0] <= 180 and -90 <= p[1] <= 90):
                raise ValueError("Each point must be [lng, lat] within range")
        if v[0] != v[-1]:
            v = v + [v[0]]
        if len(v) < 4:
            raise ValueError("A polygon needs at least 3 distinct points")
        return v


class HazardOut(ORM):
    id: int
    name: str
    kind: str
    severity: str
    movement: str
    detail: str
    geometry: dict
    active: bool


class ClosureIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    reason: str = Field(default="", max_length=200)
    lat: float = Lat
    lng: float = Lng
    radius_km: float = Field(default=5, gt=0, le=200)
    active: bool = True


class ClosureOut(ClosureIn, ORM):
    id: int


# ---- plans ----
class PlanIn(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    warehouse_id: int
    vehicle_id: int | None = None
    stop_ids: list[int] = Field(min_length=1, max_length=40)
    optimize: bool = True
    notes: str = Field(default="", max_length=2000)


class PreviewIn(BaseModel):
    warehouse_id: int
    stop_ids: list[int] = Field(min_length=1, max_length=40)
    optimize: bool = True


class PlanOut(ORM):
    id: int
    code: str
    name: str
    warehouse_id: int
    vehicle_id: int | None
    stop_ids: list
    status: str
    route: dict
    progress_km: float
    notes: str


class InquiryIn(BaseModel):
    kind: Literal["contact", "quote"] = "contact"
    name: str = Field(min_length=1, max_length=120)
    email: EmailStr
    company: str = Field(default="", max_length=160)
    message: str = Field(default="", max_length=4000)
    details: dict = Field(default_factory=dict)
    website: str = Field(default="", max_length=200, description="Leave empty (spam trap)")


class InquiryOut(ORM):
    id: int
    kind: str
    name: str
    email: str
    company: str
    message: str
    details: dict
    status: str
    created_at: datetime


class InquiryPatch(BaseModel):
    status: Literal["new", "contacted", "closed"]
