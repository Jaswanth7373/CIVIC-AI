"""Real-world vision upgrade: region analysis, structured output, quality gate, calibration, fusion gate, golden set.

Fast tests use a deterministic fake CLIP encoder. ``GoldenSetTests`` run the real CLIP model on the golden photos
(``sample_data/golden``) and are skipped when the CLIP weights are not cached locally (e.g. on CI); set
``GOLDEN_TESTS=0`` to skip them anyway.
"""
import os
import unittest
from pathlib import Path
from unittest import mock

import cv2
import numpy as np

from ai.multimodal import fuse_predictions
from ai.pipeline import assess_emergency
from ai.vision import analyze_image
from ai.vision import calibration as calib
from ai.vision import config as vcfg
from ai.vision import model as vision_model
from ai.vision import structured as st
from ai.vision.defects import CONTEXT_OBJECTS, DEFECTS, safety_message
from ai.vision.quality import assess_quality, enhance_low_light
from ai.vision.preprocessing import image_quality
from ai.vision.regions import RegionAnalyzer, crop_boxes

from .test_vision import fresh_state, sample

BACKEND = Path(__file__).resolve().parents[2]
GOLDEN = BACKEND / "sample_data" / "golden"


class FakeRegionEncoder:
    """Texts: each defect / context label gets its own axis. Images: the axis is chosen by the mean colour of the
    crop - red crops look like ``red_label``, green crops like ``green_label``, everything else like ``grey``."""

    def __init__(self, red_label="pothole", green_label="intact_pole", grey_label="normal_road"):
        self.labels = list(DEFECTS) + list(CONTEXT_OBJECTS)
        self.axis = {}
        for i, d in enumerate(DEFECTS.values()):
            for p in d.prompts:
                self.axis[p] = i
        for j, (k, texts) in enumerate(CONTEXT_OBJECTS.items()):
            for p in texts:
                self.axis[p] = len(DEFECTS) + j
        self.colour_label = {"red": red_label, "green": green_label, "grey": grey_label}
        self.dims = len(self.labels) + 4

    def encode(self, items, convert_to_numpy=True, normalize_embeddings=True, show_progress_bar=False, **_):
        rows = []
        for item in items:
            v = np.full(self.dims, 0.001)
            if isinstance(item, str):
                v[self.axis.get(item, self.dims - 1)] = 1.0
            else:
                arr = np.asarray(item).astype(float)
                inner = arr[arr.sum(axis=2) != 3 * 114]   # ignore the letterbox padding
                r, g, b = inner.mean(axis=0) if len(inner) else (0, 0, 0)
                key = "red" if r > g + 40 and r > b + 40 else "green" if g > r + 40 and g > b + 40 else "grey"
                v[self.labels.index(self.colour_label[key])] = 1.0
            rows.append(v / np.linalg.norm(v))
        return np.stack(rows)


def scene(red=None, green=None, size=(480, 640)):
    """Grey 'road' image with an optional red (defect) and green (intact object) rectangle [x1, y1, x2, y2]."""
    img = np.full((*size, 3), 128, np.uint8)
    noise = np.random.default_rng(0).integers(-12, 12, img.shape)
    img = np.clip(img.astype(int) + noise, 0, 255).astype(np.uint8)
    if red:
        x1, y1, x2, y2 = red
        img[y1:y2, x1:x2] = (30, 30, 220)
    if green:
        x1, y1, x2, y2 = green
        img[y1:y2, x1:x2] = (40, 200, 40)
    return img


