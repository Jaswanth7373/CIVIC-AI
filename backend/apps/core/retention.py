"""Data retention (DPDP s.8(7): erase personal data once the purpose is served).

Run daily by the built-in scheduler (``retention`` check), by Celery beat, or by hand:
``python manage.py apply_retention [--dry-run]``.

==========================  ==================================  =====================================
What                        Kept for                            Setting
==========================  ==================================  =====================================
finished background jobs    30 days                             ``JOB_RETENTION_DAYS``
real-time event log         48 hours                            ``REALTIME_RETENTION_HOURS``
read notifications          180 days                            ``NOTIFICATION_RETENTION_DAYS``
IP + browser in audit log   90 days, then blanked (row stays)   ``AUDIT_IP_RETENTION_DAYS``
==========================  ==================================  =====================================

A value of 0 keeps that data forever. Complaints, their photos (already stripped of metadata, faces blurred) and
the audit entries themselves are kept: they are the municipality's record of public work.
"""
from datetime import timedelta

from django.conf import settings
from django.utils import timezone


def retention_plan(now=None):
    """``{name: queryset}`` of the rows due for deletion / redaction."""
    from apps.audit.models import AuditLog
    from apps.notifications.models import Notification
    from apps.realtime.models import RealtimeEvent

    from .models import Job

    now = now or timezone.now()
    plan = {}
    days = getattr(settings, "JOB_RETENTION_DAYS", 30)
    if days:
        plan["jobs"] = Job.objects.filter(state=Job.State.DONE, finished_at__lt=now - timedelta(days=days))
    hours = getattr(settings, "REALTIME_RETENTION_HOURS", 48)
    if hours:
        plan["realtime_events"] = RealtimeEvent.objects.filter(created_at__lt=now - timedelta(hours=hours))
    days = getattr(settings, "NOTIFICATION_RETENTION_DAYS", 180)
    if days:
        plan["notifications"] = Notification.objects.filter(is_read=True, created_at__lt=now - timedelta(days=days))
    days = getattr(settings, "AUDIT_IP_RETENTION_DAYS", 90)
    if days:
        old = AuditLog.objects.filter(created_at__lt=now - timedelta(days=days))
        plan["audit_ip_redacted"] = old.exclude(ip_address__isnull=True, user_agent="")
    return plan


def apply_retention(now=None, *, dry_run=False):
    """Apply :func:`retention_plan`; returns ``{name: rows affected}`` (counts only, on a dry run)."""
    result = {}
    for name, queryset in retention_plan(now).items():
        if dry_run:
            result[name] = queryset.count()
        elif name == "audit_ip_redacted":
            result[name] = queryset.update(ip_address=None, user_agent="")  # outside the hash: chain stays intact
        else:
            result[name] = queryset.delete()[0]
    return result
