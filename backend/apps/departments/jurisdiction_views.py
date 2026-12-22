"""Ward / zone boundaries.

* ``GET /api/jurisdictions/`` - active jurisdictions ``[{id, name, code, kind, bbox, routes}]``; ``?geometry=1``
  adds the GeoJSON geometry (for the map layer); ``?all=1`` (admins) includes inactive ones with ``is_active``.
* ``POST /api/jurisdictions/`` (admin) - create one drawn on the map: ``{name, code, kind, geometry, is_active}``.
* ``GET / PATCH / DELETE /api/jurisdictions/<id>/`` (admin for writes) - edit or remove one.
* ``GET /api/jurisdictions/lookup/?lat=&lng=`` - the jurisdiction containing a point (or null).

Geometry: a GeoJSON Polygon or MultiPolygon in ``[lng, lat]`` order. Each ring needs at least four positions
and is closed here when the first and last differ; at most 2 000 positions in all. Writes are audit-logged.
Complaints already filed keep the jurisdiction they were tagged with; new complaints use the new boundaries.
"""
from django.db import IntegrityError
from rest_framework import serializers, status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.audit.models import AuditLog
from apps.audit.services import log_action
from apps.core.permissions import IsAdmin, user_role

from .geo import find_jurisdiction
from .models import Jurisdiction

MAX_POSITIONS = 2000
AUDIT_FIELDS = ("name", "code", "kind", "is_active")


def _row(item, geometry=False, admin=False):
    row = {"id": item.pk, "name": item.name, "code": item.code, "kind": item.kind,
           "bbox": [item.min_lng, item.min_lat, item.max_lng, item.max_lat],
           "routes": [{"category": r.category.slug, "department": r.department.code} for r in item.routes.all()]}
    if geometry:
        row["geometry"] = item.geometry
    if admin:
        row["is_active"] = item.is_active
    return row


def _clean_ring(ring):
    if not isinstance(ring, list) or len(ring) < 3:
        raise serializers.ValidationError("Each ring needs at least three corners.")
    points = []
    for position in ring:
        try:
            lng, lat = float(position[0]), float(position[1])
        except (TypeError, ValueError, IndexError):
            raise serializers.ValidationError("Positions are [longitude, latitude] numbers.") from None
        if not (-180 <= lng <= 180 and -90 <= lat <= 90):
            raise serializers.ValidationError("A position is out of range.")
        points.append([round(lng, 6), round(lat, 6)])
    if points[0] != points[-1]:
        points.append(list(points[0]))
    if len(points) < 4:
        raise serializers.ValidationError("Each ring needs at least three corners.")
    return points


def clean_geometry(value):
    """Validated, closed copy of a Polygon / MultiPolygon geometry (raises ``ValidationError``)."""
    if not isinstance(value, dict) or value.get("type") not in ("Polygon", "MultiPolygon"):
        raise serializers.ValidationError("Use a GeoJSON Polygon or MultiPolygon.")
    coordinates = value.get("coordinates")
    polygons = [coordinates] if value["type"] == "Polygon" else coordinates
    if not isinstance(polygons, list) or not polygons:
        raise serializers.ValidationError("The geometry has no coordinates.")
    cleaned = []
    for polygon in polygons:
        if not isinstance(polygon, list) or not polygon:
            raise serializers.ValidationError("A polygon needs an outer ring.")
        cleaned.append([_clean_ring(ring) for ring in polygon])
    if sum(len(ring) for polygon in cleaned for ring in polygon) > MAX_POSITIONS:
        raise serializers.ValidationError(f"At most {MAX_POSITIONS} positions.")
    return {"type": value["type"], "coordinates": cleaned[0] if value["type"] == "Polygon" else cleaned}


class JurisdictionWriteSerializer(serializers.ModelSerializer):
    class Meta:
        model = Jurisdiction
        fields = ("name", "code", "kind", "geometry", "is_active")

    def validate_geometry(self, value):
        return clean_geometry(value)

    def validate_code(self, value):
        value = value.strip().upper()
        if not value:
            raise serializers.ValidationError("Give a short code, e.g. W-12.")
        clash = Jurisdiction.objects.filter(code__iexact=value)
        if self.instance is not None:
            clash = clash.exclude(pk=self.instance.pk)
        if clash.exists():
            raise serializers.ValidationError("Another ward or zone already uses this code.")
        return value


def _snapshot(item):
    return {field: getattr(item, field) for field in AUDIT_FIELDS}


class JurisdictionListView(APIView):
    permission_classes = [IsAuthenticated]

    def get_permissions(self):
        return [IsAdmin()] if self.request.method == "POST" else [IsAuthenticated()]

    def get(self, request):
        geometry = str(request.query_params.get("geometry", "")).lower() in ("1", "true", "yes")
        admin = user_role(request.user) == "admin"
        everything = admin and str(request.query_params.get("all", "")).lower() in ("1", "true", "yes")
        rows = Jurisdiction.objects.all() if everything else Jurisdiction.objects.filter(is_active=True)
        rows = rows.prefetch_related("routes__category", "routes__department")
        return Response([_row(item, geometry, admin=everything) for item in rows])

    def post(self, request):
        serializer = JurisdictionWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            item = serializer.save()
        except IntegrityError:
            return Response({"code": ["Another ward or zone already uses this code."]}, status=400)
        log_action(request.user, AuditLog.Action.CREATE, entity=item, description=f"Created {item}",
                   changes=_snapshot(item), request=request)
        return Response(_row(item, geometry=True, admin=True), status=status.HTTP_201_CREATED)


class JurisdictionDetailView(APIView):
    def get_permissions(self):
        return [IsAuthenticated()] if self.request.method == "GET" else [IsAdmin()]

    def _get(self, pk):
        return Jurisdiction.objects.filter(pk=pk).prefetch_related("routes__category", "routes__department").first()

    def get(self, request, pk):
        item = self._get(pk)
        if item is None or (not item.is_active and user_role(request.user) != "admin"):
            return Response({"detail": "Not found."}, status=404)
        return Response(_row(item, geometry=True, admin=user_role(request.user) == "admin"))

    def patch(self, request, pk):
        item = self._get(pk)
        if item is None:
            return Response({"detail": "Not found."}, status=404)
        before = _snapshot(item)
        serializer = JurisdictionWriteSerializer(item, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        item = serializer.save()
        changes = {key: [before[key], value] for key, value in _snapshot(item).items() if before[key] != value}
        if "geometry" in request.data:
            changes["geometry"] = "redrawn"
        log_action(request.user, AuditLog.Action.UPDATE, entity=item, description=f"Updated {item}",
                   changes=changes, request=request)
        return Response(_row(item, geometry=True, admin=True))

    def delete(self, request, pk):
        item = self._get(pk)
        if item is None:
            return Response({"detail": "Not found."}, status=404)
        log_action(request.user, AuditLog.Action.DELETE, entity=item, description=f"Deleted {item}",
                   changes=_snapshot(item), request=request)
        item.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class JurisdictionLookupView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        try:
            lat = float(request.query_params["lat"])
            lng = float(request.query_params["lng"])
        except (KeyError, ValueError):
            return Response({"detail": "lat and lng are required numbers."}, status=400)
        if not (-90 <= lat <= 90 and -180 <= lng <= 180):
            return Response({"detail": "lat / lng out of range."}, status=400)
        found = find_jurisdiction(lat, lng)
        return Response(_row(found) if found else None)
