"""Vision V2 API: upload -> background job -> stored report, objects and panels; review, export, statistics,
permissions and the complaint integration (auto analysis, hazard notification, severity suggestion).

The engine runs for real on the uploaded test photo, with its detector and CLIP cross-check replaced by fakes
(ai.tests.test_vision_v2), so no model files are needed."""
import io
import json
from unittest import mock

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from PIL import Image

from ai.tests.test_vision_v2 import FakeChecker, FakeDetector, agree, det
from ai.vision_v2 import config as v2cfg
from ai.vision_v2 import detectors, engine
from apps.complaints.tests import TEST_MEDIA_ROOT, ComplaintAPITestCase
from apps.core.models import Job
from apps.notifications.models import Notification

from .models import VisionAnalysis
from .services import auto_enabled, queue_for_complaint, run_analysis

URL = "/api/vision/analyses/"


def jpeg(name="street.jpg", size=(320, 240)):
    buffer = io.BytesIO()
    Image.new("RGB", size, (120, 120, 120)).save(buffer, format="JPEG")
    return SimpleUploadedFile(name, buffer.getvalue(), content_type="image/jpeg")


ROAD_DETECTIONS = [det("roads.road", 0.7, (0, 120, 320, 240)), det("roads.pothole", 0.6, (100, 150, 160, 200)),
                   det("roads.crack", 0.2, (200, 180, 300, 190))]
ROAD_CROPS = {"roads.road": agree("roads.road"), "roads.pothole": agree("roads.pothole"),
              "roads.crack": {"probability": 0.1, "top_key": "roads.road", "top_probability": 0.6}}
WIRE_DETECTIONS = [det("electricity.hanging_wire", 0.6, (0, 100, 320, 130))]
WIRE_CROPS = {"electricity.hanging_wire": agree("electricity.hanging_wire")}


