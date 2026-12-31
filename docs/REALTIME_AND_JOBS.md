# Real-time updates, background jobs, wards and escalation

## Background job queue (`backend/apps/core/jobs.py`)

- **Storage.** Jobs are stored in the database, in the `core_job` table. No Redis is needed, and the queue works
  on Windows.
- **Workers.** A job can be picked up by any of these:
  - a thread inside the web process (`JOB_WORKER=thread`, the default)
  - a separate process (`python manage.py run_worker`, with `JOB_WORKER=external` on the web process)
  - Celery (`USE_CELERY=True`)
- **Claiming.** Workers claim a job with a conditional UPDATE, so a job never runs twice.
- **Retries and dead-letter.** A failed job is retried with exponential backoff (`JOB_RETRY_BASE_SECONDS` × 2^n,
  up to 15 min). After `JOB_MAX_ATTEMPTS` it moves to the dead-letter queue, administrators are notified, and
  `POST /api/system/jobs/{id}/retry/` re-queues it.
- **Stale jobs.** A job left `running` for 10 minutes or more (for example after a worker crash) is re-queued.
- **Circuit breaker.** After 3 consecutive failures of one job kind, jobs of that kind are deferred, not failed,
  for 60 s. After that, one trial job decides whether the breaker closes again.
- **Job kinds:**
  - `complaint.analyze`: AI analysis of a complaint (only when `ANALYSIS_MODE=async`).
  - `complaint.ground`: Grounding DINO on the complaint's photo after its analysis (docs/VISION_GROUNDING.md).
  - `notify.deliver`: outbound e-mail or SMS for emergency and escalation notifications.

## Asynchronous analysis (`ANALYSIS_MODE=async`)

`POST /api/complaints/` answers **202** as soon as the complaint and its photos are saved. Its
`analysis_state` then moves through `queued → analyzing → done`, or `failed`, which sends it to human review.
The complaint `status` (`submitted → analyzed → assigned …`) is unchanged, so the officer workflow is unaffected.
`ANALYSIS_MODE=sync` (the default) keeps the old behaviour: 201 with the full analysis in the response.

## Real-time events (`backend/apps/realtime`)

- **Event log.** Every complaint timeline entry, analysis state and notification becomes an event. Each event is
  stored once per audience:
  - the citizen who filed the complaint
  - the assigned officer
  - the officers of the department
  - the administrators
- **WebSocket.** `ws/events/?token=<access JWT>` (served by `daphne config.asgi:application`):
  - It answers `hello`; the client sends `resume` with the last id it saw, and missed events are replayed.
  - The server pings every 25 s.
  - Code 4401 means the token was rejected.
- **Polling fallback.** `GET /api/events/?after=<id>` returns the same events with the same scoping. The frontend
  polls it every 5 s whenever the socket is down. Plain `manage.py runserver` and the gunicorn deployment on
  Render rely on this fallback.
- **Cross-process delivery.** Each socket also checks the event table every second. Events written by a separate
  worker process therefore arrive without Redis; set `CHANNEL_REDIS_URL` for instant cross-process delivery.

**Measured on this machine** (daphne, SQLite, demo AI mode):
- Async submission: 202 in about 1.3 s. The citizen's and admin's sockets received `analyzing` at about 1.3 s
  and `done` at about 3.4 s.
- An admin assignment reached the officer's socket by the time the HTTP response returned (whole request
  0.1–0.5 s).
- An event published from a different process arrived in about 1.0 s.

## Wards and jurisdictions

- **Importing boundaries:** `python manage.py import_jurisdictions wards.geojson --kind ward --name-prop name --code-prop code`.
- **Tagging:** a complaint is tagged with the smallest ward containing its pin.
- **Routing overrides:** the "Jurisdiction routes" in Django admin send a category to a different department
  inside one ward.
- **Filtering:** `?jurisdiction=<id>` on the complaint list.
- **Not included:** official ward boundaries for any city. You have to supply them.

## SLA escalation

An overdue open complaint climbs one level per `SLA_ESCALATION_STEP_HOURS` (default 24):
1. The assigned officer is reminded.
2. The department head is alerted, or the admins when the department has no head.
3. The administrators are alerted.

Each level is reached only once and adds a public "escalated" timeline entry. The check runs hourly, through the
built-in scheduler or Celery beat. `?escalated=true` lists escalated complaints.

## Outbound notifications

`NOTIFY_CHANNELS=console,email,sms`, plus `NOTIFY_EXTERNAL_TYPES` (default `emergency,escalation`). SMS is sent
as a JSON POST to `SMS_WEBHOOK_URL`; point it at an adapter for your gateway.

**Not tested with a real SMS gateway or mail server.** Only mocked HTTP and Django's in-memory mail backend were
used.

## Frontend

- **Live updates.** `RealtimeProvider` opens the WebSocket, with heartbeat, resume, de-duplication, backoff
  reconnects and the 5 s polling fallback. A Live / Updating / Offline badge sits in the top bar. Detail and
  list pages refresh themselves when an event concerns them.
- **Offline outbox.** A report submitted without a connection is stored in IndexedDB and sent automatically when
  the connection returns. It keeps the same idempotency key, so it is never filed twice. Chromium Background Sync
  wakes an open tab; other browsers send on the `online` event or the next app start.
- **Photo compression.** Photos are compressed only when they exceed the upload limit, or on 2g/3g or Save-Data
  connections, because re-encoding removes the EXIF data used by the fraud checks.
- **Me too.** A citizen can confirm a similar nearby report instead of filing a duplicate.
- **Voice input.** Dictation uses the browser's Web Speech API in the interface language.
- **Languages.** English, Hindi and Telugu cover the navigation and the report flow only. The rest of the app is
  still in English, and the translations need review by a native speaker.
