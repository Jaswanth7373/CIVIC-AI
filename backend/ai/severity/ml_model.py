"""ML severity models (Low / Medium / High / Critical) and their explanations.

Three model families, all on the ``features.FEATURE_NAMES`` vector:

``logreg``          interpretable baseline: standardised features + multinomial ``LogisticRegression``
                    (balanced class weights). Contribution of feature j to class k = ``coef[k, j] * z_j`` (z =
                    standardised value): exact SHAP values of a linear model w.r.t. the training mean, in log-odds.
``ordinal_logreg``  ordinal model (Frank & Hall 2001): three binary logistic regressions for P(y > low),
                    P(y > medium), P(y > high) on the standardised features, made monotone, class probabilities as
                    differences. It respects the order of the levels; its explanation sums ``coef * z`` over the
                    three thresholds ("pushes towards more / less severe").
``xgboost``         gradient-boosted trees (``XGBClassifier``, ``multi:softprob``, balanced sample weights).
                    Explanation: exact TreeSHAP values from XGBoost itself (``pred_contribs=True``), for the
                    predicted class, in log-odds (the same values the ``shap`` package's TreeExplainer computes).

``SeverityModel.predict(features, thresholds)`` returns the level (arg-max class), its probability (confidence),
all probabilities, a 0-100 score (probability-weighted centre of the level bands, kept inside the chosen level's
band so score and level never disagree) and the per-feature contributions.
"""
import math

import numpy as np

from ..config import DEFAULT_LEVEL_THRESHOLDS
from .features import FEATURE_LABELS, FEATURE_NAMES, GROUP_LABELS, GROUP_OF

LEVELS = ["low", "medium", "high", "critical"]
ML_VERSION = "1.0"


def level_bands(thresholds=None):
    t = {**DEFAULT_LEVEL_THRESHOLDS, **(thresholds or {})}
    return {"low": (0, t["medium"] - 1), "medium": (t["medium"], t["high"] - 1),
            "high": (t["high"], t["critical"] - 1), "critical": (t["critical"], 100)}


def encode(levels):
    return np.array([LEVELS.index(level) for level in levels])


class OrdinalLogistic:
    """Frank & Hall cumulative binary decomposition with logistic regressions (sklearn-like)."""

    def __init__(self, C=1.0):
        self.C = C

    def fit(self, X, y):
        from sklearn.linear_model import LogisticRegression

        y = np.asarray(y)
        self.models_ = []
        for k in range(len(LEVELS) - 1):
            target = (y > k).astype(int)
            model = LogisticRegression(C=self.C, class_weight="balanced", max_iter=5000)
            if target.min() == target.max():   # degenerate threshold (no rows above / below)
                model = _Constant(float(target[0]))
            else:
                model.fit(X, target)
            self.models_.append(model)
        self.classes_ = np.arange(len(LEVELS))
        return self

    def predict_proba(self, X):
        above = np.column_stack([m.predict_proba(X)[:, 1] for m in self.models_])
        above = np.minimum.accumulate(above, axis=1)          # P(y>0) >= P(y>1) >= P(y>2)
        cumulative = np.column_stack([np.ones(len(X)), above, np.zeros(len(X))])
        proba = np.clip(cumulative[:, :-1] - cumulative[:, 1:], 0.0, None)
        return proba / proba.sum(axis=1, keepdims=True)

    def contributions(self, z):
        coef = np.sum([getattr(m, "coef_", np.zeros((1, z.shape[1])))[0] for m in self.models_], axis=0)
        return coef * z


class _Constant:
    def __init__(self, p):
        self.p = p

    def predict_proba(self, X):
        return np.column_stack([np.full(len(X), 1 - self.p), np.full(len(X), self.p)])


