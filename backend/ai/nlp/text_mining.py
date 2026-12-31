"""TF-IDF text mining over many complaints: topics, distinctive terms per category, emerging terms.

``analyze_text`` reads *one* complaint. This module reads a *collection* (for example every complaint of the
last 90 days) and answers what citizens keep writing about, and what is new.

Technique
    1. Every description goes through the same preprocessing as the classifier (:func:`preprocess`: Unicode
       cleanup, Hinglish / Telugu synonym normalisation, spelling correction, lemmas), so "gaddha", "potholes" and
       "pothole" are one term. Stopwords, numbers and generic complaint words (``KEYWORD_EXCLUDE``: "please",
       "problem", "near" ...) are dropped.
    2. **TF-IDF** (unigrams + bigrams, sublinear tf, L2 rows; terms in at least 2 documents once there are 20)
       turns the collection into a document-term matrix X.
    3. **Topic modelling with NMF** (non-negative matrix factorisation, ``X ~ W H``, NNDSVDa initialisation,
       fixed seed): each of the k rows of H is a topic (a weighted list of terms) and W says how much of each
       topic every complaint contains. A complaint belongs to its strongest topic. k is ``round(sqrt(n / 2))``
       clamped to 2..8 unless given. Each topic reports its top terms, size, the AI category that dominates it
       (and how pure it is), and its most representative complaints.
    4. **Top terms**: the summed TF-IDF weight of every term over the collection.
    5. **Distinctive terms per category**: mean TF-IDF inside the category minus the mean outside it (categories
       with at least 3 complaints); the terms that set a category apart.
    6. **Emerging terms**: the window is split at its midpoint; a term is emerging when its document share in the
       recent half is at least ``EMERGING_MIN_LIFT`` times its share in the earlier half (+1 smoothing) and it
       appears in at least ``EMERGING_MIN_DOCS`` recent complaints.

Deterministic (fixed seeds), scikit-learn only, no trained weights: the result is the same in both modes.
"""
from __future__ import annotations

import math
import time
import warnings
from collections import Counter

import numpy as np

from .lexicons import KEYWORD_EXCLUDE
from .text_preprocessor import preprocess

TECHNIQUE = "TF-IDF + NMF topic modelling"
VERSION = "text-mining-1.0"
MIN_DOCUMENTS = 5
MAX_TOPICS = 8
TOP_TERMS = 8
EXAMPLES_PER_TOPIC = 2
SNIPPET_CHARS = 140
CATEGORY_MIN_DOCS = 3
CATEGORY_TERMS = 5
EMERGING_MIN_LIFT = 1.5
EMERGING_MIN_DOCS = 2
EMERGING_LIMIT = 10
NMF_SEED = 0


def mining_tokens(text: str) -> list[str]:
    """Normalised content lemmas of a complaint, without generic complaint words and short tokens."""
    return prep_tokens(preprocess(text or ""))


def prep_tokens(prep: dict) -> list[str]:
    """:func:`mining_tokens` of an already preprocessed text."""
    return [t for t in prep["normalized"].split()
            if len(t) >= 3 and not t.isdigit() and t not in KEYWORD_EXCLUDE]


def _identity(tokens):
    return tokens


def default_topic_count(n_documents: int) -> int:
    return max(2, min(MAX_TOPICS, round(math.sqrt(n_documents / 2))))


def _snippet(text: str) -> str:
    text = " ".join(str(text or "").split())
    return text if len(text) <= SNIPPET_CHARS else text[: SNIPPET_CHARS - 1].rstrip() + "…"


def _empty(n_documents: int, reason: str, started: float) -> dict:
    return {"status": "insufficient_data", "reason": reason, "technique": TECHNIQUE, "version": VERSION,
            "documents": n_documents, "vocabulary_size": 0, "topics": [], "top_terms": [], "category_terms": {},
            "emerging_terms": [], "unassigned_documents": n_documents,
            "processing_time_ms": int(round((time.perf_counter() - started) * 1000))}


