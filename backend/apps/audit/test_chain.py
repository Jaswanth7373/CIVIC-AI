"""Phase 3: the audit trail is append-only and tamper-evident (hash chain)."""
import io

from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import TestCase
from rest_framework.test import APIClient

from apps.accounts.models import User

from .chain import reseal_chain, seal_pending, verify_chain
from .models import AuditLog, ImmutableAuditError
from .services import log_action


class AuditChainTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.admin = User.objects.create_user("chain-admin@example.com", "pass-12345", role=User.Role.ADMIN)

    def write(self, n=3, seal=True):
        """Rows as a committed request leaves them (TestCase never commits, so sealing is triggered here)."""
        rows = [log_action(self.admin, "update", entity_type="Thing", entity_id=str(i), description=f"change {i}",
                           changes={"value": [i, i + 1]}) for i in range(n)]
        if seal:
            seal_pending()
        return [AuditLog.objects.get(pk=row.pk) for row in rows]

    def test_rows_link_to_their_predecessor(self):
        rows = self.write()
        self.assertEqual(rows[0].prev_hash, "")
        self.assertEqual(rows[1].prev_hash, rows[0].entry_hash)
        self.assertEqual([r.seq for r in rows], [1, 2, 3])
        self.assertEqual(rows[2].actor_ref, str(self.admin.pk))
        self.assertEqual(verify_chain(), {"ok": True, "checked": 3, "broken_at": None, "reason": "",
                                          "head_matches": True, "pending": 0})

    def test_rows_are_sealed_after_commit_not_inside_the_transaction(self):
        with self.captureOnCommitCallbacks(execute=False) as callbacks:
            row = log_action(self.admin, "other", description="inside a request transaction")
        self.assertIsNone(AuditLog.objects.get(pk=row.pk).seq)   # no chain lock held during the transaction
        self.assertEqual(len(callbacks), 1)
        callbacks[0]()                                            # ... the commit hook seals it
        self.assertEqual(AuditLog.objects.get(pk=row.pk).seq, 1)

    def test_sealing_follows_commit_order(self):
        early = log_action(self.admin, "other", description="lower id, its transaction commits last")
        late = log_action(self.admin, "other", description="higher id, committed first")
        AuditLog.objects.filter(pk=early.pk).update(seq=-1)   # still invisible (uncommitted) to the sealer
        self.assertEqual(seal_pending(), 1)
        AuditLog.objects.filter(pk=early.pk).update(seq=None)  # ... now it commits
        self.assertEqual(seal_pending(), 1)
        self.assertEqual(list(AuditLog.objects.order_by("seq").values_list("pk", flat=True)), [late.pk, early.pk])
        self.assertTrue(verify_chain()["ok"])

    def test_model_refuses_edits_and_deletes(self):
        row = self.write(1)[0]
        row.description = "rewritten"
        with self.assertRaises(ImmutableAuditError):
            row.save()
        with self.assertRaises(ImmutableAuditError):
            row.delete()

    def test_edit_through_sql_is_detected(self):
        rows = self.write()
        AuditLog.objects.filter(pk=rows[1].pk).update(description="nothing happened")
        result = verify_chain()
        self.assertFalse(result["ok"])
        self.assertEqual((result["broken_at"], result["checked"]), (rows[1].pk, 1))
        self.assertIn("modified", result["reason"])

    def test_deleted_middle_and_newest_rows_are_detected(self):
        rows = self.write(4)
        AuditLog.objects.filter(pk=rows[1].pk).delete()
        self.assertEqual(verify_chain()["broken_at"], rows[2].pk)
        reseal_chain("test purge")
        self.assertTrue(verify_chain()["ok"])
        self.assertTrue(AuditLog.objects.filter(description__startswith="Audit chain resealed").exists())
        AuditLog.objects.order_by("-id").filter(pk=AuditLog.objects.order_by("-id").first().pk).delete()
        result = verify_chain()
        self.assertFalse(result["ok"])
        self.assertFalse(result["head_matches"])

    def test_redacting_personal_data_and_deleting_the_actor_keep_the_chain(self):
        self.write()
        AuditLog.objects.update(ip_address=None, user_agent="")
        User.objects.filter(pk=self.admin.pk).delete()
        self.assertTrue(verify_chain()["ok"])

    def test_request_id_is_recorded(self):
        response = APIClient().post("/api/auth/login/", {"email": "chain-admin@example.com", "password": "pass-12345"},
                                    format="json", HTTP_X_REQUEST_ID="trace-0001-abcd")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(AuditLog.objects.filter(action="login").latest("id").request_id, "trace-0001-abcd")
        row = log_action(self.admin, "other", description="outside a request")
        self.assertEqual(row.request_id, "")

    def test_verify_endpoint_and_command(self):
        self.write(2)
        client = APIClient()
        client.force_authenticate(self.admin)
        response = client.get("/api/audit-logs/verify/")
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["ok"])
        out = io.StringIO()
        call_command("verify_audit_chain", stdout=out)
        self.assertIn("intact (2 entries)", out.getvalue())
        AuditLog.objects.update(description="x")
        with self.assertRaises(CommandError):
            call_command("verify_audit_chain", stdout=io.StringIO())

    def test_citizen_cannot_verify(self):
        citizen = User.objects.create_user("chain-citizen@example.com", "pass-12345", role=User.Role.CITIZEN)
        client = APIClient()
        client.force_authenticate(citizen)
        self.assertEqual(client.get("/api/audit-logs/verify/").status_code, 403)


class AuditFailureIsolationTests(TestCase):
    def test_failed_audit_write_does_not_undo_the_callers_work(self):
        from unittest import mock

        from django.db import connection, transaction

        def failing_insert(*args, **kwargs):
            with connection.cursor() as cursor:   # a real failing statement (aborts the transaction on PostgreSQL)
                cursor.execute("SELECT no_such_column FROM audit_auditlog")

        with transaction.atomic():
            user = User.objects.create_user("isolation@example.com", "pass-12345", role=User.Role.CITIZEN)
            with mock.patch("apps.audit.models.AuditLog.save", side_effect=failing_insert), \
                    self.assertLogs("apps.audit", level="ERROR"):
                self.assertIsNone(log_action(user, "create", entity=user, description="x"))
            user.first_name = "still usable"
            user.save()   # the transaction still works after the failed audit write
        self.assertEqual(User.objects.get(pk=user.pk).first_name, "still usable")
