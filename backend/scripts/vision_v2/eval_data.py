"""Download the public evaluation sets of Vision V2 and convert them to one common annotation format.

Usage (from ``backend/``)::

    venv/Scripts/python.exe scripts/vision_v2/eval_data.py            # all sets
    venv/Scripts/python.exe scripts/vision_v2/eval_data.py --only pothole

Common format (``ml_models/datasets/vision_v2/<set>/annotations.json``, images next to it)::

    {"name", "domain", "source", "licence", "split", "note",
     "groups": {group: [taxonomy keys that count as a correct label for it]},
     "images": [{"file", "width", "height", "objects": [{"group", "box": [x1, y1, x2, y2], "polygon": [[x, y], ...] | null}]}]}

A *group* is the dataset's own class; ``groups`` says which taxonomy keys a prediction may carry to match it
(``plastic`` -> plastic bottle or plastic bag), so datasets with coarser or different classes can still be
scored without relabelling them. Every set is used for **testing only** (never for fitting the model); the
thresholds fitted by ``evaluate.py --fit-thresholds`` use the separate ``calibration`` splits listed below.

Sets (all hosted on Hugging Face; licences from their dataset cards):

=============  =====================================  ==========  ===============================================
set            source                                 licence     content
=============  =====================================  ==========  ===============================================
pothole        keremberke/pothole-segmentation         CC BY 4.0   road photos, pothole instance masks (test+valid: 10)
crack          fcakyon/crack-instance-segmentation     CC BY 4.0   concrete / asphalt cracks and spalling, masks (37)
garbage        keremberke/garbage-object-detection     CC BY 4.0   single waste items by material, boxes (first 200 of 1042)
=============  =====================================  ==========  ===============================================
"""
from __future__ import annotations

import argparse
import io
import json
import sys
import urllib.request
import zipfile
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[2]
ROOT = BACKEND / "ml_models" / "datasets" / "vision_v2"
HF = "https://huggingface.co/datasets/{repo}/resolve/main/{path}"

SETS = {
    "pothole": {
        "repo": "keremberke/pothole-segmentation", "files": ["data/test.zip", "data/valid.zip"],
        "domain": "roads", "licence": "CC BY 4.0",
        "source": "https://universe.roboflow.com/imacs-pothole-detection-wo8mu/pothole-detection-irkz9",
        "classes": {0: "pothole"}, "groups": {"pothole": ["roads.pothole"]},
        "note": "Road photos with every pothole outlined (instance masks).",
    },
    "crack": {
        "repo": "fcakyon/crack-instance-segmentation", "files": ["data/test.zip"],
        "domain": "construction", "licence": "CC BY 4.0",
        "source": "https://universe.roboflow.com/palmdetection-1cjxw/crack_detection_experiment",
        "classes": {0: "crack", 1: "crack"},
        "groups": {"crack": ["roads.crack", "roads.surface_damage", "construction.structural_crack",
                             "construction.broken_masonry"]},
        "note": "Close-up concrete and asphalt surfaces; both exported classes are crack / spalling outlines.",
    },
    "garbage": {
        "repo": "keremberke/garbage-object-detection", "files": ["data/test.zip"], "limit": 200,
        "domain": "waste", "licence": "CC BY 4.0",
        "source": "https://universe.roboflow.com/object-detection/garbage-classification-3",
        "classes": {0: "organic", 1: "cardboard", 2: "glass", 3: "metal", 4: "paper", 5: "plastic"},
        "groups": {"organic": ["waste.organic", "waste.food_waste"], "cardboard": ["waste.cardboard"],
                   "glass": ["waste.glass_bottle"], "metal": ["waste.can", "waste.metal_container"],
                   "paper": ["waste.paper", "waste.cardboard"],
                   "plastic": ["waste.plastic_bottle", "waste.plastic_bag"]},
        "note": "Single waste items photographed one or a few at a time; boxes only (no masks).",
    },
}


def _download(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "CivicAI-eval/1.0"})
    with urllib.request.urlopen(request, timeout=120) as response:
        return response.read()


def _polygon(segmentation):
    if not segmentation or not isinstance(segmentation, list) or not segmentation[0]:
        return None
    points = segmentation[0]
    return [[round(points[i], 1), round(points[i + 1], 1)] for i in range(0, len(points) - 1, 2)]


def build(name: str) -> dict:
    spec = SETS[name]
    target = ROOT / name
    (target / "images").mkdir(parents=True, exist_ok=True)
    images = []
    for path in spec["files"]:
        print(f"  {name}: downloading {path} ...")
        archive = zipfile.ZipFile(io.BytesIO(_download(HF.format(repo=spec["repo"], path=path))))
        coco_name = next(n for n in archive.namelist() if n.endswith("_annotations.coco.json"))
        coco = json.loads(archive.read(coco_name))
        by_image = {}
        for ann in coco["annotations"]:
            by_image.setdefault(ann["image_id"], []).append(ann)
        for image in coco["images"]:
            if spec.get("limit") and len(images) >= spec["limit"]:
                break
            member = next((n for n in archive.namelist() if n.endswith(image["file_name"])), None)
            if member is None:
                continue
            (target / "images" / image["file_name"]).write_bytes(archive.read(member))
            objects = []
            for ann in by_image.get(image["id"], []):
                group = spec["classes"].get(ann["category_id"])
                if group is None:
                    continue
                x, y, w, h = ann["bbox"]
                objects.append({"group": group, "box": [round(x, 1), round(y, 1), round(x + w, 1), round(y + h, 1)],
                                "polygon": _polygon(ann.get("segmentation"))})
            images.append({"file": f"images/{image['file_name']}", "width": image["width"],
                           "height": image["height"], "objects": objects})
    payload = {"name": name, "domain": spec["domain"], "source": spec["source"], "licence": spec["licence"],
               "repo": f"https://huggingface.co/datasets/{spec['repo']}", "split": "+".join(spec["files"]),
               "note": spec["note"], "groups": spec["groups"], "images": images}
    (target / "annotations.json").write_text(json.dumps(payload, indent=1), encoding="utf-8")
    return {"images": len(images), "objects": sum(len(i["objects"]) for i in images)}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--only", choices=sorted(SETS), action="append")
    args = parser.parse_args(argv)
    for name in args.only or SETS:
        result = build(name)
        print(f"{name}: {result['images']} images, {result['objects']} annotated objects -> {ROOT / name}")


if __name__ == "__main__":
    sys.exit(main())
