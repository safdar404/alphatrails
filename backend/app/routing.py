"""Route planning with hazard and closure avoidance.

Coordinates are [lng, lat] (GeoJSON order). Geometry work is done with
Shapely in degrees; distances are measured with the haversine formula.

Rules:
* High-severity hazards and active road closures BLOCK a route: the leg is
  diverted around the area along its buffered outline (shorter side).
* Medium and low hazards do not block, but the parts of the route inside
  them are returned as CAUTION segments.
* When OSRM_URL is configured, each leg follows the road network; a blocked
  leg is detoured over real alternate roads (OSRM alternatives, then via points
  on growing rings around the blocked area, keeping the shortest clear route). If OSRM fails, the
  planner falls back to geometric legs so planning never breaks.
"""
from __future__ import annotations

import math
from typing import Iterable

import time

import httpx
from shapely import affinity
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, shape
from shapely.ops import substring, unary_union

from .config import settings

EARTH_KM = 6371.0088
MARGIN_DEG = 0.04  # clearance kept between a diverted route and the hazard


# ---------- distance helpers ----------
def haversine_km(a: Iterable[float], b: Iterable[float]) -> float:
    lng1, lat1 = a
    lng2, lat2 = b
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lng2 - lng1)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_KM * math.asin(min(1.0, math.sqrt(h)))


def path_km(coords: list) -> float:
    return sum(haversine_km(coords[i], coords[i + 1]) for i in range(len(coords) - 1))


def bearing_deg(a, b) -> float:
    lng1, lat1, lng2, lat2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    y = math.sin(lng2 - lng1) * math.cos(lat2)
    x = math.cos(lat1) * math.sin(lat2) - math.sin(lat1) * math.cos(lat2) * math.cos(lng2 - lng1)
    return (math.degrees(math.atan2(y, x)) + 360) % 360


def point_at_km(coords: list, km: float):
    """Position and heading at a distance along a path. Clamped to the ends."""
    if not coords:
        return None, 0.0
    if km <= 0 or len(coords) == 1:
        return list(coords[0]), bearing_deg(coords[0], coords[1]) if len(coords) > 1 else 0.0
    done = 0.0
    for i in range(len(coords) - 1):
        seg = haversine_km(coords[i], coords[i + 1])
        if done + seg >= km and seg > 0:
            t = (km - done) / seg
            a, b = coords[i], coords[i + 1]
            return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], bearing_deg(a, b)
        done += seg
    return list(coords[-1]), bearing_deg(coords[-2], coords[-1])


def circle(lng: float, lat: float, radius_km: float) -> Polygon:
    """Approximate a circle of radius_km as a polygon in degrees."""
    base = Point(lng, lat).buffer(1.0, 32)
    xf = radius_km / (111.32 * max(0.1, math.cos(math.radians(lat))))
    yf = radius_km / 110.57
    return affinity.scale(base, xfact=xf, yfact=yf, origin=(lng, lat))


# ---------- stop ordering ----------
def order_stops(start: list, stops: list[dict]) -> list[dict]:
    """Nearest-neighbour order improved with 2-opt. Stops need 'lng'/'lat'."""
    if len(stops) <= 2:
        remaining = list(stops)
    else:
        remaining = list(stops)
    route, cur = [], start
    while remaining:
        nxt = min(remaining, key=lambda s: haversine_km(cur, (s["lng"], s["lat"])))
        route.append(nxt)
        remaining.remove(nxt)
        cur = (nxt["lng"], nxt["lat"])

    def total(r):
        pts = [start] + [(s["lng"], s["lat"]) for s in r]
        return path_km(pts)

    improved = True
    while improved and len(route) > 3:
        improved = False
        for i in range(len(route) - 1):
            for j in range(i + 1, len(route)):
                cand = route[:i] + route[i:j + 1][::-1] + route[j + 1:]
                if total(cand) + 1e-9 < total(route):
                    route, improved = cand, True
    return route


