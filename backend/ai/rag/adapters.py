"""The trained parts of the search models (``adapters.npz``, written by ``scripts/train_rag_models.py``).

The big networks stay as published: fine-tuning BGE-M3 (568 million weights) needs a GPU. What is trained on the
labelled complaints is a small layer on top of each one, which is quick on a CPU and is measured by
cross-validation against the untrained model:

* BGE-M3: a 2048 -> 256 projection that pulls complaints of one category together;
* SPLADE: one importance factor per vocabulary word ("gushing" matters, "road" hardly does);
* ColBERTv2: its own 768 -> 128 projection, trained further from the published weights;
* a softmax classifier on the BGE-M3 vectors.

(The fourth network, the cross-encoder, is small enough to fine-tune itself; see ``training.py``.)
"""
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from .encoders import bge_views, colbert_hidden, l2, rag_dir, splade_weights

ADAPTER_FILE = "adapters.npz"
ADAPTER_VERSION = "rag-adapters-1"


@dataclass
class Vectors:
    """The three representations of one text."""

    dense: np.ndarray        # (256,) length 1
    terms: np.ndarray        # SPLADE vocabulary ids
    term_weights: np.ndarray
    words: np.ndarray        # (n words, 128) each length 1


class Adapters:
    def __init__(self, arrays):
        self.bge = np.asarray(arrays["bge_projection"], dtype=np.float32)          # (2048, 256)
        self.splade = np.asarray(arrays["splade_gain"], dtype=np.float32)          # (30522,)
        self.colbert = np.asarray(arrays["colbert_projection"], dtype=np.float32)  # (768, 128)
        self.head_coef = np.asarray(arrays["head_coef"], dtype=np.float32)         # (classes, 2048)
        self.head_intercept = np.asarray(arrays["head_intercept"], dtype=np.float32)
        self.classes = [str(c) for c in arrays["classes"]]
        self.version = str(arrays["version"])

    @classmethod
    def load(cls, path=None):
        with np.load(Path(path) if path else rag_dir() / ADAPTER_FILE, allow_pickle=False) as arrays:
            return cls(arrays)

    def head(self, views):
        """Class probabilities of the softmax classifier for one 2048-d BGE-M3 vector."""
        logits = self.head_coef @ views + self.head_intercept
        exp = np.exp(logits - logits.max())
        return exp / exp.sum()

    def encode(self, prep, *, query, views=None):
        """:class:`Vectors` of a ``preprocess()`` result (``query``: ColBERT question or document marking)."""
        views = bge_views(prep) if views is None else views
        weights = splade_weights(prep) * self.splade
        terms = np.flatnonzero(weights > 0)
        return Vectors(l2(views @ self.bge), terms.astype(np.int32), weights[terms].astype(np.float32),
                       l2(colbert_hidden(prep, query=query) @ self.colbert))
