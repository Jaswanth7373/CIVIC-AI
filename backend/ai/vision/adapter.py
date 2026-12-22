"""Few-shot CLIP adapter: learns the civic categories from labelled example photos, not only from text.

Zero-shot CLIP compares a photo with *sentences* ("a photo of a pothole"). The adapter adds what labelled photos
teach: a multinomial logistic regression on CLIP *image* features of the photo, fitted by
``scripts/train_vision_adapter.py`` on the "dev" half of ``sample_data/real_images`` (the "test" half stays unseen
for reporting). Its probabilities are blended with the region analyzer's zero-shot distribution:

    p = alpha * adapter + (1 - alpha) * zero_shot           (alpha chosen by cross-validation on dev)

Features: the full-photo embedding (averaged with its mirror image when VISION_TTA is on) concatenated with the
re-normalised mean of the 9 tile embeddings, i.e. 2 x 512 values, which are the crops the region analyzer already encodes,
so the adapter adds no extra CLIP pass.

Stored as plain JSON (no pickle) in ``ml_models/vision/clip_adapter.json``. It is used only when the file exists,
``VISION_ADAPTER`` is not ``off``, and it was trained for the same CLIP model; categories it does not know (admin-
defined ones) keep their zero-shot share scaled by ``1 - alpha``, so they are never silently dropped.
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

ADAPTER_FILE = Path(ai_config.MODEL_PATH) / "vision" / "clip_adapter.json"
ADAPTER_VERSION = "adapter-1"
FEATURES = "full+tile_mean"

_lock = threading.Lock()
_cache: dict = {"key": None, "adapter": None}


def _path() -> Path:
    override = os.environ.get("VISION_ADAPTER_FILE")
    return Path(override) if override else ADAPTER_FILE


def enabled() -> bool:
    return str(os.environ.get("VISION_ADAPTER", "on")).strip().lower() not in ("0", "off", "false", "no")


def features(crops: np.ndarray) -> np.ndarray:
    """``crops``: (10, d) L2-normalised embeddings, full photo first (``RegionAnalyzer.embed_crops``)."""
    crops = np.asarray(crops, dtype=np.float64)
    tiles = crops[1:].mean(axis=0)
    tiles = tiles / (np.linalg.norm(tiles) + 1e-12)
    return np.concatenate([crops[0], tiles])


class Adapter:
    def __init__(self, data: dict):
        self.classes = [str(c) for c in data["classes"]]
        self.coef = np.asarray(data["coef"], dtype=np.float64)
        self.intercept = np.asarray(data["intercept"], dtype=np.float64)
        self.alpha = float(data["alpha"])
        self.clip_model = str(data.get("clip_model", ""))
        self.meta = {k: v for k, v in data.items() if k not in ("coef", "intercept")}
        n = len(self.classes)
        if self.coef.ndim != 2 or self.coef.shape[0] != n or self.intercept.shape != (n,) \
                or not 0.0 <= self.alpha <= 1.0:
            raise ValueError("inconsistent adapter file")

    def predict(self, crops: np.ndarray) -> dict[str, float]:
        x = features(crops)
        if x.shape[0] != self.coef.shape[1]:
            raise ValueError(f"adapter expects {self.coef.shape[1]} features, got {x.shape[0]}")
        logits = self.coef @ x + self.intercept
        logits = logits - logits.max()
        p = np.exp(logits)
        p = p / p.sum()
        return {c: float(v) for c, v in zip(self.classes, p)}

    def blend(self, zero_shot: dict[str, float], crops: np.ndarray) -> tuple[dict[str, float], dict[str, float]]:
        """``(blended distribution, adapter distribution)`` over the zero-shot labels."""
        learned = self.predict(crops)
        blended = {label: (1.0 - self.alpha) * float(p) + self.alpha * learned.get(label, 0.0)
                   for label, p in zero_shot.items()}
        for label, p in learned.items():   # a learned class missing from the zero-shot table (should not happen)
            blended.setdefault(label, self.alpha * p)
        total = sum(blended.values()) or 1.0
        return {k: v / total for k, v in blended.items()}, learned


def load() -> Adapter | None:
    """The adapter for the configured CLIP model, or ``None`` (missing file, disabled, other model, unreadable)."""
    if not enabled():
        return None
    path = _path()
    try:
        mtime = path.stat().st_mtime
    except OSError:
        return None
    key = (str(path), mtime)
    with _lock:
        if _cache["key"] != key:
            adapter = None
            try:
                adapter = Adapter(json.loads(path.read_text(encoding="utf-8")))
                if adapter.clip_model and adapter.clip_model != ai_config.CLIP_MODEL:
                    logger.warning("Ignoring %s: trained for %s, not %s", path.name, adapter.clip_model,
                                   ai_config.CLIP_MODEL)
                    adapter = None
            except (OSError, ValueError, KeyError, TypeError) as exc:
                logger.warning("Ignoring unreadable vision adapter %s: %s", path, exc)
            _cache.update(key=key, adapter=adapter)
        return _cache["adapter"]


def save(path: Path, *, classes, coef, intercept, alpha: float, meta: dict) -> None:
    payload = {"version": ADAPTER_VERSION, "features": FEATURES, "clip_model": ai_config.CLIP_MODEL,
               "classes": list(classes), "alpha": round(float(alpha), 4), **meta,
               "intercept": [round(float(v), 6) for v in intercept],
               "coef": [[round(float(v), 6) for v in row] for row in coef]}
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload), encoding="utf-8")
