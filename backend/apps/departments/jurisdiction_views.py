"""Ward / zone boundaries.

* ``GET /api/jurisdictions/`` - active jurisdictions ``[{id, name, code, kind, bbox, routes}]``; ``?geometry=1``
  adds the GeoJSON geometry (for the map layer).
* ``GET /api/jurisdictions/lookup/?lat=&lng=`` - the jurisdiction containing a point (or null).
"""
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .geo import find_jurisdiction
from .models import Jurisdiction


def _row(item, geometry=False):
    row = {"id": item.pk, "name": item.name, "code": item.code, "kind": item.kind,
           "bbox": [item.min_lng, item.min_lat, item.max_lng, item.max_lat],
           "routes": [{"category": r.category.slug, "department": r.department.code} for r in item.routes.all()]}
    if geometry:
        row["geometry"] = item.geometry
    return row


class JurisdictionListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        geometry = str(request.query_params.get("geometry", "")).lower() in ("1", "true", "yes")
        rows = Jurisdiction.objects.filter(is_active=True).prefetch_related("routes__category", "routes__department")
        return Response([_row(item, geometry) for item in rows])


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
