"""Feature engineering for the ML-assisted severity model.

``build_features(...)`` takes exactly the inputs of ``assess_severity`` (category, vision / text outputs, location
risk, complaint counts) and returns an ordered ``{name: float}`` vector. Missing evidence is encoded explicitly
(``has_photo`` / ``has_text`` / ``has_location`` = 0 and the dependent features 0), never guessed.

Groups (``FEATURE_GROUPS``) - the explanation aggregates feature contributions per group:

visual_damage           detector confidence (YOLO or demo heuristic), visual severity, number of defect boxes,
                        total box area, OpenCV damaged-pixel ratio and box fill (``ai.vision.damage_mask``; shares
                        of the *image*, not physical area), photo blurry / dark
safety_risk             category public-safety weight, text safety score, count of public-safety keywords and
                        critical-hazard cues ("open manhole", "live wire" ...) in the text, YOLO26 scene exposure (people / vehicles / animals nearby)
infrastructure_impact   category base severity, NLP impact strength, number of impact types, text severity cues,
                        urgency score, description length, reported duration
sensitive_location      location risk score, risk-zone hit, high-traffic flag, sensitive places and vulnerable
                        people named in the text (school, hospital, children ...)
repeated_complaints     nearby complaints, same-category complaints, linked duplicates (log1p counts)
category                one-hot of the nine built-in classes (admin categories: all zeros + profile values)
"""
import math

from ..config import CIVIC_CLASSES
from .severity_config import DEFAULT_CATEGORY_PROFILES, UNKNOWN_CATEGORY_PROFILE
from .severity_engine import impact_strength

FEATURE_GROUPS = {
    "visual_damage": ["has_photo", "detector_confidence", "visual_severity", "n_objects", "box_area_ratio",
                      "damaged_pixel_ratio", "box_fill_ratio", "photo_blurry", "photo_dark"],
    "safety_risk": ["category_safety_weight", "has_text", "text_safety_score", "safety_keyword_count",
                    "hazard_cue_count", "scene_exposure"],
    "infrastructure_impact": ["category_base_severity", "impact_strength", "n_impact_types", "text_severity_cues",
                              "urgency_score", "description_words", "log_duration_days"],
    "sensitive_location": ["has_location", "location_risk", "risk_zone_hit", "high_traffic",
                           "sensitive_place_mentions"],
    "repeated_complaints": ["log_nearby", "log_same_category", "log_duplicates"],
    "category": [f"cat_{slug}" for slug in CIVIC_CLASSES],
}
FEATURE_NAMES = [name for names in FEATURE_GROUPS.values() for name in names]
GROUP_OF = {name: group for group, names in FEATURE_GROUPS.items() for name in names}
GROUP_LABELS = {"visual_damage": "Visual damage", "safety_risk": "Safety risk",
                "infrastructure_impact": "Infrastructure impact", "sensitive_location": "Nearby sensitive location",
                "repeated_complaints": "Repeated complaints", "category": "Issue type"}
FEATURE_LABELS = {
    "has_photo": "photo provided", "detector_confidence": "detector confidence", "visual_severity": "visual severity",
    "n_objects": "defects detected", "box_area_ratio": "defect box area (share of image)",
    "damaged_pixel_ratio": "damaged pixels (share of image)", "box_fill_ratio": "damaged share of defect box",
    "photo_blurry": "blurry photo", "photo_dark": "dark photo", "category_safety_weight": "category safety weight",
    "has_text": "description provided", "text_safety_score": "text safety score",
    "safety_keyword_count": "public-safety keywords", "hazard_cue_count": "hazard cues in text",
    "scene_exposure": "people / vehicles near the issue", "category_base_severity": "category base severity",
    "impact_strength": "described impact", "n_impact_types": "impact types", "text_severity_cues": "text severity cues",
    "urgency_score": "urgency cues", "description_words": "description length",
    "log_duration_days": "how long the issue has existed", "has_location": "location assessed",
    "location_risk": "location risk", "risk_zone_hit": "inside a risk zone", "high_traffic": "high-traffic area",
    "sensitive_place_mentions": "sensitive places mentioned", "log_nearby": "nearby complaints",
    "log_same_category": "same-category complaints nearby", "log_duplicates": "linked duplicates",
    **{f"cat_{slug}": f"category {slug.replace('_', ' ')}" for slug in CIVIC_CLASSES},
}
SENSITIVE_WORDS = ("school", "hospital", "child", "children", "elderly", "temple", "market", "junction", "bus", "metro",
                   "college", "clinic", "park")


