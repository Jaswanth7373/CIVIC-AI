"""Search, knowledge graph and agent (``ai.rag``). Offline: no search model is loaded, vectors are made by hand."""
import os
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

import numpy as np

from ai.common import reset_registry
from ai.nlp import analyze_text, classifier
from ai.nlp.text_mining import TopicTermClassifier
from ai.nlp.text_preprocessor import preprocess
from ai.rag import index as index_module
from ai.rag import text_model
from ai.rag.adapters import Vectors
from ai.rag.agent import ComplaintAgent
from ai.rag.encoders import SPLADE_VOCAB, l2
from ai.rag.fusion import rrf
from ai.rag.graph import ComplaintGraph
from ai.rag.index import DENSE, LATE, SPARSE, TFIDF, HybridIndex, VectorTable, encode_missing, maxsim, text_key

NOW = datetime(2026, 12, 16, 12, 0, tzinfo=timezone.utc)   # a Wednesday
CATEGORIES = [{"slug": "pothole", "name": "Pothole", "keywords": ["pothole", "gaddha"]},
              {"slug": "garbage", "name": "Garbage", "keywords": ["garbage", "kachra"]},
              {"slug": "streetlight", "name": "Streetlight", "keywords": ["streetlight"]}]


def document(number, text, category, area, days_ago, *, still_open=True, overdue=False, finished_days_ago=None):
    department = {"pothole": "Roads Department", "garbage": "Waste Management"}.get(category, "Electrical Department")
    return {"id": number, "reference": f"CIV-2026-{number:06d}", "text": text, "category": category,
            "category_name": category.title(), "department": department, "area": area,
            "status": "Assigned" if still_open else "Closed", "severity": "high", "priority": "high",
            "created_at": NOW - timedelta(days=days_ago), "open": still_open, "overdue": overdue,
            "finished_at": None if finished_days_ago is None else NOW - timedelta(days=finished_days_ago)}


DOCUMENTS = [
    document(1, "Deep pothole near the school gate, a bike fell", "pothole", "Kukatpally", 2, overdue=True),
    document(2, "Pothole on the main road filled with water", "pothole", "Kukatpally", 40),
    document(3, "Large pothole beside the bus stop", "pothole", "Ameerpet", 3),
    document(4, "Garbage heap next to the market is not collected", "garbage", "Ameerpet", 1),
    document(5, "Garbage bags dumped near the market", "garbage", "Ameerpet", 5),
    document(6, "Garbage bin overflowing at the market", "garbage", "Dilsukhnagar", 100, still_open=False,
             finished_days_ago=2),
    document(7, "Streetlight not working, the lane is dark", "streetlight", "Dilsukhnagar", 6),
]


def make_agent(documents=DOCUMENTS):
    preps = [preprocess(d["text"]) for d in documents]
    return ComplaintAgent(documents, HybridIndex([d["text"] for d in documents], preps),
                          ComplaintGraph(documents, preps), categories=CATEGORIES, now=NOW)


class FakeAdapters:
    """Stands in for the trained layers: a document "means" pothole (axis 0) or anything else (axis 1)."""

    version = "fake"

    def __init__(self):
        self.calls = 0

    def encode(self, prep, *, query, views=None):
        self.calls += 1
        axis = 0 if "pothole" in prep["normalized"] or "road" in prep["normalized"] else 1
        dense, words = np.zeros(4, np.float32), np.zeros((2, 128), np.float32)
        dense[axis] = 1.0
        words[:, axis] = 1.0
        return Vectors(dense, np.array([axis + 5], np.int32), np.array([1.0], np.float32), words)


class FusionTests(unittest.TestCase):
    def test_formula_and_weights(self):
        fused = rrf({"a": [0.9, 0.5, 0.1], "b": [1.0, 9.0, 0.0]}, weights={"b": 2.0})
        np.testing.assert_allclose(fused, [1 / 61 + 2 / 62, 1 / 62 + 2 / 61, 1 / 63])

    def test_agreement_beats_one_first_place(self):
        fused = rrf({"a": [3, 2, 1], "b": [1, 2, 3], "c": [0, 2, 1]})
        self.assertEqual(int(fused.argmax()), 1)
        self.assertEqual(rrf({}).size, 0)


