"""GraphRAG: a knowledge graph of the complaints, its communities, and answers taken from it.

Plain search finds single complaints. A graph also answers "what belongs together": which areas share a problem,
which department carries it, which words describe it.

    nodes   category, department, area and the content words of the descriptions (found by text mining)
    edges   two nodes are linked when they occur in the same complaint; the weight is the number of complaints
    communities   groups of nodes that occur together unusually often (Louvain method); each gets a short report

``local(...)`` starts at the things a question names and returns their strongest links; ``overview(...)`` compares
the community reports for questions about the whole city. Reports are filled from counts, not written by a language
model, so every number can be traced back to complaints.
"""
import math
from collections import Counter, defaultdict
from itertools import combinations

from ..nlp.text_mining import prep_tokens

TERMS_PER_COMPLAINT = 5
MIN_TERM_COMPLAINTS = 3
MAX_TERM_SHARE = 0.4      # a word in more than 40 % of all complaints separates nothing
KIND_LABELS = {"category": "Category", "department": "Department", "area": "Area", "term": "Word"}
_SEED = 0


def _terms(preps):
    """The most characteristic content words of every complaint (rare overall, present in several complaints)."""
    words = [list(dict.fromkeys(prep_tokens(p))) for p in preps]
    frequency = Counter(w for row in words for w in row)
    limit = max(MIN_TERM_COMPLAINTS, MAX_TERM_SHARE * len(words))
    keep = {w for w, n in frequency.items() if MIN_TERM_COMPLAINTS <= n <= limit}
    return [sorted((w for w in row if w in keep), key=lambda w: (frequency[w], w))[:TERMS_PER_COMPLAINT]
            for row in words]


class ComplaintGraph:
    def __init__(self, documents, preps):
        import networkx as nx

        self.documents = list(documents)
        self.graph = nx.Graph()
        self.members = defaultdict(set)   # node -> indices of its complaints
        for i, (document, terms) in enumerate(zip(self.documents, _terms(preps))):
            nodes = [(kind, str(document[kind])) for kind in ("category", "department", "area") if document.get(kind)]
            nodes += [("term", t) for t in terms]
            for node in nodes:
                self.members[node].add(i)
            self.graph.add_nodes_from(nodes)
            for a, b in combinations(nodes, 2):
                weight = self.graph.get_edge_data(a, b, {"weight": 0})["weight"]
                self.graph.add_edge(a, b, weight=weight + 1)
        self.communities = self._communities(nx) if self.documents else []

    def name(self, node):
        kind, value = node
        if kind == "category":
            return next((d.get("category_name") or value for d in self.documents if d.get("category") == value), value)
        return value

    def _lift(self, a, b):
        """How much more often two nodes meet than by chance (1 = chance)."""
        together = self.graph[a][b]["weight"]
        return together * len(self.documents) / (len(self.members[a]) * len(self.members[b]))

    def _communities(self, nx):
        weighted = nx.Graph()
        weighted.add_nodes_from(sorted(self.graph.nodes))
        for a, b in sorted(self.graph.edges):
            lift = self._lift(a, b)
            if lift > 1.0:
                weighted.add_edge(a, b, weight=self.graph[a][b]["weight"] * math.log(lift))
        found = nx.community.louvain_communities(weighted, weight="weight", seed=_SEED)
        reports = [self._report(nodes) for nodes in found if len(nodes) > 2]
        reports = sorted((r for r in reports if r["complaints"]), key=lambda r: (-r["complaints"], r["title"]))
        for number, report in enumerate(reports, start=1):
            report["id"] = number
        return reports

    def _report(self, nodes):
        """Counts and one sentence about a community. A complaint belongs to it when most of its nodes do."""
        hits = Counter(i for node in nodes for i in self.members[node])
        sizes = Counter(i for members in self.members.values() for i in members)
        inside = sorted(i for i, n in hits.items() if 2 * n > sizes[i])
        by_kind = {kind: [self.name(node) for node in sorted(
            (n for n in nodes if n[0] == kind), key=lambda n: (-len(self.members[n].intersection(inside)), n))]
            for kind in KIND_LABELS}
        documents = [self.documents[i] for i in inside]
        still_open = sum(bool(d.get("open")) for d in documents)
        overdue = sum(bool(d.get("overdue")) for d in documents)
        title = " / ".join((by_kind["category"] or by_kind["term"])[:2]) or "Mixed"
        areas = Counter(d.get("area") for d in documents if d.get("area")).most_common(3)
        text = f"{title}: {len(inside)} complaints, {still_open} open, {overdue} overdue"
        if areas:
            text += "; mostly in " + ", ".join(f"{a} ({n})" for a, n in areas)
        if by_kind["term"]:
            text += "; typical words: " + ", ".join(by_kind["term"][:5])
        return {"id": 0, "title": title, "complaints": len(inside), "open": still_open, "overdue": overdue,
                "nodes": set(nodes), "indices": inside, "summary": text + "."}

    def node_ids(self, **values):
        """Graph nodes for the given ``category=`` / ``department=`` / ``area=`` values that exist."""
        return [(k, str(v)) for k, v in values.items() if v and (k, str(v)) in self.members]

    def local(self, nodes, limit=6):
        """Strongest links around ``nodes``: ``[{"from", "to", "kind", "complaints", "lift"}]``."""
        rows = []
        for node in nodes:
            for other in self.graph[node]:
                together = self.graph[node][other]["weight"]
                if other in nodes or together < 2:
                    continue
                rows.append({"from": self.name(node), "to": self.name(other), "kind": other[0],
                             "complaints": together, "lift": round(self._lift(node, other), 2)})
        rows.sort(key=lambda r: (-r["complaints"] * math.log(1 + r["lift"]), r["to"]))
        return rows[:limit]

    def overview(self, nodes=(), limit=3):
        """Community reports, the ones containing ``nodes`` first, then by size."""
        ranked = sorted(self.communities, key=lambda c: (-len(c["nodes"].intersection(nodes)), -c["complaints"]))
        if nodes and ranked and ranked[0]["nodes"].intersection(nodes):
            ranked = [c for c in ranked if c["nodes"].intersection(nodes)]
        return ranked[:limit]

    def stats(self):
        return {"nodes": self.graph.number_of_nodes(), "links": self.graph.number_of_edges(),
                "communities": len(self.communities), "complaints": len(self.documents)}
