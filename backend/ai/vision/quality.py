"""Image quality gate: decide *before* trusting an analysis whether the photo can show a civic issue at all,
and tell the citizen exactly how to retake it.

Every check returns an issue ``{"code", "level", "message"}``:

* ``level="retake"``: the photo cannot be analysed reliably; the UI asks for a new photo (the citizen may still
  submit, and the complaint then goes to human review instead of being auto-routed).
* ``level="warning"``: analysed, but the result is less reliable (shown, and taken into account by the review
  gate).

Checks (thresholds measured on the sample photos; all pixel measurements at most 640 px on the longest side):

=================  ==========================================================================================
low_resolution     shortest side < 240 px (retake) / < 480 px (warning)
blurry             variance-of-Laplacian focus score < 8 (retake) / < ``BLUR_THRESHOLD`` 20 (warning)
too_dark           mean luminance < 0.10 (retake) / < 0.25 (warning; analysed after CLAHE enhancement)
overexposed        > 45% of pixels clipped white, or mean luminance > 0.88 (retake) / > 25% clipped (warning)
screenshot         flat UI bands (>= 12% perfectly uniform rows touching the top / bottom edge) or very few
                   distinct colours: a screenshot or digital graphic, not a camera photo (warning)
=================  ==========================================================================================

"Nothing relevant in frame" is decided after the analysis (no region looked like a defect); see
:func:`no_issue_visible`.

:func:`enhance_low_light` applies CLAHE (contrast-limited adaptive histogram equalisation) to the L channel of a
dark photo before analysis, so night photos and deep shadows keep their texture without blowing out lamps.
"""
from __future__ import annotations

import cv2
import numpy as np

from . import config as vcfg
from .preprocessing import resize_for_model, to_gray

MIN_SIDE_RETAKE = 240
MIN_SIDE_WARN = 480
BLUR_RETAKE = 8.0
DARK_RETAKE = 0.10
BRIGHT_RETAKE = 0.88
CLIPPED_RETAKE = 0.45
CLIPPED_WARN = 0.25
FLAT_ROW_FRACTION = 0.12
FEW_COLOURS = 64

MESSAGES = {
    "low_resolution": "The photo is very small. Take the photo with your phone camera at normal resolution, "
                      "not a thumbnail or a cropped screenshot.",
    "low_resolution_warn": "The photo has a low resolution, so small defects may be missed.",
    "blurry": "The photo is blurred. Hold the phone steady, tap the problem on the screen to focus and retake it.",
    "blurry_warn": "The photo is slightly blurred; the result may be less reliable.",
    "too_dark": "The photo is too dark to see the problem. Turn on the flash or take it in better light.",
    "too_dark_warn": "The photo is dark; it was brightened before analysis, but a daylight photo works better.",
    "overexposed": "The photo is washed out by glare or direct sun. Change your angle so the sun is behind you.",
    "overexposed_warn": "Part of the photo is washed out by glare.",
    "screenshot": "This looks like a screenshot or a digital image, not a camera photo. Please take a photo of "
                  "the problem at the location.",
    "no_issue": "No civic problem is clearly visible. If there is one, move closer so that it fills most of the frame.",
}


def _issue(code: str, level: str, key: str | None = None) -> dict:
    return {"code": code, "level": level, "message": MESSAGES[key or code]}


def clipped_fraction(gray: np.ndarray) -> float:
    return float((gray >= 250).mean())


def flat_band_fraction(img: np.ndarray) -> float:
    """Fraction of rows that are one flat colour AND belong to a band touching the top or bottom edge
    (status / navigation bars of a phone screenshot). Real photos have sensor noise in every row."""
    small = resize_for_model(img)
    std = small.reshape(small.shape[0], -1).std(axis=1)
    flat = std < 1.0
    n = len(flat)
    top = int(np.argmin(flat)) if not flat.all() else n
    bottom = int(np.argmin(flat[::-1])) if not flat.all() else n
    return float((top + bottom) / max(n, 1))


def distinct_colours(img: np.ndarray) -> int:
    small = cv2.resize(img, (128, 128), interpolation=cv2.INTER_NEAREST)
    quantised = (small // 8).reshape(-1, 3)
    return int(len(np.unique(quantised, axis=0)))


def assess_quality(img: np.ndarray, quality: dict) -> dict:
    """``{"ok", "retake", "issues", "metrics"}`` for a BGR photo; ``quality`` is ``image_quality(img)``."""
    issues = []
    h, w = img.shape[:2]
    short = min(h, w)
    if short < MIN_SIDE_RETAKE:
        issues.append(_issue("low_resolution", "retake"))
    elif short < MIN_SIDE_WARN:
        issues.append(_issue("low_resolution", "warning", "low_resolution_warn"))

    sharpness = float(quality.get("blur_score", 100.0))
    if sharpness < BLUR_RETAKE:
        issues.append(_issue("blurry", "retake"))
    elif quality.get("is_blurry"):
        issues.append(_issue("blurry", "warning", "blurry_warn"))

    light = float(quality.get("brightness", 0.5))
    gray = to_gray(resize_for_model(img))
    clipped = clipped_fraction(gray)
    if light < DARK_RETAKE:
        issues.append(_issue("too_dark", "retake"))
    elif quality.get("is_dark"):
        issues.append(_issue("too_dark", "warning", "too_dark_warn"))
    if clipped > CLIPPED_RETAKE or light > BRIGHT_RETAKE:
        issues.append(_issue("overexposed", "retake"))
    elif clipped > CLIPPED_WARN:
        issues.append(_issue("overexposed", "warning", "overexposed_warn"))

    bands = flat_band_fraction(img)
    colours = distinct_colours(img)
    if bands >= FLAT_ROW_FRACTION or colours < FEW_COLOURS:
        issues.append(_issue("screenshot", "warning"))

    retake = any(i["level"] == "retake" for i in issues)
    return {"ok": not issues, "retake": retake, "issues": issues,
            "metrics": {"short_side": int(short), "blur_score": round(sharpness, 1), "brightness": round(light, 3),
                        "clipped_fraction": round(clipped, 3), "flat_band_fraction": round(bands, 3),
                        "distinct_colours": colours}}


def needs_enhancement(quality: dict) -> bool:
    return float(quality.get("brightness", 1.0)) < vcfg.DARK_THRESHOLD


def enhance_low_light(img: np.ndarray, clip_limit: float = 2.5, grid: int = 8) -> np.ndarray:
    """CLAHE on the L channel (Lab colour space) plus a mild gamma lift; returns a new BGR image."""
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)
    l_channel, a, b = cv2.split(lab)
    l_channel = cv2.createCLAHE(clipLimit=clip_limit, tileGridSize=(grid, grid)).apply(l_channel)
    out = cv2.cvtColor(cv2.merge((l_channel, a, b)), cv2.COLOR_LAB2BGR)
    table = (np.linspace(0, 1, 256) ** 0.8 * 255).astype(np.uint8)
    return cv2.LUT(out, table)


def no_issue_visible() -> dict:
    return _issue("no_issue", "warning")
