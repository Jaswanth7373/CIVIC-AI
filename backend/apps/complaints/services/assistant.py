"""The complaint assistant: gives the retrieval agent (``ai.rag.agent``) the complaints a staff member may see.

* Access: the documents come from ``scope_complaints``, so an officer's answers can only use, count and quote the
  complaints of their own department. Citizens have no access (``POST /api/ai/assistant/`` is staff only).
* Freshness: search index and graph are rebuilt when a visible complaint was added or changed. Vectors of texts that
  were encoded before are reused; new ones are encoded within ``ENCODE_BUDGET_SECONDS`` per request.
* Privacy: everything runs on this server. The vector file on disk is keyed by hashes and holds no text, names or
  complaint numbers.
"""
import logging
import threading
from collections import OrderedDict

from django.db.models import Count, Max
from django.utils import timezone

from apps.core.permissions import user_role

from ..models import Complaint
from ..permissions import OFFICER_SCOPE_DEPARTMENT, officer_category_id, officer_department_id, scope_complaints
from .context import engine_categories

logger = logging.getLogger("apps.complaints")

MAX_DOCUMENTS = 2000            # the most recent complaints are searched
ENCODE_BUDGET_SECONDS = 15.0
CACHED_SCOPES = 4               # admin + a few departments
VECTOR_FILE = "complaint_vectors.npz"

_lock = threading.Lock()
_cache = OrderedDict()          # visible complaints -> prepared search
_table = None                   # vectors shared by all scopes


def _visible(user):
    return scope_complaints(Complaint.objects.exclude(description=""), user, officer_scope=OFFICER_SCOPE_DEPARTMENT)


def documents_for(user, *, now=None):
    """Plain dicts of the complaints ``user`` may see (newest first), as ``ComplaintAgent`` expects them."""
    now = now or timezone.now()
    rows = _visible(user).order_by("-created_at", "-pk").values(
        "id", "complaint_number", "title", "description", "category__slug", "category__name", "department__name",
        "location__area", "status", "severity", "priority_level", "created_at", "sla_due_at", "resolved_at",
        "closed_at")[:MAX_DOCUMENTS]
    labels = dict(Complaint.Status.choices)
    documents = []
    for row in rows:
        still_open = row["status"] in Complaint.OPEN_STATUSES
        title, text = (row["title"] or "").strip(), row["description"].strip()
        documents.append({
            "id": row["id"], "reference": row["complaint_number"],
            "text": text if not title or title.casefold() in text.casefold() else f"{title}. {text}",
            "category": row["category__slug"], "category_name": row["category__name"],
            "department": row["department__name"], "area": row["location__area"],
            "status": str(labels.get(row["status"], row["status"])), "severity": row["severity"],
            "priority": row["priority_level"], "created_at": timezone.localtime(row["created_at"]), "open": still_open,
            "finished_at": None if still_open else row["resolved_at"] or row["closed_at"],
            "due": row["sla_due_at"], "overdue": bool(still_open and row["sla_due_at"] and row["sla_due_at"] < now),
        })
    return documents


def _vector_table(adapters, preps, texts):
    """Vectors of the visible complaints; newly encoded ones are saved for the next start."""
    global _table
    from ai.rag.encoders import rag_dir
    from ai.rag.index import VectorTable, encode_missing

    path = rag_dir() / VECTOR_FILE
    if _table is None:
        try:
            _table = VectorTable.load(path) if path.exists() else VectorTable()
        except Exception:  # noqa: BLE001 - a damaged cache file is simply built again
            logger.warning("The complaint vector file could not be read; it will be rebuilt.", exc_info=True)
            _table = VectorTable()
    if encode_missing(_table, preps, texts, adapters, budget_seconds=ENCODE_BUDGET_SECONDS):
        try:
            _table.save(path)
        except OSError as exc:  # read-only deployment: keep them in memory
            logger.warning("Could not save complaint vectors: %s", exc)
    return _table


def _build(user):
    from ai.config import get_text_mode
    from ai.nlp.text_preprocessor import preprocess
    from ai.rag.adapters import ADAPTER_FILE, Adapters
    from ai.rag.encoders import missing_files, rag_dir
    from ai.rag.graph import ComplaintGraph
    from ai.rag.index import HybridIndex

    documents = documents_for(user)
    texts = [d["text"] for d in documents]
    preps = [preprocess(t) for t in texts]
    adapters = table = None
    if get_text_mode() == "advanced" and not missing_files() and (rag_dir() / ADAPTER_FILE).exists():
        try:
            adapters = Adapters.load()
            table = _vector_table(adapters, preps, texts)
        except Exception:  # noqa: BLE001 - e.g. not enough memory: TF-IDF search still answers
            logger.warning("The search models could not be used; the assistant uses TF-IDF.", exc_info=True)
            adapters = table = None
    index = HybridIndex(texts, preps, adapters=adapters, table=table)
    complete = adapters is None or bool(index.encoded.all())
    return documents, index, ComplaintGraph(documents, preps), complete


def _signature(user):
    from ai.config import get_text_mode

    state = _visible(user).aggregate(n=Count("pk"), changed=Max("updated_at"))
    scope = ("admin" if user_role(user) == "admin"
             else f"user:{user.pk}:{officer_department_id(user)}:{officer_category_id(user)}")
    return scope, state["n"], state["changed"], get_text_mode()


def ask(user, question):
    """Answer ``question`` from the complaints ``user`` may see (see ``ComplaintAgent.ask`` for the keys)."""
    from ai.rag.agent import ComplaintAgent

    with _lock:   # one question at a time: building twice would double the memory
        key = _signature(user)
        prepared = _cache.get(key)
        if prepared is None:
            prepared = _build(user)
            for old in [k for k in _cache if k[0] == key[0]]:
                del _cache[old]
            if prepared[3]:   # an index with unencoded complaints is completed by the next question
                _cache[key] = prepared
            while len(_cache) > CACHED_SCOPES:
                _cache.popitem(last=False)
        documents, index, graph, complete = prepared
        now = timezone.now()
        for d in documents:   # "overdue" depends on the clock, not on a change of the complaint
            d["overdue"] = bool(d["open"] and d["due"] and d["due"] < now)
        agent = ComplaintAgent(documents, index, graph, categories=engine_categories(include_inactive=True),
                               now=timezone.localtime())
        result = agent.ask(question)
    result["complaints_searched"] = len(documents)
    result["search_complete"] = complete
    return result


def reset():
    """Forget every prepared search (tests)."""
    global _table
    with _lock:
        _cache.clear()
        _table = None