# ---------- obstacle avoidance ----------
def _polygons(geom) -> list[Polygon]:
    if geom.is_empty:
        return []
    if isinstance(geom, Polygon):
        return [geom]
    if isinstance(geom, MultiPolygon):
        return list(geom.geoms)
    return [g for g in getattr(geom, "geoms", []) if isinstance(g, Polygon)]


def _arc_around(ring: LineString, entry: Point, exit_: Point) -> list:
    """Shorter way around a closed ring from entry to exit."""
    total = ring.length
    d1, d2 = ring.project(entry), ring.project(exit_)

    def coords(g):
        return list(g.coords) if g.geom_type == "LineString" else [tuple(g.coords[0])]

    if d1 <= d2:
        a = coords(substring(ring, d1, d2))
        b = coords(substring(ring, d1, 0)) + coords(substring(ring, total, d2))[1:]
    else:
        a = coords(substring(ring, d1, d2))
        b = coords(substring(ring, d1, total)) + coords(substring(ring, 0, d2))[1:]
    return a if LineString(a).length <= LineString(b).length else b


def avoid(coords: list, obstacles: list[dict], warnings: list) -> tuple[list, list, list]:
    """Divert a path around obstacles.

    obstacles: [{"name", "kind", "poly": Polygon}].
    Returns (new_coords, blocked_segments, diversions).
    """
    blocked, diversions = [], []
    line = LineString(coords)
    for _ in range(12):  # each pass removes one crossing
        hit = None
        for ob in obstacles:
            if ob.get("skip"):
                continue
            if line.intersects(ob["poly"]):
                inter = line.intersection(ob["poly"])
                pos = min(line.project(Point(c)) for g in getattr(inter, "geoms", [inter]) for c in g.coords)
                if hit is None or pos < hit[0]:
                    hit = (pos, ob)
        if hit is None:
            break
        ob = hit[1]
        start, end = Point(line.coords[0]), Point(line.coords[-1])
        buffered = ob["poly"].buffer(MARGIN_DEG, join_style=2)
        if buffered.contains(start) or buffered.contains(end):
            warnings.append(f"A stop lies inside or next to '{ob['name']}'; route passes through it.")
            ob["skip"] = True
            continue
        inside = line.intersection(buffered)
        pts = [Point(c) for g in getattr(inside, "geoms", [inside]) for c in g.coords]
        dists = [line.project(p) for p in pts]
        d_in, d_out = min(dists), max(dists)
        entry, exit_ = line.interpolate(d_in), line.interpolate(d_out)
        arc = _arc_around(buffered.exterior, entry, exit_)
        cut = line.intersection(ob["poly"])
        for g in getattr(cut, "geoms", [cut]):
            if g.geom_type == "LineString" and len(g.coords) > 1:
                blocked.append({"by": ob["name"], "kind": ob["kind"], "coords": [list(c) for c in g.coords]})
        before = list(substring(line, 0, d_in).coords) if d_in > 0 else [tuple(line.coords[0])]
        after = list(substring(line, d_out, line.length).coords) if d_out < line.length else [tuple(line.coords[-1])]
        old_km = path_km([list(c) for c in substring(line, d_in, d_out).coords]) if d_out > d_in else 0
        new_km = path_km([list(c) for c in arc])
        diversions.append({"around": ob["name"], "kind": ob["kind"], "coords": [list(c) for c in arc],
                           "extra_km": round(max(0.0, new_km - old_km), 1)})
        merged = before[:-1] + arc + after[1:]
        line = LineString(merged)
    return [list(c) for c in line.coords], blocked, diversions


# ---------- OSRM (optional road network) ----------
_OSRM_CACHE: dict = {}
_OSRM_DOWN_UNTIL = 0.0