class SeverityModel:
    """A fitted severity model (scaler + estimator) with predict / explain."""

    def __init__(self, kind, estimator, scaler=None, meta=None):
        self.kind, self.estimator, self.scaler = kind, estimator, scaler
        self.meta = meta or {}
        self.feature_names = list(FEATURE_NAMES)

    @property
    def version(self):
        return self.meta.get("version") or f"severity-ml-{self.kind}-{ML_VERSION}"

    def _matrix(self, rows):
        X = np.asarray(rows, dtype=float)
        return self.scaler.transform(X) if self.scaler is not None else X

    def predict_proba(self, rows):
        """(n, 4) probabilities over LEVELS for raw feature rows (lists in FEATURE_NAMES order)."""
        X = self._matrix(rows)
        proba = np.asarray(self.estimator.predict_proba(X), dtype=float)
        if proba.shape[1] != len(LEVELS):   # a class missing from training: re-index onto LEVELS
            full = np.zeros((len(X), len(LEVELS)))
            for column, cls in enumerate(getattr(self.estimator, "classes_", range(proba.shape[1]))):
                full[:, int(cls)] = proba[:, column]
            proba = full
        return proba

    def contributions(self, row, class_index):
        """Per-feature contribution (log-odds) for one raw row towards ``class_index`` (ordinal: towards "more
        severe"); returns ``(values, base_value)``."""
        X = self._matrix([row])
        if self.kind == "xgboost":
            import xgboost as xgb

            contribs = self.estimator.get_booster().predict(xgb.DMatrix(X, feature_names=None), pred_contribs=True)
            contribs = np.asarray(contribs)
            if contribs.ndim == 3:            # (n, classes, features + 1)
                values = contribs[0, class_index]
            else:                              # binary layout (n, features + 1)
                values = contribs[0]
            return values[:-1], float(values[-1])
        if self.kind == "ordinal_logreg":
            return self.estimator.contributions(X)[0], 0.0
        coef = self.estimator.coef_
        row_index = list(self.estimator.classes_).index(class_index) if class_index in self.estimator.classes_ else 0
        return coef[row_index] * X[0], float(self.estimator.intercept_[row_index])

    def predict(self, features, thresholds=None, top_k=6):
        """Level, confidence, probabilities, score and contributing factors for one ``features`` dict."""
        row = [float(features.get(name, 0.0)) for name in self.feature_names]
        proba = self.predict_proba([row])[0]
        index = int(np.argmax(proba))
        level = LEVELS[index]
        bands = level_bands(thresholds)
        centres = [sum(bands[lv]) / 2.0 for lv in LEVELS]
        expected = float(np.dot(proba, centres))
        low, high = bands[level]
        score = int(min(high, max(low, math.floor(expected + 0.5))))
        values, base = self.contributions(row, index)
        factors = []
        for name, value in sorted(zip(self.feature_names, values), key=lambda kv: -abs(kv[1]))[:top_k]:
            if abs(value) < 1e-6:
                continue
            factors.append({"feature": name, "label": FEATURE_LABELS.get(name, name), "group": GROUP_OF.get(name),
                            "group_label": GROUP_LABELS.get(GROUP_OF.get(name), ""), "value": round(features[name], 4),
                            "contribution": round(float(value), 4),
                            # multinomial models: effect on the predicted level's log-odds; ordinal: on severity
                            "direction": "raises" if value > 0 else "lowers",
                            "towards": "more severe" if self.kind == "ordinal_logreg" else "predicted level"})
        groups = {}
        for name, value in zip(self.feature_names, values):
            groups[GROUP_OF.get(name, "other")] = groups.get(GROUP_OF.get(name, "other"), 0.0) + float(value)
        return {"severity": level, "score": score, "confidence": round(float(proba[index]), 4),
                "probabilities": {lv: round(float(p), 4) for lv, p in zip(LEVELS, proba)},
                "contributing_factors": factors,
                "group_contributions": {g: round(v, 4) for g, v in sorted(groups.items(), key=lambda kv: -abs(kv[1]))},
                "explanation_base_value": round(base, 4),
                "explanation_method": {"xgboost": "TreeSHAP (XGBoost pred_contribs)",
                                       "ordinal_logreg": "linear contributions summed over the ordinal thresholds",
                                       "logreg": "linear SHAP (coefficient x standardised value)"}[self.kind]}


# --------------------------------------------------------------------------------------------------------------
# Fitting
# --------------------------------------------------------------------------------------------------------------
def balanced_sample_weights(y):
    y = np.asarray(y)
    counts = {c: int((y == c).sum()) for c in np.unique(y)}
    return np.array([len(y) / (len(counts) * counts[c]) for c in y])


