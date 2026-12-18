"""Build the labelled severity dataset ``ml_models/severity/severity_dataset.csv``.

Usage (from ``backend/``)::

    venv/Scripts/python.exe manage.py export_severity_labels      # optional: real admin overrides from the DB
    venv/Scripts/python.exe scripts/build_severity_dataset.py

Sources (``origin`` column, see ``ai/severity/dataset.py`` for what each label means):

* ``human_override``   ``ml_models/severity/human_labels.csv`` when it exists (``export_severity_labels``);
* ``photo_annotation`` the real photos in ``sample_data/real_images`` with their manual severity annotation, run
                       through the vision engine of the current ``MODEL_MODE`` (photo-only inputs);
* ``template_corpus``  ``complaint_corpus.csv`` + ``multilingual_corpus.csv`` (text-only inputs), run through the
                       NLP engine.

Every row also stores the rule engine's level / score for the same inputs (``rule_severity``), so the training
script compares ML models with the rules on exactly the same rows.
"""
import argparse
import csv
import json
import sys
import time
from collections import Counter
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))


def main():
    parser = argparse.ArgumentParser(description="Build the labelled severity dataset.")
    parser.add_argument("--no-photos", action="store_true")
    parser.add_argument("--no-corpus", action="store_true")
    parser.add_argument("--output", default=None)
    args = parser.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    from ai.config import get_model_mode
    from ai.nlp import analyze_text
    from ai.nlp.corpus import load_complaints, load_multilingual
    from ai.severity.dataset import COLUMNS, PHOTO_LABEL_MAP, dataset_dir, make_row, write_rows

    started = time.perf_counter()
    rows = []
    human = dataset_dir() / "human_labels.csv"
    if human.exists():
        with open(human, encoding="utf-8", newline="") as handle:
            rows += [{k: r.get(k) for k in COLUMNS} for r in csv.DictReader(handle)]
        print(f"human_override: {len(rows)} rows from {human.name}")
    else:
        print("human_override: none (run manage.py export_severity_labels to add admin severity overrides)")

    if not args.no_photos:
        from ai.vision import analyze_image

        manifest = json.loads((BACKEND / "sample_data" / "real_images" / "manifest.json").read_text(encoding="utf-8"))
        count = 0
        for image in manifest["images"]:
            label = PHOTO_LABEL_MAP.get(image.get("severity"))
            if not label:
                continue
            vision = analyze_image(str(BACKEND / "sample_data" / "real_images" / image["file"]))
            rows.append(make_row(image["id"], "photo_annotation", label, category=image["label"], vision=vision))
            count += 1
        print(f"photo_annotation: {count} real photos (vision mode {get_model_mode()})")

    if not args.no_corpus:
        corpus = [("en", r) for r in load_complaints()] + [(r["language"], r) for r in load_multilingual()]
        for index, (lang, row) in enumerate(corpus):
            rows.append(make_row(f"corpus-{index}-{lang}", "template_corpus", row["severity"], category=row["label"],
                                 text=analyze_text(row["text"])))
        print(f"template_corpus: {len(corpus)} complaints")

    path = Path(args.output) if args.output else dataset_dir() / "severity_dataset.csv"
    write_rows(path, rows)
    counts = Counter((r["origin"], r["label"]) for r in rows)
    print(f"\nWrote {len(rows)} rows -> {path} in {time.perf_counter() - started:.0f}s")
    for origin in ("human_override", "photo_annotation", "template_corpus"):
        print(f"  {origin}: " + ", ".join(f"{lv}={counts.get((origin, lv), 0)}"
                                           for lv in ("low", "medium", "high", "critical")))
    return 0


if __name__ == "__main__":
    sys.exit(main())
