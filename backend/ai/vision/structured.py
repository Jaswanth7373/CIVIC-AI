"""The structured, multi-label part of the vision result (shared by every technique).

``analyze_image`` keeps its original keys (``category``, ``confidence``, ``detected_objects`` ...) and adds::

    detections[]:          {category, label, name, confidence, bbox [x, y, w, h], box [x1, y1, x2, y2],
                            area_ratio, is_defect: True, emergency, score}
    scene_objects[]:       non-defect context {label, name, confidence, bbox, box, is_defect: False, source}
    primary_category       the category the complaint is about
    secondary_categories[] other defects visible in the same photo [{category, confidence, label}]
    is_emergency, emergency_reasons[], safety_message
    needs_review, review_reasons[]
    quality_gate           ai.vision.quality.assess_quality output

All boxes are normalised to 0..1 (top-left origin). ``bbox`` is ``[x, y, width, height]``.

**Primary issue score** of a detection::

    score = confidence * size * centrality * severity_prior
    size  = 0.5 + 0.5 * min(1, sqrt(area_ratio / 0.30))

The size term is a dampened ``area_ratio``: with the raw ratio a large mild defect (a long crack) would always
beat a small deadly one (a hanging wire). The *primary category* is the calibrated classification decision
(measured to be the more accurate choice); the score orders detections and picks the region shown first, and
secondary categories are the other categories with a convincing defect region.
"""
from __future__ import annotations

import math

from .defects import CATEGORY_DEFAULT_DEFECT, CATEGORY_SEVERITY_PRIOR, DEFECTS, DEMO_CLASS_DEFECT, safety_message

SECONDARY_MIN_CONFIDENCE = 0.50
EMERGENCY_MIN_CONFIDENCE = 0.55
#: An emergency in a *secondary* category needs this much region evidence (a pole in the background of a
#: garbage photo must not raise an electrical emergency).
EMERGENCY_SECONDARY_MIN_CONFIDENCE = 0.70
#: Auto-routing gate (also applied after fusion): confident AND clearly ahead of the runner-up.
AUTO_MIN_CONFIDENCE = 0.75
AUTO_MIN_MARGIN = 0.20


def to_xywh(box):
    x1, y1, x2, y2 = box
    return [round(x1, 4), round(y1, 4), round(max(0.0, x2 - x1), 4), round(max(0.0, y2 - y1), 4)]


def _norm(box, w, h):
    x1, y1, x2, y2 = (float(v) for v in box)
    x1, x2 = sorted((min(max(x1, 0.0), w), min(max(x2, 0.0), w)))
    y1, y2 = sorted((min(max(y1, 0.0), h), min(max(y2, 0.0), h)))
    if x2 - x1 < 1 or y2 - y1 < 1:
        return None
    return [round(x1 / w, 4), round(y1 / h, 4), round(x2 / w, 4), round(y2 / h, 4)]


def _centrality(box) -> float:
    """1.0 for a box centred in the lower-middle of the frame, down to 0.6 at the top corners."""
    cx, cy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    dist = math.hypot(cx - 0.5, cy - 0.6) / math.hypot(0.5, 0.6)
    return round(1.0 - 0.4 * min(1.0, dist), 3)


def primary_score(confidence, area_ratio, centrality, category) -> float:
    size = 0.5 + 0.5 * min(1.0, math.sqrt(max(area_ratio, 0.0) / 0.30))
    return round(float(confidence) * size * float(centrality) * CATEGORY_SEVERITY_PRIOR.get(category, 0.3), 4)


def build_detections(raw_detections, objects, work_shape, *, regional: bool):
    """Defect detections in the structured format.

    ``regional``: raw detections come from the CLIP region model (pixel boxes with ``defect`` labels); else the
    already post-processed ``objects`` (demo / YOLO) are converted.
    """
    h, w = work_shape[:2]
    out = []
    if regional:
        for det in raw_detections:
            box = _norm(det["box"], w, h)
            if box is None:
                continue
            out.append(_detection(det["label"], det.get("defect"), det["confidence"], box,
                                  det.get("centrality") or _centrality(box), det.get("label_confidence")))
    else:
        for obj in objects:
            defect = DEMO_CLASS_DEFECT.get(obj.get("detector_label")) or CATEGORY_DEFAULT_DEFECT.get(obj["label"])
            out.append(_detection(obj["label"], defect, obj["confidence"], obj["box"], _centrality(obj["box"])))
    out.sort(key=lambda d: -d["score"])
    return out


