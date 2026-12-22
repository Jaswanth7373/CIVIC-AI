"""Detectors of the Vision Intelligence Engine V2.

Two kinds, one output format (a list of :class:`RawDetection`):

* :class:`OpenVocabDetector` - Ultralytics **YOLOE-26** (open-vocabulary detection + instance segmentation).
  It is given every phrasing in the taxonomy (``taxonomy.vocabulary()``) as text classes, so one forward pass
  looks for all 12 domains at once; each phrasing maps back to its object key. The text embeddings are computed
  once (``manage.py vision_v2_setup``) and loaded from ``vocab_embeddings.pt``, so the 242 MB text encoder is
  never loaded while serving.
* :class:`DomainDetector` - a YOLO26 model *trained* for one domain (``ml_models/vision_v2/domains/<domain>.pt``,
  from the notebooks in ``scripts/vision_v2/``). Only run when the router selects its domain. Its class names
  are mapped onto taxonomy keys (``<domain>.labels.json`` or the key / short name itself).

Large photos are additionally analysed in 2 x 2 overlapping tiles (:func:`tiles_for`), and duplicates from
phrasings, tiles and models are merged by :func:`merge_detections`.
"""
from __future__ import annotations

import json
import logging
import threading
from dataclasses import dataclass, field
from pathlib import Path

import cv2
import numpy as np

from ai.common import get_or_load, set_status
from ai.exceptions import ModelUnavailableError

from . import config as cfg
from . import taxonomy

logger = logging.getLogger("ai.vision_v2")
STATUS_OPEN_VOCAB = "vision_v2_open_vocab"


@dataclass
class RawDetection:
    key: str                                  # taxonomy object key
    confidence: float                         # detector score 0-1, as returned by the model
    box: tuple[float, float, float, float]    # x1, y1, x2, y2 in pixels of the analysed image
    polygon: list | None = None               # [[x, y], ...] in the same pixels, when the model segments
    source: str = ""                          # model id
    phrase: str = ""                          # the text prompt (open vocabulary) or class name (trained)
    alternatives: list = field(default_factory=list)   # weaker labels on the same region [{key, confidence, source}]
    sources: list = field(default_factory=list)        # every model that found this object

    @property
    def area(self) -> float:
        if self.polygon is not None and len(self.polygon) >= 3:
            return float(cv2.contourArea(np.asarray(self.polygon, dtype=np.float32)))
        x1, y1, x2, y2 = self.box
        return max(0.0, x2 - x1) * max(0.0, y2 - y1)


# ------------------------------------------------------------------------------------------------ geometry
def iou(a, b) -> float:
    ix1, iy1, ix2, iy2 = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
    inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / union if union > 0 else 0.0


def tiles_for(width: int, height: int, overlap: float = cfg.TILE_OVERLAP):
    """Four overlapping tiles ``(x0, y0, x1, y1)`` covering the image (2 x 2 grid)."""
    tw, th = int(width * (0.5 + overlap / 2)), int(height * (0.5 + overlap / 2))
    return [(x, y, x + tw, y + th) for y in (0, height - th) for x in (0, width - tw)]


def merge_detections(detections: list[RawDetection]) -> list[RawDetection]:
    """Merge duplicates: same key and IoU >= DUPLICATE_IOU -> one object (highest score kept, sources joined);
    different keys of the same kind on nearly the same region (IoU >= CONFLICT_IOU) -> the weaker label becomes an
    ``alternative`` of the stronger one, so an object is never counted twice under two names."""
    ordered = sorted(detections, key=lambda d: d.confidence, reverse=True)
    kept: list[RawDetection] = []
    for det in ordered:
        det.sources = det.sources or [det.source]
        merged = False
        for other in kept:
            overlap = iou(det.box, other.box)
            if det.key == other.key and overlap >= cfg.DUPLICATE_IOU:
                for source in det.sources:
                    if source not in other.sources:
                        other.sources.append(source)
                if other.polygon is None and det.polygon is not None:
                    other.polygon = det.polygon
                merged = True
                break
            same_kind = taxonomy.OBJECTS[det.key].kind == taxonomy.OBJECTS[other.key].kind
            if det.key != other.key and same_kind and overlap >= cfg.CONFLICT_IOU:
                if all(alt["key"] != det.key for alt in other.alternatives):
                    other.alternatives.append({"key": det.key, "confidence": round(det.confidence, 4),
                                               "source": det.source})
                merged = True
                break
        if not merged:
            kept.append(det)
    return kept[: cfg.MAX_OBJECTS]


