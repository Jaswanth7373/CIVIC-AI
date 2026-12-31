"""Grounding DINO (ai/vision/grounding.py) with a fake network: phrases, boxes, merging, and never failing.

Run from backend/:  venv/Scripts/python.exe manage.py test ai.tests.test_grounding
"""
import io
import os
import sys
import unittest
from unittest import mock

import numpy as np

from ai.vision import grounding, grounding_worker

PHOTO = np.zeros((60, 80, 3), dtype=np.uint8)


def fake(hits):
    """``_detect`` that returns ``hits`` = [(phrase, score, box)] and nothing for every other phrase."""
    def detect(img, phrases):
        scores = np.zeros((len(hits), len(phrases)), dtype=np.float32)
        for row, (phrase, score, _) in enumerate(hits):
            if phrase in phrases:
                scores[row, phrases.index(phrase)] = score
        return scores, np.array([box for _, _, box in hits], dtype=np.float32).reshape(-1, 4)
    return mock.Mock(side_effect=detect)


class GroundingTests(unittest.TestCase):
    def run_ground(self, hits, agreement=1.0, **kwargs):
        """``agreement``: CLIP's opinion of every located part (None = CLIP not installed)."""
        detect = fake(hits)
        clip = mock.Mock(side_effect=lambda img, phrase, boxes: None if agreement is None
                         else np.full(len(boxes), agreement))
        with mock.patch.object(grounding, "unavailable_reason", return_value=None), \
                mock.patch.object(grounding, "_detect", detect), mock.patch.object(grounding, "_clip_agreement", clip):
            return grounding.ground(PHOTO, **kwargs), detect

    def test_phrases_come_from_descriptions_in_several_languages(self):
        self.assertEqual(grounding.phrases_from_text("Wires are hanging from the electric pole"), ["wire", "electric pole"])
        self.assertIn("electric pole", grounding.phrases_from_text("bijli ka khamba gir gaya"))
        self.assertIn("wire", grounding.phrases_from_text("सड़क पर बड़ा गड्ढा है और तार लटक रहा है"))
        self.assertEqual(grounding.phrases_from_text(""), [])
        self.assertLessEqual(len(grounding.phrases_from_text("pole wire tree drain bench wall fence pipe")),
                             grounding.MAX_TEXT_PHRASES)

    def test_category_is_located_and_described_things_are_reported(self):
        box, pole = [0.1, 0.2, 0.5, 0.6], [0.7, 0.0, 0.8, 0.9]
        result, detect = self.run_ground(
            [("open manhole", 0.6, box), ("open manhole", 0.5, [0.1, 0.2, 0.5, 0.58]), ("electric pole", 0.7, pole)],
            category="open_manhole", text="open manhole near the pole and the dustbin")
        self.assertEqual(result["status"], "ok")
        self.assertEqual([(o["label"], o["source"]) for o in result["objects"]],
                         [("open manhole", "category"), ("electric pole", "description")])   # overlapping box dropped
        np.testing.assert_allclose(result["objects"][0]["box"], box, atol=1e-3)
        found = {m["phrase"]: m["found"] for m in result["mentioned"]}
        self.assertTrue(found["electric pole"])
        self.assertFalse(found["garbage bin"])
        detect.assert_called_once()

    def test_the_best_box_of_the_category_is_kept_even_with_a_low_score(self):
        weak, strong = [0.1, 0.1, 0.3, 0.3], [0.5, 0.5, 0.9, 0.9]
        result, _ = self.run_ground([("pothole", 0.2, weak), ("pothole", 0.1, strong)], category="pothole")
        self.assertEqual(len(result["objects"]), 1)
        np.testing.assert_allclose(result["objects"][0]["box"], weak, atol=1e-3)
        result, _ = self.run_ground([("pothole", 0.6, weak), ("pothole", 0.5, strong)], category="pothole")
        self.assertEqual(len(result["objects"]), 2)   # two clear potholes

    def test_the_related_phrase_is_context_only(self):
        result, detect = self.run_ground([("hole in road", 0.9, [0.5, 0.5, 0.9, 0.9]), ("pothole", 0.2, [0.1, 0.1, 0.3, 0.3])],
                                         category="pothole")
        self.assertEqual(detect.call_args.args[1], ["pothole", "hole in road"])
        np.testing.assert_allclose(result["objects"][0]["box"], [0.1, 0.1, 0.3, 0.3], atol=1e-3)

    def test_a_described_thing_needs_the_agreement_of_clip(self):
        hits = [("electric pole", 0.7, [0.1, 0.1, 0.2, 0.9])]
        result, _ = self.run_ground(hits, agreement=0.01, text="broken pole")
        self.assertEqual((result["mentioned"][0]["found"], result["objects"]), (False, []))
        result, _ = self.run_ground(hits, agreement=None, text="broken pole")
        self.assertEqual((result["mentioned"], result["objects"]), ([], []))   # nothing could confirm it: say nothing

    def test_nothing_to_look_for(self):
        result, detect = self.run_ground([], category="other", text="please help")
        self.assertEqual(result["status"], "skipped")
        detect.assert_not_called()

    def test_admin_category_uses_its_name(self):
        self.assertEqual(grounding.category_phrases("stray-dogs", "Stray Dogs!"), ("stray dogs",))
        self.assertEqual(grounding.category_phrases("other", "Other"), ())

    def test_a_failing_network_never_raises(self):
        with mock.patch.object(grounding, "unavailable_reason", return_value=None), \
                mock.patch.object(grounding, "_detect", side_effect=RuntimeError("no memory")), \
                self.assertLogs("ai.vision.grounding", "ERROR"):
            result = grounding.ground(PHOTO, category="pothole")
        self.assertEqual((result["status"], result["objects"]), ("error", []))

    def test_exact_box_replaces_only_the_approximate_ones_of_the_category(self):
        clip = {"label": "pothole", "confidence": 0.8, "box": [0, 0, 1, 1], "approximate": True}
        other = {"label": "garbage", "confidence": 0.5, "box": [0, 0, 0.5, 0.5], "approximate": True}
        located = {"objects": [{"label": "pothole", "score": 0.6, "box": [0.2, 0.2, 0.4, 0.4], "source": "category"},
                               {"label": "tree", "score": 0.6, "box": [0.5, 0, 0.9, 0.9], "source": "description"}]}
        merged = grounding.exact_objects([clip, other], located, "pothole")
        self.assertEqual([(o["label"], o["approximate"]) for o in merged], [("pothole", False), ("garbage", True)])
        self.assertEqual(merged[0]["box"], [0.2, 0.2, 0.4, 0.4])
        self.assertEqual(merged[0]["confidence"], 0.8)   # the analysis' own number, not the locator's score
        self.assertEqual(grounding.exact_objects([clip], {"objects": []}, "pothole"), [clip])
        trained = {**clip, "approximate": False}
        self.assertEqual(grounding.exact_objects([trained], located, "pothole", trained=True), [trained])
        self.assertFalse(grounding.exact_objects([trained], located, "pothole")[0] is trained)   # demo heuristics

    def test_switched_off_or_not_installed(self):
        with mock.patch.dict(os.environ, {"GROUNDING_DINO": "off"}):
            self.assertEqual(grounding.ground(PHOTO, category="pothole")["status"], "disabled")
        with mock.patch.dict(os.environ, {"GROUNDING_DINO": "auto"}), \
                mock.patch.object(grounding, "snapshot", return_value=None):
            self.assertEqual(grounding.ground(PHOTO, category="pothole")["status"], "unavailable")
            self.assertIn(grounding.describe()["status"], ("weights_missing", "not_installed"))


