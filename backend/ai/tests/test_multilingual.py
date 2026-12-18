"""Multilingual complaint classification + the fine-tuned DistilBERT text classifier.

Run from backend/:  venv/Scripts/python.exe -m unittest ai.tests.test_multilingual -v

The transformer tests build a *tiny, randomly initialised* DistilBERT and a word-level tokenizer in a
temporary directory, so they exercise fine-tuning, saving, loading, inference, word-occlusion evidence
and the production integration without downloading the real 540 MB checkpoint. They are skipped when
torch / transformers are not installed (demo-only installs).
"""
import csv
import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from ai.common import reset_registry
from ai.config import CIVIC_CLASSES
from ai.nlp import analyze_text, backends, classifier, describe_models
from ai.nlp import transformer_classifier as tc
from ai.nlp.corpus import (MULTILINGUAL_CHALLENGE_CORPUS, MULTILINGUAL_CORPUS, load_complaints, load_multilingual,
                           load_multilingual_challenge)
from ai.nlp.data import build_multilingual
from ai.nlp.text_preprocessor import detect_language, preprocess, tokenize

HAS_TORCH = backends.is_installed("torch") and backends.is_installed("transformers")


class LanguageIdentificationTests(unittest.TestCase):
    def test_native_scripts(self):
        cases = {
            "सड़क पर बड़ा गड्ढा है": "hi",
            "रस्त्यावर मोठा खड्डा आहे": "mr",
            "రోడ్డు మీద పెద్ద గుంత ఉంది": "te",
            "சாலையில் பெரிய குழி உள்ளது": "ta",
            "ರಸ್ತೆಯಲ್ಲಿ ದೊಡ್ಡ ಗುಂಡಿ ಇದೆ": "kn",
            "রাস্তায় বড় গর্ত": "bn",
            "રસ્તા પર મોટો ખાડો છે": "gu",
            "റോഡിൽ വലിയ കുഴി": "ml",
        }
        for text, expected in cases.items():
            self.assertEqual(preprocess(text)["language"], expected, text)

    def test_romanised_and_english_unchanged(self):
        self.assertEqual(preprocess("road pe bada gaddha hai school ke paas")["language"], "hi-en")
        self.assertEqual(preprocess("school daggara pedda gunta undi")["language"], "te-en")
        self.assertEqual(preprocess("Large pothole near the school")["language"], "en")
        self.assertEqual(detect_language([], ""), "und")

    def test_marathi_letter_lla_is_a_marker(self):
        # No marker word, but the Marathi-only letter "ळ" decides.
        self.assertEqual(preprocess("नळाला पाणी")["language"], "mr")

    def test_code_mixed_text_follows_the_dominant_script(self):
        self.assertEqual(preprocess("स्कूल के पास बहुत बड़ा गड्ढा है pothole")["language"], "hi")

    def test_detection_accuracy_on_the_multilingual_corpora(self):
        for rows in (load_multilingual(), load_multilingual_challenge()):
            correct = sum(preprocess(r["text"])["language"] == r["language"] for r in rows)
            self.assertGreaterEqual(correct / len(rows), 0.97)


class NativeTokenisationTests(unittest.TestCase):
    def test_indic_combining_marks_stay_inside_words(self):
        self.assertEqual(tokenize("சாலையில் குழி"), ["சாலையில்", "குழி"])
        self.assertEqual(tokenize("ರಸ್ತೆಯಲ್ಲಿ ಗುಂಡಿ"), ["ರಸ್ತೆಯಲ್ಲಿ", "ಗುಂಡಿ"])
        self.assertEqual(tokenize("মোড়ের কাছে"), ["মোড়ের", "কাছে"])

    def test_native_words_normalise_to_english_keywords(self):
        cases = {
            "स्कूल के पास सड़क पर बड़ा गड्ढा है": {"pothole", "road", "school"},
            "रस्त्यावर मोठा खड्डा आहे": {"pothole", "road"},
            "சாலையில் பெரிய குழி உள்ளது": {"pothole", "road"},
            "ಮ್ಯಾನ್‌ಹೋಲ್ ಮುಚ್ಚಳ ತೆರೆದಿದೆ": {"manhole", "cover"},   # zero-width non-joiner inside the word
            "వీధి కుక్కలు పిల్లలను కరుస్తున్నాయి": {"dog", "child"},
        }
        for text, expected in cases.items():
            self.assertTrue(expected <= set(preprocess(text)["canonical"].split()), text)

    def test_native_stopwords_are_removed(self):
        self.assertNotIn("आहे", preprocess("रस्त्यावर मोठा खड्डा आहे")["tokens"])
        self.assertNotIn("உள்ளது", preprocess("சாலையில் பெரிய குழி உள்ளது")["tokens"])


