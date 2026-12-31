"""Trained check of the marked areas: is this part of the photo damaged, or is it fine?

The region analyzer (:mod:`ai.vision.regions`) compares every crop with *sentences*. That finds small defects, but it has
never seen what is normal: smooth asphalt looks like "a cracked road surface" to it, a closed cover like "an open manhole".
On 268 photos without any problem it marked something in 69 %. This check is fitted on labelled photos of damage *and* of
the same things in good order (clean roads, closed covers, working lights, healthy trees, dry pipes ...), by
``scripts/train_vision_adapter.py``. For every crop it is a multinomial logistic regression on

    [CLIP embedding of the crop, CLIP embedding of the full photo]          (both are computed anyway)

over the civic categories plus "other" (= nothing wrong here). The confidence of a marked area becomes

    confidence = mix * p(category | crop, photo) + (1 - mix) * text comparison

Areas below ``MIN_CONFIDENCE`` are not marked. ``photo_gate`` lowers a category that the whole-photo decision considers less
likely than "no problem". Both numbers are chosen by cross-validation on the training photos.

Stored as plain JSON in ``ml_models/vision/region_check.json``. Used only when the file exists, belongs to the configured CLIP
model and ``VISION_REGION_CHECK`` is not ``off``. Categories it does not know (admin-defined ones, fire) keep the
text comparison.
"""
from __future__ import annotations

import json
import logging
import os
import threading
from pathlib import Path

import numpy as np

from ai import config as ai_config

logger = logging.getLogger(__name__)

CHECK_FILE = Path(ai_config.MODEL_PATH) / "vision" / "region_check.json"
CHECK_VERSION = "region-check-1"
FEATURES = "crop+full"
FINE = "other"
#: A checked area is marked from here on (the same limit as for "also in this photo").
MIN_CONFIDENCE = 0.5

_lock = threading.Lock()
_cache: dict = {"key": None, "check": None}


def enabled() -> bool:
    return str(os.environ.get("VISION_REGION_CHECK", "on")).strip().lower() not in ("0", "off", "false", "no")


def features(crops: np.ndarray) -> np.ndarray:
    """``crops``: (n, d) L2-normalised embeddings, full photo first -> (n, 2 d)."""
    crops = np.asarray(crops, dtype=np.float64)
    return np.concatenate([crops, np.repeat(crops[:1], len(crops), axis=0)], axis=1)


def photo_factor(p_category, p_fine, gate: float):
    """1 while the category holds at least the share ``gate`` against "no problem" in the whole-photo decision, then
    falling to 0 in proportion."""
    if gate <= 0:
        return 1.0
    share = p_category / (p_category + p_fine + 1e-12)
    return np.minimum(1.0, share / gate)


class RegionCheck:
    def __init__(self, data: dict):
        self.classes = [str(c) for c in data["classes"]]
        self.coef = np.asarray(data["coef"], dtype=np.float64)
        self.intercept = np.asarray(data["intercept"], dtype=np.float64)
        self.mix = float(data["mix"])
        self.photo_gate = float(data["photo_gate"])
        self.clip_model = str(data.get("clip_model", ""))
        self.meta = {k: v for k, v in data.items() if k not in ("coef", "intercept")}
        n = len(self.classes)
        if self.coef.ndim != 2 or self.coef.shape[0] != n or self.intercept.shape != (n,) or FINE not in self.classes \
                or not 0.0 <= self.mix <= 1.0 or not 0.0 <= self.photo_gate <= 1.0:
            raise ValueError("inconsistent region check file")

    def knows(self, category: str) -> bool:
        return category in self.classes and category != FINE

    def predict(self, crops: np.ndarray) -> np.ndarray:
        """(n crops, n classes) probabilities."""
        x = features(crops)
        if x.shape[1] != self.coef.shape[1]:
            raise ValueError(f"region check expects {self.coef.shape[1]} features, got {x.shape[1]}")
        logits = x @ self.coef.T + self.intercept
        p = np.exp(logits - logits.max(axis=1, keepdims=True))
        return p / p.sum(axis=1, keepdims=True)

    def confidence(self, category: str, learned: np.ndarray, text: np.ndarray, photo_probs: dict) -> np.ndarray:
        """Confidence per crop. ``learned``: :meth:`predict`; ``text``: the text comparison of this category per crop."""
        p = learned[:, self.classes.index(category)]
        factor = photo_factor(photo_probs.get(category, 0.0), photo_probs.get(FINE, 0.0), self.photo_gate)
        return (self.mix * p + (1.0 - self.mix) * np.asarray(text, dtype=np.float64)) * factor


def load() -> RegionCheck | None:
    """The check for the configured CLIP model, or ``None`` (missing file, disabled, other model, unreadable)."""
    if not enabled():
        return None
    path = Path(os.environ.get("VISION_REGION_CHECK_FILE") or CHECK_FILE)
    try:
        key = (str(path), path.stat().st_mtime)
    except OSError:
        return None
    with _lock:
        if _cache["key"] != key:
            check = None
            try:
                check = RegionCheck(json.loads(path.read_text(encoding="utf-8")))
                if check.clip_model and check.clip_model != ai_config.CLIP_MODEL:
                    logger.warning("Ignoring %s: trained for %s, not %s", path.name, check.clip_model,
                                   ai_config.CLIP_MODEL)
                    check = None
            except (OSError, ValueError, KeyError, TypeError) as exc:
                logger.warning("Ignoring unreadable region check %s: %s", path, exc)
            _cache.update(key=key, check=check)
        return _cache["check"]


def save(path: Path, *, classes, coef, intercept, mix: float, photo_gate: float, meta: dict) -> None:
    payload = {"version": CHECK_VERSION, "features": FEATURES, "clip_model": ai_config.CLIP_MODEL,
               "classes": list(classes), "mix": round(float(mix), 4), "photo_gate": round(float(photo_gate), 4), **meta,
               "intercept": [round(float(v), 6) for v in intercept],
               "coef": [[round(float(v), 6) for v in row] for row in coef]}
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload), encoding="utf-8")