def osrm_routes(points: list, alternatives: bool = False) -> list[list] | None:
    """Road geometries from OSRM for a sequence of [lng, lat] points (first is the best route).

    Cached per server instance. Returns None on failure so callers fall back to straight lines.
    """
    global _OSRM_DOWN_UNTIL
    if not settings.osrm_url or time.monotonic() < _OSRM_DOWN_UNTIL:
        return None
    path = ";".join(f"{p[0]:.5f},{p[1]:.5f}" for p in points)
    key = path + ("|alt" if alternatives else "")
    if key in _OSRM_CACHE:
        return _OSRM_CACHE[key]
    params = {"overview": "full", "geometries": "geojson"}
    if alternatives:
        params["alternatives"] = "3"
    for attempt in range(2):
        try:
            r = httpx.get(f"{settings.osrm_url}/route/v1/driving/{path}", params=params, timeout=8,
                          headers={"User-Agent": "TerraFleet/1.0 (logistics demo)"})
            if r.status_code == 429 and attempt == 0:
                time.sleep(1.0)
                continue
            r.raise_for_status()
            data = r.json()
            if data.get("code") == "Ok" and data.get("routes"):
                out = []
                for rt in data["routes"]:
                    ln = LineString(rt["geometry"]["coordinates"])
                    ln = ln.simplify(0.00004, preserve_topology=False) if len(ln.coords) > 50 else ln  # ~4 m, keeps the road shape
                    out.append([[round(c[0], 5), round(c[1], 5)] for c in ln.coords])
                if len(_OSRM_CACHE) > 800:
                    _OSRM_CACHE.clear()
                _OSRM_CACHE[key] = out
                return out
            return None
        except (httpx.HTTPError, ValueError, KeyError):
            if attempt == 0:
                continue
            _OSRM_DOWN_UNTIL = time.monotonic() + 30  # back off briefly, keep straight lines meanwhile
            return None
    return None


def osrm_leg(points: list) -> list | None:
    routes = osrm_routes(points)
    return routes[0] if routes else None


def _deg_offset(lng: float, lat: float, km: float, bearing: float) -> list:
    b = math.radians(bearing)
    return [lng + km * math.sin(b) / (111.32 * max(0.1, math.cos(math.radians(lat)))), lat + km * math.cos(b) / 110.57]


def road_detour(pa: list, pb: list, hit: list[dict], blocking: list[dict]) -> list | None:
    """Find a real road route from pa to pb that stays out of every blocking area.

    1. Ask OSRM for alternative routes and keep one that is clear.
    2. Otherwise route through via points on growing rings around the blocked area
       (both sides of the road, out to ~250 km) and keep the shortest clear road route.
    """
    if not settings.osrm_url:
        return None
    polys = [o["poly"] for o in blocking]

    def clear(coords):
        if not coords or len(coords) < 2:
            return False
        ln = LineString(coords)
        return not any(ln.intersects(p) for p in polys)

    alts = osrm_routes([pa, pb], alternatives=True) or []
    good = [a for a in alts if clear(a)]
    if good:
        return min(good, key=path_km)

    area = unary_union([o["poly"] for o in hit])
    c = area.centroid
    ring_pts = list(area.exterior.coords) if isinstance(area, Polygon) else [pt for g in area.geoms for pt in g.exterior.coords]
    radius = max(haversine_km((c.x, c.y), pt) for pt in ring_pts)
    from concurrent.futures import ThreadPoolExecutor
    for mult in (1.8, 3.5, 7, 14, 28):
        dist = max(radius * mult, radius + 6)
        if dist > 260:
            break
        vias = [_deg_offset(c.x, c.y, dist, ang) for ang in range(0, 360, 30)]
        with ThreadPoolExecutor(max_workers=4) as ex:
            results = list(ex.map(lambda v: osrm_leg([pa, v, pb]), vias))
        good = [r for r in results if clear(r)]
        if good:
            best = min(good, key=path_km)
            # skip detours that are absurd (more than 4x the direct distance plus 150 km)
            if path_km(best) <= 4 * haversine_km(pa, pb) + 150:
                return best
    return None


def diverted_part(base: list, road: list) -> list:
    """The stretch of the detour road that leaves the original road."""
    if len(base) < 2:
        return road
    corridor = LineString(base).buffer(0.004)
    out = [i for i, pt in enumerate(road) if not corridor.contains(Point(pt))]
    if not out:
        return road
    i0, i1 = max(0, out[0] - 1), min(len(road), out[-1] + 2)
    return road[i0:i1]


