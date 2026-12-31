"""Officers who handle a single category (``OfficerProfile.category``) and ``manage.py seed_category_officers``."""
import io
import os
from unittest import mock

from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.assignments.services import auto_assign, recommend_officers
from apps.complaints.models import Complaint, Location, StatusHistory
from apps.complaints.permissions import scope_complaints
from apps.complaints.services.status import add_remark, get_allowed_actions
from apps.core import demo_data as demo
from apps.core.models import Job
from apps.core.test_seed import TemporaryMediaMixin
from apps.core.management.commands import seed_category_officers
from apps.departments.defaults import ensure_categories, ensure_departments
from apps.departments.models import CivicCategory, Department
from apps.notifications.models import Notification
from apps.notifications.services import notify_department_officers
from apps.officers.models import OfficerProfile
from apps.realtime.models import RealtimeEvent
from apps.realtime.services import audience_filter


class CategoryOfficerTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        ensure_departments()
        ensure_categories()
        cls.roads = Department.objects.get(code="ROADS")
        cls.category = {row.slug: row for row in CivicCategory.objects.all()}
        cls.admin = User.objects.create_user(email="admin@test.local", password="x-Pass-123", role="admin",
                                             first_name="Admin")
        cls.citizen = User.objects.create_user(email="c@test.local", password="x-Pass-123", role="citizen",
                                               first_name="Citizen")
        cls.general = cls.officer("general", None)
        cls.pothole = cls.officer("pothole", "pothole")
        cls.manhole = cls.officer("manhole", "open_manhole")

    @classmethod
    def officer(cls, name, slug, *, department=None):
        user = User.objects.create_user(email=f"{name}@test.local", password="x-Pass-123", role="officer",
                                        first_name=name.title())
        OfficerProfile.objects.update_or_create(user=user, defaults={
            "department": department or cls.roads, "category": cls.category[slug] if slug else None,
            "employee_id": f"T-{name}"})
        return User.objects.get(pk=user.pk)

    def complaint(self, slug, **values):
        category = self.category[slug]
        location = Location.objects.create(latitude=17.43, longitude=78.44, address="Main road")
        return Complaint.objects.create(**{
            "citizen": self.citizen, "title": slug, "description": f"A {slug} on the main road", "category": category,
            "department": category.department, "status": "analyzed", "location": location, **values})

    def test_queue_holds_only_the_officers_category(self):
        pothole, manhole = self.complaint("pothole"), self.complaint("open_manhole")
        self.assertEqual(list(scope_complaints(Complaint.objects.all(), self.pothole)), [pothole])
        self.assertEqual(set(scope_complaints(Complaint.objects.all(), self.general)), {pothole, manhole})
        client = APIClient()
        client.force_authenticate(self.pothole)
        self.assertEqual(client.get(f"/api/complaints/{pothole.pk}/").status_code, 200)
        self.assertEqual(client.get(f"/api/complaints/{manhole.pk}/").status_code, 404)
        self.assertNotIn("add_remark", get_allowed_actions(manhole, self.pothole))
        self.assertIn("add_remark", get_allowed_actions(pothole, self.pothole))
        with self.assertRaises(Exception):
            add_remark(manhole, actor=self.pothole, remarks="Not mine")

    def test_a_complaint_assigned_by_hand_stays_visible(self):
        crack = self.complaint("road_crack", assigned_officer=self.pothole)
        self.assertIn(crack, scope_complaints(Complaint.objects.all(), self.pothole))

    def test_new_complaints_go_to_the_category_officer_first(self):
        assignment = auto_assign(self.complaint("pothole"))
        self.assertEqual(assignment.officer, self.pothole)
        self.assertIn("Handles only Roads / Potholes", assignment.recommendation_reasons)
        ranked = [item["officer"] for item in recommend_officers(self.complaint("open_manhole"), limit=None)]
        self.assertEqual(ranked, [self.manhole, self.general])  # never the pothole officer

    def test_other_officers_take_over_when_the_category_officer_cannot(self):
        OfficerProfile.objects.filter(user=self.pothole).update(is_available=False)
        self.assertEqual(auto_assign(self.complaint("pothole")).officer, self.general)
        self.assertEqual(auto_assign(self.complaint("road_crack")).officer, self.general)

    def test_live_events_and_department_notices_follow_the_category(self):
        pothole, manhole = self.complaint("pothole"), self.complaint("open_manhole")
        RealtimeEvent.objects.all().delete()
        for complaint in (pothole, manhole):
            RealtimeEvent.objects.create(key=str(complaint.pk), topic="t", department=self.roads,
                                         complaint_id=complaint.pk)
        seen = RealtimeEvent.objects.filter(audience_filter(self.pothole)).values_list("complaint_id", flat=True)
        self.assertEqual(list(seen), [pothole.pk])
        Notification.objects.all().delete()
        notify_department_officers(self.roads, title="Hazard", message="m", complaint=manhole,
                                   notification_type=Notification.Type.MANUAL_REVIEW_REQUESTED)
        self.assertEqual(set(Notification.objects.values_list("user", flat=True)),
                         {self.general.pk, self.manhole.pk})

    def test_admin_sets_and_moves_the_category(self):
        client = APIClient()
        client.force_authenticate(self.admin)
        url = f"/api/officers/{self.general.pk}/"
        wrong = client.patch(url, {"category": self.category["garbage"].pk}, format="json")
        self.assertEqual(wrong.status_code, 400)
        saved = client.patch(url, {"category": self.category["road_crack"].pk}, format="json")
        self.assertEqual(saved.json()["category"]["slug"], "road_crack")
        moved = client.patch(url, {"department": Department.objects.get(code="WASTE").pk}, format="json")
        self.assertEqual((moved.status_code, moved.json()["category"]), (200, None))


