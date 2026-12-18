# Operations: security, scale and observability (Phase 3)

This page covers running CivicAI in production: health checks, logs and metrics, the audit trail, personal-data
rights, performance, deployment, and measured load-test results. Each section says what was tested and what was not.

## 1. Health, logs and metrics

| Endpoint | Who | Purpose |
|---|---|---|
| `GET /api/health/` | public | Liveness check. Never touches the database, so a database outage does not restart the process. |
| `GET /api/ready/` | public | Readiness check. Tests the database, cache and job queue, and reports the AI mode and the realtime layer. Answers 200 `ok`, 200 `degraded` (queue stuck, dead letters, abandoned jobs) or 503 `unavailable` (database or cache down). |
| `GET /api/metrics/` | admin, or `Authorization: Bearer $METRICS_TOKEN` | Prometheus text format: requests by method and status class, a latency histogram, exceptions, uptime, jobs by state, age of the oldest ready job, complaints by status, open escalated complaints, analyses pending. |

- **Request ids.** Every response carries `X-Request-ID`: the client's value, sanitised and at most 64
  characters, or a new UUID. Every log line written during the request includes it, as does every audit entry
  (`AuditLog.request_id`).
- **Log format.** `LOG_FORMAT=json` writes one JSON object per log line.
- **Slow requests.** Requests over 2 s are logged as warnings.
- **Sentry.** Set `SENTRY_DSN` and install `sentry-sdk` (it is in `backend/requirements-deploy.txt`). Personal
  data is not sent (`send_default_pii=False`).
- **Per-process counters.** The request counters cover one process only. With several processes, scrape each
  one; the database figures (jobs, complaints) are the same everywhere.

Not verified: a real Prometheus scrape, and a real Sentry project (no DSN was available).

## 2. Security