class MultilingualCorpusTests(unittest.TestCase):
    def test_generator_reproduces_committed_csv(self):
        with open(MULTILINGUAL_CORPUS, encoding="utf-8", newline="") as handle:
            committed = [tuple(row) for row in list(csv.reader(handle))[1:]]
        self.assertEqual(committed, build_multilingual.generate_multilingual())
        with open(MULTILINGUAL_CHALLENGE_CORPUS, encoding="utf-8", newline="") as handle:
            committed = [tuple(row) for row in list(csv.reader(handle))[1:]]
        self.assertEqual(committed, build_multilingual.generate_multilingual_challenge())

    def test_corpus_shape(self):
        rows = load_multilingual()
        per_cell = {}
        for row in rows:
            per_cell[(row["language"], row["label"])] = per_cell.get((row["language"], row["label"]), 0) + 1
            self.assertIn(row["severity"], ("low", "medium", "high", "critical"))
        self.assertEqual({lang for lang, _ in per_cell}, set(build_multilingual.LANGUAGES))
        self.assertEqual({label for _, label in per_cell}, set(CIVIC_CLASSES))
        self.assertTrue(all(n == build_multilingual.ROWS_PER_CLASS for n in per_cell.values()), per_cell)

    def test_challenge_is_disjoint_from_training_data(self):
        training = {r["text"] for r in load_multilingual()} | {r["text"] for r in load_complaints()}
        challenge = load_multilingual_challenge()
        self.assertEqual(len(challenge), 108)
        self.assertFalse(training & {r["text"] for r in challenge})
        self.assertEqual({r["label"] for r in challenge}, set(CIVIC_CLASSES))


class DemoMultilingualClassificationTests(unittest.TestCase):
    def setUp(self):
        self._mode = os.environ.get("MODEL_MODE")
        os.environ["MODEL_MODE"] = "demo"

    def tearDown(self):
        os.environ["MODEL_MODE"] = self._mode or "demo"

    def test_native_script_complaints(self):
        cases = {
            "स्कूल के पास सड़क पर बड़ा गड्ढा है।": ("pothole", "hi"),
            "गटार तुंबले असून सांडपाणी रस्त्यावर वाहत आहे.": ("drainage", "mr"),
            "చెత్త బండి రావడం లేదు.": ("garbage", "te"),
            "மரம் விழுந்து வழி அடைக்கப்பட்டுள்ளது.": ("fallen_tree", "ta"),
            "ಬೀದಿ ದೀಪ ಉರಿಯುತ್ತಿಲ್ಲ.": ("streetlight", "kn"),
        }
        for text, (category, language) in cases.items():
            result = analyze_text(text)
            self.assertEqual((result["category"], result["language"]), (category, language), text)
            self.assertTrue(result["language_name"])

    def test_native_complaint_gets_safety_signals_from_english_keywords(self):
        result = analyze_text("स्कूल के पास मैनहोल का ढक्कन खुला है, कोई भी गिर सकता है।")
        self.assertEqual(result["category"], "open_manhole")
        self.assertIn("school", result["clean_text"] + " " + result["normalized_text"])
        self.assertIn(result["severity_hint"], ("high", "critical"))

    def test_report_tracks_multilingual_accuracy(self):
        import json

        report = json.loads((classifier.model_dir() / "report_demo.json").read_text(encoding="utf-8"))
        self.assertIn("multilingual_challenge", report)
        self.assertEqual(set(report["multilingual_challenge"]["per_language"]), set(build_multilingual.LANGUAGES))


