"""Real-world submission flow: confidence gate, emergencies, integrity / trust, privacy, idempotency, multi-photo,
linked complaints and the learning loop (golden scenarios 5, 6, 7 and parts of 1-3)."""
import io
from pathlib import Path
from unittest import mock

import numpy as np
from django.core.files.uploadedfile import SimpleUploadedFile
from django.urls import reverse
from PIL import ExifTags, Image

from apps.accounts.models import CitizenProfile

from .models import AIFeedback, Complaint, ComplaintImage
from .services import integrity
from .services.pipeline import routing_gate
from .tests import ComplaintAPITestCase

BACKEND = Path(__file__).resolve().parents[2]
GOLDEN = BACKEND / "sample_data" / "golden"


def photo_bytes(seed=1, size=(640, 480), exif=None):
    """A noisy 'road' photo; different seeds give perceptually different photos."""
    rng = np.random.default_rng(seed)
    base = rng.integers(60, 200, (size[1] // 16, size[0] // 16, 3), dtype=np.uint8)
    img = Image.fromarray(base).resize(size, Image.NEAREST)
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=90, **({"exif": exif} if exif else {}))
    return buf.getvalue()


def upload(name="road.jpg", **kwargs):
    return SimpleUploadedFile(name, photo_bytes(**kwargs), content_type="image/jpeg")


def far_gps_exif():
    exif = Image.Exif()
    exif[ExifTags.Base.Make] = "TestPhone"
    exif[ExifTags.IFD.GPSInfo] = {ExifTags.GPS.GPSLatitudeRef: "N", ExifTags.GPS.GPSLatitude: (28.0, 36.0, 0.0),
                                  ExifTags.GPS.GPSLongitudeRef: "E", ExifTags.GPS.GPSLongitude: (77.0, 12.0, 0.0)}
    return exif.tobytes()   # New Delhi - the complaint below is reported in Hyderabad


class RealWorldSubmissionTests(ComplaintAPITestCase):
    def form(self, **overrides):
        data = {"description": "Large pothole near the school entrance causing traffic problems.",
                "latitude": "17.4123456", "longitude": "78.4481234", "address": "Road No. 12", "area": "Banjara Hills",
                "city": "Hyderabad", "pincode": "500034", "category": "pothole", "image": upload()}
        data.update(overrides)
        return {k: v for k, v in data.items() if v is not None}

    def post(self, data, user=None, **headers):
        return self.as_user(user or self.citizen).post(reverse("complaint-list"), data, format="multipart", **headers)

    # --- scenario 7: offline retry with an idempotency key creates the complaint once -----------------------------
    def test_idempotency_key_prevents_duplicates(self):
        first = self.post(self.form(client_request_id="offline-abc-1"))
        self.assertEqual(first.status_code, 201, first.data)
        again = self.post(self.form(image=upload(seed=2)), HTTP_IDEMPOTENCY_KEY="offline-abc-1")
        self.assertEqual(again.status_code, 200)
        self.assertEqual(again["Idempotent-Replay"], "true")
        self.assertEqual(again.data["id"], first.data["id"])
        self.assertEqual(Complaint.objects.filter(client_request_id="offline-abc-1").count(), 1)
        # another citizen's key never replays someone else's complaint
        other = self.post(self.form(image=upload(seed=3)), user=self.other_citizen, HTTP_IDEMPOTENCY_KEY="other-key")
        self.assertEqual(other.status_code, 201)

    # --- multi-photo -------------------------------------------------------------------------------------------
    def test_up_to_five_photos_are_stored_and_analysed(self):
        response = self.post(self.form(images=[upload(seed=4), upload(seed=5)]))
        self.assertEqual(response.status_code, 201, response.data)
        complaint = Complaint.objects.get(pk=response.data["id"])
        kinds = list(complaint.images.values_list("kind", flat=True))
        self.assertEqual(kinds, ["original", "additional", "additional"])
        vision = complaint.latest_prediction.raw_output.get("vision") or {}
        self.assertEqual(vision.get("consistency", {}).get("photos"), 3)
        too_many = self.post(self.form(images=[upload(seed=s) for s in range(10, 15)]))
        self.assertEqual(too_many.status_code, 400)

    # --- scenario 5: reused photo -> flagged, trust reduced ----------------------------------------------------
    def test_reused_photo_elsewhere_is_flagged_and_lowers_trust(self):
        self.assertEqual(self.post(self.form(image=upload(seed=42)), user=self.other_citizen).status_code, 201)
        response = self.post(self.form(image=upload(seed=42), latitude="17.5123456"))   # ~11 km away
        self.assertEqual(response.status_code, 201)
        complaint = Complaint.objects.get(pk=response.data["id"])
        self.assertIn("reused_photo_elsewhere", [f["code"] for f in complaint.integrity_flags])
        self.assertEqual(complaint.routing_decision, "triage")
        self.assertIsNone(complaint.assigned_officer)
        self.assertLess(CitizenProfile.objects.get(user=self.citizen).trust_score, 0.9)

    def test_same_citizen_reusing_a_photo_is_flagged(self):
        self.post(self.form(image=upload(seed=7)))
        response = self.post(self.form(image=upload(seed=7)))
        complaint = Complaint.objects.get(pk=response.data["id"])
        self.assertIn("reused_own_photo", [f["code"] for f in complaint.integrity_flags])

    def test_exif_gps_far_from_reported_location_is_flagged_but_not_stored(self):
        response = self.post(self.form(image=SimpleUploadedFile("p.jpg", photo_bytes(seed=9, exif=far_gps_exif()),
                                                                content_type="image/jpeg")))
        complaint = Complaint.objects.get(pk=response.data["id"])
        flags = {f["code"]: f for f in complaint.integrity_flags}
        self.assertIn("photo_location_mismatch", flags)
        stored = Image.open(complaint.primary_image.image.path)
        self.assertFalse(stored.getexif().get_ifd(ExifTags.IFD.GPSInfo))   # GPS never stored

    def test_low_trust_reporter_always_goes_to_triage(self):
        CitizenProfile.objects.update_or_create(user=self.citizen, defaults={"trust_score": 0.3})
        gate = {"decision": "auto", "reasons": []}
        with mock.patch("apps.complaints.services.pipeline.routing_gate", return_value=gate):
            response = self.post(self.form(image=upload(seed=11)))
        complaint = Complaint.objects.get(pk=response.data["id"])
        self.assertEqual(complaint.routing_decision, "triage")
        self.assertTrue(any("trust" in r for r in complaint.triage_reasons))

    # --- scenario 6: faces blurred in the stored copy -----------------------------------------------------------
    def test_faces_are_blurred_in_the_stored_photo(self):
        path = GOLDEN / "pothole_with_pole_kolkata.jpg"
        if not path.is_file():
            self.skipTest("golden photo missing")
        original = path.read_bytes()
        response = self.post(self.form(image=SimpleUploadedFile("street.jpg", original, content_type="image/jpeg")))
        self.assertEqual(response.status_code, 201)
        photo = Complaint.objects.get(pk=response.data["id"]).primary_image
        self.assertGreaterEqual(photo.redaction.get("faces", 0), 1, photo.redaction)
        stored = np.asarray(Image.open(photo.image.path).convert("L"), dtype=float)
        source = np.asarray(Image.open(io.BytesIO(original)).convert("L"), dtype=float)
        if stored.shape == source.shape:
            self.assertGreater(np.abs(stored - source).max(), 40)   # some region was changed by the blur

    # --- confidence gate ----------------------------------------------------------------------------------------
    def test_routing_gate(self):
        config = {"fusion": {"auto_route_min_confidence": 0.75, "auto_route_min_margin": 0.2},
                  "confidence_gate_enabled": True}
        self.assertEqual(routing_gate({"fusion": {"auto_route": True}}, config)["decision"], "auto")
        held = routing_gate({"fusion": {"auto_route": False, "gate_reasons": ["low"]}}, config)
        self.assertEqual(held, {"decision": "triage", "reasons": ["low"]})
        legacy = routing_gate({"fusion": {"confidence": 0.6, "margin": 0.5}}, config)
        self.assertEqual(legacy["decision"], "triage")
        self.assertEqual(routing_gate({"fusion": {}}, {**config, "confidence_gate_enabled": False})["decision"], "auto")

    def test_triage_complaint_keeps_a_department_but_no_officer_and_admins_are_told(self):
        held = {"decision": "triage", "reasons": ["confidence 52% is below the 75% auto-routing threshold"]}
        with mock.patch("apps.complaints.services.pipeline.routing_gate", return_value=held):
            response = self.post(self.form(image=upload(seed=12)))
        complaint = Complaint.objects.get(pk=response.data["id"])
        self.assertEqual(complaint.routing_decision, "triage")
        self.assertTrue(complaint.needs_manual_review)
        self.assertIsNone(complaint.assigned_officer)
        self.assertEqual(response.data["analysis"]["summary"]["routing_decision"], "triage")
        from apps.notifications.models import Notification

        self.assertTrue(Notification.objects.filter(user=self.admin, notification_type="triage_required").exists())

    # --- emergency (scenario 2 at the service level) -------------------------------------------------------------
    def test_text_emergency_forces_critical_and_alerts_the_department_head(self):
        from apps.departments.models import Department

        Department.objects.update(head=self.roads_colleague)   # whichever department the demo engine picks
        response = self.post(self.form(description="Live wire fallen on the road near the school, sparks everywhere!",
                                       category="pothole", image=upload(seed=13)))
        complaint = Complaint.objects.get(pk=response.data["id"])
        self.assertTrue(complaint.is_emergency)
        self.assertEqual(complaint.priority_level, "critical")
        summary = response.data["analysis"]["summary"]
        self.assertTrue(summary["is_emergency"])
        self.assertIn("112", summary["safety_message"])
        from apps.notifications.models import Notification

        self.assertTrue(Notification.objects.filter(user=self.roads_colleague, notification_type="emergency")
                        .exists())
        self.assertTrue(Notification.objects.filter(user=self.citizen, notification_type="emergency").exists())

    # --- learning loop: citizen correction + linked complaints -------------------------------------------------
    def test_citizen_correction_is_stored_as_feedback(self):
        response = self.post(self.form(category="garbage", ai_suggested_category="pothole", image=upload(seed=14)))
        complaint = Complaint.objects.get(pk=response.data["id"])
        feedback = AIFeedback.objects.get(complaint=complaint)
        self.assertEqual((feedback.source, feedback.predicted_category, feedback.corrected_category),
                         ("citizen", "pothole", "garbage"))
        self.assertTrue(feedback.model_version)

    def test_linked_complaints_share_a_group_and_go_to_other_departments(self):
        response = self.post(self.form(linked_categories=["garbage"], image=upload(seed=15)))
        self.assertEqual(response.status_code, 201, response.data)
        parent = Complaint.objects.get(pk=response.data["id"])
        self.assertIsNotNone(parent.group_id)
        siblings = Complaint.objects.filter(group_id=parent.group_id).exclude(pk=parent.pk)
        self.assertEqual(siblings.count(), 1)
        child = siblings.get()
        self.assertEqual(child.reported_category, self.garbage)
        self.assertEqual(child.images.count(), parent.images.count())
        self.assertEqual(len(response.data["analysis"]["summary"]["linked_complaints"]), 1)


class IntegrityUnitTests(ComplaintAPITestCase):
    def test_hamming_and_distance(self):
        self.assertEqual(integrity.hamming("ff00", "ff01"), 1)
        self.assertEqual(integrity.hamming("zz", "00"), 64)
        self.assertAlmostEqual(integrity.haversine_m(17.0, 78.0, 17.0, 78.0), 0.0)
        self.assertGreater(integrity.haversine_m(17.385, 78.486, 28.61, 77.21), 1_200_000)

    def test_trust_goes_down_and_slowly_up(self):
        score = integrity.apply_trust(self.citizen, [{"code": "reused_photo_elsewhere", "penalty": 0.2}])
        self.assertAlmostEqual(score, 0.8)
        self.assertAlmostEqual(integrity.apply_trust(self.citizen, []), 0.82)

    def test_irrelevant_upload_needs_no_defect_and_off_topic_text(self):
        analysis = {"vision": {"primary_category": "other", "detections": [], "quality_gate": {"issues": []}},
                    "text": {"category": "other", "confidence": 0.2}}
        self.assertEqual([f["code"] for f in integrity.analysis_flags(analysis)], ["irrelevant_upload"])
        analysis["text"] = {"category": "pothole", "confidence": 0.9}
        self.assertEqual(integrity.analysis_flags(analysis), [])
