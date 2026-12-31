"""Background job handlers of the complaints app (registered with :mod:`apps.core.jobs`).

``complaint.analyze`` - the AI pipeline of a complaint submitted with ANALYSIS_MODE=async: marks it
*analyzing*, runs exactly the same pipeline as the synchronous request (prediction, priority, duplicates,
routing, SLA, assignment, notifications), then the post-analysis work (trust score, feedback label, linked
complaints, civic points, audit) and marks it *done*. Real-time events are published at each state change.

Failure handling: the pipeline itself never raises for engine errors - it leaves the complaint *submitted* and
flagged for review. The handler turns that into :class:`~apps.core.jobs.Retry` while attempts remain (a
production model that was still loading usually succeeds a minute later); the dead-letter hook marks the
complaint *failed* so it stays visible in the admin review queue.
"""
import logging

from django.contrib.auth import get_user_model

from apps.core.jobs import Retry, register

logger = logging.getLogger("apps.complaints")


def _publish_state(complaint, state, **extra):
    from apps.realtime.services import publish_complaint

    publish_complaint(complaint, "complaint.analysis", {"analysis_state": state, **extra})


@register("complaint.analyze")
def analyze_complaint(payload):
    from apps.departments.models import CivicCategory

    from .models import Complaint
    from .services.pipeline import process_new_complaint, reanalyze_complaint
    from .services.submission import finish_submission

    complaint = Complaint.objects.filter(pk=payload["complaint"]).first()
    if complaint is None:
        return {"skipped": "complaint deleted"}
    if complaint.analysis_state == Complaint.AnalysisState.DONE:
        return {"skipped": "already analysed"}
    citizen = get_user_model().objects.filter(pk=payload.get("citizen")).first()
    Complaint.objects.filter(pk=complaint.pk).update(analysis_state=Complaint.AnalysisState.ANALYZING)
    complaint.analysis_state = Complaint.AnalysisState.ANALYZING
    _publish_state(complaint, "analyzing")

    first_run = complaint.status == Complaint.Status.SUBMITTED and not complaint.predictions.exists()
    if first_run:
        analysis = process_new_complaint(complaint, actor=citizen, prior_steps=payload.get("steps"))
    else:   # a retry: the complaint exists and may hold a failed first prediction
        analysis = reanalyze_complaint(complaint, actor=citizen)
    complaint.refresh_from_db()
    if complaint.status == Complaint.Status.SUBMITTED:
        failed = [s["label"] for s in analysis.get("steps", []) if s.get("status") == "failed"]
        Complaint.objects.filter(pk=complaint.pk).update(analysis_state=Complaint.AnalysisState.QUEUED)
        _publish_state(complaint, "queued", retrying=True)
        raise Retry("AI analysis did not complete: " + (", ".join(failed) or "unknown step"))

    category = CivicCategory.objects.filter(slug=payload.get("category")).first() if payload.get("category") else None
    cleaned = {"category": category, "ai_suggested_category": payload.get("ai_suggested_category") or "",
               "description": complaint.description}
    analysis = finish_submission(complaint, citizen, cleaned, analysis, payload.get("linked") or [])
    Complaint.objects.filter(pk=complaint.pk).update(analysis_state=Complaint.AnalysisState.DONE)
    complaint.refresh_from_db()
    _publish_state(complaint, "done", status=complaint.status,
                   category=complaint.category.slug if complaint.category_id else None,
                   routing_decision=complaint.routing_decision, is_emergency=complaint.is_emergency)
    _queue_vision_v2(complaint)
    return {"complaint": complaint.pk, "status": complaint.status}


def _queue_vision_v2(complaint):
    """Multi-domain photo analysis (apps.vision) after the complaint's own analysis; never fails this job."""
    try:
        from apps.vision.services import queue_for_complaint

        queue_for_complaint(complaint)
    except Exception:
        logger.exception("Could not queue the Vision V2 analysis of complaint %s", complaint.pk)


@register("complaint.ground")
def ground_photo(payload):
    """Grounding DINO: exact boxes and the described things found in the photo (services/grounding.py)."""
    from .services.grounding import ground_prediction

    return ground_prediction(payload["prediction"])


@register("complaint.analyze:dead")
def analysis_dead(payload, error):
    from .models import Complaint

    complaint = Complaint.objects.filter(pk=payload.get("complaint")).first()
    if complaint is None:
        return
    Complaint.objects.filter(pk=complaint.pk).update(analysis_state=Complaint.AnalysisState.FAILED,
                                                     needs_manual_review=True)
    _publish_state(complaint, "failed", error=str(error)[:200])