@override_settings(MEDIA_ROOT=TEST_MEDIA_ROOT)
class VisionApiTests(ComplaintAPITestCase):
    def fake_engine(self, detections=ROAD_DETECTIONS, crops=ROAD_CROPS, scenes=None):
        patches = [
            mock.patch.object(detectors, "load_open_vocab", return_value=FakeDetector(detections)),
            mock.patch.object(engine, "load_clip_checker",
                              return_value=FakeChecker(scenes or {"roads": 0.7, "electricity": 0.3}, crops)),
            mock.patch.object(v2cfg, "load_calibration", return_value={
                "low": 0.12, "high": {"object": 0.4, "damage": 0.35}, "clip_agree": 0.35, "per_key": {},
                "calibrated": False, "fitted_at": None}),
            mock.patch.object(detectors, "trained_domain_models", return_value={}),
            mock.patch("ai.vision_v2.available", return_value=(True, "ready")),
        ]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)

    def upload(self, user=None, **extra):
        self.client.force_authenticate(user or self.officer)
        return self.client.post(URL, {"image": jpeg(), **extra}, format="multipart")

    # ---------------------------------------------------------------------------------------------- upload + job
    def test_upload_is_queued_then_analysed_in_the_background(self):
        self.fake_engine()
        response = self.upload(domains="roads,electricity")
        self.assertEqual(response.status_code, 202, response.data)
        analysis = VisionAnalysis.objects.get(pk=response.data["id"])
        self.assertEqual(analysis.status, "queued")
        self.assertEqual(analysis.requested_domains, ["roads", "electricity"])
        self.assertTrue(Job.objects.filter(kind="vision.analyze", payload__analysis=analysis.pk).exists())

        run_analysis(analysis.pk)
        analysis.refresh_from_db()
        self.assertEqual(analysis.status, "done", analysis.error)
        self.assertEqual(analysis.primary_domain, "roads")
        self.assertEqual(analysis.detected_objects.count(), 3)
        self.assertEqual(set(analysis.panels), {"original", "boxes", "segmentation", "damage"})
        self.assertEqual(analysis.report["department"]["category"], "pothole")
        self.assertEqual(analysis.report["department"]["department_name"], "Roads Department")
        self.assertIn(analysis.report["severity_suggestion"]["severity"], ("low", "medium", "high", "critical"))

        detail = self.client.get(f"{URL}{analysis.pk}/")
        self.assertEqual(detail.status_code, 200)
        self.assertEqual(detail.data["panel_names"], ["original", "boxes", "segmentation", "damage"])
        self.assertEqual(len(detail.data["objects"]), 3)
        panel = self.client.get(f"{URL}{analysis.pk}/panels/boxes/")
        self.assertEqual(panel.status_code, 200)
        self.assertEqual(panel["Content-Type"], "image/png")
        self.assertEqual(b"".join(panel.streaming_content)[:4], b"\x89PNG")
        self.assertEqual(self.client.get(f"{URL}{analysis.pk}/panels/ground_truth/").status_code, 404)

    def test_engine_not_installed_answers_503(self):
        with mock.patch("ai.vision_v2.available", return_value=(False, "weights missing")):
            response = self.upload()
        self.assertEqual(response.status_code, 503)
        self.assertIn("weights missing", response.data["detail"])
        self.assertFalse(VisionAnalysis.objects.exists())

    def test_engine_failure_is_recorded_on_the_analysis(self):
        self.fake_engine()
        analysis = VisionAnalysis.objects.get(pk=self.upload().data["id"])
        from ai.exceptions import ModelUnavailableError

        with mock.patch.object(detectors, "load_open_vocab", side_effect=ModelUnavailableError("no weights")):
            run_analysis(analysis.pk)
        analysis.refresh_from_db()
        self.assertEqual(analysis.status, "failed")
        self.assertIn("no weights", analysis.error)
        self.client.force_authenticate(self.officer)
        self.assertEqual(self.client.post(f"{URL}{analysis.pk}/retry/").status_code, 202)

    def test_validation(self):
        self.fake_engine()
        self.client.force_authenticate(self.officer)
        self.assertEqual(self.client.post(URL, {}, format="multipart").status_code, 400)
        bad_domain = self.client.post(URL, {"image": jpeg(), "domains": "roads,space"}, format="multipart")
        self.assertEqual(bad_domain.status_code, 400)
        bad_gt = self.client.post(URL, {"image": jpeg(), "ground_truth": json.dumps([{"key": "nope", "box": [0, 0, 1, 1]}])},
                                  format="multipart")
        self.assertEqual(bad_gt.status_code, 400)

    def test_ground_truth_adds_a_panel(self):
        self.fake_engine()
        response = self.upload(ground_truth=json.dumps([{"key": "roads.pothole", "box": [100, 150, 160, 200]}]))
        self.assertEqual(response.status_code, 202, response.data)
        run_analysis(response.data["id"])
        analysis = VisionAnalysis.objects.get(pk=response.data["id"])
        self.assertIn("ground_truth", analysis.panels)

    # ---------------------------------------------------------------------------------------------- complaints
    def test_analysing_a_complaint_photo_uses_the_complaints_scope(self):
        self.fake_engine()
        self.client.force_authenticate(self.officer)
        ok = self.client.post(URL, {"complaint": self.c_assigned.pk}, format="json")
        self.assertEqual(ok.status_code, 202, ok.data)
        run_analysis(ok.data["id"])
        self.assertEqual(VisionAnalysis.objects.get(pk=ok.data["id"]).status, "done")
        self.client.force_authenticate(self.waste_officer)   # other department: cannot see the complaint
        self.assertEqual(self.client.post(URL, {"complaint": self.c_assigned.pk}, format="json").status_code, 400)
        self.assertEqual(self.client.get(f"{URL}{ok.data['id']}/").status_code, 404)
        no_photo = self.client.post(URL, {"complaint": self.c_in_progress.pk}, format="json")
        self.assertEqual(no_photo.status_code, 400)

    def test_suspected_hazard_in_a_complaint_photo_notifies_for_inspection_only(self):
        self.fake_engine(WIRE_DETECTIONS, WIRE_CROPS, scenes={"electricity": 0.8})
        before = (self.c_assigned.severity, self.c_assigned.priority_score, self.c_assigned.department_id)
        analysis = VisionAnalysis.objects.create(complaint=self.c_assigned)
        run_analysis(analysis.pk)
        analysis.refresh_from_db()
        self.assertTrue(analysis.urgent_inspection)
        note = Notification.objects.filter(user=self.admin, title="Suspected hazard in a complaint photo").first()
        self.assertIsNotNone(note)
        self.assertIn("does not confirm a hazard", note.message)
        self.assertTrue(Notification.objects.filter(user=self.officer, complaint=self.c_assigned,
                                                    title="Suspected hazard in a complaint photo").exists())
        self.c_assigned.refresh_from_db()
        self.assertEqual((self.c_assigned.severity, self.c_assigned.priority_score, self.c_assigned.department_id),
                         before)   # nothing about the complaint itself is changed automatically

    def test_automatic_analysis_follows_the_setting(self):
        with override_settings(VISION_V2_AUTO="", CIVICAI={"MODEL_MODE": "demo"}):
            self.assertFalse(auto_enabled())
        with override_settings(VISION_V2_AUTO="", CIVICAI={"MODEL_MODE": "production"}):
            self.assertTrue(auto_enabled())
        with override_settings(VISION_V2_AUTO="false", CIVICAI={"MODEL_MODE": "production"}):
            self.assertFalse(auto_enabled())
        with override_settings(VISION_V2_AUTO="true"), mock.patch("ai.vision_v2.available", return_value=(True, "")):
            first = queue_for_complaint(self.c_assigned)
            self.assertIsNotNone(first)
            self.assertIsNone(queue_for_complaint(self.c_assigned))   # once per complaint
            self.assertIsNone(queue_for_complaint(self.c_in_progress))  # no photo

    # ---------------------------------------------------------------------------------------------- review
    def test_review_export_and_statistics(self):
        self.fake_engine()
        analysis_id = self.upload().data["id"]
        run_analysis(analysis_id)
        analysis = VisionAnalysis.objects.get(pk=analysis_id)
        ids = {o.key: o.object_id for o in analysis.detected_objects.all()}
        response = self.client.post(f"{URL}{analysis_id}/review/", {
            "objects": [{"object_id": ids["roads.pothole"], "status": "confirmed"},
                        {"object_id": ids["roads.crack"], "status": "relabelled", "key": "roads.surface_damage"}],
            "review_status": "corrected", "note": "Crack is broken surface."}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["review_status"], "corrected")
        crack = analysis.detected_objects.get(key="roads.crack")
        self.assertEqual((crack.human_status, crack.human_key), ("relabelled", "roads.surface_damage"))
        relabel_without_key = self.client.post(f"{URL}{analysis_id}/review/", {
            "objects": [{"object_id": ids["roads.road"], "status": "relabelled"}]}, format="json")
        self.assertEqual(relabel_without_key.status_code, 400)

        csv_response = self.client.get(f"{URL}{analysis_id}/export/?file=csv")
        self.assertEqual(csv_response.status_code, 200)
        text = csv_response.content.decode()
        self.assertTrue(text.startswith("object_id,domain,label"))
        self.assertIn("roads.surface_damage", text)
        report = json.loads(self.client.get(f"{URL}{analysis_id}/export/").content)
        self.assertEqual(report["review"]["status"], "corrected")

        stats = self.client.get("/api/vision/stats/").data
        self.assertEqual(stats["analyses"], 1)
        high = next(row for row in stats["review_agreement"] if row["status"] == "high_confidence")
        self.assertEqual((high["reviewed"], high["confirmed"], high["precision"]), (1, 1, 1.0))

    def test_permissions(self):
        self.client.force_authenticate(self.citizen)
        self.assertEqual(self.client.get(URL).status_code, 403)
        self.assertEqual(self.client.get("/api/vision/models/").status_code, 403)
        self.fake_engine()
        analysis_id = self.upload(self.officer).data["id"]
        self.client.force_authenticate(self.officer)
        self.assertEqual(self.client.delete(f"{URL}{analysis_id}/").status_code, 403)
        self.assertEqual([row["id"] for row in self.client.get(URL).data["results"]], [analysis_id])
        self.client.force_authenticate(self.waste_officer)   # not theirs, no complaint
        self.assertEqual(self.client.get(URL).data["results"], [])
        self.client.force_authenticate(self.admin)
        self.assertEqual(self.client.delete(f"{URL}{analysis_id}/").status_code, 204)

    def test_models_endpoint_describes_the_engine(self):
        self.client.force_authenticate(self.admin)
        data = self.client.get("/api/vision/models/").data
        self.assertEqual(len(data["domains"]), 12)
        self.assertIn("open_vocabulary", data)
        self.assertIn("available", data)
