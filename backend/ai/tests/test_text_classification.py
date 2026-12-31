"""Advanced text classification: review status, alternatives, preprocessing, split, training controls.

Run from backend/:  venv/Scripts/python.exe -m unittest ai.tests.test_text_classification -v
"""
import os
import shutil
import tempfile
import unittest
from collections import Counter
from unittest import mock

from ai.nlp import analyze_text, backends, review_reasons
from ai.nlp import transformer_classifier as tc
from ai.nlp.corpus import stratified_split, training_complaints
from ai.nlp.text_preprocessor import preprocess

HAS_TORCH = backends.is_installed("torch") and backends.is_installed("transformers")


class PredictionOutputTests(unittest.TestCase):
    def test_confident_prediction_is_auto_classified(self):
        result = analyze_text("Large pothole near the school entrance causing traffic problems.")
        self.assertEqual(result["category"], "pothole")
        self.assertEqual(result["review_status"], "auto_classified")
        self.assertFalse(result["needs_human_review"])
        self.assertEqual(result["review_reasons"], [])
        self.assertEqual(len(result["alternatives"]), 3)
        self.assertNotIn("pothole", [a["category"] for a in result["alternatives"]])
        self.assertTrue(all(a["confidence"] <= result["confidence"] for a in result["alternatives"]))
        self.assertTrue({"category", "label", "confidence"} <= set(result["alternatives"][0]))
        self.assertIn("pothole", result["important_terms"])
        self.assertGreaterEqual(result["prediction_time_ms"], 0)
        self.assertTrue(result["model_version"])

    def test_vague_text_needs_human_review(self):
        result = analyze_text("the thing near my house is bad")
        self.assertEqual(result["review_status"], "needs_human_review")
        self.assertTrue(result["needs_human_review"])
        self.assertTrue(result["review_reasons"])
        self.assertIn("Needs human review", result["explanation"])
        self.assertTrue(result["category"])   # still filled (API compatibility) - a suggestion only

    def test_disagreement_with_the_word_based_model_needs_review(self):
        result = {"category": "pothole", "confidence": 0.8, "alternatives": [{"category": "garbage", "confidence": 0.1}]}
        votes = {"logistic_regression": {"drainage": 0.2, "pothole": 0.1}}
        self.assertEqual(len(review_reasons({**result, "component_probabilities": votes})), 1)
        votes = {"logistic_regression": {"pothole": 0.2, "drainage": 0.1}}
        self.assertEqual(review_reasons({**result, "component_probabilities": votes}), [])
        self.assertEqual(review_reasons(result), [])   # models without this voter are not affected

    def test_empty_text_needs_review(self):
        result = analyze_text("")
        self.assertTrue(result["needs_human_review"])
        self.assertIn("no classifiable words", " ".join(result["review_reasons"]))

    def test_thresholds_are_configurable(self):
        result = {"category": "pothole", "confidence": 0.6,
                  "alternatives": [{"category": "road_crack", "confidence": 0.3}]}
        self.assertEqual(review_reasons(result), [])
        with mock.patch.dict(os.environ, {"TEXT_REVIEW_CONFIDENCE": "0.7"}):
            self.assertIn("review threshold", review_reasons(result)[0])
        with mock.patch.dict(os.environ, {"TEXT_REVIEW_MARGIN": "0.4"}):
            self.assertIn("apart", review_reasons(result)[0])


class PreprocessingTests(unittest.TestCase):
    def test_html_and_entities_are_removed(self):
        prep = preprocess("<p>Open <b>manhole</b> &amp; no cover</p><script>alert(1)</script>")
        self.assertEqual(prep["clean"], "open manhole no cover")

    def test_comparison_signs_are_not_mistaken_for_tags(self):
        self.assertEqual(preprocess("pothole < 2 m and > 1 m deep")["clean"], "pothole 2 m and 1 m deep")

    def test_duplicate_whitespace_and_unicode_are_normalised(self):
        self.assertEqual(preprocess("Ｌａｒｇｅ   pothole\t\n near   school")["clean"], "large pothole near school")

    def test_meaningful_context_words_are_kept(self):
        tokens = preprocess("The road is not safe, no light, unsafe and dangerous")["tokens"]
        for word in ("not", "no", "unsafe", "dangerous"):
            self.assertIn(word, tokens)


