"""Measure the two Phase 4 latency targets against a running server (daphne, so WebSockets work).

1. **Analysis preview** - ``POST /api/ai/analyze/`` with a real street photo and a description.
   Target: under 3 s in demo mode.
2. **Routing event to the officer dashboard** - a citizen submits a pothole report; an officer of the department it
   is routed to is connected to ``/ws/events/``. Measured from the start of the submit request until that
   officer's socket receives the complaint's event. Target: within 2 s.
3. **Assignment event** - an administrator assigns the complaint; time until the assigned officer's socket has it.

Usage (from ``backend/``, with the server running on the same database)::

    python -m daphne -b 127.0.0.1 -p 8766 config.asgi:application
    python scripts/measure_latency.py --base http://127.0.0.1:8766 --runs 10

The script creates its own probe accounts (``latency-*@loadtest.invalid``; removed by
``python manage.py loadtest_users --delete``) and the complaints it submits. Point it at a throw-away database
(``DB_ENGINE=sqlite SQLITE_NAME=...``), not at real data. Results go to ``sample_data/latency_report.json``.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import statistics
import sys
import time
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

import django  # noqa: E402

django.setup()

import requests  # noqa: E402
import websockets  # noqa: E402
from asgiref.sync import sync_to_async  # noqa: E402
from django.contrib.auth import get_user_model  # noqa: E402
from rest_framework_simplejwt.tokens import AccessToken  # noqa: E402

PHOTO = BACKEND / "sample_data" / "golden" / "pothole_with_pole_kolkata.jpg"
DESCRIPTION = "Big pothole in the middle of the road near the bus stop, bikes swerve into traffic."
ORIGIN = "http://localhost:5173"


def setup_accounts():
    from apps.departments.models import CivicCategory
    from apps.officers.models import OfficerProfile

    user_model = get_user_model()
    department = CivicCategory.objects.get(slug="pothole").department
    citizen, _ = user_model.objects.get_or_create(email="latency-citizen@loadtest.invalid",
                                                  defaults={"role": "citizen", "first_name": "Latency"})
    admin, _ = user_model.objects.get_or_create(email="latency-admin@loadtest.invalid",
                                                defaults={"role": "admin", "first_name": "Latency"})
    officer, _ = user_model.objects.get_or_create(email="latency-officer@loadtest.invalid",
                                                  defaults={"role": "officer", "first_name": "Latency"})
    OfficerProfile.objects.get_or_create(user=officer, defaults={"department": department,
                                                                 "employee_id": "LATENCY-PROBE-1",
                                                                 "max_active_complaints": 1000})
    return citizen, admin, officer, department


def _reset_trust(token):
    from apps.accounts.models import CitizenProfile

    user_id = AccessToken(token)["user_id"]
    CitizenProfile.objects.update_or_create(user_id=user_id, defaults={"trust_score": 1.0})


def summary(values):
    values = sorted(values)
    if not values:
        return {}
    p95 = values[min(len(values) - 1, int(round(0.95 * (len(values) - 1))))]
    return {"n": len(values), "median_ms": round(statistics.median(values)), "p95_ms": round(p95),
            "max_ms": round(max(values)), "min_ms": round(min(values))}


def preview_latency(base, token, runs):
    timings = []
    for index in range(runs + 1):
        started = time.perf_counter()
        response = requests.post(f"{base}/api/ai/analyze/", data={"description": DESCRIPTION},
                                 files={"image": ("street.jpg", PHOTO.read_bytes(), "image/jpeg")},
                                 headers={"Authorization": f"Bearer {token}", "Origin": ORIGIN}, timeout=120)
        elapsed = (time.perf_counter() - started) * 1000
        response.raise_for_status()
        if index == 0:
            first = elapsed   # model loading on the first call of a fresh process
        else:
            timings.append(elapsed)
    return {"first_call_ms": round(first), **summary(timings)}


async def wait_for(ws, complaint_id, timeout=15):
    deadline = time.perf_counter() + timeout
    while time.perf_counter() < deadline:
        msg = json.loads(await asyncio.wait_for(ws.recv(), deadline - time.perf_counter()))
        if msg.get("type") == "event" and msg.get("complaint") == complaint_id:
            return time.perf_counter(), msg
    raise TimeoutError(f"no event for complaint {complaint_id}")


async def event_latency(base, citizen_token, admin_token, officer, officer_token, runs):
    ws_url = base.replace("http", "ws", 1) + f"/ws/events/?token={officer_token}"
    routed, routed_after_response, assigned, http_submit = [], [], [], []
    async with websockets.connect(ws_url, origin=ORIGIN) as ws:
        await ws.recv()   # hello

        async def heartbeat():   # like the web app: the server closes a socket that stays silent
            while True:
                await asyncio.sleep(10)
                await ws.send(json.dumps({"type": "ping"}))

        pinger = asyncio.create_task(heartbeat())
        for index in range(runs):
            # The probe re-uses one photo: the integrity check would lower its trust score (and with it the daily
            # report limit) on every run. Reset it so each run is a first report.
            await sync_to_async(_reset_trust)(citizen_token)
            started = time.perf_counter()
            response = await asyncio.to_thread(
                requests.post, f"{base}/api/complaints/",
                data={"description": DESCRIPTION, "latitude": f"{17.40 + index * 0.003:.6f}", "longitude": "78.4800",
                      "city": "Hyderabad", "category": "pothole", "client_request_id": f"latency-{time.time()}"},
                files={"image": (f"p{index}.jpg", PHOTO.read_bytes(), "image/jpeg")},
                headers={"Authorization": f"Bearer {citizen_token}", "Origin": ORIGIN}, timeout=120)
            answered = time.perf_counter()
            response.raise_for_status()
            complaint_id = response.json()["id"]
            got, msg = await wait_for(ws, complaint_id)
            http_submit.append((answered - started) * 1000)
            routed.append((got - started) * 1000)
            routed_after_response.append(max(0.0, (got - answered) * 1000))
            print(f"submit {complaint_id}: HTTP {response.status_code} in {(answered - started) * 1000:.0f} ms, "
                  f"officer event '{msg['topic']}' {(got - started) * 1000:.0f} ms after submit")
            # drain the other events of this submission
            try:
                while True:
                    await asyncio.wait_for(ws.recv(), 1.5)
            except asyncio.TimeoutError:
                pass
            started = time.perf_counter()
            response = await asyncio.to_thread(
                requests.post, f"{base}/api/assignments/", json={"complaint": complaint_id, "officer": officer.pk},
                headers={"Authorization": f"Bearer {admin_token}", "Origin": ORIGIN}, timeout=60)
            if response.status_code in (200, 201):
                got, _ = await wait_for(ws, complaint_id)
                assigned.append((got - started) * 1000)
            try:
                while True:
                    await asyncio.wait_for(ws.recv(), 1.0)
            except asyncio.TimeoutError:
                pass
        pinger.cancel()
    return {"submit_http": summary(http_submit), "submit_to_officer_event": summary(routed),
            "response_to_officer_event": summary(routed_after_response),
            "assignment_to_officer_event": summary(assigned)}


def main(argv=None):
    from django.conf import settings

    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--base", default="http://127.0.0.1:8766")
    parser.add_argument("--runs", type=int, default=10)
    parser.add_argument("--output", type=Path, default=BACKEND / "sample_data" / "latency_report.json")
    args = parser.parse_args(argv)
    citizen, admin, officer, department = setup_accounts()
    token = lambda user: str(AccessToken.for_user(user))  # noqa: E731
    report = {"base": args.base, "model_mode": settings.CIVICAI["MODEL_MODE"],
              "analysis_mode": getattr(settings, "ANALYSIS_MODE", "sync"), "department": department.name,
              "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z")}
    report["preview"] = preview_latency(args.base, token(citizen), args.runs)
    print("preview:", report["preview"])
    report.update(asyncio.run(event_latency(args.base, token(citizen), token(admin), officer, token(officer),
                                            args.runs)))
    for key in ("submit_http", "submit_to_officer_event", "response_to_officer_event", "assignment_to_officer_event"):
        print(f"{key}: {report[key]}")
    args.output.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"Report written to {args.output}")


if __name__ == "__main__":
    main()
