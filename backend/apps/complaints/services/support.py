""""Me too": a citizen confirms an existing open complaint instead of filing a duplicate.

The confirmation is idempotent (one per citizen), raises ``support_count``, which the priority engine counts
like a linked duplicate report, recalculates the priority (``trigger="citizen_support"``) and leaves a public
timeline entry, so the original reporter sees that neighbours face the same problem. Withdrawing undoes it.
"""
from django.db import IntegrityError, transaction
from django.db.models import F
from rest_framework.exceptions import PermissionDenied, ValidationError

from ..models import Complaint, ComplaintSupport, StatusHistory
from .priority import recalculate_priority
from .status import add_event


def _check(complaint, citizen):
    if getattr(citizen, "role", None) != "citizen":
        raise PermissionDenied("Only citizens can confirm an issue.")
    if complaint.citizen_id == citizen.pk:
        raise ValidationError({"detail": ["This is your own complaint."]})
    if complaint.status not in Complaint.OPEN_STATUSES:
        raise ValidationError({"detail": ["This complaint is no longer open."]})


def support(complaint, citizen):
    """Returns ``(created, support_count)``."""
    _check(complaint, citizen)
    try:
        with transaction.atomic():
            ComplaintSupport.objects.create(complaint=complaint, citizen=citizen)
            Complaint.objects.filter(pk=complaint.pk).update(support_count=F("support_count") + 1)
            complaint.refresh_from_db(fields=["support_count"])
            add_event(complaint, StatusHistory.Event.SUPPORTED,
                      remarks=f"Another citizen confirmed this issue ({complaint.support_count} confirmation"
                              f"{'s' if complaint.support_count != 1 else ''} so far).",
                      metadata={"support_count": complaint.support_count})
            recalculate_priority(complaint, trigger="citizen_support")
    except IntegrityError:
        complaint.refresh_from_db(fields=["support_count"])
        return False, complaint.support_count
    return True, complaint.support_count


def withdraw(complaint, citizen):
    with transaction.atomic():
        deleted, _ = ComplaintSupport.objects.filter(complaint=complaint, citizen=citizen).delete()
        if deleted:
            Complaint.objects.filter(pk=complaint.pk, support_count__gt=0).update(support_count=F("support_count") - 1)
            complaint.refresh_from_db(fields=["support_count"])
            recalculate_priority(complaint, trigger="citizen_support", notify=False)
    complaint.refresh_from_db(fields=["support_count"])
    return bool(deleted), complaint.support_count