def _results_to_detections(result, key_for_class, source, offset=(0, 0)) -> list[RawDetection]:
    out = []
    boxes = getattr(result, "boxes", None)
    if boxes is None or len(boxes) == 0:
        return out
    xyxy = boxes.xyxy.cpu().numpy() if hasattr(boxes.xyxy, "cpu") else np.asarray(boxes.xyxy)
    confs = boxes.conf.cpu().numpy() if hasattr(boxes.conf, "cpu") else np.asarray(boxes.conf)
    classes = boxes.cls.cpu().numpy() if hasattr(boxes.cls, "cpu") else np.asarray(boxes.cls)
    polygons = getattr(getattr(result, "masks", None), "xy", None)
    dx, dy = offset
    for index, (box, conf, cls) in enumerate(zip(xyxy, confs, classes)):
        mapped = key_for_class(int(cls))
        if mapped is None:
            continue
        key, phrase = mapped
        polygon = None
        if polygons is not None and index < len(polygons) and len(polygons[index]) >= 3:
            poly = np.asarray(polygons[index], dtype=np.float32)
            poly = cv2.approxPolyDP(poly.reshape(-1, 1, 2), 1.5, True).reshape(-1, 2)
            if len(poly) >= 3:
                polygon = [[round(float(x) + dx, 1), round(float(y) + dy, 1)] for x, y in poly]
        out.append(RawDetection(key=key, confidence=float(conf), source=source, phrase=phrase,
                                box=(float(box[0]) + dx, float(box[1]) + dy, float(box[2]) + dx, float(box[3]) + dy),
                                polygon=polygon))
    return out


class _UltralyticsDetector:
    """Shared predict-with-tiles logic. One Ultralytics model must not predict in parallel threads."""

    source = ""

    def __init__(self):
        self._lock = threading.Lock()

    def _key_for_class(self, index):  # pragma: no cover - implemented by subclasses
        raise NotImplementedError

    def predict(self, bgr: np.ndarray, *, tiled: bool | None = None, keys: set | None = None) -> list[RawDetection]:
        h, w = bgr.shape[:2]
        use_tiles = (max(h, w) > cfg.TILE_MIN_SIDE) if tiled is None else tiled
        crops = [((0, 0, w, h), bgr)]
        if use_tiles:
            crops += [((x0, y0, x1, y1), bgr[y0:y1, x0:x1]) for x0, y0, x1, y1 in tiles_for(w, h)]
        found = []
        with self._lock:
            for (x0, y0, _, _), crop in crops:
                result = self.model.predict(crop, imgsz=cfg.IMGSZ, conf=cfg.MIN_DETECTOR_CONFIDENCE,
                                            verbose=False, retina_masks=False)[0]
                found += _results_to_detections(result, self._key_for_class, self.source, offset=(x0, y0))
        if keys is not None:
            found = [det for det in found if det.key in keys]
        return found


class OpenVocabDetector(_UltralyticsDetector):
    def __init__(self, model, prompts: list[str], keys: list[str], weights_name: str):
        super().__init__()
        self.model = model
        self.prompts = prompts
        self.keys = keys
        self.source = Path(weights_name).stem  # e.g. "yoloe-26s-seg"

    def _key_for_class(self, index):
        if 0 <= index < len(self.keys):
            return self.keys[index], self.prompts[index]
        return None


class DomainDetector(_UltralyticsDetector):
    def __init__(self, model, domain: str, mapping: dict[str, str], version: str):
        super().__init__()
        self.model = model
        self.domain = domain
        self.mapping = mapping
        self.source = version
        self.names = dict(getattr(model, "names", {}) or {})

    def _key_for_class(self, index):
        name = self.names.get(index)
        key = self.mapping.get(name) if name is not None else None
        return (key, name) if key else None


# ------------------------------------------------------------------------------------------------ loading
def _ultralytics():
    try:
        import ultralytics  # noqa: F401  (lazy: imports torch)
    except ImportError as exc:
        raise ModelUnavailableError("Vision V2 needs the 'ultralytics' package (pip install -r "
                                    "requirements-ml.txt)") from exc
    return ultralytics


def weights_path() -> Path:
    path = Path(cfg.OPEN_VOCAB_WEIGHTS)
    return path if path.is_absolute() else cfg.MODEL_DIR / path


def vocabulary_signature(prompts: list[str]) -> str:
    import hashlib

    return hashlib.sha1(("\n".join(prompts) + "|" + weights_path().name).encode("utf-8")).hexdigest()[:12]


