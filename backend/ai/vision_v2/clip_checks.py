"""CLIP-based scene routing and per-object cross-checks (Vision V2).

Uses the CLIP ViT-B/32 encoder that the rest of the AI engine already loads (``ai.vision.model.load_clip_encoder``),
so no extra model is downloaded.

* :meth:`ClipChecker.domain_scores` - the **router's** scene view: the probability that the photo shows each civic
  domain, against a "no civic issue" null class. The whole photo and its four quadrants are scored, so a drain in
  one corner of a street photo still counts.
* :meth:`ClipChecker.verify_crops` - the **verification** view: each detected region is cropped and asked "which
  of this domain's objects (or a generic distractor) is this?". Agreement with the detector raises a finding to
  HIGH CONFIDENCE; disagreement sends it to review.

Probabilities are CLIP's own softmax outputs (logit scale 100); nothing here invents a confidence.
"""
from __future__ import annotations

import threading

import numpy as np

from ai.vision.preprocessing import bgr_to_pil, letterbox

from . import taxonomy

LOGIT_SCALE = 100.0
CROP_PAD = 0.15          # crop the box plus 15 % on each side: CLIP needs a little context
MIN_CROP_SIDE = 24       # smaller regions are too small to check; reported as "not checked"
CLIP_SIDE = 224


def _softmax(logits: np.ndarray) -> np.ndarray:
    logits = logits - logits.max(axis=-1, keepdims=True)
    exp = np.exp(logits)
    return exp / exp.sum(axis=-1, keepdims=True)


class ClipChecker:
    def __init__(self, encoder, version: str):
        self.encoder = encoder
        self.version = version
        self._lock = threading.Lock()
        self._text_cache: dict[str, np.ndarray] = {}

    # -------------------------------------------------------------------------------------------- encoding
    def _texts(self, texts: list[str]) -> np.ndarray:
        with self._lock:
            missing = [t for t in texts if t not in self._text_cache]
            if missing:
                vectors = self.encoder.encode(missing, convert_to_numpy=True, normalize_embeddings=True,
                                              show_progress_bar=False)
                self._text_cache.update(zip(missing, np.asarray(vectors, dtype=np.float32)))
            return np.stack([self._text_cache[t] for t in texts])

    def _class_matrix(self, groups: list[list[str]]) -> np.ndarray:
        rows = []
        for prompts in groups:
            mean = self._texts(prompts).mean(axis=0)
            rows.append(mean / (np.linalg.norm(mean) + 1e-12))
        return np.stack(rows)

    def _images(self, crops: list[np.ndarray]) -> np.ndarray:
        pils = [bgr_to_pil(letterbox(crop, CLIP_SIDE)[0]) for crop in crops]
        with self._lock:
            vectors = self.encoder.encode(pils, convert_to_numpy=True, normalize_embeddings=True,
                                          show_progress_bar=False, batch_size=16)
        return np.asarray(vectors, dtype=np.float32).reshape(len(crops), -1)

    # -------------------------------------------------------------------------------------------- routing
    def domain_scores(self, bgr: np.ndarray) -> dict:
        """``{"domains": {key: p}, "no_issue": p}``: max over the full photo and its quadrants."""
        h, w = bgr.shape[:2]
        crops = [bgr] + [bgr[y:y + h // 2 + h // 8, x:x + w // 2 + w // 8]
                         for y in (0, h - (h // 2 + h // 8)) for x in (0, w - (w // 2 + w // 8))]
        groups = [list(d.clip_prompts) for d in taxonomy.DOMAINS] + [list(taxonomy.NO_ISSUE_PROMPTS)]
        probs = _softmax(LOGIT_SCALE * self._images(crops) @ self._class_matrix(groups).T)
        full, quadrants = probs[0], probs[1:]
        # A quadrant only counts at 70 %: a detail seen in a corner is weaker evidence than the whole scene.
        combined = np.maximum(full, 0.7 * quadrants.max(axis=0))
        keys = [d.key for d in taxonomy.DOMAINS]
        return {"domains": {k: round(float(p), 4) for k, p in zip(keys, combined[:-1])},
                "no_issue": round(float(full[-1]), 4)}

    # -------------------------------------------------------------------------------------------- crops
    def verify_crops(self, bgr: np.ndarray, detections) -> list[dict | None]:
        """For each detection: ``{"probability", "top_key", "top_probability"}`` or None when the region is too small.

        Candidates are the objects of the detection's domain (one class each, all phrasings averaged) plus the
        generic distractors; ``probability`` is CLIP's probability for the detected object.
        """
        h, w = bgr.shape[:2]
        crops, owners = [], []
        for index, det in enumerate(detections):
            x1, y1, x2, y2 = det.box
            if min(x2 - x1, y2 - y1) < MIN_CROP_SIDE:
                continue
            px, py = (x2 - x1) * CROP_PAD, (y2 - y1) * CROP_PAD
            cx1, cy1 = int(max(0, x1 - px)), int(max(0, y1 - py))
            cx2, cy2 = int(min(w, x2 + px)), int(min(h, y2 + py))
            if cx2 - cx1 < MIN_CROP_SIDE or cy2 - cy1 < MIN_CROP_SIDE:
                continue
            crops.append(bgr[cy1:cy2, cx1:cx2])
            owners.append(index)
        results: list[dict | None] = [None] * len(detections)
        if not crops:
            return results
        vectors = self._images(crops)
        for vector, index in zip(vectors, owners):
            det = detections[index]
            domain = taxonomy.DOMAIN_BY_KEY[taxonomy.OBJECTS[det.key].domain]
            candidates = [obj.key for obj in domain.objects]
            groups = [[f"a photo of a {p}" for p in taxonomy.OBJECTS[k].prompts] for k in candidates]
            groups += [[d] for d in taxonomy.CROP_DISTRACTORS]
            probs = _softmax(LOGIT_SCALE * (self._class_matrix(groups) @ vector))
            top = int(np.argmax(probs))
            top_key = candidates[top] if top < len(candidates) else "distractor"
            results[index] = {"probability": round(float(probs[candidates.index(det.key)]), 4),
                              "top_key": top_key, "top_probability": round(float(probs[top]), 4)}
        return results


def load_clip_checker() -> ClipChecker:
    """The shared CLIP encoder wrapped for V2 (raises ModelUnavailableError like the rest of the engine)."""
    from ai import config as ai_config
    from ai.common import get_or_load
    from ai.vision.model import load_clip_encoder

    encoder = load_clip_encoder()
    return get_or_load(f"vision_v2.clip:{ai_config.CLIP_MODEL}", lambda: ClipChecker(encoder, ai_config.CLIP_MODEL))
