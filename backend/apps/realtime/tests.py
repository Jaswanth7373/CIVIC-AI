"""Phase 2: background job queue, asynchronous analysis and real-time events (WebSocket + polling)."""
import asyncio
from datetime import timedelta
from unittest import mock

from asgiref.sync import sync_to_async
from channels.testing import WebsocketCommunicator
from django.test import TestCase, TransactionTestCase, override_settings
from django.urls import reverse
from django.utils import timezone
from rest_framework_simplejwt.tokens import AccessToken

from apps.complaints.models import Complaint, StatusHistory
from apps.complaints import test_realworld as rw
from apps.complaints.tests import ComplaintAPITestCase
from apps.core import jobs
from apps.core.models import Job
from apps.notifications.models import Notification

from .models import RealtimeEvent
from .services import events_for, publish


class JobQueueTests(TestCase):
    def setUp(self):
        self.calls = []
        jobs.breaker.success("test.ok")
        jobs.breaker.success("test.fail")

    def register(self):
        @jobs.register("test.ok")
        def ok(payload):
            self.calls.append(payload)
            return {"ok": True}

        @jobs.register("test.fail")
        def fail(payload):
            raise RuntimeError("engine down")

    def test_claim_is_exclusive_and_job_runs_once(self):
        self.register()
        with self.captureOnCommitCallbacks(execute=False):
            job = jobs.enqueue("test.ok", {"n": 1})
        first = jobs.claim()
        self.assertEqual(first.pk, job.pk)
        self.assertIsNone(jobs.claim())   # already running: nobody else can claim it
        self.assertEqual(jobs.execute(first), Job.State.DONE)
        self.assertEqual(self.calls, [{"n": 1}])
        job.refresh_from_db()
        self.assertEqual((job.state, job.attempts, job.result), ("done", 1, {"ok": True}))

    def test_failures_back_off_then_dead_letter_and_admin_retry(self):
        self.register()
        jobs.breaker.threshold = 99
        try:
            with self.captureOnCommitCallbacks(execute=False):
                job = jobs.enqueue("test.fail", max_attempts=2)
            self.assertEqual(jobs.execute(jobs.claim()), Job.State.QUEUED)
            job.refresh_from_db()
            self.assertGreater(job.run_after, timezone.now() + timedelta(seconds=5))   # backoff
            self.assertIn("engine down", job.last_error)
            Job.objects.filter(pk=job.pk).update(run_after=timezone.now())
            self.assertEqual(jobs.execute(jobs.claim()), Job.State.DEAD)
            with self.captureOnCommitCallbacks(execute=False):
                jobs.retry_dead(Job.objects.get(pk=job.pk))
            job.refresh_from_db()
            self.assertEqual((job.state, job.attempts), ("queued", 0))
        finally:
            jobs.breaker.threshold = 3

    def test_unknown_kind_goes_straight_to_dead_letter(self):
        with self.captureOnCommitCallbacks(execute=False):
            jobs.enqueue("test.nobody")
        self.assertEqual(jobs.execute(jobs.claim()), Job.State.DEAD)

    def test_stale_running_job_is_recovered(self):
        job = Job.objects.create(kind="test.ok", state=Job.State.RUNNING,
                                 locked_at=timezone.now() - timedelta(hours=1))
        self.assertEqual(jobs.recover_stale(), 1)
        job.refresh_from_db()
        self.assertEqual(job.state, "queued")

    def test_circuit_breaker_opens_defers_and_half_opens(self):
        clock = [0.0]
        breaker = jobs.CircuitBreaker(threshold=2, cooldown=30, clock=lambda: clock[0])
        self.assertTrue(breaker.allow("x"))
        breaker.failure("x")
        breaker.failure("x")
        self.assertEqual(breaker.state("x"), "open")
        self.assertFalse(breaker.allow("x"))
        clock[0] = 31
        self.assertTrue(breaker.allow("x"))    # one trial
        self.assertFalse(breaker.allow("x"))
        breaker.success("x")
        self.assertEqual(breaker.state("x"), "closed")


