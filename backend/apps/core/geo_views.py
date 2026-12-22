"""Map endpoints: one search box for everything, directions and an ordered route through several stops.

    GET  /api/geo/suggest/?q=&lat=&lng=   complaints (by number), wards / zones, landmarks and places in one answer
    GET  /api/geo/route/?from=lat,lng&to=lat,lng&profile=driving|walking|cycling
    POST /api/geo/trip/   {"start": {"lat", "lng"}, "stops": [{"id", "lat", "lng"}], "profile"}  (officers, admins)

Scoping: complaint suggestions go through ``scope_complaints`` (citizens: their own; officers: assigned + their
department; admins: all), wards only to signed-in users (as ``/api/jurisdictions/``), landmarks (risk zones) only to
officers and admins (as ``/api/risk-zones/``). Places come from the Nominatim proxy (``geocoding.search_places``),
biased to ``lat`` / ``lng`` (the map view) when given. Throttles: ``geo`` for search, ``routing`` for directions.
"""
from django.db.models import Q
from rest_framework import serializers
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.complaints.models import Complaint
from apps.complaints.permissions import OFFICER_SCOPE_DEPARTMENT, scope_complaints
from apps.departments.models import Jurisdiction

from .geocoding import SEARCH_MAX_LENGTH, search_places
from .models import RiskZone
from .permissions import IsOfficerOrAdmin, user_role
from .routing import PROFILES, TRIP_MAX_STOPS, RoutingError, plan_trip, route
from .throttles import CivicScopedRateThrottle

SUGGEST_LIMIT = 5


def _point(value, field):
    try:
        lat_text, lng_text = str(value).split(",", 1)
        lat, lng = float(lat_text), float(lng_text)
    except (TypeError, ValueError):
        raise serializers.ValidationError({field: ["Use 'latitude,longitude'."]}) from None
    if not (-90 <= lat <= 90 and -180 <= lng <= 180):
        raise serializers.ValidationError({field: ["Latitude / longitude out of range."]})
    return lat, lng


class SuggestQuerySerializer(serializers.Serializer):
    q = serializers.CharField(max_length=SEARCH_MAX_LENGTH, trim_whitespace=True)
    lat = serializers.FloatField(min_value=-90, max_value=90, required=False)
    lng = serializers.FloatField(min_value=-180, max_value=180, required=False)

    def validate(self, attrs):
        if ("lat" in attrs) != ("lng" in attrs):
            raise serializers.ValidationError("Give both lat and lng, or neither.")
        return attrs


class GeoSuggestView(APIView):
    """Everything the map search box can find for ``q``, grouped by kind (each list at most 5 long).

    ``{"complaints": [{id, complaint_number, title, status, latitude, longitude, category}],
       "areas": [{id, name, code, kind, bbox}], "landmarks": [{id, name, zone_type, latitude, longitude}],
       "places": [<geo/search rows>], "places_source": "nominatim"|"fallback"|"skipped"}``
    """

    permission_classes = [AllowAny]
    throttle_classes = [CivicScopedRateThrottle]
    throttle_scope = "geo"

    def get(self, request):
        query = SuggestQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        text = query.validated_data["q"]
        near = (query.validated_data["lat"], query.validated_data["lng"]) if "lat" in query.validated_data else None
        user = request.user
        signed_in = bool(user and user.is_authenticated)
        role = user_role(user) if signed_in else ""

        complaints = []
        if signed_in and text:
            compact = text.replace(" ", "").upper()
            match = Q(complaint_number__icontains=compact)
            if compact.isdigit():
                match |= Q(pk=int(compact))
            if len(text) >= 3:
                match |= Q(title__icontains=text)
            rows = (scope_complaints(Complaint.objects.all(), user, officer_scope=OFFICER_SCOPE_DEPARTMENT)
                    .filter(match).select_related("location", "category").order_by("-created_at")[:SUGGEST_LIMIT])
            complaints = [{
                "id": row.pk,
                "complaint_number": row.complaint_number,
                "title": row.title,
                "status": row.status,
                "latitude": float(row.location.latitude) if row.location_id else None,
                "longitude": float(row.location.longitude) if row.location_id else None,
                "category": ({"name": row.category.name, "slug": row.category.slug, "color": row.category.color}
                             if row.category_id else None),
            } for row in rows]

        areas = []
        if signed_in and len(text) >= 2:
            rows = Jurisdiction.objects.filter(is_active=True).filter(Q(name__icontains=text) | Q(code__iexact=text))
            areas = [{"id": row.pk, "name": row.name, "code": row.code, "kind": row.kind,
                      "bbox": [row.min_lng, row.min_lat, row.max_lng, row.max_lat]} for row in rows[:SUGGEST_LIMIT]]

        landmarks = []
        if role in ("officer", "admin") and len(text) >= 2:
            rows = RiskZone.objects.filter(is_active=True, name__icontains=text)[:SUGGEST_LIMIT]
            landmarks = [{"id": row.pk, "name": row.name, "zone_type": row.zone_type,
                          "latitude": float(row.latitude), "longitude": float(row.longitude)} for row in rows]

        places, source = search_places(text, limit=SUGGEST_LIMIT, near=near)
        return Response({"complaints": complaints, "areas": areas, "landmarks": landmarks,
                         "places": places, "places_source": source})


class RouteQuerySerializer(serializers.Serializer):
    profile = serializers.ChoiceField(choices=PROFILES, default="driving")


class GeoRouteView(APIView):
    """Directions from ``from`` to ``to``. 200 with the route, or ``{"source": "unavailable"|"no_route", ...}``."""

    permission_classes = [IsAuthenticated]
    throttle_classes = [CivicScopedRateThrottle]
    throttle_scope = "routing"

    def get(self, request):
        start = _point(request.query_params.get("from"), "from")
        end = _point(request.query_params.get("to"), "to")
        query = RouteQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        try:
            return Response(route([start, end], query.validated_data["profile"]))
        except RoutingError as exc:
            return Response({"source": "no_route", "reason": str(exc)})


class TripStopSerializer(serializers.Serializer):
    id = serializers.CharField(max_length=40)
    lat = serializers.FloatField(min_value=-90, max_value=90)
    lng = serializers.FloatField(min_value=-180, max_value=180)


class TripRequestSerializer(serializers.Serializer):
    start = TripStopSerializer(required=False)
    start_lat = serializers.FloatField(min_value=-90, max_value=90, required=False)
    start_lng = serializers.FloatField(min_value=-180, max_value=180, required=False)
    stops = TripStopSerializer(many=True, allow_empty=False)
    profile = serializers.ChoiceField(choices=PROFILES, default="driving")

    def validate(self, attrs):
        if len(attrs["stops"]) > TRIP_MAX_STOPS:
            raise serializers.ValidationError({"stops": [f"At most {TRIP_MAX_STOPS} stops."]})
        if "start" not in attrs and not ("start_lat" in attrs and "start_lng" in attrs):
            raise serializers.ValidationError({"start": ["Give the start point."]})
        return attrs


class GeoTripView(APIView):
    """Visiting order and route for an officer's stops (nearest neighbour + 2-opt, see routing.plan_trip)."""

    permission_classes = [IsOfficerOrAdmin]
    throttle_classes = [CivicScopedRateThrottle]
    throttle_scope = "routing"

    def post(self, request):
        data = TripRequestSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        values = data.validated_data
        start = ((values["start"]["lat"], values["start"]["lng"]) if "start" in values
                 else (values["start_lat"], values["start_lng"]))
        return Response(plan_trip(start, values["stops"], values["profile"]))
