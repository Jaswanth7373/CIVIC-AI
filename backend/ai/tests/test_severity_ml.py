"""ML-assisted severity: damage mask, features, models, explanations, predictor gating, dataset.

Run from backend/:  venv/Scripts/python.exe -m unittest ai.tests.test_severity_ml -v
"""
import math
import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import cv2
import numpy as np

from ai.common import reset_registry
from ai.severity import assess_severity, predict_severity
from ai.severity import predictor
from ai.severity.dataset import COLUMNS, make_row, read_rows, write_rows
from ai.severity.features import FEATURE_GROUPS, FEATURE_NAMES, build_features, feature_vector
from ai.severity.ml_model import LEVELS, OrdinalLogistic, evaluate, fit, level_bands
from ai.vision.damage_mask import estimate_damage_mask

try:
    import xgboost  # noqa: F401
    HAS_XGB = True
except ImportError:  # pragma: no cover
    HAS_XGB = False

TEXT = {"category": "pothole", "confidence": 0.9, "safety_score": 0.8, "urgency_score": 0.6,
        "severity_hint_score": 0.7, "clean_text": "huge pothole near school", "location_mentions": ["school"],
        "impacts": [{"type": "public_safety", "label": "Public Safety", "score": 0.9, "evidence": ["school", "fell"]}],
        "signals": {"critical_hazards": [], "vulnerable": ["school"], "duration_days": 14}}
VISION = {"category": "pothole", "confidence": 0.8, "visual_severity": 0.7,
          "detected_objects": [{"label": "pothole", "confidence": 0.8, "box": [0.2, 0.2, 0.6, 0.6], "area_ratio": 0.16}],
          "damage_mask": {"damaged_pixel_ratio": 0.1, "box_fill_ratio": 0.62},
          "quality": {"is_blurry": False, "is_dark": False}}


def synthetic_dataset(n=480, seed=0):
    """Feature rows whose level follows a known monotone rule (for model mechanics, not for any claim)."""
    rng = np.random.default_rng(seed)
    X, y = [], []
    for _ in range(n):
        f = dict.fromkeys(FEATURE_NAMES, 0.0)
        f.update(has_photo=1.0, visual_severity=rng.random(), text_safety_score=rng.random(), has_text=1.0,
                 location_risk=rng.random(), has_location=1.0, log_nearby=rng.random() * 2)
        risk = 0.45 * f["visual_severity"] + 0.35 * f["text_safety_score"] + 0.2 * f["location_risk"]
        y.append(min(3, int(risk * 4 + rng.normal(0, 0.15))))
        X.append(feature_vector(f))
    return np.array(X), np.clip(np.array(y), 0, 3)


class DamageMaskTests(unittest.TestCase):
    def test_dark_ellipse_inside_the_box_is_measured(self):
        img = np.full((200, 200, 3), 150, np.uint8)
        cv2.ellipse(img, (100, 100), (40, 25), 0, 0, 360, (40, 40, 40), -1)
        result = estimate_damage_mask(img, [{"box": [0.25, 0.3, 0.75, 0.7]}])
        ellipse = math.pi * 40 * 25 / (200 * 200)
        self.assertAlmostEqual(result["damaged_pixel_ratio"], ellipse, delta=0.02)
        self.assertAlmostEqual(result["box_fill_ratio"], ellipse / 0.2, delta=0.1)
        self.assertEqual(result["boxes"], 1)
        self.assertIn("not a physical", result["note"])

    def test_no_boxes_or_flat_region_give_zero(self):
        img = np.full((100, 100, 3), 120, np.uint8)
        self.assertEqual(estimate_damage_mask(img, [])["damaged_pixel_ratio"], 0.0)
        flat = estimate_damage_mask(img, [{"box": [0.1, 0.1, 0.5, 0.5]}])
        self.assertEqual(flat["damaged_pixel_ratio"], 0.0)
        self.assertEqual(estimate_damage_mask(None, [{"box": [0, 0, 1, 1]}])["boxes"], 0)

    def test_overlapping_boxes_are_counted_once(self):
        img = np.full((200, 200, 3), 150, np.uint8)
        cv2.circle(img, (100, 100), 30, (30, 30, 30), -1)
        one = estimate_damage_mask(img, [{"box": [0.25, 0.25, 0.75, 0.75]}])
        two = estimate_damage_mask(img, [{"box": [0.25, 0.25, 0.75, 0.75]}, {"box": [0.3, 0.3, 0.7, 0.7]}])
        self.assertLessEqual(two["damaged_pixel_ratio"], one["damaged_pixel_ratio"] + 1e-6)

    def test_vision_output_carries_the_mask(self):
        from ai.vision import analyze_image

        result = analyze_image(str(Path(__file__).resolve().parents[2] / "sample_data" / "images" / "pothole"
                                   / "pothole_01.jpg"))
        self.assertIn("damage_mask", result)
        self.assertGreater(result["damage_mask"]["damaged_pixel_ratio"], 0.0)