# ---------------------------------------------------------------------------------------------
# Tiny DistilBERT helpers (no downloads)
# ---------------------------------------------------------------------------------------------
TRAIN = [
    ("स्कूल के पास सड़क पर बड़ा गड्ढा है", "pothole"), ("road pe bada gaddha hai", "pothole"),
    ("large pothole near the school", "pothole"), ("சாலையில் பெரிய குழி உள்ளது", "pothole"),
    ("कचरा नहीं उठाया गया है", "garbage"), ("garbage not collected for a week", "garbage"),
    ("చెత్త బండి రావడం లేదు", "garbage"), ("குப்பை அள்ளப்படவில்லை", "garbage"),
    ("ಬೀದಿ ದೀಪ ಉರಿಯುತ್ತಿಲ್ಲ", "streetlight"), ("streetlight not working at night", "streetlight"),
    ("स्ट्रीट लाइट खराब है", "streetlight"), ("వీధి దీపం పనిచేయడం లేదు", "streetlight"),
]


def _build_tiny_base(directory, texts):
    """Save a 2-layer, 32-d DistilBERT + word-level tokenizer covering ``texts`` to ``directory``."""
    from tokenizers import Tokenizer, models, pre_tokenizers
    from transformers import DistilBertConfig, DistilBertModel, PreTrainedTokenizerFast

    specials = ["[PAD]", "[UNK]", "[CLS]", "[SEP]", "[MASK]"]
    words = sorted({w for t in texts for w in preprocess(t)["clean"].split() + preprocess(t)["canonical"].split()})
    vocab = {token: i for i, token in enumerate(specials + words)}
    backend = Tokenizer(models.WordLevel(vocab=vocab, unk_token="[UNK]"))
    backend.pre_tokenizer = pre_tokenizers.WhitespaceSplit()
    tokenizer = PreTrainedTokenizerFast(tokenizer_object=backend, unk_token="[UNK]", pad_token="[PAD]",
                                        cls_token="[CLS]", sep_token="[SEP]", mask_token="[MASK]")
    config = DistilBertConfig(vocab_size=len(vocab), dim=32, hidden_dim=64, n_layers=2, n_heads=2,
                              max_position_embeddings=64, pad_token_id=0)
    DistilBertModel(config).save_pretrained(directory)
    tokenizer.save_pretrained(directory)


@unittest.skipUnless(HAS_TORCH, "torch / transformers not installed")
class TransformerClassifierTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.mkdtemp()
        cls.base = os.path.join(cls._tmp, "tiny-distilbert")
        _build_tiny_base(cls.base, [t for t, _ in TRAIN])
        cls.preps = [preprocess(t) for t, _ in TRAIN]
        cls.labels = [label for _, label in TRAIN]
        cls.model, cls.history = tc.fine_tune(
            cls.preps, cls.labels, base_model=cls.base, log=lambda _m: None,
            hyperparameters={"epochs": 25, "batch_size": 4, "learning_rate": 5e-3, "max_length": 32})

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls._tmp, ignore_errors=True)

    def test_model_input_pairs_surface_and_canonical_text(self):
        prep = preprocess("road pe bada gaddha hai")
        self.assertEqual(tc.model_input(prep), "road pe bada gaddha hai [SEP] road large pothole")
        english = preprocess("large pothole")
        self.assertEqual(tc.model_input(english), "large pothole")

    def test_fine_tuning_learns_the_training_set(self):
        self.assertEqual(len(self.history), 25)
        self.assertLess(self.history[-1]["loss"], self.history[0]["loss"])
        proba = self.model.predict_proba(self.preps)
        self.assertEqual(proba.shape, (len(TRAIN), 3))
        self.assertTrue(all(abs(row.sum() - 1.0) < 1e-5 for row in proba))
        predicted = [self.model.classes_[i] for i in proba.argmax(axis=1)]
        self.assertGreaterEqual(sum(p == t for p, t in zip(predicted, self.labels)) / len(TRAIN), 0.9)

    def test_evidence_terms_are_words_of_the_complaint(self):
        prep = preprocess("स्कूल के पास सड़क पर बड़ा गड्ढा है")
        evidence = self.model.evidence_terms(prep, "pothole", k=3)
        self.assertLessEqual(len(evidence), 3)
        self.assertTrue(set(evidence) <= set(prep["tokens"]))
        self.assertEqual(self.model.evidence_terms(prep, "unknown-label"), [])

    def test_save_and_load_round_trip(self):
        target = Path(self._tmp) / "deployed"
        self.model.save(target, {**self.model.meta, "training_fingerprint": "x"})
        self.assertTrue((target / tc.META_FILE).exists())
        loaded = tc.load(target)
        self.assertEqual(list(loaded.classes_), list(self.model.classes_))
        self.assertTrue(((loaded.predict_proba(self.preps[:3]) - self.model.predict_proba(self.preps[:3])) ** 2)
                        .sum() < 1e-8)
        with self.assertRaises(FileNotFoundError):
            tc.load(Path(self._tmp) / "missing")


