from django.urls import include, path
from rest_framework.routers import SimpleRouter

from .views import VisionAnalysisViewSet, VisionModelsView, VisionStatsView

router = SimpleRouter(trailing_slash=True)
router.register("vision/analyses", VisionAnalysisViewSet, basename="vision-analysis")

urlpatterns = [
    path("vision/models/", VisionModelsView.as_view(), name="vision-models"),
    path("vision/stats/", VisionStatsView.as_view(), name="vision-stats"),
    path("", include(router.urls)),
]