@override_settings(ANALYSIS_MODE="async")
class AsyncSubmissionTests(ComplaintAPITestCase):
    form = rw.RealWorldSubmissionTests.form

    def submit(self):
        with self.captureOnCommitCallbacks(execute=True):
            response = self.as_user(self.citizen).post(reverse("complaint-list"), self.form(image=rw.upload(seed=31)),
                                                       format="multipart")
        return response

    def test_submission_returns_202_then_the_worker_analyses_and_publishes(self):
        response = self.submit()
        self.assertEqual(response.status_code, 202, response.data)
        self.assertEqual(response.data["analysis"]["state"], "queued")
        complaint = Complaint.objects.get(pk=response.data["id"])
        self.assertEqual((complaint.status, complaint.analysis_state), ("submitted", "queued"))

        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(jobs.run_pending(), 1)
        complaint.refresh_from_db()
        self.assertEqual(complaint.analysis_state, "done")
        self.assertNotEqual(complaint.status, "submitted")
        self.assertTrue(complaint.predictions.exists())

        events, _, _ = events_for(self.citizen, 0)
        states = [e["data"].get("analysis_state") for e in events if e["topic"] == "complaint.analysis"]
        self.assertEqual(states, ["analyzing", "done"])
        self.assertTrue(any(e["topic"] == "complaint.timeline" for e in events))
        # the other citizen sees none of it
        self.assertFalse([e for e in events_for(self.other_citizen, 0)[0] if e["complaint"] == complaint.pk])

    def test_engine_failure_retries_then_marks_the_complaint_failed(self):
        response = self.submit()
        complaint = Complaint.objects.get(pk=response.data["id"])
        job = Job.objects.get(kind="complaint.analyze")
        Job.objects.filter(pk=job.pk).update(max_attempts=2)
        broken = {"steps": [{"key": "image_analysis", "label": "Image analysis", "status": "failed"}], "summary": {}}
        with mock.patch("apps.complaints.services.pipeline.process_new_complaint", return_value=broken), \
                mock.patch("apps.complaints.services.pipeline.reanalyze_complaint", return_value=broken), \
                self.captureOnCommitCallbacks(execute=True):
            jobs.run_pending()
            Job.objects.filter(pk=job.pk).update(run_after=timezone.now())
            jobs.run_pending()
        job.refresh_from_db()
        complaint.refresh_from_db()
        self.assertEqual(job.state, "dead")
        self.assertEqual(complaint.analysis_state, "failed")
        self.assertTrue(complaint.needs_manual_review)
        self.assertTrue(Notification.objects.filter(user=self.admin, title__startswith="Background job failed").exists())

    def test_idempotent_replay_while_queued(self):
        first = self.submit()
        with self.captureOnCommitCallbacks(execute=True):
            again = self.as_user(self.citizen).post(reverse("complaint-list"), self.form(image=rw.upload(seed=31)),
                                                    format="multipart", HTTP_IDEMPOTENCY_KEY="k-1")
            again2 = self.as_user(self.citizen).post(reverse("complaint-list"), self.form(image=rw.upload(seed=32)),
                                                     format="multipart", HTTP_IDEMPOTENCY_KEY="k-1")
        self.assertNotEqual(first.data["id"], again.data["id"])
        self.assertEqual(again2.status_code, 200)
        self.assertEqual(again2.data["id"], again.data["id"])
        self.assertEqual(Job.objects.filter(kind="complaint.analyze").count(), 2)


