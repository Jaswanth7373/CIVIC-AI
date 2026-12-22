"""Measure the Vision V2 engine against manually annotated ground truth (docs/VISION_V2.md, "Evaluation").

Usage (from ``backend/``)::

    venv/Scripts/python.exe scripts/vision_v2/evaluate.py                     # every set + domain routing
    venv/Scripts/python.exe scripts/vision_v2/evaluate.py --sets pothole crack
    venv/Scripts/python.exe scripts/vision_v2/evaluate.py --fit-thresholds    # fit on odd images, report even ones

Object-level sets (``scripts/vision_v2/eval_data.py``) give, per set and per class group:

* precision / recall / F1 of the *identified* findings (status high confidence or needs review) and of the
  high-confidence ones alone, at IoU >= 0.5;
* AP50 and AP50-95 (COCO-style, 101-point interpolation, ranked by the detector's score), and mask AP50 /
  AP50-95 where both the annotation and the prediction have a mask;
* per-class recall, mean absolute counting error per image, latency (mean, p95) and throughput.

Domain routing is measured on the 134 real photos in ``sample_data/real_images`` (their complaint category
gives the expected domain): top-1 accuracy of the primary domain, and recall of the expected domain among the
primary and secondary domains.

Reports: ``sample_data/vision_v2_eval/<set>.json``, ``routing.json`` and ``summary.json`` (read by the dashboard).
With ``--fit-thresholds`` the high-confidence score threshold per kind is chosen on the odd-numbered images
(the lowest threshold whose high-confidence precision is at least ``--target-precision``), written to
``ml_models/vision_v2/calibration.json``, and only the even-numbered images are scored.
"""
from __future__ import annotations

import argparse
import json
import os
import statistics
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

import cv2
import numpy as np

BACKEND = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(BACKEND))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

DATA = BACKEND / "ml_models" / "datasets" / "vision_v2"
OUT = BACKEND / "sample_data" / "vision_v2_eval"
REAL = BACKEND / "sample_data" / "real_images"
IOU_STEPS = [0.5 + 0.05 * i for i in range(10)]

# complaint category of the real photos -> domains that count as correct for them
EXPECTED_DOMAINS = {
    "pothole": {"roads"}, "road_crack": {"roads", "construction"}, "garbage": {"waste"},
    "drainage": {"drainage", "flooding"}, "streetlight": {"streetlight", "electricity"},
    "water_leak": {"water_supply"}, "open_manhole": {"drainage"}, "fallen_tree": {"trees"},
}
ALL_DOMAINS = ["roads", "electricity", "streetlight", "drainage", "water_supply", "waste", "trees",
               "public_infrastructure", "flooding", "traffic", "construction", "pollution"]


# ------------------------------------------------------------------------------------------------ geometry
def box_iou(a, b):
    ix1, iy1, ix2, iy2 = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
    inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / union if union > 0 else 0.0


def _mask(polygon, w, h, scale):
    canvas = np.zeros((max(1, int(h * scale)), max(1, int(w * scale))), dtype=np.uint8)
    cv2.fillPoly(canvas, [(np.asarray(polygon, dtype=np.float32) * scale).astype(np.int32)], 1)
    return canvas


def mask_iou(p, q, w, h):
    scale = min(1.0, 512 / max(w, h))
    a, b = _mask(p, w, h, scale), _mask(q, w, h, scale)
    inter = np.logical_and(a, b).sum()
    union = np.logical_or(a, b).sum()
    return float(inter / union) if union else 0.0


# ------------------------------------------------------------------------------------------------ metrics
def average_precision(scored, n_gt):
    """COCO-style AP: ``scored`` = [(score, is_tp)], 101-point interpolated precision envelope."""
    if n_gt == 0:
        return None
    if not scored:
        return 0.0
    scored = sorted(scored, key=lambda s: -s[0])
    tp = np.cumsum([1 if t else 0 for _, t in scored])
    fp = np.cumsum([0 if t else 1 for _, t in scored])
    recall = tp / n_gt
    precision = tp / np.maximum(tp + fp, 1)
    for i in range(len(precision) - 2, -1, -1):
        precision[i] = max(precision[i], precision[i + 1])
    points = []
    for r in np.linspace(0, 1, 101):
        idx = np.searchsorted(recall, r, side="left")
        points.append(precision[idx] if idx < len(precision) else 0.0)
    return float(np.mean(points))


