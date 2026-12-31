"""Publishing and reading real-time events (see :mod:`apps.realtime.models`).

Scoping: a complaint event reaches the citizen who filed it, its assigned officer, every officer of its
department and all administrators - nobody else. A notification reaches only its recipient.
"""
import logging
import random
import uuid
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

logger = logging.getLogger("apps.realtime")

GROUP = "civicai-events"
MAX_REPLAY = 200


def publish(topic, payload, *, users=(), roles=(), departments=(), complaint_id=None):
    """Store the event for each audience after the transaction commits, then nudge connected sockets."""
    users = {u.pk if hasattr(u, "pk") else u for u in users if u}
    departments = {d.pk if hasattr(d, "pk") else d for d in departments if d}
    roles = {r for r in roles if r}
    if not (users or roles or departments):
        return

    def _write():
        from .models import RealtimeEvent

        key = str(uuid.uuid4())
        rows = ([RealtimeEvent(key=key, topic=topic, payload=payload, complaint_id=complaint_id, user_id=u)
                 for u in users]
                + [RealtimeEvent(key=key, topic=topic, payload=payload, complaint_id=complaint_id, role=r)
                   for r in roles]
                + [RealtimeEvent(key=key, topic=topic, payload=payload, complaint_id=complaint_id, department_id=d)
                   for d in departments])
        try:
            RealtimeEvent.objects.bulk_create(rows)
        except Exception:
            logger.exception("Could not store real-time event %s", topic)
            return
        _nudge()
        if random.random() < 0.01:
            prune()

    transaction.on_commit(_write)


def publish_complaint(complaint, topic, data):
    payload = {"complaint_number": complaint.complaint_number, "status": complaint.status, **data}
    publish(topic, payload, users=[complaint.citizen_id, complaint.assigned_officer_id], roles=["admin"],
            departments=[complaint.department_id], complaint_id=complaint.pk)


def _nudge():
    """Wake every socket of this process (and of all processes when a Redis channel layer is configured)."""
    try:
        from asgiref.sync import async_to_sync
        from channels.layers import get_channel_layer

        layer = get_channel_layer()
        if layer is not None:
            async_to_sync(layer.group_send)(GROUP, {"type": "events.nudge"})
    except Exception:   # sockets also poll the database, so a missed nudge only delays delivery
        logger.debug("Real-time nudge failed", exc_info=True)


def audience_filter(user):
    q = Q(user_id=user.pk)
    role = getattr(user, "role", "")
    if role == "admin":
        q |= Q(role="admin")
    if role == "officer":
        from apps.complaints.models import Complaint
        from apps.complaints.permissions import officer_category_id, officer_department_id

        department_id, category_id = officer_department_id(user), officer_category_id(user)
        if department_id:
            queue = Q(department_id=department_id)
            if category_id:  # an officer of one category does not follow the department's other complaints
                same = Complaint.objects.filter(category_id=category_id).values("pk")
                queue &= Q(complaint_id__isnull=True) | Q(complaint_id__in=same)
            q |= queue
    return q


def events_for(user, after, limit=MAX_REPLAY):
    """``(messages, last_id, truncated)``: the user's events with id > ``after``, de-duplicated by key."""
    from .models import RealtimeEvent

    rows = list(RealtimeEvent.objects.filter(audience_filter(user), id__gt=after).order_by("id")[:limit + 1])
    truncated = len(rows) > limit
    rows = rows[:limit]
    seen, messages = set(), []
    for row in rows:
        if row.key in seen:
            continue
        seen.add(row.key)
        messages.append(row.as_message())
    return messages, (rows[-1].id if rows else after), truncated


def latest_id():
    from .models import RealtimeEvent

    return RealtimeEvent.objects.order_by("-id").values_list("id", flat=True).first() or 0


def prune(now=None):
    from .models import RealtimeEvent

    hours = int(getattr(settings, "REALTIME_RETENTION_HOURS", 48))
    cutoff = (now or timezone.now()) - timedelta(hours=hours)
    return RealtimeEvent.objects.filter(created_at__lt=cutoff).delete()[0]