class RegionAnalyzerTests(unittest.TestCase):
    def test_crop_layout_covers_the_image_with_overlapping_tiles(self):
        boxes = crop_boxes(640, 480)
        self.assertEqual(len(boxes), 10)
        self.assertEqual(boxes[0], ("full", [0, 0, 640, 480]))
        self.assertEqual(boxes[1][1], [0, 0, 320, 240])
        self.assertEqual(boxes[-1][1], [320, 240, 640, 480])

    def test_defect_region_is_found_and_intact_object_is_only_context(self):
        analyzer = RegionAnalyzer(FakeRegionEncoder(red_label="pothole", green_label="intact_pole"))
        img = scene(red=(340, 260, 620, 470), green=(20, 0, 300, 230))
        result = analyzer.analyze(img)
        labels = {r["label"] for r in result["regions"]}
        self.assertIn("pothole", labels)
        self.assertNotIn("streetlight", labels)
        self.assertIn("intact_pole", {o["label"] for o in result["scene_objects"]})
        self.assertGreater(result["label_probs"]["pothole"], result["label_probs"]["streetlight"])

    def test_contrast_gate_suppresses_a_pole_defect_that_looks_like_an_intact_pole(self):
        # every crop looks exactly like an intact pole: the fallen-pole label must not be credited
        analyzer = RegionAnalyzer(FakeRegionEncoder(red_label="intact_pole", green_label="intact_pole",
                                                    grey_label="intact_pole"))
        result = analyzer.analyze(scene(red=(0, 0, 640, 480)))
        self.assertEqual(result["regions"], [])
        self.assertEqual(max(result["label_probs"], key=result["label_probs"].get), "other")

    def test_production_clip_model_uses_regions_and_reports_structured_output(self):
        fresh_state()
        encoder = FakeRegionEncoder(red_label="fallen_pole", green_label="intact_pole")
        with mock.patch.dict(os.environ, {"MODEL_MODE": "production", "VISION_REGIONS": "on", "VISION_TTA": "off",
                                          "VISION_CALIBRATION_FILE": "does-not-exist.json"}), \
                mock.patch.object(vision_model, "load_yolo_model",
                                  side_effect=vision_model.ModelUnavailableError("YOLO: test")), \
                mock.patch.object(vision_model, "load_clip_encoder", return_value=encoder):
            r = analyze_image(scene(red=(100, 200, 560, 470)))
        fresh_state()
        self.assertTrue(r["model_version"].startswith("clip-regions-"))
        self.assertEqual(r["primary_category"], "streetlight")
        self.assertTrue(r["detections"])
        det = r["detections"][0]
        self.assertEqual(det["label"], "fallen_pole")
        self.assertTrue(det["is_defect"])
        self.assertEqual(len(det["bbox"]), 4)
        self.assertTrue(r["is_emergency"])
        self.assertIn("112", r["safety_message"])
        self.assertIsNone(r["shadow"])   # off by default

    def test_shadow_mode_records_the_legacy_answer_without_changing_the_decision(self):
        fresh_state()
        encoder = FakeRegionEncoder(red_label="fallen_pole", green_label="intact_pole")
        with mock.patch.dict(os.environ, {"MODEL_MODE": "production", "VISION_REGIONS": "on", "VISION_TTA": "off",
                                          "VISION_SHADOW": "on", "VISION_CALIBRATION_FILE": "does-not-exist.json"}), \
                mock.patch.object(vision_model, "load_yolo_model",
                                  side_effect=vision_model.ModelUnavailableError("YOLO: test")), \
                mock.patch.object(vision_model, "load_clip_encoder", return_value=encoder):
            r = analyze_image(scene(red=(100, 200, 560, 470)))
        fresh_state()
        self.assertEqual(r["primary_category"], "streetlight")
        shadow = r["shadow"]
        self.assertTrue(shadow["model_version"].startswith("clip-zero-shot:"))
        self.assertIn("category", shadow)
        self.assertEqual(shadow["agrees"], shadow["category"] == r["category"])


