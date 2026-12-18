"""YOLO26 scene understanding: who and what is exposed to a civic issue.

The civic-issue decision (pothole, garbage ...) comes from the techniques in :mod:`ai.vision.model`. This module
adds a *second, independent* view of the same photo: a pretrained **YOLO26n** object detector (Ultralytics, COCO's
80 classes) finds the people, vehicles and animals around the issue. That answers a question the defect model
cannot: *is anyone at risk right now?* A pothole with three scooters and a pedestrian next to it is more urgent
than the same pothole on an empty road.

Output (``detect_scene(bgr)``)::

    {"status": "ok", "model_version": "yolo26n-coco", "framework": "Ultralytics 8.4.60",
     "objects": [{"label": "person", "group": "people", "confidence": 0.81, "box": [x1, y1, x2, y2]}],
     "counts": {"people": 2, "vehicles": 1, "animals": 0, "street_furniture": 0},
     "exposure": 0.71, "summary": "YOLO26 sees 2 people and 1 vehicle near the issue.", "processing_time_ms": 95}

Boxes are normalised to 0..1. ``exposure`` (0..1) is a saturating count of what is exposed::

    exposure = 1 - exp(-(1.0 * people + 0.6 * vehicles + 0.4 * animals) / 2)

It feeds the public-safety factor of :mod:`ai.severity` (it can only raise it). Without a scene result the
severity is exactly what it was before.

Switch: ``YOLO_SCENE`` (read on every call)

    auto (default)  run when ``ultralytics`` is installed and the weights file exists; never downloads
                    during a request (``python scripts/download_yolo.py`` fetches the 5 MB weights once)
    on              also allow Ultralytics to download the weights on first use
    off             never run (the test suites use this)

Every other outcome is reported in ``status`` (``disabled`` / ``unavailable`` / ``error``) with a ``reason``; a scene
failure never breaks image analysis.
"""
from __future__ import annotations

import logging
import math
import os
import threading
import time
from importlib import metadata
from pathlib import Path

import numpy as np

from ai import config as ai_config
from ai.common import get_or_load, get_statuses, set_status

from . import config as vcfg

logger = logging.getLogger("ai.vision.scene")

STATUS_NAME = "vision.yolo_scene"
TASK = "Scene context detection (people, vehicles, animals at risk)"
SCENE_MODEL_NAME = "yolo26n"
SCENE_MODEL_VERSION = "yolo26n-coco"
SCENE_CONFIDENCE = 0.35
SCENE_IOU = 0.5
SCENE_IMGSZ = 640
SCENE_MAX_DETECTIONS = 30
MAX_REPORTED = 12

# COCO class -> exposure group. Classes not listed (cups, laptops ...) are ignored.
SCENE_GROUPS = {
    "person": "people",
    "bicycle": "vehicles", "car": "vehicles", "motorcycle": "vehicles", "bus": "vehicles", "truck": "vehicles",
    "train": "vehicles",
    "dog": "animals", "cat": "animals", "cow": "animals", "horse": "animals", "sheep": "animals",
    "bird": "animals",
    "traffic light": "street_furniture", "fire hydrant": "street_furniture", "stop sign": "street_furniture",
    "parking meter": "street_furniture", "bench": "street_furniture",
}
GROUPS = ("people", "vehicles", "animals", "street_furniture")
EXPOSURE_WEIGHTS = {"people": 1.0, "vehicles": 0.6, "animals": 0.4}
EXPOSURE_SCALE = 2.0
_NOUNS = {"people": ("person", "people"), "vehicles": ("vehicle", "vehicles"), "animals": ("animal", "animals"),
          "street_furniture": ("street fixture", "street fixtures")}

_failures: dict[str, tuple[float, str]] = {}


def scene_setting() -> str:
    value = str(os.environ.get("YOLO_SCENE") or "auto").strip().lower()
    return value if value in ("auto", "on", "off") else "auto"


def scene_weights() -> Path:
    value = os.environ.get("YOLO_SCENE_WEIGHTS")
    if value:
        path = Path(value)
        return path if path.is_absolute() else (ai_config.BACKEND_ROOT / path).resolve()
    return ai_config.MODEL_PATH / "yolo" / f"{SCENE_MODEL_NAME}.pt"


def _installed() -> bool:
    import importlib.util

    return importlib.util.find_spec("ultralytics") is not None


def _framework() -> str:
    try:
        return f"Ultralytics {metadata.version('ultralytics')}"
    except metadata.PackageNotFoundError:
        return "Ultralytics"


def exposure_score(counts: dict) -> float:
    """``1 - exp(-(1.0 people + 0.6 vehicles + 0.4 animals) / 2)`` rounded to 3 decimals."""
    weighted = sum(EXPOSURE_WEIGHTS[g] * max(0, int(counts.get(g, 0))) for g in EXPOSURE_WEIGHTS)
    return round(1.0 - math.exp(-weighted / EXPOSURE_SCALE), 3)


def summarize(counts: dict) -> str:
    parts = []
    for group in GROUPS:
        n = int(counts.get(group, 0))
        if n:
            singular, plural = _NOUNS[group]
            parts.append(f"{n} {singular if n == 1 else plural}")
    if not parts:
        return "YOLO26 sees no people, vehicles or animals near the issue."
    joined = parts[0] if len(parts) == 1 else ", ".join(parts[:-1]) + f" and {parts[-1]}"
    return f"YOLO26 sees {joined} near the issue."


