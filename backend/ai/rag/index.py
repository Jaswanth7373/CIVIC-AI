"""Hybrid search over complaints: TF-IDF + BGE-M3 + SPLADE + ColBERTv2, fused with RRF, checked by a cross-encoder.

    question -> [TF-IDF, BGE-M3, SPLADE, ColBERTv2] -> RRF -> best 20 -> cross-encoder -> answer order

TF-IDF is always there: it needs no download, it is exact on names and numbers, and it is the only method when the
search models are not installed (``methods`` of a hit says which ones found it).
"""
import hashlib
import logging
import os
import tempfile
import time
from pathlib import Path

import numpy as np

from .adapters import Vectors
from .encoders import SPLADE_VOCAB, cross_encoder_scores, view
from .fusion import rrf, top_indices

logger = logging.getLogger("ai.rag")

TFIDF, DENSE, SPARSE, LATE = "tfidf", "bge_m3", "splade", "colbertv2"
METHOD_LABELS = {TFIDF: "TF-IDF", DENSE: "BGE-M3", SPARSE: "SPLADE", LATE: "ColBERTv2"}
# BGE-M3 is the strongest method and the only one that reads Indian scripts itself, so its ranking counts double.
RRF_WEIGHTS = {TFIDF: 1.0, DENSE: 2.0, SPARSE: 1.0, LATE: 1.0}
RERANK_DEPTH = 20


def text_key(text, version):
    """Cache key of a text: a hash, so the cache file never contains what a citizen wrote."""
    return hashlib.sha256(f"{version}|{text}".encode("utf-8")).hexdigest()[:32]


def maxsim(query_words, padded):
    """ColBERT late interaction: for every query word its best matching document word, averaged."""
    documents, longest, dim = padded.shape
    similarity = query_words @ padded.reshape(-1, dim).T
    return similarity.reshape(len(query_words), documents, longest).max(axis=2).mean(axis=0)


class VectorTable:
    """Vectors of many texts, packed into a few arrays (saved as one ``.npz`` without pickling)."""

    def __init__(self, items=None):
        self.items = dict(items or {})   # key -> Vectors

    def __contains__(self, key):
        return key in self.items

    def save(self, path):
        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        keys = list(self.items)
        rows = [self.items[k] for k in keys]
        empty = np.zeros((0, 128), np.int8)
        arrays = {
            "keys": np.array(keys, dtype="U32"),
            "dense": np.array([r.dense for r in rows], dtype=np.float16).reshape(len(rows), len(rows[0].dense) if rows else 0),
            "term_counts": np.array([len(r.terms) for r in rows], dtype=np.int32),
            "terms": np.concatenate([r.terms for r in rows] or [np.zeros(0, np.int32)]).astype(np.uint16),
            "term_weights": np.concatenate([r.term_weights for r in rows] or [np.zeros(0)]).astype(np.float16),
            "word_counts": np.array([len(r.words) for r in rows], dtype=np.int32),
            "words": np.concatenate([np.round(r.words * 127).astype(np.int8) for r in rows] or [empty]),
        }
        handle, temporary = tempfile.mkstemp(prefix=path.stem, suffix=".tmp.npz", dir=str(path.parent))
        os.close(handle)
        try:
            np.savez_compressed(temporary, **arrays)
            os.replace(temporary, path)
        finally:
            if os.path.exists(temporary):
                os.remove(temporary)

    @classmethod
    def load(cls, path):
        with np.load(path, allow_pickle=False) as data:
            keys = data["keys"]
            dense = data["dense"].astype(np.float32)
            t_end, w_end = np.cumsum(data["term_counts"]), np.cumsum(data["word_counts"])
            terms, weights = data["terms"].astype(np.int32), data["term_weights"].astype(np.float32)
            words = data["words"].astype(np.float32) / 127.0
        table, t0, w0 = cls(), 0, 0
        for i, key in enumerate(keys):
            table.items[str(key)] = Vectors(dense[i], terms[t0:t_end[i]], weights[t0:t_end[i]], words[w0:w_end[i]])
            t0, w0 = t_end[i], w_end[i]
        return table


def encode_missing(table, preps, texts, adapters, *, budget_seconds=None):
    """Encode the texts that are not in ``table`` yet; returns how many were added.

    ``budget_seconds`` stops early so a web request never waits long. The rest is encoded by later calls, and
    until then those complaints are still found by TF-IDF.
    """
    started, added = time.perf_counter(), 0
    for prep, text in zip(preps, texts):
        key = text_key(text, adapters.version)
        if key in table:
            continue
        if budget_seconds is not None and time.perf_counter() - started > budget_seconds:
            break
        table.items[key] = adapters.encode(prep, query=False)
        added += 1
    return added


