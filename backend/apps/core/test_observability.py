"""Phase 3 observability: request ids, structured logs, readiness probe and Prometheus metrics."""
import json
import logging
from datetime import timedelta
from unittest import mock

from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import User

from .models import Job
from .observability import JsonFormatter, RequestIdFilter, clean_request_id, metrics, request_id_var


class RequestIdTests(TestCase):
    def test_generated_when_missing_and_echoed(self):
        response = self.client.get("/api/health/")
        rid = response["X-Request-ID"]
        self.assertRegex(rid, r"^[0-9a-f]{32}$")

    def test_client_id_is_kept_but_sanitised(self):
        response = self.client.get("/api/health/", HTTP_X_REQUEST_ID="abc-123-xyz\n<script>")
        self.assertEqual(response["X-Request-ID"], "abc-123-xyzscript")
        self.assertEqual(clean_request_id("short"), "")  # too short to be useful: a fresh one is generated
        self.assertEqual(len(clean_request_id("a" * 200)), 64)

    def test_log_records_carry_the_request_id(self):
        record = logging.LogRecord("apps", logging.INFO, __file__, 1, "hello %s", ("world",), None)
        token = request_id_var.set("req-0000001")
        try:
            RequestIdFilter().filter(record)
        finally:
            request_id_var.reset(token)
        self.assertEqual(record.request_id, "req-0000001")
        line = json.loads(JsonFormatter().format(record))
        self.assertEqual((line["message"], line["request_id"], line["level"]), ("hello world", "req-0000001", "INFO"))
        outside = logging.LogRecord("apps", logging.INFO, __file__, 1, "x", (), None)
        RequestIdFilter().filter(outside)
        self.assertEqual(outside.request_id, "-")


class ReadinessTests(TestCase):
    def test_ready_when_everything_answers(self):
        response = self.client.get("/api/ready/")
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["status"], "ok")
        self.assertEqual({k: v["status"] for k, v in body["checks"].items()},
                         {"database": "ok", "cache": "ok", "jobs": "ok", "ai": "ok", "realtime": "ok"})

    def test_dead_letters_and_backlog_degrade_but_stay_ready(self):
        Job.objects.create(kind="x", state=Job.State.DEAD)
        Job.objects.create(kind="y", run_after=timezone.now() - timedelta(minutes=30))
        response = self.client.get("/api/ready/")
        self.assertEqual(response.status_code, 200)
        jobs = response.json()["checks"]["jobs"]
        self.assertEqual(response.json()["status"], "degraded")
        self.assertEqual(jobs["counts"]["dead"], 1)
        self.assertEqual(len(jobs["problems"]), 2)

    def test_database_failure_is_503(self):
        with mock.patch("apps.core.health_views._check_database", side_effect=ConnectionError("down")):
            response = self.client.get("/api/ready/")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["status"], "unavailable")
        self.assertEqual(response.json()["checks"]["database"], {"status": "error", "error": "ConnectionError"})
        self.assertNotIn("jobs", response.json()["checks"])


class MetricsTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.admin = User.objects.create_user("metrics-admin@example.com", "pass-12345", role=User.Role.ADMIN)
        cls.citizen = User.objects.create_user("metrics-citizen@example.com", "pass-12345", role=User.Role.CITIZEN)

    def setUp(self):
        metrics.reset()
        self.api = APIClient()

    def test_admin_reads_prometheus_text(self):
        self.client.get("/api/health/")
        self.client.get("/api/does-not-exist/")
        self.api.force_authenticate(self.admin)
        response = self.api.get("/api/metrics/")
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response["Content-Type"].startswith("text/plain"))
        text = response.content.decode()
        self.assertIn('civicai_http_requests_total{method="GET",status="2xx"} 1', text)
        self.assertIn('civicai_http_requests_total{method="GET",status="4xx"} 1', text)
        self.assertIn('civicai_http_request_duration_seconds_bucket{le="+Inf"} 2', text)
        self.assertIn('civicai_jobs{state="dead"} 0', text)
        self.assertIn('civicai_complaints{status="submitted"} 0', text)

    def test_citizen_and_anonymous_are_refused(self):
        self.assertIn(self.api.get("/api/metrics/").status_code, (401, 403))
        self.api.force_authenticate(self.citizen)
        self.assertEqual(self.api.get("/api/metrics/").status_code, 403)

    @override_settings(METRICS_TOKEN="scrape-secret-123")
    def test_scraper_token(self):
        ok = self.client.get("/api/metrics/", HTTP_AUTHORIZATION="Bearer scrape-secret-123")
        self.assertEqual(ok.status_code, 200)
        bad = self.client.get("/api/metrics/", HTTP_AUTHORIZATION="Bearer wrong")
        self.assertIn(bad.status_code, (401, 403))