def _num(value, default=0.0, low=None, high=None):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(number):
        return default
    if low is not None:
        number = max(low, number)
    if high is not None:
        number = min(high, number)
    return number


def _count(value):
    return max(0, int(_num(value)))


def build_features(*, category, category_profile=None, vision=None, text=None, location_risk=None,
                   nearby_count=0, frequency_count=0, duplicate_count=0):
    """Ordered ``{feature: float}`` for one complaint (see module docstring)."""
    profile = dict(DEFAULT_CATEGORY_PROFILES.get(category, UNKNOWN_CATEGORY_PROFILE))
    if isinstance(category_profile, dict):
        for key in ("base_severity", "public_safety_weight"):
            if category_profile.get(key) is not None:
                profile[key] = _num(category_profile[key], profile[key])
    f = dict.fromkeys(FEATURE_NAMES, 0.0)

    if isinstance(vision, dict) and vision.get("category") is not None:
        objects = [o for o in vision.get("detected_objects") or [] if isinstance(o, dict)
                   and (o.get("label") in (None, category) or not category)]
        quality = vision.get("quality") or {}
        mask = vision.get("damage_mask") or {}
        scene = vision.get("scene") or {}
        f.update(has_photo=1.0, detector_confidence=_num(vision.get("confidence"), 0, 0, 1),
                 visual_severity=_num(vision.get("visual_severity"), 0, 0, 1), n_objects=float(len(objects)),
                 box_area_ratio=min(1.0, sum(_num(o.get("area_ratio"), 0, 0, 1) for o in objects)),
                 damaged_pixel_ratio=_num(mask.get("damaged_pixel_ratio"), 0, 0, 1),
                 box_fill_ratio=_num(mask.get("box_fill_ratio"), 0, 0, 1),
                 photo_blurry=float(bool(quality.get("is_blurry"))), photo_dark=float(bool(quality.get("is_dark"))),
                 scene_exposure=_num(scene.get("exposure"), 0, 0, 1) if scene.get("status") == "ok" else 0.0)

    f["category_safety_weight"] = _num(profile["public_safety_weight"], 0.4, 0, 1)
    f["category_base_severity"] = _num(profile["base_severity"], 40, 0, 100) / 100.0
    if isinstance(text, dict):
        impacts = [i for i in text.get("impacts") or [] if isinstance(i, dict)]
        safety = [i for i in impacts if i.get("type") == "public_safety"]
        signals = text.get("signals") or {}
        hazard_cues = signals.get("critical_hazards") or []
        vulnerable = signals.get("vulnerable") or []
        words = len(str(text.get("clean_text") or "").split())
        mentions = set(" ".join(map(str, text.get("location_mentions") or [])).split()) | set(map(str, vulnerable))
        f.update(has_text=1.0, text_safety_score=_num(text.get("safety_score"), 0, 0, 1),
                 safety_keyword_count=float(sum(len(i.get("evidence") or []) for i in safety)),
                 hazard_cue_count=float(len(hazard_cues) if isinstance(hazard_cues, (list, tuple)) else 0),
                 impact_strength=impact_strength(impacts), n_impact_types=float(len(impacts)),
                 text_severity_cues=_num(text.get("severity_hint_score"), 0, 0, 1),
                 urgency_score=_num(text.get("urgency_score"), 0, 0, 1),
                 description_words=math.log1p(words),
                 log_duration_days=math.log1p(_num(signals.get("duration_days"), 0, 0, 3650)),
                 sensitive_place_mentions=float(sum(w in mentions for w in SENSITIVE_WORDS)))

    if isinstance(location_risk, dict) and location_risk.get("score") is not None:
        f.update(has_location=1.0, location_risk=_num(location_risk.get("score"), 0, 0, 1),
                 risk_zone_hit=float(bool(location_risk.get("zones"))),
                 high_traffic=float(bool(location_risk.get("is_high_traffic"))))
    elif isinstance(location_risk, (int, float)) and not isinstance(location_risk, bool):
        f.update(has_location=1.0, location_risk=_num(location_risk, 0, 0, 1))

    f["log_nearby"] = math.log1p(_count(nearby_count))
    f["log_same_category"] = math.log1p(_count(frequency_count))
    f["log_duplicates"] = math.log1p(_count(duplicate_count))
    if category in CIVIC_CLASSES:
        f[f"cat_{category}"] = 1.0
    return f


def feature_vector(features):
    """``features`` dict -> list in ``FEATURE_NAMES`` order."""
    return [float(features.get(name, 0.0)) for name in FEATURE_NAMES]