@unittest.skipUnless(HAS_TORCH, "torch / transformers not installed")
class ProductionTransformerIntegrationTests(unittest.TestCase):
    """MODEL_MODE=production picks the fine-tuned transformer when its weights exist."""

    @classmethod
    def setUpClass(cls):
        cls._base_tmp = tempfile.mkdtemp()
        base = os.path.join(cls._base_tmp, "tiny")
        _build_tiny_base(base, [t for t, _ in TRAIN] + ["Large pothole near the school entrance"])
        preps = [preprocess(t) for t, _ in TRAIN]
        cls.model, _ = tc.fine_tune(preps, [label for _, label in TRAIN], base_model=base, log=lambda _m: None,
                                    hyperparameters={"epochs": 25, "batch_size": 4, "learning_rate": 5e-3,
                                                     "max_length": 32})

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls._base_tmp, ignore_errors=True)

    def setUp(self):
        self._env = {k: os.environ.get(k) for k in ("MODEL_MODE", "TEXT_CLASSIFIER_BACKEND")}
        os.environ["MODEL_MODE"] = "production"
        os.environ.pop("TEXT_CLASSIFIER_BACKEND", None)
        self._tmp = tempfile.mkdtemp()
        self._dir = mock.patch.object(classifier, "model_dir", return_value=Path(self._tmp))
        self._dir.start()
        reset_registry()

    def tearDown(self):
        self._dir.stop()
        shutil.rmtree(self._tmp, ignore_errors=True)
        for key, value in self._env.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
        os.environ.setdefault("MODEL_MODE", "demo")
        reset_registry()

    def _deploy(self, fingerprint=None):
        from ai.nlp.corpus import training_fingerprint

        self.model.save(classifier.transformer_dir(),
                        {**self.model.meta, "training_fingerprint": fingerprint or training_fingerprint(),
                         "train_rows": len(TRAIN)})

    def test_transformer_is_used_when_trained(self):
        self._deploy()
        failed = backends.Backend(name="fake/st", model=None, error="must not be needed")
        with mock.patch.object(backends, "sentence_transformer", return_value=failed):
            result = analyze_text("स्कूल के पास सड़क पर बड़ा गड्ढा है")
            self.assertFalse(result["is_demo"])
            self.assertIsNone(result["fallback_reason"])
            self.assertTrue(result["model_version"].startswith("ft-"))
            self.assertIn("Fine-tuned multilingual DistilBERT", result["technique"])
            self.assertEqual(result["language"], "hi")
            self.assertIn(result["category"], result["probabilities"])
            self.assertTrue(set(result["evidence_terms"]) <= set(preprocess("स्कूल के पास सड़क पर बड़ा गड्ढा है")["tokens"]))
            info = {m["name"]: m for m in describe_models()}["nlp.text_classifier"]
            self.assertEqual((info["status"], info["is_demo"]), ("active", False))
            self.assertIn("transformers", info["framework"])

    def test_stale_weights_are_used_but_flagged(self):
        self._deploy(fingerprint="older-corpus")
        analyze_text("garbage not collected")
        info = {m["name"]: m for m in describe_models()}["nlp.text_classifier"]
        self.assertIn("older corpus", info["detail"])

    def test_without_weights_the_sentence_transformer_head_explains_why(self):
        from ai.tests.test_nlp import _FakeEncoder

        encoder = backends.Backend(name="sentence-transformers/all-MiniLM-L6-v2", model=_FakeEncoder())
        with mock.patch.object(backends, "sentence_transformer", return_value=encoder):
            result = analyze_text("Large pothole near the school entrance")
            self.assertTrue(result["model_version"].startswith("st-"))
            info = {m["name"]: m for m in describe_models()}["nlp.text_classifier"]
            self.assertIn("Fine-tuned transformer not used", info["detail"])

    def test_forced_transformer_backend_without_weights_falls_back_to_demo(self):
        os.environ["TEXT_CLASSIFIER_BACKEND"] = "transformer"
        result = analyze_text("Large pothole near the school entrance")
        self.assertTrue(result["is_demo"])
        self.assertIn("no fine-tuned transformer", result["fallback_reason"])


if __name__ == "__main__":
    unittest.main()
