"""Vision V2 engine: taxonomy integrity, duplicate / conflict merging, verification rules, damage analysis, the
report and the panels. The detector and the CLIP checker are replaced by fakes, so these tests need no model
files and say nothing about accuracy (that is measured by scripts/vision_v2/evaluate.py)."""
from unittest import TestCase, mock

import cv2
import numpy as np

from ai.exceptions import ModelUnavailableError
from ai.vision_v2 import config as cfg
from ai.vision_v2 import damage, detectors, engine, taxonomy, verification
from ai.vision_v2.detectors import RawDetection

DEFAULT_SLUGS = {"pothole", "garbage", "drainage", "streetlight", "water_leak", "open_manhole", "road_crack",
                 "fallen_tree", "other"}
THRESHOLDS = {"low": 0.12, "high": {"object": 0.40, "damage": 0.35}, "clip_agree": 0.35, "per_key": {},
              "calibrated": False, "fitted_at": None}


def photo(w=640, h=480):
    img = np.full((h, w, 3), 120, dtype=np.uint8)
    cv2.circle(img, (200, 300), 60, (40, 40, 40), -1)   # something to look at
    return img


def det(key, conf, box, polygon=None, source="yoloe-26s-seg"):
    return RawDetection(key=key, confidence=conf, box=tuple(box), polygon=polygon, source=source, phrase=key)


class FakeDetector:
    source = "fake-open-vocab"

    def __init__(self, detections):
        self.detections = detections
        self.calls = []

    def predict(self, bgr, *, tiled=None, keys=None):
        self.calls.append({"tiled": tiled, "keys": keys})
        found = [RawDetection(**{**d.__dict__, "alternatives": [], "sources": []}) for d in self.detections]
        return [d for d in found if keys is None or d.key in keys]


class FakeChecker:
    version = "fake-clip"

    def __init__(self, scenes, crops):
        self.scenes, self.crops = scenes, crops

    def domain_scores(self, bgr):
        return {"domains": {d.key: self.scenes.get(d.key, 0.01) for d in taxonomy.DOMAINS}, "no_issue": 0.05}

    def verify_crops(self, bgr, detections):
        return [self.crops.get(d.key) for d in detections]


class TaxonomyTests(TestCase):
    def test_twelve_domains_with_objects_and_damage(self):
        self.assertEqual(len(taxonomy.DOMAINS), 12)
        for domain in taxonomy.DOMAINS:
            self.assertTrue(domain.objects, domain.key)
            self.assertTrue(any(o.is_damage for o in domain.objects), f"{domain.key} has no damage types")
            self.assertIn(domain.category, DEFAULT_SLUGS)

    def test_keys_are_unique_and_references_resolve(self):
        keys = [o.key for d in taxonomy.DOMAINS for o in d.objects]
        self.assertEqual(len(keys), len(set(keys)))
        for obj in taxonomy.OBJECTS.values():
            self.assertTrue(obj.prompts)
            self.assertIn(taxonomy.category_for(obj.key), DEFAULT_SLUGS)
            for parent in obj.damage_of:
                self.assertIn(parent, taxonomy.OBJECTS, obj.key)
                self.assertFalse(taxonomy.OBJECTS[parent].is_damage, obj.key)
            if obj.safety:
                self.assertIn(obj.safety, taxonomy.SAFETY_NOTES)

    def test_vocabulary_maps_every_phrase_to_its_object(self):
        prompts, keys = taxonomy.vocabulary()
        self.assertEqual(len(prompts), len(keys))
        self.assertEqual(set(keys), set(taxonomy.OBJECTS))
        self.assertEqual(keys[prompts.index("open manhole")], "drainage.open_manhole")

    def test_safety_wording_never_asserts_a_live_wire(self):
        self.assertIn("cannot show whether", taxonomy.SAFETY_NOTES["electrical"])
        self.assertIn("cannot be measured", taxonomy.SAFETY_NOTES["flood"])
        self.assertIn("cannot show whether a lamp works", taxonomy.SAFETY_NOTES["lighting"])


