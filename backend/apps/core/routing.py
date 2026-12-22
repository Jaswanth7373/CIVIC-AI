"""Routing proxy: directions between two points and an ordered route through several stops (officer day plans).

Why the browser does not call the routing engine directly
    The engine's address, its key (OpenRouteService) and its usage limits stay on the server: requests are
    validated, cached, rate limited per user (DRF throttle scope ``routing``) and the key is never sent to the
    browser.

Providers (``settings.CIVICAI["ROUTING_PROVIDER"]``)
    ``osrm`` (default)  OSRM's HTTP API, one server per travel mode (``OSRM_URL_DRIVING`` / ``_WALKING`` /
                        ``_CYCLING``). The defaults are the FOSSGIS servers (routing.openstreetmap.de), which are
                        free for light use only: run your own OSRM (or use ORS) for production traffic.
    ``ors``             OpenRouteService directions with ``ORS_API_KEY``.
    ``off``             no directions; every call answers ``{"source": "unavailable"}``.

Two-wheeler (motorcycle / scooter) routing is not offered: neither provider has a profile for it, and a car route
is not a safe stand-in (one-way exceptions, lanes, expressways), so the API only knows driving, walking and cycling.

Resilience
    8 s timeout; on failure a 60 s circuit breaker per provider skips upstream calls, and the answer is
    ``{"source": "unavailable", "reason": ...}`` (never a 500), so the map can still offer the Google Maps / Apple
    Maps deep links. Results are cached for 10 minutes, keyed by the travel mode and coordinates rounded to 5
    decimals (about 1 m).

Trip ordering (``plan_trip``)
    The stop order is computed here, not by the engine: nearest neighbour from the start, then 2-opt improvement,
    on great-circle distances (haversine). With at most ``TRIP_MAX_STOPS`` stops this takes well under a
    millisecond and needs no extra engine service; the order is a good approximation, not a proven optimum
    (road distances can differ from straight lines). The route through the ordered stops then comes from the
    engine in one request.
"""
import hashlib
import json
import logging
import math

import requests
from django.conf import settings
from django.core.cache import cache

logger = logging.getLogger("apps.core")

PROFILES = ("driving", "walking", "cycling")
ORS_PROFILES = {"driving": "driving-car", "walking": "foot-walking", "cycling": "cycling-regular"}
TIMEOUT_SECONDS = 8
CACHE_SECONDS = 10 * 60
OUTAGE_SECONDS = 60
TRIP_MAX_STOPS = 12
SOURCE_UNAVAILABLE = "unavailable"


class RoutingError(Exception):
    """The engine answered but found no route (e.g. a point far from any road)."""


def _conf():
    conf = getattr(settings, "CIVICAI", {}) or {}
    return {
        "provider": str(conf.get("ROUTING_PROVIDER") or "osrm").lower(),
        "osrm": {
            "driving": conf.get("OSRM_URL_DRIVING") or "",
            "walking": conf.get("OSRM_URL_WALKING") or "",
            "cycling": conf.get("OSRM_URL_CYCLING") or "",
        },
        "ors_url": str(conf.get("ORS_URL") or "https://api.openrouteservice.org").rstrip("/"),
        "ors_key": conf.get("ORS_API_KEY") or "",
    }


def available_profiles():
    """Travel modes the configured provider can answer (for the system config endpoint)."""
    conf = _conf()
    if conf["provider"] == "osrm":
        return [profile for profile in PROFILES if conf["osrm"][profile]]
    if conf["provider"] == "ors" and conf["ors_key"]:
        return list(PROFILES)
    return []


# --- geometry helpers ---------------------------------------------------------------------------------------
def haversine_m(a, b):
    """Great-circle distance in metres between two ``(lat, lng)`` points."""
    lat1, lng1, lat2, lng2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lng2 - lng1) / 2) ** 2
    return 2 * 6_371_000 * math.asin(min(1.0, math.sqrt(h)))


