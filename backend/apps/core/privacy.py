"""Privacy redaction of complaint photos: blur faces and vehicle number plates before a photo is stored.

What is detected (best effort - always conservative, i.e. it prefers blurring too much over too little):

* **Faces**: OpenCV's YuNet CNN face detector (``ml_models/privacy/face_detection_yunet_2023mar.onnx``, 230 KB,
  MIT licence, from opencv_zoo), plus - when the YOLO26 scene detector is available - the head region (top 22%)
  of every detected person taller than 6% of the photo, which catches small and side-on faces YuNet misses.
* **Number plates**: there is no dependable plate detector in the dependency set, so the *lower-centre band* of
  every detected car / bus / truck / motorcycle (where plates are mounted, front or back) is blurred. This
  over-blurs bumpers but reliably hides the plate. A dedicated plate detector would be more precise.

The blur is a strong Gaussian blur plus pixelation (unrecoverable). Metadata is already stripped by
:func:`apps.core.images.sanitize_image_upload`. Switch: ``PRIVACY_REDACTION`` (default on).

Limitations (stated honestly): faces turned away, very small (< ~15 px) or heavily occluded faces and plates on
vehicles the scene detector misses are not found. Without the YOLO weights only faces are redacted.
"""
from __future__ import annotations

import logging
import os
import threading
from pathlib import Path

import cv2
import numpy as np

from ai import config as ai_config

logger = logging.getLogger("apps.core.privacy")

YUNET_MODEL = Path(ai_config.MODEL_PATH) / "privacy" / "face_detection_yunet_2023mar.onnx"
FACE_SCORE = 0.6
VEHICLES = {"car", "bus", "truck", "motorcycle"}
_lock = threading.Lock()
_detector = {"model": None, "failed": False}


def enabled() -> bool:
    return str(os.environ.get("PRIVACY_REDACTION", "on")).lower() in ("1", "on", "true", "yes")


def _yunet():
    with _lock:
        if _detector["model"] is None and not _detector["failed"]:
            try:
                if not YUNET_MODEL.is_file():
                    raise FileNotFoundError(str(YUNET_MODEL))
                _detector["model"] = cv2.FaceDetectorYN.create(str(YUNET_MODEL), "", (320, 320), FACE_SCORE)
            except Exception as exc:  # noqa: BLE001 - missing model / old OpenCV: faces from YOLO only
                logger.warning("YuNet face detector unavailable: %s", exc)
                _detector["failed"] = True
        return _detector["model"]


def detect_faces(img: np.ndarray) -> list[list[int]]:
    detector = _yunet()
    if detector is None:
        return []
    h, w = img.shape[:2]
    scale = min(1.0, 1280.0 / max(h, w))
    view = cv2.resize(img, (int(w * scale), int(h * scale))) if scale < 1.0 else img
    with _lock:
        detector.setInputSize((view.shape[1], view.shape[0]))
        _, faces = detector.detect(view)
    boxes = []
    for face in faces if faces is not None else []:
        x, y, fw, fh = (float(v) / scale for v in face[:4])
        pad = 0.25
        boxes.append([int(x - pad * fw), int(y - pad * fh), int(x + fw * (1 + pad)), int(y + fh * (1 + pad))])
    return boxes


def scene_regions(img: np.ndarray) -> tuple[list, list]:
    """(head boxes of people, plate bands of vehicles) from the YOLO26 scene detector (pixel boxes)."""
    from ai.vision.scene import detect_scene

    scene = detect_scene(img)
    if scene.get("status") != "ok":
        return [], []
    h, w = img.shape[:2]
    heads, plates = [], []
    for obj in scene.get("objects") or []:
        x1, y1, x2, y2 = obj["box"][0] * w, obj["box"][1] * h, obj["box"][2] * w, obj["box"][3] * h
        bw, bh = x2 - x1, y2 - y1
        if obj["label"] == "person" and bh > 0.06 * h:
            heads.append([int(x1), int(y1), int(x2), int(y1 + 0.22 * bh)])
        elif obj["label"] in VEHICLES:
            plates.append([int(x1 + 0.2 * bw), int(y1 + 0.55 * bh), int(x2 - 0.2 * bw), int(y2)])
    return heads, plates


def blur_regions(img: np.ndarray, boxes) -> np.ndarray:
    out = img.copy()
    h, w = img.shape[:2]
    for x1, y1, x2, y2 in boxes:
        x1, y1, x2, y2 = max(0, x1), max(0, y1), min(w, x2), min(h, y2)
        if x2 - x1 < 2 or y2 - y1 < 2:
            continue
        roi = out[y1:y2, x1:x2]
        small = cv2.resize(roi, (max(1, (x2 - x1) // 12), max(1, (y2 - y1) // 12)), interpolation=cv2.INTER_AREA)
        pixel = cv2.resize(small, (x2 - x1, y2 - y1), interpolation=cv2.INTER_NEAREST)
        k = max(3, ((min(x2 - x1, y2 - y1) // 4) | 1))
        out[y1:y2, x1:x2] = cv2.GaussianBlur(pixel, (k, k), 0)
    return out


def redact(img: np.ndarray, *, use_scene: bool = True) -> tuple[np.ndarray, dict]:
    """``(redacted_bgr, report)``; report = {"faces", "people_heads", "plates", "methods"}."""
    faces = detect_faces(img)
    heads, plates = scene_regions(img) if use_scene else ([], [])
    methods = []
    if _detector["model"] is not None:
        methods.append("yunet-faces")
    if heads or plates:
        methods.append("yolo26-people-vehicles")
    boxes = faces + heads + plates
    report = {"faces": len(faces), "people_heads": len(heads), "plates": len(plates), "methods": methods}
    return (blur_regions(img, boxes) if boxes else img), report


def redact_upload(uploaded):
    """Redact a sanitised ``SimpleUploadedFile`` in place of a new one; returns ``(file, report)``.

    The re-encoded file keeps its format and name. When redaction is off or finds nothing the original is
    returned unchanged.
    """
    from django.core.files.uploadedfile import SimpleUploadedFile

    if not enabled():
        return uploaded, {"enabled": False}
    uploaded.seek(0)
    data = np.frombuffer(uploaded.read(), np.uint8)
    uploaded.seek(0)
    img = cv2.imdecode(data, cv2.IMREAD_COLOR)
    if img is None:
        return uploaded, {"enabled": True, "error": "decode failed"}
    redacted, report = redact(img)
    report["enabled"] = True
    if redacted is img:
        return uploaded, report
    name = getattr(uploaded, "name", "photo.jpg")
    ext = ".png" if name.lower().endswith(".png") else ".webp" if name.lower().endswith(".webp") else ".jpg"
    params = [cv2.IMWRITE_JPEG_QUALITY, 88] if ext == ".jpg" else []
    ok, buf = cv2.imencode(ext, redacted, params)
    if not ok:
        return uploaded, {**report, "error": "encode failed"}
    return SimpleUploadedFile(name, buf.tobytes(), content_type=getattr(uploaded, "content_type", "image/jpeg")), report
