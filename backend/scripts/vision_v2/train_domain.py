"""Train a per-domain Vision V2 detector (YOLO26 segmentation / detection) from public annotated datasets.

Meant for a free cloud GPU (Kaggle or Google Colab: see ``train_domain.ipynb`` next to this file). It also runs on a
CPU, only very slowly (hours per epoch for the larger sets). It never touches complaint photos.

    python scripts/vision_v2/train_domain.py roads --epochs 80          # potholes + cracks -> roads.pt
    python scripts/vision_v2/train_domain.py waste --epochs 60          # six waste materials -> waste.pt

Output, copied into ``ml_models/vision_v2/domains/`` (``VISION_V2_DIR``) on the server:

    <domain>.pt            trained weights
    <domain>.labels.json   model class name -> taxonomy key (ai/vision_v2/taxonomy.py)
    <domain>.train.json    datasets, licences, splits, settings and the validation metrics of the run

No leakage into the evaluation: ``evaluate.py`` measures on the *test* (and, for potholes, *valid*) splits that
``eval_data.py`` downloads; this script trains only on the *train* splits and validates on the splits evaluate.py
does not use (crack / garbage *valid*; a fixed 10% slice of pothole *train*). Report numbers from evaluate.py, not
the validation numbers printed here.

Datasets (all CC BY 4.0, Roboflow Universe exports mirrored on Hugging Face; credit them when you ship the model):
see ``RECIPES``. Domains without a recipe have no public annotated set wired in yet; add one in the same format.
"""
from __future__ import annotations

import argparse
import io
import json
import random
import shutil
import sys
import urllib.request
import zipfile
from pathlib import Path

HF = "https://huggingface.co/datasets/{repo}/resolve/main/data/{split}.zip"

#: domain -> task, base weights and sources. ``classes`` maps the source's COCO category id to a model class name;
#: ``labels`` maps the model class name to a taxonomy key. ``holdout`` carves validation images out of train.
RECIPES = {
    "roads": {
        "task": "segment", "base": "yolo26s-seg.pt",
        "labels": {"pothole": "roads.pothole", "crack": "roads.crack"},
        "sources": [
            {"repo": "keremberke/pothole-segmentation", "licence": "CC BY 4.0",
             "url": "https://universe.roboflow.com/imacs-pothole-detection-wo8mu/pothole-detection-irkz9",
             "train": "train", "val": None, "holdout": 0.1, "classes": {0: "pothole"}},
            {"repo": "fcakyon/crack-instance-segmentation", "licence": "CC BY 4.0",
             "url": "https://universe.roboflow.com/palmdetection-1cjxw/crack_detection_experiment",
             "train": "train", "val": "valid", "classes": {0: "crack", 1: "crack"}},
        ],
    },
    "waste": {
        "task": "detect", "base": "yolo26s.pt",
        "labels": {"organic": "waste.organic", "cardboard": "waste.cardboard", "glass": "waste.glass_bottle",
                   "metal": "waste.can", "paper": "waste.paper", "plastic": "waste.plastic_bottle"},
        "sources": [
            {"repo": "keremberke/garbage-object-detection", "licence": "CC BY 4.0",
             "url": "https://universe.roboflow.com/object-detection/garbage-classification-3",
             "train": "train", "val": "valid",
             "classes": {0: "organic", 1: "cardboard", 2: "glass", 3: "metal", 4: "paper", 5: "plastic"}},
        ],
    },
}


def _download(repo: str, split: str) -> zipfile.ZipFile:
    url = HF.format(repo=repo, split=split)
    print(f"  downloading {url}")
    request = urllib.request.Request(url, headers={"User-Agent": "CivicAI-train/1.0"})
    with urllib.request.urlopen(request, timeout=600) as response:
        return zipfile.ZipFile(io.BytesIO(response.read()))


def _yolo_lines(image: dict, anns: list, class_ids: dict, names: list, task: str) -> list[str]:
    w, h = image["width"], image["height"]
    lines = []
    for ann in anns:
        name = class_ids.get(ann["category_id"])
        if name is None:
            continue
        cls = names.index(name)
        seg = ann.get("segmentation")
        if task == "segment":
            if not (isinstance(seg, list) and seg and len(seg[0]) >= 6):
                continue  # a segmentation model needs an outline; box-only rows are skipped, not invented
            pts = seg[0]
            coords = [f"{min(max(pts[i] / (w if i % 2 == 0 else h), 0), 1):.6f}" for i in range(len(pts))]
            lines.append(" ".join([str(cls), *coords]))
        else:
            x, y, bw, bh = ann["bbox"]
            lines.append(f"{cls} {(x + bw / 2) / w:.6f} {(y + bh / 2) / h:.6f} {bw / w:.6f} {bh / h:.6f}")
    return lines