class MergeTests(TestCase):
    def test_phrasings_of_one_object_are_merged(self):
        merged = detectors.merge_detections([
            det("roads.pothole", 0.5, (10, 10, 100, 100)), det("roads.pothole", 0.3, (12, 12, 102, 98)),
            det("roads.pothole", 0.4, (300, 300, 380, 380)),
        ])
        self.assertEqual(len(merged), 2)
        self.assertEqual(merged[0].confidence, 0.5)

    def test_two_models_finding_one_object_are_both_recorded(self):
        merged = detectors.merge_detections([
            det("roads.pothole", 0.5, (10, 10, 100, 100)),
            det("roads.pothole", 0.6, (11, 11, 99, 101), source="roads:trained"),
        ])
        self.assertEqual(len(merged), 1)
        self.assertEqual(set(merged[0].sources), {"yoloe-26s-seg", "roads:trained"})

    def test_conflicting_label_becomes_an_alternative_not_a_second_object(self):
        merged = detectors.merge_detections([
            det("waste.plastic_bottle", 0.6, (10, 10, 60, 120)), det("waste.glass_bottle", 0.5, (10, 12, 60, 118)),
        ])
        self.assertEqual(len(merged), 1)
        self.assertEqual(merged[0].alternatives[0]["key"], "waste.glass_bottle")

    def test_object_and_damage_on_one_region_are_both_kept(self):
        merged = detectors.merge_detections([
            det("electricity.pole", 0.7, (100, 0, 140, 400)), det("electricity.leaning_pole", 0.5, (100, 0, 140, 400)),
        ])
        self.assertEqual(len(merged), 2)

    def test_tiles_cover_the_image_with_overlap(self):
        tiles = detectors.tiles_for(2000, 1000)
        self.assertEqual(len(tiles), 4)
        self.assertEqual(tiles[0][:2], (0, 0))
        self.assertEqual(tiles[-1][2:], (2000, 1000))
        self.assertGreater(tiles[0][2], 1000)   # overlaps the right-hand tile


class VerificationTests(TestCase):
    def classify(self, conf, clip, sources=("a",), key="roads.pothole", alternatives=()):
        d = det(key, conf, (0, 0, 50, 50))
        d.sources, d.alternatives = list(sources), list(alternatives)
        return verification.classify(d, clip, THRESHOLDS, clip_available=True)

    def test_high_needs_score_and_independent_agreement(self):
        status, reasons = self.classify(0.6, {"probability": 0.7, "top_key": "roads.pothole", "top_probability": 0.7})
        self.assertEqual(status, verification.HIGH)
        self.assertIn("cross-check agrees", reasons[0])

    def test_high_score_with_disagreement_needs_review(self):
        status, reasons = self.classify(0.6, {"probability": 0.1, "top_key": "roads.crack", "top_probability": 0.6})
        self.assertEqual(status, verification.REVIEW)
        self.assertTrue(any("prefers Asphalt crack" in r for r in reasons))

    def test_two_detectors_agreeing_count_as_independent_evidence(self):
        status, _ = self.classify(0.6, None, sources=("yoloe", "roads:trained"))
        self.assertEqual(status, verification.HIGH)

    def test_low_score_is_unidentified(self):
        status, _ = self.classify(0.05, {"probability": 0.9, "top_key": "roads.pothole", "top_probability": 0.9})
        self.assertEqual(status, verification.UNIDENTIFIED)

    def test_background_crop_is_unidentified(self):
        status, _ = self.classify(0.3, {"probability": 0.02, "top_key": "distractor", "top_probability": 0.8})
        self.assertEqual(status, verification.UNIDENTIFIED)

    def test_strong_competing_label_blocks_high_confidence(self):
        status, reasons = self.classify(
            0.6, {"probability": 0.7, "top_key": "roads.pothole", "top_probability": 0.7},
            alternatives=[{"key": "roads.crack", "confidence": 0.55, "source": "x"}])
        self.assertEqual(status, verification.REVIEW)
        self.assertTrue(any("competing label" in r for r in reasons))

    def test_calibrated_per_key_threshold_wins(self):
        thresholds = {**THRESHOLDS, "per_key": {"roads.pothole": 0.7}}
        d = det("roads.pothole", 0.6, (0, 0, 50, 50))
        d.sources = ["a"]
        status, _ = verification.classify(d, {"probability": 0.9, "top_key": "roads.pothole", "top_probability": 0.9},
                                          thresholds, clip_available=True)
        self.assertEqual(status, verification.REVIEW)