class SceneDetector:
    """A pretrained YOLO26n (COCO) detector behind a lock (one Ultralytics model is not thread-safe)."""

    def __init__(self, weights: Path):
        from ultralytics import YOLO   # lazy: heavy optional dependency

        self.weights = Path(weights)
        self.model = YOLO(str(self.weights))
        names = self.model.names
        self.names = dict(names) if isinstance(names, dict) else dict(enumerate(names))
        self._lock = threading.Lock()

    def detect(self, img: np.ndarray) -> list[dict]:
        with self._lock:
            results = self.model.predict(img, conf=SCENE_CONFIDENCE, iou=SCENE_IOU, imgsz=SCENE_IMGSZ,
                                         max_det=SCENE_MAX_DETECTIONS, device=ai_config.DEVICE, verbose=False)
        boxes = results[0].boxes
        xyxy = _to_numpy(boxes.xyxy).reshape(-1, 4)
        confs = _to_numpy(boxes.conf).reshape(-1)
        classes = _to_numpy(boxes.cls).reshape(-1).astype(int)
        return [{"label": str(self.names.get(int(c), c)), "confidence": float(p), "box": [float(v) for v in b]}
                for b, p, c in zip(xyxy, confs, classes)]


def _to_numpy(value) -> np.ndarray:
    for attr in ("detach", "cpu"):
        if hasattr(value, attr):
            value = getattr(value, attr)()
    return value.numpy() if hasattr(value, "numpy") else np.asarray(value)


def unavailable_reason(setting: str | None = None):
    """Why the detector cannot run under ``setting`` (None when it can)."""
    setting = setting or scene_setting()
    if setting == "off":
        return "disabled", "YOLO_SCENE=off"
    if not _installed():
        return "unavailable", "the 'ultralytics' package is not installed (pip install -r requirements-ml.txt)"
    weights = scene_weights()
    if setting == "auto" and not weights.exists():
        return "unavailable", f"weights {weights.name} not found - run scripts/download_yolo.py (or set YOLO_SCENE=on)"
    failure = _failures.get(str(weights))
    if failure and time.monotonic() - failure[0] < vcfg.LOAD_RETRY_SECONDS:
        return "error", failure[1]
    return None


def load_detector() -> SceneDetector | None:
    if unavailable_reason():
        return None
    weights = scene_weights()
    try:
        detector = get_or_load(f"{STATUS_NAME}:{weights}", lambda: SceneDetector(weights))
    except Exception as exc:
        reason = f"could not load {weights.name} ({type(exc).__name__}: {str(exc)[:120]})"
        logger.warning("YOLO26 scene detector unavailable: %s", reason)
        _failures[str(weights)] = (time.monotonic(), reason)
        set_status(STATUS_NAME, task=TASK, status="error", version=SCENE_MODEL_VERSION, framework=_framework(),
                   detail=reason)
        return None
    set_status(STATUS_NAME, task=TASK, status="active", version=SCENE_MODEL_VERSION, framework=_framework(),
               detail=f"Pretrained {SCENE_MODEL_NAME} (COCO) loaded from {weights.name}.")
    return detector


def _skipped(status: str, reason: str) -> dict:
    return {"status": status, "reason": reason, "model_version": SCENE_MODEL_VERSION, "objects": [],
            "counts": {g: 0 for g in GROUPS}, "exposure": None, "summary": "", "processing_time_ms": 0}


def build_scene(detections: list[dict], width: int, height: int) -> dict:
    """Group raw detections (pixel boxes) into the scene result (without timing / status)."""
    objects = []
    for det in sorted(detections, key=lambda d: -d["confidence"]):
        group = SCENE_GROUPS.get(det["label"])
        if group is None:
            continue
        x1, y1, x2, y2 = det["box"]
        box = [round(min(1.0, max(0.0, v)), 4) for v in (x1 / width, y1 / height, x2 / width, y2 / height)]
        if box[2] <= box[0] or box[3] <= box[1]:
            continue
        objects.append({"label": det["label"], "group": group, "confidence": round(det["confidence"], 4),
                        "box": box})
    counts = {g: sum(1 for o in objects if o["group"] == g) for g in GROUPS}
    return {"objects": objects[:MAX_REPORTED], "counts": counts, "exposure": exposure_score(counts),
            "summary": summarize(counts)}


def detect_scene(img: np.ndarray) -> dict:
    """Run YOLO26 on a BGR image; never raises (failures come back as ``status`` + ``reason``)."""
    blocked = unavailable_reason()
    if blocked:
        return _skipped(*blocked)
    detector = load_detector()
    if detector is None:
        return _skipped(*(unavailable_reason() or ("error", "scene detector could not be loaded")))
    started = time.perf_counter()
    try:
        detections = detector.detect(img)
    except Exception as exc:   # inference must never break the complaint flow
        logger.exception("YOLO26 scene detection failed")
        return _skipped("error", f"inference failed ({type(exc).__name__})")
    h, w = img.shape[:2]
    scene = build_scene(detections, w, h)
    return {"status": "ok", "reason": None, "model_version": SCENE_MODEL_VERSION, "framework": _framework(),
            **scene, "processing_time_ms": int(round((time.perf_counter() - started) * 1000))}


def describe() -> dict:
    """Model-info entry (no model loading)."""
    base = {"name": STATUS_NAME, "task": TASK, "framework": _framework(), "version": SCENE_MODEL_VERSION,
            "is_demo": False}
    for status in get_statuses():
        if status["name"] == STATUS_NAME and not unavailable_reason():
            return {**base, "status": status["status"], "detail": status["detail"]}
    blocked = unavailable_reason()
    if blocked:
        status, reason = blocked
        status = {"disabled": "disabled", "error": "error"}.get(status, "not_installed"
                                                                 if "not installed" in reason else "weights_missing")
        return {**base, "status": status, "detail": f"YOLO26 scene detection off: {reason}."}
    return {**base, "status": "available",
            "detail": f"Pretrained {SCENE_MODEL_NAME} (COCO) found; loads on the first photo."}