def match(preds, gts, threshold, iou_fn):
    """Greedy matching by descending score; returns (list of (score, is_tp), matched gt indices)."""
    used, scored = set(), []
    for pred in sorted(preds, key=lambda p: -p["confidence"]):
        best, best_iou = None, threshold
        for index, gt in enumerate(gts):
            if index in used:
                continue
            value = iou_fn(pred, gt)
            if value >= best_iou:
                best, best_iou = index, value
        if best is not None:
            used.add(best)
        scored.append((pred["confidence"], best is not None))
    return scored, used


def prf(tp, fp, fn):
    p = tp / (tp + fp) if tp + fp else None
    r = tp / (tp + fn) if tp + fn else None
    f = 2 * p * r / (p + r) if p and r else (0.0 if p is not None and r is not None else None)
    return {"tp": tp, "fp": fp, "fn": fn, "precision": _r(p), "recall": _r(r), "f1": _r(f)}


def _r(value):
    return None if value is None else round(float(value), 4)


# ------------------------------------------------------------------------------------------------ object sets
def run_set(name, analyze, split, fit_collector):
    spec = json.loads((DATA / name / "annotations.json").read_text(encoding="utf-8"))
    groups = spec["groups"]
    key_to_groups = defaultdict(set)
    for group, keys in groups.items():
        for key in keys:
            key_to_groups[key].add(group)
    per_image, latencies = [], []
    for index, image in enumerate(spec["images"]):
        if split == "test" and index % 2 == 1 or split == "calib" and index % 2 == 0:
            continue
        start = time.perf_counter()
        report = analyze(str(DATA / name / image["file"]), render=False)["report"]
        latencies.append((time.perf_counter() - start) * 1000)
        sx = report["image"]["width"] / report["image"]["analysed_width"]
        preds = []
        for obj in report["objects"]:
            if obj["key"] not in key_to_groups:
                continue
            preds.append({"key": obj["key"], "confidence": obj["confidence"], "status": obj["status"],
                          "box": [v * sx for v in obj["box"]],
                          "polygon": [[x * sx, y * sx] for x, y in obj["polygon"]] if obj.get("polygon") else None,
                          "kind": obj["kind"], "clip": (obj.get("cross_check") or {}).get("probability")})
        per_image.append({"file": image["file"], "w": image["width"], "h": image["height"],
                          "gts": image["objects"], "preds": preds})
        if fit_collector is not None:
            fit_collector.append((groups, per_image[-1]))

    result = {"set": name, "domain": spec["domain"], "source": spec["source"], "licence": spec["licence"],
              "note": spec["note"], "split": split, "images": len(per_image),
              "annotated_objects": sum(len(i["gts"]) for i in per_image), "classes": {}}
    box_fn = lambda p, g: box_iou(p["box"], g["box"])  # noqa: E731
    ap50s, ap5095s, mask50s, mask5095s = [], [], [], []
    totals = {"identified": Counter(), "high": Counter()}
    for group, keys in groups.items():
        n_gt = sum(1 for i in per_image for g in i["gts"] if g["group"] == group)
        if n_gt == 0:
            continue
        aps, mask_aps = [], []
        for t in IOU_STEPS:
            scored_all, scored_mask = [], []
            for img in per_image:
                gts = [g for g in img["gts"] if g["group"] == group]
                preds = [p for p in img["preds"] if p["key"] in keys]
                scored_all += match(preds, gts, t, box_fn)[0]
                mgts = [g for g in gts if g.get("polygon")]
                mpreds = [p for p in preds if p.get("polygon")]
                if mgts:
                    scored_mask += match(mpreds, mgts, t,
                                         lambda p, g, img=img: mask_iou(p["polygon"], g["polygon"], img["w"], img["h"]))[0]
            aps.append(average_precision(scored_all, n_gt))
            n_mask = sum(1 for i in per_image for g in i["gts"] if g["group"] == group and g.get("polygon"))
            if n_mask:
                mask_aps.append(average_precision(scored_mask, n_mask))
        row = {"annotated": n_gt, "ap50": _r(aps[0]), "ap50_95": _r(np.mean(aps))}
        if mask_aps:
            row.update(mask_ap50=_r(mask_aps[0]), mask_ap50_95=_r(np.mean(mask_aps)))
            mask50s.append(mask_aps[0])
            mask5095s.append(np.mean(mask_aps))
        ap50s.append(aps[0])
        ap5095s.append(np.mean(aps))
        for label, keep in (("identified", lambda p: p["status"] != "unidentified"),
                            ("high", lambda p: p["status"] == "high_confidence")):
            tp = fp = 0
            for img in per_image:
                gts = [g for g in img["gts"] if g["group"] == group]
                preds = [p for p in img["preds"] if p["key"] in keys and keep(p)]
                scored, used = match(preds, gts, 0.5, box_fn)
                tp += len(used)
                fp += sum(1 for _, ok in scored if not ok)
            fn = n_gt - tp
            row[label] = prf(tp, fp, fn)
            totals[label].update(tp=tp, fp=fp, fn=fn)
        row["recall_identified"] = row["identified"]["recall"]
        result["classes"][group] = row
    result["map50"] = _r(np.mean(ap50s)) if ap50s else None
    result["map50_95"] = _r(np.mean(ap5095s)) if ap5095s else None
    result["mask_map50"] = _r(np.mean(mask50s)) if mask50s else None
    result["mask_map50_95"] = _r(np.mean(mask5095s)) if mask5095s else None
    for label in ("identified", "high"):
        t = totals[label]
        result[label] = prf(t["tp"], t["fp"], t["fn"])
    all_keys = set(key_to_groups)
    errors = [abs(sum(1 for p in i["preds"] if p["key"] in all_keys and p["status"] != "unidentified")
                  - len(i["gts"])) for i in per_image]
    result["count_mae"] = _r(statistics.mean(errors)) if errors else None
    result["latency_ms"] = {"mean": _r(statistics.mean(latencies)),
                            "p95": _r(sorted(latencies)[int(0.95 * (len(latencies) - 1))])} if latencies else None
    result["throughput_images_per_s"] = _r(1000 / statistics.mean(latencies)) if latencies else None
    return result


