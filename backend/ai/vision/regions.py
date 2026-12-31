"""Region-based, multi-label CLIP analysis (production vision technique).

Why: classifying the *whole* photo with one label lets the largest object win. A road with potholes and an
intact electric pole in the background then looks "electrical". Here the photo is examined region by region and
every region is asked two questions: *which defect is this?* and *is it a defect at all, or just an intact
object?*

Steps for one photo:

1. **Crops**: the full image plus a 3 x 3 grid of overlapping tiles (each half the width and height, stride one
   quarter), so a small pothole in a corner fills a good part of at least one tile. Optional test-time
   augmentation adds the horizontally flipped full image.
2. **One CLIP batch**: every crop is embedded once (letterboxed so nothing is cut off).
3. **Prompts**: each defect label (:mod:`ai.vision.defects`) and each non-defect context object ("an upright
   intact electric pole", "a normal city street", "parked cars" ...) is the normalised mean of its prompt
   embeddings. Softmax over defects + context per crop: context mass means "no defect here".
4. **Contrast gate**: a defect with an easily confused intact counterpart (fallen pole vs intact pole) is
   credited only to the extent that CLIP prefers it in a two-way comparison with that counterpart:
   ``p(defect) * sigmoid(s_defect - s_counterpart) ** gamma``.
5. **Category distribution**: per-crop category mass (sum of its defect labels), averaged with centrality
   weights (the full image and the lower-centre tiles count most: civic defects are on the ground in front of
   the camera). "other" receives the remaining (no-defect) mass.
6. **Detections**: every crop where a defect label reaches ``REGION_MIN_CONFIDENCE`` becomes a region (box =
   that crop, refined to its most salient part); per-category NMS. With the trained check
   (:mod:`ai.vision.region_check`) the crop must also look like photos of that damage and not like the same thing in
   good order, which is what keeps clean asphalt and closed covers unmarked. Crops dominated by a context object become
   ``scene_objects``. These are what makes the result multi-label (pothole AND transformer in one photo).

Measured on the 134 real photos (deterministic even/odd split; design choices made on the even half only):
see ``sample_data/vision_eval_real_regions.json`` and ``docs/VISION_REAL_WORLD.md``.
"""
from __future__ import annotations

import logging
import threading

import numpy as np

from . import adapter as adapter_mod
from . import region_check as check_mod
from . import config as vcfg
from . import postprocessing as post
from .defects import CONTEXT_NAMES, CONTEXT_OBJECTS, DEFECT_COUNTERPARTS, DEFECTS
from .preprocessing import bgr_to_pil, letterbox

logger = logging.getLogger(__name__)

REGION_MODEL_VERSION = "clip-regions-1.1"
#: Tile layout: 3 x 3 tiles of TILE_FRACTION x TILE_FRACTION of the image, origin step (1 - f) / 2.
TILE_GRID = 3
TILE_FRACTION = 0.5
#: Crop weights for the category distribution: [full] + tiles row by row (top row = sky / background).
CROP_WEIGHTS = (2.0, 0.5, 0.75, 0.5, 1.0, 1.5, 1.0, 0.75, 1.0, 0.75)
#: Centrality used by the primary-issue score: the lower-centre of the frame is where the reported defect is.
CROP_CENTRALITY = (1.0, 0.7, 0.8, 0.7, 0.85, 1.0, 0.85, 0.8, 0.9, 0.8)
CONTRAST_GAMMA = 0.5
#: A crop's gated defect probability must reach this to be reported as a region.
REGION_MIN_CONFIDENCE = 0.25
#: A context object must dominate a crop this much to be listed in scene_objects.
CONTEXT_MIN_CONFIDENCE = 0.35
LOGIT_SCALE = vcfg.CLIP_LOGIT_SCALE


def crop_boxes(width: int, height: int) -> list[tuple[str, list[int]]]:
    """``[(name, [x1, y1, x2, y2])]``: the full image, then the overlapping tiles row by row."""
    boxes = [("full", [0, 0, width, height])]
    tw, th = int(round(width * TILE_FRACTION)), int(round(height * TILE_FRACTION))
    step_x = (width - tw) / (TILE_GRID - 1)
    step_y = (height - th) / (TILE_GRID - 1)
    for r in range(TILE_GRID):
        for c in range(TILE_GRID):
            x1, y1 = int(round(c * step_x)), int(round(r * step_y))
            boxes.append((f"tile_{r}{c}", [x1, y1, x1 + tw, y1 + th]))
    return boxes


