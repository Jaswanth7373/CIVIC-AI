"""Labelled severity data: one row = engine inputs -> features + the rule engine's answer + a severity label.

Every row carries ``origin`` - where its label came from - because the sources differ in what they prove:

``human_override``   an administrator set the complaint's severity (``override_ai``); exported from the database
                     by ``manage.py export_severity_labels``. Real 4-level civic severity labels - the only origin
                     that can make a model deployable (``predictor``), and the one any performance claim needs.
``photo_annotation`` a real photograph (``sample_data/real_images``) with a manual *visual damage* annotation
                     (minor / standard / severe), mapped minor -> low, standard -> medium, severe -> high. The
                     annotation describes visible damage only, so "critical" is never derived from a photo; the
                     mapping is an assumption and is reported as such.
``template_corpus``  the complaint text corpora (``ai/nlp/data``): synthetic template complaints whose severity the
                     generator derived from the slots it inserted (class base, size words, hazards, vulnerable
                     places, duration) independently of the NLP code. Synthetic - useful to train the text
                     features, not evidence of real-world accuracy.

No complaint description or personal data is written: only the numeric features, the category and the label.
"""
import csv
from pathlib import Path

from ..config import MODEL_PATH
from .features import FEATURE_NAMES, build_features
from .severity_engine import assess_severity

ORIGINS = ("human_override", "photo_annotation", "template_corpus")
PHOTO_LABEL_MAP = {"minor": "low", "standard": "medium", "severe": "high"}
META_COLUMNS = ["id", "origin", "category", "label", "rule_severity", "rule_score"]
COLUMNS = META_COLUMNS + FEATURE_NAMES


def dataset_dir():
    return MODEL_PATH / "severity"


def make_row(row_id, origin, label, *, category, category_profile=None, vision=None, text=None, location_risk=None,
             nearby_count=0, frequency_count=0, duplicate_count=0, config=None):
    """One dataset row (dict with ``COLUMNS``) from the same inputs ``assess_severity`` takes."""
    kwargs = dict(category=category, category_profile=category_profile, vision=vision, text=text,
                  location_risk=location_risk, nearby_count=nearby_count, frequency_count=frequency_count,
                  duplicate_count=duplicate_count)
    rules = assess_severity(**kwargs, config=config)
    features = build_features(**kwargs)
    return {"id": row_id, "origin": origin, "category": category, "label": label,
            "rule_severity": rules["severity"], "rule_score": rules["score"],
            **{name: round(float(features[name]), 6) for name in FEATURE_NAMES}}


def write_rows(path, rows):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=COLUMNS, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def read_rows(path):
    with open(path, encoding="utf-8", newline="") as handle:
        rows = list(csv.DictReader(handle))
    for row in rows:
        row["rule_score"] = int(float(row["rule_score"]))
        for name in FEATURE_NAMES:
            row[name] = float(row.get(name) or 0.0)
    return rows