class SplitTests(unittest.TestCase):
    def test_split_is_disjoint_deterministic_and_stratified(self):
        rows, _ = training_complaints()
        train, val, test = stratified_split(rows)
        self.assertEqual(len(train) + len(val) + len(test), len(rows))
        self.assertFalse(set(train) & set(val) or set(train) & set(test) or set(val) & set(test))
        self.assertEqual((train, val, test), stratified_split(rows))
        self.assertAlmostEqual(len(test) / len(rows), 0.15, delta=0.01)
        whole = Counter(r["label"] for r in rows)
        part = Counter(rows[i]["label"] for i in test)
        for label, n in whole.items():
            self.assertAlmostEqual(part[label] / len(test), n / len(rows), delta=0.02)
        self.assertEqual({rows[i]["language"] for i in test}, {r["language"] for r in rows})


class TrainingControlTests(unittest.TestCase):
    def test_balanced_class_weights(self):
        self.assertEqual(tc.class_weights(["a", "a", "b", "b"], ["a", "b"]), [1.0, 1.0])
        weights = tc.class_weights(["a", "a", "a", "b"], ["a", "b"])
        self.assertAlmostEqual(weights[0], 4 / 6)
        self.assertAlmostEqual(weights[1], 2.0)

    def test_macro_f1(self):
        self.assertEqual(tc._macro_f1([0, 1, 1], [0, 1, 1], 2), 1.0)
        self.assertAlmostEqual(tc._macro_f1([0, 0, 1, 1], [0, 1, 1, 1], 2), (2 / 3 + 0.8) / 2)


@unittest.skipUnless(HAS_TORCH, "torch / transformers not installed")
class EarlyStoppingTests(unittest.TestCase):
    def test_validation_drives_best_checkpoint_and_early_stopping(self):
        from ai.tests.test_multilingual import TRAIN, _build_tiny_base

        tmp = tempfile.mkdtemp()
        try:
            base = os.path.join(tmp, "tiny")
            _build_tiny_base(base, [t for t, _ in TRAIN])
            preps = [preprocess(t) for t, _ in TRAIN]
            labels = [label for _, label in TRAIN]
            # learning rate 0: validation never improves after epoch 1 -> stop after 1 + patience epochs
            model, history = tc.fine_tune(preps, labels, val_preps=preps, val_labels=labels, base_model=base,
                                          log=lambda _m: None,
                                          hyperparameters={"epochs": 10, "patience": 2, "learning_rate": 0.0,
                                                           "batch_size": 4, "max_length": 32})
            self.assertEqual(len(history), 3)
            self.assertTrue(model.meta["stopped_early"])
            self.assertEqual(model.meta["best_epoch"], 1)
            self.assertIn("val_macro_f1", history[0])
            self.assertEqual(model.meta["label2id"], {c: i for i, c in enumerate(sorted(set(labels)))})
            # a learning model keeps the weights of its best validation epoch
            model, history = tc.fine_tune(preps, labels, val_preps=preps, val_labels=labels, base_model=base,
                                          log=lambda _m: None,
                                          hyperparameters={"epochs": 20, "patience": 20, "learning_rate": 5e-3,
                                                           "batch_size": 4, "max_length": 32})
            best = max(h["val_macro_f1"] for h in history)
            self.assertEqual(model.meta["best_val_macro_f1"], best)
            predicted = [model.classes_[i] for i in model.predict_proba(preps).argmax(axis=1)]
            self.assertAlmostEqual(tc._macro_f1([sorted(set(labels)).index(x) for x in labels],
                                                [sorted(set(labels)).index(x) for x in predicted], 3), best, places=3)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
