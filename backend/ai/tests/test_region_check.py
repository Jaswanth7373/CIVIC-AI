"""The trained check of marked areas (ai/vision/region_check.py) and its use in the region analyzer.

No model is loaded: small synthetic embeddings and weights. The last test checks the installed file.
"""
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np

from ai import config as ai_config
from ai.vision import region_check as check_mod
from ai.vision import structured
from ai.vision.regions import RegionAnalyzer

D = 3
DAMAGED, FINE = [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]
CATS = ["road_crack", "streetlight", "streetlight", "other", None]      # the last label is a context object
DEFECTS = [0, 1, 2, 3]


def _data(**overrides):
    data = {"classes": ["road_crack", "streetlight", "other"], "mix": 0.8, "photo_gate": 0.5, "clip_model": ai_config.CLIP_MODEL,
            "coef": [[9.0, 0, 0, 0, 0, 0], [0, 0, 9.0, 0, 0, 0], [0, 9.0, 0, 0, 0, 0]], "intercept": [0.0, 0.0, 0.0]}
    data.update(overrides)
    return data


def _photo(*crops):
    return np.array(crops, dtype=np.float64)


def _confidence(crops, text, photo, check):
    gated = np.zeros((len(crops), len(CATS)))
    for (crop, label), value in text.items():
        gated[crop, label] = value
    return RegionAnalyzer.region_confidence(gated, crops, DEFECTS, CATS, photo, check)


class RegionCheckTests(unittest.TestCase):
    def setUp(self):
        self.check = check_mod.RegionCheck(_data())

    def test_clean_road_is_not_marked_although_the_text_comparison_sees_a_crack(self):
        crops = _photo(FINE, FINE, FINE)
        conf, used = _confidence(crops, {(1, 0): 0.78, (2, 0): 0.60}, {"road_crack": 0.05, "other": 0.95}, self.check)
        self.assertIs(used, self.check)
        self.assertEqual(conf[:, 0].max(), 0.0)

    def test_damage_stays_marked_and_only_where_it_is(self):
        crops = _photo(DAMAGED, DAMAGED, FINE)
        text = {(1, 0): 0.7, (2, 0): 0.4}
        for photo in ({"road_crack": 0.9, "other": 0.1}, {"road_crack": 0.3, "garbage": 0.6, "other": 0.1}):
            conf, _ = _confidence(crops, text, photo, self.check)       # the main problem / also in the photo
            self.assertGreater(conf[1, 0], 0.8)
            self.assertEqual(conf[2, 0], 0.0)

    def test_a_recognised_problem_keeps_its_place(self):
        crops = _photo(FINE, FINE, FINE)
        photo = {"road_crack": 0.6, "other": 0.4}
        conf, _ = _confidence(crops, {(1, 0): 0.2, (2, 0): 0.9}, photo, self.check)
        self.assertEqual([round(v, 2) for v in conf[:, 0]], [0.0, 0.0, 0.9])
        conf, _ = _confidence(crops, {(1, 0): 0.2, (2, 0): 0.4}, photo, self.check)     # unclear: only the best place
        self.assertEqual(list(conf[:, 0] > 0), [False, False, True])

    def test_an_emergency_needs_evidence_of_the_dangerous_defect_itself(self):
        def emergency(label_confidence, **values):
            det = {"category": "streetlight", "name": "fallen or leaning pole", "emergency": True, "confidence": 0.97,
                   "label_confidence": label_confidence, **values}
            return structured.emergency_assessment([det], "streetlight", [])[0]

        self.assertFalse(emergency(0.3))        # surely electrical, but probably only a broken lamp
        self.assertTrue(emergency(0.6))
        self.assertTrue(emergency(0.6, confidence=0.6))

    def test_one_label_per_category_and_crop(self):
        lamp = [0.0, 0.0, 1.0]
        crops = _photo(lamp, lamp)
        conf, _ = _confidence(crops, {(1, 1): 0.5, (1, 2): 0.4}, {"streetlight": 0.9, "other": 0.1}, self.check)
        self.assertGreater(conf[1, 1], 0.5)
        self.assertEqual(conf[1, 2], 0.0)

    def test_fire_and_unknown_categories_keep_the_text_comparison(self):
        crops = _photo(FINE, FINE)
        conf, _ = _confidence(crops, {(1, 3): 0.77}, {"road_crack": 0.0, "other": 1.0}, self.check)
        self.assertAlmostEqual(conf[1, 3], 0.77)
        self.assertFalse(self.check.knows("other"))
        self.assertFalse(self.check.knows("admin_defined"))

    def test_without_a_check_or_with_other_embeddings_nothing_changes(self):
        crops, text, photo = _photo(FINE, FINE), {(1, 0): 0.78}, {"road_crack": 0.1, "other": 0.9}
        conf, used = _confidence(crops, text, photo, None)
        self.assertIsNone(used)
        self.assertAlmostEqual(conf[1, 0], 0.78)
        with self.assertLogs("ai.vision.regions", "WARNING"):
            conf, used = _confidence(np.ones((2, D + 1)), text, photo, self.check)
        self.assertIsNone(used)
        self.assertAlmostEqual(conf[1, 0], 0.78)

    def test_photo_factor(self):
        self.assertEqual(check_mod.photo_factor(0.1, 0.9, 0.0), 1.0)
        self.assertAlmostEqual(float(check_mod.photo_factor(0.1, 0.9, 0.5)), 0.2)
        self.assertEqual(float(check_mod.photo_factor(0.6, 0.4, 0.5)), 1.0)

    def test_disabled_missing_mismatched_or_broken_files_are_ignored(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "check.json"

            def load(switch="on", **overrides):
                path.write_text(json.dumps(_data(**overrides)), encoding="utf-8")
                check_mod._cache.update(key=None, check=None)
                with mock.patch.dict(os.environ, {"VISION_REGION_CHECK_FILE": str(path), "VISION_REGION_CHECK": switch}):
                    return check_mod.load()

            self.assertIsNotNone(load())
            self.assertIsNone(load("off"))
            with self.assertLogs("ai.vision.region_check", "WARNING"):
                self.assertIsNone(load(clip_model="some-other-clip"))
                self.assertIsNone(load(mix=1.5))
                self.assertIsNone(load(classes=["road_crack", "streetlight", "pothole"]))
            with mock.patch.dict(os.environ, {"VISION_REGION_CHECK_FILE": str(Path(folder) / "none.json")}):
                self.assertIsNone(check_mod.load())
        check_mod._cache.update(key=None, check=None)

    def test_installed_file_covers_every_category(self):
        data = json.loads(check_mod.CHECK_FILE.read_text(encoding="utf-8"))
        check = check_mod.RegionCheck(data)
        self.assertEqual(set(check.classes), set(ai_config.CIVIC_CLASSES))
        self.assertEqual(data["clip_model"], "clip-ViT-B-32")


if __name__ == "__main__":
    unittest.main()
