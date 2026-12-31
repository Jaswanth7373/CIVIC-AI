"""Measure Grounding DINO on labelled photos (docs/VISION_GROUNDING.md). CPU: about 6 s per photo.

    venv/Scripts/python.exe scripts/evaluate_grounding.py boxes      # located damage against the hand-marked area
    venv/Scripts/python.exe scripts/evaluate_grounding.py things     # poles, wires, trees ... found or not

* ``boxes``: every photo with a hand-marked area (16 civic photos of ``sample_data/real_images`` and, when downloaded,
  the pothole and crack sets of ``scripts/vision_v2/eval_data.py``). The first box of Grounding DINO and of the CLIP
  regions, both told the category, are compared with the marked area.
* ``things``: the odd-numbered photos of ``sample_data/grounding_labels.json``. The even-numbered ones chose the
  threshold.

Results are written to ``sample_data/grounding_eval.json``.
"""
import argparse
import json
import random
import os
import sys
import time
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))
os.environ.setdefault("VISION_MODE", "production")

import numpy as np  # noqa: E402

from ai.vision import grounding  # noqa: E402
from ai.vision.preprocessing import load_image, resize_for_model  # noqa: E402

REAL = BACKEND / "sample_data" / "real_images"
SETS = BACKEND / "ml_models" / "datasets" / "vision_v2"
OUT = BACKEND / "sample_data" / "grounding_eval.json"
LABELS = BACKEND / "sample_data" / "grounding_labels.json"
CATEGORIES = list(grounding.CATEGORY_PHRASES)


def iou(a, b):
    w = max(0.0, min(a[2], b[2]) - max(a[0], b[0]))
    h = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - w * h
    return w * h / union if union > 0 else 0.0


def real_photos():
    images = json.loads((REAL / "manifest.json").read_text(encoding="utf-8"))["images"]
    return [{"n": n, "path": REAL / i["file"], "label": i["label"], "box": i.get("box")} for n, i in enumerate(images)]


def marked_photos():
    rows = [("civic photos", p["path"], p["label"], [p["box"]]) for p in real_photos()
            if p["box"] and p["label"] in CATEGORIES]
    for name, category in (("pothole", "pothole"), ("crack", "road_crack")):
        file = SETS / name / "annotations.json"
        if file.exists():
            for i in json.loads(file.read_text(encoding="utf-8"))["images"]:
                boxes = [[o["box"][0] / i["width"], o["box"][1] / i["height"], o["box"][2] / i["width"],
                          o["box"][3] / i["height"]] for o in i["objects"]]
                if boxes:
                    rows.append((f"{name} set", SETS / name / i["file"], category, boxes))
    return rows


def summary(values):
    return {"photos": len(values), "mean_iou": round(float(np.mean(values)), 3),
            "iou_50": round(float(np.mean([v >= 0.5 for v in values])), 3)}


def evaluate_boxes():
    from ai.vision.model import load_clip_model

    rows, clip = marked_photos(), load_clip_model()
    # one model at a time in memory: first the CLIP regions, then Grounding DINO
    found = []
    for _, path, category, _ in rows:
        img = resize_for_model(load_image(path))
        h, w = img.shape[:2]
        regions = [r for r in clip.predict(img)["detections"] if r["label"] == category]
        best = max(regions, key=lambda r: r["confidence"], default=None)
        found.append([v / s for v, s in zip(best["box"], (w, h, w, h))] if best else None)
    del clip
    located, times = [], []
    for _, path, category, _ in rows:
        result = grounding.ground(load_image(path), category=category)
        boxes = [o["box"] for o in result["objects"] if o["source"] == "category"]
        located.append(boxes[0] if boxes else None)
        times.append(result["processing_time_ms"])
    report = {"seconds_per_photo": round(float(np.median(times)) / 1000, 1)}
    for name in ["all", *dict.fromkeys(r[0] for r in rows)]:
        pick = [k for k, r in enumerate(rows) if name in ("all", r[0])]
        report[name] = {label: {**summary([max(iou(boxes[k], g) for g in rows[k][3]) if boxes[k] else 0.0 for k in pick]),
                                "no_box": sum(boxes[k] is None for k in pick)}
                        for label, boxes in (("clip_regions", found), ("grounding_dino", located))}
    return report


def evaluate_things():
    """The five labelled things in the photos that did not choose the threshold, two or three per question."""
    labels = json.loads(LABELS.read_text(encoding="utf-8"))
    names = {"electric pole": "pole", "wire": "wire", "tree": "tree", "garbage bin": "dustbin", "manhole": "manhole"}
    hits = {phrase: {"visible": [], "absent": []} for phrase in names}
    for number, file in labels["photos"].items():
        if int(number) % 2 == 0:
            continue
        wanted = [(p, state) for p in names for state in ("visible", "absent") if int(number) in labels["phrases"][p][state]]
        random.Random(int(number)).shuffle(wanted)
        for k in range(0, len(wanted), 3):
            part = wanted[k:k + 3]
            result = grounding.ground(load_image(REAL / file), text=", ".join(names[p] for p, _ in part))
            found = {m["phrase"]: m["found"] for m in result["mentioned"]}
            for phrase, state in part:
                hits[phrase][state].append(found[phrase])
    report = {"threshold": grounding.CONFIRMED_SCORE}
    for phrase in ["all", *names]:
        rows = {state: sum((hits[p][state] for p in names if phrase in ("all", p)), []) for state in ("visible", "absent")}
        report[phrase] = {"visible": len(rows["visible"]), "found": sum(rows["visible"]),
                          "absent": len(rows["absent"]), "wrongly_found": sum(rows["absent"])}
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("part", choices=("boxes", "things"))
    part = parser.parse_args().part
    blocked = grounding.unavailable_reason()
    if blocked:
        print(f"Grounding DINO is not available: {blocked[1]}")
        return 1
    started = time.time()
    report = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {"model": grounding.MODEL_ID}
    report[part] = evaluate_boxes() if part == "boxes" else evaluate_things()
    OUT.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report[part], indent=1), f"{time.time() - started:.0f} s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