@mock.patch.dict(os.environ, {"MODEL_MODE": "demo"})
class SeedCategoryOfficersTests(TemporaryMediaMixin, TestCase):
    @classmethod
    def setUpTestData(cls):
        ensure_departments()
        ensure_categories()
        User.objects.create_user(email="admin@civicai.local", password="x-Pass-123", role="admin", first_name="Admin")
        stories = [("closed", 19.0, "standard"), ("pending", 0.22, "standard")]
        with mock.patch.dict(os.environ, {"MODEL_MODE": "demo"}), \
                mock.patch.object(seed_category_officers, "STORIES", stories):
            command = seed_category_officers.Command()
            call_command(command, quiet=True, stdout=io.StringIO())
        cls.failures = list(command.failures)

    def officers(self):
        return {slug: User.objects.get(email=f"{person['email']}@civicai.local")
                for slug, person in demo.CATEGORY_OFFICERS.items()}

    def test_every_category_has_an_officer_with_only_its_complaints(self):
        self.assertEqual(self.failures, [])
        self.assertEqual(set(demo.CATEGORY_OFFICERS), set(CivicCategory.objects.values_list("slug", flat=True)))
        for slug, officer in self.officers().items():
            with self.subTest(category=slug):
                self.assertTrue(officer.check_password(demo.OFFICER_PASSWORD))
                visible = scope_complaints(Complaint.objects.all(), officer)
                self.assertEqual(set(visible.values_list("category__slug", flat=True)) - {slug}, set())
        self.assertEqual(Complaint.objects.filter(assigned_officer__isnull=False).count(), 18)

    def test_two_citizens_with_their_own_reports(self):
        for person in demo.CATEGORY_CITIZENS:
            user = User.objects.get(email=f"{person['email']}@civicai.local")
            self.assertTrue(user.check_password(demo.CITIZEN_PASSWORD))
            self.assertTrue(Complaint.objects.filter(citizen=user).exists())

    def test_the_invented_history_is_never_sent_out(self):
        self.assertTrue(Notification.objects.exists())
        self.assertFalse(Job.objects.filter(kind="notify.deliver").exists())

    def test_running_again_adds_nothing(self):
        before = (User.objects.count(), Complaint.objects.count(), StatusHistory.objects.count())
        user = self.officers()["pothole"]
        user.set_password("Changed#2027")
        user.save()
        call_command("seed_category_officers", quiet=True, stdout=io.StringIO())
        self.assertEqual((User.objects.count(), Complaint.objects.count(), StatusHistory.objects.count()), before)
        self.assertTrue(User.objects.get(pk=user.pk).check_password("Changed#2027"))
