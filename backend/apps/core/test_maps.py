"""Map backend: compact geo data (bbox / ids / scope), search suggestions, routing proxy, trip ordering, ward
editing, opt-in officer locations and the two seed commands."""
from datetime import timedelta
from io import StringIO
from unittest import mock

import requests
from django.core.cache import cache
from django.core.management import call_command
from django.test import TestCase, override_settings
from django.utils import timezone

from apps.complaints.models import Complaint
from apps.complaints.tests import ComplaintAPITestCase
from apps.departments.models import Jurisdiction
from apps.officers.models import OfficerLocation

from . import routing
from .models import RiskZone

SQUARE = {"type": "Polygon", "coordinates": [[[78.44, 17.40], [78.46, 17.40], [78.46, 17.42], [78.44, 17.42]]]}


def osrm_payload():
    return {"code": "Ok", "routes": [{
        "distance": 1234.4, "duration": 300.2,
        "geometry": {"type": "LineString", "coordinates": [[78.47, 17.38], [78.49, 17.40]]},
        "legs": [{"distance": 1234.4, "duration": 300.2, "steps": [
            {"distance": 1000, "duration": 250, "name": "MG Road",
             "maneuver": {"type": "depart", "bearing_after": 90, "location": [78.47, 17.38]}},
            {"distance": 234, "duration": 50, "name": "Station Road",
             "maneuver": {"type": "turn", "modifier": "left", "location": [78.48, 17.39]}},
            {"distance": 0, "duration": 0, "name": "", "maneuver": {"type": "arrive", "location": [78.49, 17.40]}},
        ]}],
    }]}


class FakeResponse:
    def __init__(self, payload, status_code=200):
        self.payload, self.status_code = payload, status_code

    def json(self):
        return self.payload

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError(f"HTTP {self.status_code}")


class GeoPointsTests(ComplaintAPITestCase):
    url = "/api/complaints/geo/"

    def test_admin_gets_compact_rows_with_categories(self):
        self.client.force_authenticate(self.admin)
        data = self.client.get(self.url).json()
        self.assertEqual(data["count"], Complaint.objects.count())
        self.assertFalse(data["truncated"])
        self.assertEqual(data["fields"][:3], ["id", "lat", "lng"])
        row = next(r for r in data["rows"] if r[0] == self.c_in_progress.pk)
        named = dict(zip(data["fields"], row))
        self.assertAlmostEqual(named["lat"], 17.4375)
        self.assertEqual(named["status"], "in_progress")
        self.assertTrue(named["overdue"])  # SLA passed and still open
        self.assertEqual(data["categories"][str(self.garbage.pk)]["color"], self.garbage.color)

    def test_bbox_and_ids_filters(self):
        self.client.force_authenticate(self.admin)
        rows = self.client.get(self.url, {"bbox": "78.44,17.41,78.45,17.42"}).json()["rows"]
        self.assertEqual({r[0] for r in rows}, {self.c_assigned.pk, self.c_unassigned.pk})
        rows = self.client.get(self.url, {"ids": f"{self.c_resolved.pk},{self.c_waste_dup.pk}"}).json()["rows"]
        self.assertEqual({r[0] for r in rows}, {self.c_resolved.pk, self.c_waste_dup.pk})
        self.assertEqual(self.client.get(self.url, {"bbox": "a,b,c"}).status_code, 400)
        self.assertEqual(self.client.get(self.url, {"bbox": "78,18,79,17"}).status_code, 400)  # south > north

    def test_scope_is_the_list_scope(self):
        self.client.force_authenticate(self.citizen)
        ids = {r[0] for r in self.client.get(self.url).json()["rows"]}
        self.assertEqual(ids, set(Complaint.objects.filter(citizen=self.citizen).values_list("id", flat=True)))
        self.client.force_authenticate(self.officer)
        ids = {r[0] for r in self.client.get(self.url).json()["rows"]}
        self.assertEqual(ids, {self.c_assigned.pk})
        ids = {r[0] for r in self.client.get(self.url, {"scope": "department"}).json()["rows"]}
        self.assertEqual(ids, set(Complaint.objects.filter(department=self.roads).values_list("id", flat=True)))
        self.client.force_authenticate(None)
        self.assertEqual(self.client.get(self.url).status_code, 401)


