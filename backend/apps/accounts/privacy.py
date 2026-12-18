"""Data-principal rights under India's Digital Personal Data Protection Act, 2023 (DPDP).

* :func:`export_user_data` - right to access (s.11): everything CivicAI holds about the signed-in person, as
  one JSON document (``GET /api/auth/my-data/``).
* :func:`erase_account` - right to erasure (s.12): a citizen closes their account (``POST /api/auth/erase/``
  with their password). Personal data is removed or overwritten; the complaints themselves stay, without the
  reporter's identity, because the city still has to fix the reported problem and keep a record of the work
  (s.12(3) allows retention required by law or for the specified purpose). Officer and administrator accounts
  belong to the municipality and are deactivated by an administrator instead.

Erasure is irreversible. It is written to the audit log without the erased e-mail address.
"""
from django.db import transaction
from django.utils import timezone

from apps.audit.models import AuditLog
from apps.audit.services import log_action

from .models import CitizenProfile, User
from .tokens import revoke_all_sessions

ERASED_DOMAIN = "erased.invalid"


def _iso(value):
    return value.isoformat() if value else None


def export_user_data(user):
    """All personal data held about ``user`` (profile, reports, feedback, supports, notifications, activity)."""
    from apps.complaints.models import Complaint, ComplaintSupport
    from apps.feedback.models import Feedback
    from apps.notifications.models import Notification

    profile = CitizenProfile.objects.filter(user=user).first()
    complaints = (Complaint.objects.filter(citizen=user).select_related("category", "location", "department")
                  .prefetch_related("images").order_by("created_at"))
    data = {
        "generated_at": timezone.now().isoformat(),
        "account": {
            "id": user.pk, "email": user.email, "first_name": user.first_name, "last_name": user.last_name,
            "phone": user.phone, "role": user.role, "date_joined": _iso(user.date_joined),
            "last_login": _iso(user.last_login), "avatar": user.avatar.url if user.avatar else None,
        },
        "citizen_profile": None,
        "complaints": [],
        "feedback": [],
        "supported_complaints": [],
        "notifications": [],
        "activity": [],
    }
    if profile:
        data["citizen_profile"] = {
            field: (_iso(getattr(profile, field)) if field == "date_of_birth" else getattr(profile, field))
            for field in ("address", "area", "city", "pincode", "date_of_birth", "gender", "preferred_language",
                          "email_notifications", "civic_points", "trust_score")
        }
    for complaint in complaints:
        location = complaint.location
        data["complaints"].append({
            "complaint_number": complaint.complaint_number, "title": complaint.title,
            "description": complaint.description, "status": complaint.status,
            "category": complaint.category.slug if complaint.category else None,
            "department": complaint.department.name if complaint.department else None,
            "created_at": _iso(complaint.created_at), "incident_at": _iso(complaint.incident_at),
            "location": {"latitude": float(location.latitude), "longitude": float(location.longitude),
                         "address": location.address} if location else None,
            "photos": [image.image.url for image in complaint.images.all() if image.image],
        })
    for item in Feedback.objects.filter(citizen=user).select_related("complaint").order_by("created_at"):
        data["feedback"].append({"complaint_number": item.complaint.complaint_number, "rating": item.rating,
                                 "comment": item.text, "created_at": _iso(item.created_at)})
    for support in ComplaintSupport.objects.filter(citizen=user).select_related("complaint"):
        data["supported_complaints"].append({"complaint_number": support.complaint.complaint_number,
                                             "created_at": _iso(support.created_at)})
    for note in Notification.objects.filter(user=user).order_by("-created_at")[:500]:
        data["notifications"].append({"title": note.title, "message": note.message, "is_read": note.is_read,
                                      "created_at": _iso(note.created_at)})
    for row in AuditLog.objects.filter(actor=user).order_by("-created_at")[:500]:
        data["activity"].append({"action": row.action, "description": row.description,
                                 "ip_address": row.ip_address, "created_at": _iso(row.created_at)})
    return data


class ErasureRefused(Exception):
    """The account cannot be erased by its owner (staff account)."""


def erase_account(user, *, request=None):
    """Anonymise ``user`` and remove their personal data. Returns a summary of what was removed."""
    from apps.feedback.models import Feedback
    from apps.notifications.models import Notification
    from apps.realtime.models import RealtimeEvent

    if user.role != User.Role.CITIZEN:
        raise ErasureRefused("Officer and administrator accounts are closed by an administrator.")
    with transaction.atomic():
        revoked = revoke_all_sessions(user)
        if user.avatar:
            user.avatar.delete(save=False)
        user.email = f"erased-{user.pk}@{ERASED_DOMAIN}"
        user.first_name, user.last_name, user.phone = "Erased", "citizen", ""
        user.is_active = False
        user.set_unusable_password()  # also invalidates every access token (password fingerprint)
        user.save()
        CitizenProfile.objects.filter(user=user).update(address="", area="", pincode="", date_of_birth=None,
                                                        gender="", email_notifications=False)
        Feedback.objects.filter(citizen=user).update(text="")  # the rating stays (service statistics)
        notifications = Notification.objects.filter(user=user).delete()[0]
        events = RealtimeEvent.objects.filter(user=user).delete()[0]
        AuditLog.objects.filter(actor=user).update(ip_address=None, user_agent="")
        log_action(None, AuditLog.Action.DELETE, entity=user,
                   description=f"Account #{user.pk} erased at the data principal's request (DPDP s.12)",
                   changes={"sessions_revoked": revoked, "notifications_deleted": notifications}, request=None)
    return {"sessions_revoked": revoked, "notifications_deleted": notifications, "events_deleted": events,
            "complaints_kept_anonymised": user.complaints.count()}
