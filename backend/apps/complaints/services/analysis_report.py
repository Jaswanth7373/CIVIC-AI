"""The "why" of an AI analysis, in a small structure the report panel can show.

``build_analysis_report(analysis)`` reads a ``run_analysis`` result, or a stored ``AIPrediction.raw_output``, which has
the same shape, and returns only what a reader needs to judge the result:

    {
      "review_reasons": ["image and text disagree", ...],   # why a person should check it (empty = none found)
      "agreement": "agree" | "disagree" | "single_modality" | "none",
      "auto_route": bool,                                   # fusion considered it safe to route without a person
      "photo": {                                            # null when there was no photo
        "quality_issues": [{"code", "level", "message"}], "retake": bool,
        "other_issues": [{"category", "confidence"}],       # further issues visible in the same photo
        "safety": {"is_emergency", "reasons", "message"},
        "checks": {"agrees", "learned_top", "zero_shot_top"} | null,   # few-shot adapter vs text prompts
        "review_reasons": [...],                            # why the photo alone would not be routed
        "calibrated": bool, "photos": int, "photos_consistent": bool,
      },
      "text": {"uncertain": bool, "reasons": [...], "language": str | null},
    }

Nothing here is recomputed: every value comes from the stored engine output, so old complaints get the same report.
"""
from __future__ import annotations


def _dict(value) -> dict:
    return value if isinstance(value, dict) else {}


def _list(value) -> list:
    return value if isinstance(value, list) else []


def _unique(items):
    seen, out = set(), []
    for item in items:
        text = str(item).strip()
        if text and text.lower() not in seen:
            seen.add(text.lower())
            out.append(text)
    return out


def build_analysis_report(analysis) -> dict:
    analysis = _dict(analysis)
    vision, text = _dict(analysis.get("vision")), _dict(analysis.get("text"))
    fusion, severity = _dict(analysis.get("fusion")), _dict(analysis.get("severity"))

    # Mirrors AIPrediction.needs_review (services/pipeline.py): fusion, text-only uncertainty, severity model.
    reasons = list(_list(fusion.get("review_reasons")))
    if not vision and text.get("needs_human_review"):
        reasons += [f"description: {r}" for r in _list(text.get("review_reasons"))] \
            or ["the text classifier is unsure of its decision"]
    if severity.get("needs_review"):
        reasons += [f"severity: {r}" for r in _list(severity.get("review_reasons"))] \
            or ["the severity estimate is uncertain"]

    photo = None
    if vision:
        gate = _dict(vision.get("quality_gate"))
        emergency = _dict(analysis.get("emergency"))
        adapter = _dict(vision.get("adapter"))
        consistency = _dict(vision.get("consistency"))
        photo = {
            "quality_issues": [{"code": str(i.get("code", "")), "level": str(i.get("level", "")),
                                "message": str(i.get("message", ""))}
                               for i in _list(gate.get("issues")) if isinstance(i, dict) and i.get("code")],
            "retake": bool(gate.get("retake")),
            "other_issues": [{"category": str(s.get("category")), "confidence": s.get("confidence")}
                             for s in _list(vision.get("secondary_categories"))
                             if isinstance(s, dict) and s.get("category")][:5],
            "safety": {"is_emergency": bool(emergency.get("is_emergency", vision.get("is_emergency"))),
                       "reasons": _unique(_list(emergency.get("reasons")) or _list(vision.get("emergency_reasons"))),
                       "message": str(emergency.get("safety_message") or vision.get("safety_message") or "")},
            "checks": ({"agrees": bool(adapter.get("agrees")), "learned_top": adapter.get("learned_top"),
                        "zero_shot_top": adapter.get("zero_shot_top")} if adapter else None),
            "review_reasons": _unique(_list(vision.get("review_reasons"))),   # why the photo alone would not route
            "calibrated": bool(vision.get("calibration")),
            "photos": int(consistency.get("photos") or 1),
            "photos_consistent": bool(consistency.get("consistent", True)),
        }
    return {
        "review_reasons": _unique(reasons),
        "agreement": str(fusion.get("agreement") or "none"),
        "auto_route": bool(fusion.get("auto_route")),
        "photo": photo,
        "text": ({"uncertain": bool(text.get("needs_human_review")),
                  "reasons": _unique(_list(text.get("review_reasons"))),
                  "language": text.get("language_name") or text.get("language")} if text else None),
    }
