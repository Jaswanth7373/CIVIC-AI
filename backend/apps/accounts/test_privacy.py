"""Phase 3: DPDP rights (access + erasure) and the retention sweep."""
import io
from datetime import timedelta

from django.core.management import call_command
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.audit.chain import verify_chain
from apps.audit.models import AuditLog
from apps.audit.services import log_action
from apps.complaints.models import Complaint
from apps.complaints.tests import ComplaintAPITestCase
from apps.core.models import Job
from apps.core.retention import apply_retention
from apps.notifications.models import Notification

from .models import CitizenProfile, User


class DataRightsTests(ComplaintAPITestCase):
    def api(self, user):
        client = APIClient()
        client.force_authenticate(user)
        return client

    def test_my_data_contains_own_records_only(self):
        Notification.objects.create(user=self.citizen, title="Hi", message="Your report moved")
        response = self.api(self.citizen).get("/api/auth/my-data/")
        self.assertEqual(response.status_code, 200)
        self.assertIn("attachment", response["Content-Disposition"])
        data = response.json()
        self.assertEqual(data["account"]["email"], "ravi@example.com")
        numbers = {c["complaint_number"] for c in data["complaints"]}
        own = set(Complaint.objects.filter(citizen=self.citizen).values_list("complaint_number", flat=True))
        self.assertEqual(numbers, own)
        self.assertTrue(own)
        self.assertEqual(data["notifications"][0]["title"], "Hi")
        self.assertTrue(AuditLog.objects.filter(action="export", actor=self.citizen).exists())
        self.assertEqual(APIClient().get("/api/auth/my-data/").status_code, 401)

    def test_erase_requires_password_and_confirmation(self):
        client = self.api(self.citizen)
        self.assertEqual(client.post("/api/auth/erase/", {"password": "pass-12345"}).status_code, 400)
        self.assertEqual(client.post("/api/auth/erase/", {"password": "nope", "confirm": "ERASE"}).status_code, 400)
        self.citizen.refresh_from_db()
        self.assertTrue(self.citizen.is_active)

    def test_erase_anonymises_and_keeps_complaints(self):
        CitizenProfile.objects.update_or_create(user=self.citizen, defaults={"address": "12 MG Road",
                                                                            "pincode": "500001"})
        Notification.objects.create(user=self.citizen, title="x", message="y")
        log_action(self.citizen, "login", entity=self.citizen, description="login")
        AuditLog.objects.filter(actor=self.citizen).update(ip_address="10.0.0.1")  # bypasses the guard, like SQL
        count = Complaint.objects.filter(citizen=self.citizen).count()
        response = self.api(self.citizen).post("/api/auth/erase/", {"password": "pass-12345", "confirm": "ERASE"})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["complaints_kept_anonymised"], count)
        user = User.objects.get(pk=self.citizen.pk)
        self.assertEqual((user.email, user.first_name, user.phone, user.is_active),
                         (f"erased-{user.pk}@erased.invalid", "Erased", "", False))
        self.assertFalse(user.has_usable_password())
        profile = CitizenProfile.objects.get(user=user)
        self.assertEqual((profile.address, profile.pincode), ("", ""))
        self.assertFalse(Notification.objects.filter(user=user).exists())
        self.assertFalse(AuditLog.objects.filter(actor=user, ip_address__isnull=False).exists())
        self.assertEqual(Complaint.objects.filter(citizen=user).count(), count)
        erased = AuditLog.objects.filter(action="delete", entity_id=str(user.pk)).latest("id")
        self.assertNotIn("ravi@example.com", erased.description)
        # the old e-mail can no longer sign in
        login = APIClient().post("/api/auth/login/", {"email": "ravi@example.com", "password": "pass-12345"})
        self.assertIn(login.status_code, (400, 401))
        # redaction left the audit chain intact
        self.assertTrue(verify_chain()["ok"])

    def test_staff_cannot_self_erase(self):
        self.assertEqual(self.api(self.officer).post("/api/auth/erase/", {"password": "pass-12345",
                                                                           "confirm": "ERASE"}).status_code, 403)


class RetentionTests(ComplaintAPITestCase):
    def test_sweep_deletes_and_redacts_only_expired_rows(self):
        now = timezone.now()
        old_job = Job.objects.create(kind="x", state=Job.State.DONE, finished_at=now - timedelta(days=40))
        new_job = Job.objects.create(kind="x", state=Job.State.DONE, finished_at=now - timedelta(days=2))
        dead = Job.objects.create(kind="x", state=Job.State.DEAD, finished_at=now - timedelta(days=400))
        read_old = Notification.objects.create(user=self.citizen, title="a", message="a", is_read=True,
                                               created_at=now - timedelta(days=200))
        unread_old = Notification.objects.create(user=self.citizen, title="b", message="b",
                                                 created_at=now - timedelta(days=200))
        old_log = log_action(self.admin, "other", description="old")
        AuditLog.objects.filter(pk=old_log.pk).update(ip_address="10.1.1.1", user_agent="UA")
        new_log = log_action(self.admin, "other", description="new")
        AuditLog.objects.filter(pk=new_log.pk).update(ip_address="10.1.1.2")
        later = now + timedelta(days=91)  # the "old" log is now past AUDIT_IP_RETENTION_DAYS ...
        with override_settings(AUDIT_IP_RETENTION_DAYS=90):
            dry = apply_retention(now, dry_run=True)
            self.assertEqual((dry["jobs"], dry["notifications"]), (1, 1))
            result = apply_retention(now)
        self.assertEqual(result["jobs"], 1)
        self.assertFalse(Job.objects.filter(pk=old_job.pk).exists())
        self.assertTrue(Job.objects.filter(pk__in=[new_job.pk, dead.pk]).count() == 2)  # dead letters are kept
        self.assertFalse(Notification.objects.filter(pk=read_old.pk).exists())
        self.assertTrue(Notification.objects.filter(pk=unread_old.pk).exists())
        self.assertEqual(AuditLog.objects.get(pk=old_log.pk).ip_address, "10.1.1.1")  # not old enough yet
        apply_retention(later)
        self.assertIsNone(AuditLog.objects.get(pk=old_log.pk).ip_address)
        self.assertEqual(AuditLog.objects.get(pk=old_log.pk).user_agent, "")
        self.assertTrue(verify_chain()["ok"])

    def test_command_dry_run(self):
        out = io.StringIO()
        call_command("apply_retention", "--dry-run", stdout=out)
        self.assertIn("jobs: would affect 0", out.getvalue())