AGREE = {"probability": 0.8, "top_key": None, "top_probability": 0.8}


def agree(key):
    return {**AGREE, "top_key": key}


class EngineTests(TestCase):
    def run_engine(self, detections, crops=None, scenes=None, checker=True, **kwargs):
        detector = FakeDetector(detections)
        fake_checker = FakeChecker({"roads": 0.6, "electricity": 0.2} if scenes is None else scenes, crops or {})
        patches = [
            mock.patch.object(detectors, "load_open_vocab", return_value=detector),
            mock.patch.object(engine, "load_clip_checker",
                              return_value=fake_checker if checker else None,
                              side_effect=None if checker else ModelUnavailableError("CLIP: not installed")),
            mock.patch.object(cfg, "load_calibration", return_value=dict(THRESHOLDS)),
            mock.patch.object(detectors, "trained_domain_models", return_value={}),
        ]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)
        return engine.analyze(photo(), **kwargs), detector

    def test_report_for_a_road_with_a_pothole_a_crack_and_a_pole(self):
        polygon = [[150, 250], [250, 250], [250, 350], [150, 350]]
        result, _ = self.run_engine(
            [det("roads.road", 0.7, (0, 200, 640, 480)), det("roads.pothole", 0.6, (150, 250, 250, 350), polygon),
             det("roads.crack", 0.2, (400, 300, 600, 330)), det("electricity.pole", 0.5, (550, 0, 580, 300))],
            crops={"roads.road": agree("roads.road"), "roads.pothole": agree("roads.pothole"),
                   "electricity.pole": agree("electricity.pole"),
                   "roads.crack": {"probability": 0.2, "top_key": "roads.road", "top_probability": 0.5}})
        report = result["report"]
        self.assertEqual(report["primary_domain"], "roads")
        self.assertIn("electricity", report["secondary_domains"])
        by_key = {o["key"]: o for o in report["objects"]}
        self.assertEqual(by_key["roads.pothole"]["status"], verification.HIGH)
        self.assertEqual(by_key["roads.crack"]["status"], verification.REVIEW)
        self.assertEqual(by_key["roads.pothole"]["parent"], by_key["roads.road"]["id"])
        self.assertTrue(by_key["roads.pothole"]["has_mask"])
        self.assertAlmostEqual(by_key["roads.pothole"]["area_ratio"], 100 * 100 / (640 * 480), places=3)
        self.assertEqual(report["damage"]["count"], 2)
        self.assertEqual(report["department"]["category"], "pothole")   # most severe identified damage
        self.assertEqual(report["object_count"], 4)
        self.assertEqual([o["id"] for o in report["objects"]][0], "O1")
        self.assertIn(by_key["roads.crack"]["id"], report["uncertain"])
        self.assertTrue(report["interpretation"][0].startswith("Main domain: Roads"))
        self.assertEqual(set(result["panels"]), {"original", "boxes", "segmentation", "damage"})
        self.assertFalse(report["thresholds"]["calibrated"])
        self.assertTrue(any("not yet calibrated" in line for line in report["human_review"]))

    def test_unidentified_regions_are_not_labelled_and_not_counted_as_damage(self):
        result, _ = self.run_engine([det("roads.pothole", 0.05, (10, 10, 60, 60))])
        report = result["report"]
        self.assertEqual(report["objects"][0]["label"], "Unidentified")
        self.assertEqual(report["objects"][0]["candidate_label"], "Pothole")
        self.assertEqual(report["damage"]["count"], 0)
        self.assertEqual(report["object_count"], 0)
        self.assertEqual(report["unidentified_count"], 1)

    def test_suspected_fallen_wire_asks_for_urgent_qualified_inspection(self):
        result, _ = self.run_engine([det("electricity.hanging_wire", 0.6, (0, 200, 640, 260))],
                                    crops={"electricity.hanging_wire": agree("electricity.hanging_wire")},
                                    scenes={"electricity": 0.7})
        signals = result["report"]["severity_signals"]
        self.assertTrue(signals["urgent_inspection"])
        self.assertEqual(signals["urgent_reasons"], ["electrical"])
        notes = " ".join(result["report"]["human_review"])
        self.assertIn("qualified electrical inspector", notes)
        self.assertNotRegex(notes, r"(?<!component) is live")  # only "cannot show whether ... is live"

    def test_water_coverage_is_a_share_of_the_image_not_a_depth(self):
        result, _ = self.run_engine([det("flooding.flood_water", 0.7, (0, 240, 640, 480))],
                                    crops={"flooding.flood_water": agree("flooding.flood_water")},
                                    scenes={"flooding": 0.8})
        self.assertAlmostEqual(result["report"]["damage"]["water_coverage_ratio"], 0.5, places=2)
        self.assertTrue(any("depth" in line for line in result["report"]["interpretation"]))

    def test_domain_specific_analysis_only_looks_for_that_domain(self):
        result, detector = self.run_engine(
            [det("roads.pothole", 0.6, (10, 10, 60, 60)), det("waste.plastic_bottle", 0.6, (100, 100, 130, 180))],
            domains=["waste"])
        self.assertEqual({o["domain"] for o in result["report"]["objects"]}, {"waste"})
        self.assertEqual(result["report"]["mode"], "domains")
        self.assertTrue(all(k.startswith("waste.") for k in detector.calls[0]["keys"]))

    def test_without_the_cross_check_nothing_is_high_confidence(self):
        result, _ = self.run_engine([det("roads.pothole", 0.9, (10, 10, 60, 60))], checker=False)
        obj = result["report"]["objects"][0]
        self.assertEqual(obj["status"], verification.REVIEW)
        self.assertIn("cross-check unavailable", obj["reasons"])
        self.assertIn("CLIP", result["report"]["models"]["cross_check_error"])

    def test_ground_truth_panel_only_when_ground_truth_is_given(self):
        result, _ = self.run_engine([det("roads.pothole", 0.6, (10, 10, 60, 60))],
                                    ground_truth=[{"key": "roads.pothole", "box": [12, 12, 58, 58]}])
        self.assertIn("ground_truth", result["panels"])
        self.assertEqual(result["report"]["ground_truth"]["objects"], 1)

    def test_empty_photo_reports_no_issue(self):
        result, _ = self.run_engine([], scenes={})
        report = result["report"]
        self.assertIsNone(report["primary_domain"])
        self.assertEqual(report["objects"], [])
        self.assertIn("No civic object", report["interpretation"][0])