class FakeNetwork:
    def detect(self, img, phrases):
        if phrases == ["crash"]:
            raise ValueError("bad question")
        return np.full((1, len(phrases)), float(img.max())), np.array([[0.1, 0.2, 0.3, 0.4]])


class HelperProcessTests(unittest.TestCase):
    def test_questions_are_answered_and_errors_reported(self):
        source, target = io.BytesIO(), io.BytesIO()
        for phrases in (["pole", "wire"], ["crash"], ["pole"]):
            grounding_worker.send(source, img=PHOTO + 7, phrases=np.array(phrases))
        source.seek(0)
        load = mock.Mock(return_value=FakeNetwork())
        grounding_worker.serve(source, target, load)
        target.seek(0)
        first, second, third = (grounding_worker.receive(target) for _ in range(3))
        self.assertEqual(first["scores"].tolist(), [[7.0, 7.0]])
        self.assertIn("bad question", str(second["error"]))
        self.assertEqual(third["scores"].shape, (1, 1))   # an error does not end the helper
        self.assertIsNone(grounding_worker.receive(target))
        load.assert_called_once()

    def test_a_helper_that_dies_is_an_error_and_is_replaced(self):
        real = grounding.subprocess.Popen
        with mock.patch.object(grounding, "snapshot", return_value="unused"), \
                mock.patch.object(grounding.subprocess, "Popen",
                                  side_effect=lambda args, **kw: real([sys.executable, "-c", "pass"], **kw)):
            for _ in range(2):
                with self.assertRaises((RuntimeError, OSError)):
                    grounding._detect(PHOTO, ["pole"])
                self.assertIsNone(grounding._helper)