- **Tamper-evident audit log** (`apps/audit/chain.py`).
  - Each entry stores SHA-256(content + the previous entry's hash), so editing, deleting or reordering any entry
    breaks the chain from that point.
  - The model refuses `save()` on an existing row and refuses `delete()`.
  - Entries are sealed into the chain just after their transaction commits, in a short transaction of their own.
    So no request holds the chain lock, which would otherwise make every audit write in the system wait on
    PostgreSQL.
  - The hash leaves out the IP address and browser string, so retention can blank them, and it uses the actor's
    id captured at write time, so a later account deletion doesn't break it.
  - To check: `GET /api/audit-logs/verify/` or `python manage.py verify_audit_chain` (exit code 1 if broken).
  - The demo reseed deletes demo entries and then re-links the chain with `reseal_chain`. The reseal is itself
    written to the audit log.
  - Limit: anyone with direct write access to the database can recompute the whole chain. To rule that out,
    regularly copy the head hash somewhere outside the database (for example print `verify_audit_chain`
    together with `AuditChainHead.last_hash` to an external log).
- **Role-based access across the whole API** (`apps/core/test_rbac_matrix.py`). Every protected endpoint in the
  live URL list is called by every role its permission level excludes, and must answer 401 or 403: **270 checks,
  all passing**. Path ids point to objects that don't exist, so an endpoint that looked up the object before
  checking the role would answer 404 and fail the test.
- **Upload hardening**, already in place before Phase 3 and kept unchanged:
  - a per-request body-size limit;
  - allowed extensions only, checked against the real image format via Pillow (no GIF/TIFF renamed to `.jpg`);
  - limits on file size, dimensions and total pixels (protection against decompression bombs);
  - every photo re-encoded, with EXIF/GPS stripped;
  - random stored filenames;
  - faces blurred;
  - at most 5 photos per report.
- **Rate limits:** see `THROTTLE_*` in `.env.example`. The daily report limit scales with the reporter's
  trust score.

## 3. Personal data (India's DPDP Act, 2023)

| Right | How |
|---|---|
| Access (s.11) | `GET /api/auth/my-data/`: one JSON download with the account, citizen profile, complaints (with photo URLs), feedback, "me too" supports, notifications and the user's own audit activity. The download itself is audit-logged. |
| Erasure (s.12) | `POST /api/auth/erase/ {password, confirm: "ERASE"}`, citizens only. |
| Retention (s.8(7)) | Daily sweep (built-in scheduler, Celery beat, or `python manage.py apply_retention [--dry-run]`). |

**What erasure does:**
- Ends every session.
- Replaces the e-mail address with `erased-<id>@erased.invalid`, the name with "Erased citizen", and empties the
  phone number. Deactivates the account and makes its password unusable.
- Removes the avatar, the profile address, PIN code, date of birth and gender, all notifications, all realtime
  events, and the text of the person's feedback (the rating is kept).
- Blanks the IP address and browser string in the person's audit entries.
- Writes an audit entry without the old e-mail address.
- **Complaints are kept without the reporter's identity**, because the city still has to fix the problem and keep
  a record of the work (s.12(3)).

**Erasure does not touch the complaint description text, which may contain personal details the citizen typed.**
Officer and admin accounts are closed by an administrator instead.

**Retention defaults:**

| Data | Kept for |
|---|---|
| Finished background jobs | 30 days |
| Realtime event log | 48 hours |
| *Read* notifications | 180 days |
| Audit IP address and browser string | 90 days, then blanked (the entry stays, and the chain stays intact) |

Dead-letter jobs and unread notifications are kept.

Not built yet: buttons in the frontend for export and erasure. The API is in place and tested.

## 4. Performance

- **No N+1 queries** (`apps/core/test_query_budget.py`). Across 13 list endpoints (complaints for each role, map,
  users, officers, audit log, assignments, notifications, events, duplicates, jobs), the number of SQL queries is
  the same with 2 rows as with 14, each row having a photo, an officer, history and notifications. No N+1
  problem was found.
- **Indexes.** New: complaints by citizen, newest first ("my complaints"), and by `sla_due_at` + status (SLA
  sweeps). They add to the existing complaint, job, event and notification indexes.
- **Caching:**
  - Landing-page statistics are cached for 60 s (`PUBLIC_STATS_CACHE_SECONDS`). Measured: the second request runs
    0 SQL queries.
  - `REDIS_CACHE_URL` shares the cache across processes, including the scheduler's run-once claims.
- **Integrity check speed-up.** The photo-reuse check used to load up to 5,000 full photo rows (with their
  complaint and location) on every submission. It now reads only (complaint id, hash) pairs. Measured with 959
  photos: **409 ms → 84 ms** per submission.
- **Media storage.** `STORAGE_BACKEND=s3` puts uploads in S3, Cloudflare R2, MinIO or Supabase Storage. Files are
  private and URLs are signed. **Not tested against a real bucket.**

## 5. Load test (Locust, 200 concurrent users)

`loadtest/locustfile.py`. 190 citizens and 10 admins; each simulated user acts every 2–6 s.
- **Citizens:** landing-page stats, their complaint list and details, notifications, the realtime polling
  fallback, and now and then a photo report.
- **Admins:** the complaint table, dashboard and metrics.

**Test machine:** Windows 11 laptop, AMD Ryzen 5 4500U (6 cores), 7.4 GB RAM.

**Server setup:**
- **Server:** one daphne process, SQLite, `MODEL_MODE=demo`, `ANALYSIS_MODE=async`.
- **Worker:** the in-process thread worker.
- **Limits:** rate limits raised for the run.

Users ramped up 2 per second and the test ran 4 minutes; all 200 users were signed in after 100 s.

**Final run** (after the integrity fix): 0 errors out of 7,659 requests, about 32 requests/s.

| Endpoint | Median | 95th pct | 99th pct |
|---|---|---|---|
| `GET /api/analytics/public/` | 97 ms | 610 ms | 880 ms |
| `GET /api/complaints/` (citizen) | 210 ms | 730 ms | 1.1 s |
| `GET /api/complaints/{id}/` | 270 ms | 940 ms | 1.4 s |
| `GET /api/events/` (polling fallback) | 150 ms | 670 ms | 990 ms |
| `GET /api/notifications/` | 180 ms | 710 ms | 1.1 s |
| `GET /api/complaints/` (admin) | 270 ms | 790 ms | 1.0 s |
| `GET /api/analytics/dashboard/` | 230 ms | 710 ms | 1.1 s |
| `POST /api/auth/login/` | 1.2 s | 1.7 s | 2.4 s |
| **`POST /api/complaints/` (photo report)** | **13 s** | **30 s** | **31 s** |

**What the numbers say:**

1. **Reading works at 200 users** on a laptop: every read endpoint answers with p95 under 1 s and without errors.
2. **Report submission does not keep up in this setup.** The test sent about 1.5 photo reports per second, more
   than 5,000 an hour, far above a real city's daily volume. Each report costs about 0.4–0.8 s of CPU in the web
   process (upload checks, face blur, perceptual hashes), and a single Python process runs that one request at a
   time. The demo AI then analyses about one report every 3 s per worker. The queue grew (314 jobs waiting at
   the end), and `/api/ready/` reported "degraded", as designed.
3. **Run history:**

   | Run | Change | Result |
   |---|---|---|
   | 1 | 20 users/s ramp-up | 132 sign-ins refused at TCP level (password hashing on one process) |
   | 2 | 2 users/s ramp-up | All users signed in; submit median 27 s |
   | 3 | Analysis moved to 2 separate `run_worker` processes | Worse on SQLite: submit median 45 s, reads slower, because the processes contend for SQLite's single write lock |
   | 4 | Photo-reuse check made cheaper | Submit median 13 s |

**How to scale the write path (not measured here, because there was no PostgreSQL or Docker on the test
machine):**
- PostgreSQL instead of SQLite.
- Several web processes behind a proxy (`docker compose up --scale api=3` with a load balancer, or gunicorn with
  uvicorn workers).
- `run_worker` processes sized to the report rate.
- Redis for the cache and channel layer.

The `docker-compose.yml` stack has this shape but has not been built or load-tested.

To reproduce:

```powershell
cd backend
$env:DB_ENGINE="sqlite"; $env:SQLITE_NAME="C:\temp\loadtest.sqlite3"   # keep load-test data out of your dev DB
python manage.py migrate; python manage.py init_civicai --keep-existing; python manage.py loadtest_users --count 200
$env:ANALYSIS_MODE="async"; $env:SECURE_SSL_REDIRECT="False"; $env:DEBUG="False"
$env:THROTTLE_USER="100000/min"; $env:THROTTLE_AUTH="100000/min"; $env:THROTTLE_ANON="100000/min"
$env:THROTTLE_COMPLAINT_BURST="100000/min"; $env:THROTTLE_COMPLAINT_DAILY="100000/day"
python -m daphne -b 127.0.0.1 -p 8766 config.asgi:application
# second terminal (pip install locust, preferably in its own venv):
locust -f ..\loadtest\locustfile.py --host http://127.0.0.1:8766 --headless -u 200 -r 2 -t 4m
# afterwards
python manage.py loadtest_users --delete
```

## 6. Deployment and CI

- **`docker-compose.yml`:** PostgreSQL 16, Redis 7, the API (daphne, REST and WebSockets, which applies
  migrations and seeds reference data on start), a `run_worker` worker, and the web app built with Vite and
  served by nginx. Logs are JSON, analysis is async, and the cache and channel layer use Redis. Start it with
  `docker compose up --build`, then open http://localhost:8080.
  **Not built or run:** Docker isn't installed on the development machine.
- **`.github/workflows/ci.yml`:**
  - Backend tests on SQLite and on PostgreSQL 16, plus `makemigrations --check`, `verify_audit_chain` and
    `apply_retention --dry-run`.
  - Frontend `npm run lint` and `npm run build`.
  - **Not run on GitHub yet.**
- **Tests tagged `known_failing`.** These 7 tests failed before this upgrade started. They are tagged so that CI
  gates on the rest, and CI still runs them in a separate step that doesn't block (`--tag known_failing`):
  - `ai.tests.test_verification`: five tests expecting the behaviour of verification engine 1.0, while the code is
    at 2.0 (`unable_to_verify` vs `needs_manual_review`, version string, resolved-class count);
  - `apps.complaints.tests …test_verify_resolution_with_real_engine`;
  - `apps.core.test_seed …test_feedback_only_on_resolved_work`, which is flaky (fails about 1 run in 3, before
    and after the upgrade).

  Fixing them means deciding how verification should behave. That decision is left to the project owner.