# ------------------------------------------------------------------------------------------------ routing
def run_routing(analyze, limit=None):
    manifest = json.loads((REAL / "manifest.json").read_text(encoding="utf-8"))
    items = manifest["images"] if isinstance(manifest, dict) and "images" in manifest else manifest
    rows, confusion = [], defaultdict(Counter)
    for item in items:
        category = item.get("category") or item.get("label")
        if category not in EXPECTED_DOMAINS:
            continue
        path = REAL / (item.get("file") or item.get("path") or item.get("filename"))
        if not path.exists():
            continue
        report = analyze(str(path), render=False)["report"]
        primary = report["primary_domain"]
        found = {primary, *report["secondary_domains"]} - {None}
        expected = EXPECTED_DOMAINS[category]
        rows.append({"file": path.name, "category": category, "primary": primary,
                     "secondary": report["secondary_domains"], "top1": primary in expected,
                     "recall": bool(found & expected)})
        confusion[category][primary or "none"] += 1
        if limit and len(rows) >= limit:
            break
    per_category = {}
    for category in EXPECTED_DOMAINS:
        cat_rows = [r for r in rows if r["category"] == category]
        if cat_rows:
            per_category[category] = {"images": len(cat_rows), "top1": sum(r["top1"] for r in cat_rows),
                                      "recall": sum(r["recall"] for r in cat_rows),
                                      "predicted": dict(confusion[category])}
    n = len(rows)
    return {"images": n, "top1_accuracy": _r(sum(r["top1"] for r in rows) / n) if n else None,
            "domain_recall": _r(sum(r["recall"] for r in rows) / n) if n else None,
            "per_category": per_category, "rows": rows,
            "note": "Expected domain from the photo's complaint category; 'other' photos are left out."}


# ------------------------------------------------------------------------------------------------ fitting
def fit_thresholds(collected, target):
    from ai.vision_v2 import config as cfg

    candidates = [round(0.1 + 0.025 * i, 3) for i in range(30)]
    by_kind = defaultdict(list)   # kind -> [(confidence, clip_agrees, is_tp)]
    defaults = cfg.load_calibration()
    for groups, img in collected:
        for group, keys in groups.items():
            gts = [g for g in img["gts"] if g["group"] == group]
            preds = [p for p in img["preds"] if p["key"] in keys]
            used = set()
            for pred in sorted(preds, key=lambda p: -p["confidence"]):
                best, best_iou = None, 0.5
                for index, gt in enumerate(gts):
                    if index not in used and box_iou(pred["box"], gt["box"]) >= best_iou:
                        best, best_iou = index, box_iou(pred["box"], gt["box"])
                if best is not None:
                    used.add(best)
                agrees = (pred["clip"] or 0) >= defaults["clip_agree"]
                by_kind[pred["kind"]].append((pred["confidence"], agrees, best is not None))
    chosen = {}
    for kind, rows in by_kind.items():
        for t in candidates:
            kept = [r for r in rows if r[0] >= t and r[1]]
            if len(kept) >= 5 and sum(r[2] for r in kept) / len(kept) >= target:
                chosen[kind] = t
                break
    return chosen, {k: len(v) for k, v in by_kind.items()}