def mine_complaints(documents, *, n_topics=None, split_at=None, top_terms=TOP_TERMS) -> dict:
    """Mine a collection of complaints.

    Args:
        documents: iterable of dicts ``{"text", "category" (slug, optional), "created_at" (datetime, optional),
            "reference" (optional id shown with examples)}``.
        n_topics: number of NMF topics (default: ``default_topic_count``).
        split_at: datetime separating the earlier and the recent half for emerging terms (default: midpoint of
            the documents' dates). Without dates no emerging terms are computed.
        top_terms: terms reported per topic.

    Returns ``{"status": "ok", "technique", "version", "documents", "vocabulary_size", "topic_count",
    "topics": [{"id", "label", "terms": [{"term", "weight"}], "documents", "share", "dominant_category",
    "category_purity", "examples": [{"reference", "text"}]}], "top_terms": [{"term", "score", "documents"}],
    "category_terms": {slug: [term, ...]}, "emerging_terms": [{"term", "recent", "earlier", "lift"}],
    "unassigned_documents", "reconstruction_error", "processing_time_ms"}`` or ``status="insufficient_data"``.
    """
    from sklearn.decomposition import NMF
    from sklearn.feature_extraction.text import TfidfVectorizer

    started = time.perf_counter()
    docs = [d for d in documents if isinstance(d, dict) and str(d.get("text") or "").strip()]
    tokens = [mining_tokens(d["text"]) for d in docs]
    keep = [i for i, t in enumerate(tokens) if t]
    docs, tokens = [docs[i] for i in keep], [tokens[i] for i in keep]
    n = len(docs)
    if n < MIN_DOCUMENTS:
        return _empty(n, f"at least {MIN_DOCUMENTS} complaints with text are needed (got {n})", started)

    vectorizer = TfidfVectorizer(analyzer=_identity, sublinear_tf=True, min_df=2 if n >= 20 else 1, max_df=0.9)
    try:
        matrix = vectorizer.fit_transform([_with_bigrams(t) for t in tokens])
    except ValueError:   # every term pruned by min_df / max_df
        return _empty(n, "the complaints share too few terms to mine", started)
    vocabulary = vectorizer.get_feature_names_out()
    if len(vocabulary) < 2:
        return _empty(n, "the complaints share too few terms to mine", started)

    k = int(n_topics) if n_topics else default_topic_count(n)
    k = max(2, min(k, n - 1, len(vocabulary) - 1))
    nmf = NMF(n_components=k, init="nndsvda", random_state=NMF_SEED, max_iter=600)
    with warnings.catch_warnings():   # a perfect fit (identical texts) makes sklearn take sqrt of a tiny negative
        warnings.simplefilter("ignore", RuntimeWarning)
        weights = nmf.fit_transform(matrix)      # W: documents x topics
    components = nmf.components_                 # H: topics x terms
    strength = weights.max(axis=1)
    assignment = np.where(strength > 1e-9, weights.argmax(axis=1), -1)

    topics = []
    for t in range(k):
        order = np.argsort(-components[t])[:top_terms]
        total = float(components[t, order].sum()) or 1.0
        terms = [{"term": str(vocabulary[i]), "weight": round(float(components[t, i]) / total, 4)}
                 for i in order if components[t, i] > 0]
        members = np.flatnonzero(assignment == t)
        categories = Counter(docs[i].get("category") for i in members if docs[i].get("category"))
        dominant, dominant_count = categories.most_common(1)[0] if categories else (None, 0)
        best = members[np.argsort(-weights[members, t])][:EXAMPLES_PER_TOPIC]
        topics.append({
            "id": t + 1,
            "label": " / ".join(term["term"] for term in terms[:3]),
            "terms": terms,
            "documents": int(len(members)),
            "share": round(len(members) / n, 4),
            "dominant_category": dominant,
            "category_purity": round(dominant_count / sum(categories.values()), 4) if categories else None,
            "examples": [{"reference": docs[i].get("reference"), "text": _snippet(docs[i]["text"])} for i in best],
        })
    topics.sort(key=lambda topic: (-topic["documents"], topic["id"]))
    for rank, topic in enumerate(topics, start=1):
        topic["id"] = rank

    totals = np.asarray(matrix.sum(axis=0)).ravel()
    doc_freq = np.asarray((matrix > 0).sum(axis=0)).ravel()
    top = np.argsort(-totals)[:15]
    return {
        "status": "ok",
        "technique": TECHNIQUE,
        "version": VERSION,
        "documents": n,
        "vocabulary_size": int(len(vocabulary)),
        "topic_count": k,
        "topics": topics,
        "top_terms": [{"term": str(vocabulary[i]), "score": round(float(totals[i]), 3), "documents": int(doc_freq[i])}
                      for i in top],
        "category_terms": _category_terms(matrix, vocabulary, [d.get("category") for d in docs]),
        "emerging_terms": _emerging_terms(tokens, [d.get("created_at") for d in docs], split_at),
        "unassigned_documents": int((assignment < 0).sum()),
        "reconstruction_error": round(error, 4) if math.isfinite(error := float(nmf.reconstruction_err_)) else 0.0,
        "processing_time_ms": int(round((time.perf_counter() - started) * 1000)),
    }