def _export(archive: zipfile.ZipFile, out: Path, subset: str, source: dict, names: list, task: str,
            prefix: str, keep=None) -> int:
    coco_name = next(n for n in archive.namelist() if n.endswith("_annotations.coco.json"))
    coco = json.loads(archive.read(coco_name))
    by_image = {}
    for ann in coco["annotations"]:
        by_image.setdefault(ann["image_id"], []).append(ann)
    (out / "images" / subset).mkdir(parents=True, exist_ok=True)
    (out / "labels" / subset).mkdir(parents=True, exist_ok=True)
    count = 0
    for image in coco["images"]:
        if keep is not None and not keep(image["file_name"]):
            continue
        member = next((n for n in archive.namelist() if n.endswith(image["file_name"])), None)
        if member is None:
            continue
        stem = f"{prefix}_{Path(image['file_name']).stem}"
        suffix = Path(image["file_name"]).suffix or ".jpg"
        (out / "images" / subset / f"{stem}{suffix}").write_bytes(archive.read(member))
        lines = _yolo_lines(image, by_image.get(image["id"], []), source["classes"], names, task)
        (out / "labels" / subset / f"{stem}.txt").write_text("\n".join(lines), encoding="utf-8")
        count += 1
    return count


def prepare(domain: str, out: Path, seed: int = 0) -> Path:
    recipe = RECIPES[domain]
    names = list(recipe["labels"])
    if out.exists():
        shutil.rmtree(out)
    counts = {}
    for index, source in enumerate(recipe["sources"]):
        prefix = f"s{index}"
        train = _download(source["repo"], source["train"])
        if source.get("val"):
            counts[f"{source['repo']} train"] = _export(train, out, "train", source, names, recipe["task"], prefix)
            val = _download(source["repo"], source["val"])
            counts[f"{source['repo']} {source['val']}"] = _export(val, out, "val", source, names, recipe["task"], prefix)
        else:  # a fixed, seeded slice of train becomes validation
            coco = json.loads(train.read(next(n for n in train.namelist() if n.endswith("_annotations.coco.json"))))
            files = sorted(image["file_name"] for image in coco["images"])
            random.Random(seed).shuffle(files)
            held = set(files[: max(1, int(len(files) * source["holdout"]))])
            counts[f"{source['repo']} train"] = _export(train, out, "train", source, names, recipe["task"], prefix,
                                                        keep=lambda f: f not in held)
            counts[f"{source['repo']} train-holdout"] = _export(train, out, "val", source, names, recipe["task"],
                                                                prefix, keep=lambda f: f in held)
    data = out / "data.yaml"
    data.write_text(f"path: {out.resolve().as_posix()}\ntrain: images/train\nval: images/val\n"
                    + "names:\n" + "".join(f"  {i}: {n}\n" for i, n in enumerate(names)), encoding="utf-8")
    print("  images:", json.dumps(counts))
    (out / "counts.json").write_text(json.dumps(counts, indent=1), encoding="utf-8")
    return data


def train(domain: str, data: Path, args) -> Path:
    from ultralytics import YOLO

    recipe = RECIPES[domain]
    model = YOLO(args.base or recipe["base"])
    model.train(data=str(data), epochs=args.epochs, imgsz=args.imgsz, batch=args.batch, device=args.device,
                project=str(args.workdir / "runs"), name=domain, exist_ok=True, seed=0, patience=20, plots=False)
    best = Path(model.trainer.best)
    metrics = YOLO(str(best)).val(data=str(data), imgsz=args.imgsz, device=args.device, plots=False)
    args.out.mkdir(parents=True, exist_ok=True)
    target = args.out / f"{domain}.pt"
    shutil.copy2(best, target)
    target.with_suffix(".labels.json").write_text(json.dumps(recipe["labels"], indent=1), encoding="utf-8")
    box = getattr(metrics, "box", None)
    seg = getattr(metrics, "seg", None)
    record = {
        "domain": domain, "task": recipe["task"], "base": args.base or recipe["base"], "epochs": args.epochs,
        "imgsz": args.imgsz,
        "sources": [{k: s[k] for k in ("repo", "licence", "url", "train")} | {"val": s.get("val") or "train-holdout"}
                    for s in recipe["sources"]],
        "images": json.loads((data.parent / "counts.json").read_text(encoding="utf-8")),
        "validation": {"box_map50": round(float(box.map50), 4) if box else None,
                       "box_map50_95": round(float(box.map), 4) if box else None,
                       "mask_map50": round(float(seg.map50), 4) if seg else None,
                       "note": "validation split of this run; report evaluate.py numbers, not these"},
    }
    target.with_suffix(".train.json").write_text(json.dumps(record, indent=1), encoding="utf-8")
    print(json.dumps(record["validation"]))
    return target


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("domain", choices=sorted(RECIPES))
    parser.add_argument("--epochs", type=int, default=80)
    parser.add_argument("--imgsz", type=int, default=640)
    parser.add_argument("--batch", type=int, default=16)
    parser.add_argument("--device", default=None, help="0 for the first GPU, cpu to force the CPU")
    parser.add_argument("--base", default=None, help="starting weights (default per recipe)")
    parser.add_argument("--workdir", type=Path, default=Path("vision_v2_training"))
    parser.add_argument("--out", type=Path, default=Path("vision_v2_domains"),
                        help="where <domain>.pt / .labels.json / .train.json are written")
    parser.add_argument("--prepare-only", action="store_true")
    args = parser.parse_args(argv)
    data = prepare(args.domain, args.workdir / "data" / args.domain)
    if args.prepare_only:
        print(f"Prepared {data}")
        return 0
    target = train(args.domain, data, args)
    print(f"Wrote {target} - copy it with its .labels.json into ml_models/vision_v2/domains/ and run evaluate.py")
    return 0


if __name__ == "__main__":
    sys.exit(main())
