"""Fine-tuned multilingual DistilBERT complaint classifier (the production text classifier).

Model
    ``distilbert/distilbert-base-multilingual-cased`` (``TEXT_TRANSFORMER_BASE_MODEL``): a 6-layer,
    768-d DistilBERT distilled from multilingual BERT, pretrained on Wikipedia in 104 languages
    (Hindi, Marathi, Telugu, Tamil, Kannada, Bengali, Gujarati, Punjabi, Malayalam, English ...).
    A sequence-classification head (pre-classifier dense layer + softmax over the civic classes)
    is added on the ``[CLS]`` representation and the *whole network* is fine-tuned on the complaint
    corpora (``corpus.training_complaints``: English / Hinglish / romanised Telugu + native-script
    Hindi, Marathi, Telugu, Tamil, Kannada).

Input
    ``clean [SEP] canonical`` - the citizen's own words (normalised, punctuation removed) followed,
    when it differs, by the synonym-normalised canonical text from the preprocessor ("gaddha" ->
    "pothole", "రోడ్డు" -> "road"). The first segment lets the pretrained multilingual vocabulary see
    the original script; the second gives romanised slang, which DistilBERT never saw in
    pretraining, a shared English anchor. Sequences are truncated to ``MAX_LENGTH`` word pieces.

Training (``fine_tune``; run by ``scripts/finetune_text_transformer.py``)
    Label encoding to ids, AdamW (lr 5e-5, weight decay 0.01), linear warm-up over the first 10% of
    steps then linear decay, batch size 16, up to 6 epochs, gradient clipping at 1.0, class-weighted
    cross-entropy (imbalance handling), dynamic padding, fixed seeds. With a validation split, the
    validation macro-F1 is measured every epoch, the best epoch's weights are kept (best checkpoint)
    and training stops early after 2 epochs without improvement. Any Hugging Face encoder works as
    ``base_model`` - the comparison also fine-tunes MuRIL (``google/muril-base-cased``, a BERT-base
    pretrained on 17 Indian languages). A GPU is used when ``AI_DEVICE=cuda``.

Explainability (``evidence_terms``)
    Word occlusion: each content word (and its canonical replacement) is removed in turn and the
    drop in the predicted class probability is measured in one batched forward pass; the words
    whose removal hurts most are reported as evidence.

Artefacts
    ``save_pretrained`` weights + tokenizer in ``TEXT_TRANSFORMER_DIR`` (default
    ``ml_models/nlp/text_transformer``) and ``civicai_meta.json`` (labels, base model, version,
    hyper-parameters, training-corpus fingerprint, metrics, trained_at). Weights are never trained
    at request time: a missing directory makes the production classifier fall back to the
    Sentence-Transformer head (see ``classifier``).
"""
import json
import logging
import math
import os
import random
import shutil
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from ..config import DEVICE, HF_CACHE_DIR, TEXT_TRANSFORMER_BASE_MODEL

logger = logging.getLogger("ai.nlp")

TRANSFORMER_VERSION = "1.0"
META_FILE = "civicai_meta.json"
MAX_LENGTH = 128
HYPERPARAMETERS = {"epochs": 6, "batch_size": 16, "learning_rate": 5e-5, "weight_decay": 0.01,
                   "warmup_ratio": 0.1, "max_grad_norm": 1.0, "max_length": MAX_LENGTH, "seed": 42,
                   "patience": 2, "min_delta": 0.002}
MAX_OCCLUSION_WORDS = 24


def model_version(base_model=TEXT_TRANSFORMER_BASE_MODEL):
    return f"ft-{base_model.split('/')[-1]}-{TRANSFORMER_VERSION}"


def model_input(prep, sep_token="[SEP]"):
    """The text fed to the network for one ``preprocess()`` result (see module docstring)."""
    clean = prep.get("clean") or ""
    canonical = prep.get("canonical") or ""
    if canonical and canonical != clean:
        return f"{clean} {sep_token} {canonical}".strip()
    return clean or canonical or " "