def order_stops(start, stops):
    """Indexes of ``stops`` (list of ``(lat, lng)``) in visiting order from ``start``: nearest neighbour + 2-opt.

    The route is open (it ends at the last stop, it does not return to the start).
    """
    if len(stops) <= 1:
        return list(range(len(stops)))
    points = [start] + list(stops)
    n = len(points)
    dist = [[haversine_m(points[i], points[j]) for j in range(n)] for i in range(n)]
    order = [0]
    left = set(range(1, n))
    while left:
        last = order[-1]
        nearest = min(left, key=lambda j: dist[last][j])
        order.append(nearest)
        left.remove(nearest)

    def length(path):
        return sum(dist[path[i]][path[i + 1]] for i in range(len(path) - 1))

    improved = True
    while improved:
        improved = False
        for i in range(1, n - 1):
            for j in range(i + 1, n):
                candidate = order[:i] + order[i:j + 1][::-1] + order[j + 1:]
                if length(candidate) < length(order) - 0.5:
                    order = candidate
                    improved = True
    return [index - 1 for index in order[1:]]


# --- instructions -------------------------------------------------------------------------------------------
def _osrm_instruction(step):
    maneuver = step.get("maneuver") or {}
    kind = maneuver.get("type") or ""
    modifier = (maneuver.get("modifier") or "").replace("_", " ")
    name = step.get("name") or ""
    onto = f" onto {name}" if name else ""
    if kind == "depart":
        return f"Head {_bearing_word(maneuver.get('bearing_after'))}{' on ' + name if name else ''}"
    if kind == "arrive":
        return "Arrive at the destination" if not modifier else f"Arrive at the destination, on the {modifier}"
    if kind in ("roundabout", "rotary"):
        exit_number = maneuver.get("exit")
        return f"At the roundabout, take exit {exit_number}{onto}" if exit_number else f"Enter the roundabout{onto}"
    if kind in ("merge", "on ramp", "off ramp", "fork"):
        label = {"merge": "Merge", "on ramp": "Take the ramp", "off ramp": "Take the exit", "fork": "Keep"}[kind]
        return f"{label} {modifier}{onto}".replace("  ", " ").strip()
    if kind == "continue" or modifier == "straight":
        return f"Continue straight{onto}"
    if modifier:
        return f"Turn {modifier}{onto}"
    return f"Continue{onto}"


