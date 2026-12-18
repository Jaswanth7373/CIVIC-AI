"""Pure-Python GeoJSON helpers (no GDAL / GEOS needed, so Windows works out of the box).

Coordinates follow GeoJSON: ``[longitude, latitude]``. Polygons may have holes (inner rings).
"""


def _polygons(geometry):
    kind = (geometry or {}).get("type")
    coords = (geometry or {}).get("coordinates") or []
    if kind == "Polygon":
        return [coords]
    if kind == "MultiPolygon":
        return list(coords)
    raise ValueError("Only Polygon and MultiPolygon geometries are supported.")


def _in_ring(lng, lat, ring):
    """Ray casting (even-odd rule)."""
    inside = False
    n = len(ring)
    for i in range(n):
        x1, y1 = ring[i][0], ring[i][1]
        x2, y2 = ring[(i + 1) % n][0], ring[(i + 1) % n][1]
        if (y1 > lat) != (y2 > lat):
            x_cross = x1 + (lat - y1) * (x2 - x1) / (y2 - y1)
            if lng < x_cross:
                inside = not inside
    return inside


def contains(geometry, lat, lng):
    """True when the point lies inside the (multi)polygon and outside its holes."""
    for polygon in _polygons(geometry):
        if polygon and _in_ring(lng, lat, polygon[0]) and not any(_in_ring(lng, lat, hole) for hole in polygon[1:]):
            return True
    return False


def bbox(geometry):
    points = [pt for polygon in _polygons(geometry) for ring in polygon for pt in ring]
    if not points:
        raise ValueError("The geometry has no coordinates.")
    lngs, lats = [float(p[0]) for p in points], [float(p[1]) for p in points]
    return min(lngs), min(lats), max(lngs), max(lats)


def _ring_area(ring):
    return abs(sum(ring[i][0] * ring[(i + 1) % len(ring)][1] - ring[(i + 1) % len(ring)][0] * ring[i][1]
                   for i in range(len(ring)))) / 2.0


def planar_area(geometry):
    return sum(_ring_area(polygon[0]) - sum(_ring_area(hole) for hole in polygon[1:])
               for polygon in _polygons(geometry) if polygon)


def find_jurisdiction(lat, lng):
    """The smallest active jurisdiction containing the point, or None."""
    from .models import Jurisdiction

    if lat is None or lng is None:
        return None
    lat, lng = float(lat), float(lng)
    candidates = Jurisdiction.objects.filter(is_active=True, min_lat__lte=lat, max_lat__gte=lat,
                                             min_lng__lte=lng, max_lng__gte=lng).order_by("area")
    for jurisdiction in candidates:
        try:
            if contains(jurisdiction.geometry, lat, lng):
                return jurisdiction
        except (ValueError, TypeError, IndexError):
            continue
    return None
