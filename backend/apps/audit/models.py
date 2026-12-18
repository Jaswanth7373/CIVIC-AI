"""Audit trail of security-relevant and administrative actions.

The trail is tamper-evident: every row stores ``entry_hash`` = SHA-256 over its content and the previous row's
hash (``prev_hash``), so editing, deleting or re-ordering any row breaks the chain from that point on
(:func:`apps.audit.chain.verify_chain`, ``GET /api/audit-logs/verify/``, ``manage.py verify_audit_chain``).
Rows cannot be changed or deleted through the model (``save`` of an existing row and ``delete`` raise).

Rows are *sealed* into the chain right after their transaction commits (:func:`apps.audit.chain.seal_pending`,
a short transaction of its own that numbers them with ``seq``), not while it is open: holding the chain lock
for the rest of a long request transaction would serialise every audit write in the system on PostgreSQL.

The hash deliberately leaves out ``ip_address`` and ``user_agent`` (personal data the retention policy redacts
after ``AUDIT_IP_RETENTION_DAYS``) and the ``actor`` foreign key (nulled when an account is deleted): it covers
``actor_ref``, the actor's id captured when the row was written.
"""
from django.conf import settings
from django.db import models, transaction
from django.utils import timezone


class ImmutableAuditError(Exception):
    """Raised on an attempt to change or delete an audit row through the model."""


class AuditLog(models.Model):
    class Action(models.TextChoices):
        CREATE = "create", "Create"
        UPDATE = "update", "Update"
        DELETE = "delete", "Delete"
        REGISTER = "register", "Register"
        LOGIN = "login", "Login"
        LOGOUT = "logout", "Logout"
        PASSWORD_CHANGE = "password_change", "Password change"
        STATUS_CHANGE = "status_change", "Status change"
        ASSIGN = "assign", "Assign"
        REASSIGN = "reassign", "Reassign"
        AI_OVERRIDE = "ai_override", "AI override"
        VERIFY = "verify", "Verification"
        DUPLICATE_REVIEW = "duplicate_review", "Duplicate review"
        CONFIG_CHANGE = "config_change", "Configuration change"
        EXPORT = "export", "Report export"
        OTHER = "other", "Other"

    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="audit_logs"
    )
    action = models.CharField(max_length=30, choices=Action.choices, db_index=True)
    entity_type = models.CharField(max_length=60, blank=True, db_index=True)
    entity_id = models.CharField(max_length=64, blank=True)
    description = models.CharField(max_length=255)
    changes = models.JSONField(default=dict, blank=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    user_agent = models.CharField(max_length=255, blank=True)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)
    request_id = models.CharField(max_length=64, blank=True)
    actor_ref = models.CharField(max_length=32, blank=True, help_text="Actor id when the row was written.")
    prev_hash = models.CharField(max_length=64, blank=True)
    entry_hash = models.CharField(max_length=64, blank=True, db_index=True)
    seq = models.BigIntegerField(null=True, blank=True, unique=True, help_text="Position in the hash chain.")

    class Meta:
        ordering = ["-created_at", "-id"]
        indexes = [models.Index(fields=["entity_type", "entity_id"], name="audit_entity_idx")]

    def __str__(self):
        return f"[{self.created_at:%Y-%m-%d %H:%M}] {self.action} {self.entity_type}#{self.entity_id}"

    def compute_hash(self, prev_hash=None):
        """SHA-256 over the immutable content of this row chained to ``prev_hash``."""
        from .chain import hash_entry

        return hash_entry(self, self.prev_hash if prev_hash is None else prev_hash)

    def save(self, *args, **kwargs):
        if not self._state.adding:
            raise ImmutableAuditError("Audit log rows are append-only.")
        if not self.actor_ref and self.actor_id:
            self.actor_ref = str(self.actor_id)
        super().save(*args, **kwargs)
        from .chain import seal_pending

        connection = transaction.get_connection(kwargs.get("using") or "default")
        if connection.in_atomic_block:
            transaction.on_commit(seal_pending, robust=True)
        else:
            seal_pending()

    def delete(self, *args, **kwargs):
        raise ImmutableAuditError("Audit log rows cannot be deleted.")


class AuditChainHead(models.Model):
    """Single row holding the hash of the newest audit entry; locked while a row is appended."""

    last_hash = models.CharField(max_length=64, blank=True)
    last_id = models.BigIntegerField(null=True, blank=True, help_text="seq of the newest sealed entry")

    def __str__(self):
        return f"Audit chain head #{self.last_id}"