class HybridIndex:
    """Search over a fixed list of texts. ``adapters=None`` = TF-IDF only."""

    def __init__(self, texts, preps, *, adapters=None, table=None):
        from scipy import sparse
        from sklearn.feature_extraction.text import TfidfVectorizer
        from sklearn.pipeline import FeatureUnion

        self.texts, self.preps = list(texts), list(preps)
        self.adapters = adapters
        self.vectorizer = FeatureUnion([
            ("word", TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True, token_pattern=r"\S+", lowercase=False)),
            ("char", TfidfVectorizer(analyzer="char_wb", ngram_range=(3, 5), sublinear_tf=True, lowercase=False)),
        ])
        self.tfidf = self.vectorizer.fit_transform([self._words(p) for p in self.preps]) if self.texts else None
        self.encoded = np.zeros(len(self.texts), dtype=bool)
        if adapters is None or table is None or not self.texts:
            return
        rows = [table.items.get(text_key(t, adapters.version)) for t in self.texts]
        self.encoded = np.array([r is not None for r in rows])
        if not self.encoded.any():
            return
        present = [r for r in rows if r is not None]
        self.dense = np.array([r.dense if r is not None else np.zeros_like(present[0].dense) for r in rows])
        pointer = np.cumsum([0] + [len(r.terms) if r is not None else 0 for r in rows])
        self.terms = sparse.csr_matrix((np.concatenate([r.term_weights for r in present]),
                                        np.concatenate([r.terms for r in present]), pointer),
                                       shape=(len(rows), SPLADE_VOCAB))
        longest = max(len(r.words) for r in present)
        self.words = np.zeros((len(rows), longest, present[0].words.shape[1]), dtype=np.float32)
        for i, row in enumerate(rows):
            if row is not None:
                self.words[i, : len(row.words)] = row.words

    @staticmethod
    def _words(prep):
        return prep.get("normalized") or view(prep)

    @property
    def neural(self):
        return self.adapters is not None and bool(self.encoded.any())

    def scores(self, prep, vectors=None):
        """``{method: score per document}``."""
        if not self.texts:
            return {}
        query = self.vectorizer.transform([self._words(prep)])
        out = {TFIDF: np.asarray((self.tfidf @ query.T).todense()).ravel()}
        if self.neural:
            vectors = vectors or self.adapters.encode(prep, query=True)
            out[DENSE] = self.dense @ vectors.dense
            sparse_query = np.zeros(SPLADE_VOCAB, dtype=np.float32)
            sparse_query[vectors.terms] = vectors.term_weights
            out[SPARSE] = self.terms @ sparse_query
            out[LATE] = maxsim(vectors.words, self.words)
            for name in (DENSE, SPARSE, LATE):
                out[name] = np.where(self.encoded, out[name], 0.0)
        return out

    def fused(self, prep, vectors=None, allowed=None):
        """``(fused score per document, per-method scores)``; ``allowed`` is an optional boolean mask."""
        scores = self.scores(prep, vectors)
        if allowed is not None:
            scores = {name: np.where(allowed, values, 0.0) for name, values in scores.items()}
        return rrf(scores, weights=RRF_WEIGHTS), scores

    def search(self, prep, *, k=5, allowed=None, rerank=True, vectors=None):
        """Best ``k`` documents: ``[{"index", "score", "methods": {method: rank}, "relevance"}]``.

        ``relevance`` is the cross-encoder's 0-1 opinion (None without the search models).
        """
        if not self.texts:
            return []
        fused, scores = self.fused(prep, vectors, allowed)
        order = top_indices(fused, max(k, RERANK_DEPTH if rerank and self.neural else k))
        order = order[fused[order] > 0]
        relevance = None
        if rerank and self.neural and order.size:
            logits = cross_encoder_scores(view(prep), [view(self.preps[i]) for i in order])
            relevance = 1.0 / (1.0 + np.exp(-logits))
            by_model = np.argsort(-relevance, kind="stable")
            order, relevance = order[by_model], relevance[by_model]
        ranks = {name: {int(i): r + 1 for r, i in enumerate(top_indices(values, RERANK_DEPTH)) if values[i] > 0}
                 for name, values in scores.items()}
        return [{"index": int(i), "score": round(float(fused[i]), 5),
                 "relevance": None if relevance is None else round(float(relevance[n]), 4),
                 "methods": {name: table[int(i)] for name, table in ranks.items() if int(i) in table}}
                for n, i in enumerate(order[:k])]
