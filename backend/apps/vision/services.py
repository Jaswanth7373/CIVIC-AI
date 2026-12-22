"""Running and storing Vision V2 analyses, and connecting them to complaints (docs/VISION_V2.md).

* :func:`create_analysis` stores the request and queues the ``vision.analyze`` job (the engine takes seconds on a
  CPU, so it never runs inside a web request).
* :func:`run_analysis` (the job) runs ``ai.vision_v2.analyze``, saves the report, the panels and one
  ``VisionObject`` per object, adds a photo-only severity suggestion from the existing severity module, and for a
  complaint photo with a suspected urgent hazard asks the department and administrators for a qualified
  inspection. The complaint's own severity, priority and routing are never changed automatically.
* :func:`auto_enabled` decides whether complaint photos are analysed automatically.
"""
from __future__ import annotations

import csv
import io
import logging

from django.conf import settings
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.db import transaction
from django.utils import timezone

from ai.exceptions import ModelUnavailableError

from .models import VisionAnalysis, VisionObject

logger = logging.getLogger("apps.vision")
JOB_KIND = "vision.analyze"
PANEL_NAMES = ("original", "boxes", "segmentation", "damage", "ground_truth")


def auto_enabled() -> bool:
    """``VISION_V2_AUTO``: true / false; empty = only in production model mode (the demo mode has no detector)."""
    value = str(getattr(settings, "VISION_V2_AUTO", "") or "").strip().lower()
    if value in ("1", "true", "yes", "on"):
        return True
    if value in ("0", "false", "no", "off"):
        return False
    return str((getattr(settings, "CIVICAI", {}) or {}).get("MODEL_MODE", "demo")).lower() == "production"


def create_analysis(*, user=None, image=None, complaint=None, domains=None, ground_truth=None) -> VisionAnalysis:
    from apps.core.jobs import enqueue

    analysis = VisionAnalysis.objects.create(created_by=user, image=image, complaint=complaint,
                                             requested_domains=list(domains or []), ground_truth=ground_truth)
    enqueue(JOB_KIND, {"analysis": analysis.pk}, max_attempts=2)
    return analysis


def queue_for_complaint(complaint):
    """Called after a complaint's own analysis: analyse its photo with V2 when enabled and available."""
    from ai.vision_v2 import available

    if complaint.primary_image is None or not auto_enabled():
        return None
    ok, _ = available()
    if not ok or complaint.vision_analyses.exists():
        return None
    return create_analysis(complaint=complaint)


def _severity_suggestion(report, category):
    """Photo-only severity from the existing severity module, fed with V2's damage evidence."""
    from ai.severity.predictor import predict_severity

    damage = report["damage"]
    identified = [r for r in damage["regions"] if r["status"] != "unidentified"]
    vision = {
        "category": category,
        "confidence": max((o["confidence"] for o in report["objects"] if o["status"] != "unidentified"), default=0.0),
        "visual_severity": max((r["severity_prior"] for r in identified), default=0.0),
        "detected_objects": [{"label": category, "area_ratio": r["area_ratio"]} for r in identified],
        "damage_mask": {"damaged_pixel_ratio": damage["damaged_area_ratio"]},
        "quality": {"is_blurry": any(i.get("code") == "blurry" for i in report["quality"]["gate"].get("issues", [])),
                    "is_dark": any(i.get("code") == "too_dark" for i in report["quality"]["gate"].get("issues", []))},
    }
    try:
        result = predict_severity(category=category, vision=vision)
    except Exception as exc:  # the suggestion is optional; never fail the analysis for it
        logger.warning("Severity suggestion failed: %s", exc)
        return None
    return {"severity": result.get("severity"), "score": result.get("score"), "category": category,
            "basis": "photo evidence only (V2 damage regions); the complaint's severity is not changed",
            "urgent_inspection": report["severity_signals"]["urgent_inspection"],
            "urgent_reasons": report["severity_signals"]["urgent_reasons"]}


def _resolve_department(report):
    suggestion = report.get("department")
    if not suggestion:
        return None
    from apps.departments.models import CivicCategory

    category = CivicCategory.objects.filter(slug=suggestion["category"]).select_related("department").first()
    department = getattr(category, "department", None) if category else None
    return {**suggestion, "category_name": getattr(category, "name", None),
            "department_id": getattr(department, "pk", None), "department_name": getattr(department, "name", None)}


def _save_panels(analysis, panels):
    paths = {}
    for name, data in panels.items():
        extension = "jpg" if name == "original" else "png"
        path = default_storage.save(f"vision/panels/{analysis.pk}/{name}.{extension}", ContentFile(data))
        paths[name] = path
    return paths


