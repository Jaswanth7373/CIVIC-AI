"""Agentic RAG: answers questions about the complaints by planning, using tools and checking its own evidence.

    1. understand   which category, area, department, period, status and kind of answer does the question want?
    2. plan         choose the tools: hybrid search, statistics, knowledge graph
    3. act + check  run them; when nothing is found, widen the question one condition at a time and try again
    4. answer       short sentences made from the evidence, with the complaint numbers they came from

The planner is a set of rules and the answers are filled from counted facts. No language model writes text here, and
nothing leaves the server. The price is that it only answers questions about the stored complaints; in return it
cannot invent a complaint or a number. Questions may be written in English, Hinglish or an Indian language (the
preprocessor normalises them); answers are in English.
"""
import re
import time
from collections import Counter
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta
from difflib import get_close_matches

import numpy as np

from ..config import CLASS_LABELS
from ..nlp.classifier import keyword_scores
from ..nlp.text_mining import prep_tokens
from ..nlp.text_preprocessor import preprocess

MAX_ROUNDS = 4
CITATIONS = 5
RELEVANT = 0.5   # cross-encoder opinion from which a complaint counts as an answer without sharing any word
REFERENCE = re.compile(r"\bCIV-\d{4}-\d{4,8}\b", re.IGNORECASE)

_COUNT = re.compile(r"\b(how many|count|number of|total|kitn[aei]|enni|entha mandi)\b|कितन|किती|ఎన్ని|எத்தனை|ಎಷ್ಟು", re.I)
_RANK = re.compile(r"\b(most|top|highest|worst|maximum|sabse|zyada|ekkuva)\b|सबसे|ज्यादा|ज़्यादा|जास्त|ఎక్కువ|அதிக|ಹೆಚ್ಚು", re.I)
_WHY = re.compile(r"\b(why|summar\w+|overview|pattern\w*|happening|main (problems?|issues?)|trends?|common|kyun?|"
                  r"enduku)\b|क्यों|ఎందుకు|ஏன்|ಯಾಕೆ", re.I)
_SIMILAR = re.compile(r"\b(similar|same as|like this|duplicates?|jaise|laanti)\b", re.I)
_AREA = re.compile(r"\b(areas?|where|wards?|localit\w+|places?|kahan|ekkada|colony)\b|कहाँ|कहां|कुठे|ఎక్కడ|எங்கே|ಎಲ್ಲಿ", re.I)
_DEPARTMENT = re.compile(r"\b(departments?|teams?|who (handles|is responsible))\b", re.I)
_CATEGORY = re.compile(r"\b(categor\w+|types?|kinds?|issues?|problems?)\b", re.I)
_STATES = (("overdue", re.compile(r"\b(overdue|late|delayed|sla)\b", re.I)),
           ("open", re.compile(r"\b(open|pending|unresolved|not (?:yet )?(?:resolved|fixed|solved)|active)\b", re.I)),
           ("closed", re.compile(r"\b(resolved|closed|fixed|completed|solved)\b", re.I)),
           ("critical", re.compile(r"\b(critical|urgent|emergency|dangerous)\b", re.I)))
_STATE_TEXT = {"overdue": "overdue", "open": "open", "closed": "resolved or closed", "critical": "critical"}
_INTENT_TEXT = {"search": "find complaints", "similar": "find similar complaints", "count": "count complaints",
                "rank": "compare groups", "explain": "summarise the problems"}
_PERIOD = re.compile(r"\b(?:last|past|previous)\s+(\d{1,3})\s+(day|week|month)s?\b", re.I)
_MONTHS = ("january", "february", "march", "april", "may", "june", "july", "august", "september", "october",
           "november", "december")
_IN_MONTH = re.compile(rf"\b(?:in|during|of)\s+({'|'.join(_MONTHS)})(?:\s+(20\d\d))?\b", re.I)
_IN_PLACE = re.compile(r"\b(?:in|at|from|near)\s+((?:[A-Z][\w'-]+)(?:\s+[A-Z][\w'-]+)*)")
#: Words of a question that say nothing about the problem itself.
_QUESTION_WORDS = {"complaint", "complaints", "show", "list", "find", "tell", "give", "report", "reports", "area",
                   "department", "category", "many", "most", "similar", "open", "pending", "overdue", "resolved",
                   "critical", "week", "month", "today", "yesterday", "day", "last", "past", "city", "issue", "problem"}


@dataclass(frozen=True)
class Question:
    """What the agent understood."""

    text: str
    intent: str = "search"           # search | similar | count | rank | explain
    reference: str = ""
    category: str = ""
    area: str = ""
    department: str = ""
    state: str = ""
    since: datetime | None = None
    until: datetime | None = None
    period: str = ""
    unknown_place: str = ""          # a place name no visible complaint has
    group: str = ""                  # rank questions: area | department | category