class EventScopingTests(ComplaintAPITestCase):
    def test_complaint_events_reach_owner_officers_of_department_and_admins_only(self):
        complaint = self.c_assigned
        with self.captureOnCommitCallbacks(execute=True):
            StatusHistory.objects.create(complaint=complaint, event=StatusHistory.Event.STATUS_CHANGED,
                                         new_status=complaint.status, remarks="test")
        def sees(user):
            return any(e["complaint"] == complaint.pk and e["topic"] == "complaint.timeline"
                       for e in events_for(user, 0)[0])
        self.assertTrue(sees(complaint.citizen))
        self.assertTrue(sees(self.admin))
        self.assertTrue(sees(complaint.assigned_officer))
        outsider = self.other_citizen if complaint.citizen_id != self.other_citizen.pk else self.citizen
        self.assertFalse(sees(outsider))

    def test_polling_endpoint_cursor_and_dedup(self):
        url = reverse("realtime-events")
        start = self.as_user(self.citizen).get(url).data
        self.assertEqual(start["events"], [])
        with self.captureOnCommitCallbacks(execute=True):
            publish("notification", {"title": "hi"}, users=[self.citizen], roles=["admin"])
        data = self.as_user(self.citizen).get(url, {"after": start["last_id"]}).data
        self.assertEqual([e["data"]["title"] for e in data["events"]], ["hi"])
        later = self.as_user(self.citizen).get(url, {"after": data["last_id"]}).data
        self.assertEqual(later["events"], [])
        self.assertEqual(self.as_user(self.citizen).get(url, {"after": "x"}).status_code, 400)
        self.client.force_authenticate(None)
        self.assertEqual(self.client.get(url).status_code, 401)

    def test_notifications_are_pushed_to_their_recipient(self):
        with self.captureOnCommitCallbacks(execute=True):
            Notification.objects.create(user=self.citizen, title="Officer assigned", message="m")
        self.assertTrue(any(e["topic"] == "notification" for e in events_for(self.citizen, 0)[0]))
        self.assertFalse(any(e["topic"] == "notification" and e["data"]["title"] == "Officer assigned"
                             for e in events_for(self.other_citizen, 0)[0]))


@override_settings(REALTIME_DB_POLL_SECONDS=0.05)
class WebSocketTests(TransactionTestCase):
    def setUp(self):
        from django.contrib.auth import get_user_model

        self.user = get_user_model().objects.create_user("ws@example.com", "pass-12345", role="citizen")

    async def _connect(self, token):
        from config.asgi import application

        communicator = WebsocketCommunicator(application, f"/ws/events/?token={token}",
                                             headers=[(b"origin", b"http://localhost:5173")])
        connected, code = await communicator.connect()
        return communicator, connected, code

    def test_rejects_missing_or_bad_token(self):
        async def run():
            communicator, connected, code = await self._connect("not-a-jwt")
            self.assertFalse(connected)
            self.assertEqual(code, 4401)
        asyncio.run(run())

    def test_live_event_resume_and_heartbeat(self):
        token = str(AccessToken.for_user(self.user))

        async def run():
            communicator, connected, _ = await self._connect(token)
            self.assertTrue(connected)
            hello = await communicator.receive_json_from(timeout=2)
            self.assertEqual(hello["type"], "hello")
            await communicator.send_json_to({"type": "ping"})
            self.assertEqual((await communicator.receive_json_from(timeout=2))["type"], "pong")
            await sync_to_async(publish)("notification", {"title": "live"}, users=[self.user.pk])
            event = await communicator.receive_json_from(timeout=3)
            self.assertEqual((event["topic"], event["data"]["title"]), ("notification", "live"))
            # resume from before the event: replayed exactly once
            await communicator.send_json_to({"type": "resume", "after": hello["last_id"]})
            replay = await communicator.receive_json_from(timeout=2)
            self.assertEqual(replay["key"], event["key"])
            await communicator.disconnect()
        asyncio.run(run())


class JobAdminAPITests(ComplaintAPITestCase):
    def test_admin_lists_and_retries_dead_jobs(self):
        job = Job.objects.create(kind="complaint.analyze", state=Job.State.DEAD, attempts=4, last_error="boom")
        url = reverse("system-jobs")
        self.assertEqual(self.as_user(self.citizen).get(url).status_code, 403)
        data = self.as_user(self.admin).get(url, {"state": "dead"}).data
        self.assertEqual(data["counts"]["dead"], 1)
        self.assertEqual(data["results"][0]["last_error"], "boom")
        with self.captureOnCommitCallbacks(execute=False):
            response = self.as_user(self.admin).post(reverse("system-job-retry", args=[job.pk]))
        self.assertEqual(response.status_code, 200)
        job.refresh_from_db()
        self.assertEqual((job.state, job.attempts), ("queued", 0))
        self.assertEqual(self.as_user(self.admin).post(reverse("system-job-retry", args=[job.pk])).status_code, 409)
