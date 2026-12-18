"""Learning loop: human labels of AI decisions (``AIFeedback``) and the accuracy measured from them.

Rows come from three places - a citizen confirming or changing the suggested category before submitting, an
administrator overriding the category, and an administrator routing a complaint out of the triage queue. Every
row pairs what the AI predicted with what a person decided, so the rows double as a growing, real-world
evaluation set: :func:`feedback_metrics` computes per-category precision / recall / F1 and a confusion matrix,
and ``scripts/export_ai_feedback.py`` exports them (with photo paths) for retraining or calibration.

Citizen confirmations are a weak label (people may accept a suggestion without checking); filter by ``source``
when the difference matters.
"""
from collections import Counter, defaultdict

from django.db.models import Count


def record_feedback(complaint, *, source, predicted, corrected, actor=None, note=""):
    """Store one label. ``predicted`` / ``corrected`` are category slugs. Returns the row."""
    from ..models import AIFeedback

    prediction = complaint.latest_prediction
    return AIFeedback.objects.create(
        complaint=complaint, image=complaint.primary_image, source=source, predicted_category=predicted or "",
        corrected_category=corrected, actor=actor, note=(note or "")[:255],
        model_version=(prediction.model_version if prediction else "")[:160],
        predicted_confidence=prediction.multimodal_confidence if prediction else None,
    )


def feedback_queryset(*, source=None, model_version=None, since=None):
    from ..models import AIFeedback

    rows = AIFeedback.objects.exclude(predicted_category="")
    if source:
        rows = rows.filter(source=source)
    if model_version:
        rows = rows.filter(model_version=model_version)
    if since:
        rows = rows.filter(created_at__gte=since)
    return rows


def feedback_metrics(rows):
    """Precision / recall / F1 per category, macro averages, accuracy and the confusion matrix (rows: the
    human label, columns: the AI prediction), computed in the database with one grouped query."""
    rows = rows.order_by()   # the model's default ordering would split the GROUP BY
    pairs = Counter()
    for item in rows.values("corrected_category", "predicted_category").annotate(n=Count("id")):
        pairs[(item["corrected_category"], item["predicted_category"])] += item["n"]
    total = sum(pairs.values())
    labels = sorted({a for a, _ in pairs} | {p for _, p in pairs})
    tp = Counter()
    actual = Counter()
    predicted = Counter()
    matrix = defaultdict(dict)
    for (truth, guess), n in pairs.items():
        actual[truth] += n
        predicted[guess] += n
        matrix[truth][guess] = n
        if truth == guess:
            tp[truth] += n
    per_category = []
    for label in labels:
        precision = tp[label] / predicted[label] if predicted[label] else None
        recall = tp[label] / actual[label] if actual[label] else None
        f1 = (2 * precision * recall / (precision + recall)
              if precision is not None and recall is not None and precision + recall else
              (0.0 if precision is not None and recall is not None else None))
        per_category.append({"category": label, "support": actual[label], "predicted": predicted[label],
                             "precision": _round(precision), "recall": _round(recall), "f1": _round(f1)})
    scored = [row for row in per_category if row["support"]]

    def macro(key):
        values = [row[key] for row in scored if row[key] is not None]
        return _round(sum(values) / len(values)) if values else None

    by_source = dict(rows.values("source").annotate(n=Count("id")).values_list("source", "n"))
    by_version = list(rows.values("model_version").annotate(n=Count("id")).order_by("-n")[:10])
    return {
        "total": total,
        "accuracy": _round(sum(tp.values()) / total) if total else None,
        "macro_precision": macro("precision"), "macro_recall": macro("recall"), "macro_f1": macro("f1"),
        "per_category": per_category,
        "confusion_matrix": {"labels": labels,
                             "rows": [[matrix[t].get(p, 0) for p in labels] for t in labels]},
        "by_source": by_source,
        "by_model_version": by_version,
        "note": "Rows are human labels (truth) against the AI prediction. Citizen confirmations are weak labels.",
    }


def _round(value):
    return round(value, 4) if value is not None else None