def _alert_hazard(analysis, report):
    from apps.notifications.models import Notification
    from apps.notifications.services import notify_admins, notify_department_officers

    complaint = analysis.complaint
    notes = [n for n in report["damage"]["safety"] if n["urgent_inspection"]]
    labels = sorted({r["label"] for r in report["damage"]["regions"]
                     if r["status"] == "high_confidence" and r.get("safety") in {n["key"] for n in notes}})
    if not labels:
        return
    message = (f"The photo of {complaint.complaint_number} shows a suspected {', '.join(labels).lower()}. "
               "A qualified inspection is recommended. This is an automatic suggestion from the photo; it does "
               "not confirm a hazard.")
    kwargs = dict(title="Suspected hazard in a complaint photo", message=message, complaint=complaint,
                  notification_type=Notification.Type.MANUAL_REVIEW_REQUESTED)
    notify_admins(**kwargs)
    if complaint.department_id:
        notify_department_officers(complaint.department, **kwargs)


def run_analysis(analysis_id):
    from ai.vision_v2 import analyze

    analysis = VisionAnalysis.objects.select_related("complaint", "complaint__category").get(pk=analysis_id)
    if analysis.status == VisionAnalysis.Status.DONE:
        return {"skipped": "already done"}
    photo = analysis.photo
    analysis.status, analysis.started_at = VisionAnalysis.Status.RUNNING, timezone.now()
    analysis.save(update_fields=["status", "started_at"])
    if photo is None:
        return _fail(analysis, "There is no photo to analyse.")
    try:
        with photo.open("rb") as handle:
            data = handle.read()
        result = analyze(data, domains=analysis.requested_domains or None, ground_truth=analysis.ground_truth)
    except ModelUnavailableError as exc:
        return _fail(analysis, f"The vision engine is not available: {exc}")
    except Exception as exc:  # a bad photo or an engine error ends this analysis, never the worker
        logger.exception("Vision V2 analysis %s failed", analysis_id)
        return _fail(analysis, f"Analysis failed ({exc.__class__.__name__}: {exc})")

    report = result["report"]
    department = _resolve_department(report)
    report["department"] = department
    category = (analysis.complaint.category.slug if analysis.complaint_id and analysis.complaint.category_id
                else (department or {}).get("category") or "other")
    report["severity_suggestion"] = _severity_suggestion(report, category) if report["damage"]["count"] else None
    with transaction.atomic():
        analysis.panels = _save_panels(analysis, result["panels"])
        analysis.report = report
        analysis.status = VisionAnalysis.Status.DONE
        analysis.error = ""
        analysis.primary_domain = report["primary_domain"] or ""
        analysis.object_count = report["object_count"]
        analysis.needs_review = report["needs_review"]
        analysis.urgent_inspection = report["severity_signals"]["urgent_inspection"]
        analysis.engine_version = report["engine"]
        analysis.models_used = report["models"]
        analysis.duration_ms = int(report["timings_ms"]["total"])
        analysis.finished_at = timezone.now()
        analysis.save()
        analysis.detected_objects.all().delete()
        VisionObject.objects.bulk_create([VisionObject(
            analysis=analysis, object_id=o["id"], key=o["key"], domain=o["domain"], kind=o["kind"],
            label=o["label"], confidence=o["confidence"],
            cross_check=(o["cross_check"] or {}).get("probability"), status=o["status"], box=o["box"],
            polygon=o["polygon"], area_px=o["area_px"], area_ratio=o["area_ratio"], parent=o.get("parent") or "",
        ) for o in report["objects"]])
    if analysis.complaint_id and analysis.urgent_inspection:
        try:
            _alert_hazard(analysis, report)
        except Exception:  # notifications are best effort
            logger.exception("Could not send the hazard notification for analysis %s", analysis_id)
    return {"analysis": analysis.pk, "objects": analysis.object_count, "primary": analysis.primary_domain}


def _fail(analysis, message):
    analysis.status, analysis.error, analysis.finished_at = VisionAnalysis.Status.FAILED, message, timezone.now()
    analysis.save(update_fields=["status", "error", "finished_at"])
    return {"analysis": analysis.pk, "failed": message}


def report_csv(analysis) -> str:
    """Object-level table of one analysis (formula-like cells neutralised for spreadsheets)."""
    def cell(value):
        text = "" if value is None else str(value)
        return "'" + text if text[:1] in ("=", "+", "-", "@", "\t", "\r") and not _is_number(text) else text

    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["object_id", "domain", "label", "kind", "status", "detector_confidence", "cross_check",
                     "x1", "y1", "x2", "y2", "area_px", "area_ratio", "has_mask", "damage_of", "human_status",
                     "human_label"])
    human = {o.object_id: o for o in analysis.detected_objects.all()}
    for o in (analysis.report or {}).get("objects", []):
        row = human.get(o["id"])
        writer.writerow([cell(v) for v in (
            o["id"], o["domain"], o["label"], o["kind"], o["status"], o["confidence"],
            (o.get("cross_check") or {}).get("probability"), *o["box"], o["area_px"], o["area_ratio"],
            o["has_mask"], o.get("parent") or "", getattr(row, "human_status", ""), getattr(row, "human_key", ""))])
    return out.getvalue()


def _is_number(text):
    try:
        float(text)
        return True
    except ValueError:
        return False


def delete_files(analysis):
    for path in (analysis.panels or {}).values():
        try:
            default_storage.delete(path)
        except Exception:  # missing file
            pass
    if analysis.image:
        analysis.image.delete(save=False)
