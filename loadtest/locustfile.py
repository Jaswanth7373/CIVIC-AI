"""CivicAI load test: 200 concurrent users of the web app (Locust).

Traffic mix per simulated user (one action every 2-6 s, like a person clicking through the app):

* citizens (most users): the landing-page statistics, their complaint list and details, notifications, the
  real-time polling fallback (``/api/events/``), and now and then a new photo report;
* administrators (1 in 20): the complaint table, the dashboard analytics and the metrics endpoint.

Setup (once):   cd backend;  python manage.py loadtest_users --count 200
Run headless:   locust -f loadtest/locustfile.py --host http://127.0.0.1:8000 --headless -u 200 -r 20 -t 3m
                (raise the API's limits for the run: THROTTLE_USER, THROTTLE_AUTH, THROTTLE_COMPLAINT_BURST,
                THROTTLE_COMPLAINT_DAILY, THROTTLE_ANON - see loadtest/README.md)
Clean up:       python manage.py loadtest_users --delete
"""
import itertools
import os
import random
import uuid
from pathlib import Path

from locust import HttpUser, between, task

PASSWORD = os.environ.get("LOADTEST_PASSWORD", "Load#Test2026")
COUNT = int(os.environ.get("LOADTEST_USERS", "200"))
PHOTO = (Path(__file__).resolve().parent.parent / "backend" / "sample_data" / "golden" / "pothole_night.jpg").read_bytes()
SUBMIT_WEIGHT = int(os.environ.get("LOADTEST_SUBMIT_WEIGHT", "1"))
_numbers = itertools.cycle(range(1, COUNT + 1))


class _SignedIn(HttpUser):
    abstract = True
    wait_time = between(2, 6)
    email = ""

    def on_start(self):
        response = self.client.post("/api/auth/login/", json={"email": self.email, "password": PASSWORD},
                                    name="/api/auth/login/")
        response.raise_for_status()
        body = response.json()
        token = body.get("access") or body.get("tokens", {}).get("access")
        self.client.headers["Authorization"] = f"Bearer {token}"
        self.after = 0


class Citizen(_SignedIn):
    weight = 19

    def on_start(self):
        self.email = f"load{next(_numbers)}@loadtest.invalid"
        super().on_start()
        self.mine = []

    @task(3)
    def landing_stats(self):
        self.client.get("/api/analytics/public/", name="/api/analytics/public/")

    @task(4)
    def my_complaints(self):
        response = self.client.get("/api/complaints/", name="/api/complaints/ (citizen)")
        if response.ok:
            self.mine = [row["id"] for row in response.json().get("results", [])][:10]

    @task(2)
    def complaint_detail(self):
        if self.mine:
            self.client.get(f"/api/complaints/{random.choice(self.mine)}/", name="/api/complaints/{id}/")

    @task(2)
    def notifications(self):
        self.client.get("/api/notifications/", name="/api/notifications/")

    @task(5)
    def poll_events(self):
        response = self.client.get(f"/api/events/?after={self.after}", name="/api/events/")
        if response.ok:
            self.after = response.json().get("last_id", self.after) or self.after

    @task(SUBMIT_WEIGHT)
    def submit_report(self):
        lat = 17.385 + random.uniform(-0.05, 0.05)
        lng = 78.4867 + random.uniform(-0.05, 0.05)
        data = {"description": "Deep pothole in the middle of the road, bikes are swerving around it at night.",
                "latitude": f"{lat:.6f}", "longitude": f"{lng:.6f}", "city": "Hyderabad",
                "client_request_id": uuid.uuid4().hex}
        files = {"image": ("pothole.jpg", PHOTO, "image/jpeg")}
        with self.client.post("/api/complaints/", data=data, files=files, name="/api/complaints/ (submit)",
                              catch_response=True) as response:
            if response.status_code in (200, 201, 202):
                response.success()
            else:
                response.failure(f"HTTP {response.status_code}: {response.text[:120]}")


class Admin(_SignedIn):
    weight = 1
    email = "loadadmin@loadtest.invalid"

    @task(4)
    def complaint_table(self):
        self.client.get("/api/complaints/?ordering=-priority_score", name="/api/complaints/ (admin)")

    @task(2)
    def dashboard(self):
        self.client.get("/api/analytics/dashboard/", name="/api/analytics/dashboard/")

    @task(1)
    def metrics(self):
        self.client.get("/api/metrics/", name="/api/metrics/")

    @task(3)
    def poll_events(self):
        response = self.client.get(f"/api/events/?after={self.after}", name="/api/events/")
        if response.ok:
            self.after = response.json().get("last_id", self.after) or self.after