class StructuredOutputTests(unittest.TestCase):
    def setUp(self):
        fresh_state()

    def test_demo_result_has_the_structured_contract(self):
        r = analyze_image(sample("pothole"))
        for key in ("detections", "scene_objects", "primary_category", "secondary_categories", "is_emergency",
                    "needs_review", "review_reasons", "quality_gate", "raw_confidence", "calibration"):
            self.assertIn(key, r)
        self.assertEqual(r["primary_category"], r["category"])
        for det in r["detections"]:
            self.assertTrue(det["is_defect"])
            x, y, w, h = det["bbox"]
            self.assertAlmostEqual(det["box"][2], round(x + w, 4), places=3)

    def test_demo_image_alone_never_auto_routes(self):
        r = analyze_image(sample("pothole"))
        self.assertTrue(r["needs_review"])
        self.assertTrue(any("demo" in reason for reason in r["review_reasons"]))

    def test_primary_score_prefers_severe_central_defects(self):
        mild = st.primary_score(0.8, 0.30, 1.0, "road_crack")
        severe = st.primary_score(0.8, 0.30, 1.0, "open_manhole")
        corner = st.primary_score(0.8, 0.30, 0.6, "open_manhole")
        self.assertGreater(severe, mild)
        self.assertGreater(severe, corner)

    def test_secondary_emergency_needs_strong_evidence(self):
        weak = [{"category": "streetlight", "label": "fallen_pole", "name": "fallen pole", "confidence": 0.6,
                 "emergency": True}]
        self.assertFalse(st.emergency_assessment(weak, "garbage", [{"category": "streetlight"}])[0])
        strong = [{**weak[0], "confidence": 0.8}]
        self.assertTrue(st.emergency_assessment(strong, "garbage", [{"category": "streetlight"}])[0])
        self.assertTrue(st.emergency_assessment(weak, "streetlight", [])[0])


class QualityGateTests(unittest.TestCase):
    def photo(self):
        return cv2.imread(str(sample("pothole")))

    def test_good_photo_passes(self):
        img = self.photo()
        gate = assess_quality(img, image_quality(img))
        self.assertFalse(gate["retake"], gate)

    def test_blur_dark_small_and_glare_ask_for_a_retake_with_a_specific_message(self):
        img = self.photo()
        cases = {
            "blurry": cv2.GaussianBlur(img, (0, 0), 9),
            "too_dark": (img * 0.06).astype(np.uint8),
            "low_resolution": cv2.resize(img, (200, 150)),
            "overexposed": np.full_like(img, 253),
        }
        for code, degraded in cases.items():
            with self.subTest(code=code):
                gate = assess_quality(degraded, image_quality(degraded))
                retake = [i for i in gate["issues"] if i["level"] == "retake"]
                self.assertIn(code, [i["code"] for i in retake])
                self.assertTrue(all(len(i["message"]) > 20 for i in retake))

    def test_screenshot_with_flat_ui_bars_is_flagged(self):
        img = self.photo().copy()
        h = img.shape[0]
        img[: int(h * 0.08)] = (20, 20, 20)
        img[-int(h * 0.08):] = (250, 250, 250)
        gate = assess_quality(img, image_quality(img))
        self.assertIn("screenshot", [i["code"] for i in gate["issues"]])

    def test_low_light_enhancement_brightens(self):
        dark = (self.photo() * 0.15).astype(np.uint8)
        self.assertGreater(enhance_low_light(dark).mean(), dark.mean() * 1.5)


class CalibrationTests(unittest.TestCase):
    def test_temperature_keeps_ranking_and_flattens(self):
        probs = {"a": 0.9, "b": 0.08, "c": 0.02}
        flat = calib.apply_temperature(probs, 2.0)
        self.assertEqual(max(flat, key=flat.get), "a")
        self.assertLess(flat["a"], 0.9)
        self.assertAlmostEqual(sum(flat.values()), 1.0)

    def test_fit_recovers_overconfidence(self):
        # a model that says 0.95 but is right only 60% of the time must get T > 1
        samples = [({"a": 0.95, "b": 0.05}, "a")] * 6 + [({"a": 0.95, "b": 0.05}, "b")] * 4
        self.assertGreater(calib.fit_temperature(samples), 1.5)

    def test_ece(self):
        self.assertEqual(calib.expected_calibration_error([(0.9, True)] * 9 + [(0.9, False)]), 0.0)
        self.assertGreater(calib.expected_calibration_error([(0.9, False)] * 10), 0.8)

    def test_demo_is_not_calibrated_unless_asked(self):
        with mock.patch.object(calib, "load_table", return_value={"v": {"method": "temperature", "temperature": 3}}):
            self.assertIsNone(calib.entry_for("v", is_demo=True))
            self.assertIsNotNone(calib.entry_for("v", is_demo=False))


