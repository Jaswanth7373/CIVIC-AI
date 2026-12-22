"""Few-shot CLIP adapter (ai/vision/adapter.py) and the analysis report (apps/complaints/services/analysis_report.py).

No model is loaded: the adapter is exercised with small synthetic weights.
"""
import json
import os
import tempfile
from pathlib import Path
from unittest import mock

import numpy as np
from django.test import SimpleTestCase

from ai import config as ai_config
from ai.vision import adapter as adapter_mod
from apps.complaints.services.analysis_report import build_analysis_report

D = 4   # embedding size of the synthetic crops


def _crops(direction):
    v = np.asarray(direction, dtype=np.float64)
    v = v / np.linalg.norm(v)
    return np.tile(v, (10, 1))   # full photo + 9 tiles


def _write(folder, **overrides):
    data = {"classes": ["pothole", "garbage"], "alpha": 0.7, "clip_model": ai_config.CLIP_MODEL,
            "coef": [[5.0, 0, 0, 0, 5.0, 0, 0, 0], [0, 5.0, 0, 0, 0, 5.0, 0, 0]], "intercept": [0.0, 0.0],
            "trained_on": 70}
    data.update(overrides)
    path = Path(folder) / "clip_adapter.json"
    path.write_text(json.dumps(data), encoding="utf-8")
    return path


class AdapterTests(SimpleTestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        adapter_mod._cache.update(key=None, adapter=None)

    def _load(self, **overrides):
        path = _write(self.tmp.name, **overrides)
        with mock.patch.dict(os.environ, {"VISION_ADAPTER_FILE": str(path), "VISION_ADAPTER": "on"}):
            adapter_mod._cache.update(key=None, adapter=None)
            return adapter_mod.load()

    def test_features_are_full_photo_plus_normalised_tile_mean(self):
        crops = _crops([1, 0, 0, 0])
        x = adapter_mod.features(crops)
        self.assertEqual(x.shape, (2 * D,))
        self.assertAlmostEqual(float(np.linalg.norm(x[D:])), 1.0, places=6)

    def test_blend_moves_towards_the_learned_class_and_keeps_unknown_labels(self):
        adapter = self._load()
        zero_shot = {"pothole": 0.2, "garbage": 0.7, "custom_slug": 0.1}
        blended, learned = adapter.blend(zero_shot, _crops([1, 0, 0, 0]))
        self.assertGreater(learned["pothole"], 0.9)
        self.assertGreater(blended["pothole"], blended["garbage"])
        self.assertAlmostEqual(sum(blended.values()), 1.0, places=6)
        self.assertAlmostEqual(blended["custom_slug"], 0.3 * 0.1, places=6)   # zero-shot share x (1 - alpha)

    def test_alpha_zero_returns_the_zero_shot_distribution(self):
        adapter = self._load(alpha=0.0)
        zero_shot = {"pothole": 0.2, "garbage": 0.8}
        blended, _ = adapter.blend(zero_shot, _crops([1, 0, 0, 0]))
        for key, value in zero_shot.items():
            self.assertAlmostEqual(blended[key], value, places=6)

    def test_disabled_missing_mismatched_or_broken_files_are_ignored(self):
        path = _write(self.tmp.name)
        with mock.patch.dict(os.environ, {"VISION_ADAPTER_FILE": str(path), "VISION_ADAPTER": "off"}):
            self.assertIsNone(adapter_mod.load())
        with mock.patch.dict(os.environ, {"VISION_ADAPTER_FILE": str(Path(self.tmp.name) / "none.json")}):
            self.assertIsNone(adapter_mod.load())
        self.assertIsNone(self._load(clip_model="some-other-clip"))
        self.assertIsNone(self._load(intercept=[0.0]))   # shape mismatch
        self.assertIsNone(self._load(alpha=1.5))

    def test_wrong_feature_size_raises_so_the_analyzer_can_skip_it(self):
        adapter = self._load()
        with self.assertRaises(ValueError):
            adapter.predict(np.ones((10, D + 1)))

    def test_model_version_names_the_adapter_only_when_it_is_active(self):
        from ai.vision.model import CLIPZeroShotModel

        model = CLIPZeroShotModel(encoder=None)
        with mock.patch.object(adapter_mod, "load", return_value=None), \
                mock.patch("ai.vision.config.regions_enabled", return_value=True):
            self.assertNotIn("adapter", model.version)
        with mock.patch.object(adapter_mod, "load", return_value=object()), \
                mock.patch("ai.vision.config.regions_enabled", return_value=True):
            self.assertIn("+adapter-1", model.version)


class AnalysisReportTests(SimpleTestCase):
    def test_empty_analysis(self):
        report = build_analysis_report({})
        self.assertEqual(report["review_reasons"], [])
        self.assertIsNone(report["photo"])
        self.assertIsNone(report["text"])

    def test_reasons_mirror_needs_review_and_photo_details_are_kept(self):
        analysis = {
            "fusion": {"needs_review": True, "review_reasons": ["image and text disagree"], "agreement": "disagree",
                       "auto_route": False},
            "severity": {"needs_review": True, "review_reasons": ["low confidence"]},
            "text": {"needs_human_review": True, "review_reasons": ["short text"], "language_name": "Hindi"},
            "vision": {
                "quality_gate": {"retake": True, "issues": [{"code": "blurry", "level": "retake", "message": "Blurry"}]},
                "secondary_categories": [{"category": "garbage", "confidence": 0.4}],
                "review_reasons": ["image confidence 40% is below 75%"],
                "adapter": {"agrees": False, "learned_top": "water_leak", "zero_shot_top": "drainage"},
                "calibration": {"method": "temperature"},
                "consistency": {"photos": 2, "consistent": False},
            },
            "emergency": {"is_emergency": True, "reasons": ["open manhole", "open manhole"], "safety_message": "Keep away"},
        }
        report = build_analysis_report(analysis)
        # text uncertainty only counts for text-only complaints (as AIPrediction.needs_review)
        self.assertEqual(report["review_reasons"], ["image and text disagree", "severity: low confidence"])
        photo = report["photo"]
        self.assertTrue(photo["retake"])
        self.assertEqual(photo["quality_issues"][0]["code"], "blurry")
        self.assertEqual(photo["other_issues"], [{"category": "garbage", "confidence": 0.4}])
        self.assertEqual(photo["safety"], {"is_emergency": True, "reasons": ["open manhole"], "message": "Keep away"})
        self.assertEqual(photo["checks"], {"agrees": False, "learned_top": "water_leak", "zero_shot_top": "drainage"})
        self.assertTrue(photo["calibrated"])
        self.assertEqual((photo["photos"], photo["photos_consistent"]), (2, False))
        self.assertEqual(report["text"]["language"], "Hindi")

    def test_text_only_uncertainty_is_a_reason(self):
        report = build_analysis_report({"text": {"needs_human_review": True, "review_reasons": ["no words"]}})
        self.assertEqual(report["review_reasons"], ["description: no words"])

    def test_malformed_values_do_not_raise(self):
        report = build_analysis_report({"vision": {"quality_gate": "x", "secondary_categories": [None, 3],
                                                   "adapter": None}, "fusion": None})
        self.assertEqual(report["photo"]["quality_issues"], [])
        self.assertEqual(report["photo"]["other_issues"], [])
        self.assertIsNone(report["photo"]["checks"])
