"""URL routes for the officers app (mounted under /api/ by config.urls).

The location paths are listed before the router so ``me`` / ``locations`` are never read as an officer id.
"""
from django.urls import path
from rest_framework.routers import SimpleRouter

from .location_views import MyLocationView, OfficerLocationsView
from .views import OfficerViewSet

router = SimpleRouter(trailing_slash=True)
router.register("officers", OfficerViewSet, basename="officer")

urlpatterns = [
    path("officers/me/location/", MyLocationView.as_view(), name="officer-my-location"),
    path("officers/locations/", OfficerLocationsView.as_view(), name="officer-locations"),
    *router.urls,
]