class FusionGateTests(unittest.TestCase):
    def image(self, category, conf, detections):
        probs = {c: (conf if c == category else (1 - conf) / 8) for c in
                 ["pothole", "garbage", "drainage", "streetlight", "water_leak", "open_manhole", "road_crack",
                  "fallen_tree", "other"]}
        return {"category": category, "confidence": conf, "probabilities": probs, "detections": detections,
                "quality": {}, "quality_gate": {"retake": False}}

    def text(self, category, conf):
        return {"category": category, "confidence": conf, "probabilities": {category: conf, "other": 1 - conf}}

    def test_text_wins_when_the_image_category_has_no_defect_region(self):
        image = self.image("streetlight", 0.7, [])        # e.g. an intact pole dominated the photo
        fused = fuse_predictions(image, self.text("pothole", 0.9))
        self.assertEqual(fused["category"], "pothole")
        self.assertTrue(fused["text_preferred"])
        self.assertNotIn("image and text are both confident but disagree", fused["review_reasons"])

    def test_real_conflict_goes_to_review(self):
        image = self.image("streetlight", 0.9, [{"category": "streetlight", "confidence": 0.9, "is_defect": True}])
        fused = fuse_predictions(image, self.text("pothole", 0.9))
        self.assertTrue(fused["needs_review"])
        self.assertEqual(fused["routing_decision"], "triage")

    def test_gate_requires_confidence_and_margin(self):
        det = [{"category": "pothole", "confidence": 0.9, "is_defect": True}]
        agree = fuse_predictions(self.image("pothole", 0.9, det), self.text("pothole", 0.95))
        self.assertTrue(agree["auto_route"], agree["gate_reasons"])
        strict = fuse_predictions(self.image("pothole", 0.9, det), self.text("pothole", 0.95),
                                  config={"auto_route_min_confidence": 0.999})
        self.assertFalse(strict["auto_route"])
        self.assertTrue(strict["gate_reasons"])


class EmergencyTests(unittest.TestCase):
    def test_text_hazard_or_image_defect(self):
        text = {"signals": {"critical_hazards": ["live wire"]}, "clean_text": "live wire on road"}
        self.assertTrue(assess_emergency(None, text, {"category": "streetlight"})["is_emergency"])
        vision = {"is_emergency": True, "emergency_reasons": ["fallen pole visible (90%)"]}
        e = assess_emergency(vision, None, {"category": "streetlight"})
        self.assertTrue(e["is_emergency"])
        self.assertIn("112", e["safety_message"])
        self.assertFalse(assess_emergency({"is_emergency": False}, {"signals": {}}, {})["is_emergency"])

    def test_safety_message(self):
        self.assertIn("112", safety_message("open_manhole"))


def _clip_available():
    if os.environ.get("GOLDEN_TESTS", "auto") == "0":
        return False
    try:
        import sentence_transformers  # noqa: F401
    except ImportError:
        return False
    return vision_model.clip_is_cached() and (GOLDEN / "manifest.json").is_file()


@unittest.skipUnless(_clip_available(), "CLIP weights not cached locally (or GOLDEN_TESTS=0): golden set skipped")
class GoldenSetTests(unittest.TestCase):
    """The real-world golden cases with the real CLIP model (scripts/evaluate_golden.py prints the report)."""

    @classmethod
    def setUpClass(cls):
        import importlib.util

        spec = importlib.util.spec_from_file_location("evaluate_golden", BACKEND / "scripts" / "evaluate_golden.py")
        cls.golden = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.golden)
        cls.env = mock.patch.dict(os.environ, {"MODEL_MODE": "production", "VISION_REGIONS": "on",
                                               "VISION_TTA": "on"})
        cls.env.start()
        fresh_state()

    @classmethod
    def tearDownClass(cls):
        cls.env.stop()
        fresh_state()

    def test_golden_cases(self):
        for case in self.golden.load_cases():
            with self.subTest(file=case["file"]):
                result = self.golden.run_case(case)
                failures = [(k, d) for k, ok, d in self.golden.check(case, result) if not ok]
                self.assertEqual(failures, [], case["description"])
