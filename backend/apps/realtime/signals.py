"""Turn domain changes into real-time events: every timeline entry of a complaint (status changes, assignment,
AI analysis, escalation ...) and every in-app notification."""
from django.db.models.signals import post_save
from django.dispatch import receiver

from apps.complaints.models import StatusHistory
from apps.notifications.models import Notification

from .services import publish, publish_complaint


@receiver(post_save, sender=StatusHistory, dispatch_uid="realtime-timeline")
def timeline_event(sender, instance, created, **kwargs):
    if not created:
        return
    complaint = instance.complaint
    publish_complaint(complaint, "complaint.timeline", {
        "event": instance.event, "new_status": instance.new_status or None,
        "remarks": (instance.remarks or "")[:300], "assigned_officer": complaint.assigned_officer_id,
        "priority_level": complaint.priority_level or None,
    })


@receiver(post_save, sender=Notification, dispatch_uid="realtime-notification")
def notification_event(sender, instance, created, **kwargs):
    if not created:
        return
    publish("notification", {"id": instance.pk, "title": instance.title, "message": instance.message[:500],
                             "level": instance.level, "notification_type": instance.notification_type,
                             "link": instance.link, "complaint": instance.complaint_id},
            users=[instance.user_id], complaint_id=instance.complaint_id)


@receiver(post_save, sender=Notification, dispatch_uid="notification-outbound")
def notification_outbound(sender, instance, created, **kwargs):
    if created:
        from apps.notifications.providers import queue_delivery

        queue_delivery(instance)
