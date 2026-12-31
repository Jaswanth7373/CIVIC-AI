"""Grounding DINO: find in the photo what the words name (image-text detection).

YOLO26 (:mod:`ai.vision.scene`) knows 80 fixed classes and sees the people, vehicles and animals around an issue.
CLIP (:mod:`ai.vision.regions`) decides the category but does not localise: its boxes are approximate tiles. This
module adds the missing part. **Grounding DINO** (Swin-T, ``IDEA-Research/grounding-dino-tiny``, Apache-2.0) reads a
photo *and* a phrase and returns the box the phrase refers to. It is asked for

* the **category** the complaint was given ("open manhole"), so the photo gets an exact box, and
* the **things the citizen wrote about** ("pole", "wire", "dustbin"), so the report shows which are in the photo.

Two rules come from the measurements (docs/VISION_GROUNDING.md):

* It never says *whether* the damage is there. Asked for the wrong category it answers almost as confidently as for the
  right one, so it only locates what the analysis already decided, and its score is not shown as a confidence.
* A described thing counts as found only when CLIP, looking at the located part alone, agrees.

It takes seconds on a CPU, so it runs as the background job ``complaint.ground`` after the complaint's own analysis,
never inside a request. The network runs in a helper process (:mod:`ai.vision.grounding_worker`) that ends after
``IDLE_SECONDS`` without work.

Switch: ``GROUNDING_DINO`` (read on every call)

    auto (default)  run when torch + transformers are installed and the weights are in the model cache; never downloads
    off             never run (the test suites use this)

``python scripts/setup_grounding_dino.py`` fetches the weights (690 MB) once.
"""
from __future__ import annotations

import importlib.util
import logging
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

import numpy as np

from ai import config as ai_config
from ai.common import set_status

from . import config as vcfg
from . import grounding_worker as worker
from . import postprocessing as post

logger = logging.getLogger("ai.vision.grounding")

MODEL_ID = "IDEA-Research/grounding-dino-tiny"
MODEL_REVISION = "a2bb814dd30d776dcf7e30523b00659f4f141c71"
MODEL_VERSION = "grounding-dino-tiny"
STATUS_NAME = "vision.grounding_dino"
TASK = "Image-text detection (finds what the category and the description name)"
IDLE_SECONDS = 180                    # end the helper process after this long without a photo
TIMEOUT_SECONDS = 240                 # give up on a photo (includes loading the network on a busy computer)
NMS_IOU = 0.5
CANDIDATES = 5                        # boxes per described thing that CLIP looks at
MAX_BOXES = 3
MAX_TEXT_PHRASES = 4
#: The best box of the category is always used (its score is low on cracks even when the box is right); further boxes
#: (a second pothole) need this score.
FURTHER_SCORE = 0.40
#: score * sqrt(CLIP agreement) from which a described thing counts as found; chosen on the even-numbered test photos.
CONFIRMED_SCORE = 0.20
CROP_MARGIN = 0.15

#: Category -> the phrase whose box is used, and a related one that is only added to the question. The related phrase
#: makes the box better (it gives context); choosing between the boxes of both made it worse.
CATEGORY_PHRASES = {
    "pothole": ("pothole", "hole in road"),
    "road_crack": ("crack in road", "broken road surface"),
    "garbage": ("garbage pile", "trash"),
    "drainage": ("flooded road", "dirty water"),
    "streetlight": ("street light", "electric pole"),
    "water_leak": ("water leak", "leaking pipe"),
    "open_manhole": ("open manhole", "hole in ground"),
    "fallen_tree": ("fallen tree", "broken tree branch"),
}

#: Visible things people write about -> the words (after ``ai.nlp`` normalisation) that mean them.
TEXT_PHRASES = {
    "garbage bin": {"dustbin", "bin"},
    "plastic bag": {"polythene", "bag"},
    "electric pole": {"pole"},
    "wire": {"wire", "cable"},
    "transformer": {"transformer"},
    "street light": {"streetlight", "lamp"},
    "manhole": {"manhole"},
    "drain": {"drain", "gutter", "sewer", "nala"},
    "pipe": {"pipe", "pipeline"},
    "tree": {"tree", "branch"},
    "bench": {"bench"},
    "bus shelter": {"shelter"},
}

