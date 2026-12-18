"""ML-assisted severity prediction with the rule-based engine as the reference and fallback.

``predict_severity(**assess_severity kwargs)`` always runs the rule engine (``severity_engine.assess_severity``) and
returns its CONTRACT keys (``severity``, ``score``, ``reason``, ``factors``, ``floor_applied``, ``thresholds``), so
the priority engine and the complaint workflow are unchanged. It adds::

    "technique": "rules" | "ml-xgboost" | "ml-ordinal_logreg" | "ml-logreg",
    "model_version": "severity-weighted-factors-1.0" | "severity-ml-xgboost-1.0",
    "confidence": 0.81, "confidence_kind": "probability" | "rule_margin",
    "probabilities": {"low": ..., "medium": ..., "high": ..., "critical": ...}   (ML only),
    "contributing_factors": [{"feature" | "factor", "label", "contribution", "direction", ...}, ...],
    "needs_review": False, "review_status": "auto" | "needs_human_review", "review_reasons": [],
    "rule_based": {"severity", "score"},   "ml": {...} (when a model was evaluated),
    "fallback_reason": None | "why the ML model was not used"

Which technique decides (``SEVERITY_MODEL``):

``rules``            the rule engine only. A trained model can still be evaluated alongside (``SEVERITY_SHADOW=on``).
``auto`` (default)   the ML model when its artefact is marked ``deployable``: trained on at least
                     ``MIN_HUMAN_ROWS`` human-labelled rows (admin severity overrides) and better than the rule
                     engine on held-out human-labelled rows (``scripts/train_severity_model.py`` decides). Otherwise
                     the rules, with ``fallback_reason`` saying why.
``ml``               the ML model whenever an artefact exists (experimental: e.g. a model trained on proxy /
                     synthetic labels); the result says so in ``fallback_reason`` / ``model_note``.

The category hazard floor (open manholes never below High) is applied to the ML level as well. Human review is
requested when the ML confidence is below ``SEVERITY_REVIEW_CONFIDENCE`` (0.5), when ML and rules differ by two or
more levels, or when there is neither a photo nor a description. With the rule engine alone ``needs_review`` stays
False (the workflow is unchanged); ``confidence`` is then the rule margin - how far the score is from the nearest
level threshold - not a probability.
"""
import logging
import os

from ..common import get_or_load
from ..config import MODEL_PATH
from .features import build_features
from .ml_model import LEVELS, level_bands
from .severity_config import HAZARD_FLOOR_SAFETY_WEIGHT, SEVERITY_ENGINE_VERSION
from .severity_engine import _resolve_profile, assess_severity

logger = logging.getLogger("ai.severity")

MODEL_FILE = "severity_model.joblib"
DEFAULT_REVIEW_CONFIDENCE = 0.5


def model_path():
    return MODEL_PATH / "severity" / MODEL_FILE


def severity_mode():
    value = str(os.environ.get("SEVERITY_MODEL") or "auto").strip().lower()
    return value if value in ("rules", "auto", "ml") else "auto"


def _review_threshold():
    try:
        return float(os.environ.get("SEVERITY_REVIEW_CONFIDENCE") or DEFAULT_REVIEW_CONFIDENCE)
    except ValueError:
        return DEFAULT_REVIEW_CONFIDENCE


def load_model(path=None):
    """The trained ``SeverityModel`` (cached per process and file version) or None."""
    path = path or model_path()
    try:
        stamp = path.stat().st_mtime_ns
    except OSError:
        return None

    def _load():
        import joblib

        try:
            payload = joblib.load(path)
            model = payload["model"]
            model.meta = {**getattr(model, "meta", {}), **payload.get("meta", {})}
            return model
        except Exception as exc:   # corrupt file / incompatible library versions
            logger.warning("Severity model %s could not be loaded: %s", path, exc)
            return None

    return get_or_load(f"severity.ml_model::{path}::{stamp}", _load)


def _rule_confidence(score, thresholds):
    """0.5 at a level threshold, 1.0 when the score is at least half a band (12.5 points) away from it."""
    cuts = [thresholds["medium"], thresholds["high"], thresholds["critical"]]
    distance = min(abs(score - c + 0.5) for c in cuts)
    return round(min(1.0, 0.5 + 0.5 * distance / 12.5), 4)


def _rule_factors(factors):
    ranked = sorted(((k, v) for k, v in factors.items() if v.get("available")), key=lambda kv: -kv[1]["contribution"])
    return [{"factor": key, "label": value["label"], "contribution": value["contribution"], "unit": "score points",
             "direction": "raises", "detail": value["detail"]} for key, value in ranked if value["contribution"] > 0][:5]


def _reason(level, confidence, factors, kind, ordinal=False):
    """Sentence from the contributions. Ordinal contributions push towards a more / less severe level; the
    multinomial models' contributions are for the predicted level (a negative one argues for another level)."""
    if not factors:
        return f"{kind} severity model: {level.title()} ({confidence:.0%})."
    raises = [f["label"] for f in factors if f["direction"] == "raises"][:3]
    lowers = [f["label"] for f in factors if f["direction"] == "lowers"][:2]
    sentence = f"{kind} severity model: {level.title()} ({confidence:.0%})"
    if raises:
        sentence += f", mainly because of {', '.join(raises)}"
    if lowers:
        sentence += (f"; {', '.join(lowers)} pointed to a less severe level" if ordinal
                     else f"; {', '.join(lowers)} argued for a different level")
    return sentence + "."


