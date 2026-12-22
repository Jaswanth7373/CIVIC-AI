"""Object verification (Vision V2, spec phase 7): HIGH CONFIDENCE / NEEDS REVIEW / UNIDENTIFIED.

Evidence compared for every detected object:

1. the detector's own score (open-vocabulary YOLOE-26 and, when trained for the domain, a YOLO26 model);
2. agreement between the two detectors (same object, IoU >= 0.5) when both ran;
3. the CLIP crop check (does an independent image-text model name the same object for that region?);
4. label conflicts on the same region (``alternatives`` from :func:`detectors.merge_detections`).

Rules (thresholds from :func:`config.load_calibration`; defaults until fitted on labelled data):

* **UNIDENTIFIED** - detector score below ``low``, or CLIP calls the crop a generic distractor (plain road, wall,
  sky ...) while giving the detected object under 10 %. The region is kept, its label is *not* asserted: the
  candidate label is shown as a suggestion only.
* **HIGH CONFIDENCE** - score at least ``high`` for its kind (or for its key, once calibrated) *and* independent
  agreement: CLIP names the same object (probability >= ``clip_agree``) or a trained domain model found it too;
  and no stronger conflicting label.
* **NEEDS REVIEW** - everything else, with the reasons listed.

The scores reported are the models' raw outputs; the status is a rule on top of them, not a new number.
"""
from __future__ import annotations

from . import taxonomy

HIGH = "high_confidence"
REVIEW = "needs_review"
UNIDENTIFIED = "unidentified"
STATUS_LABELS = {HIGH: "High confidence", REVIEW: "Needs review", UNIDENTIFIED: "Unidentified"}


def classify(det, clip: dict | None, thresholds: dict, *, clip_available: bool) -> tuple[str, list[str]]:
    obj = taxonomy.OBJECTS[det.key]
    reasons = []
    high = thresholds["per_key"].get(det.key, thresholds["high"].get(obj.kind, 0.4))
    trained_agrees = len(det.sources) > 1
    if det.confidence < thresholds["low"]:
        return UNIDENTIFIED, [f"detector score {det.confidence:.2f} is below {thresholds['low']:.2f}"]
    if clip and clip["top_key"] == "distractor" and clip["probability"] < 0.10:
        return UNIDENTIFIED, ["the cross-check sees no such object in this region "
                              f"({taxonomy.OBJECTS[det.key].label}: {clip['probability']:.0%})"]

    clip_agrees = bool(clip) and (clip["top_key"] == det.key or clip["probability"] >= thresholds["clip_agree"])
    if clip_agrees:
        reasons.append(f"cross-check agrees ({clip['probability']:.0%})")
    elif clip:
        other = clip["top_key"]
        other_label = taxonomy.OBJECTS[other].label if other in taxonomy.OBJECTS else "background"
        reasons.append(f"cross-check prefers {other_label} ({clip['top_probability']:.0%})")
    elif clip_available:
        reasons.append("region too small to cross-check")
    else:
        reasons.append("cross-check unavailable")
    if trained_agrees:
        reasons.append("found by two detectors")
    conflict = [alt for alt in det.alternatives if alt["confidence"] >= 0.8 * det.confidence]
    if conflict:
        names = ", ".join(taxonomy.OBJECTS[alt["key"]].label for alt in conflict)
        reasons.append(f"competing label on the same region: {names}")
    if det.confidence >= high and (clip_agrees or trained_agrees) and not conflict:
        return HIGH, reasons
    if det.confidence < high:
        reasons.insert(0, f"detector score {det.confidence:.2f} is below {high:.2f}")
    return REVIEW, reasons
