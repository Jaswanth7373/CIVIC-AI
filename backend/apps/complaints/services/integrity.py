"""Abuse / fraud signals and the per-citizen trust score.

Checks run at submission (photo facts) and after the AI analysis (relevance). Every finding is stored on the
complaint (``Complaint.integrity_flags``) as ``{"code", "severity", "detail"}`` and lowers the reporter's trust
score (``CitizenProfile.trust_score``, 0..1, starts at 1.0):

==========================  =======  ========================================================================
code                        penalty  meaning
==========================  =======  ========================================================================
reused_own_photo            0.10     the same photo (perceptual hash, Hamming distance <= 6 of 64 bits) was
                                     already used in another complaint by the same citizen
reused_photo_elsewhere      0.20     ... by another citizen, more than 500 m away (same place = a duplicate
                                     report, handled by duplicate detection, not a fraud signal)
photo_older_than_incident   0.05     EXIF capture time more than 7 days before the reported incident time
photo_location_mismatch     0.10     EXIF GPS more than 2 km from the reported location
edited_photo                0.00     EXIF software tag of an image editor (informational)
screenshot                  0.05     the quality gate says screenshot / digital image
irrelevant_upload           0.10     no civic defect visible AND the description is not about a civic issue
==========================  =======  ========================================================================

A clean, analysed complaint restores 0.02 (max 1.0). Effects of trust: below ``TRUST_TRIAGE`` (0.5) every
complaint goes to the admin triage queue (never auto-routed); the daily submission limit is scaled by the trust
score (minimum 3 per day). Raw EXIF values are never stored - only these derived verdicts.
"""
from __future__ import annotations

import math
from datetime import datetime, timedelta

from django.db import transaction
from django.utils import timezone

PHASH_MAX_DISTANCE = 6
REUSE_SCAN_LIMIT = 5000
REUSE_OTHER_MIN_DISTANCE_M = 500
EXIF_MAX_AGE_DAYS = 7
EXIF_MAX_DISTANCE_KM = 2.0
TRUST_TRIAGE = 0.5
TRUST_REWARD = 0.02
PENALTIES = {"reused_own_photo": 0.10, "reused_photo_elsewhere": 0.20, "photo_older_than_incident": 0.05,
             "photo_location_mismatch": 0.10, "edited_photo": 0.0, "screenshot": 0.05, "irrelevant_upload": 0.10}
EDITORS = ("photoshop", "gimp", "snapseed", "picsart", "lightroom", "canva", "pixlr")


def hamming(a: str, b: str) -> int:
    try:
        return (int(a, 16) ^ int(b, 16)).bit_count()
    except (TypeError, ValueError):
        return 64


def haversine_m(lat1, lng1, lat2, lng2) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _flag(code, detail, severity="warning"):
    return {"code": code, "severity": severity, "detail": detail, "penalty": PENALTIES.get(code, 0.0)}


