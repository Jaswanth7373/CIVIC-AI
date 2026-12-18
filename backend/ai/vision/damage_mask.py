"""Damaged-pixel estimate inside the detected defect boxes (OpenCV, both modes).

The vision models return *boxes*, not segmentation masks. This module approximates which pixels inside each box
belong to the defect, so the severity model can use a "damaged area" feature that is tighter than box area:

* **ring contrast** - a pixel is damaged when it differs from the surrounding road / pavement (the median of a
  ring around the box) by more than ``max(MIN_DELTA, K_STD x ring std)`` grey levels: dark potholes, water,
  open manholes, garbage piles;
* **black-hat** - a morphological black-hat (closing minus image, ``BLACKHAT_KERNEL`` px) thresholded with Otsu
  catches thin dark structures such as cracks that are too narrow to move the ring statistics;
* the union is cleaned with a 3x3 opening, connected regions smaller than ``MIN_COMPONENT_SHARE`` of the box
  (texture speckle of asphalt grain or gravel) are dropped, and overlapping boxes are counted once.

Output ``{"method", "damaged_pixel_ratio", "box_fill_ratio", "boxes", "note"}``:
``damaged_pixel_ratio`` is the share of *image pixels* flagged as damage and ``box_fill_ratio`` the share of the
union of the boxes. **Both are image-relative**: the same pothole fills more of the frame when photographed from
closer, so neither value is (or is converted into) a physical area in square metres.
"""
import cv2
import numpy as np

METHOD = "opencv-ring-contrast+blackhat-1.0"
MIN_DELTA = 18.0
K_STD = 1.5
BLACKHAT_KERNEL = 15
MIN_COMPONENT_PX = 30
MIN_COMPONENT_SHARE = 0.004
NOTE = "Share of image pixels; depends on camera distance and angle - not a physical damage area."


def _gray(img):
    if img is None:
        return None
    if img.ndim == 3:
        return cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    return img


def _pixel_box(box, w, h):
    x1, y1, x2, y2 = (float(v) for v in box[:4])
    if max(x1, y1, x2, y2) <= 1.0:   # normalised box
        x1, x2, y1, y2 = x1 * w, x2 * w, y1 * h, y2 * h
    x1, x2 = sorted((int(round(max(0, min(w, x1)))), int(round(max(0, min(w, x2))))))
    y1, y2 = sorted((int(round(max(0, min(h, y1)))), int(round(max(0, min(h, y2))))))
    return (x1, y1, x2, y2) if x2 - x1 >= 2 and y2 - y1 >= 2 else None


def _box_mask(gray, box):
    """Boolean damage mask of one box region (same shape as the crop)."""
    h, w = gray.shape
    x1, y1, x2, y2 = box
    pad_x, pad_y = max(3, (x2 - x1) // 4), max(3, (y2 - y1) // 4)
    ox1, oy1, ox2, oy2 = max(0, x1 - pad_x), max(0, y1 - pad_y), min(w, x2 + pad_x), min(h, y2 + pad_y)
    outer = gray[oy1:oy2, ox1:ox2].astype(np.float32)
    ring = np.ones(outer.shape, bool)
    ring[y1 - oy1:y2 - oy1, x1 - ox1:x2 - ox1] = False
    inner = gray[y1:y2, x1:x2]
    if ring.sum() < 10:   # box covers the whole frame: compare with the frame's own statistics
        reference, spread = float(np.median(inner)), float(inner.std())
    else:
        reference, spread = float(np.median(outer[ring])), float(outer[ring].std())
    contrast = np.abs(inner.astype(np.float32) - reference) > max(MIN_DELTA, K_STD * spread)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (BLACKHAT_KERNEL, BLACKHAT_KERNEL))
    blackhat = cv2.morphologyEx(inner, cv2.MORPH_BLACKHAT, kernel)
    if int(blackhat.max()) > 0:
        _, thin = cv2.threshold(blackhat, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        thin = (thin > 0) & (blackhat >= MIN_DELTA)
    else:
        thin = np.zeros(inner.shape, bool)
    mask = cv2.morphologyEx((contrast | thin).astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    # Texture speckle (asphalt grain, gravel) passes the pixel tests; real damage forms larger connected regions.
    count, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    min_area = max(MIN_COMPONENT_PX, MIN_COMPONENT_SHARE * mask.size)
    keep = np.zeros(count, bool)
    keep[1:] = stats[1:, cv2.CC_STAT_AREA] >= min_area
    return keep[labels]


def damage_mask_array(img, boxes):
    """``(mask, covered)`` boolean arrays (image size) of damaged pixels and of the union of ``boxes``
    (normalised or pixel ``[x1, y1, x2, y2]``); ``(None, None)`` when the image is unusable."""
    gray = _gray(img)
    if gray is None or gray.size == 0:
        return None, None
    h, w = gray.shape
    damage = np.zeros((h, w), bool)
    covered = np.zeros((h, w), bool)
    for raw in boxes or []:
        box = _pixel_box(raw, w, h) if raw is not None and len(raw) >= 4 else None
        if box is None:
            continue
        x1, y1, x2, y2 = box
        damage[y1:y2, x1:x2] |= _box_mask(gray, box)
        covered[y1:y2, x1:x2] = True
    return damage, covered


def estimate_damage_mask(img, objects):
    """Damaged-pixel estimate for the defect boxes of ``objects`` (dicts with a ``box``) in ``img`` (BGR / gray)."""
    gray = _gray(img)
    empty = {"method": METHOD, "damaged_pixel_ratio": 0.0, "box_fill_ratio": 0.0, "boxes": 0, "note": NOTE}
    if gray is None or gray.size == 0 or not objects:
        return empty
    h, w = gray.shape
    damage = np.zeros((h, w), bool)
    covered = np.zeros((h, w), bool)
    boxes = 0
    for obj in objects:
        box = _pixel_box(obj.get("box") or (), w, h) if isinstance(obj, dict) else None
        if box is None:
            continue
        x1, y1, x2, y2 = box
        damage[y1:y2, x1:x2] |= _box_mask(gray, box)
        covered[y1:y2, x1:x2] = True
        boxes += 1
    if not boxes:
        return empty
    damaged = int(damage.sum())
    return {"method": METHOD, "damaged_pixel_ratio": round(damaged / float(h * w), 4),
            "box_fill_ratio": round(damaged / float(max(1, covered.sum())), 4), "boxes": boxes, "note": NOTE}