TILE_NAMES = {"tile_00": "top-left", "tile_01": "top", "tile_02": "top-right", "tile_10": "left",
              "tile_11": "centre", "tile_12": "right", "tile_20": "bottom-left", "tile_21": "bottom",
              "tile_22": "bottom-right", "full": "whole photo"}


def _softmax(x: np.ndarray) -> np.ndarray:
    x = x - x.max(axis=-1, keepdims=True)
    e = np.exp(x)
    return e / e.sum(axis=-1, keepdims=True)


def gated_scores(crops, text, labels, is_context):
    """``(gated, probs)``, both crops x labels: the text comparison with and without the contrast gate."""
    sims = LOGIT_SCALE * (crops @ text.T)
    probs = _softmax(sims)
    index = {label: i for i, label in enumerate(labels)}
    gated = np.zeros((len(crops), len(labels)), dtype=np.float64)
    for i, ctx in enumerate(is_context):
        if ctx:
            continue
        gate = 1.0
        counterpart = DEFECT_COUNTERPARTS.get(labels[i])
        if counterpart in index:   # a context object or another defect (major flooding vs waterlogging)
            diff = np.clip(sims[:, i] - sims[:, index[counterpart]], -60.0, 60.0)
            gate = (1.0 / (1.0 + np.exp(-diff))) ** CONTRAST_GAMMA
        gated[:, i] = probs[:, i] * gate
    return gated, probs