def open_vocab_status() -> tuple[str, str]:
    """``(status, detail)`` without loading anything: ready / missing weights / stale embeddings."""
    prompts, _ = taxonomy.vocabulary()
    if not weights_path().exists():
        return "missing", f"weights {weights_path().name} not found: run 'python manage.py vision_v2_setup'"
    if not cfg.EMBEDDINGS_FILE.exists():
        return "missing", "vocabulary embeddings not built: run 'python manage.py vision_v2_setup'"
    try:  # the small JSON sidecar, so a status check never imports torch
        stored = json.loads(cfg.EMBEDDINGS_FILE.with_suffix(".json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return "stale", "vocabulary embeddings have no signature file: run 'python manage.py vision_v2_setup'"
    if stored.get("signature") != vocabulary_signature(prompts):
        return "stale", "the taxonomy changed since the embeddings were built: run 'python manage.py vision_v2_setup'"
    return "ready", f"{len(prompts)} phrasings for {len(taxonomy.OBJECTS)} objects in {len(taxonomy.DOMAINS)} domains"


def build_embeddings(*, log=print) -> dict:
    """Compute and store the text embeddings of the whole vocabulary (downloads the text encoder if needed)."""
    _ultralytics()
    import os

    import torch
    from ultralytics import YOLOE

    prompts, keys = taxonomy.vocabulary()
    cfg.MODEL_DIR.mkdir(parents=True, exist_ok=True)
    previous = os.getcwd()
    os.chdir(cfg.MODEL_DIR)  # Ultralytics downloads the weights and the text encoder into the working directory
    try:
        model = YOLOE(weights_path().name if not Path(cfg.OPEN_VOCAB_WEIGHTS).is_absolute() else str(weights_path()))
        log(f"Encoding {len(prompts)} phrasings ...")
        pe = model.get_text_pe(prompts)
    finally:
        os.chdir(previous)
    payload = {"prompts": prompts, "keys": keys, "pe": pe.cpu(), "signature": vocabulary_signature(prompts),
               "weights": weights_path().name}
    torch.save(payload, cfg.EMBEDDINGS_FILE)
    cfg.EMBEDDINGS_FILE.with_suffix(".json").write_text(json.dumps(
        {"signature": payload["signature"], "weights": payload["weights"], "phrasings": len(prompts)}), encoding="utf-8")
    return {"phrasings": len(prompts), "objects": len(set(keys)), "file": str(cfg.EMBEDDINGS_FILE)}


def load_open_vocab() -> OpenVocabDetector:
    status, detail = open_vocab_status()
    if status != "ready":
        raise ModelUnavailableError(f"Vision V2 open-vocabulary detector: {detail}")
    _ultralytics()

    def _load():
        import torch
        from ultralytics import YOLOE

        stored = torch.load(cfg.EMBEDDINGS_FILE, map_location="cpu", weights_only=False)
        model = YOLOE(str(weights_path()))
        model.set_classes(stored["prompts"], stored["pe"])
        set_status(STATUS_OPEN_VOCAB, task="Vision V2: open-vocabulary detection and segmentation",
                   status="active", version=weights_path().stem, framework="Ultralytics YOLOE-26",
                   detail=detail)
        return OpenVocabDetector(model, list(stored["prompts"]), list(stored["keys"]), weights_path().name)

    return get_or_load(f"vision_v2.open_vocab:{weights_path()}", _load)


def _domain_mapping(domain: str, path: Path, names: dict) -> dict[str, str]:
    sidecar = path.with_suffix(".labels.json")
    mapping = {}
    if sidecar.exists():
        try:
            mapping = {str(k): str(v) for k, v in json.loads(sidecar.read_text(encoding="utf-8")).items()}
        except ValueError:
            logger.warning("Ignoring unreadable %s", sidecar)
    for name in names.values():
        if name in mapping:
            continue
        if name in taxonomy.OBJECTS:
            mapping[name] = name
        elif f"{domain}.{name}" in taxonomy.OBJECTS:
            mapping[name] = f"{domain}.{name}"
    return {name: key for name, key in mapping.items() if key in taxonomy.OBJECTS}


def trained_domain_models() -> dict[str, Path]:
    if not cfg.DOMAIN_MODEL_DIR.exists():
        return {}
    return {path.stem: path for path in sorted(cfg.DOMAIN_MODEL_DIR.glob("*.pt"))
            if path.stem in taxonomy.DOMAIN_BY_KEY}


def load_domain_detector(domain: str) -> DomainDetector | None:
    path = trained_domain_models().get(domain)
    if path is None:
        return None
    _ultralytics()

    def _load():
        from ultralytics import YOLO

        model = YOLO(str(path))
        mapping = _domain_mapping(domain, path, dict(model.names))
        if not mapping:
            raise ModelUnavailableError(f"{path.name}: none of its classes map onto the {domain} taxonomy")
        return DomainDetector(model, domain, mapping, f"{domain}:{path.stem}")

    try:
        return get_or_load(f"vision_v2.domain:{path}", _load)
    except ModelUnavailableError:
        raise
    except Exception as exc:
        raise ModelUnavailableError(f"could not load {path.name} ({exc.__class__.__name__}: {exc})") from exc