#: What a located part could show instead; CLIP must prefer the phrase over all of these.
ALTERNATIVES = ("a road surface", "the sky with clouds", "grass and plants", "a building facade", "a car", "a person",
                "an animal", "muddy water", "a pile of garbage", "a hole in the ground", "a tree", "an electric pole",
                "a wire", "a fence", "a wall", "concrete ground")
#: Alternatives that are (nearly) the thing itself.
SAME_AS = {"tree": {"a tree", "grass and plants"}, "electric pole": {"an electric pole"},
           "wire": {"a wire", "an electric pole"}, "manhole": {"a hole in the ground"},
           "garbage bin": {"a pile of garbage"}, "plastic bag": {"a pile of garbage"},
           "street light": {"an electric pole"}, "transformer": {"an electric pole"},
           "drain": {"a hole in the ground", "muddy water"}}


# ------------------------------------------------------------------------------------------------ availability
def setting() -> str:
    return "off" if str(os.environ.get("GROUNDING_DINO") or "auto").strip().lower() in ("off", "false", "0", "no") \
        else "auto"


def snapshot() -> Path | None:
    """Folder of the downloaded model, or None (never downloads)."""
    folder = ai_config.HF_CACHE_DIR / f"models--{MODEL_ID.replace('/', '--')}" / "snapshots" / MODEL_REVISION
    needed = ("config.json", "model.safetensors", "tokenizer.json")
    return folder if all((folder / name).exists() for name in needed) else None


def unavailable_reason() -> tuple[str, str] | None:
    if setting() == "off":
        return "disabled", "GROUNDING_DINO=off"
    if any(importlib.util.find_spec(name) is None for name in ("torch", "transformers")):
        return "unavailable", "torch and transformers are not installed (pip install -r requirements-ml.txt)"
    if snapshot() is None:
        return "unavailable", "the weights are not downloaded - run scripts/setup_grounding_dino.py"
    return None


# ------------------------------------------------------------------------------------------------ the helper process
class _Helper:
    """``python -m ai.vision.grounding_worker`` and the pipe to it.

    The network runs in its own process because PyTorch keeps freed memory for itself: only the end of a process gives
    it back. It also keeps the web server safe when the computer runs out of memory.
    """

    def __init__(self):
        self.process = subprocess.Popen([sys.executable, "-m", "ai.vision.grounding_worker", str(snapshot())],
                                        cwd=str(ai_config.BACKEND_ROOT), stdin=subprocess.PIPE,
                                        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))

    def alive(self):
        return self.process.poll() is None

    def ask(self, img, phrases):
        watchdog = threading.Timer(TIMEOUT_SECONDS, self.process.kill)   # a stuck helper must not block the job queue
        watchdog.daemon = True
        watchdog.start()
        try:
            worker.send(self.process.stdin, img=img, phrases=np.array(phrases))
            answer = worker.receive(self.process.stdout)
        finally:
            watchdog.cancel()
        if answer is None:
            raise RuntimeError("the Grounding DINO process ended (out of memory or too slow)")
        if "error" in answer:
            raise RuntimeError(str(answer["error"]))
        return answer["scores"], answer["boxes"]

    def close(self):
        try:
            self.process.stdin.close()   # the helper ends when its input ends
            self.process.wait(timeout=10)
        except (OSError, subprocess.TimeoutExpired):
            self.process.kill()
            self.process.wait()
        self.process.stdout.close()


_lock = threading.Lock()          # one photo at a time: the network uses every CPU thread it gets
_helper: _Helper | None = None
_timer: threading.Timer | None = None


def release():
    """End the helper process (idle timer); the next photo starts it again, which takes some seconds."""
    global _helper
    with _lock:
        if _helper is not None:
            _helper.close()
            _helper = None


def _schedule_release():
    global _timer
    if _timer is not None:
        _timer.cancel()
    _timer = threading.Timer(IDLE_SECONDS, release)
    _timer.daemon = True
    _timer.start()