# ------------------------------------------------------------------------------------------------ main
def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--sets", nargs="*", default=None, help="object-level sets (default: all prepared)")
    parser.add_argument("--no-routing", action="store_true")
    parser.add_argument("--routing-limit", type=int, default=None)
    parser.add_argument("--fit-thresholds", action="store_true")
    parser.add_argument("--target-precision", type=float, default=0.8)
    args = parser.parse_args(argv)

    import django

    django.setup()
    from ai.vision_v2 import ENGINE_VERSION, analyze, describe
    from ai.vision_v2 import config as cfg

    OUT.mkdir(parents=True, exist_ok=True)
    sets = args.sets if args.sets is not None else sorted(p.name for p in DATA.iterdir()
                                                          if (p / "annotations.json").exists())
    analyze("sample_data/real_images/pothole/pothole_01.jpg" if (REAL / "pothole").exists() else
            str(next(DATA.glob("*/images/*"))), render=False)  # warm-up: model loading is not latency

    collector = [] if args.fit_thresholds else None
    if args.fit_thresholds:
        for name in sets:
            run_set(name, analyze, "calib", collector)
        chosen, sizes = fit_thresholds(collector, args.target_precision)
        payload = {"high": chosen, "calibrated": bool(chosen), "fitted_at": datetime.now(timezone.utc).isoformat(),
                   "fitted_on": {"sets": sets, "split": "odd-numbered images", "predictions": sizes,
                                 "target_precision": args.target_precision}}
        cfg.CALIBRATION_FILE.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        print(f"Thresholds fitted: {chosen or 'none reached the target'} -> {cfg.CALIBRATION_FILE}")

    split = "test" if args.fit_thresholds else "all"
    results = {}
    for name in sets:
        print(f"Evaluating {name} ...", flush=True)
        results[name] = run_set(name, analyze, split, None)
        (OUT / f"{name}.json").write_text(json.dumps(results[name], indent=2), encoding="utf-8")
        r = results[name]
        print(f"  {r['images']} images: mAP50 {r['map50']}, mAP50-95 {r['map50_95']}, mask mAP50 {r['mask_map50']}, "
              f"identified P/R/F1 {r['identified']['precision']}/{r['identified']['recall']}/{r['identified']['f1']}, "
              f"high P/R {r['high']['precision']}/{r['high']['recall']}, count MAE {r['count_mae']}, "
              f"{r['latency_ms']['mean']} ms")
    routing = None
    if not args.no_routing:
        print("Evaluating domain routing on the real photos ...", flush=True)
        routing = run_routing(analyze, args.routing_limit)
        (OUT / "routing.json").write_text(json.dumps(routing, indent=2), encoding="utf-8")
        print(f"  {routing['images']} photos: primary domain top-1 {routing['top1_accuracy']}, "
              f"expected domain found {routing['domain_recall']}")

    measured = defaultdict(list)
    for name, r in results.items():
        measured[r["domain"]].append(name)
    info = describe()
    summary = {
        "generated_at": datetime.now(timezone.utc).isoformat(), "engine": ENGINE_VERSION,
        "models": {"open_vocabulary": info["open_vocabulary"]["model"], "domain_models": info["domain_models"]},
        "thresholds_calibrated": cfg.load_calibration()["calibrated"], "split": split,
        "sets": {name: {k: r[k] for k in ("domain", "images", "annotated_objects", "map50", "map50_95",
                                          "mask_map50", "mask_map50_95", "identified", "high", "count_mae",
                                          "latency_ms", "throughput_images_per_s", "licence", "source")}
                 for name, r in results.items()},
        "routing": {k: routing[k] for k in ("images", "top1_accuracy", "domain_recall", "per_category")}
        if routing else None,
        "domains": {d: (measured[d] or "not measured: no annotated test set yet") for d in ALL_DOMAINS},
    }
    (OUT / "summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(f"Reports written to {OUT}")


if __name__ == "__main__":
    sys.exit(main())