def fit(kind, X, y, params=None, seed=42):
    """Fit one model family on raw feature rows ``X`` and level indices ``y`` -> ``SeverityModel``."""
    from sklearn.preprocessing import StandardScaler

    params = dict(params or {})
    X = np.asarray(X, dtype=float)
    y = np.asarray(y)
    if kind == "xgboost":
        from xgboost import XGBClassifier

        estimator = XGBClassifier(objective="multi:softprob", num_class=len(LEVELS), eval_metric="mlogloss",
                                  tree_method="hist", random_state=seed, n_jobs=2,
                                  n_estimators=params.get("n_estimators", 300), max_depth=params.get("max_depth", 3),
                                  learning_rate=params.get("learning_rate", 0.1),
                                  subsample=params.get("subsample", 0.9), colsample_bytree=params.get("colsample", 0.9),
                                  min_child_weight=params.get("min_child_weight", 1.0),
                                  reg_lambda=params.get("reg_lambda", 1.0))
        estimator.fit(X, y, sample_weight=balanced_sample_weights(y))
        return SeverityModel(kind, estimator, None, {"params": params})
    scaler = StandardScaler().fit(X)
    Z = scaler.transform(X)
    if kind == "ordinal_logreg":
        estimator = OrdinalLogistic(C=params.get("C", 1.0)).fit(Z, y)
    elif kind == "logreg":
        from sklearn.linear_model import LogisticRegression

        estimator = LogisticRegression(C=params.get("C", 1.0), class_weight="balanced", max_iter=5000).fit(Z, y)
    else:
        raise ValueError(f"unknown severity model kind: {kind}")
    return SeverityModel(kind, estimator, scaler, {"params": params})


# --------------------------------------------------------------------------------------------------------------
# Evaluation
# --------------------------------------------------------------------------------------------------------------
def evaluate(y_true, y_pred):
    """Classification + ordinal metrics for level indices (0 = low ... 3 = critical)."""
    from sklearn.metrics import (accuracy_score, classification_report, cohen_kappa_score, confusion_matrix,
                                 f1_score, precision_score, recall_score)

    y_true, y_pred = np.asarray(y_true), np.asarray(y_pred)
    labels = list(range(len(LEVELS)))
    diff = y_pred - y_true
    report = classification_report(y_true, y_pred, labels=labels, target_names=LEVELS, output_dict=True,
                                   zero_division=0)
    critical = y_true == 3
    return {
        "rows": int(len(y_true)),
        "accuracy": round(float(accuracy_score(y_true, y_pred)), 4),
        "macro_precision": round(float(precision_score(y_true, y_pred, labels=labels, average="macro",
                                                       zero_division=0)), 4),
        "macro_recall": round(float(recall_score(y_true, y_pred, labels=labels, average="macro", zero_division=0)), 4),
        "macro_f1": round(float(f1_score(y_true, y_pred, labels=labels, average="macro", zero_division=0)), 4),
        "weighted_f1": round(float(f1_score(y_true, y_pred, labels=labels, average="weighted", zero_division=0)), 4),
        "per_class": {lv: {k: round(float(report[lv][k]), 4) for k in ("precision", "recall", "f1-score", "support")}
                      for lv in LEVELS},
        "confusion_matrix": {"labels": LEVELS, "matrix": confusion_matrix(y_true, y_pred, labels=labels).tolist()},
        "ordinal": {
            "mean_absolute_level_error": round(float(np.abs(diff).mean()), 4) if len(diff) else 0.0,
            "within_one_level": round(float((np.abs(diff) <= 1).mean()), 4) if len(diff) else 0.0,
            "errors_two_or_more_levels": int((np.abs(diff) >= 2).sum()),
            "under_estimated": int((diff < 0).sum()),
            "over_estimated": int((diff > 0).sum()),
            "critical_under_estimated": int(((diff < 0) & critical).sum()),
            "quadratic_weighted_kappa": round(float(cohen_kappa_score(y_true, y_pred, weights="quadratic",
                                                                      labels=labels)), 4) if len(diff) else 0.0,
        },
    }