def photo_flags(*, citizen, latitude, longitude, incident_at, photos, exclude_complaint_id=None):
    """Flags from the photos' perceptual hashes and EXIF facts. ``photos`` = [{"phash", "exif_facts"}]."""
    from ..models import Complaint, ComplaintImage

    flags = []
    hashes = [p.get("phash") for p in photos if p.get("phash")]
    if hashes:
        # Only (complaint id, hash) pairs are read: loading 5000 full rows with their complaint and location
        # cost ~0.4 s per submission; the complaint is fetched for the (single) match only.
        recent = (ComplaintImage.objects.exclude(phash="").order_by("-id")
                  .values_list("complaint_id", "phash")[:REUSE_SCAN_LIMIT])
        for complaint_id, phash in recent:
            if exclude_complaint_id and complaint_id == exclude_complaint_id:
                continue
            if not any(hamming(h, phash) <= PHASH_MAX_DISTANCE for h in hashes):
                continue
            other = Complaint.objects.select_related("location").get(pk=complaint_id)
            if other.citizen_id == citizen.pk:
                flags.append(_flag("reused_own_photo", f"the same photo was used in {other.complaint_number}"))
            else:
                distance = haversine_m(float(latitude), float(longitude), other.location.lat, other.location.lng)
                if distance > REUSE_OTHER_MIN_DISTANCE_M:
                    flags.append(_flag("reused_photo_elsewhere", f"the same photo was reported "
                                       f"{distance / 1000:.1f} km away in {other.complaint_number}", "high"))
            break   # one match is enough evidence
    for photo in photos:
        facts = photo.get("exif_facts") or {}
        captured = facts.get("captured_at")
        if captured and incident_at:
            try:
                taken = timezone.make_aware(datetime.fromisoformat(captured)) if timezone.is_aware(incident_at) \
                    else datetime.fromisoformat(captured)
                if incident_at - taken > timedelta(days=EXIF_MAX_AGE_DAYS):
                    flags.append(_flag("photo_older_than_incident",
                                       f"the photo was taken {(incident_at - taken).days} days before the incident"))
            except ValueError:
                pass
        if facts.get("latitude") is not None and latitude is not None:
            km = haversine_m(facts["latitude"], facts["longitude"], float(latitude), float(longitude)) / 1000
            if km > EXIF_MAX_DISTANCE_KM:
                flags.append(_flag("photo_location_mismatch",
                                   f"the photo's GPS position is {km:.1f} km from the reported location"))
        software = str(facts.get("software") or "").lower()
        if any(editor in software for editor in EDITORS):
            flags.append(_flag("edited_photo", "the photo was saved by an image editor", "info"))
    return _unique(flags)


def analysis_flags(analysis):
    """Flags from the AI result: screenshot (quality gate) and irrelevant upload."""
    flags = []
    vision = (analysis or {}).get("vision") or {}
    text = (analysis or {}).get("text") or {}
    issues = [i.get("code") for i in (vision.get("quality_gate") or {}).get("issues") or []]
    if "screenshot" in issues:
        flags.append(_flag("screenshot", "the photo looks like a screenshot or digital image"))
    no_defect = vision and vision.get("primary_category") == "other" and not vision.get("detections")
    text_other = not text or (text.get("category") == "other" or float(text.get("confidence") or 0) < 0.35)
    if no_defect and text_other:
        flags.append(_flag("irrelevant_upload", "no civic issue is visible and the description is not about one"))
    return flags


def _unique(flags):
    seen, out = set(), []
    for f in flags:
        if f["code"] not in seen:
            seen.add(f["code"])
            out.append(f)
    return out


def trust_of(user) -> float:
    """The stored score, read fresh (a cached ``user.citizen_profile`` may predate this request's penalties)."""
    from apps.accounts.models import CitizenProfile

    if user is None or getattr(user, "pk", None) is None:
        return 1.0
    score = CitizenProfile.objects.filter(user_id=user.pk).values_list("trust_score", flat=True).first()
    return float(score) if score is not None else 1.0


def apply_trust(user, flags):
    """Lower the trust score by the flags' penalties, or reward a clean complaint. Returns the new score."""
    from apps.accounts.models import CitizenProfile

    if user is None or getattr(user, "role", None) != "citizen":
        return 1.0
    with transaction.atomic():
        profile, _ = CitizenProfile.objects.select_for_update().get_or_create(user=user)
        penalty = sum(f.get("penalty", 0.0) for f in flags)
        score = profile.trust_score - penalty if penalty else profile.trust_score + TRUST_REWARD
        profile.trust_score = round(min(1.0, max(0.0, score)), 3)
        profile.save(update_fields=["trust_score"])
    return profile.trust_score


def record_flags(complaint, flags):
    """Merge ``flags`` into ``complaint.integrity_flags`` (by code) and save."""
    if not flags:
        return
    existing = {f["code"]: f for f in complaint.integrity_flags or []}
    for f in flags:
        existing[f["code"]] = {k: v for k, v in f.items() if k != "penalty"}
    complaint.integrity_flags = list(existing.values())
    complaint.save(update_fields=["integrity_flags"])
