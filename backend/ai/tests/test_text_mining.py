"""Unit tests for ai.nlp.text_mining (TF-IDF + NMF topics, distinctive and emerging terms).

Run from backend/:  venv/Scripts/python.exe -m unittest ai.tests.test_text_mining -v
"""
import unittest
from datetime import datetime, timedelta, timezone

from ai.nlp.corpus import load_complaints
from ai.nlp.text_mining import default_topic_count, mine_complaints, mining_tokens

START = datetime(2026, 1, 1, tzinfo=timezone.utc)


class TextMiningTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        rows = load_complaints()
        cls.documents = [{"text": r["text"], "category": r["label"], "reference": f"C{i}"} for i, r in enumerate(rows)]
        cls.result = mine_complaints(cls.documents)

    def test_contract(self):
        r = self.result
        self.assertEqual(r["status"], "ok")
        self.assertEqual(r["documents"], len(self.documents))
        self.assertEqual(r["topic_count"], default_topic_count(len(self.documents)))
        self.assertEqual(len(r["topics"]), r["topic_count"])
        self.assertEqual(sum(t["documents"] for t in r["topics"]) + r["unassigned_documents"], r["documents"])
        sizes = [t["documents"] for t in r["topics"]]
        self.assertEqual(sizes, sorted(sizes, reverse=True))
        for topic in r["topics"]:
            self.assertTrue(topic["terms"] and topic["label"])
            self.assertLessEqual(len(topic["examples"]), 2)

    def test_topics_recover_civic_categories_without_labels(self):
        # NMF never sees the labels; most topics should still be dominated by one category.
        pure = [t for t in self.result["topics"] if (t["category_purity"] or 0) >= 0.7]
        self.assertGreaterEqual(len(pure), len(self.result["topics"]) // 2)
        dominant = {t["dominant_category"] for t in pure}
        self.assertTrue({"fallen_tree", "open_manhole", "streetlight"} & dominant)

    def test_distinctive_terms_per_category(self):
        terms = self.result["category_terms"]
        self.assertIn("manhole", terms["open_manhole"])
        self.assertIn("tree", terms["fallen_tree"])

    def test_hinglish_is_normalised_before_mining(self):
        self.assertIn("pothole", mining_tokens("Sadak pe bada gaddha hai"))
        self.assertNotIn("please", mining_tokens("Please fix the pothole near the school"))

    def test_emerging_terms(self):
        old = [{"text": "Garbage not collected near the market", "created_at": START + timedelta(days=i)}
               for i in range(10)]
        new = [{"text": "Open manhole without cover on the main road", "created_at": START + timedelta(days=40 + i)}
               for i in range(6)]
        result = mine_complaints(old + new, split_at=START + timedelta(days=30))
        emerging = {row["term"] for row in result["emerging_terms"]}
        self.assertIn("manhole", emerging)
        self.assertNotIn("garbage", emerging)

    def test_too_few_documents(self):
        result = mine_complaints([{"text": "pothole"}, {"text": ""}])
        self.assertEqual(result["status"], "insufficient_data")
        self.assertEqual(result["topics"], [])

    def test_deterministic(self):
        again = mine_complaints(self.documents)
        self.assertEqual([t["label"] for t in again["topics"]], [t["label"] for t in self.result["topics"]])


if __name__ == "__main__":
    unittest.main()
