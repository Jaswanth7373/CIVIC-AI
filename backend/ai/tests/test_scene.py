"""Unit tests for ai.vision.scene (YOLO26 scene context) and its use by the severity engine.

Run from backend/:  venv/Scripts/python.exe -m unittest ai.tests.test_scene -v

The detector is replaced by a fake for the contract tests, so the suite is fast and offline. One test runs the
real pretrained YOLO26n when ``ultralytics`` and ``ml_models/yolo/yolo26n.pt`` are present (skipped otherwise).
"""
import os
import unittest
from pathlib import Path
from unittest import mock

import cv2
import numpy as np

from ai.common import reset_registry
from ai.severity.severity_engine import assess_severity
from ai.vision import analyze_image, scene

BACKEND_DIR = Path(__file__).resolve().parents[2]
SAMPLE = BACKEND_DIR / "sample_data" / "images" / "pothole" / "pothole_01.jpg"


class FakeDetector:
    def __init__(self, detections):
        self.detections = detections

    def detect(self, img):
        return list(self.detections)


PEOPLE_AND_CAR = [
    {"label": "person", "confidence": 0.9, "box": [10, 10, 60, 200]},
    {"label": "person", "confidence": 0.7, "box": [100, 20, 150, 210]},
    {"label": "car", "confidence": 0.8, "box": [200, 100, 400, 300]},
    {"label": "cup", "confidence": 0.95, "box": [0, 0, 5, 5]},          # not a scene class: ignored
]


class SceneLogicTests(unittest.TestCase):
    def test_exposure_formula(self):
        self.assertEqual(scene.exposure_score({}), 0.0)
        self.assertAlmostEqual(scene.exposure_score({"people": 2, "vehicles": 1}), round(1 - np.exp(-2.6 / 2), 3))
        self.assertLess(scene.exposure_score({"vehicles": 1}), scene.exposure_score({"people": 1}))
        self.assertLessEqual(scene.exposure_score({"people": 20}), 1.0)
        self.assertGreater(scene.exposure_score({"people": 20}), scene.exposure_score({"people": 2}))

    def test_build_scene_groups_normalises_and_ignores_other_classes(self):
        result = scene.build_scene(PEOPLE_AND_CAR, 640, 480)
        self.assertEqual(result["counts"], {"people": 2, "vehicles": 1, "animals": 0, "street_furniture": 0})
        self.assertEqual([o["label"] for o in result["objects"]], ["person", "car", "person"])
        for obj in result["objects"]:
            self.assertTrue(all(0.0 <= v <= 1.0 for v in obj["box"]))
        self.assertEqual(result["summary"], "YOLO26 sees 2 people and 1 vehicle near the issue.")

    def test_summary_when_empty(self):
        self.assertIn("no people", scene.build_scene([], 100, 100)["summary"])


class SceneSwitchTests(unittest.TestCase):
    def tearDown(self):
        reset_registry()

    def test_off_is_reported_and_never_loads(self):
        with mock.patch.dict(os.environ, {"YOLO_SCENE": "off"}), \
                mock.patch.object(scene, "SceneDetector", side_effect=AssertionError("must not load")):
            result = scene.detect_scene(np.zeros((32, 32, 3), np.uint8))
        self.assertEqual(result["status"], "disabled")
        self.assertIsNone(result["exposure"])

    def test_auto_without_weights_never_downloads(self):
        with mock.patch.dict(os.environ, {"YOLO_SCENE": "auto", "YOLO_SCENE_WEIGHTS": str(BACKEND_DIR / "nope.pt")}), \
                mock.patch.object(scene, "_installed", return_value=True), \
                mock.patch.object(scene, "SceneDetector", side_effect=AssertionError("must not load")):
            result = scene.detect_scene(np.zeros((32, 32, 3), np.uint8))
            described = scene.describe()
        self.assertEqual(result["status"], "unavailable")
        self.assertIn("download_yolo.py", result["reason"])
        self.assertEqual(described["status"], "weights_missing")

    def test_inference_error_is_contained(self):
        broken = mock.Mock()
        broken.detect.side_effect = RuntimeError("boom")
        with mock.patch.object(scene, "unavailable_reason", return_value=None), \
                mock.patch.object(scene, "load_detector", return_value=broken), \
                self.assertLogs("ai.vision.scene", level="ERROR"):
            result = scene.detect_scene(np.zeros((32, 32, 3), np.uint8))
        self.assertEqual(result["status"], "error")


class SceneIntegrationTests(unittest.TestCase):
    def _analyze_with(self, detections):
        with mock.patch.dict(os.environ, {"MODEL_MODE": "demo"}), \
                mock.patch.object(scene, "unavailable_reason", return_value=None), \
                mock.patch.object(scene, "load_detector", return_value=FakeDetector(detections)):
            return analyze_image(str(SAMPLE))

    def test_analyze_image_carries_the_scene(self):
        result = self._analyze_with(PEOPLE_AND_CAR)
        self.assertEqual(result["scene"]["status"], "ok")
        self.assertEqual(result["scene"]["counts"]["people"], 2)
        self.assertIn("YOLO26 sees 2 people", result["explanation"])
        self.assertEqual(result["category"], analyze_image(str(SAMPLE))["category"])   # civic decision unchanged

    def test_scene_exposure_only_raises_public_safety(self):
        vision = self._analyze_with(PEOPLE_AND_CAR)
        without = {**vision, "scene": {"status": "disabled", "exposure": None}}
        exposed = assess_severity(category="pothole", vision=vision)
        baseline = assess_severity(category="pothole", vision=without)
        self.assertGreater(exposed["score"], baseline["score"])
        self.assertIn("YOLO26 scene exposure", exposed["factors"]["public_safety"]["detail"])
        empty = assess_severity(category="pothole", vision=self._analyze_with([]))
        self.assertEqual(empty["score"], baseline["score"])


@unittest.skipUnless(scene._installed() and (BACKEND_DIR / "ml_models" / "yolo" / "yolo26n.pt").exists(),
                     "ultralytics or ml_models/yolo/yolo26n.pt not available (run scripts/download_yolo.py)")
class RealYolo26Tests(unittest.TestCase):
    def test_pretrained_yolo26_runs_on_a_photo(self):
        with mock.patch.dict(os.environ, {"YOLO_SCENE": "auto"}):
            os.environ.pop("YOLO_SCENE_WEIGHTS", None)
            result = scene.detect_scene(cv2.imread(str(SAMPLE)))
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["model_version"], "yolo26n-coco")
        self.assertIsInstance(result["exposure"], float)


if __name__ == "__main__":
    unittest.main()
