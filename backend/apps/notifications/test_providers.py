"""Outbound notification channels (console / e-mail / SMS webhook) delivered through the job queue."""
from unittest import mock

import requests
from django.core import mail
from django.test import TestCase, override_settings

from apps.accounts.models import User
from apps.core import jobs
from apps.core.models import Job

from .models import Notification


@override_settings(NOTIFY_CHANNELS="console,email,sms", NOTIFY_EXTERNAL_TYPES="emergency",
                   SMS_WEBHOOK_URL="https://sms.example.test/send", SMS_WEBHOOK_TOKEN="secret",
                   EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
class ProviderTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user("c@example.com", "pass-12345", phone="+919876543210")
        jobs.breaker.success("notify.deliver")

    def notify(self, kind="emergency"):
        with self.captureOnCommitCallbacks(execute=False):
            return Notification.objects.create(user=self.user, title="Live wire", message="Stay away",
                                               notification_type=kind, level="critical")

    def test_only_configured_types_go_out_one_job_per_channel(self):
        self.notify("officer_assigned")
        self.assertFalse(Job.objects.exists())
        self.notify()
        self.assertEqual(sorted(j.payload["channel"] for j in Job.objects.all()), ["console", "email", "sms"])

    def test_delivery_email_and_sms(self):
        self.notify()
        ok = mock.Mock(status_code=202)
        with mock.patch("apps.notifications.providers.requests.post", return_value=ok) as post:
            self.assertEqual(jobs.run_pending(), 3)
        self.assertEqual(set(Job.objects.values_list("state", flat=True)), {"done"})
        self.assertEqual(mail.outbox[0].to, ["c@example.com"])
        self.assertEqual(post.call_args.kwargs["json"]["to"], "+919876543210")
        self.assertEqual(post.call_args.kwargs["headers"]["Authorization"], "Bearer secret")

    def test_gateway_failure_is_retried_not_lost(self):
        self.notify()
        with mock.patch("apps.notifications.providers.requests.post",
                        side_effect=requests.ConnectionError("down")):
            jobs.run_pending()
        sms = Job.objects.get(payload__channel="sms")
        self.assertEqual((sms.state, sms.attempts), ("queued", 1))
        self.assertIn("unreachable", sms.last_error)
