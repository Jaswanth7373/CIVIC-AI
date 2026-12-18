"""Phase 3: list endpoints run a constant number of SQL queries, however many rows they return (no N+1)."""
from django.db import connection
from django.test.utils import CaptureQueriesContext
from rest_framework.test import APIClient

from apps.complaints.models import StatusHistory
from apps.complaints.tests import ComplaintAPITestCase
from apps.notifications.models import Notification

ENDPOINTS = [
    ("admin", "/api/complaints/"),
    ("admin", "/api/complaints/?page_size=100"),
    ("citizen", "/api/complaints/"),
    ("officer", "/api/complaints/"),
    ("admin", "/api/complaints/map/"),
    ("admin", "/api/users/"),
    ("admin", "/api/officers/"),
    ("admin", "/api/audit-logs/"),
    ("admin", "/api/assignments/"),
    ("citizen", "/api/notifications/"),
    ("citizen", "/api/events/"),
    ("admin", "/api/duplicates/"),
    ("admin", "/api/system/jobs/"),
]


class QueryBudgetTests(ComplaintAPITestCase):
    def count(self, role, path):
        client = APIClient()
        client.force_authenticate(getattr(self, role))
        with CaptureQueriesContext(connection) as ctx:
            response = client.get(path)
        self.assertEqual(response.status_code, 200, (path, response.content[:200]))
        return len(ctx.captured_queries)

    def grow(self, n=12):
        for i in range(n):
            complaint = self.make_complaint(citizen=self.citizen, category=self.pothole, department=self.roads,
                                            officer=self.officer, status="assigned", priority=50 + i, level="high",
                                            severity="high", image=True, area=f"Area {i}")
            StatusHistory.objects.create(complaint=complaint, old_status="analyzed", new_status="assigned",
                                         changed_by=self.admin)
            Notification.objects.create(user=self.citizen, title=f"n{i}", message="m", complaint=complaint)

    def test_query_count_does_not_grow_with_rows(self):
        self.grow(2)  # baseline with rows everywhere (an empty page skips its query)
        before = {key: self.count(*key) for key in ENDPOINTS}
        self.grow()
        after = {key: self.count(*key) for key in ENDPOINTS}
        report = {f"{role} {path}": (before[(role, path)], after[(role, path)]) for role, path in ENDPOINTS}
        grown = {k: v for k, v in report.items() if v[1] > v[0]}
        self.assertFalse(grown, f"query count grows with rows (before, after): {grown}\nall: {report}")


class PublicStatsCacheTests(ComplaintAPITestCase):
    def test_cached_for_the_configured_time(self):
        from django.core.cache import cache
        from django.test import override_settings

        cache.clear()
        self.addCleanup(cache.clear)
        client = APIClient()
        with override_settings(PUBLIC_STATS_CACHE_SECONDS=60):
            with CaptureQueriesContext(connection) as first:
                self.assertEqual(client.get("/api/analytics/public/").status_code, 200)
            with CaptureQueriesContext(connection) as second:
                self.assertEqual(client.get("/api/analytics/public/").status_code, 200)
        self.assertGreater(len(first.captured_queries), 0)
        self.assertEqual(len(second.captured_queries), 0)
