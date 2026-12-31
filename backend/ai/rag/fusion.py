"""Reciprocal Rank Fusion (RRF): merge several rankings into one.

Each search method returns its own ranking of the same documents. Their raw scores live on different scales
(cosine, sparse dot product, MaxSim), so they cannot be added. RRF only uses the *positions*:

    score(d) = sum over methods m of  weight_m / (RRF_K + rank_m(d))        rank 1 = best

A document that several methods place near the top wins; one method alone cannot dominate. ``RRF_K = 60`` is the
constant of the original paper (Cormack, Clarke and Buettcher, SIGIR 2009). It is a formula: nothing is trained.
"""
import numpy as np

RRF_K = 60
RRF_DEPTH = 50   # only the first RRF_DEPTH places of each ranking count


def top_indices(scores, k):
    """Indices of the ``k`` highest scores, best first (ties keep the original order)."""
    scores = np.asarray(scores, dtype=float)
    k = min(int(k), scores.size)
    if k <= 0:
        return np.zeros(0, dtype=int)
    return np.argsort(-scores, kind="stable")[:k]


def rrf(score_lists, *, weights=None, k=RRF_K, depth=RRF_DEPTH):
    """Fuse ``{method: scores}`` (one score per document, same order) into one score array.

    Documents a method scores 0 or lower (no shared term at all) get no credit from that method.
    """
    fused = None
    for name, scores in score_lists.items():
        scores = np.asarray(scores, dtype=float)
        if fused is None:
            fused = np.zeros(scores.size)
        order = top_indices(scores, depth)
        order = order[scores[order] > 0]
        fused[order] += float((weights or {}).get(name, 1.0)) / (k + 1 + np.arange(order.size))
    return fused if fused is not None else np.zeros(0)
