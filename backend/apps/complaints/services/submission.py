"""Complaint submission - the core integration flow of CivicAI (BUILD_SPEC section 3.1).

    validate -> upload (image facts: perceptual hashes, size, dimensions)
    -> save (Location + Complaint "submitted" + ComplaintImage + "submitted" timeline event, one transaction)
    -> pipeline.process_new_complaint: AI analysis -> prediction -> priority -> duplicates -> routing -> SLA
       -> auto-assignment -> database commit -> notifications -> hotspot check
    -> +10 civic points -> audit log

Every step is timed and returned in ``analysis["steps"]`` so the frontend can replay the real pipeline. Input
errors are rejected *before* anything is written (HTTP 400); once the complaint is saved, AI or side-effect
problems never fail the submission (they are reported as failed steps and the complaint is flagged for review).
"""
import logging
import os
from datetime import timedelta

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.core.validators import validate_image_upload

from ..models import Complaint, ComplaintImage, Location, StatusHistory
from .grounding import queue_grounding
from .helpers import (
    SUBMISSION_POINTS,
    StepRecorder,
    award_civic_points,
    image_hashes,
    image_size,
    quantize_coordinate,
    read_upload,
    run_side_effect,
    to_float,
)
from .pipeline import STEP_LABELS, process_new_complaint
from .status import add_event

logger = logging.getLogger("apps.complaints")

DESCRIPTION_MIN_LENGTH = 10
DESCRIPTION_MAX_LENGTH = 2000
#: Tolerated clock difference between the citizen's device and the server for ``incident_at``.
CLOCK_SKEW_SECONDS = 300
LOCATION_FIELDS = {"address": 255, "landmark": 150, "area": 120, "city": 100, "pincode": 10}


MAX_PHOTOS = 5


def find_replay(citizen, client_request_id):
    """The complaint this citizen already created with this idempotency key (offline-queue retries), or None."""
    if not client_request_id or citizen is None:
        return None
    return Complaint.objects.filter(client_request_id=str(client_request_id)[:64], citizen=citizen).first()