def _detect(img, phrases):
    global _helper
    with _lock:
        if _helper is None or not _helper.alive():
            _helper = _Helper()
        try:
            scores, boxes = _helper.ask(img, phrases)
        except Exception:
            _helper.process.kill()   # its pipe may hold half a message: start clean next time
            _helper.close()
            _helper = None
            raise
        set_status(STATUS_NAME, task=TASK, status="active", version=MODEL_VERSION, framework="transformers",
                   detail="Runs in the background after a complaint's analysis.")
    _schedule_release()
    return scores, boxes


# ------------------------------------------------------------------------------------------------ phrases
def phrases_from_text(text) -> list[str]:
    """Visible things a description names (any language ``ai.nlp`` normalises), in reading order."""
    from ai.nlp import preprocess

    words = preprocess(text or "")["normalized"].split()
    first = {phrase: min(words.index(w) for w in vocabulary if w in words)
             for phrase, vocabulary in TEXT_PHRASES.items() if any(w in words for w in vocabulary)}
    return sorted(first, key=first.get)[:MAX_TEXT_PHRASES]


def category_phrases(category, name="") -> tuple[str, ...]:
    """``(phrase, related phrase)``; an administrator's category uses its own name; () when nothing visible is named."""
    if category in CATEGORY_PHRASES:
        return CATEGORY_PHRASES[category]
    words = "".join(c if c.isalnum() else " " for c in str(name or "")).lower().split()
    return (" ".join(words),) if words and category not in ("", None, "other") else ()


def _clip_agreement(img, phrase, boxes) -> np.ndarray | None:
    """0..1 per box: how much CLIP prefers ``phrase`` for that part of the photo. None when CLIP is not available."""
    from .model import clip_status, load_clip_encoder
    from .preprocessing import bgr_to_pil, letterbox

    if clip_status()[0] not in ("loaded", "available"):
        return None
    encoder = load_clip_encoder()
    h, w = img.shape[:2]
    parts = []
    for x1, y1, x2, y2 in boxes:
        dx, dy = (x2 - x1) * CROP_MARGIN, (y2 - y1) * CROP_MARGIN
        left, top = int(max(0.0, x1 - dx) * w), int(max(0.0, y1 - dy) * h)
        right, bottom = int(np.ceil(min(1.0, x2 + dx) * w)), int(np.ceil(min(1.0, y2 + dy) * h))
        part = img[top:max(bottom, top + 4), left:max(right, left + 4)]
        parts.append(bgr_to_pil(letterbox(part, vcfg.CLIP_INPUT_SIDE)[0]))
    texts = [f"a photo of a {phrase}"] + [f"a photo of {a}" for a in ALTERNATIVES if a not in SAME_AS.get(phrase, ())]
    images, words = (np.asarray(encoder.encode(x, convert_to_numpy=True, normalize_embeddings=True,
                                               show_progress_bar=False), dtype=np.float32) for x in (parts, texts))
    logits = vcfg.CLIP_LOGIT_SCALE * (images @ words.T)
    odds = np.exp(logits - logits.max(axis=1, keepdims=True))
    return odds[:, 0] / odds.sum(axis=1)


# ------------------------------------------------------------------------------------------------ public API
def _skipped(status, reason):
    return {"status": status, "reason": reason, "model_version": MODEL_VERSION, "category": None, "objects": [],
            "mentioned": [], "processing_time_ms": 0}


