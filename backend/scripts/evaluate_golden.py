"""Run the real-world golden cases (``sample_data/golden/manifest.json``) through the full AI pipeline.

Usage (from ``backend/``)::

    $env:VISION_MODE="production"; venv/Scripts/python.exe scripts/evaluate_golden.py
    venv/Scripts/python.exe scripts/evaluate_golden.py --output sample_data/golden_report.json

Each case runs ``ai.pipeline.run_analysis`` (photo + its description, no location, no filename hint) and its
expectations are checked:

  image_category / image_not_category   the vision decision (primary category)
  fused_category                        the decision after image + text fusion
  categories_include                    primary + secondary categories contain all of these
  no_defect_label                       none of these defect labels among the image detections
  scene_object_any                      at least one of these among the scene objects
  is_emergency                          the pipeline's emergency flag
  quality_retake / needs_review         the quality gate asks for a retake (issue code) / review is required

Most expectations need the production model (CLIP); in demo mode only the mode-independent ones (quality gate)
are meaningful and the rest are reported as "demo: not expected to pass".
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

GOLDEN = BACKEND / "sample_data" / "golden"
MODE_INDEPENDENT = {"quality_retake", "needs_review"}


def load_cases():
    return json.loads((GOLDEN / "manifest.json").read_text(encoding="utf-8"))["cases"]


def run_case(case):
    from ai.pipeline import run_analysis

    started = time.perf_counter()
    result = run_analysis(text=case.get("text") or "", latitude=None, longitude=None,
                          image=str(GOLDEN / case["file"]), filename=None)
    result["wall_ms"] = int((time.perf_counter() - started) * 1000)
    return result


def check(case, result):
    """``[(expectation, passed, detail)]``."""
    vision = result.get("vision") or {}
    fusion = result.get("fusion") or {}
    out = []
    for key, expected in (case.get("expect") or {}).items():
        if key == "image_category":
            got = vision.get("category")
            out.append((key, got == expected, f"image={got}"))
        elif key == "image_not_category":
            got = vision.get("category")
            out.append((key, got != expected, f"image={got}"))
        elif key == "fused_category":
            got = fusion.get("category")
            out.append((key, got == expected, f"fused={got}"))
        elif key == "categories_include":
            cats = {vision.get("category")} | {s["category"] for s in vision.get("secondary_categories") or []}
            out.append((key, set(expected) <= cats, f"categories={sorted(c for c in cats if c)}"))
        elif key == "no_defect_label":
            labels = {d["label"] for d in vision.get("detections") or []}
            bad = sorted(labels & set(expected))
            out.append((key, not bad, f"found={bad}"))
        elif key == "scene_object_any":
            labels = {o["label"] for o in vision.get("scene_objects") or []}
            out.append((key, bool(labels & set(expected)), f"scene={sorted(labels)}"))
        elif key == "is_emergency":
            got = bool((result.get("emergency") or {}).get("is_emergency"))
            out.append((key, got == expected, f"emergency={got}"))
        elif key == "quality_retake":
            issues = (vision.get("quality_gate") or {}).get("issues") or []
            codes = [i["code"] for i in issues if i["level"] == "retake"]
            out.append((key, expected in codes, f"retake={codes}"))
        elif key == "needs_review":
            got = bool(vision.get("needs_review")) or not fusion.get("auto_route", False)
            out.append((key, got == expected, f"review={got}"))
    return out


def main(argv=None) -> int:
    from ai.config import get_vision_mode

    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--output", type=Path, default=None)
    args = parser.parse_args(argv)
    mode = get_vision_mode()
    rows, passed, total = [], 0, 0
    for case in load_cases():
        result = run_case(case)
        vision = result.get("vision") or {}
        checks = check(case, result)
        for key, ok, detail in checks:
            relevant = mode == "production" or key in MODE_INDEPENDENT
            total += relevant
            passed += relevant and ok
        rows.append({"file": case["file"], "scenario": case["scenario"], "synthetic": case.get("synthetic", False),
                     "model_version": vision.get("model_version"), "image": vision.get("category"),
                     "image_confidence": vision.get("confidence"), "fused": (result.get("fusion") or {}).get("category"),
                     "routing": (result.get("fusion") or {}).get("routing_decision"),
                     "emergency": (result.get("emergency") or {}).get("is_emergency"),
                     "secondary": [s["category"] for s in vision.get("secondary_categories") or []],
                     "scene_objects": sorted({o["name"] for o in vision.get("scene_objects") or []}),
                     "ms": result["wall_ms"],
                     "checks": [{"expectation": k, "passed": ok, "detail": d,
                                 "counted": mode == "production" or k in MODE_INDEPENDENT} for k, ok, d in checks]})
        status = "PASS" if all(ok for _, ok, _ in checks) else "FAIL"
        print(f"[{status}] s{case['scenario']!s:<8} {case['file']:<34} image={vision.get('category')!s:<12} "
              f"fused={(result.get('fusion') or {}).get('category')!s:<12} "
              f"emergency={(result.get('emergency') or {}).get('is_emergency')!s:<5} {result['wall_ms']} ms")
        for key, ok, detail in checks:
            if not ok:
                print(f"        expected {key}={case['expect'][key]!r}: {detail}")
    print(f"\nmode={mode}: {passed}/{total} counted expectations passed")
    if args.output:
        args.output.write_text(json.dumps({"mode": mode, "passed": passed, "total": total, "cases": rows},
                                          indent=2) + "\n", encoding="utf-8")
        print(f"Report written to {args.output}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
