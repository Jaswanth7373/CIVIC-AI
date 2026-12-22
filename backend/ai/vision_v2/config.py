"""Settings of the Vision Intelligence Engine V2. Every number has a reason next to it (docs/VISION_V2.md).

Paths can be overridden with environment variables; thresholds are fitted by
``scripts/vision_v2/evaluate.py --fit-thresholds`` and stored in ``ml_models/vision_v2/calibration.json``
(until then the defaults below are used and every report says ``"calibrated": false``).
"""
from __future__ import annotations

import json
import os
from pathlib import Path

from ai import config as ai_config

MODEL_DIR = Path(os.environ.get("VISION_V2_DIR") or (Path(ai_config.MODEL_PATH) / "vision_v2"))

# Open-vocabulary detector + instance segmentation (Ultralytics YOLOE-26, AGPL-3.0). The small model is the
# largest that runs in about a third of a second per 640 px photo on a laptop CPU (measured: 0.31-0.37 s on a
# Ryzen 5 4500U); "m"/"l" are more accurate and fit a server with a GPU.
OPEN_VOCAB_WEIGHTS = os.environ.get("VISION_V2_OPEN_VOCAB_WEIGHTS", "yoloe-26s-seg.pt")
# Text embeddings of the whole vocabulary, computed once by ``manage.py vision_v2_setup`` (needs the 242 MB
# MobileCLIP2 text encoder only for that step, never at request time).
EMBEDDINGS_FILE = MODEL_DIR / "vocab_embeddings.pt"
# Trained per-domain detectors: ``domains/<domain>.pt`` (optionally ``domains/<domain>.labels.json`` mapping the
# model's class names onto taxonomy keys). Produced by the notebooks in ``scripts/vision_v2/``.
DOMAIN_MODEL_DIR = MODEL_DIR / "domains"
CALIBRATION_FILE = MODEL_DIR / "calibration.json"

IMGSZ = int(os.environ.get("VISION_V2_IMGSZ", "640"))
# Raw detections below this are dropped before verification (keeps the candidate list short). Low on purpose:
# the open-vocabulary model's scores for civic damage are low even when it is right (0.15-0.5 on real photos).
MIN_DETECTOR_CONFIDENCE = 0.08
# Photos whose long side exceeds this are also analysed in 2 x 2 overlapping tiles, so small objects (a bottle,
# an insulator) are seen at a usable resolution. Tiles overlap by TILE_OVERLAP of their size.
TILE_MIN_SIDE = 1600
TILE_OVERLAP = 0.2
# Same-object duplicates (several phrasings of one object, tiles, two models): IoU at or above this = one object.
DUPLICATE_IOU = 0.5
# Two different labels on (nearly) the same region = a label conflict; the weaker one becomes an alternative.
CONFLICT_IOU = 0.75
MAX_OBJECTS = 60

# Verification thresholds (detector confidence) used until calibration.json exists.
DEFAULT_THRESHOLDS = {
    # below LOW: too weak to name -> UNIDENTIFIED (kept, so a reviewer can label it)
    "low": 0.12,
    # at or above HIGH *and* the CLIP crop check agrees -> HIGH CONFIDENCE; everything between -> NEEDS REVIEW
    "high": {"object": 0.40, "damage": 0.35},
    # CLIP crop agreement: the crop's probability for the detected object among its domain's objects and
    # generic distractors must be at least this to count as agreement
    "clip_agree": 0.35,
}

# Router: CLIP domain probabilities (softmax over domain prompt embeddings + "no civic issue", CLIP's logit
# scale 100). A domain is relevant at or above ROUTE_MIN; detections add evidence (see router.combine_scores).
ROUTE_MIN = 0.15
ROUTE_CLIP_WEIGHT = 0.6     # final domain score = 0.6 x CLIP scene probability + 0.4 x best verified detection
SECONDARY_MIN = 0.20
MAX_DOMAINS = 4

# Annotated panels: drawn at most this many pixels on the long side (every panel at the same scale).
PANEL_MAX_SIDE = 1600


def load_calibration() -> dict:
    """``{"low", "high": {kind: t}, "clip_agree", "per_key": {key: high}, "calibrated", "fitted_at"}``."""
    thresholds = {"low": DEFAULT_THRESHOLDS["low"], "high": dict(DEFAULT_THRESHOLDS["high"]),
                  "clip_agree": DEFAULT_THRESHOLDS["clip_agree"], "per_key": {}, "calibrated": False,
                  "fitted_at": None}
    try:
        stored = json.loads(CALIBRATION_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return thresholds
    for name in ("low", "clip_agree", "fitted_at"):
        if name in stored:
            thresholds[name] = stored[name]
    thresholds["high"].update(stored.get("high") or {})
    thresholds["per_key"] = dict(stored.get("per_key") or {})
    thresholds["calibrated"] = bool(stored.get("calibrated", True))
    return thresholds
