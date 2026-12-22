"""Damage analysis (Vision V2, spec phase 6) - kept separate from object detection.

Damage findings are taxonomy entries of kind ``damage`` (a pothole, a leaning pole, an open manhole, standing
water). For every verified damage region this module adds:

* its pixel area (instance mask when the model segmented it, else the box) and share of the image;
* the object it belongs to (``damage_of`` in the taxonomy; the overlapping object of that kind with the largest
  overlap), so "leaning pole" is attached to the pole that leans;
* the union of all damage masks as one *damaged image area* (counted once where regions overlap);
* visible water coverage (share of the image covered by standing / flood water masks);
* safety notes that call for qualified inspection.

Unidentified regions never count as damage: the report does not claim a condition the evidence does not support.
"""
from __future__ import annotations

import cv2
import numpy as np

from . import taxonomy
from .verification import UNIDENTIFIED

RASTER_SIDE = 512   # union areas are measured on a raster of at most this many pixels per side


def _raster(objects, width, height, keys=None) -> float:
    """Share of the image covered by the union of the objects' masks (or boxes)."""
    scale = min(1.0, RASTER_SIDE / max(width, height))
    canvas = np.zeros((max(1, int(height * scale)), max(1, int(width * scale))), dtype=np.uint8)
    for obj in objects:
        if keys is not None and obj["key"] not in keys:
            continue
        if obj.get("polygon"):
            pts = (np.asarray(obj["polygon"], dtype=np.float32) * scale).astype(np.int32)
            cv2.fillPoly(canvas, [pts], 1)
        else:
            x1, y1, x2, y2 = (np.asarray(obj["box"], dtype=np.float32) * scale).astype(np.int32)
            canvas[max(0, y1):max(0, y2), max(0, x1):max(0, x2)] = 1
    return float(canvas.mean())


def _intersection(a, b) -> float:
    ix1, iy1, ix2, iy2 = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
    return max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)


def attach_parents(objects: list[dict]) -> None:
    """Set ``parent`` (object id) on damage findings whose ``damage_of`` object overlaps them."""
    for finding in objects:
        spec = taxonomy.OBJECTS[finding["key"]]
        if not spec.is_damage or not spec.damage_of or finding["status"] == UNIDENTIFIED:
            continue
        x1, y1, x2, y2 = finding["box"]
        own = max(1.0, (x2 - x1) * (y2 - y1))
        best, best_share = None, 0.0
        for other in objects:
            if other is finding or other["key"] not in spec.damage_of or other["status"] == UNIDENTIFIED:
                continue
            share = _intersection(finding["box"], other["box"]) / own
            if share > best_share:
                best, best_share = other, share
        if best is not None and best_share >= 0.3:
            finding["parent"] = best["id"]
            best.setdefault("damage", []).append(finding["id"])


def analyse(objects: list[dict], width: int, height: int) -> dict:
    damage = [o for o in objects if taxonomy.OBJECTS[o["key"]].is_damage and o["status"] != UNIDENTIFIED]
    by_type: dict[str, dict] = {}
    for finding in damage:
        entry = by_type.setdefault(finding["key"], {"key": finding["key"], "label": finding["label"], "count": 0,
                                                    "area_ratio": 0.0, "max_severity": 0.0, "ids": []})
        entry["count"] += 1
        entry["area_ratio"] = round(entry["area_ratio"] + finding["area_ratio"], 4)
        entry["max_severity"] = max(entry["max_severity"], taxonomy.OBJECTS[finding["key"]].severity)
        entry["ids"].append(finding["id"])
    water_keys = {"flooding.flood_water", "drainage.sewage_overflow"}
    # A safety note from a confirmed (high-confidence) finding is a recommendation; from a finding that still
    # needs review it is only conditional, and it never triggers an urgent-inspection suggestion.
    confirmed_safety = {taxonomy.OBJECTS[o["key"]].safety for o in damage
                        if taxonomy.OBJECTS[o["key"]].safety and o["status"] == "high_confidence"}
    safety = sorted({taxonomy.OBJECTS[o["key"]].safety for o in damage if taxonomy.OBJECTS[o["key"]].safety})
    return {
        "regions": [{"id": o["id"], "key": o["key"], "label": o["label"], "status": o["status"],
                     "parent": o.get("parent"), "area_px": o["area_px"], "area_ratio": o["area_ratio"],
                     "severity_prior": taxonomy.OBJECTS[o["key"]].severity,
                     "safety": taxonomy.OBJECTS[o["key"]].safety} for o in damage],
        "types": sorted(by_type.values(), key=lambda e: -e["max_severity"]),
        "count": len(damage),
        "confirmed_count": sum(1 for o in damage if o["status"] == "high_confidence"),
        "damaged_area_ratio": round(_raster(damage, width, height), 4),
        "water_coverage_ratio": round(_raster(damage, width, height, keys=water_keys), 4),
        "safety": [{"key": key, "confirmed": key in confirmed_safety,
                    "note": taxonomy.SAFETY_NOTES[key] if key in confirmed_safety
                    else "If a person confirms the finding: " + taxonomy.SAFETY_NOTES[key][0].lower()
                    + taxonomy.SAFETY_NOTES[key][1:],
                    "urgent_inspection": key in taxonomy.URGENT_SAFETY and key in confirmed_safety}
                   for key in safety],
    }
