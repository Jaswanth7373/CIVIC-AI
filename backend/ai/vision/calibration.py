"""Confidence calibration: make "80%" mean "right about 80% of the time".

Method: **temperature scaling** (Guo et al., 2017) on the category distribution of a vision model,
``p_i' = p_i ** (1 / T) / sum_j p_j ** (1 / T)``. T > 1 flattens an over-confident model, T < 1 sharpens an
under-confident one; the ranking (and therefore accuracy) never changes. T is fitted by minimising the negative
log-likelihood on a labelled *calibration* split that is never used for reporting accuracy
(``scripts/evaluate_vision.py --fit-calibration``).

Fitted values live in ``ml_models/vision/calibration.json``::

    {"models": {"clip-regions-1.0:clip-ViT-B-32": {"method": "temperature", "temperature": 1.7,
                 "fitted_on": 70, "ece_before": 0.21, "ece_after": 0.06, "fitted_at": "..."}}}

A model version without an entry is used uncalibrated (and reported as such). The demo heuristics are only
calibrated when ``VISION_CALIBRATE_DEMO=on``: calibrated on real photos they are honest but almost never
confident, which is correct for real use and is why Demo AI Mode relies on the text and on human review.

ECE (expected calibration error) = sum over 10 confidence bins of ``|accuracy - mean confidence| * share``.
"""
from __future__ import annotations

import json
import math
import os
import threading
from pathlib import Path

from ai import config as ai_config

CALIBRATION_FILE = Path(ai_config.MODEL_PATH) / "vision" / "calibration.json"
_lock = threading.Lock()
_cache: dict = {"mtime": None, "data": {}}


def _path() -> Path:
    override = os.environ.get("VISION_CALIBRATION_FILE")
    return Path(override) if override else CALIBRATION_FILE


def load_table() -> dict:
    path = _path()
    try:
        mtime = path.stat().st_mtime
    except OSError:
        return {}
    with _lock:
        if _cache["mtime"] != (str(path), mtime):
            try:
                _cache["data"] = json.loads(path.read_text(encoding="utf-8")).get("models", {})
            except (OSError, ValueError):
                _cache["data"] = {}
            _cache["mtime"] = (str(path), mtime)
        return _cache["data"]


def entry_for(model_version: str, *, is_demo: bool = False) -> dict | None:
    if is_demo and str(os.environ.get("VISION_CALIBRATE_DEMO", "off")).lower() not in ("1", "on", "true", "yes"):
        return None
    entry = load_table().get(model_version)
    return entry if isinstance(entry, dict) and entry.get("method") == "temperature" else None


def apply_temperature(probs: dict, temperature: float) -> dict:
    if not probs or temperature <= 0 or abs(temperature - 1.0) < 1e-9:
        return dict(probs)
    logs = {k: math.log(max(float(v), 1e-12)) / temperature for k, v in probs.items()}
    top = max(logs.values())
    exp = {k: math.exp(v - top) for k, v in logs.items()}
    total = sum(exp.values())
    return {k: v / total for k, v in exp.items()}


def calibrate(probs: dict, model_version: str, *, is_demo: bool = False) -> tuple[dict, dict | None]:
    """``(calibrated_probs, info)``; ``info`` is None when the model has no calibration entry."""
    entry = entry_for(model_version, is_demo=is_demo)
    if entry is None:
        return dict(probs), None
    temperature = float(entry["temperature"])
    return apply_temperature(probs, temperature), {"method": "temperature", "temperature": temperature,
                                                    "fitted_on": entry.get("fitted_on")}


# ------------------------------------------------------------------------------------------------------
# Fitting / measuring (used by scripts/evaluate_vision.py)
# ------------------------------------------------------------------------------------------------------
def nll(samples, temperature: float) -> float:
    """Mean negative log-likelihood of the true labels; ``samples`` = [(probs, true_label)]."""
    total = 0.0
    for probs, label in samples:
        p = apply_temperature(probs, temperature).get(label, 0.0)
        total -= math.log(max(p, 1e-12))
    return total / max(len(samples), 1)


def fit_temperature(samples, lo: float = 0.25, hi: float = 8.0, steps: int = 200) -> float:
    """Grid search on a log scale (robust, no optimiser dependency)."""
    best_t, best = 1.0, float("inf")
    for i in range(steps + 1):
        t = math.exp(math.log(lo) + (math.log(hi) - math.log(lo)) * i / steps)
        value = nll(samples, t)
        if value < best:
            best_t, best = t, value
    return round(best_t, 4)


def expected_calibration_error(pairs, bins: int = 10) -> float:
    """``pairs`` = [(confidence, correct)]."""
    if not pairs:
        return 0.0
    total = len(pairs)
    error = 0.0
    for b in range(bins):
        lo, hi = b / bins, (b + 1) / bins
        bucket = [(c, ok) for c, ok in pairs if (lo < c <= hi) or (b == 0 and c == 0)]
        if not bucket:
            continue
        accuracy = sum(1 for _, ok in bucket if ok) / len(bucket)
        confidence = sum(c for c, _ in bucket) / len(bucket)
        error += abs(accuracy - confidence) * len(bucket) / total
    return round(error, 4)


def save_entry(model_version: str, entry: dict) -> Path:
    path = _path()
    path.parent.mkdir(parents=True, exist_ok=True)
    data = {"models": {}}
    if path.is_file():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except ValueError:
            data = {"models": {}}
    data.setdefault("models", {})[model_version] = entry
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    with _lock:
        _cache["mtime"] = None
    return path
