"""Opt-in officer location sharing (see ``OfficerLocation`` for the privacy rules).

* ``GET /api/officers/me/location/`` (officer) - ``{"sharing": bool, "location": {...} | null}``
* ``PUT /api/officers/me/location/`` (officer) - ``{latitude, longitude, accuracy_m?, heading?}``: start or keep
  sharing; the position is rounded to about 11 m.
* ``DELETE /api/officers/me/location/`` (officer) - stop sharing; the stored position is deleted.
* ``GET /api/officers/locations/`` (admin) - positions updated within the last ``OFFICER_LOCATION_TTL_MINUTES``:
  ``[{officer_id, name, department, latitude, longitude, accuracy_m, heading, updated_at, active_jobs}]``.
"""
from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal

from django.conf import settings
from django.db.models import Count
from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.permissions import BasePermission
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.complaints.models import Complaint
from apps.core.permissions import IsAdmin, user_role

from .models import OfficerLocation

ROUND = Decimal("0.0001")


class IsOfficer(BasePermission):
    message = "Only officers can share their location."

    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and user_role(request.user) == "officer")


def ttl():
    return timedelta(minutes=int((getattr(settings, "CIVICAI", {}) or {}).get("OFFICER_LOCATION_TTL_MINUTES", 15)))


def _row(item):
    return {"latitude": float(item.latitude), "longitude": float(item.longitude), "accuracy_m": item.accuracy_m,
            "heading": item.heading, "updated_at": item.updated_at}


class LocationSerializer(serializers.Serializer):
    latitude = serializers.FloatField(min_value=-90, max_value=90)
    longitude = serializers.FloatField(min_value=-180, max_value=180)
    accuracy_m = serializers.IntegerField(min_value=0, max_value=100000, required=False, allow_null=True)
    heading = serializers.IntegerField(min_value=0, max_value=359, required=False, allow_null=True)


class MyLocationView(APIView):
    permission_classes = [IsOfficer]

    def get(self, request):
        item = OfficerLocation.objects.filter(officer=request.user).first()
        fresh = item is not None and item.updated_at >= timezone.now() - ttl()
        return Response({"sharing": item is not None, "location": _row(item) if fresh else None})

    def put(self, request):
        data = LocationSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        values = data.validated_data
        item, _ = OfficerLocation.objects.update_or_create(officer=request.user, defaults={
            "latitude": Decimal(str(values["latitude"])).quantize(ROUND, rounding=ROUND_HALF_UP),
            "longitude": Decimal(str(values["longitude"])).quantize(ROUND, rounding=ROUND_HALF_UP),
            "accuracy_m": values.get("accuracy_m"),
            "heading": values.get("heading"),
            "updated_at": timezone.now(),
        })
        return Response({"sharing": True, "location": _row(item)})

    def delete(self, request):
        OfficerLocation.objects.filter(officer=request.user).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class OfficerLocationsView(APIView):
    permission_classes = [IsAdmin]

    def get(self, request):
        rows = (OfficerLocation.objects.filter(updated_at__gte=timezone.now() - ttl(), officer__is_active=True)
                .select_related("officer", "officer__officer_profile__department"))
        ids = [row.officer_id for row in rows]
        active = dict(Complaint.objects.filter(assigned_officer_id__in=ids, status__in=Complaint.OPEN_STATUSES)
                      .values("assigned_officer_id").annotate(n=Count("id"))
                      .values_list("assigned_officer_id", "n"))
        result = []
        for row in rows:
            profile = getattr(row.officer, "officer_profile", None)
            department = getattr(profile, "department", None)
            result.append({
                "officer_id": row.officer_id,
                "name": row.officer.get_full_name() or row.officer.email,
                "department": ({"id": department.pk, "code": department.code, "name": department.name}
                               if department else None),
                **_row(row),
                "active_jobs": active.get(row.officer_id, 0),
            })
        return Response(result)