class IndexTests(unittest.TestCase):
    def setUp(self):
        self.texts = [d["text"] for d in DOCUMENTS]
        self.preps = [preprocess(t) for t in self.texts]

    def test_tfidf_only_search(self):
        index = HybridIndex(self.texts, self.preps)
        self.assertFalse(index.neural)
        hits = index.search(preprocess("streetlight dark"), k=2)
        self.assertEqual(hits[0]["index"], 6)
        self.assertEqual(hits[0]["methods"], {TFIDF: 1})
        self.assertIsNone(hits[0]["relevance"])

    def test_filter_is_respected(self):
        allowed = np.array([False, True, False, False, False, False, False])
        hits = HybridIndex(self.texts, self.preps).search(preprocess("pothole"), k=5, allowed=allowed)
        self.assertEqual([h["index"] for h in hits], [1])
        self.assertEqual(HybridIndex([], []).search(preprocess("pothole")), [])

    def test_hybrid_search_uses_every_method_and_the_cross_encoder(self):
        adapters, table = FakeAdapters(), VectorTable()
        self.assertEqual(encode_missing(table, self.preps, self.texts, adapters), len(self.texts))
        self.assertEqual(encode_missing(table, self.preps, self.texts, adapters), 0)   # cached
        index = HybridIndex(self.texts, self.preps, adapters=adapters, table=table)
        self.assertTrue(index.neural)
        scores = index.scores(preprocess("pothole"))
        self.assertEqual(set(scores), {TFIDF, DENSE, SPARSE, LATE})
        self.assertEqual(index.terms.shape, (len(self.texts), SPLADE_VOCAB))
        judged = {}

        def judge(text, others):
            judged["texts"] = list(others)
            return np.array([5.0 if "school" in o else -5.0 for o in others])
        with mock.patch.object(index_module, "cross_encoder_scores", judge):
            hits = index.search(preprocess("pothole"), k=2)
        self.assertEqual(hits[0]["index"], 0)
        self.assertGreater(hits[0]["relevance"], 0.99)
        self.assertGreater(len(judged["texts"]), 2)   # it orders more candidates than are returned

    def test_text_without_vectors_is_still_found(self):
        adapters, table = FakeAdapters(), VectorTable()
        encode_missing(table, self.preps[:3], self.texts[:3], adapters)
        index = HybridIndex(self.texts, self.preps, adapters=adapters, table=table)
        fused, _ = index.fused(preprocess("streetlight dark lane"))
        self.assertGreater(fused[6], 0)
        self.assertFalse(index.encoded[6])

    def test_encoding_stops_at_the_time_budget(self):
        self.assertLessEqual(encode_missing(VectorTable(), self.preps, self.texts, FakeAdapters(),
                                            budget_seconds=-1.0), 0)

    def test_vectors_survive_saving_and_hold_no_text(self):
        table = VectorTable()
        encode_missing(table, self.preps, self.texts, FakeAdapters())
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "vectors.npz"
            table.save(path)
            loaded = VectorTable.load(path)
            VectorTable().save(path)
            self.assertEqual(VectorTable.load(path).items, {})
        self.assertEqual(set(loaded.items), set(table.items))
        key = text_key(self.texts[0], "fake")
        np.testing.assert_allclose(loaded.items[key].dense, table.items[key].dense)
        np.testing.assert_allclose(loaded.items[key].words, table.items[key].words, atol=0.01)
        self.assertFalse(any("pothole" in k for k in loaded.items))

    def test_maxsim(self):
        documents = np.zeros((2, 3, 2), np.float32)
        documents[0, 0], documents[1, 2] = (1, 0), (0, 1)
        np.testing.assert_allclose(maxsim(np.array([[1, 0], [0, 1]], np.float32), documents), [0.5, 0.5])
        np.testing.assert_allclose(maxsim(np.array([[1, 0]], np.float32), documents), [1.0, 0.0])
        np.testing.assert_allclose(l2([[3.0, 4.0], [0.0, 0.0]]), [[0.6, 0.8], [0.0, 0.0]])


