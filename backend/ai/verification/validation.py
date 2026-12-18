"""Image validation for before / after verification photos.

``validate_image(source, image)`` checks one photo and returns ``{"ok", "checks": {...}, "problems": [...]}``:

format      the encoded format (from the raw bytes / file when available) must be JPEG, PNG or WebP
dimensions  the shorter side must be at least ``MIN_SIDE`` px and the longer at most ``MAX_SIDE`` px; extreme
            aspect ratios (> ``MAX_ASPECT``) are rejected (panoramas / screenshots of a strip)
blur        variance of the Laplacian on a 512-px grey copy (``ai.vision.preprocessing.image_quality``); below
            ``MIN_SHARPNESS`` the photo is too blurry to compare structure
lighting    mean brightness in [``MIN_BRIGHTNESS``, ``MAX_BRIGHTNESS``], at most ``MAX_CLIPPED`` of the pixels
            crushed to black or blown out to white, and enough contrast (grey standard deviation >= ``MIN_CONTRAST``)

A failed check makes the verifier return ``unable_to_verify``: a comparison of an unusable photo proves nothing.
"""
from __future__ import annotations

import io
from pathlib import Path

import cv2
import numpy as np

from ai.vision import config as vcfg
from ai.vision.preprocessing import image_quality

ALLOWED_FORMATS = ("JPEG", "PNG", "WEBP")
MIN_SIDE = 240
MAX_SIDE = 8000
MAX_ASPECT = 4.0
MIN_SHARPNESS = vcfg.BLUR_THRESHOLD / 2.0
MIN_BRIGHTNESS = 0.08
MAX_BRIGHTNESS = 0.92
MAX_CLIPPED = 0.35
MIN_CONTRAST = 0.04


def detect_format(source):
    """Encoded format of a path / bytes / file-like input ("JPEG", "PNG", ...), or None when not knowable
    (numpy arrays and PIL images in memory have no encoded format)."""
    try:
        from PIL import Image
    except ImportError:  # pragma: no cover
        return None
    try:
        if isinstance(source, (bytes, bytearray)):
            handle = io.BytesIO(source)
        elif isinstance(source, (str, Path)):
            handle = open(source, "rb")
        elif hasattr(source, "read"):
            position = source.tell() if hasattr(source, "tell") else None
            data = source.read()
            if position is not None and hasattr(source, "seek"):
                source.seek(position)
            handle = io.BytesIO(data)
        elif hasattr(source, "format") and hasattr(source, "size"):   # PIL image
            return source.format
        else:
            return None
        with handle:
            with Image.open(handle) as img:
                return img.format
    except Exception:
        return "UNKNOWN"


def validate_image(source, image, name="photo"):
    """Validate one photo (``source`` = original input for the format check, ``image`` = decoded BGR array)."""
    problems = []
    checks = {}
    fmt = detect_format(source)
    checks["format"] = {"value": fmt, "ok": fmt is None or fmt in ALLOWED_FORMATS}
    if not checks["format"]["ok"]:
        problems.append(f"the {name} is not a JPEG, PNG or WebP image ({fmt})")
    h, w = image.shape[:2]
    aspect = max(w, h) / max(1, min(w, h))
    dims_ok = min(w, h) >= MIN_SIDE and max(w, h) <= MAX_SIDE and aspect <= MAX_ASPECT
    checks["dimensions"] = {"width": int(w), "height": int(h), "aspect_ratio": round(float(aspect), 3), "ok": dims_ok}
    if not dims_ok:
        problems.append(f"the {name} is {w}x{h} px (needs at least {MIN_SIDE} px on the short side, at most "
                        f"{MAX_SIDE} px, aspect ratio up to {MAX_ASPECT:g})")
    quality = image_quality(image)
    blur_ok = quality["blur_score"] >= MIN_SHARPNESS
    checks["blur"] = {"laplacian_variance": quality["blur_score"], "minimum": MIN_SHARPNESS, "ok": blur_ok}
    if not blur_ok:
        problems.append(f"the {name} is too blurry")
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) if image.ndim == 3 else image
    small = cv2.resize(gray, (min(512, w), min(512, h)), interpolation=cv2.INTER_AREA)
    clipped = float(np.mean((small <= 5) | (small >= 250)))
    contrast = float(small.std() / 255.0)
    brightness = float(quality["brightness"])
    light_ok = MIN_BRIGHTNESS <= brightness <= MAX_BRIGHTNESS and clipped <= MAX_CLIPPED and contrast >= MIN_CONTRAST
    checks["lighting"] = {"brightness": round(brightness, 3), "clipped_share": round(clipped, 3),
                          "contrast": round(contrast, 3), "ok": light_ok}
    if not light_ok:
        if brightness < MIN_BRIGHTNESS:
            problems.append(f"the {name} is too dark")
        elif brightness > MAX_BRIGHTNESS:
            problems.append(f"the {name} is over-exposed")
        elif clipped > MAX_CLIPPED:
            problems.append(f"too much of the {name} is pure black or white")
        else:
            problems.append(f"the {name} has too little contrast")
    return {"ok": not problems, "checks": checks, "problems": problems, "quality": quality}