def submit_complaint(*, citizen, data, image=None, request=None, images=None):
    """Create a complaint and run the whole AI pipeline synchronously.

    data: validated serializer data - {"description", "title"?, "latitude", "longitude", "address"?, "landmark"?,
          "area"?, "city"?, "pincode"?, "category"? (CivicCategory | None), "incident_at"?}
    image: uploaded file (validated) or None.

    Steps (in order, each timed and reported): validate, upload, save, preprocess, image_analysis,
    text_analysis, multimodal_fusion, severity, priority, duplicate_detection, department_routing,
    officer_assignment, database_save, notification.

    Returns: (complaint, analysis) where analysis = {"steps": [...], "summary": {...}} (see API contract). With
    ANALYSIS_MODE=async the analysis is queued instead: ``{"state": "queued", "job", "steps", "summary"}``.
    """
    photos_in = [p for p in [image, *(images or [])] if p is not None]
    if len(photos_in) > MAX_PHOTOS:
        raise ValidationError({"images": [f"Attach at most {MAX_PHOTOS} photos."]})
    image = photos_in[0] if photos_in else None
    recorder = StepRecorder()
    with recorder.step("validate", STEP_LABELS["validate"]) as step:
        cleaned = _validate(citizen, data, image)
        for extra in photos_in[1:]:
            try:
                validate_image_upload(extra)
            except DjangoValidationError as exc:
                raise ValidationError({"images": list(exc.messages)})
        step.detail = (f"Description ({len(cleaned['description'])} characters), location "
                       f"({cleaned['latitude']}, {cleaned['longitude']})"
                       + (" and photo checked." if image is not None else " checked; no photo attached."))

    photos = []   # [(stored file, facts)]
    flags = []
    with recorder.step("upload", STEP_LABELS["upload"]) as step:
        if image is None:
            step.skip("No photo attached - the description and location drive the analysis.")
        else:
            from apps.core.privacy import redact_upload

            from .integrity import photo_flags

            for upload in photos_in:
                facts = _image_facts(upload)            # hashes of the photo as taken (reuse detection)
                exif = getattr(upload, "exif_facts", None)
                stored, redaction = redact_upload(upload)
                facts["redaction"] = {k: v for k, v in redaction.items() if k != "error"}
                photos.append((stored, facts, exif))
            flags = photo_flags(citizen=citizen, latitude=cleaned["latitude"], longitude=cleaned["longitude"],
                                incident_at=cleaned["incident_at"],
                                photos=[{"phash": f["phash"], "exif_facts": e} for _, f, e in photos])
            first = photos[0][1]
            hashed = ("perceptual hashes computed" if first["phash"]
                      else "perceptual hashing unavailable - duplicates will use text and location")
            blurred = sum(f["redaction"].get("faces", 0) + f["redaction"].get("people_heads", 0)
                          + f["redaction"].get("plates", 0) for _, f, _ in photos)
            step.detail = (f"{len(photos)} photo(s) received ({first['width']}x{first['height']} px first); {hashed}; "
                           f"{blurred} face / number-plate region(s) blurred for privacy"
                           + (f"; integrity flags: {', '.join(f['code'] for f in flags)}" if flags else "") + ".")

    with recorder.step("save", STEP_LABELS["save"]) as step:
        complaint = _create_complaint(citizen, cleaned, photos)
        if flags:
            from .integrity import record_flags

            record_flags(complaint, flags)
        step.detail = f"Registered as {complaint.complaint_number}."

    linked_slugs = [c.slug if hasattr(c, "slug") else str(c) for c in (data.get("linked_categories") or [])]
    if analysis_is_async():
        return complaint, _queue_analysis(complaint, citizen, cleaned, linked_slugs, recorder.steps)
    analysis = process_new_complaint(complaint, actor=citizen, prior_steps=recorder.steps, request=request)
    Complaint.objects.filter(pk=complaint.pk).update(analysis_state=Complaint.AnalysisState.DONE)
    complaint.analysis_state = Complaint.AnalysisState.DONE
    return complaint, finish_submission(complaint, citizen, cleaned, analysis, linked_slugs, request=request)


def analysis_is_async():
    """ANALYSIS_MODE=async: the request returns as soon as the complaint is saved (HTTP 202) and the AI
    pipeline runs in the background job queue; progress is pushed as real-time events."""
    from django.conf import settings

    return str(getattr(settings, "ANALYSIS_MODE", "sync")).lower() == "async"


def _queue_analysis(complaint, citizen, cleaned, linked_slugs, steps):
    from apps.core.jobs import enqueue

    category = cleaned.get("category")
    payload = {"complaint": complaint.pk, "citizen": citizen.pk, "steps": steps,
               "category": category.slug if category is not None else None,
               "ai_suggested_category": cleaned.get("ai_suggested_category") or "",
               "linked": linked_slugs}
    Complaint.objects.filter(pk=complaint.pk).update(analysis_state=Complaint.AnalysisState.QUEUED)
    complaint.analysis_state = Complaint.AnalysisState.QUEUED
    job = enqueue("complaint.analyze", payload)
    return {"state": "queued", "job": job.pk, "steps": steps,
            "summary": {"complaint_number": complaint.complaint_number, "status": complaint.status,
                        "analysis_state": "queued"}}


def finish_submission(complaint, citizen, cleaned, analysis, linked_slugs, *, request=None):
    """Everything after the AI pipeline: trust score, feedback label, linked complaints, civic points, audit.
    Shared by the synchronous request and the background job. Returns ``analysis``."""
    from apps.audit.services import log_action

    image = complaint.primary_image
    _after_analysis(complaint, citizen, cleaned, analysis)
    linked = _create_linked(complaint, citizen, cleaned, linked_slugs, request)
    if linked:
        analysis["summary"]["linked_complaints"] = [
            {"id": c.pk, "complaint_number": c.complaint_number,
             "category": c.category.slug if c.category_id else None,
             "department": c.department.name if c.department_id else None} for c in linked]

    run_side_effect("Civic points for a new complaint", award_civic_points, citizen, SUBMISSION_POINTS)
    summary = analysis["summary"]
    run_side_effect(
        "Audit log of a new complaint", log_action, citizen, "create", entity=complaint,
        description=f"Complaint {complaint.complaint_number} submitted",
        changes={
            "category": (summary.get("category") or {}).get("slug"),
            "priority_score": summary.get("priority_score"),
            "priority_level": summary.get("priority_level"),
            "department": (summary.get("department") or {}).get("code"),
            "has_image": image is not None,
        },
        request=request,
    )
    run_side_effect("Queue the image-text detection", queue_grounding, complaint)
    return analysis