class GraphTests(unittest.TestCase):
    def setUp(self):
        self.graph = make_agent().graph

    def test_links_count_shared_complaints(self):
        node = self.graph.node_ids(category="garbage")
        links = {r["to"]: r for r in self.graph.local(node)}
        self.assertEqual(links["Waste Management"]["complaints"], 3)
        self.assertEqual(links["Ameerpet"]["complaints"], 2)
        self.assertEqual(self.graph.node_ids(category="unknown", area=""), [])

    def test_communities_are_stable_and_counted(self):
        again = make_agent().graph
        self.assertEqual([c["summary"] for c in self.graph.communities], [c["summary"] for c in again.communities])
        self.assertTrue(self.graph.communities)
        for community in self.graph.communities:
            self.assertEqual(community["complaints"], len(community["indices"]))
        found = self.graph.overview(self.graph.node_ids(category="garbage"))
        self.assertIn(("category", "garbage"), found[0]["nodes"])

    def test_no_documents(self):
        graph = ComplaintGraph([], [])
        self.assertEqual(graph.overview(), [])
        self.assertEqual(graph.stats()["complaints"], 0)


class AgentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.agent = make_agent()

    def understood(self, text):
        return self.agent.understand(text)[0]

    def test_understands_conditions(self):
        q = self.understood("open potholes in Kukatpaly last 7 days")   # with a spelling mistake
        self.assertEqual((q.intent, q.category, q.area, q.state), ("search", "pothole", "Kukatpally", "open"))
        self.assertEqual(q.since, NOW - timedelta(days=7))
        q = self.understood("How many garbage complaints were closed last month?")
        self.assertEqual((q.intent, q.category, q.state, q.period), ("count", "garbage", "closed", "last month"))
        self.assertEqual((q.since.month, q.until.month), (11, 12))
        self.assertEqual(self.understood("Which department has the most complaints?").group, "department")

    def test_counts(self):
        result = self.agent.ask("How many potholes are there?")
        self.assertEqual(result["answer"], "There are 3 Pothole complaints: 3 open, 1 overdue.")
        self.assertEqual(result["evidence"], "enough")
        self.assertEqual({c["category"] for c in result["citations"]}, {"Pothole"})

    def test_ranking_in_english_and_hindi(self):
        for question in ("Which area has the most garbage?", "कचरा सबसे ज्यादा कहाँ है"):
            result = self.agent.ask(question)
            self.assertTrue(result["answer"].startswith("Ameerpet is first with 2 of 3 Garbage complaints"), result)
            self.assertEqual({c["area"] for c in result["citations"]}, {"Ameerpet"})

    def test_a_tie_is_called_a_tie(self):
        self.assertIn("share first place", self.agent.ask("Which category has the most complaints?")["answer"])

    def test_closed_questions_use_the_closing_date(self):
        result = self.agent.ask("How many garbage complaints were resolved this week?")
        self.assertEqual(result["answer"], "There is 1 resolved or closed Garbage complaint this week.")

    def test_widens_step_by_step_and_says_so(self):
        result = self.agent.ask("overdue garbage in Ameerpet today")
        self.assertIn("Nothing matched with the period (today) and the status (overdue)", result["answer"])
        self.assertEqual(result["evidence"], "partial")
        self.assertEqual([s["tool"] for s in result["steps"]].count("widen"), 2)
        self.assertEqual({c["area"] for c in result["citations"]}, {"Ameerpet"})

    def test_similar_complaints(self):
        result = self.agent.ask("Show complaints similar to civ-2026-000004")
        self.assertEqual(result["citations"][0]["reference"], "CIV-2026-000005")
        self.assertNotIn("CIV-2026-000004", [c["reference"] for c in result["citations"]])

    def test_unknown_complaint_and_unrelated_question(self):
        self.assertIn("could not find complaint CIV-2026-999999", self.agent.ask("similar to CIV-2026-999999")["answer"])
        result = self.agent.ask("Who won the cricket match?")
        self.assertEqual((result["evidence"], result["citations"]), ("none", []))

    def test_explains_with_figures_and_groups(self):
        result = self.agent.ask("What are the main problems?")
        self.assertEqual(result["intent"], "explain")
        self.assertEqual(sum(f["count"] for f in result["figures"]), len(DOCUMENTS))
        self.assertTrue(result["groups"])
        self.assertEqual([c["category"] for c in result["citations"]], ["Pothole", "Garbage", "Streetlight"])
        self.assertIn("do not prove the cause", self.agent.ask("Why are there so many potholes?")["answer"])

    def test_every_reference_in_an_answer_is_real(self):
        real = {d["reference"] for d in DOCUMENTS}
        for question in ("garbage near market", "potholes in Ameerpet", "dark lane", "similar to CIV-2026-000001"):
            for citation in self.agent.ask(question)["citations"]:
                self.assertIn(citation["reference"], real)

    def test_a_category_or_place_without_complaints_is_not_ignored(self):
        agent = make_agent([d for d in DOCUMENTS if d["category"] != "garbage"])
        self.assertEqual(agent.ask("How many garbage complaints are there?")["evidence"], "none")
        result = self.agent.ask("How many complaints are there in Mumbai?")
        self.assertEqual(result["evidence"], "none")
        self.assertIn("Mumbai", result["answer"])

    def test_named_months(self):
        q = self.understood("potholes in November")
        self.assertEqual((q.since.year, q.since.month, q.until.month, q.unknown_place), (2026, 11, 12, ""))
        self.assertEqual(self.understood("potholes in December 2025").until, NOW.replace(
            year=2026, month=1, day=1, hour=0))

    def test_empty_database(self):
        agent = ComplaintAgent([], HybridIndex([], []), ComplaintGraph([], []), categories=CATEGORIES, now=NOW)
        self.assertEqual(agent.ask("How many potholes?")["evidence"], "none")


