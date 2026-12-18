"""Hash chain of the audit log: hashing, sealing, verification and the (audited) reseal after a sanctioned purge.

``hash_entry`` works on any object with the audit fields (a model instance or a historical model inside a
migration), so the backfill migration and the live model hash identically.

New rows are written unsealed (``seq`` NULL) and :func:`seal_pending` links them right after their transaction
commits, in a short transaction of its own: the chain lock is held for milliseconds, never for the duration of
the request that wrote the row. Chain order is the sealing order (``seq``), not the id order: a row whose
transaction committed later is simply sealed later.
"""
import datetime as dt
import hashlib
import json
import logging

from django.db import transaction
from django.utils import timezone

GENESIS = ""
logger = logging.getLogger("apps.audit")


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


def _locked_head():
    from .models import AuditChainHead

    AuditChainHead.objects.get_or_create(pk=1)
    return AuditChainHead.objects.select_for_update().get(pk=1)


def seal_pending():
    """Link every committed, unsealed row into the chain (oldest id first). Returns how many were sealed."""
    from .models import AuditLog

    sealed = 0
    try:
        with transaction.atomic():
            head = _locked_head()
            prev, seq = head.last_hash, head.last_id or 0
            for row in AuditLog.objects.filter(seq__isnull=True).order_by("id"):
                seq += 1
                digest = hash_entry(row, prev)
                AuditLog.objects.filter(pk=row.pk).update(prev_hash=prev, entry_hash=digest, seq=seq)
                prev, sealed = digest, sealed + 1
            if sealed:
                head.last_hash, head.last_id = prev, seq
                head.save(update_fields=["last_hash", "last_id"])
    except Exception:  # noqa: BLE001 - sealing is retried by the next write or verification
        logger.exception("Could not seal audit entries")
    return sealed


def verify_chain(queryset=None, *, batch=2000, seal=True):
    """Walk the chain in seal order. Returns ``{"ok", "checked", "broken_at", "reason", "head_matches", "pending"}``.

    ``broken_at`` is the id of the first row whose stored link or hash does not match: the row (or the one
    before it) was edited, or rows between were deleted. ``pending`` counts rows not sealed yet (normally 0;
    ``seal=True`` seals committed rows first).
    """
    from .models import AuditChainHead, AuditLog

    if seal:
        seal_pending()
    base = queryset if queryset is not None else AuditLog.objects.all()
    pending = base.filter(seq__isnull=True).count()
    prev, checked, last_id = GENESIS, 0, None
    for row in base.filter(seq__isnull=False).order_by("seq").iterator(chunk_size=batch):
        if row.prev_hash != prev:
            return {"ok": False, "checked": checked, "broken_at": row.pk,
                    "reason": "link to the previous entry does not match (an entry was removed or re-ordered)",
                    "head_matches": False, "pending": pending}
        if hash_entry(row, prev) != row.entry_hash:
            return {"ok": False, "checked": checked, "broken_at": row.pk,
                    "reason": "content does not match its hash (the entry was modified)", "head_matches": False,
                    "pending": pending}
        prev, last_id, checked = row.entry_hash, row.pk, checked + 1
    head = AuditChainHead.objects.filter(pk=1).first()
    head_matches = (head is None or not head.last_hash) and checked == 0 or (
        head is not None and head.last_hash == prev)
    result = {"ok": head_matches, "checked": checked, "broken_at": None, "reason": "", "head_matches": head_matches,
              "pending": pending}
    if not head_matches:
        result["reason"] = "the newest entries were removed (chain head points past the last row)"
        result["broken_at"] = last_id
    return result


def reseal_chain(reason, *, actor=None):
    """Re-link the chain after a sanctioned bulk purge (demo reset, retention) and record that it happened.

    Rows from the first break onwards get new links. The reseal itself is appended as an audit entry naming the
    reason and the first resealed id, so a reseal can never happen silently.
    """
    from .models import AuditLog

    status = verify_chain()
    if status["ok"]:
        return status
    start = status["broken_at"]
    with transaction.atomic():
        head = _locked_head()
        start_seq = AuditLog.objects.filter(pk=start).values_list("seq", flat=True).first() if start else None
        rows = AuditLog.objects.filter(seq__isnull=False).order_by("seq")
        before = rows.filter(seq__lt=start_seq).last() if start_seq is not None else None
        prev = before.entry_hash if before else GENESIS
        last_seq = before.seq if before else 0
        for row in (rows.filter(seq__gte=start_seq) if start_seq is not None else rows.none()).iterator():
            digest = hash_entry(row, prev)
            AuditLog.objects.filter(pk=row.pk).update(prev_hash=prev, entry_hash=digest)
            prev, last_seq = digest, row.seq
        head.last_hash, head.last_id = prev, last_seq
        head.save(update_fields=["last_hash", "last_id"])
    AuditLog.objects.create(actor=actor if getattr(actor, "is_authenticated", False) else None,
                            action="other", entity_type="AuditLog", entity_id=str(start or ""),
                            description=f"Audit chain resealed from entry {start}: {reason}"[:255],
                            changes={"resealed_from": start, "reason": reason, "previous_problem": status["reason"]})
    return verify_chain()