def read_meta(directory):
    """``civicai_meta.json`` of a fine-tuned model directory, or None when absent / unreadable."""
    try:
        return json.loads((Path(directory) / META_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _quiet_hub():
    """Silence transformers' per-load progress bars / load reports (they flood server logs)."""
    try:
        from transformers.utils import logging as hf_logging

        hf_logging.disable_progress_bar()
        hf_logging.set_verbosity_error()
    except Exception:  # pragma: no cover - older / newer transformers layouts
        pass


def _seed_everything(seed):
    import torch

    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)


class FineTunedClassifier:
    """A fine-tuned sequence classifier with the small sklearn-like surface the engine uses."""

    def __init__(self, model, tokenizer, classes, meta=None, device=DEVICE):
        self.model = model
        self.tokenizer = tokenizer
        self.classes_ = np.array(list(classes))
        self.meta = meta or {}
        self.device = device
        self.max_length = int(self.meta.get("hyperparameters", {}).get("max_length", MAX_LENGTH))

    # -- inference -------------------------------------------------------------------------------
    def _texts(self, preps):
        sep = self.tokenizer.sep_token or "[SEP]"
        return [model_input(p, sep) for p in preps]

    def proba_texts(self, texts, batch_size=32):
        import torch

        self.model.eval()
        out = []
        with torch.no_grad():
            for start in range(0, len(texts), batch_size):
                batch = self.tokenizer(texts[start:start + batch_size], padding=True, truncation=True,
                                       max_length=self.max_length, return_tensors="pt").to(self.device)
                logits = self.model(**batch).logits
                out.append(torch.softmax(logits.float(), dim=-1).cpu().numpy())
        return np.vstack(out) if out else np.zeros((0, len(self.classes_)))

    def predict_proba(self, preps, batch_size=32):
        """Class probabilities, shape (n_docs, n_classes), columns ordered like ``classes_``."""
        return self.proba_texts(self._texts(preps), batch_size)

    def evidence_terms(self, prep, label, k=3):
        """Content words whose occlusion lowers ``p(label)`` the most (largest drop first)."""
        if label not in self.classes_:
            return []
        column = int(np.where(self.classes_ == label)[0][0])
        words = list(dict.fromkeys(prep.get("tokens") or []))[:MAX_OCCLUSION_WORDS]
        if not words:
            return []
        replaced = {}
        for original, canonical in prep.get("replacements") or []:
            replaced.setdefault(original, set()).update(str(canonical).split())
        clean = (prep.get("clean") or "").split()
        canonical = (prep.get("canonical") or "").split()
        sep = self.tokenizer.sep_token or "[SEP]"

        def occluded(word):
            drop_canonical = {word} | replaced.get(word, set())
            first = " ".join(w for w in clean if w != word)
            second = " ".join(w for w in canonical if w not in drop_canonical)
            return f"{first} {sep} {second}".strip() if second and second != first else (first or " ")

        texts = [model_input(prep, sep)] + [occluded(w) for w in words]
        proba = self.proba_texts(texts)[:, column]
        drops = proba[0] - proba[1:]
        order = np.argsort(-drops)
        return [words[i] for i in order[:k] if drops[i] > 1e-3]

    # -- persistence -------------------------------------------------------------------------------
    def save(self, directory, meta):
        """Atomically write weights, tokenizer and ``civicai_meta.json`` to ``directory``."""
        _quiet_hub()
        directory = Path(directory)
        directory.parent.mkdir(parents=True, exist_ok=True)
        tmp = Path(tempfile.mkdtemp(prefix=directory.name + ".", dir=str(directory.parent)))
        try:
            self.model.save_pretrained(str(tmp))
            self.tokenizer.save_pretrained(str(tmp))
            (tmp / META_FILE).write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
            if directory.exists():
                shutil.rmtree(directory)
            os.replace(tmp, directory)
        finally:
            if tmp.exists():
                shutil.rmtree(tmp, ignore_errors=True)
        self.meta = meta


def load(directory, device=DEVICE):
    """Load a fine-tuned model directory (offline, ``local_files_only``) -> ``FineTunedClassifier``."""
    from transformers import AutoModelForSequenceClassification, AutoTokenizer

    _quiet_hub()
    directory = Path(directory)
    meta = read_meta(directory)
    if not meta or not meta.get("labels"):
        raise FileNotFoundError(f"no fine-tuned text classifier in {directory}")
    tokenizer = AutoTokenizer.from_pretrained(str(directory), local_files_only=True)
    model = AutoModelForSequenceClassification.from_pretrained(str(directory), local_files_only=True)
    model.to(device)
    model.eval()
    return FineTunedClassifier(model, tokenizer, meta["labels"], meta, device)


def _base(base_model, num_labels, id2label):
    from transformers import AutoModelForSequenceClassification, AutoTokenizer

    _quiet_hub()
    HF_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
    kwargs = {"cache_dir": str(HF_CACHE_DIR)}

    def build(local):
        tokenizer = AutoTokenizer.from_pretrained(base_model, local_files_only=local, **kwargs)
        model = AutoModelForSequenceClassification.from_pretrained(
            base_model, num_labels=num_labels, id2label=id2label,
            label2id={v: k for k, v in id2label.items()}, local_files_only=local, **kwargs)
        return tokenizer, model

    try:
        return build(True)
    except Exception:  # not cached yet -> download once
        return build(False)


def class_weights(labels, classes):
    """Balanced class weights ``n / (k * n_c)`` (scikit-learn's "balanced"), in ``classes`` order."""
    counts = {c: 0 for c in classes}
    for label in labels:
        counts[label] += 1
    total, k = len(labels), len(classes)
    return [total / (k * counts[c]) if counts[c] else 0.0 for c in classes]


def _macro_f1(y_true, y_pred, k):
    scores = []
    for c in range(k):
        tp = sum(1 for t, p in zip(y_true, y_pred) if t == c and p == c)
        fp = sum(1 for t, p in zip(y_true, y_pred) if t != c and p == c)
        fn = sum(1 for t, p in zip(y_true, y_pred) if t == c and p != c)
        if tp + fp + fn:
            scores.append(2 * tp / (2 * tp + fp + fn))
    return sum(scores) / len(scores) if scores else 0.0


def fine_tune(preps, labels, *, base_model=TEXT_TRANSFORMER_BASE_MODEL, hyperparameters=None,
              val_preps=None, val_labels=None, device=DEVICE, log=logger.info):
    """Fine-tune ``base_model`` on preprocessed documents -> ``(FineTunedClassifier, history)``.

    Label encoding: the sorted class names become ids ``0..k-1`` (stored as ``id2label`` / ``label2id``
    in the model config and as ``labels`` in the metadata). Class imbalance: the cross-entropy loss is
    weighted with balanced class weights (``class_weights``; all 1.0 on a balanced corpus). With a
    validation set (``val_preps`` / ``val_labels``) the validation macro-F1 is measured after every epoch,
    the best epoch's weights are kept (best-checkpoint selection, restored at the end) and training stops
    early after ``patience`` epochs without improvement of at least ``min_delta``.
    """
    import copy

    import torch

    hp = {**HYPERPARAMETERS, **(hyperparameters or {})}
    _seed_everything(hp["seed"])
    classes = sorted(set(labels))
    index = {c: i for i, c in enumerate(classes)}
    tokenizer, model = _base(base_model, len(classes), dict(enumerate(classes)))
    model.to(device)
    sep = tokenizer.sep_token or "[SEP]"
    texts = [model_input(p, sep) for p in preps]
    targets = [index[label] for label in labels]
    weights = class_weights(labels, classes)
    loss_fn = torch.nn.CrossEntropyLoss(weight=torch.tensor(weights, dtype=torch.float, device=device))
    has_val = bool(val_preps) and bool(val_labels)
    val_texts = [model_input(p, sep) for p in val_preps] if has_val else []
    val_targets = [index.get(label, -1) for label in val_labels] if has_val else []

    steps_per_epoch = math.ceil(len(texts) / hp["batch_size"])
    total_steps = steps_per_epoch * hp["epochs"]
    warmup = max(1, int(total_steps * hp["warmup_ratio"]))
    no_decay = ("bias", "LayerNorm.weight", "layer_norm.weight")
    groups = [
        {"params": [p for n, p in model.named_parameters() if not any(k in n for k in no_decay)],
         "weight_decay": hp["weight_decay"]},
        {"params": [p for n, p in model.named_parameters() if any(k in n for k in no_decay)],
         "weight_decay": 0.0},
    ]
    optimizer = torch.optim.AdamW(groups, lr=hp["learning_rate"])
    scheduler = torch.optim.lr_scheduler.LambdaLR(
        optimizer, lambda step: (step + 1) / warmup if step < warmup
        else max(0.0, (total_steps - step) / max(1, total_steps - warmup)))
    generator = random.Random(hp["seed"])
    history, best_state, best_score, best_epoch, stale = [], None, -1.0, 0, 0
    wrapper = FineTunedClassifier(model, tokenizer, classes, {"hyperparameters": hp}, device)
    started = time.perf_counter()
    for epoch in range(hp["epochs"]):
        model.train()
        order = list(range(len(texts)))
        generator.shuffle(order)
        loss_sum, correct = 0.0, 0
        for start in range(0, len(order), hp["batch_size"]):
            ids = order[start:start + hp["batch_size"]]
            batch = tokenizer([texts[i] for i in ids], padding=True, truncation=True,
                              max_length=hp["max_length"], return_tensors="pt").to(device)
            y = torch.tensor([targets[i] for i in ids], device=device)
            logits = model(**batch).logits
            loss = loss_fn(logits, y)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), hp["max_grad_norm"])
            optimizer.step()
            scheduler.step()
            optimizer.zero_grad()
            loss_sum += float(loss.detach()) * len(ids)
            correct += int((logits.argmax(dim=-1) == y).sum())
        entry = {"epoch": epoch + 1, "loss": round(loss_sum / len(texts), 4),
                 "train_accuracy": round(correct / len(texts), 4)}
        message = f"epoch {entry['epoch']}/{hp['epochs']}: loss {entry['loss']:.4f}, " \
                  f"train accuracy {entry['train_accuracy']:.4f}"
        if has_val:
            predicted = wrapper.proba_texts(val_texts).argmax(axis=1).tolist()
            entry["val_accuracy"] = round(sum(p == t for p, t in zip(predicted, val_targets)) / len(val_targets), 4)
            entry["val_macro_f1"] = round(_macro_f1(val_targets, predicted, len(classes)), 4)
            message += f", validation accuracy {entry['val_accuracy']:.4f}, macro-F1 {entry['val_macro_f1']:.4f}"
            if entry["val_macro_f1"] > best_score + hp["min_delta"]:
                best_score, best_epoch, stale = entry["val_macro_f1"], entry["epoch"], 0
                best_state = copy.deepcopy({k: v.detach().cpu() for k, v in model.state_dict().items()})
                message += " (best)"
            else:
                stale += 1
        entry["seconds"] = round(time.perf_counter() - started, 1)
        history.append(entry)
        log(f"{message} ({entry['seconds']:.0f}s)")
        if has_val and stale >= hp["patience"]:
            log(f"early stopping: no validation improvement for {stale} epochs; best epoch {best_epoch}")
            break
    if best_state is not None:
        model.load_state_dict(best_state)
    model.eval()
    meta = {"labels": classes, "label2id": index, "base_model": base_model, "version": model_version(base_model),
            "hyperparameters": hp, "history": history, "class_weights": dict(zip(classes, map(float, weights))),
            "best_epoch": best_epoch or len(history), "best_val_macro_f1": best_score if has_val else None,
            "stopped_early": has_val and len(history) < hp["epochs"],
            "trained_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "train_rows": len(texts), "val_rows": len(val_texts),
            "train_seconds": round(time.perf_counter() - started, 1)}
    return FineTunedClassifier(model, tokenizer, classes, meta, device), history