class DamageTests(TestCase):
    def test_overlapping_damage_is_counted_once(self):
        objects = [
            {"id": "O1", "key": "roads.pothole", "label": "Pothole", "status": "high_confidence",
             "box": [0, 0, 50, 50], "polygon": None, "area_px": 2500, "area_ratio": 0.25},
            {"id": "O2", "key": "roads.crack", "label": "Asphalt crack", "status": "needs_review",
             "box": [0, 0, 50, 50], "polygon": None, "area_px": 2500, "area_ratio": 0.25},
        ]
        result = damage.analyse(objects, 100, 100)
        self.assertAlmostEqual(result["damaged_area_ratio"], 0.25, places=2)
        self.assertEqual(result["count"], 2)
        self.assertEqual(result["confirmed_count"], 1)


class AvailabilityTests(TestCase):
    def test_missing_weights_are_reported_not_raised(self):
        with mock.patch.object(detectors, "weights_path", return_value=cfg.MODEL_DIR / "missing.pt"):
            status, detail = detectors.open_vocab_status()
            self.assertEqual(status, "missing")
            self.assertIn("vision_v2_setup", detail)
            with self.assertRaises(ModelUnavailableError):
                detectors.load_open_vocab()


class SafetyTests(EngineTests):
    def test_unconfirmed_hazard_is_conditional_and_not_urgent(self):
        result, _ = self.run_engine([det("electricity.broken_insulator", 0.25, (10, 10, 80, 60))],
                                    scenes={"roads": 0.6})
        report = result["report"]
        self.assertEqual(report["objects"][0]["status"], verification.REVIEW)
        self.assertFalse(report["severity_signals"]["urgent_inspection"])
        note = report["damage"]["safety"][0]
        self.assertFalse(note["urgent_inspection"])
        self.assertTrue(note["note"].startswith("If a person confirms the finding"))
