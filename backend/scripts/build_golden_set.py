"""Build the real-world golden test set ``sample_data/golden/`` from downloaded Wikimedia Commons photos.

Usage (from ``backend/``)::

    venv/Scripts/python.exe scripts/build_golden_set.py <download_dir>

``<download_dir>`` holds the original Commons files (1024 px thumbnails) and ``credits.json`` written by the
download helper ({file: {title, author, license, license_url, source_url}}). Every photo is re-encoded without
metadata. Derived images are generated deterministically and are marked ``"synthetic": true`` in the manifest:

* ``pothole_with_transformer.jpg``: a real pothole photo with a real burnt-transformer photo pasted in its upper
  right corner (two defects of two departments in one frame - no such real photo with a compatible licence
  was found);
* ``*_blurred.jpg`` / ``*_night.jpg``: the Kolkata pothole photo with a strong Gaussian blur / 92% darker
  (quality-gate cases).

``manifest.json`` lists every case with its expectation; ``ai/tests/test_golden.py`` checks them and
``scripts/evaluate_golden.py`` prints a report.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageOps

BACKEND = Path(__file__).resolve().parents[1]
OUT = BACKEND / "sample_data" / "golden"

CASES = [
    # file in download dir, golden name, expectation
    ("Roads_in_Bihar_have_potholes.jpg", "pothole_with_pole_bihar.jpg", {
        "scenario": 1, "description": "Huge pothole on a road with big potholes; an intact pole stands at the right.",
        "text": "Huge potholes on the main road, a big crater full of water, vehicles are getting stuck.",
        "expect": {"fused_category": "pothole", "image_not_category": "streetlight", "no_defect_label": ["fallen_pole",
                   "hanging_wire", "damaged_transformer", "broken_light"], "is_emergency": False}}),
    ("Potholed_road_outside_Kolkata_Airport.jpg", "pothole_with_pole_kolkata.jpg", {
        "scenario": 1, "description": "Potholed road with people, signs and a pole in the frame.",
        "text": "Many potholes on the road outside the airport.",
        "expect": {"image_category": "pothole", "fused_category": "pothole", "image_not_category": "streetlight",
                   "is_emergency": False}}),
    ("Wilma_florida_fallen_power_pole.jpg", "fallen_pole_wires_florida.jpg", {
        "scenario": 2, "description": "Power pole fallen across a road with its wires.",
        "text": "Electric pole has fallen on the road and the wires are lying across it.",
        "expect": {"image_category": "streetlight", "fused_category": "streetlight", "is_emergency": True}}),
    ("Collapsed_power_pole.jpg", "collapsed_power_pole.jpg", {
        "scenario": 2, "description": "Collapsed power pole lying on a slope.",
        "text": "",
        "expect": {"image_category": "streetlight", "is_emergency": True}}),
    ("Fallen_telegraph_pole_geograph_org_uk_5407224.jpg", "fallen_pole_field.jpg", {
        "scenario": 2, "description": "Fallen wooden pole lying in grass.", "text": "",
        "expect": {"image_category": "streetlight", "is_emergency": True}}),
    ("Downed_power_pole_and_lines_on_Hugh_Street_in_Townsv.jpg", "downed_pole_townsville.jpg", {
        "scenario": 2, "description": "Downed power pole and lines on a street.",
        "text": "Power pole and live wires down on our street after the storm.",
        "expect": {"fused_category": "streetlight", "is_emergency": True}}),
    ("Transformer_down_burnt_district_Breezy_Sandy_jeh.jpg", "burnt_transformer.jpg", {
        "scenario": 2, "description": "Burnt transformer lying on the ground after a fire.", "text": "",
        "expect": {"image_category": "streetlight", "is_emergency": True}}),
    ("Power_lines_at_Littleton_Down_geograph_org_uk_424047.jpg", "intact_poles_littleton.jpg", {
        "scenario": "negative", "description": "Intact poles and power lines in a field - no defect.", "text": "",
        "expect": {"image_category": "other", "image_not_category": "streetlight", "is_emergency": False,
                   "scene_object_any": ["intact_pole", "overhead_cables"]}}),
    ("11kV_power_lines_at_Atticall_geograph_org_uk_4636078.jpg", "intact_poles_atticall.jpg", {
        "scenario": "negative", "description": "Intact 11 kV line on poles - no defect.", "text": "",
        "expect": {"image_category": "other", "image_not_category": "streetlight", "is_emergency": False}}),
    ("11kv_power_lines_east_of_Tobercorran_Road_geograph_o.jpg", "intact_poles_tobercorran.jpg", {
        "scenario": "negative", "description": "Intact 11 kV line along a road - no defect.", "text": "",
        "expect": {"image_category": "other", "image_not_category": "streetlight", "is_emergency": False}}),
]


def clean(src: Path, dst: Path, max_side=1024):
    im = ImageOps.exif_transpose(Image.open(src)).convert("RGB")
    im.thumbnail((max_side, max_side))
    im.save(dst, "JPEG", quality=88)   # no exif / metadata


def find(download: Path, name: str) -> Path:
    exact = download / name
    if exact.is_file():
        return exact
    stem = name.rsplit(".", 1)[0][:40]
    for p in download.glob("*.jpg"):
        if p.name.startswith(stem):
            return p
    raise FileNotFoundError(name)


def main(argv=None) -> int:
    argv = argv or sys.argv[1:]
    if not argv:
        print(__doc__)
        return 1
    download = Path(argv[0])
    credits = json.loads((download / "credits.json").read_text(encoding="utf-8"))
    OUT.mkdir(parents=True, exist_ok=True)
    cases = []
    for src_name, name, spec in CASES:
        src = find(download, src_name)
        clean(src, OUT / name)
        credit = credits.get(src.name, {})
        cases.append({"file": name, **spec, "synthetic": False, "credit": credit})

    # Scenario 3: pothole + burnt transformer in one frame (synthetic composite of two real photos).
    base = cv2.imread(str(OUT / "pothole_with_pole_kolkata.jpg"))
    inset = cv2.imread(str(OUT / "burnt_transformer.jpg"))
    h, w = base.shape[:2]
    iw = w // 2
    ih = int(inset.shape[0] * iw / inset.shape[1])
    ih = min(ih, h // 2)
    inset = cv2.resize(inset, (iw, ih), interpolation=cv2.INTER_AREA)
    base[0:ih, w - iw:w] = inset
    cv2.imwrite(str(OUT / "pothole_with_transformer.jpg"), base, [cv2.IMWRITE_JPEG_QUALITY, 88])
    cases.append({"file": "pothole_with_transformer.jpg", "scenario": 3, "synthetic": True,
                  "description": "Composite: Kolkata pothole photo with the burnt-transformer photo in the upper right.",
                  "text": "", "expect": {"categories_include": ["pothole", "streetlight"]},
                  "credit": {"derived_from": ["pothole_with_pole_kolkata.jpg", "burnt_transformer.jpg"]}})

    # Scenario 4: blurred and night versions (quality gate).
    blurred = cv2.GaussianBlur(cv2.imread(str(OUT / "pothole_with_pole_kolkata.jpg")), (0, 0), 9)
    cv2.imwrite(str(OUT / "pothole_blurred.jpg"), blurred, [cv2.IMWRITE_JPEG_QUALITY, 88])
    night = (cv2.imread(str(OUT / "pothole_with_pole_kolkata.jpg")).astype(np.float32) * 0.08).astype(np.uint8)
    cv2.imwrite(str(OUT / "pothole_night.jpg"), night, [cv2.IMWRITE_JPEG_QUALITY, 88])
    for name, code in (("pothole_blurred.jpg", "blurry"), ("pothole_night.jpg", "too_dark")):
        cases.append({"file": name, "scenario": 4, "synthetic": True,
                      "description": f"Kolkata pothole photo degraded ({code}).", "text": "",
                      "expect": {"quality_retake": code, "needs_review": True},
                      "credit": {"derived_from": ["pothole_with_pole_kolkata.jpg"]}})

    manifest = {"description": "Real-world golden cases for CivicAI vision (see scripts/build_golden_set.py). "
                               "Photos from Wikimedia Commons, re-encoded without metadata; licences below.",
                "cases": cases}
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    lines = ["# Credits for the golden test photos", "",
             "Generated by `scripts/build_golden_set.py`. Photos were downscaled and their metadata removed.", "",
             "| File | Original | Author | Licence |", "| --- | --- | --- | --- |"]
    for case in cases:
        c = case["credit"]
        if "derived_from" in c:
            lines.append(f"| {case['file']} | synthetic, derived from {', '.join(c['derived_from'])} | | |")
        else:
            lines.append(f"| {case['file']} | [{c.get('title')}]({c.get('source_url')}) | {c.get('author') or 'unknown'} "
                         f"| [{c.get('license')}]({c.get('license_url') or c.get('source_url')}) |")
    (OUT / "CREDITS.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"{len(cases)} golden cases written to {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