# ---------------------------------------------------------------------------------------------------------------
# Steps
# ---------------------------------------------------------------------------------------------------------------
def _validate(citizen, data, image):
    """Business validation (defence in depth behind the serializer). Raises DRF ValidationError (HTTP 400)."""
    if citizen is None or not getattr(citizen, "is_authenticated", False) or not citizen.is_active:
        raise ValidationError({"citizen": ["A signed-in, active citizen account is required to report an issue."]})
    errors = {}
    description = str(data.get("description") or "").strip()
    if len(description) < DESCRIPTION_MIN_LENGTH:
        errors["description"] = [f"Describe the issue in at least {DESCRIPTION_MIN_LENGTH} characters."]
    elif len(description) > DESCRIPTION_MAX_LENGTH:
        errors["description"] = [f"Keep the description under {DESCRIPTION_MAX_LENGTH} characters."]

    latitude, longitude = data.get("latitude"), data.get("longitude")
    if latitude is None or not -90 <= to_float(latitude, 999) <= 90:
        errors["latitude"] = ["A latitude between -90 and 90 is required."]
    if longitude is None or not -180 <= to_float(longitude, 999) <= 180:
        errors["longitude"] = ["A longitude between -180 and 180 is required."]

    incident_at = data.get("incident_at") or timezone.now()
    if incident_at > timezone.now() + timedelta(seconds=CLOCK_SKEW_SECONDS):
        errors["incident_at"] = ["The incident time cannot be in the future."]

    if image is not None:
        try:
            validate_image_upload(image)
        except DjangoValidationError as exc:
            errors["image"] = list(exc.messages)
    if errors:
        raise ValidationError(errors)

    cleaned = {
        "description": description,
        "title": str(data.get("title") or "").strip()[:160],
        "latitude": quantize_coordinate(latitude),
        "longitude": quantize_coordinate(longitude),
        "category": data.get("category"),
        "incident_at": incident_at,
        "client_request_id": (str(data.get("client_request_id") or "").strip()[:64] or None),
        "ai_suggested_category": str(data.get("ai_suggested_category") or "").strip()[:60],
        "group_id": data.get("group_id"),
    }
    for name, max_length in LOCATION_FIELDS.items():
        cleaned[name] = str(data.get(name) or "").strip()[:max_length]
    return cleaned


def _image_facts(image):
    """Size, dimensions and perceptual hashes of the uploaded photo (stored on ComplaintImage)."""
    data = read_upload(image)
    hashes = image_hashes(data)
    width, height = int(hashes.get("width") or 0), int(hashes.get("height") or 0)
    if not width or not height:
        width, height = image_size(data)
    return {
        "file_size": int(getattr(image, "size", 0) or len(data)),
        "width": width,
        "height": height,
        "phash": str(hashes.get("phash") or "")[:32],
        "dhash": str(hashes.get("dhash") or "")[:32],
    }


