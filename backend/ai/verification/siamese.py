"""Learned before / after similarity: a small Siamese convolutional network (PyTorch).

Architecture
    Both region-of-interest crops (before, aligned after; ``CROP`` x ``CROP`` grey, standardised) pass through the
    *same* encoder - 3 x (conv 3x3 -> batch norm -> ReLU -> max-pool) with 16 / 32 / 64 channels, global average
    pooling -> 64-d embedding. The head sees ``[|e_b - e_a|, e_b * e_a]`` (128 values) -> dense 32 -> ReLU ->
    dense 1 -> sigmoid = P(the region was repaired). Trained with binary cross-entropy
    (``scripts/train_verification_siamese.py``).

Labelled pairs
    The only labelled before / after pairs in the project are the 90 procedurally generated scenes in
    ``sample_data/images`` (each with a repaired ``after`` and an ``unchanged`` re-shot). A network trained on them
    learns that generator, not real repairs, so its artefact is saved with ``deployable = False`` unless it was
    trained and tested on at least ``MIN_REAL_PAIRS`` real labelled pairs.

Use (``VERIFICATION_LEARNED``): ``auto`` (default) - only a deployable model is used; ``on`` - any trained model
(experimental, reported as such); ``off`` - never. The learned value is one piece of evidence; it never decides
on its own.
"""
from __future__ import annotations

import json
import logging
import os
from pathlib import Path

import cv2
import numpy as np

from ai.common import get_or_load
from ai.config import MODEL_PATH

logger = logging.getLogger("ai.verification")

CROP = 96
MIN_REAL_PAIRS = 100
VERSION = "siamese-cnn-1.0"


def model_dir() -> Path:
    return MODEL_PATH / "verification"


def mode():
    value = str(os.environ.get("VERIFICATION_LEARNED") or "auto").strip().lower()
    return value if value in ("auto", "on", "off") else "auto"


def crop_pair(before, after_aligned, box):
    """Standardised grey ``CROP`` x ``CROP`` crops of the same normalised ``box`` in both photos -> (2, C, C)."""
    h, w = before.shape[:2]
    x1, y1, x2, y2 = (float(v) for v in (box or [0, 0, 1, 1])[:4])
    pad_x, pad_y = 0.1 * (x2 - x1), 0.1 * (y2 - y1)
    c1, c2 = int(max(0, (x1 - pad_x) * w)), int(min(w, np.ceil((x2 + pad_x) * w)))
    r1, r2 = int(max(0, (y1 - pad_y) * h)), int(min(h, np.ceil((y2 + pad_y) * h)))
    if c2 - c1 < 4 or r2 - r1 < 4:
        c1, r1, c2, r2 = 0, 0, w, h
    out = []
    for img in (before, after_aligned):
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if img.ndim == 3 else img
        crop = cv2.resize(gray[r1:r2, c1:c2], (CROP, CROP), interpolation=cv2.INTER_AREA).astype(np.float32)
        out.append((crop - crop.mean()) / (crop.std() + 1e-3))
    return np.stack(out)


def build_network():
    import torch.nn as nn

    class Siamese(nn.Module):
        def __init__(self):
            super().__init__()
            layers, channels = [], 1
            for width in (16, 32, 64):
                layers += [nn.Conv2d(channels, width, 3, padding=1), nn.BatchNorm2d(width), nn.ReLU(), nn.MaxPool2d(2)]
                channels = width
            self.encoder = nn.Sequential(*layers, nn.AdaptiveAvgPool2d(1), nn.Flatten())
            self.head = nn.Sequential(nn.Linear(128, 32), nn.ReLU(), nn.Linear(32, 1))

        def forward(self, pair):            # pair: (n, 2, C, C)
            before = self.encoder(pair[:, :1])
            after = self.encoder(pair[:, 1:])
            import torch

            return self.head(torch.cat([(before - after).abs(), before * after], dim=1)).squeeze(1)

    return Siamese()


def save(network, meta, directory=None):
    import torch

    directory = Path(directory or model_dir())
    directory.mkdir(parents=True, exist_ok=True)
    torch.save(network.state_dict(), directory / "siamese.pt")
    (directory / "siamese_meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")


def read_meta(directory=None):
    try:
        return json.loads((Path(directory or model_dir()) / "siamese_meta.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def load(directory=None):
    """``(network | None, meta | None)`` - cached per process and artefact version."""
    directory = Path(directory or model_dir())
    weights = directory / "siamese.pt"
    meta = read_meta(directory)
    if meta is None or not weights.exists():
        return None, None

    def _load():
        try:
            import torch

            network = build_network()
            network.load_state_dict(torch.load(weights, map_location="cpu", weights_only=True))
            network.eval()
            return network
        except Exception as exc:
            logger.warning("Siamese verification model could not be loaded: %s", exc)
            return None

    return get_or_load(f"verification.siamese::{weights}::{weights.stat().st_mtime_ns}", _load), meta


def predict_pairs(network, pairs):
    import torch

    with torch.no_grad():
        return torch.sigmoid(network(torch.from_numpy(np.asarray(pairs, dtype=np.float32)))).numpy()


def learned_similarity(before, after_aligned, box):
    """``{"used", "repair_probability", "note", "version"}`` for the verifier (never raises)."""
    selected = mode()
    if selected == "off":
        return {"used": False, "repair_probability": None, "note": "learned similarity disabled", "version": None}
    network, meta = load()
    if network is None:
        return {"used": False, "repair_probability": None, "version": None,
                "note": "no trained Siamese model (scripts/train_verification_siamese.py)"}
    deployable = bool(meta.get("deployable"))
    if selected == "auto" and not deployable:
        return {"used": False, "repair_probability": None, "version": meta.get("version"),
                "note": f"Siamese model not deployable: {meta.get('deployable_reason')}"}
    try:
        p = float(predict_pairs(network, [crop_pair(before, after_aligned, box)])[0])
    except Exception as exc:
        logger.warning("Siamese inference failed: %s", exc)
        return {"used": False, "repair_probability": None, "version": meta.get("version"),
                "note": f"Siamese inference failed ({type(exc).__name__})"}
    return {"used": True, "repair_probability": round(p, 4), "version": meta.get("version"),
            "note": None if deployable else "experimental: trained on synthetic pairs only"}