def _bearing_word(bearing):
    try:
        degrees = float(bearing)
    except (TypeError, ValueError):
        return "out"
    words = ("north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west")
    return words[int(((degrees % 360) + 22.5) // 45) % 8]


# --- providers ----------------------------------------------------------------------------------------------
def _osrm(profile, points, base_url):
    coordinates = ";".join(f"{lng:.6f},{lat:.6f}" for lat, lng in points)
    response = requests.get(
        f"{base_url.rstrip('/')}/route/v1/driving/{coordinates}",
        params={"overview": "full", "geometries": "geojson", "steps": "true"},
        headers={"User-Agent": (getattr(settings, "CIVICAI", {}) or {}).get("NOMINATIM_USER_AGENT") or "CivicAI/1.0"},
        timeout=TIMEOUT_SECONDS,
    )
    if response.status_code == 400:
        raise RoutingError("No route between these points.")
    response.raise_for_status()
    payload = response.json()
    if payload.get("code") != "Ok" or not payload.get("routes"):
        raise RoutingError(payload.get("message") or "No route between these points.")
    route = payload["routes"][0]
    steps, legs = [], []
    for leg in route.get("legs") or []:
        legs.append({"distance_m": round(leg.get("distance") or 0), "duration_s": round(leg.get("duration") or 0)})
        for step in leg.get("steps") or []:
            location = (step.get("maneuver") or {}).get("location") or [None, None]
            steps.append({
                "instruction": _osrm_instruction(step),
                "distance_m": round(step.get("distance") or 0),
                "duration_s": round(step.get("duration") or 0),
                "maneuver": ((step.get("maneuver") or {}).get("type") or ""),
                "modifier": ((step.get("maneuver") or {}).get("modifier") or ""),
                "location": [location[1], location[0]] if location[0] is not None else None,
            })
    return {
        "distance_m": round(route.get("distance") or 0),
        "duration_s": round(route.get("duration") or 0),
        "geometry": route.get("geometry"),
        "legs": legs,
        "steps": steps,
        "source": "osrm",
    }


def _ors(profile, points, conf):
    response = requests.post(
        f"{conf['ors_url']}/v2/directions/{ORS_PROFILES[profile]}/geojson",
        json={"coordinates": [[lng, lat] for lat, lng in points], "instructions": True},
        headers={"Authorization": conf["ors_key"], "Accept": "application/geo+json"},
        timeout=TIMEOUT_SECONDS,
    )
    if response.status_code in (400, 404):
        raise RoutingError("No route between these points.")
    response.raise_for_status()
    feature = (response.json().get("features") or [None])[0]
    if not feature:
        raise RoutingError("No route between these points.")
    props = feature.get("properties") or {}
    summary = props.get("summary") or {}
    coordinates = (feature.get("geometry") or {}).get("coordinates") or []
    steps, legs = [], []
    for segment in props.get("segments") or []:
        legs.append({"distance_m": round(segment.get("distance") or 0), "duration_s": round(segment.get("duration") or 0)})
        for step in segment.get("steps") or []:
            way = step.get("way_points") or [0]
            location = coordinates[way[0]] if way and way[0] < len(coordinates) else None
            steps.append({
                "instruction": step.get("instruction") or "",
                "distance_m": round(step.get("distance") or 0),
                "duration_s": round(step.get("duration") or 0),
                "maneuver": str(step.get("type", "")),
                "modifier": "",
                "location": [location[1], location[0]] if location else None,
            })
    return {
        "distance_m": round(summary.get("distance") or 0),
        "duration_s": round(summary.get("duration") or 0),
        "geometry": feature.get("geometry"),
        "legs": legs,
        "steps": steps,
        "source": "ors",
    }


def unavailable(reason):
    return {"source": SOURCE_UNAVAILABLE, "reason": reason}


def route(points, profile="driving"):
    """Route through ``points`` (list of ``(lat, lng)``, at least two) for a travel mode.

    Returns ``{"distance_m", "duration_s", "geometry": GeoJSON LineString, "legs": [...], "steps": [...],
    "source": "osrm"|"ors"}`` or ``{"source": "unavailable", "reason"}``. Raises :class:`RoutingError` when the
    engine answered that there is no route.
    """
    if profile not in PROFILES:
        raise ValueError(f"profile must be one of {', '.join(PROFILES)}")
    conf = _conf()
    if profile not in available_profiles():
        return unavailable("disabled")
    key_source = json.dumps([profile, conf["provider"], [[round(a, 5), round(b, 5)] for a, b in points]])
    cache_key = "civicai:route:" + hashlib.sha1(key_source.encode()).hexdigest()
    cached = cache.get(cache_key)
    if cached is not None:
        return cached
    outage_key = f"civicai:route-outage:{conf['provider']}"
    if cache.get(outage_key):
        return unavailable("upstream_unavailable")
    try:
        if conf["provider"] == "ors":
            result = _ors(profile, points, conf)
        else:
            result = _osrm(profile, points, conf["osrm"][profile])
    except RoutingError:
        raise
    except (requests.RequestException, ValueError, KeyError) as exc:
        logger.warning("Routing request failed (%s); no directions for %ss", exc, OUTAGE_SECONDS)
        cache.set(outage_key, True, OUTAGE_SECONDS)
        return unavailable("upstream_unavailable")
    cache.set(cache_key, result, CACHE_SECONDS)
    return result


def plan_trip(start, stops, profile="driving"):
    """Visit order for ``stops`` (``[{"id", "lat", "lng"}]``) from ``start`` (``(lat, lng)``) and the route.

    Returns ``{"order": [stop ids], "route": <route() result>, "straight_line_m": total}``.
    """
    points = [(float(stop["lat"]), float(stop["lng"])) for stop in stops]
    order = order_stops(start, points)
    ordered = [points[index] for index in order]
    straight = 0.0
    previous = start
    for point in ordered:
        straight += haversine_m(previous, point)
        previous = point
    try:
        directions = route([start] + ordered, profile) if ordered else unavailable("no_stops")
    except RoutingError as exc:
        directions = unavailable(str(exc))
    return {"order": [stops[index]["id"] for index in order], "route": directions, "straight_line_m": round(straight)}
