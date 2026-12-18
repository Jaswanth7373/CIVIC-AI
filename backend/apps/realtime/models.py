"""The real-time event log.

Every event is stored once per *audience* (a user, a role or a department), so "what may this user see?" is a
single indexed query, and a client that was offline can replay everything after the last id it saw - over the
WebSocket (``{"type": "resume", "after": id}``) or the polling fallback (``GET /api/events/?after=id``). Rows of
the same event share ``key``; clients de-duplicate on it.
"""
from django.conf import settings
from django.db import models
from django.utils import timezone


class RealtimeEvent(models.Model):
    id = models.BigAutoField(primary_key=True)
    key = models.CharField(max_length=36, db_index=True)
    topic = models.CharField(max_length=40)
    complaint_id = models.PositiveBigIntegerField(null=True, blank=True)
    payload = models.JSONField(default=dict, blank=True)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, null=True, blank=True,
                             related_name="+")
    role = models.CharField(max_length=10, blank=True, default="")
    department = models.ForeignKey("departments.Department", on_delete=models.CASCADE, null=True, blank=True,
                                   related_name="+")
    created_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        ordering = ["id"]
        indexes = [
            models.Index(fields=["user", "id"], name="rt_user_idx"),
            models.Index(fields=["role", "id"], name="rt_role_idx"),
            models.Index(fields=["department", "id"], name="rt_dept_idx"),
        ]

    def as_message(self):
        return {"type": "event", "id": self.id, "key": self.key, "topic": self.topic,
                "complaint": self.complaint_id, "data": self.payload, "at": self.created_at.isoformat()}