class RegionAnalyzer:
    """Holds the CLIP encoder and the cached prompt embeddings; ``analyze`` is thread-safe."""

    def __init__(self, encoder):
        self.encoder = encoder
        self._text_cache: dict[str, np.ndarray] = {}
        self._lock = threading.Lock()

    # -- prompts -----------------------------------------------------------------------------------------
    def label_table(self, categories=None, custom_prompts=None):
        """``(labels, label_category, is_context, prompts)`` for the defects, admin categories and context."""
        labels, cats, context, prompts = [], [], [], []
        for d in DEFECTS.values():
            labels.append(d.label); cats.append(d.category); context.append(False); prompts.append(list(d.prompts))
        known = {d.category for d in DEFECTS.values()} | {vcfg.FALLBACK_CLASS}
        for category in categories or []:   # admin-defined categories get their own label from their prompts
            slug = post.normalize_label(category.get("slug", "")) if isinstance(category, dict) else ""
            if not slug or slug in known or not custom_prompts or slug not in custom_prompts:
                continue
            labels.append(f"category:{slug}"); cats.append(slug); context.append(False)
            prompts.append(list(custom_prompts[slug]))
            known.add(slug)
        for key, texts in CONTEXT_OBJECTS.items():
            labels.append(key); cats.append(None); context.append(True); prompts.append(list(texts))
        return labels, cats, context, prompts

    def _encode_texts(self, texts: list[str]) -> np.ndarray:
        with self._lock:
            missing = [t for t in dict.fromkeys(texts) if t not in self._text_cache]
            if missing:
                vectors = self.encoder.encode(missing, convert_to_numpy=True, normalize_embeddings=True,
                                              show_progress_bar=False)
                self._text_cache.update(zip(missing, np.asarray(vectors, dtype=np.float32)))
            return np.stack([self._text_cache[t] for t in texts])

    def text_matrix(self, prompt_lists) -> np.ndarray:
        rows = []
        for texts in prompt_lists:
            mean = self._encode_texts(texts).mean(axis=0)
            rows.append(mean / (np.linalg.norm(mean) + 1e-12))
        return np.stack(rows)

    # -- images ------------------------------------------------------------------------------------------
    def embed_crops(self, img: np.ndarray, tta: bool = False):
        h, w = img.shape[:2]
        boxes = crop_boxes(w, h)
        pils = []
        for _, (x1, y1, x2, y2) in boxes:
            square, _, _ = letterbox(img[y1:y2, x1:x2], vcfg.CLIP_INPUT_SIDE)
            pils.append(bgr_to_pil(square))
        if tta:
            square, _, _ = letterbox(img[:, ::-1].copy(), vcfg.CLIP_INPUT_SIDE)
            pils.append(bgr_to_pil(square))
        vectors = np.asarray(self.encoder.encode(pils, convert_to_numpy=True, normalize_embeddings=True,
                                                 show_progress_bar=False), dtype=np.float32)
        vectors = vectors.reshape(len(pils), -1)
        if tta:   # average the full image with its mirror image, then re-normalise
            full = vectors[0] + vectors[-1]
            vectors = vectors[:-1].copy()
            vectors[0] = full / (np.linalg.norm(full) + 1e-12)
        return boxes, vectors

    # -- analysis ----------------------------------------------------------------------------------------
    def analyze(self, img: np.ndarray, *, categories=None, custom_prompts=None, tta: bool = False,
                embedded=None) -> dict:
        """``embedded``: the ``embed_crops`` result of this photo when the caller already has it (training)."""
        labels, label_cats, is_context, prompts = self.label_table(categories, custom_prompts)
        text = self.text_matrix(prompts)
        boxes, crops = embedded if embedded is not None else self.embed_crops(img, tta=tta)
        gated, probs = gated_scores(crops, text, labels, is_context)
        defect_idx = [i for i, ctx in enumerate(is_context) if not ctx]

        category_order = list(dict.fromkeys(c for c in label_cats if c))
        if vcfg.FALLBACK_CLASS not in category_order:
            category_order.append(vcfg.FALLBACK_CLASS)
        per_crop = np.zeros((len(boxes), len(category_order)))
        for i in defect_idx:
            per_crop[:, category_order.index(label_cats[i])] += gated[:, i]
        other = category_order.index(vcfg.FALLBACK_CLASS)
        per_crop[:, other] += np.clip(1.0 - per_crop.sum(axis=1), 0.0, None)
        weights = np.asarray(CROP_WEIGHTS[: len(boxes)], dtype=np.float64)
        distribution = (per_crop * weights[:, None]).sum(axis=0) / weights.sum()
        distribution = distribution / distribution.sum()
        label_probs = {c: float(distribution[k]) for k, c in enumerate(category_order)}
        zero_shot = dict(label_probs)
        learned = None
        trained = adapter_mod.load()
        if trained is not None:   # few-shot adapter learned from labelled photos (ai/vision/adapter.py)
            try:
                label_probs, learned = trained.blend(label_probs, crops)
            except ValueError as exc:
                logger.warning("Vision adapter skipped: %s", exc)

        h, w = img.shape[:2]
        confidence, check = self.region_confidence(gated, crops, defect_idx, label_cats, label_probs,
                                                   check_mod.load())
        regions = []
        for crop_i, (name, box) in enumerate(boxes):
            for i in defect_idx:
                conf = float(confidence[crop_i, i])
                if conf < REGION_MIN_CONFIDENCE:
                    continue
                regions.append({"label": label_cats[i], "defect": labels[i], "confidence": conf,
                                "label_confidence": float(gated[crop_i, i]),
                                "box": _refine(img, box) if name != "full" else _refine(img, box, whole=True),
                                "crop": name, "centrality": CROP_CENTRALITY[crop_i]})
        exact = {}   # how clearly the text comparison sees exactly this defect anywhere (decides about emergencies)
        for r in regions:
            exact[r["defect"]] = max(exact.get(r["defect"], 0.0), r["label_confidence"])
        regions = [{**r, "label_confidence": exact[r["defect"]]} for r in _nms_by_label(regions)]
        scene_objects = []
        for crop_i, (name, box) in enumerate(boxes):
            row = probs[crop_i]
            best = max((i for i, ctx in enumerate(is_context) if ctx), key=lambda i: row[i])
            if row[best] >= CONTEXT_MIN_CONFIDENCE and labels[best] not in ("sky", "normal_road"):
                scene_objects.append({"label": labels[best], "name": CONTEXT_NAMES.get(labels[best], labels[best]),
                                      "confidence": float(row[best]), "box": [float(v) for v in box],
                                      "crop": name})
        scene_objects = _nms_by_label(scene_objects, iou=0.3)

        label_scores = {labels[i]: round(float(confidence[:, i].max()), 4) for i in defect_idx}
        context_scores = {labels[i]: round(float(probs[:, i].max()), 4) for i, ctx in enumerate(is_context) if ctx}
        evidence = {}
        for category in category_order:
            hits = [r for r in regions if r["label"] == category]
            if hits:
                best = max(hits, key=lambda r: r["confidence"])
                defect = DEFECTS.get(best["defect"])
                what = defect.name if defect else category.replace("_", " ")
                evidence[category] = (f"CLIP found {what} in the {TILE_NAMES.get(best['crop'], 'photo')} "
                                      f"region ({best['confidence']:.0%}) after comparing every region with "
                                      + ("photos of damaged and undamaged places" if check else "intact-object prompts"))
        evidence["*"] = ("no region looked more like a defect than like intact street objects "
                         "(pole, road, vehicles, trees, buildings)")
        learned_info = None
        if learned is not None:
            learned_info = {"version": adapter_mod.ADAPTER_VERSION, "alpha": trained.alpha,
                            "trained_on": trained.meta.get("trained_on"),
                            "zero_shot_top": max(zero_shot, key=zero_shot.get),
                            "learned_top": max(learned, key=learned.get),
                            "learned_probs": {k: round(v, 4) for k, v in learned.items()},
                            "zero_shot_probs": {k: round(v, 4) for k, v in zero_shot.items()}}
        return {"label_probs": label_probs, "adapter": learned_info, "regions": regions, "scene_objects": scene_objects,
                "label_scores": label_scores, "context_scores": context_scores, "evidence": evidence,
                "crops": len(boxes), "tta": bool(tta), "size": (w, h),
                "region_check": check_mod.CHECK_VERSION if check else None}

    @staticmethod
    def region_confidence(gated, crops, defect_idx, label_cats, photo_probs, check):
        """``(confidence per crop and label, check used or None)``: the text comparison, corrected by the trained check.

        Of a checked category only its best label per crop is kept, from ``MIN_CONFIDENCE`` on. When the whole photo was
        judged to show this category, the text comparison alone is enough for a mark, and the best crop is always kept (from
        ``REGION_MIN_CONFIDENCE`` on): the check must not hide the place of a recognised, possibly dangerous problem.
        """
        if check is None:
            return gated, None
        try:
            learned = check.predict(crops)
        except ValueError as exc:
            logger.warning("Region check skipped: %s", exc)
            return gated, None
        top = max(photo_probs, key=photo_probs.get)
        confidence = gated.copy()
        for category in dict.fromkeys(label_cats[i] for i in defect_idx):
            if not check.knows(category):
                continue
            columns = [i for i in defect_idx if label_cats[i] == category]
            text = gated[:, columns]
            conf = check.confidence(category, learned, text.max(axis=1), photo_probs)
            if category == top:
                conf = np.maximum(conf, text.max(axis=1))
            shown = conf >= check_mod.MIN_CONFIDENCE
            if category == top and not shown.any():
                shown[int(conf.argmax())] = True
            confidence[:, columns] = 0.0
            for crop_i in np.flatnonzero(shown):
                confidence[crop_i, columns[int(text[crop_i].argmax())]] = conf[crop_i]
        return confidence, check


def _refine(img: np.ndarray, box, whole: bool = False):
    """Shrink a crop box to its most salient part (CLIP does not localise; the result stays approximate)."""
    x1, y1, x2, y2 = (int(v) for v in box)
    inner = post.salient_region_box(img[y1:y2, x1:x2])
    if not inner:
        return [float(x1), float(y1), float(x2), float(y2)]
    ix1, iy1, ix2, iy2 = inner
    refined = [x1 + ix1, y1 + iy1, x1 + ix2, y1 + iy2]
    if whole:
        return [float(v) for v in refined]
    # keep at least half of the tile so the box still contains what CLIP saw
    if (refined[2] - refined[0]) * (refined[3] - refined[1]) < 0.25 * (x2 - x1) * (y2 - y1):
        return [float(x1), float(y1), float(x2), float(y2)]
    return [float(v) for v in refined]


def _nms_by_label(items, iou: float = vcfg.NMS_IOU_THRESHOLD):
    kept = []
    for label in dict.fromkeys(i["label"] for i in items):
        group = [i for i in items if i["label"] == label]
        kept += [group[k] for k in post.nms([g["box"] for g in group], [g["confidence"] for g in group], iou)]
    return sorted(kept, key=lambda i: -i["confidence"])