def ground(img: np.ndarray, *, category=None, category_name="", text="") -> dict:
    """Locate the category and the things the description names. Never raises::

        {"status": "ok", "model_version": "grounding-dino-tiny", "category": "open_manhole",
         "objects": [{"label": "open manhole", "score": 0.46, "box": [x1, y1, x2, y2], "source": "category"}],
         "mentioned": [{"phrase": "electric pole", "found": True, "score": 0.41}],
         "processing_time_ms": 5400}

    Boxes are normalised to 0..1. ``score`` orders boxes; it does not say how likely it is that the thing is there.
    ``mentioned`` stays empty when CLIP is not installed, because nothing could confirm it.
    """
    blocked = unavailable_reason()
    if blocked:
        return _skipped(*blocked)
    question, named = category_phrases(category, category_name), phrases_from_text(text)
    asked = question[0] if question else ""
    phrases = list(dict.fromkeys([*question, *named]))
    if not phrases:
        return _skipped("skipped", "neither the category nor the description names something visible")
    started = time.perf_counter()
    try:
        scores, boxes = _detect(img, phrases)
        usable = np.flatnonzero((boxes[:, 2] - boxes[:, 0] > 0.005) & (boxes[:, 3] - boxes[:, 1] > 0.005))
        scores, boxes = scores[usable], boxes[usable]
        objects, mentioned = [], []
        if asked and len(boxes):
            column = scores[:, 0]
            chosen = _best(column, boxes, [i for i in range(len(boxes)) if column[i] >= FURTHER_SCORE]
                           or [int(column.argmax())])
            objects += [_object(asked, column[i], boxes[i], "category") for i in chosen]
        for phrase in named if len(boxes) else ():
            column = scores[:, phrases.index(phrase)]
            top = np.argsort(-column)[:CANDIDATES]
            agreement = _clip_agreement(img, phrase, boxes[top])
            if agreement is None:
                break
            confirmed = column[top] * np.sqrt(agreement)
            found = confirmed.max() >= CONFIRMED_SCORE
            mentioned.append({"phrase": phrase, "found": bool(found), "score": round(float(confirmed.max()), 4)})
            if found and phrase not in asked:   # "manhole" is already located as "open manhole"
                kept = _best(confirmed, boxes[top], np.flatnonzero(confirmed >= CONFIRMED_SCORE))
                objects += [_object(phrase, confirmed[i], boxes[top][i], "description") for i in kept]
    except Exception as exc:  # noqa: BLE001 - an extra check must never break the complaint flow
        logger.exception("Grounding DINO failed")
        return _skipped("error", f"inference failed ({type(exc).__name__})")
    return {"status": "ok", "reason": None, "model_version": MODEL_VERSION, "category": category or None,
            "objects": objects, "mentioned": mentioned,
            "processing_time_ms": int(round((time.perf_counter() - started) * 1000))}


def _best(scores, boxes, candidates):
    """At most ``MAX_BOXES`` of the candidate boxes, best first, without overlapping doubles."""
    candidates = [int(i) for i in candidates]
    kept = post.nms([boxes[i].tolist() for i in candidates], [float(scores[i]) for i in candidates], NMS_IOU)
    return sorted((candidates[k] for k in kept), key=lambda i: -scores[i])[:MAX_BOXES]


def _object(label, score, box, source):
    return {"label": label, "score": round(float(score), 4), "box": [round(float(v), 4) for v in box],
            "source": source}


def exact_objects(objects, grounding, category, *, trained=False) -> list[dict]:
    """``detected_objects`` with the boxes of ``category`` replaced by the located ones.

    ``trained``: the boxes come from a YOLO26 model trained on civic issues; those are kept. Boxes of other
    categories always stay, and without a located box nothing changes.
    """
    objects = [o for o in objects or [] if isinstance(o, dict)]
    located = [o for o in grounding.get("objects") or [] if o["source"] == "category"]
    same = [o for o in objects if o.get("label") == category]
    if not located or (trained and same):
        return objects
    # how sure the analysis is about the category stays its own number; the locator's score is kept apart
    confidence = max((o["confidence"] for o in same if o.get("confidence") is not None), default=None)
    exact = [{"label": category, "confidence": confidence, "box": o["box"],
              "area_ratio": round(post.box_area_ratio(o["box"]), 4), "detector_label": o["label"],
              "approximate": False, "source": MODEL_VERSION, "locator_score": o["score"]} for o in located]
    return exact + [o for o in objects if o.get("label") != category]


def describe() -> dict:
    """Model-info entry (nothing is loaded)."""
    base = {"name": "Grounding DINO (image-text detection)", "task": TASK, "framework": "transformers",
            "version": MODEL_VERSION, "is_demo": False}
    blocked = unavailable_reason()
    if blocked:
        status = "disabled" if blocked[0] == "disabled" else \
            ("not_installed" if "not installed" in blocked[1] else "weights_missing")
        return {**base, "status": status, "detail": f"Off: {blocked[1]}."}
    return {**base, "status": "active" if _helper is not None else "available",
            "detail": "Finds the reported issue and the things the description names; runs after the analysis."}