def predict_severity(*, category, category_profile=None, vision=None, text=None, location_risk=None,
                     nearby_count=0, frequency_count=0, duplicate_count=0, config=None):
    """Severity with the rule engine as reference / fallback (see module docstring)."""
    kwargs = dict(category=category, category_profile=category_profile, vision=vision, text=text,
                  location_risk=location_risk, nearby_count=nearby_count, frequency_count=frequency_count,
                  duplicate_count=duplicate_count)
    rules = assess_severity(**kwargs, config=config)
    thresholds = rules["thresholds"]
    result = dict(rules)
    result.update({
        "technique": "rules", "model_version": SEVERITY_ENGINE_VERSION,
        "confidence": _rule_confidence(rules["score"], thresholds), "confidence_kind": "rule_margin",
        "probabilities": None, "contributing_factors": _rule_factors(rules["factors"]),
        "needs_review": False, "review_status": "auto", "review_reasons": [],
        "rule_based": {"severity": rules["severity"], "score": rules["score"]}, "fallback_reason": None,
    })
    mode = severity_mode()
    shadow = str(os.environ.get("SEVERITY_SHADOW") or "").lower() in ("1", "on", "true", "yes")
    if mode == "rules" and not shadow:
        return result
    model = load_model()
    if model is None:
        if mode != "rules":
            result["fallback_reason"] = "no trained severity model (run scripts/train_severity_model.py)"
        return result
    deployable = bool(model.meta.get("deployable"))
    try:
        features = build_features(**kwargs)
        ml = model.predict(features, thresholds)
    except Exception as exc:
        logger.warning("Severity model inference failed, using the rule engine: %s", exc)
        result["fallback_reason"] = f"severity model inference failed ({type(exc).__name__})"
        return result

    profile = _resolve_profile(category, category_profile)
    floor = False
    if profile["public_safety_weight"] >= HAZARD_FLOOR_SAFETY_WEIGHT and LEVELS.index(ml["severity"]) < 2:
        low, _ = level_bands(thresholds)["high"]
        ml.update(severity="high", score=max(ml["score"], low))
        floor = True
    ml["floor_applied"] = floor
    result["ml"] = {k: ml[k] for k in ("severity", "score", "confidence", "probabilities", "floor_applied")}
    use_ml = mode == "ml" or (mode == "auto" and deployable)
    if not use_ml:
        if mode == "auto":
            result["fallback_reason"] = ("severity model not deployable: "
                                         + (model.meta.get("deployable_reason") or "not validated on human labels"))
        return result

    kind = {"xgboost": "XGBoost", "ordinal_logreg": "Ordinal logistic", "logreg": "Logistic regression"}[model.kind]
    reasons = []
    if ml["confidence"] < _review_threshold():
        reasons.append(f"model confidence {ml['confidence']:.0%} is below {_review_threshold():.0%}")
    gap = abs(LEVELS.index(ml["severity"]) - LEVELS.index(rules["severity"]))
    if gap >= 2:
        reasons.append(f"the ML model ({ml['severity']}) and the rule engine ({rules['severity']}) differ by {gap} levels")
    if not isinstance(vision, dict) and not isinstance(text, dict):
        reasons.append("neither a photo nor a description was analysed")
    reason = _reason(ml["severity"], ml["confidence"], ml["contributing_factors"], kind,
                     ordinal=model.kind == "ordinal_logreg")
    if floor:
        reason += " Rated at least High because this issue type is a serious public-safety hazard."
    result.update({
        "severity": ml["severity"], "score": ml["score"], "reason": reason, "rule_reason": rules["reason"],
        "floor_applied": floor or rules["floor_applied"],
        "technique": f"ml-{model.kind}", "model_version": model.version,
        "confidence": ml["confidence"], "confidence_kind": "probability", "probabilities": ml["probabilities"],
        "contributing_factors": ml["contributing_factors"], "group_contributions": ml["group_contributions"],
        "explanation_method": ml["explanation_method"],
        "needs_review": bool(reasons), "review_status": "needs_human_review" if reasons else "auto",
        "review_reasons": reasons,
        "model_note": None if deployable else (
            "Experimental: this severity model has not been validated on human-labelled complaints ("
            + (model.meta.get("deployable_reason") or "proxy / synthetic training labels") + ")."),
    })
    return result


def describe():
    """Model-info entry for the severity engine (no model loading beyond the cached artefact)."""
    mode = severity_mode()
    model = load_model() if model_path().exists() else None
    if model is None:
        detail = "Rule-based weighted-factor engine (7 factors)."
        if mode != "rules":
            detail += " No trained ML severity model yet (scripts/train_severity_model.py)."
        return {"name": "severity", "task": "Severity estimation", "framework": "rule-based (Python)",
                "version": SEVERITY_ENGINE_VERSION, "status": "active", "is_demo": False, "detail": detail}
    active = mode == "ml" or (mode == "auto" and model.meta.get("deployable"))
    metrics = model.meta.get("test_metrics") or {}
    detail = (f"{model.kind} trained on {model.meta.get('train_rows')} rows "
              f"({', '.join(f'{k}: {v}' for k, v in (model.meta.get('label_origins') or {}).items())}); "
              f"test macro-F1 {metrics.get('macro_f1', 'n/a')}. "
              + ("Active." if active else f"Not active (SEVERITY_MODEL={mode}"
                 + ("" if model.meta.get("deployable") else f"; {model.meta.get('deployable_reason')}") + ") - "
                 "the rule-based engine decides."))
    return {"name": "severity", "task": "Severity estimation",
            "framework": "XGBoost / scikit-learn" if active else "rule-based (Python)",
            "version": model.version if active else SEVERITY_ENGINE_VERSION,
            "status": "active", "is_demo": False, "detail": detail}
