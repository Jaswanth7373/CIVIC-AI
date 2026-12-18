"""Phase 4: the ten golden real-world scenarios of the upgrade brief, one test each, end to end.

==  =====================================================================  ===========================================
#   Scenario                                                               Runs where
==  =====================================================================  ===========================================
1   pothole road + intact pole -> roads, pole only a scene object          CLIP cached locally (skipped otherwise)
2   fallen pole with hanging wires -> electrical + emergency               CLIP cached locally
3   pothole + damaged transformer -> both detected, split offered          CLIP cached locally
4   night / blurry photo -> retake asked or needs review                   always (quality gate is mode-independent)
5   reused or screenshot image -> flagged, trust reduced                   always
6   faces / number plates -> blurred in the stored copy                    YuNet always; plates need the YOLO weights
7   offline submission -> queued, uploaded once, no duplicate              always (sync and async analysis)
8   worker killed / WebSocket dropped -> nothing lost, replayed             always
9   officer ignores a critical complaint -> escalates after the SLA        always
10  citizen A reads citizen B's complaint or events -> denied              always
==  =====================================================================  ===========================================

Scenarios 1-3 judge the production vision model (CLIP) on real photos; ``scripts/evaluate_golden.py`` prints the
same cases as a report. Demo mode is not expected to pass them (see docs/EVALUATION.md).
"""
import asyncio
import importlib.util
import io
import os
import unittest
from datetime import timedelta
from pathlib import Path
from unittest import mock

import numpy as np
from asgiref.sync import sync_to_async
from channels.testing import WebsocketCommunicator
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TransactionTestCase, override_settings
from django.urls import reverse
from django.utils import timezone
from PIL import Image
from rest_framework_simplejwt.tokens import AccessToken

from apps.accounts.models import CitizenProfile
from apps.complaints import test_realworld as rw
from apps.complaints.models import Complaint, StatusHistory
from apps.complaints.services.sla import escalate_overdue
from apps.complaints.tests import ComplaintAPITestCase
from apps.notifications.models import Notification
from apps.realtime.services import events_for, publish

from . import jobs
from .models import Job

BACKEND = Path(__file__).resolve().parents[2]
GOLDEN = BACKEND / "sample_data" / "golden"


