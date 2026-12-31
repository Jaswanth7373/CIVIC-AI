"""Bundled NLP corpora: loading, fingerprinting and cached preprocessing.

The complaint corpus trains the text classifier, fits the demo embedder and provides the document
frequencies used by the keyword extractor. The multilingual corpus (native-script Hindi, Marathi,
Telugu, Tamil, Kannada) and the natural corpus (``natural_corpus.csv``: 338 complaints written one by one,
in everyday wording, by an AI assistant; no templates, no real citizen's text) are added to the classifier's
training data (``training_complaints``). The
hand-written complaint challenge sets (English and multilingual), the feedback corpus and the
held-out feedback challenge set are evaluation-only (classifier generalisation and sentiment
accuracy). They are produced by ``ai/nlp/data/build_corpus.py`` / ``build_multilingual.py`` and
committed.
"""
import csv
import hashlib
from pathlib import Path

from ..common import get_or_load

DATA_DIR = Path(__file__).resolve().parent / "data"
COMPLAINT_CORPUS = DATA_DIR / "complaint_corpus.csv"
FEEDBACK_CORPUS = DATA_DIR / "feedback_corpus.csv"
CHALLENGE_CORPUS = DATA_DIR / "complaint_challenge.csv"
FEEDBACK_CHALLENGE_CORPUS = DATA_DIR / "feedback_challenge.csv"
MULTILINGUAL_CORPUS = DATA_DIR / "multilingual_corpus.csv"
NATURAL_CORPUS = DATA_DIR / "natural_corpus.csv"
MULTILINGUAL_CHALLENGE_CORPUS = DATA_DIR / "multilingual_challenge.csv"
_SOURCE_DIR = Path(__file__).resolve().parent


def file_sha256(path):
    """SHA-256 hex digest of a file's bytes."""
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def preprocessing_fingerprint():
    """Hash of the code + vocabularies that turn raw text into model features.

    Cached models store this value; when the lexicons or the preprocessor change, the stored
    fingerprint no longer matches and the model is retrained instead of silently using features
    computed by an older preprocessing pipeline.
    """
    digest = hashlib.sha256()
    for name in ("lexicons.py", "text_preprocessor.py"):
        digest.update((_SOURCE_DIR / name).read_bytes())
    return digest.hexdigest()


def _read_csv(path, required):
    with open(path, encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        missing = [c for c in required if c not in (reader.fieldnames or [])]
        if missing:
            raise ValueError(f"{Path(path).name} is missing columns: {', '.join(missing)}")
        return [{k: (row.get(k) or "").strip() for k in required} for row in reader if (row.get("text") or "").strip()]


def load_complaints(path=COMPLAINT_CORPUS):
    """Rows ``{"text", "label", "severity"}`` of the labelled complaint corpus."""
    return _read_csv(path, ("text", "label", "severity"))


def load_feedback(path=FEEDBACK_CORPUS):
    """Rows ``{"text", "label"}`` of the labelled feedback corpus."""
    return _read_csv(path, ("text", "label"))


def load_challenge(path=CHALLENGE_CORPUS):
    """Rows ``{"text", "label"}`` of the hand-written challenge set (evaluation only, never trained on)."""
    return _read_csv(path, ("text", "label"))


def load_feedback_challenge(path=FEEDBACK_CHALLENGE_CORPUS):
    """Rows ``{"text", "label"}`` of the held-out feedback set (evaluation only, never tuned on)."""
    return _read_csv(path, ("text", "label"))


def load_multilingual(path=MULTILINGUAL_CORPUS):
    """Rows ``{"text", "label", "severity", "language"}`` of the native-script complaint corpus."""
    return _read_csv(path, ("text", "label", "severity", "language"))


def load_natural(path=NATURAL_CORPUS):
    """Rows ``{"text", "label", "language"}`` of the naturally worded complaints (eight language varieties)."""
    return _read_csv(path, ("text", "label", "language"))


def load_multilingual_challenge(path=MULTILINGUAL_CHALLENGE_CORPUS):
    """Rows ``{"text", "label", "language"}`` of the hand-written multilingual set (evaluation only)."""
    return _read_csv(path, ("text", "label", "language"))


def training_fingerprint():
    """SHA-256 over the bytes of every corpus the text classifier trains on."""
    digest = hashlib.sha256()
    for path in (COMPLAINT_CORPUS, MULTILINGUAL_CORPUS, NATURAL_CORPUS):
        digest.update(file_sha256(path).encode("ascii"))
    return digest.hexdigest()


def training_complaints():
    """``(rows, preps)`` the text classifier trains on: complaint + multilingual + natural corpus.

    Rows of the English / romanised corpus get ``language="en*"`` (the romanised variety is detected
    at preprocessing time); multilingual rows keep their language code.
    """
    from .text_preprocessor import preprocess

    key = f"nlp.corpus.training::{training_fingerprint()[:16]}::{preprocessing_fingerprint()[:16]}"

    def _load():
        base_rows, base_preps = preprocessed_complaints()
        extra = load_multilingual() + load_natural()
        rows = [dict(r, language="en*") for r in base_rows] + extra
        return rows, list(base_preps) + [preprocess(r["text"]) for r in extra]

    return get_or_load(key, _load)


def preprocessed_complaints():
    """``(rows, preps)`` for the complaint corpus, preprocessed once per process and corpus version."""
    from .text_preprocessor import preprocess

    key = f"nlp.corpus.preprocessed::{file_sha256(COMPLAINT_CORPUS)[:16]}::{preprocessing_fingerprint()[:16]}"

    def _load():
        rows = load_complaints()
        return rows, [preprocess(r["text"]) for r in rows]

    return get_or_load(key, _load)


SPLIT_SEED = 42
SPLIT_FRACTIONS = (0.70, 0.15, 0.15)   # train / validation / test


def stratified_split(rows, *, seed=SPLIT_SEED, fractions=SPLIT_FRACTIONS):
    """Deterministic train / validation / test index lists, stratified by class x language.

    Every model comparison (``scripts/compare_text_models.py``) and the transformer fine-tuning script use
    this exact split, so all techniques are scored on the same held-out test rows; the validation rows are
    used only for hyper-parameter selection and early stopping.
    """
    from sklearn.model_selection import train_test_split

    strata = [f"{r['label']}|{r.get('language', '')}" for r in rows]
    indices = list(range(len(rows)))
    _, val_fraction, test_fraction = fractions
    train_val, test = train_test_split(indices, test_size=test_fraction, stratify=strata, random_state=seed)
    train, val = train_test_split(train_val, test_size=val_fraction / (1.0 - test_fraction),
                                  stratify=[strata[i] for i in train_val], random_state=seed)
    return sorted(train), sorted(val), sorted(test)
