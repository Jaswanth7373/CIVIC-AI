"""Hash chain of the audit log: hashing, verification and the (audited) reseal after a sanctioned purge.

``hash_entry`` works on any object with the audit fields (a model instance or a historical model inside a
migration), so the backfill migration and the live model hash identically.
"""
import datetime as dt
import hashlib
import json

from django.db import transaction
from django.utils import timezone

GENESIS = ""


def hash_entry(row, prev_hash):
    created = row.created_at
    if timezone.is_aware(created):
        created = created.astimezone(dt.timezone.utc)
    content = {
        "prev": prev_hash or GENESIS,
        "actor": row.actor_ref or "",
        "action": row.action,
        "entity_type": row.entity_type or "",
        "entity_id": row.entity_id or "",
        "description": row.description or "",
        "changes": row.changes or {},
        "created_at": created.isoformat(timespec="microseconds"),
        "request_id": row.request_id or "",
    }
    blob = json.dumps(content, sort_keys=True, ensure_ascii=False, separators=(",", ":"), default=str)
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()


def verify_chain(queryset=None, *, batch=2000):
    """Walk the chain oldest-first. Returns ``{"ok", "checked", "broken_at", "reason", "head_matches"}``.

    ``broken_at`` is the id of the first row whose stored link or hash does not match: the row (or the one
    before it) was edited, or rows between were deleted.
    """
    from .models import AuditChainHead, AuditLog

    rows = (queryset if queryset is not None else AuditLog.objects.all()).order_by("id")
    prev, checked, last_id = GENESIS, 0, None
    for row in rows.iterator(chunk_size=batch):
        if row.prev_hash != prev:
            return {"ok": False, "checked": checked, "broken_at": row.pk,
                    "reason": "link to the previous entry does not match (an entry was removed or re-ordered)",
                    "head_matches": False}
        if hash_entry(row, prev) != row.entry_hash:
            return {"ok": False, "checked": checked, "broken_at": row.pk,
                    "reason": "content does not match its hash (the entry was modified)", "head_matches": False}
        prev, last_id, checked = row.entry_hash, row.pk, checked + 1
    head = AuditChainHead.objects.filter(pk=1).first()
    head_matches = head is None and checked == 0 or (head is not None and head.last_hash == prev)
    result = {"ok": head_matches, "checked": checked, "broken_at": None, "reason": "", "head_matches": head_matches}
    if not head_matches:
        result["reason"] = "the newest entries were removed (chain head points past the last row)"
        result["broken_at"] = last_id
    return result


def reseal_chain(reason, *, actor=None):
    """Re-link the chain after a sanctioned bulk purge (demo reset, retention) and record that it happened.

    Rows from the first break onwards get new links. The reseal itself is appended as an audit entry naming the
    reason and the first resealed id, so a reseal can never happen silently.
    """
    from .models import AuditChainHead, AuditLog

    status = verify_chain()
    if status["ok"]:
        return status
    start = status["broken_at"]
    with transaction.atomic():
        head, _ = AuditChainHead.objects.get_or_create(pk=1)
        head = AuditChainHead.objects.select_for_update().get(pk=1)
        before = AuditLog.objects.filter(pk__lt=start).order_by("-id").first() if start else None
        prev = before.entry_hash if before else GENESIS
        last_id = before.pk if before else None
        for row in AuditLog.objects.filter(pk__gte=start or 0).order_by("id").iterator():
            digest = hash_entry(row, prev)
            AuditLog.objects.filter(pk=row.pk).update(prev_hash=prev, entry_hash=digest)
            prev, last_id = digest, row.pk
        head.last_hash, head.last_id = prev, last_id
        head.save(update_fields=["last_hash", "last_id"])
    AuditLog.objects.create(actor=actor if getattr(actor, "is_authenticated", False) else None,
                            action="other", entity_type="AuditLog", entity_id=str(start or ""),
                            description=f"Audit chain resealed from entry {start}: {reason}"[:255],
                            changes={"resealed_from": start, "reason": reason, "previous_problem": status["reason"]})
    return verify_chain()
