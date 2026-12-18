"""Visual evidence of a before / after verification (JPEG bytes, all in the before-photo's frame).

``render_images(...)`` returns:

``comparison``        one side-by-side panel: before (damage mask outlined red, region of interest dashed) |
                      aligned after (remaining damage outlined orange) | structural difference heat map
``aligned_after``     the after photo warped onto the before photo (what was actually compared)
``difference``        the aligned after photo with the change map blended in (blue = unchanged, red = changed)
``before_overlay``    the before photo with its damage mask and region of interest drawn on it
``after_overlay``     the aligned after photo with its damage mask and region of interest drawn on it

Pixels outside the area both photos cover are greyed out, so nobody reads meaning into the warped border.
"""
from __future__ import annotations

import cv2
import numpy as np

RED = (40, 40, 220)
ORANGE = (0, 150, 255)
CYAN = (230, 200, 0)
JPEG_QUALITY = 85


def _jpeg(img):
    ok, data = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, JPEG_QUALITY])
    return data.tobytes() if ok else None


def _grey_outside(img, valid):
    out = img.copy()
    if valid is not None and not valid.all():
        grey = cv2.cvtColor(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), cv2.COLOR_GRAY2BGR)
        out[~valid] = (0.35 * grey[~valid] + 0.65 * 128).astype(np.uint8)
    return out


def _outline(img, mask, colour, roi=None):
    out = img.copy()
    if mask is not None and mask.any():
        tint = out.copy()
        tint[mask] = colour
        out = cv2.addWeighted(tint, 0.25, out, 0.75, 0)
        contours, _ = cv2.findContours(mask.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        cv2.drawContours(out, contours, -1, colour, 2)
    if roi is not None and roi.any() and not roi.all():
        contours, _ = cv2.findContours(roi.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for contour in contours:
            x, y, w, h = cv2.boundingRect(contour)
            for i in range(x, x + w, 12):   # dashed rectangle
                cv2.line(out, (i, y), (min(i + 6, x + w), y), CYAN, 2)
                cv2.line(out, (i, y + h - 1), (min(i + 6, x + w), y + h - 1), CYAN, 2)
            for j in range(y, y + h, 12):
                cv2.line(out, (x, j), (x, min(j + 6, y + h)), CYAN, 2)
                cv2.line(out, (x + w - 1, j), (x + w - 1, min(j + 6, y + h)), CYAN, 2)
    return out


def _heat(after, change, valid):
    heat = cv2.applyColorMap(np.clip(change * 255, 0, 255).astype(np.uint8), cv2.COLORMAP_JET)
    blended = cv2.addWeighted(after, 0.45, heat, 0.55, 0)
    return _grey_outside(blended, valid)


def _label(img, text):
    out = img.copy()
    cv2.rectangle(out, (0, 0), (out.shape[1], 26), (25, 25, 25), -1)
    cv2.putText(out, text, (8, 18), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (255, 255, 255), 1, cv2.LINE_AA)
    return out


def render_images(before, after_aligned, change, valid, before_mask=None, after_mask=None, roi=None):
    """JPEG bytes of the comparison panel and the individual overlays (see module docstring)."""
    after_view = _grey_outside(after_aligned, valid)
    before_overlay = _outline(before, before_mask, RED, roi)
    after_overlay = _outline(after_view, after_mask, ORANGE, roi)
    difference = _heat(after_aligned, change, valid)
    panel = np.hstack([_label(before_overlay, "Before - damage region"),
                       _label(after_overlay, "After (aligned) - remaining damage"),
                       _label(difference, "Structural difference")])
    return {"comparison": _jpeg(panel), "aligned_after": _jpeg(after_view), "difference": _jpeg(difference),
            "before_overlay": _jpeg(before_overlay), "after_overlay": _jpeg(after_overlay)}
