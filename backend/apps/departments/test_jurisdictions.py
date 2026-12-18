"""Ward / zone routing (GeoJSON) and the SLA escalation ladder."""
from datetime import timedelta
from io import StringIO
from pathlib import Path
import json
import tempfile

from django.core.management import call_command
from django.test import TestCase, override_settings
from django.urls import reverse
from django.utils import timezone

from apps.complaints import test_realworld as rw
from apps.complaints.models import Complaint, StatusHistory
from apps.complaints.services.routing import route_department, routing_reason
from apps.complaints.services.sla import escalate_overdue
from apps.complaints.tests import ComplaintAPITestCase
from apps.notifications.models import Notification

from .geo import contains, find_jurisdiction, planar_area
from .models import Jurisdiction, JurisdictionRoute


def square(lng0, lat0, size, hole=None):
    ring = [[lng0, lat0], [lng0 + size, lat0], [lng0 + size, lat0 + size], [lng0, lat0 + size], [lng0, lat0]]
    rings = [ring]
    if hole:
        rings.append(hole)
    return {"type": "Polygon", "coordinates": rings}


class GeometryTests(TestCase):
    def test_point_in_polygon_with_hole_and_multipolygon(self):
        hole = [[78.42, 17.42], [78.44, 17.42], [78.44, 17.44], [78.42, 17.44], [78.42, 17.42]]
        poly = square(78.40, 17.40, 0.1, hole)
        self.assertTrue(contains(poly, 17.41, 78.41))
        self.assertFalse(contains(poly, 17.43, 78.43))   # inside the hole
        self.assertFalse(contains(poly, 17.60, 78.41))
        multi = {"type": "MultiPolygon", "coordinates": [square(0, 0, 1)["coordinates"],
                                                         square(10, 10, 1)["coordinates"]]}
        self.assertTrue(contains(multi, 10.5, 10.5))
        self.assertAlmostEqual(planar_area(square(0, 0, 2)), 4.0)

    def test_smallest_containing_jurisdiction_wins(self):
        Jurisdiction.objects.create(name="Zone", code="Z1", kind="zone", geometry=square(78.0, 17.0, 1.0))
        ward = Jurisdiction.objects.create(name="Ward 7", code="W7", geometry=square(78.4, 17.4, 0.05))
        self.assertEqual(find_jurisdiction(17.42, 78.42), ward)
        self.assertEqual(find_jurisdiction(17.9, 78.9).code, "Z1")
        self.assertIsNone(find_jurisdiction(10, 10))


class WardRoutingTests(ComplaintAPITestCase):
    def setUp(self):
        self.ward = Jurisdiction.objects.create(name="Banjara Hills", code="W-12", geometry=square(78.44, 17.40, 0.02))
        JurisdictionRoute.objects.create(jurisdiction=self.ward, category=self.pothole, department=self.waste)

    def test_ward_override_routes_and_is_explained(self):
        self.assertEqual(route_department(self.pothole), self.roads)
        self.assertEqual(route_department(self.pothole, self.ward), self.waste)
        self.assertIn("Banjara Hills", routing_reason(self.pothole, self.waste, self.ward))
        self.assertEqual(route_department(self.garbage, self.ward), self.garbage.department)

    def test_submitted_complaint_is_tagged_and_filterable(self):
        response = self.as_user(self.citizen).post(
            reverse("complaint-list"), rw.RealWorldSubmissionTests.form(self, image=rw.upload(seed=41)),
            format="multipart")
        self.assertEqual(response.status_code, 201, response.data)
        complaint = Complaint.objects.get(pk=response.data["id"])
        self.assertEqual(complaint.jurisdiction, self.ward)
        detail = self.as_user(self.admin).get(reverse("complaint-detail", args=[complaint.pk])).data
        self.assertEqual(detail["jurisdiction"]["code"], "W-12")
        listed = self.as_user(self.admin).get(reverse("complaint-list"), {"jurisdiction": self.ward.pk}).data
        self.assertEqual([row["id"] for row in listed["results"]], [complaint.pk])

    def test_lookup_and_list_endpoints(self):
        found = self.as_user(self.citizen).get(reverse("jurisdiction-lookup"), {"lat": 17.41, "lng": 78.45}).data
        self.assertEqual(found["code"], "W-12")
        self.assertIsNone(self.as_user(self.citizen).get(reverse("jurisdiction-lookup"),
                                                         {"lat": 1, "lng": 1}).data)
        self.assertEqual(self.as_user(self.citizen).get(reverse("jurisdiction-lookup")).status_code, 400)
        rows = self.as_user(self.citizen).get(reverse("jurisdiction-list"), {"geometry": 1}).data
        self.assertEqual(rows[0]["routes"], [{"category": "pothole", "department": self.waste.code}])
        self.assertEqual(rows[0]["geometry"]["type"], "Polygon")

    def test_import_command(self):
        collection = {"type": "FeatureCollection", "features": [
            {"type": "Feature", "properties": {"name": "Ward A", "code": "A"}, "geometry": square(1, 1, 1)},
            {"type": "Feature", "properties": {"name": "Point"}, "geometry": {"type": "Point", "coordinates": [1, 1]}},
        ]}
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "w.geojson"
            path.write_text(json.dumps(collection), encoding="utf-8")
            out, err = StringIO(), StringIO()
            call_command("import_jurisdictions", str(path), "--deactivate-missing", stdout=out, stderr=err)
        self.assertIn("1 created", out.getvalue())
        self.assertIn("skipped", err.getvalue())
        self.ward.refresh_from_db()
        self.assertFalse(self.ward.is_active)   # not in the file


@override_settings(SLA_ESCALATION_STEP_HOURS=24)
class EscalationTests(ComplaintAPITestCase):
    def test_ladder_officer_then_head_then_admins_once_each(self):
        complaint = self.c_assigned
        self.roads.head = self.roads_colleague
        self.roads.save(update_fields=["head"])
        now = timezone.now()
        Complaint.objects.filter(pk=complaint.pk).update(sla_due_at=now - timedelta(hours=2), department=self.roads,
                                                         escalation_level=0)
        Complaint.objects.exclude(pk=complaint.pk).update(sla_due_at=now + timedelta(days=30))
        self.assertEqual(escalate_overdue(now=now), 1)
        self.assertEqual(escalate_overdue(now=now), 0)   # level 1 only once
        complaint.refresh_from_db()
        self.assertEqual(complaint.escalation_level, 1)
        self.assertTrue(Notification.objects.filter(user=complaint.assigned_officer, notification_type="escalation")
                        .exists())

        self.assertEqual(escalate_overdue(now=now + timedelta(hours=30)), 1)
        self.assertTrue(Notification.objects.filter(user=self.roads_colleague, notification_type="escalation",
                                                    title__startswith="Escalation level 2").exists())
        self.assertEqual(escalate_overdue(now=now + timedelta(hours=60)), 1)
        self.assertTrue(Notification.objects.filter(user=self.admin, title__startswith="Escalation level 3").exists())
        events = StatusHistory.objects.filter(complaint=complaint, event=StatusHistory.Event.ESCALATED)
        self.assertEqual(sorted(e.metadata["level"] for e in events), [1, 2, 3])
        self.assertEqual(escalate_overdue(now=now + timedelta(days=10)), 0)

    def test_resolved_or_on_time_complaints_never_escalate(self):
        now = timezone.now()
        Complaint.objects.update(sla_due_at=now + timedelta(days=1))
        self.assertEqual(escalate_overdue(now=now), 0)