def _create_complaint(citizen, cleaned, photos):
    """Location + Complaint + ComplaintImages + "submitted" event in one transaction (files removed on failure).

    ``photos`` = [(file, facts, exif)]; the first is the ORIGINAL photo, the others ADDITIONAL.
    """
    stored_names = []
    image = photos[0][0] if photos else None
    try:
        with transaction.atomic():
            location = Location.objects.create(
                latitude=cleaned["latitude"], longitude=cleaned["longitude"],
                **{name: cleaned[name] for name in LOCATION_FIELDS},
            )
            complaint = Complaint.objects.create(
                citizen=citizen,
                title=cleaned["title"],
                description=cleaned["description"],
                reported_category=cleaned["category"],
                status=Complaint.Status.SUBMITTED,
                location=location,
                incident_at=cleaned["incident_at"],
                client_request_id=cleaned.get("client_request_id"),
                group_id=cleaned.get("group_id"),
            )
            for index, (upload, facts, _exif) in enumerate(photos):
                kind = ComplaintImage.Kind.ORIGINAL if index == 0 else ComplaintImage.Kind.ADDITIONAL
                photo = ComplaintImage(complaint=complaint, kind=kind, **facts)
                photo.image.save(upload.name, upload, save=False)
                stored_names.append(photo.image.name)
                photo.save()
            reported = cleaned["category"]
            add_event(
                complaint, StatusHistory.Event.SUBMITTED, actor=citizen, new_status=Complaint.Status.SUBMITTED,
                remarks="Complaint submitted by the citizen.",
                metadata={"has_image": image is not None, "photos": len(photos),
                          "reported_category": reported.slug if reported is not None else None},
            )
    except Exception:
        for name in stored_names:
            _delete_stored_file(name)
        raise
    return complaint


def _after_analysis(complaint, citizen, cleaned, analysis):
    """Trust score update and the citizen-correction feedback record (learning loop)."""
    from .integrity import PENALTIES, apply_trust

    complaint.refresh_from_db(fields=["integrity_flags"])
    flags = [{**f, "penalty": PENALTIES.get(f.get("code"), 0.0)} for f in complaint.integrity_flags or []]
    run_side_effect("Trust score update", apply_trust, citizen, flags)
    suggested = cleaned.get("ai_suggested_category")
    chosen = cleaned.get("category")
    if suggested and chosen is not None:
        # A confirmation is a label too: precision needs the agreements, not only the corrections.
        from .feedback import record_feedback

        note = ("Citizen changed the AI-suggested category before submitting." if chosen.slug != suggested
                else "Citizen confirmed the AI-suggested category.")
        run_side_effect("Citizen feedback", record_feedback, complaint, source="citizen", predicted=suggested,
                        corrected=chosen.slug, actor=citizen, note=note)


def _create_linked(parent, citizen, cleaned, categories, request):
    """One linked complaint per additional department (secondary issues in the same photo), sharing a group id."""
    import uuid

    from django.core.files.base import ContentFile

    from apps.departments.models import CivicCategory

    slugs = [c.slug if hasattr(c, "slug") else str(c) for c in categories if c]
    by_slug = {c.slug: c for c in CivicCategory.objects.filter(slug__in=slugs)}
    categories = [by_slug[s] for s in slugs if s in by_slug]
    categories = [c for c in categories if parent.category_id is None or c.pk != parent.category_id]
    if not categories:
        return []
    if parent.group_id is None:
        parent.group_id = uuid.uuid4()
        parent.save(update_fields=["group_id"])
    created = []
    seen_departments = {parent.department_id}
    for category in categories[:3]:
        if category.department_id in seen_departments:
            continue
        seen_departments.add(category.department_id)
        copies = []
        for photo in parent.images.order_by("id"):
            photo.image.open("rb")
            try:
                content = ContentFile(photo.image.read(), name=os.path.basename(photo.image.name))
            finally:
                photo.image.close()
            facts = {k: getattr(photo, k) for k in ("width", "height", "file_size", "phash", "dhash", "redaction")}
            copies.append((content, facts, None))
        linked_cleaned = {**cleaned, "category": category, "client_request_id": None, "group_id": parent.group_id,
                          "title": "", "description": f"{cleaned['description']}\n\n(Linked to {parent.complaint_number}: "
                                                      f"{category.name} visible in the same photo.)"[:2000]}
        child = _create_complaint(citizen, linked_cleaned, copies)
        process_new_complaint(child, actor=citizen, request=request)
        created.append(child)
    return created


def _delete_stored_file(name):
    from django.core.files.storage import default_storage

    try:
        default_storage.delete(name)
    except OSError:
        logger.warning("Could not remove orphaned upload %s", name)
