"""Vision V2 API (docs/API_ENDPOINTS.md, "Vision intelligence").

    GET    /api/vision/analyses/                      history (officers: their own and their department's)
    POST   /api/vision/analyses/                      upload a photo (or pick a complaint) -> 202, analysed in the background
    GET    /api/vision/analyses/{id}/                 report, objects and verification
    DELETE /api/vision/analyses/{id}/                 admin: delete it and its files
    GET    /api/vision/analyses/{id}/panels/{name}/   annotated panel (original, boxes, segmentation, damage, ground_truth)
    GET    /api/vision/analyses/{id}/export/?file=json|csv
    POST   /api/vision/analyses/{id}/review/          human verification of objects and of the whole analysis
    POST   /api/vision/analyses/{id}/retry/           re-queue a failed analysis
    GET    /api/vision/models/                        engine, models, thresholds, taxonomy, latest evaluation
    GET    /api/vision/stats/                         domain-wise statistics and human-review agreement
"""
import json
from pathlib import Path

from django.conf import settings
from django.core.files.storage import default_storage
from django.db.models import Count, Q
from django.http import FileResponse, Http404, HttpResponse
from django.utils import timezone
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.views import APIView

from ai import vision_v2
from apps.complaints.models import Complaint
from apps.complaints.permissions import scope_complaints
from apps.core.permissions import IsAdmin, IsOfficerOrAdmin, user_role

from .models import VisionAnalysis, VisionObject
from .serializers import (ReviewSerializer, VisionAnalysisCreateSerializer, VisionAnalysisListSerializer,
                          VisionAnalysisSerializer)
from .services import PANEL_NAMES, create_analysis, delete_files, report_csv

EVAL_DIR = Path(settings.BASE_DIR) / "sample_data" / "vision_v2_eval"


def scoped_analyses(user):
    queryset = VisionAnalysis.objects.select_related("complaint", "created_by")
    if user_role(user) == "admin":
        return queryset
    visible = scope_complaints(Complaint.objects.all(), user)
    return queryset.filter(Q(created_by=user) | Q(complaint__in=visible))


class VisionAnalysisViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.DestroyModelMixin,
                            viewsets.GenericViewSet):
    permission_classes = [IsOfficerOrAdmin]

    def get_queryset(self):
        queryset = scoped_analyses(self.request.user)
        params = self.request.query_params
        if params.get("status"):
            queryset = queryset.filter(status=params["status"])
        if params.get("domain"):
            queryset = queryset.filter(primary_domain=params["domain"])
        if params.get("review_status"):
            queryset = queryset.filter(review_status=params["review_status"])
        if params.get("complaint"):
            queryset = queryset.filter(complaint_id=params["complaint"])
        if params.get("needs_review") in ("true", "1"):
            queryset = queryset.filter(needs_review=True)
        if self.action == "retrieve":
            queryset = queryset.prefetch_related("detected_objects")
        return queryset

    def get_serializer_class(self):
        return VisionAnalysisSerializer if self.action == "retrieve" else VisionAnalysisListSerializer

    def create(self, request):
        data = VisionAnalysisCreateSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        values = data.validated_data
        complaint = None
        if values.get("complaint"):
            complaint = scope_complaints(Complaint.objects.all(), request.user).filter(pk=values["complaint"]).first()
            if complaint is None:
                return Response({"complaint": ["Complaint not found."]}, status=status.HTTP_400_BAD_REQUEST)
            if not values.get("image") and complaint.primary_image is None:
                return Response({"complaint": ["This complaint has no photo."]}, status=status.HTTP_400_BAD_REQUEST)
        ok, reason = vision_v2.available()
        if not ok:
            return Response({"detail": f"The vision engine is not installed on this server: {reason}"},
                            status=status.HTTP_503_SERVICE_UNAVAILABLE)
        analysis = create_analysis(user=request.user, image=values.get("image"), complaint=complaint,
                                   domains=values.get("domains"), ground_truth=values.get("ground_truth"))
        return Response(VisionAnalysisListSerializer(analysis).data, status=status.HTTP_202_ACCEPTED)

    def get_permissions(self):
        if getattr(self, "action", None) == "destroy":
            return [IsAdmin()]
        return super().get_permissions()

    def destroy(self, request, *args, **kwargs):
        analysis = self.get_object()
        delete_files(analysis)
        analysis.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=["get"], url_path=r"panels/(?P<name>[a-z_]+)")
    def panel(self, request, pk=None, name=None):
        analysis = self.get_object()
        path = (analysis.panels or {}).get(name)
        if name not in PANEL_NAMES or not path or not default_storage.exists(path):
            raise Http404("No such panel.")
        content_type = "image/jpeg" if path.endswith(".jpg") else "image/png"
        response = FileResponse(default_storage.open(path, "rb"), content_type=content_type)
        response["Cache-Control"] = "private, max-age=3600"
        response["Content-Disposition"] = f'inline; filename="vision-{analysis.pk}-{name}{Path(path).suffix}"'
        return response

    @action(detail=True, methods=["get"])
    def export(self, request, pk=None):
        analysis = self.get_object()
        if analysis.status != VisionAnalysis.Status.DONE:
            return Response({"detail": "The analysis is not finished."}, status=status.HTTP_409_CONFLICT)
        if request.query_params.get("file") == "csv":
            response = HttpResponse(report_csv(analysis), content_type="text/csv; charset=utf-8")
            response["Content-Disposition"] = f'attachment; filename="vision-{analysis.pk}-objects.csv"'
            return response
        payload = {"analysis": analysis.pk, "complaint": analysis.complaint_id, "report": analysis.report,
                   "review": {"status": analysis.review_status, "note": analysis.review_note,
                              "reviewed_at": analysis.reviewed_at.isoformat() if analysis.reviewed_at else None,
                              "objects": {o.object_id: {"status": o.human_status, "key": o.human_key}
                                          for o in analysis.detected_objects.exclude(human_status="")}}}
        response = HttpResponse(json.dumps(payload, indent=2, default=str), content_type="application/json")
        response["Content-Disposition"] = f'attachment; filename="vision-{analysis.pk}-report.json"'
        return response

    @action(detail=True, methods=["post"])
    def review(self, request, pk=None):
        analysis = self.get_object()
        if analysis.status != VisionAnalysis.Status.DONE:
            return Response({"detail": "The analysis is not finished."}, status=status.HTTP_409_CONFLICT)
        data = ReviewSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        now = timezone.now()
        rows = {o.object_id: o for o in analysis.detected_objects.all()}
        for item in data.validated_data.get("objects", []):
            row = rows.get(item["object_id"])
            if row is None:
                return Response({"objects": [f"Unknown object {item['object_id']}."]},
                                status=status.HTTP_400_BAD_REQUEST)
            row.human_status = item["status"]
            row.human_key = item.get("key") or "" if item["status"] == "relabelled" else ""
            row.reviewed_by, row.reviewed_at = (request.user, now) if item["status"] else (None, None)
            row.save(update_fields=["human_status", "human_key", "reviewed_by", "reviewed_at"])
        values = data.validated_data
        if "review_status" in values or "note" in values:
            if "review_status" in values:
                analysis.review_status = values["review_status"]
            if "note" in values:
                analysis.review_note = values["note"]
            analysis.reviewed_by, analysis.reviewed_at = request.user, now
            analysis.save(update_fields=["review_status", "review_note", "reviewed_by", "reviewed_at"])
        analysis.refresh_from_db()
        return Response(VisionAnalysisSerializer(analysis).data)

    @action(detail=True, methods=["post"])
    def retry(self, request, pk=None):
        from apps.core.jobs import enqueue

        from .services import JOB_KIND

        analysis = self.get_object()
        if analysis.status != VisionAnalysis.Status.FAILED:
            return Response({"detail": "Only a failed analysis can be retried."}, status=status.HTTP_409_CONFLICT)
        analysis.status, analysis.error = VisionAnalysis.Status.QUEUED, ""
        analysis.save(update_fields=["status", "error"])
        enqueue(JOB_KIND, {"analysis": analysis.pk}, max_attempts=2)
        return Response(VisionAnalysisListSerializer(analysis).data, status=status.HTTP_202_ACCEPTED)


def latest_evaluation():
    summary = EVAL_DIR / "summary.json"
    try:
        return json.loads(summary.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


class VisionModelsView(APIView):
    permission_classes = [IsOfficerOrAdmin]

    def get(self, request):
        ok, reason = vision_v2.available()
        return Response({"available": ok, "reason": "" if ok else reason, **vision_v2.describe(),
                         "domains": vision_v2.taxonomy.summary(), "evaluation": latest_evaluation()})


class VisionStatsView(APIView):
    """Domain-wise counts and how often reviewers agreed with each verification status (field precision)."""

    permission_classes = [IsOfficerOrAdmin]

    def get(self, request):
        analyses = scoped_analyses(request.user)
        done = analyses.filter(status=VisionAnalysis.Status.DONE)
        objects = VisionObject.objects.filter(analysis__in=done)
        by_domain = list(objects.exclude(status="unidentified").values("domain").annotate(
            objects=Count("id"), damage=Count("id", filter=Q(kind="damage")),
            high=Count("id", filter=Q(status="high_confidence"))).order_by("-objects"))
        reviewed = objects.exclude(human_status="")
        agreement = []
        for name in ("high_confidence", "needs_review", "unidentified"):
            rows = reviewed.filter(status=name)
            total = rows.count()
            confirmed = rows.filter(human_status="confirmed").count()
            agreement.append({"status": name, "reviewed": total, "confirmed": confirmed,
                              "precision": round(confirmed / total, 4) if total else None})
        return Response({
            "analyses": analyses.count(),
            "by_status": dict(analyses.values_list("status").annotate(n=Count("id"))),
            "by_review": dict(done.values_list("review_status").annotate(n=Count("id"))),
            "by_primary_domain": dict(done.exclude(primary_domain="").values_list("primary_domain")
                                      .annotate(n=Count("id"))),
            "objects_by_domain": by_domain,
            "needs_review": done.filter(needs_review=True, review_status="pending").count(),
            "urgent_inspection": done.filter(urgent_inspection=True).count(),
            "review_agreement": agreement,
        })