class TextMiningVoteTests(unittest.TestCase):
    def test_learns_topics_and_category_terms(self):
        rows = [("pothole on the road", "pothole"), ("deep pothole near road", "pothole"),
                ("garbage dumped in market", "garbage"), ("garbage bin full market", "garbage")] * 6
        model = TopicTermClassifier(n_topics=4).fit([preprocess(t) for t, _ in rows], [label for _, label in rows])
        p = model.predict_proba([preprocess("big pothole"), preprocess("garbage smell")])
        self.assertEqual([model.classes_[i] for i in p.argmax(axis=1)], ["pothole", "garbage"])
        np.testing.assert_allclose(p.sum(axis=1), 1.0)


class AdvancedModeTests(unittest.TestCase):
    def setUp(self):
        reset_registry()
        self.addCleanup(reset_registry)

    def test_weights_and_neighbour_vote(self):
        self.assertAlmostEqual(sum(text_model.WEIGHTS.values()), 1.0)
        vote = text_model.neighbour_vote(np.array([0.3, 0.2, 0.0]), np.array([1, 0, 0]), 2)
        self.assertGreater(vote[1], vote[0])
        np.testing.assert_allclose(text_model.neighbour_vote(np.zeros(2), np.array([0, 1]), 2), [0.5, 0.5])

    def test_missing_models_fall_back_to_tfidf_and_say_so(self):
        with tempfile.TemporaryDirectory() as empty, \
                mock.patch.dict(os.environ, {"TEXT_MODE": "advanced", "RAG_MODEL_DIR": empty, "MODEL_MODE": "demo"}):
            result = analyze_text("Large pothole near the school")
            self.assertEqual(result["category"], "pothole")
            self.assertEqual(result["model_version"], classifier.MODEL_VERSION_DEMO)
            self.assertIn("Advanced text model unavailable", result["fallback_reason"])
            self.assertIn("setup_rag_models.py", result["fallback_reason"])
            self.assertEqual(classifier.describe()["status"], "fallback")


if __name__ == "__main__":
    unittest.main()