class FeatureTests(unittest.TestCase):
    def test_full_inputs(self):
        f = build_features(category="pothole", vision=VISION, text=TEXT,
                           location_risk={"score": 0.7, "zones": [{"name": "School zone"}], "is_high_traffic": True},
                           nearby_count=3, frequency_count=2, duplicate_count=1)
        self.assertEqual(list(f), FEATURE_NAMES)
        self.assertEqual((f["has_photo"], f["has_text"], f["has_location"]), (1.0, 1.0, 1.0))
        self.assertEqual(f["damaged_pixel_ratio"], 0.1)
        self.assertEqual(f["n_objects"], 1.0)
        self.assertEqual(f["cat_pothole"], 1.0)
        self.assertEqual(f["risk_zone_hit"], 1.0)
        self.assertGreaterEqual(f["sensitive_place_mentions"], 1.0)
        self.assertAlmostEqual(f["log_nearby"], math.log1p(3))
        self.assertAlmostEqual(f["log_duration_days"], math.log1p(14))
        self.assertEqual(f["safety_keyword_count"], 2.0)

    def test_missing_evidence_is_explicit(self):
        f = build_features(category="garbage")
        self.assertEqual((f["has_photo"], f["has_text"], f["has_location"]), (0.0, 0.0, 0.0))
        self.assertEqual(f["visual_severity"], 0.0)
        self.assertGreater(f["category_base_severity"], 0)

    def test_admin_category_uses_its_profile(self):
        f = build_features(category="stray_dogs", category_profile={"base_severity": 70, "public_safety_weight": 0.8})
        self.assertEqual(sum(f[name] for name in FEATURE_GROUPS["category"]), 0.0)
        self.assertEqual((f["category_base_severity"], f["category_safety_weight"]), (0.7, 0.8))


class ModelTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.X, cls.y = synthetic_dataset()

    def _check(self, kind):
        model = fit(kind, self.X[:400], self.y[:400], {"C": 1.0} if kind != "xgboost" else {"n_estimators": 80})
        proba = model.predict_proba(self.X[400:])
        self.assertEqual(proba.shape, (80, 4))
        self.assertTrue(np.allclose(proba.sum(axis=1), 1.0))
        metrics = evaluate(self.y[400:], proba.argmax(axis=1))
        self.assertGreater(metrics["macro_f1"], 0.5)
        return model

    def test_logistic_regression_contributions_are_exact(self):
        model = self._check("logreg")
        row = list(self.X[0])
        cls = int(model.predict_proba([row])[0].argmax())
        values, base = model.contributions(row, cls)
        logit = model.estimator.decision_function(model.scaler.transform([row]))[0][cls]
        self.assertAlmostEqual(values.sum() + base, logit, places=6)

    def test_ordinal_probabilities_are_valid(self):
        model = self._check("ordinal_logreg")
        self.assertIsInstance(model.estimator, OrdinalLogistic)
        values, _ = model.contributions(list(self.X[0]), 0)
        self.assertEqual(len(values), len(FEATURE_NAMES))

    @unittest.skipUnless(HAS_XGB, "xgboost not installed")
    def test_xgboost_treeshap_sums_to_the_margin(self):
        import xgboost as xgb

        model = self._check("xgboost")
        row = list(self.X[1])
        cls = int(model.predict_proba([row])[0].argmax())
        values, base = model.contributions(row, cls)
        margin = model.estimator.get_booster().predict(xgb.DMatrix(np.array([row])), output_margin=True)[0][cls]
        self.assertAlmostEqual(float(values.sum() + base), float(margin), places=4)

    def test_prediction_payload(self):
        model = fit("logreg", self.X, self.y, {"C": 1.0})
        f = dict(zip(FEATURE_NAMES, self.X[5]))
        out = model.predict(f)
        self.assertIn(out["severity"], LEVELS)
        low, high = level_bands()[out["severity"]]
        self.assertTrue(low <= out["score"] <= high)
        self.assertEqual(out["confidence"], out["probabilities"][out["severity"]])
        self.assertTrue(out["contributing_factors"])
        self.assertTrue({"feature", "label", "group", "contribution", "direction"} <= set(out["contributing_factors"][0]))

    def test_ordinal_error_analysis(self):
        m = evaluate([0, 1, 2, 3, 3], [0, 2, 2, 1, 3])
        self.assertEqual(m["ordinal"]["errors_two_or_more_levels"], 1)
        self.assertEqual(m["ordinal"]["critical_under_estimated"], 1)
        self.assertAlmostEqual(m["ordinal"]["mean_absolute_level_error"], 0.6)
        self.assertAlmostEqual(m["ordinal"]["within_one_level"], 0.8)
        self.assertEqual(m["confusion_matrix"]["matrix"][3], [0, 1, 0, 1])
        self.assertTrue({"macro_precision", "macro_recall", "macro_f1", "weighted_f1"} <= set(m))


class PredictorTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.mkdtemp()
        self.path = Path(self._tmp) / "severity_model.joblib"
        self._patch = mock.patch.object(predictor, "model_path", return_value=self.path)
        self._patch.start()
        self._env = mock.patch.dict(os.environ, {}, clear=False)
        self._env.start()
        for key in ("SEVERITY_MODEL", "SEVERITY_SHADOW", "SEVERITY_REVIEW_CONFIDENCE"):
            os.environ.pop(key, None)
        reset_registry()

    def tearDown(self):
        self._patch.stop()
        self._env.stop()
        shutil.rmtree(self._tmp, ignore_errors=True)
        reset_registry()

    def _save(self, deployable, kind="logreg"):
        import joblib

        X, y = synthetic_dataset(200)
        model = fit(kind, X, y, {"C": 1.0})
        joblib.dump({"model": model, "meta": {"deployable": deployable, "deployable_reason": "test",
                                              "version": f"severity-ml-{kind}-test"}}, self.path)

    def kwargs(self, category="pothole"):
        return dict(category=category, vision=VISION, text=TEXT, location_risk={"score": 0.6}, nearby_count=2,
                    frequency_count=1)

    def test_rules_contract_is_preserved_without_a_model(self):
        rules = assess_severity(**self.kwargs())
        result = predict_severity(**self.kwargs())
        for key, value in rules.items():
            self.assertEqual(result[key], value)
        self.assertEqual(result["technique"], "rules")
        self.assertEqual(result["confidence_kind"], "rule_margin")
        self.assertFalse(result["needs_review"])
        self.assertIn("no trained severity model", result["fallback_reason"])
        self.assertTrue(result["contributing_factors"])

    def test_rules_mode_ignores_a_model(self):
        self._save(True)
        os.environ["SEVERITY_MODEL"] = "rules"
        result = predict_severity(**self.kwargs())
        self.assertEqual(result["technique"], "rules")
        self.assertNotIn("ml", result)

    def test_auto_keeps_rules_for_a_non_deployable_model(self):
        self._save(False)
        result = predict_severity(**self.kwargs())
        self.assertEqual(result["technique"], "rules")
        self.assertIn("not deployable", result["fallback_reason"])
        self.assertIn(result["ml"]["severity"], LEVELS)   # evaluated in the shadow, not used

    def test_auto_uses_a_deployable_model(self):
        self._save(True)
        result = predict_severity(**self.kwargs())
        self.assertEqual(result["technique"], "ml-logreg")
        self.assertEqual(result["model_version"], "severity-ml-logreg-test")
        self.assertEqual(result["confidence_kind"], "probability")
        self.assertAlmostEqual(sum(result["probabilities"].values()), 1.0, places=3)
        self.assertIsNone(result["model_note"])
        self.assertIn("rule_based", result)
        self.assertIn("severity model", result["reason"])

    def test_forced_ml_is_marked_experimental(self):
        self._save(False)
        os.environ["SEVERITY_MODEL"] = "ml"
        result = predict_severity(**self.kwargs())
        self.assertTrue(result["technique"].startswith("ml-"))
        self.assertIn("Experimental", result["model_note"])

    def test_hazard_floor_applies_to_the_ml_level(self):
        self._save(True)
        low_model = mock.Mock(return_value={"severity": "low", "score": 10, "confidence": 0.9,
                                            "probabilities": dict(zip(LEVELS, (0.9, 0.05, 0.03, 0.02))),
                                            "contributing_factors": [], "group_contributions": {},
                                            "explanation_method": "x"})
        with mock.patch("ai.severity.ml_model.SeverityModel.predict", low_model):
            result = predict_severity(**self.kwargs("open_manhole"))
        self.assertEqual(result["severity"], "high")
        self.assertTrue(result["floor_applied"])
        self.assertGreaterEqual(result["score"], level_bands()["high"][0])

    def test_review_when_uncertain_or_far_from_the_rules(self):
        self._save(True)
        os.environ["SEVERITY_REVIEW_CONFIDENCE"] = "0.99"
        result = predict_severity(**self.kwargs())
        self.assertTrue(result["needs_review"])
        self.assertEqual(result["review_status"], "needs_human_review")
        self.assertIn("below", result["review_reasons"][0])

    def test_inference_failure_falls_back_to_rules(self):
        self._save(True)
        with mock.patch("ai.severity.ml_model.SeverityModel.predict", side_effect=RuntimeError("boom")):
            result = predict_severity(**self.kwargs())
        self.assertEqual(result["technique"], "rules")
        self.assertIn("inference failed", result["fallback_reason"])


class DatasetTests(unittest.TestCase):
    def test_row_round_trip_has_no_free_text(self):
        row = make_row("x1", "photo_annotation", "high", category="pothole", vision=VISION, text=TEXT)
        self.assertEqual(list(row), COLUMNS)
        self.assertIn(row["rule_severity"], LEVELS)
        tmp = tempfile.mkdtemp()
        try:
            path = Path(tmp) / "d.csv"
            write_rows(path, [row])
            back = read_rows(path)[0]
            self.assertEqual(back["label"], "high")
            self.assertAlmostEqual(back["visual_severity"], 0.7)
            self.assertNotIn("huge pothole", path.read_text(encoding="utf-8"))
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