# ---------- main entry ----------
def build_obstacles(hazards: list, closures: list) -> tuple[list, list]:
    blocking, caution = [], []
    for h in hazards:
        if not h.get("active", True):
            continue
        poly = shape(h["geometry"]).buffer(0)
        item = {"name": h["name"], "kind": h.get("kind", "hazard"), "poly": poly}
        (blocking if h.get("severity") == "high" else caution).append(item)
    for c in closures:
        if not c.get("active", True):
            continue
        blocking.append({"name": c["name"], "kind": "closure", "poly": circle(c["lng"], c["lat"], c["radius_km"])})
    # merge blocking areas that overlap so the detour goes round both at once
    merged = []
    for ob in blocking:
        for m in merged:
            if m["poly"].intersects(ob["poly"]):
                m["poly"] = unary_union([m["poly"], ob["poly"]]).convex_hull
                m["name"] = f"{m['name']} + {ob['name']}"
                break
        else:
            merged.append(dict(ob))
    return merged, caution


def plan_route(warehouse: dict, stops: list[dict], hazards: list, closures: list,
               optimize: bool = True, speed_kmh: float | None = None) -> dict:
    """Plan a route from a warehouse through stops.

    warehouse/stops: dicts with id, code, name, lng, lat.
    Returns a JSON-serialisable dict (see README, 'Route object').
    """
    speed = speed_kmh or settings.avg_speed_kmh
    ordered = order_stops([warehouse["lng"], warehouse["lat"]], stops) if optimize else list(stops)
    points = [warehouse] + ordered
    blocking, caution_areas = build_obstacles(hazards, closures)
    planned, final, blocked, diversions, warnings, legs = [], [], [], [], [], []
    cum = 0.0

    for i in range(len(points) - 1):
        a, b = points[i], points[i + 1]
        pa, pb = [a["lng"], a["lat"]], [b["lng"], b["lat"]]
        base = osrm_leg([pa, pb]) or [pa, pb]
        obstacles = [dict(o) for o in blocking]
        leg, blk, div = avoid(base, obstacles, warnings)
        if div and settings.osrm_url and len(base) > 2:
            hit = [o for o in blocking if LineString(base).intersects(o["poly"])]
            road = road_detour(pa, pb, hit or blocking, blocking) if hit else None
            if road:
                part = diverted_part(base, road)
                around = " + ".join(d["around"] for d in div)
                div = [{"around": around, "kind": div[0]["kind"], "coords": part, "on_roads": True,
                        "extra_km": round(max(0.0, path_km(road) - path_km(base)), 1)}]
                leg = road
        leg_km = path_km(leg)
        planned += base if not planned else base[1:]
        final += leg if not final else leg[1:]
        blocked += blk
        diversions += div
        legs.append({"from": a.get("code"), "to": b.get("code"), "to_id": b.get("id"),
                     "km": round(leg_km, 1), "minutes": round(leg_km / speed * 60),
                     "start_km": round(cum, 2), "end_km": round(cum + leg_km, 2)})
        cum += leg_km

    caution = []
    if len(final) > 1:
        fl = LineString(final)
        for area in caution_areas:
            if fl.intersects(area["poly"]):
                part = fl.intersection(area["poly"])
                for g in getattr(part, "geoms", [part]):
                    if g.geom_type == "LineString" and len(g.coords) > 1:
                        caution.append({"hazard": area["name"], "kind": area["kind"],
                                        "coords": [list(c) for c in g.coords]})

    planned_km, final_km = path_km(planned), path_km(final)
    return {
        "order": [s.get("id") for s in ordered],
        "order_codes": [s.get("code") for s in ordered],
        "planned": planned,
        "final": final,
        "blocked": blocked,
        "diversions": diversions,
        "caution": caution,
        "warnings": warnings,
        "legs": legs,
        "road_network": bool(settings.osrm_url),
        "metrics": {
            "planned_km": round(planned_km, 1),
            "final_km": round(final_km, 1),
            "extra_km": round(final_km - planned_km, 1),
            "planned_min": round(planned_km / speed * 60),
            "final_min": round(final_km / speed * 60),
            "extra_min": round((final_km - planned_km) / speed * 60),
            "speed_kmh": speed,
        },
    }
