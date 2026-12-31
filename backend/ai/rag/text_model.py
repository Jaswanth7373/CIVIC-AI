"""The advanced complaint classifier (``TEXT_MODE=advanced``): TF-IDF kept, search and deep learning added.

Four voters look at the description (``WEIGHTS``, chosen by cross-validation on the training data, never on the
challenge sets):

``tfidf``        TF-IDF with logistic regression and the neural network, unchanged
``text_mining``  mined topics and category terms (``ai.nlp.text_mining.TopicTermClassifier``)
``bge_m3``       the softmax classifier trained on BGE-M3 vectors
``similar``      the 10 most similar labelled complaints vote with their category; they are found by TF-IDF,
                 BGE-M3, SPLADE and ColBERTv2 together, merged with Reciprocal Rank Fusion

The cross-encoder does not vote here: in the tests it did not improve the category. It orders search results.
"""
import numpy as np

from ..nlp.corpus import preprocessing_fingerprint, training_complaints, training_fingerprint
from .adapters import ADAPTER_FILE, Adapters
from .encoders import BGE, COLBERT, SPLADE, bge_views, missing_files, rag_dir
from .fusion import top_indices
from .index import HybridIndex, VectorTable, encode_missing

VERSION = "advanced-hybrid-1.0"
TECHNIQUE = "TF-IDF + text mining + BGE-M3 + SPLADE + ColBERTv2 (rank fusion)"
WEIGHTS = {"tfidf": 0.20, "text_mining": 0.10, "bge_m3": 0.35, "similar": 0.35}
NEIGHBOURS = 10
CORPUS_VECTORS = "corpus_vectors.npz"


def missing():
    """What has to be installed before the advanced model can run (empty list = ready)."""
    out = missing_files((BGE, SPLADE, COLBERT))
    return out + ([] if (rag_dir() / ADAPTER_FILE).exists() else [ADAPTER_FILE])


def neighbour_vote(fused, label_ids, n_classes, k=NEIGHBOURS):
    """Class shares of the ``k`` best documents; a better place counts more (weight 1 / sqrt(place))."""
    vote = np.zeros(n_classes)
    order = top_indices(fused, k)
    for place, i in enumerate(order[fused[order] > 0]):
        vote[label_ids[i]] += 1.0 / np.sqrt(place + 1.0)
    return vote / vote.sum() if vote.sum() else np.full(n_classes, 1.0 / n_classes)


def tfidf_votes(ensemble, docs):
    """``(TF-IDF vote, text-mining vote)`` of the light ensemble for feature dicts."""
    logreg, neural, mining = ensemble.component_proba(docs)
    return (logreg + neural) / 2.0, mining


def combine(votes):
    return sum(WEIGHTS[name] * np.asarray(votes[name]) for name in WEIGHTS)


class AdvancedTextModel:
    """The four voters behind the small scikit-learn-like interface the classifier uses."""

    def __init__(self, ensemble):
        self.ensemble = ensemble
        self.classes_ = ensemble.classes_
        self.adapters = Adapters.load()
        if self.adapters.classes != [str(c) for c in self.classes_]:
            raise ValueError("the trained layers know other categories; run scripts/train_rag_models.py")
        self.rows, preps = training_complaints()
        ids = {str(c): i for i, c in enumerate(self.classes_)}
        self.label_ids = np.array([ids[r["label"]] for r in self.rows])
        texts = [r["text"] for r in self.rows]
        path = rag_dir() / CORPUS_VECTORS
        table = VectorTable.load(path) if path.exists() else VectorTable()
        if encode_missing(table, preps, texts, self.adapters):   # corpus changed since the last training
            table.save(path)
        self.index = HybridIndex(texts, preps, adapters=self.adapters, table=table)
        self._last = (None, None)

    @property
    def named_steps(self):
        return self.ensemble.named_steps

    def _analyse(self, prep):
        """``(votes, fused ranking)``; the last text is remembered because the caller asks for both in turn."""
        from ..nlp.classifier import features

        key = (prep.get("clean"), prep.get("canonical"))
        cached_key, cached = self._last
        if cached_key == key:
            return cached
        tfidf, mining = tfidf_votes(self.ensemble, [features(prep)])
        views = bge_views(prep)
        fused, _ = self.index.fused(prep, self.adapters.encode(prep, query=True, views=views))
        votes = {"tfidf": tfidf[0], "text_mining": mining[0], "bge_m3": self.adapters.head(views),
                 "similar": neighbour_vote(fused, self.label_ids, len(self.classes_))}
        self._last = (key, (votes, fused))
        return votes, fused

    def votes(self, prep):
        return self._analyse(prep)[0]

    def predict_proba(self, preps):
        return np.array([combine(self.votes(prep)) for prep in preps])

    def neighbours(self, prep, k=3):
        """The labelled training complaints most similar to this text (evidence for the decision)."""
        fused = self._analyse(prep)[1]
        order = top_indices(fused, k)
        return [{"text": self.rows[i]["text"], "category": self.rows[i]["label"]} for i in order if fused[i] > 0]


def fingerprint():
    """Identifies the training data and the preprocessing the trained layers belong to."""
    return f"{training_fingerprint()[:16]}-{preprocessing_fingerprint()[:16]}"