def _load_golden_module():
    spec = importlib.util.spec_from_file_location("evaluate_golden", BACKEND / "scripts" / "evaluate_golden.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _clip_available():
    from ai.tests.test_realworld import _clip_available as available

    return available()


def golden_upload(name):
    return SimpleUploadedFile(name, (GOLDEN / name).read_bytes(), content_type="image/jpeg")


# --------------------------------------------------------------------------------------------------------------
# Scenarios 1-3: the production vision model on real photos
# --------------------------------------------------------------------------------------------------------------
@unittest.skipUnless(_clip_available(), "CLIP weights not cached locally (or GOLDEN_TESTS=0)")
class VisionScenarioTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from ai.tests.test_realworld import fresh_state

        cls.golden = _load_golden_module()
        cls.env = mock.patch.dict(os.environ, {"MODEL_MODE": "production", "VISION_REGIONS": "on", "VISION_TTA": "on"})
        cls.env.start()
        fresh_state()
        cls.fresh_state = fresh_state

    @classmethod
    def tearDownClass(cls):
        cls.env.stop()
        cls.fresh_state()

    def run_scenario(self, *scenarios):
        cases = [c for c in self.golden.load_cases() if c["scenario"] in scenarios]
        self.assertTrue(cases)
        for case in cases:
            with self.subTest(file=case["file"]):
                result = self.golden.run_case(case)
                failures = [(k, d) for k, ok, d in self.golden.check(case, result) if not ok]
                self.assertEqual(failures, [], case["description"])
        return cases

    def test_scenario_01_pothole_with_intact_pole_is_roads(self):
        self.run_scenario(1, "negative")   # plus three photos of intact poles that must not become "electrical"

    def test_scenario_02_fallen_pole_with_wires_is_an_electrical_emergency(self):
        self.run_scenario(2)

    def test_scenario_03_pothole_and_transformer_are_both_detected(self):
        self.run_scenario(3)


# --------------------------------------------------------------------------------------------------------------
# Scenarios 4-7, 9, 10: through the HTTP API with the shipped (demo) engine
# --------------------------------------------------------------------------------------------------------------
def screenshot_bytes():
    """A phone-screenshot-like image: flat UI bands, a handful of colours, a little 'text'."""
    img = np.full((1280, 720, 3), 245, dtype=np.uint8)
    img[:120] = (33, 150, 243)                      # app bar
    img[1180:] = (250, 250, 250)                    # navigation bar
    for row in range(200, 1100, 90):                # list rows with "text" strokes
        img[row:row + 4, 40:680] = (220, 220, 220)
        img[row + 30:row + 46, 40:40 + (row % 400) + 120] = (60, 60, 60)
    buf = io.BytesIO()
    Image.fromarray(img).save(buf, "PNG")
    return buf.getvalue()


class ApiScenarioTests(ComplaintAPITestCase):
    form = rw.RealWorldSubmissionTests.form

    def post(self, data, user=None, **headers):
        return self.as_user(user or self.citizen).post(reverse("complaint-list"), data, format="multipart", **headers)

    # --- 4 ----------------------------------------------------------------------------------------------------
    def test_scenario_04_night_or_blurry_photo_asks_for_a_retake(self):
        for name, issue in (("pothole_night.jpg", "too_dark"), ("pothole_blurred.jpg", "blurry")):
            with self.subTest(photo=name):
                response = self.as_user(self.citizen).post(
                    reverse("ai-analyze"), {"description": "Big pothole on the road near the market.",
                                            "image": golden_upload(name)}, format="multipart")
                self.assertEqual(response.status_code, 200, response.data)
                vision = response.data["vision"]
                retake = [i["code"] for i in vision["quality_gate"]["issues"] if i["level"] == "retake"]
                self.assertIn(issue, retake)
                self.assertTrue(vision.get("needs_review") or not response.data["fusion"].get("auto_route"))
                # submitted anyway: it is never auto-routed to an officer
                complaint = self.post(self.form(image=golden_upload(name)))
                self.assertEqual(complaint.status_code, 201, complaint.data)
                saved = Complaint.objects.get(pk=complaint.data["id"])
                self.assertEqual(saved.routing_decision, "triage")
                self.assertIsNone(saved.assigned_officer)

    # --- 5 ----------------------------------------------------------------------------------------------------
    def test_scenario_05_reused_or_screenshot_image_is_flagged_and_lowers_trust(self):
        trust = lambda user: CitizenProfile.objects.get_or_create(user=user)[0].trust_score  # noqa: E731
        start = trust(self.citizen)
        screenshot = self.post(self.form(image=SimpleUploadedFile("Screenshot_2026.png", screenshot_bytes(),
                                                                  content_type="image/png")))
        self.assertEqual(screenshot.status_code, 201, screenshot.data)
        flags = [f["code"] for f in Complaint.objects.get(pk=screenshot.data["id"]).integrity_flags]
        self.assertIn("screenshot", flags)
        after_screenshot = trust(self.citizen)
        self.assertLess(after_screenshot, start)

        self.assertEqual(self.post(self.form(image=rw.upload(seed=77)), user=self.other_citizen).status_code, 201)
        reused = self.post(self.form(image=rw.upload(seed=77), latitude="17.5123456"))   # ~11 km away
        complaint = Complaint.objects.get(pk=reused.data["id"])
        self.assertIn("reused_photo_elsewhere", [f["code"] for f in complaint.integrity_flags])
        self.assertEqual(complaint.routing_decision, "triage")
        self.assertLess(trust(self.citizen), after_screenshot)

    # --- 6 ----------------------------------------------------------------------------------------------------
    def _stored_vs_source(self, name):
        response = self.post(self.form(image=golden_upload(name)))
        self.assertEqual(response.status_code, 201, response.data)
        photo = Complaint.objects.get(pk=response.data["id"]).primary_image
        stored = np.asarray(Image.open(photo.image.path).convert("L"), dtype=float)
        source = Image.open(GOLDEN / name).convert("L")
        source = np.asarray(source.resize((stored.shape[1], stored.shape[0])), dtype=float)
        return photo.redaction, stored, source

    def test_scenario_06_faces_are_blurred_in_the_stored_copy(self):
        report, stored, source = self._stored_vs_source("pothole_with_pole_kolkata.jpg")
        self.assertGreaterEqual(report.get("faces", 0), 1, report)
        self.assertGreater(np.abs(stored - source).max(), 40)

    def test_scenario_06_number_plates_are_blurred_in_the_stored_copy(self):
        from ai.vision import scene

        with mock.patch.dict(os.environ, {"YOLO_SCENE": "auto"}):
            if not scene.scene_weights().is_file():
                self.skipTest("YOLO scene weights not downloaded (python scripts/download_yolo.py)")
            report, stored, source = self._stored_vs_source("downed_pole_townsville.jpg")
        self.assertGreaterEqual(report.get("plates", 0), 1, report)
        self.assertGreater(np.abs(stored - source).max(), 40)

    # --- 7 ----------------------------------------------------------------------------------------------------
    def test_scenario_07_offline_submission_is_uploaded_once(self):
        key = "outbox-7f3a9c"
        first = self.post(self.form(image=rw.upload(seed=70)), HTTP_IDEMPOTENCY_KEY=key)
        self.assertEqual(first.status_code, 201, first.data)
        # the connection dropped before the answer arrived: the outbox sends the same report again (twice)
        for _ in range(2):
            again = self.post(self.form(image=rw.upload(seed=70)), HTTP_IDEMPOTENCY_KEY=key)
            self.assertEqual((again.status_code, again.data["id"]), (200, first.data["id"]))
            self.assertEqual(again["Idempotent-Replay"], "true")
        self.assertEqual(Complaint.objects.filter(client_request_id=key).count(), 1)

    @override_settings(ANALYSIS_MODE="async")
    def test_scenario_07_offline_submission_is_uploaded_once_with_background_analysis(self):
        key = "outbox-async-1"
        with self.captureOnCommitCallbacks(execute=True):
            first = self.post(self.form(image=rw.upload(seed=71)), HTTP_IDEMPOTENCY_KEY=key)
        self.assertEqual(first.status_code, 202, first.data)
        with self.captureOnCommitCallbacks(execute=True):
            again = self.post(self.form(image=rw.upload(seed=71)), HTTP_IDEMPOTENCY_KEY=key)
        self.assertEqual(again.data["id"], first.data["id"])
        self.assertEqual(Job.objects.filter(kind="complaint.analyze").count(), 1)   # analysed once

    # --- 8 (worker part; the WebSocket part is below) --------------------------------------------------------
    @override_settings(ANALYSIS_MODE="async")
    def test_scenario_08_worker_killed_mid_analysis_loses_nothing(self):
        with self.captureOnCommitCallbacks(execute=True):
            response = self.post(self.form(image=rw.upload(seed=80)))
        complaint = Complaint.objects.get(pk=response.data["id"])
        job = jobs.claim()                  # a worker takes the job ...
        self.assertEqual(job.state, Job.State.RUNNING)
        Job.objects.filter(pk=job.pk).update(locked_at=timezone.now() - timedelta(hours=1))   # ... an hour ago
        # ... and was killed before it finished: no other worker may take it while it is merely running
        self.assertIsNone(jobs.claim())
        complaint.refresh_from_db()
        self.assertEqual(complaint.analysis_state, "queued")
        self.assertEqual(jobs.recover_stale(), 1)   # past JOB_STALE_SECONDS: back in the queue
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(jobs.run_pending(), 1)
        complaint.refresh_from_db()
        self.assertEqual(complaint.analysis_state, "done")
        self.assertNotEqual(complaint.status, "submitted")
        self.assertEqual(complaint.predictions.count(), 1)
        states = [e["data"].get("analysis_state") for e in events_for(self.citizen, 0)[0]
                  if e["topic"] == "complaint.analysis" and e["complaint"] == complaint.pk]
        self.assertEqual(states[-1], "done")

    # --- 9 ----------------------------------------------------------------------------------------------------
    def test_scenario_09_ignored_critical_complaint_escalates(self):
        complaint = self.c_assigned
        self.roads.head = self.roads_colleague
        self.roads.save(update_fields=["head"])
        now = timezone.now()
        Complaint.objects.exclude(pk=complaint.pk).update(sla_due_at=now + timedelta(days=30))
        Complaint.objects.filter(pk=complaint.pk).update(priority_level="critical", priority_score=95,
                                                         department=self.roads, escalation_level=0,
                                                         sla_due_at=now + timedelta(hours=4))
        self.assertEqual(escalate_overdue(now=now), 0)                       # still within the SLA
        overdue = now + timedelta(hours=5)                                   # the officer did nothing
        self.assertEqual(escalate_overdue(now=overdue), 1)
        complaint.refresh_from_db()
        self.assertEqual((complaint.escalation_level, complaint.status), (1, "assigned"))
        self.assertTrue(Notification.objects.filter(user=self.officer, notification_type="escalation").exists())
        self.assertEqual(escalate_overdue(now=overdue + timedelta(hours=25)), 1)   # still ignored: the head
        self.assertTrue(Notification.objects.filter(user=self.roads_colleague, notification_type="escalation")
                        .exists())
        self.assertEqual(escalate_overdue(now=overdue + timedelta(hours=50)), 1)   # then the administrators
        self.assertTrue(Notification.objects.filter(user=self.admin, notification_type="escalation").exists())
        levels = [e.metadata["level"] for e in StatusHistory.objects.filter(
            complaint=complaint, event=StatusHistory.Event.ESCALATED).order_by("id")]
        self.assertEqual(levels, [1, 2, 3])
        # the citizen sees it on the public timeline
        timeline = self.as_user(complaint.citizen).get(reverse("complaint-timeline", args=[complaint.pk]))
        self.assertEqual(timeline.status_code, 200)

    # --- 10 ---------------------------------------------------------------------------------------------------
    def test_scenario_10_citizen_cannot_read_another_citizens_complaint_or_events(self):
        theirs = self.make_complaint(citizen=self.other_citizen, category=self.pothole, department=self.roads,
                                     status="analyzed", description="Pothole outside my house, please fix.")
        with self.captureOnCommitCallbacks(execute=True):   # events are written when the transaction commits
            publish("complaint.timeline", {"status": "analyzed"}, users=[self.other_citizen.pk],
                    complaint_id=theirs.pk)
        client = self.as_user(self.citizen)
        for name in ("complaint-detail", "complaint-timeline"):
            with self.subTest(endpoint=name):
                self.assertIn(client.get(reverse(name, args=[theirs.pk])).status_code, (403, 404))
        self.assertIn(client.patch(reverse("complaint-detail", args=[theirs.pk]), {"title": "x"}).status_code,
                      (403, 404))
        self.assertIn(client.delete(reverse("complaint-detail", args=[theirs.pk])).status_code, (403, 404))
        listed = [row["id"] for row in client.get(reverse("complaint-list")).data["results"]]
        self.assertNotIn(theirs.pk, listed)
        polled = client.get("/api/events/?after=0").data["events"]
        self.assertFalse([e for e in polled if e["complaint"] == theirs.pk])
        self.assertFalse([e for e in events_for(self.citizen, 0)[0] if e["complaint"] == theirs.pk])
        # the owner does get it
        self.assertTrue([e for e in events_for(self.other_citizen, 0)[0] if e["complaint"] == theirs.pk])


# --------------------------------------------------------------------------------------------------------------
# Scenario 8 (WebSocket part) and 10 (WebSocket part): real ASGI sockets
# --------------------------------------------------------------------------------------------------------------
class SocketScenarioTests(TransactionTestCase):
    def setUp(self):
        from django.contrib.auth import get_user_model

        user_model = get_user_model()
        self.alice = user_model.objects.create_user("alice@scenario.test", "pass-12345", role="citizen")
        self.bob = user_model.objects.create_user("bob@scenario.test", "pass-12345", role="citizen")

    async def connect(self, user):
        from config.asgi import application

        communicator = WebsocketCommunicator(application, f"/ws/events/?token={AccessToken.for_user(user)}",
                                             headers=[(b"origin", b"http://localhost:5173")])
        connected, _ = await communicator.connect()
        self.assertTrue(connected)
        hello = await communicator.receive_json_from(timeout=2)
        return communicator, hello

    def test_scenario_08_dropped_socket_replays_missed_events_on_reconnect(self):
        async def run():
            socket, hello = await self.connect(self.alice)
            await socket.disconnect()                                            # the network drops
            for status in ("analyzed", "assigned"):                              # ... while the work goes on
                await sync_to_async(publish)("complaint.timeline", {"status": status}, users=[self.alice.pk],
                                             complaint_id=41)
            socket, _ = await self.connect(self.alice)                           # reconnect and resume
            await socket.send_json_to({"type": "resume", "after": hello["last_id"]})
            got = [await socket.receive_json_from(timeout=3) for _ in range(2)]
            self.assertEqual([m["data"]["status"] for m in got], ["analyzed", "assigned"])
            self.assertTrue(await socket.receive_nothing(timeout=1.5))          # exactly once, no duplicates
            await socket.disconnect()
        asyncio.run(run())

    def test_scenario_10_other_citizens_events_never_reach_the_socket(self):
        async def run():
            socket, _ = await self.connect(self.alice)
            await sync_to_async(publish)("complaint.timeline", {"status": "assigned"}, users=[self.bob.pk],
                                         complaint_id=99)
            self.assertTrue(await socket.receive_nothing(timeout=2.5))
            await sync_to_async(publish)("notification", {"title": "mine"}, users=[self.alice.pk])
            self.assertEqual((await socket.receive_json_from(timeout=3))["data"]["title"], "mine")
            await socket.disconnect()
        asyncio.run(run())