@dataclass
class Trace:
    """The visible record of what the agent did."""

    steps: list = field(default_factory=list)

    def add(self, tool, action, result):
        self.steps.append({"step": len(self.steps) + 1, "tool": tool, "action": action, "result": result})


def _plain(text):
    return " ".join(re.findall(r"[^\W_]+", text.casefold()))


def _known_name(question, names):
    """The known name (area, department) a question mentions; small spelling mistakes are accepted."""
    lowered = _plain(question)
    by_length = sorted((n for n in names if n), key=len, reverse=True)
    for name in by_length:
        if f" {_plain(name)} " in f" {lowered} ":
            return name
    words = lowered.split()
    candidates = {name.casefold(): name for name in by_length if len(name) >= 6}
    for size in (3, 2, 1):
        for start in range(len(words) - size + 1):
            close = get_close_matches(" ".join(words[start:start + size]), candidates, n=1, cutoff=0.86)
            if close:
                return candidates[close[0]]
    return ""


def _period(text, now):
    midnight = now.replace(hour=0, minute=0, second=0, microsecond=0)
    lowered = text.casefold()
    match = _PERIOD.search(lowered)
    if match:
        days = int(match[1]) * {"day": 1, "week": 7, "month": 30}[match[2].lower()]
        return now - timedelta(days=days), None, f"in the last {match[1]} {match[2].lower()}s"
    named = _IN_MONTH.search(text)
    if named:   # the most recent such month, unless a year is given
        number = _MONTHS.index(named[1].lower()) + 1
        year = int(named[2]) if named[2] else now.year - (number > now.month)
        since = midnight.replace(year=year, month=number, day=1)
        until = since.replace(year=year + number // 12, month=number % 12 + 1)
        return since, until, f"in {named[1].title()} {year}"
    if "yesterday" in lowered:
        return midnight - timedelta(days=1), midnight, "yesterday"
    if "today" in lowered:
        return midnight, None, "today"
    week = midnight - timedelta(days=midnight.weekday())
    month = midnight.replace(day=1)
    for phrase, since, until in (("this week", week, None), ("last week", week - timedelta(days=7), week),
                                 ("this month", month, None),
                                 ("last month", (month - timedelta(days=1)).replace(day=1), month)):
        if phrase in lowered:
            return since, until, phrase
    return None, None, ""


class ComplaintAgent:
    """Answers questions over ``documents``.

    Each document: ``{"id", "reference", "text", "category", "category_name", "department", "area", "status",
    "severity", "priority", "created_at", "finished_at", "open", "overdue"}``. ``index`` and ``graph`` cover the same documents in
    the same order. ``categories`` are the category dicts of the classifier (slug, name, keywords).
    """

    def __init__(self, documents, index, graph, *, categories=(), now=None):
        self.documents, self.index, self.graph = list(documents), index, graph
        self.categories = list(categories)
        self.now = now or datetime.now().astimezone()

    # -- 1. understand ---------------------------------------------------------------------------
    def understand(self, text):
        prep = preprocess(text)
        areas = {d.get("area") for d in self.documents}
        departments = {d.get("department") for d in self.documents}
        area, department = _known_name(text, areas), _known_name(text, departments)
        reference = REFERENCE.search(text)
        without_names = text
        for name in (area, department):
            without_names = re.sub(re.escape(name), " ", without_names, flags=re.I) if name else without_names
        state = next((name for name, pattern in _STATES if pattern.search(without_names)), "")
        since, until, period = _period(text, self.now)
        if reference or _SIMILAR.search(text):
            intent = "similar"
        elif _RANK.search(text) or (_COUNT.search(text) and _AREA.search(without_names) and not area):
            intent = "rank"
        elif _COUNT.search(text):
            intent = "count"
        elif _WHY.search(text):
            intent = "explain"
        else:
            intent = "search"
        place = _IN_PLACE.search(_IN_MONTH.sub(" ", without_names))
        category = "" if reference else self._category(preprocess(without_names))
        group = ""
        if intent == "rank":
            group = ("area" if _AREA.search(without_names) else "department" if _DEPARTMENT.search(without_names)
                     else "category" if _CATEGORY.search(without_names) and not category else "area")
        return Question(text=text, intent=intent, reference=reference[0].upper() if reference else "",
                        category=category, area=area, department=department, state=state, since=since, until=until,
                        period=period, group=group, unknown_place=place[1] if place and not area else ""), prep

    def _category(self, prep):
        """The category a question is about: a category keyword, or a confident text classification."""
        from ..nlp.classifier import classify

        hits = {slug: score for slug, (score, _) in keyword_scores(prep, self.categories).items()}
        if hits:
            return max(hits, key=hits.get)
        content = [w for w in prep["normalized"].split() if w not in _QUESTION_WORDS]
        if len(content) < 2:
            return ""
        result = classify({**prep, "normalized": " ".join(content)})
        sure = result["confidence"] >= 0.6 and result["category"] != "other"
        return result["category"] if sure else ""

    # -- 3. tools --------------------------------------------------------------------------------
    def _mask(self, q):
        """Which documents satisfy the conditions of the question."""
        def fits(d):
            # "resolved last month" is about the day it was resolved, everything else about the day it was reported
            created = d.get("finished_at") if q.state == "closed" else d.get("created_at")
            if q.category and d.get("category") != q.category:
                return False
            if (q.area and d.get("area") != q.area) or (q.department and d.get("department") != q.department):
                return False
            if (q.since and (created is None or created < q.since)) or (q.until and (created is None or created >= q.until)):
                return False
            return {"": True, "open": d.get("open"), "overdue": d.get("overdue"), "closed": not d.get("open"),
                    "critical": "critical" in (d.get("severity"), d.get("priority"))}[q.state]
        return np.array([bool(fits(d)) for d in self.documents], dtype=bool)

    def _widen(self, q):
        """Drop the least important condition: ``(new question, what was dropped)`` or ``(None, "")``."""
        if q.since or q.until:
            return replace(q, since=None, until=None, period=""), f"the period ({q.period})"
        if q.state:
            return replace(q, state=""), f"the status ({_STATE_TEXT[q.state]})"
        if q.area and (q.category or q.department):
            return replace(q, area=""), f"the area ({q.area})"
        if q.department and q.category:
            return replace(q, department=""), f"the department ({q.department})"
        return None, ""

    def _cite(self, index, hit=None):
        d = self.documents[index]
        text = " ".join(str(d.get("text") or "").split())
        return {"id": d.get("id"), "reference": d.get("reference"), "category": self.label(d.get("category")),
                "area": d.get("area") or "", "status": d.get("status") or "", "severity": d.get("severity") or "",
                "text": text if len(text) <= 160 else text[:159].rstrip() + "…",
                "relevance": (hit or {}).get("relevance"), "found_by": sorted((hit or {}).get("methods", {}))}

    def label(self, slug):
        named = next((c.get("name") for c in self.categories if c.get("slug") == slug and c.get("name")), None)
        return named or CLASS_LABELS.get(slug) or str(slug or "Uncategorised").replace("_", " ").title()

    def scope(self, q, count=None):
        """The conditions in words: "3 open Pothole complaints in Kukatpally this month"."""
        parts = [str(count)] if count is not None else []
        parts += [_STATE_TEXT[q.state]] if q.state else []
        parts += [self.label(q.category)] if q.category else []
        text = " ".join([*parts, "complaint" if count == 1 else "complaints"])
        text += f" of {q.department}" if q.department else ""
        text += f" in {q.area}" if q.area else ""
        return text + (f" {q.period}" if q.period else "")

    def _there_are(self, q, documents):
        """"There are 9 Pothole complaints in Ameerpet: 4 open, 1 overdue" (without repeating the asked status)."""
        counts = {k: sum(bool(d.get(k)) for d in documents) for k in ("open", "overdue")}
        shown = {"": ("open", "overdue"), "critical": ("open", "overdue"), "open": ("overdue",)}.get(q.state, ())
        text = f"There {'is' if len(documents) == 1 else 'are'} {self.scope(q, len(documents))}"
        return text + (": " + ", ".join(f"{counts[k]} {k}" for k in shown) if shown else "")

    def _on_topic(self, prep, hits):
        """Hits that share a content word with the question, or that the cross-encoder finds relevant."""
        wanted = {w for w in prep_tokens(prep) if w not in _QUESTION_WORDS}
        return [h for h in hits if (h.get("relevance") or 0.0) >= RELEVANT
                or wanted.intersection(self.index.preps[h["index"]]["normalized"].split())]

    # -- the loop --------------------------------------------------------------------------------
    def ask(self, text):
        started, trace = time.perf_counter(), Trace()
        q, prep = self.understand(text)
        about = [f"{k}: {v}" for k, v in (("complaint", q.reference), ("category", q.category and self.label(q.category)),
                                          ("area", q.area), ("department", q.department),
                                          ("status", q.state and _STATE_TEXT[q.state]), ("period", q.period)) if v]
        trace.add("understand", "Read the question", _INTENT_TEXT[q.intent] + (f" ({'; '.join(about)})" if about else ""))
        result = {"question": text, "intent": q.intent, "answer": "", "evidence": "none", "citations": [],
                  "figures": [], "links": [], "groups": [], "steps": trace.steps}
        source = None
        if q.reference:
            source = next((i for i, d in enumerate(self.documents) if d.get("reference") == q.reference), None)
            if source is None:
                result["answer"] = f"I could not find complaint {q.reference} among the complaints you can see."
                trace.add("lookup", f"Look up {q.reference}", "not found")
                return self._finish(result, started)
            trace.add("lookup", f"Look up {q.reference}", self._cite(source)["category"])
        dropped, mask = [], self._mask(q)
        for _ in range(MAX_ROUNDS):
            if mask.any() or source is not None:
                break
            trace.add("check", f"Look for {self.scope(q)}", "nothing found")
            wider, what = self._widen(q)
            if wider is None:
                break
            q, mask = wider, self._mask(wider)
            dropped.append(what)
            trace.add("widen", f"Try again without {what}", f"{int(mask.sum())} complaints match")
        if source is not None:
            self._similar(result, trace, source)
        elif q.unknown_place and q.intent != "search":
            trace.add("check", f"Look for the place {q.unknown_place}", "no complaint has it")
            result["answer"] = f"None of the complaints you can see is in an area called {q.unknown_place}."
        elif not mask.any():
            result["answer"] = "I found no complaint that matches this question."
        else:
            trace.add("filter", f"Select {self.scope(q)}", f"{int(mask.sum())} of {len(self.documents)}")
            {"count": self._count, "rank": self._rank, "explain": self._explain}.get(q.intent, self._search)(
                result, trace, q, prep, mask)
        if dropped and result["answer"]:
            result["answer"] = (f"Nothing matched with {' and '.join(dropped)}, so I left "
                                f"{'that' if len(dropped) == 1 else 'those'} out. " + result["answer"])
            result["evidence"] = "partial" if result["evidence"] == "enough" else result["evidence"]
        return self._finish(result, started)

    def _finish(self, result, started):
        result["processing_time_ms"] = int(round((time.perf_counter() - started) * 1000))
        result["search_methods"] = ["tfidf", "bge_m3", "splade", "colbertv2", "cross_encoder"] if self.index.neural \
            else ["tfidf"]
        return result

    def _hits(self, prep, mask, trace, k=CITATIONS):
        hits = self.index.search(prep, k=k, allowed=mask)
        how = "TF-IDF, BGE-M3, SPLADE and ColBERTv2, merged with RRF, checked by the cross-encoder" \
            if self.index.neural else "TF-IDF (the other search models are not installed or not switched on)"
        trace.add("search", f"Search with {how}", f"{len(hits)} complaints")
        return hits

    def _links(self, result, trace, q):
        nodes = self.graph.node_ids(category=q.category, area=q.area, department=q.department)
        if nodes:
            result["links"] = self.graph.local(nodes)
            trace.add("graph", "Follow the links of " + ", ".join(self.graph.name(n) for n in nodes),
                      f"{len(result['links'])} strong links")
        return nodes

    def _similar(self, result, trace, source):
        mask = np.ones(len(self.documents), dtype=bool)
        mask[source] = False
        hits = self._hits(self.index.preps[source], mask, trace)
        base = self.documents[source]
        same = [h for h in hits if self.documents[h["index"]].get("category") == base.get("category")]
        result["citations"] = [self._cite(h["index"], h) for h in hits]
        result["evidence"] = "enough" if same else "partial" if hits else "none"
        if not hits:
            result["answer"] = f"No other complaint resembles {base['reference']}."
            return
        nearby = sum(1 for h in hits if base.get("area") and self.documents[h["index"]].get("area") == base["area"])
        result["answer"] = (f"The complaint most similar to {base['reference']} is "
                            f"{result['citations'][0]['reference']}. {len(same)} of the {len(hits)} closest ones are also "
                            f"{self.label(base.get('category'))}" + (f", {nearby} in {base['area']}." if nearby else "."))

    def _search(self, result, trace, q, prep, mask):
        hits = self._hits(prep, mask, trace)
        limited = bool(q.category or q.area or q.department or q.state or q.since)
        relevant = self._on_topic(prep, hits)
        if not limited:
            trace.add("check", "Are these results about the question?", f"{len(relevant)} of {len(hits)} are")
            if not relevant:
                result["answer"] = "I found no complaint that matches this question."
                return
            hits = relevant
        elif not hits:   # the words of the question occur nowhere: go by what was understood
            order = sorted(np.flatnonzero(mask), key=lambda i: self.documents[i]["created_at"], reverse=True)
            hits = [{"index": int(i)} for i in order[:CITATIONS]]
            trace.add("check", "No complaint uses these words", "showing the newest matching ones")
        result["citations"] = [self._cite(h["index"], h) for h in hits]
        best = result["citations"][0]
        self._links(result, trace, q)
        if limited:
            result["evidence"] = "enough" if relevant or not q.category else "partial"
            result["answer"] = self._there_are(q, [self.documents[i] for i in np.flatnonzero(mask)]) + (
                f". The closest to your question is {best['reference']}." if relevant else
                f". None of them uses your exact words; the newest or closest is {best['reference']}.")
        else:
            result["evidence"] = "partial"
            result["answer"] = (f"{len(hits)} complaint{' is' if len(hits) == 1 else 's are'} close to your question. "
                                f"The best match is {best['reference']} ({best['category']}).")

    def _tally(self, mask, group):
        rows = [self.documents[i] for i in np.flatnonzero(mask)]
        name = (lambda d: self.label(d.get("category"))) if group == "category" else (lambda d: d.get(group) or "Unknown")
        return Counter(name(d) for d in rows).most_common()

    def _count(self, result, trace, q, prep, mask):
        documents = [self.documents[i] for i in np.flatnonzero(mask)]
        trace.add("statistics", "Count them", f"{len(documents)} complaints")
        group = "category" if not q.category else "area" if not q.area else "department"
        result["figures"] = [{"label": n, "count": c} for n, c in self._tally(mask, group)[:6]]
        result["citations"] = [self._cite(h["index"], h) for h in self._hits(prep, mask, trace, k=3)]
        result["evidence"] = "enough"
        result["answer"] = self._there_are(q, documents) + "."

    def _rank(self, result, trace, q, prep, mask):
        rows = self._tally(mask, q.group)
        trace.add("statistics", f"Count by {q.group}", f"{len(rows)} groups")
        result["figures"] = [{"label": n, "count": c} for n, c in rows[:6]]
        self._links(result, trace, q)
        first, count = rows[0]
        ties = [name for name, n in rows if n == count]
        in_first = mask & np.array([(self.label(d.get("category")) if q.group == "category"
                                     else d.get(q.group) or "Unknown") == first for d in self.documents])
        result["citations"] = [self._cite(h["index"], h) for h in self._hits(prep, in_first, trace, k=3)]
        result["evidence"] = "enough"
        leader = " and ".join(ties[:3]) + (" share first place" if len(ties) > 1 else " is first")
        result["answer"] = f"{leader} with {count} of {self.scope(q, int(mask.sum()))}." + (
            f" Next: {', '.join(f'{n} ({c})' for n, c in rows[len(ties):len(ties) + 2])}." if len(rows) > len(ties) else "")

    def _explain(self, result, trace, q, prep, mask):
        nodes = self._links(result, trace, q)
        reports = self.graph.overview(nodes)
        trace.add("graph", "Read the community reports", f"{len(reports)} of {len(self.graph.communities)}")
        documents = [self.documents[i] for i in np.flatnonzero(mask)]
        group = "area" if q.category else "category"
        rows = self._tally(mask, group)
        result["figures"] = [{"label": n, "count": c} for n, c in rows[:6]]
        if q.category:
            result["citations"] = [self._cite(h["index"], h) for h in self._hits(prep, mask, trace)]
        else:   # a general question has no wording to search for: one example of every main problem
            order = sorted(np.flatnonzero(mask), key=lambda i: (bool(self.documents[i].get("open")),
                                                                self.documents[i]["created_at"]), reverse=True)
            examples = {}
            for i in order:
                examples.setdefault(self.label(self.documents[i].get("category")), int(i))
            result["citations"] = [self._cite(examples[name]) for name, _ in rows[:CITATIONS]]
            trace.add("select", "Pick a current example of each main problem", f"{len(result['citations'])} complaints")
        words = [r["to"] for r in result["links"] if r["kind"] == "term"][:4]
        text = (f"{self._there_are(q, documents)}. "
                f"Most are {'in' if group == 'area' else 'about'} {', '.join(f'{n} ({c})' for n, c in rows[:3])}.")
        if words:
            text += f" Citizens often mention: {', '.join(words)}."
        if not nodes and reports:
            result["groups"] = [r["summary"] for r in reports]
        if _WHY.search(q.text) and re.search(r"\bwhy\b", q.text, re.I):
            text += " The reports show what and where; they do not prove the cause."
        result["evidence"] = "enough" if len(documents) >= 3 else "partial"
        result["answer"] = text
