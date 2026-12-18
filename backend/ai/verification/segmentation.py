"""Damage-region segmentation of the before photo and the (aligned) after photo.

Backends, first available:

``yolo-seg``  an Ultralytics YOLO *segmentation* model (``task == "segment"``) trained on the civic classes,
              loaded from ``YOLO_SEG_WEIGHTS`` (default ``ml_models/yolo/civicai_yolo26-seg.pt``). Its instance
              masks whose class maps onto the complaint's category form the damage mask. No such weights ship
              with the project (the bundled ``yolo26n.pt`` is a COCO *detector*); train one with
              ``scripts/train_yolo.py`` on a segmentation dataset and set the path to use it.
``opencv``    ``ai.vision.damage_mask``: ring-contrast + black-hat pixels inside the region of interest (the
              originally detected boxes, else the most-changed area). Used whenever no YOLO-seg model loads;
              the result's ``backend`` says which one ran.

Both photos are segmented **in the before-photo's frame** (the after-photo is warped onto it first), so the two
masks can be compared pixel by pixel: ``mask_iou``, ``before_area`` / ``after_area`` (share of the region of
interest) and ``residual_ratio = after_area / before_area`` (how much of the damage is still there).
"""
from __future__ import annotations

import logging
import os
from pathlib import Path

import cv2
import numpy as np

from ai.common import get_or_load
from ai.config import MODEL_PATH
from ai.vision.damage_mask import damage_mask_array
from ai.vision.postprocessing import normalize_label

logger = logging.getLogger("ai.verification")

#: Below this share of the region the before photo shows too little damage to judge a repair from masks.
MIN_BEFORE_AREA = 0.02


def seg_weights() -> Path:
    value = os.environ.get("YOLO_SEG_WEIGHTS")
    return Path(value) if value else MODEL_PATH / "yolo" / "civicai_yolo26-seg.pt"


def load_yolo_seg():
    """``(model | None, reason)`` - an Ultralytics segmentation model, cached per process."""
    path = seg_weights()
    if not path.exists():
        return None, f"no YOLO segmentation weights at {path.name}"

    def _load():
        try:
            from ultralytics import YOLO

            model = YOLO(str(path))
            if getattr(model, "task", None) != "segment":
                return None, f"{path.name} is a '{getattr(model, 'task', '?')}' model, not a segmentation model"
            return model, None
        except Exception as exc:  # missing package, broken weights
            return None, f"YOLO segmentation unavailable ({type(exc).__name__}: {exc})"[:200]

    return get_or_load(f"verification.yolo_seg::{path}", _load)


def _yolo_mask(model, image, category):
    """Union of the instance masks of ``category`` (image size), or None when the model found none."""
    result = model.predict(image, verbose=False)[0]
    if result.masks is None or result.boxes is None:
        return np.zeros(image.shape[:2], bool)
    names = result.names
    h, w = image.shape[:2]
    union = np.zeros((h, w), bool)
    for mask, cls in zip(result.masks.data.cpu().numpy(), result.boxes.cls.cpu().numpy()):
        label = normalize_label(str(names.get(int(cls), "")))
        if category and label != category:
            continue
        union |= cv2.resize(mask.astype(np.uint8), (w, h), interpolation=cv2.INTER_NEAREST) > 0
    return union


def segment_pair(before, after_aligned, valid, *, category=None, roi_boxes=None):
    """Damage masks of both photos in the before frame + their comparison.

    ``roi_boxes``: normalised boxes of the region of interest (prior detections, widened, or the most-changed
    area). Returns ``{"backend", "backend_note", "before_mask", "after_mask", "roi_mask", "before_area",
    "after_area", "residual_ratio", "mask_iou", "evidence_ok"}`` (masks are boolean arrays; the rest JSON-safe).
    """
    model, note = load_yolo_seg()
    h, w = before.shape[:2]
    roi = np.zeros((h, w), bool)
    for box in roi_boxes or []:
        x1, y1, x2, y2 = (float(v) for v in box[:4])
        roi[int(max(0, y1 * h)):int(min(h, np.ceil(y2 * h))), int(max(0, x1 * w)):int(min(w, np.ceil(x2 * w)))] = True
    if not roi.any():
        roi[:] = True
    roi &= valid
    backend = "opencv"
    if model is not None:
        try:
            before_mask = _yolo_mask(model, before, category) & roi
            after_mask = _yolo_mask(model, after_aligned, category) & roi
            backend, note = "yolo-seg", None
        except Exception as exc:
            logger.warning("YOLO segmentation failed, using the OpenCV damage mask: %s", exc)
            note = f"YOLO segmentation failed ({type(exc).__name__})"
            model = None
    if model is None:
        boxes = roi_boxes or [[0.0, 0.0, 1.0, 1.0]]
        before_mask, _ = damage_mask_array(before, boxes)
        after_mask, _ = damage_mask_array(after_aligned, boxes)
        before_mask = (before_mask if before_mask is not None else np.zeros((h, w), bool)) & roi
        after_mask = (after_mask if after_mask is not None else np.zeros((h, w), bool)) & roi
    roi_pixels = max(1, int(roi.sum()))
    before_area = float(before_mask.sum()) / roi_pixels
    after_area = float(after_mask.sum()) / roi_pixels
    union = before_mask | after_mask
    iou = float((before_mask & after_mask).sum()) / max(1, int(union.sum())) if union.any() else 0.0
    return {
        "backend": backend, "backend_note": note,
        "before_mask": before_mask, "after_mask": after_mask, "roi_mask": roi,
        "before_area": round(before_area, 4), "after_area": round(after_area, 4),
        "residual_ratio": round(after_area / before_area, 4) if before_area > 1e-6 else None,
        "mask_iou": round(iou, 4),
        "evidence_ok": before_area >= MIN_BEFORE_AREA,
    }


def mask_box(mask):
    """Normalised bounding box of a boolean mask, or None when it is empty."""
    if mask is None or not mask.any():
        return None
    ys, xs = np.nonzero(mask)
    h, w = mask.shape
    return [round(xs.min() / w, 4), round(ys.min() / h, 4), round((xs.max() + 1) / w, 4), round((ys.max() + 1) / h, 4)]
