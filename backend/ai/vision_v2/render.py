"""Annotated panels (Vision V2, spec phase 8). Every panel has the same size and scale as the analysed photo, so
coordinates match across panels and the report.

* ``original``     - the photo as analysed;
* ``boxes``        - predicted boxes with object id, label and detector score, coloured by domain
                      (dashed grey for UNIDENTIFIED regions);
* ``segmentation`` - instance masks (filled, coloured by domain) with ids;
* ``damage``       - the photo dimmed, damage regions in a heat colour by severity prior, objects outlined;
* ``ground_truth`` - only when manually annotated ground truth is supplied; never invented.
"""
from __future__ import annotations

import cv2
import numpy as np

from . import config as cfg
from . import taxonomy
from .verification import UNIDENTIFIED

# One colour per domain (BGR), chosen to stay distinct from each other on photos.
DOMAIN_COLOURS = {
    "roads": (32, 112, 232), "electricity": (0, 200, 255), "streetlight": (90, 230, 250),
    "drainage": (168, 142, 11), "water_supply": (219, 91, 59), "waste": (48, 107, 156),
    "trees": (68, 158, 47), "public_infrastructure": (181, 54, 156), "flooding": (255, 191, 0),
    "traffic": (60, 60, 220), "construction": (128, 128, 128), "pollution": (90, 90, 90),
}
GREY = (170, 170, 170)


def _scale(bgr):
    h, w = bgr.shape[:2]
    scale = min(1.0, cfg.PANEL_MAX_SIDE / max(h, w))
    if scale < 1.0:
        bgr = cv2.resize(bgr, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
    return bgr, scale


def _colour(key):
    return DOMAIN_COLOURS.get(taxonomy.OBJECTS[key].domain, GREY) if key in taxonomy.OBJECTS else GREY


def _label(img, text, x, y, colour):
    font, size, thick = cv2.FONT_HERSHEY_SIMPLEX, max(0.4, img.shape[1] / 1600), 1
    (tw, th), base = cv2.getTextSize(text, font, size, thick)
    y = max(th + 4, y)
    cv2.rectangle(img, (x, y - th - 4), (x + tw + 6, y + base - 2), colour, -1)
    luminance = 0.114 * colour[0] + 0.587 * colour[1] + 0.299 * colour[2]
    cv2.putText(img, text, (x + 3, y - 3), font, size, (0, 0, 0) if luminance > 140 else (255, 255, 255), thick,
                cv2.LINE_AA)


def _dashed_rect(img, p1, p2, colour, thickness=2, dash=8):
    x1, y1 = p1
    x2, y2 = p2
    for x in range(x1, x2, dash * 2):
        cv2.line(img, (x, y1), (min(x + dash, x2), y1), colour, thickness)
        cv2.line(img, (x, y2), (min(x + dash, x2), y2), colour, thickness)
    for y in range(y1, y2, dash * 2):
        cv2.line(img, (x1, y), (x1, min(y + dash, y2)), colour, thickness)
        cv2.line(img, (x2, y), (x2, min(y + dash, y2)), colour, thickness)


def _pts(polygon, scale):
    return (np.asarray(polygon, dtype=np.float32) * scale).astype(np.int32)


def _box(obj, scale):
    return [int(v * scale) for v in obj["box"]]


def panel_boxes(base, objects, scale):
    img = base.copy()
    thick = max(2, img.shape[1] // 500)
    for obj in objects:
        x1, y1, x2, y2 = _box(obj, scale)
        if obj["status"] == UNIDENTIFIED:
            _dashed_rect(img, (x1, y1), (x2, y2), GREY, thick)
            _label(img, f"{obj['id']} ?", x1, y1, GREY)
            continue
        colour = _colour(obj["key"])
        cv2.rectangle(img, (x1, y1), (x2, y2), colour, thick)
        _label(img, f"{obj['id']} {obj['label']} {obj['confidence']:.2f}", x1, y1, colour)
    return img


def panel_segmentation(base, objects, scale):
    img = base.copy()
    overlay = base.copy()
    for obj in objects:
        if obj["status"] == UNIDENTIFIED or not obj.get("polygon"):
            continue
        cv2.fillPoly(overlay, [_pts(obj["polygon"], scale)], _colour(obj["key"]))
    img = cv2.addWeighted(overlay, 0.5, img, 0.5, 0)
    for obj in objects:
        if obj["status"] == UNIDENTIFIED:
            continue
        colour = _colour(obj["key"])
        if obj.get("polygon"):
            cv2.polylines(img, [_pts(obj["polygon"], scale)], True, colour, 2)
        x1, y1, _, _ = _box(obj, scale)
        _label(img, f"{obj['id']}{'' if obj.get('polygon') else ' (box only)'}", x1, y1, colour)
    return img


def panel_damage(base, objects, scale):
    img = (base * 0.45).astype(np.uint8)
    overlay = img.copy()
    for obj in objects:
        spec = taxonomy.OBJECTS[obj["key"]]
        if obj["status"] == UNIDENTIFIED:
            continue
        if not spec.is_damage:
            x1, y1, x2, y2 = _box(obj, scale)
            cv2.rectangle(img, (x1, y1), (x2, y2), (200, 200, 200), 1)
            continue
        # severity prior 0 -> yellow, 1 -> red (BGR)
        colour = (0, int(220 * (1 - spec.severity)), 255)
        if obj.get("polygon"):
            cv2.fillPoly(overlay, [_pts(obj["polygon"], scale)], colour)
        else:
            x1, y1, x2, y2 = _box(obj, scale)
            cv2.rectangle(overlay, (x1, y1), (x2, y2), colour, -1)
    img = cv2.addWeighted(overlay, 0.6, img, 0.4, 0)
    for obj in objects:
        spec = taxonomy.OBJECTS[obj["key"]]
        if spec.is_damage and obj["status"] != UNIDENTIFIED:
            x1, y1, _, _ = _box(obj, scale)
            _label(img, f"{obj['id']} {obj['label']}", x1, y1, (0, int(220 * (1 - spec.severity)), 255))
    return img


def panel_ground_truth(base, ground_truth, scale):
    img = base.copy()
    for index, item in enumerate(ground_truth, 1):
        colour = _colour(item.get("key"))
        if item.get("polygon"):
            cv2.polylines(img, [_pts(item["polygon"], scale)], True, colour, 2)
        x1, y1, x2, y2 = [int(v * scale) for v in item["box"]]
        cv2.rectangle(img, (x1, y1), (x2, y2), colour, 2)
        name = taxonomy.OBJECTS[item["key"]].label if item.get("key") in taxonomy.OBJECTS else item.get("label", "?")
        _label(img, f"GT{index} {name}", x1, y1, colour)
    return img


def render_panels(bgr, objects, ground_truth=None) -> dict[str, bytes]:
    """``{panel name: PNG bytes}`` (JPEG would blur thin boxes and labels)."""
    base, scale = _scale(bgr)
    panels = {
        "original": base,
        "boxes": panel_boxes(base, objects, scale),
        "segmentation": panel_segmentation(base, objects, scale),
        "damage": panel_damage(base, objects, scale),
    }
    if ground_truth:
        panels["ground_truth"] = panel_ground_truth(base, ground_truth, scale)
    out = {}
    for name, img in panels.items():
        ok, buf = cv2.imencode(".jpg" if name == "original" else ".png", img,
                               [cv2.IMWRITE_JPEG_QUALITY, 90] if name == "original" else [])
        if ok:
            out[name] = buf.tobytes()
    return out