def _detection(category, defect_label, confidence, box, centrality, label_confidence=None):
    defect = DEFECTS.get(defect_label or "")
    area = round(max(0.0, box[2] - box[0]) * max(0.0, box[3] - box[1]), 4)
    return {
        "category": category,
        "label": defect.label if defect else (defect_label or category),
        "name": defect.name if defect else str(category).replace("_", " "),
        "confidence": round(float(confidence), 4),
        "bbox": to_xywh(box),
        "box": box,
        "area_ratio": area,
        "is_defect": True,
        "emergency": bool(defect and defect.emergency),
        "score": primary_score(confidence, area, centrality, category),
        # how clearly exactly this defect is seen; ``confidence`` may only say that the category is right
        "label_confidence": round(float(confidence if label_confidence is None else label_confidence), 4),
    }


def build_scene_objects(raw_scene, yolo_scene, work_shape):
    h, w = work_shape[:2]
    out = []
    for obj in raw_scene or []:
        box = _norm(obj["box"], w, h)
        if box is None:
            continue
        out.append({"label": obj["label"], "name": obj.get("name", obj["label"]),
                    "confidence": round(float(obj["confidence"]), 4), "bbox": to_xywh(box), "box": box,
                    "is_defect": False, "source": "clip"})
    if isinstance(yolo_scene, dict) and yolo_scene.get("status") == "ok":
        for obj in yolo_scene.get("objects") or []:
            out.append({"label": obj["label"], "name": obj["label"], "confidence": obj["confidence"],
                        "bbox": to_xywh(obj["box"]), "box": obj["box"], "is_defect": False, "source": "yolo26"})
    return out


def secondary_categories(detections, primary):
    best = {}
    for det in detections:
        cat = det["category"]
        if cat in (primary, "other") or det["confidence"] < SECONDARY_MIN_CONFIDENCE:
            continue
        if cat not in best or det["confidence"] > best[cat]["confidence"]:
            best[cat] = {"category": cat, "confidence": det["confidence"], "label": det["label"]}
    return sorted(best.values(), key=lambda s: -s["confidence"])


def emergency_assessment(detections, primary, secondary):
    """An emergency needs evidence of the dangerous defect itself: a broken lamp is electrical too, but no danger to life."""
    secondary_cats = {s["category"] for s in secondary}
    reasons, category = [], None
    for det in detections:
        sure = det.get("label_confidence", det["confidence"])
        if not det["emergency"] or sure < EMERGENCY_MIN_CONFIDENCE:
            continue
        if det["category"] == primary or (det["category"] in secondary_cats
                                          and sure >= EMERGENCY_SECONDARY_MIN_CONFIDENCE):
            reasons.append(f"{det['name']} visible ({sure:.0%})")
            category = category or det["category"]
    return bool(reasons), list(dict.fromkeys(reasons)), (safety_message(category) if category else "")


def review_assessment(probs, confidence, quality_gate, primary, detections, *, is_demo=False):
    ranked = sorted(probs.values(), reverse=True)
    margin = ranked[0] - (ranked[1] if len(ranked) > 1 else 0.0)
    reasons = []
    if is_demo:
        # Measured on real photos (held-out split): demo heuristics 26.6% accurate, and the image-only gate
        # would auto-route at 29% precision. The photo alone never routes a complaint in Demo AI Mode.
        reasons.append("demo heuristics are not reliable enough on real photos to route by the image alone")
    if quality_gate.get("retake"):
        reasons.append("photo quality: " + "; ".join(i["code"] for i in quality_gate["issues"] if i["level"] == "retake"))
    if confidence < AUTO_MIN_CONFIDENCE:
        reasons.append(f"image confidence {confidence:.0%} is below {AUTO_MIN_CONFIDENCE:.0%}")
    if margin < AUTO_MIN_MARGIN:
        reasons.append(f"the top two categories are only {margin:.0%} apart")
    if primary == "other" and not detections:
        reasons.append("no civic defect is clearly visible")
    return bool(reasons), reasons, round(margin, 4)
