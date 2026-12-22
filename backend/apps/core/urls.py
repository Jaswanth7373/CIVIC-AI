"""URL routes for the core app (mounted under /api/ by config.urls).

Only ``ai/config/`` belongs to this app; every other ``/api/ai/*`` path is served by the complaints app.
"""
from django.urls import path, register_converter
from rest_framework.routers import SimpleRouter

from apps.core.converters import IdConverter

from .geo_views import GeoRouteView, GeoSuggestView, GeoTripView
from .job_views import JobListView, JobRetryView
from .views import (
    AIConfigView,
    ContactMessageViewSet,
    GeoReverseView,
    GeoSearchView,
    RiskZoneViewSet,
    SystemConfigView,
)

register_converter(IdConverter, "id")

router = SimpleRouter(trailing_slash=True)
router.register("risk-zones", RiskZoneViewSet, basename="risk-zone")
router.register("contact", ContactMessageViewSet, basename="contact-message")

urlpatterns = [
    path("system/config/", SystemConfigView.as_view(), name="system-config"),
    path("system/jobs/", JobListView.as_view(), name="system-jobs"),
    path("system/jobs/<id:pk>/retry/", JobRetryView.as_view(), name="system-job-retry"),
    path("ai/config/", AIConfigView.as_view(), name="ai-config"),
    path("geo/reverse/", GeoReverseView.as_view(), name="geo-reverse"),
    path("geo/search/", GeoSearchView.as_view(), name="geo-search"),
    path("geo/suggest/", GeoSuggestView.as_view(), name="geo-suggest"),
    path("geo/route/", GeoRouteView.as_view(), name="geo-route"),
    path("geo/trip/", GeoTripView.as_view(), name="geo-trip"),
    *router.urls,
]