@override_settings(CIVICAI={"GEOCODING_ENABLED": False, "DEFAULT_LAT": 17.385, "DEFAULT_LNG": 78.4867})
class SuggestTests(ComplaintAPITestCase):
    url = "/api/geo/suggest/"

    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        Jurisdiction.objects.create(name="Banjara Hills", code="W-12", geometry=SQUARE)
        RiskZone.objects.create(name="Banjara School", zone_type="school", latitude="17.41", longitude="78.45")

    def test_citizen_finds_only_own_complaints_and_no_landmarks(self):
        self.client.force_authenticate(self.citizen)
        data = self.client.get(self.url, {"q": "pothole"}).json()
        self.assertEqual([c["id"] for c in data["complaints"]], [self.c_assigned.pk])  # not the other citizen's
        self.assertEqual(data["landmarks"], [])
        number = self.c_in_progress.complaint_number
        data = self.client.get(self.url, {"q": number.lower()}).json()
        self.assertEqual(data["complaints"][0]["complaint_number"], number)
        self.assertEqual(data["places_source"], "fallback")  # geocoding disabled in this test

    def test_admin_gets_wards_and_landmarks_anonymous_gets_places_only(self):
        self.client.force_authenticate(self.admin)
        data = self.client.get(self.url, {"q": "banjara"}).json()
        self.assertEqual(data["areas"][0]["code"], "W-12")
        self.assertEqual(data["landmarks"][0]["name"], "Banjara School")
        self.client.force_authenticate(None)
        data = self.client.get(self.url, {"q": "banjara"}).json()
        self.assertEqual((data["complaints"], data["areas"], data["landmarks"]), ([], [], []))

    def test_validation(self):
        self.assertEqual(self.client.get(self.url, {"q": "x", "lat": "17"}).status_code, 400)
        self.assertEqual(self.client.get(self.url).status_code, 400)


class RoutingTests(TestCase):
    def setUp(self):
        cache.clear()

    def test_order_stops_visits_nearest_first(self):
        start = (17.0, 78.0)
        stops = [(17.03, 78.0), (17.01, 78.0), (17.02, 78.0)]
        self.assertEqual(routing.order_stops(start, stops), [1, 2, 0])
        self.assertEqual(routing.order_stops(start, []), [])

    @mock.patch("apps.core.routing.requests.get", return_value=FakeResponse(osrm_payload()))
    def test_osrm_route_is_parsed_and_cached(self, get):
        first = routing.route([(17.38, 78.47), (17.40, 78.49)], "driving")
        self.assertEqual((first["distance_m"], first["duration_s"], first["source"]), (1234, 300, "osrm"))
        self.assertEqual(first["steps"][1]["instruction"], "Turn left onto Station Road")
        self.assertTrue(first["steps"][0]["instruction"].startswith("Head east"))
        self.assertEqual(first["steps"][0]["location"], [17.38, 78.47])  # [lat, lng]
        routing.route([(17.38, 78.47), (17.40, 78.49)], "driving")
        self.assertEqual(get.call_count, 1)

    @mock.patch("apps.core.routing.requests.get", side_effect=requests.ConnectionError("down"))
    def test_outage_answers_unavailable_and_backs_off(self, get):
        self.assertEqual(routing.route([(17.0, 78.0), (17.1, 78.1)])["source"], "unavailable")
        self.assertEqual(routing.route([(17.2, 78.0), (17.1, 78.1)])["source"], "unavailable")
        self.assertEqual(get.call_count, 1)

    @override_settings(CIVICAI={"ROUTING_PROVIDER": "off"})
    def test_disabled(self):
        self.assertEqual(routing.available_profiles(), [])
        self.assertEqual(routing.route([(17.0, 78.0), (17.1, 78.1)]), {"source": "unavailable", "reason": "disabled"})

    @override_settings(CIVICAI={"ROUTING_PROVIDER": "ors", "ORS_API_KEY": ""})
    def test_ors_without_key_is_off(self):
        self.assertEqual(routing.available_profiles(), [])


class RouteApiTests(ComplaintAPITestCase):
    def setUp(self):
        cache.clear()

    @mock.patch("apps.core.routing.requests.get", return_value=FakeResponse(osrm_payload()))
    def test_route_endpoint(self, _get):
        self.assertEqual(self.client.get("/api/geo/route/", {"from": "17.38,78.47", "to": "17.40,78.49"}).status_code, 401)
        self.client.force_authenticate(self.officer)
        data = self.client.get("/api/geo/route/", {"from": "17.38,78.47", "to": "17.40,78.49"}).json()
        self.assertEqual(data["distance_m"], 1234)
        self.assertEqual(self.client.get("/api/geo/route/", {"from": "x", "to": "17,78"}).status_code, 400)
        self.assertEqual(self.client.get("/api/geo/route/", {"from": "17,78", "to": "17.1,78", "profile": "boat"}).status_code, 400)

    @mock.patch("apps.core.routing.requests.get", return_value=FakeResponse({"code": "NoRoute", "routes": []}))
    def test_no_route(self, _get):
        self.client.force_authenticate(self.officer)
        data = self.client.get("/api/geo/route/", {"from": "17.38,78.47", "to": "17.40,78.49"}).json()
        self.assertEqual(data["source"], "no_route")

    @mock.patch("apps.core.routing.requests.get", return_value=FakeResponse(osrm_payload()))
    def test_trip_endpoint_orders_stops(self, _get):
        body = {"start": {"id": "me", "lat": 17.0, "lng": 78.0}, "profile": "driving",
                "stops": [{"id": "far", "lat": 17.05, "lng": 78.0}, {"id": "near", "lat": 17.01, "lng": 78.0}]}
        self.client.force_authenticate(self.citizen)
        self.assertEqual(self.client.post("/api/geo/trip/", body, format="json").status_code, 403)
        self.client.force_authenticate(self.officer)
        data = self.client.post("/api/geo/trip/", body, format="json").json()
        self.assertEqual(data["order"], ["near", "far"])
        self.assertEqual(data["route"]["source"], "osrm")
        too_many = {**body, "stops": [{"id": str(i), "lat": 17, "lng": 78} for i in range(13)]}
        self.assertEqual(self.client.post("/api/geo/trip/", too_many, format="json").status_code, 400)