class TopicTermClassifier:
    """Text mining as a classification vote: which mined topics and which category's own terms a text contains.

    From the labelled complaints it learns (1) ``n_topics`` NMF topics and (2) for every category the terms that
    are much more frequent inside it than outside (the "distinctive terms" of :func:`mine_complaints`, with their
    weights). A new text becomes "how much of each topic" + "how close to each category's terms", and a logistic
    regression turns these few readable numbers into probabilities.
    """

    TERM_WEIGHT = 3.0   # the category-term scores matter more than the unlabelled topics

    def __init__(self, n_topics=40, seed=NMF_SEED):
        self.n_topics, self.seed = n_topics, seed

    def fit(self, preps, labels):
        from sklearn.decomposition import NMF
        from sklearn.feature_extraction.text import TfidfVectorizer
        from sklearn.linear_model import LogisticRegression

        labels = np.asarray([str(label) for label in labels])
        self.vectorizer = TfidfVectorizer(analyzer=_identity, sublinear_tf=True, min_df=2 if len(preps) >= 20 else 1)
        matrix = self.vectorizer.fit_transform([_with_bigrams(prep_tokens(p)) for p in preps])
        topics = max(2, min(self.n_topics, min(matrix.shape) - 1))
        self.nmf = NMF(n_components=topics, init="nndsvda", random_state=self.seed, max_iter=300)
        self.classes_ = np.unique(labels)
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            self.nmf.fit(matrix)
        profile = [np.asarray(matrix[labels == c].mean(axis=0)).ravel()
                   - np.asarray(matrix[labels != c].mean(axis=0)).ravel() for c in self.classes_]
        self.class_terms = _unit_rows(np.maximum(np.array(profile), 0.0))
        self.model = LogisticRegression(C=10.0, class_weight="balanced", max_iter=3000)
        self.model.fit(self._features(matrix), labels)
        return self

    def _features(self, matrix):
        return np.hstack([_unit_rows(self.nmf.transform(matrix)), self.TERM_WEIGHT * (matrix @ self.class_terms.T)])

    def predict_proba(self, preps):
        matrix = self.vectorizer.transform([_with_bigrams(prep_tokens(p)) for p in preps])
        return self.model.predict_proba(self._features(matrix))


def _unit_rows(matrix):
    norm = np.linalg.norm(matrix, axis=1, keepdims=True)
    return matrix / np.where(norm == 0, 1.0, norm)


def _with_bigrams(tokens: list[str]) -> list[str]:
    return tokens + [f"{a} {b}" for a, b in zip(tokens, tokens[1:])]


def _category_terms(matrix, vocabulary, labels) -> dict:
    labels = np.asarray([label or "" for label in labels])
    out = {}
    for slug, count in Counter(label for label in labels if label).most_common():
        if count < CATEGORY_MIN_DOCS or count == len(labels):
            continue
        inside = labels == slug
        diff = np.asarray(matrix[inside].mean(axis=0)).ravel() - np.asarray(matrix[~inside].mean(axis=0)).ravel()
        order = np.argsort(-diff)[:CATEGORY_TERMS]
        out[slug] = [str(vocabulary[i]) for i in order if diff[i] > 0]
    return out


def _emerging_terms(tokens, dates, split_at) -> list[dict]:
    dated = [(d, set(t)) for d, t in zip(dates, tokens) if d is not None]
    if len(dated) < MIN_DOCUMENTS:
        return []
    if split_at is None:
        stamps = sorted(d for d, _ in dated)
        split_at = stamps[0] + (stamps[-1] - stamps[0]) / 2
    recent = [terms for d, terms in dated if d >= split_at]
    earlier = [terms for d, terms in dated if d < split_at]
    if not recent or not earlier:
        return []
    recent_df = Counter(term for terms in recent for term in terms)
    earlier_df = Counter(term for terms in earlier for term in terms)
    rows = []
    for term, count in recent_df.items():
        if count < EMERGING_MIN_DOCS:
            continue
        lift = ((count + 1) / (len(recent) + 1)) / ((earlier_df.get(term, 0) + 1) / (len(earlier) + 1))
        if lift >= EMERGING_MIN_LIFT:
            rows.append({"term": term, "recent": count, "earlier": earlier_df.get(term, 0), "lift": round(lift, 2)})
    rows.sort(key=lambda row: (-row["lift"] * math.log1p(row["recent"]), row["term"]))
    return rows[:EMERGING_LIMIT]