class JurisdictionEditTests(ComplaintAPITestCase):
    def test_admin_creates_edits_and_deletes_a_ward(self):
        body = {"name": "Ward 9", "code": "w-9", "kind": "ward", "geometry": SQUARE}
        self.client.force_authenticate(self.officer)
        self.assertEqual(self.client.post("/api/jurisdictions/", body, format="json").status_code, 403)
        self.client.force_authenticate(self.admin)
        created = self.client.post("/api/jurisdictions/", body, format="json")
        self.assertEqual(created.status_code, 201)
        ward = created.json()
        self.assertEqual(ward["code"], "W-9")
        ring = ward["geometry"]["coordinates"][0]
        self.assertEqual(ring[0], ring[-1])  # closed by the server
        self.assertEqual(ward["bbox"], [78.44, 17.4, 78.46, 17.42])
        self.assertEqual(self.client.post("/api/jurisdictions/", body, format="json").status_code, 400)  # same code
        url = f"/api/jurisdictions/{ward['id']}/"
        self.assertEqual(self.client.patch(url, {"is_active": False}, format="json").json()["is_active"], False)
        self.assertEqual(len(self.client.get("/api/jurisdictions/").json()), 0)
        self.assertEqual(len(self.client.get("/api/jurisdictions/", {"all": 1}).json()), 1)
        self.assertEqual(self.client.delete(url).status_code, 204)
        self.assertFalse(Jurisdiction.objects.exists())

    def test_bad_geometry_is_rejected(self):
        self.client.force_authenticate(self.admin)
        for geometry in ({"type": "Point", "coordinates": [78, 17]},
                         {"type": "Polygon", "coordinates": [[[78, 17], [78.1, 17]]]},
                         {"type": "Polygon", "coordinates": [[[200, 17], [78.1, 17], [78.1, 17.1]]]}):
            response = self.client.post("/api/jurisdictions/", {"name": "X", "code": "X", "geometry": geometry},
                                        format="json")
            self.assertEqual(response.status_code, 400, geometry)


class OfficerLocationTests(ComplaintAPITestCase):
    url = "/api/officers/me/location/"

    def test_share_list_and_stop(self):
        self.client.force_authenticate(self.citizen)
        self.assertEqual(self.client.put(self.url, {"latitude": 17.4, "longitude": 78.4}, format="json").status_code, 403)
        self.client.force_authenticate(self.officer)
        self.assertEqual(self.client.get(self.url).json(), {"sharing": False, "location": None})
        shared = self.client.put(self.url, {"latitude": 17.412345, "longitude": 78.448765, "accuracy_m": 12,
                                            "heading": 90}, format="json").json()
        self.assertEqual(shared["location"]["latitude"], 17.4123)  # rounded to about 11 m
        self.assertEqual(self.client.get("/api/officers/locations/").status_code, 403)  # officers: own only
        self.client.force_authenticate(self.admin)
        rows = self.client.get("/api/officers/locations/").json()
        self.assertEqual(rows[0]["officer_id"], self.officer.pk)
        self.assertEqual(rows[0]["active_jobs"], 1)
        OfficerLocation.objects.update(updated_at=timezone.now() - timedelta(minutes=30))
        self.assertEqual(self.client.get("/api/officers/locations/").json(), [])  # stale: hidden
        self.client.force_authenticate(self.officer)
        self.assertEqual(self.client.delete(self.url).status_code, 204)
        self.assertFalse(OfficerLocation.objects.exists())


class SeedCommandTests(ComplaintAPITestCase):
    def test_demo_wards_and_map_load(self):
        call_command("seed_demo_wards", "--tag", stdout=StringIO())
        self.assertEqual(Jurisdiction.objects.filter(code__startswith="DEMO-").count(), 9)
        self.assertTrue(Jurisdiction.objects.get(code="DEMO-5").name.startswith("Demo zone"))
        call_command("seed_demo_wards", "--delete", stdout=StringIO())
        self.assertFalse(Jurisdiction.objects.exists())

        before = Complaint.objects.count()
        with self.assertRaises(Exception):
            call_command("seed_map_load", "--count", "5", stdout=StringIO())  # needs --yes
        call_command("seed_map_load", "--count", "25", "--yes", stdout=StringIO())
        made = Complaint.objects.filter(complaint_number__startswith="LOAD-")
        self.assertEqual(made.count(), 25)
        self.assertTrue(all(c.title.startswith("[map load test]") for c in made))
        call_command("seed_map_load", "--delete", "--yes", stdout=StringIO())
        self.assertEqual(Complaint.objects.count(), before)
