# CivicAI REST API — endpoint reference

Base URL: `http://localhost:8000/api` (production: `https://<backend-host>/api`). Authentication:
`Authorization: Bearer <access token>` from `/api/auth/login/` or `/api/auth/register/`. Every path ends with `/`.
Request / response shapes are specified in `docs/BUILD_SPEC.md` section 4 (CategoryMini, DepartmentMini, UserMini,
OfficerMini, ComplaintList, ComplaintDetail, AIPrediction, PriorityBreakdown, DuplicateLink, Assignment, Evidence,
Verification, Feedback, TimelineEvent, Notification).

This table is the result of the contract audit of the live URLconf (`django.urls.get_resolver()`) against
`docs/BUILD_SPEC.md` section 4.2: every endpoint of the specification exists with the documented methods and
permission levels. It is kept in sync automatically — `apps/core/test_api_contract.py` fails when an endpoint, a
method or a permission level differs from this file (`python manage.py api_endpoints` prints the live inventory).

**Permission levels**

| Level | Meaning |
|---|---|
| P | Public — no account needed (`AllowAny`) |
| A | Any signed-in user (`IsAuthenticated`); results are scoped to what the user may see |
| C | Citizen accounts only |
| C (owner)/AD | The citizen who reported the complaint, or an administrator |
| O | Officer accounts only |
| O (assigned) | Only the officer the complaint is assigned to |
| O (assigned)/AD | The assigned officer, or an administrator |
| O/AD | Officers and administrators |
| AD | Administrators only |

Object-level rules on top of the level: citizens only see their own complaints / feedback / notifications; officers
see complaints assigned to them or to their department; objects outside the caller's scope answer 404.
Errors use `{"detail": str, "errors"?: {field: [msg]}, "code": str}`. List endpoints are paginated
(`?page=&page_size=` → `{"count", "next", "previous", "page", "page_size", "total_pages", "results"}`) unless marked
non-paginated. Ids in filters and URLs are plain ASCII whole numbers and dates are `YYYY-MM-DD` between 2000-01-01
and 2100-12-31; anything else answers 400 (or 404 in a URL). A request body over 20 MB (`MAX_REQUEST_BODY_MB`)
answers 413 with code `payload_too_large` before it is read.

**Photo uploads** (complaint photos, evidence, avatars, every `/api/ai/` endpoint, the public demo): the real content
must be JPEG, PNG or WebP (a renamed file is rejected), at most 8 MB (`MAX_IMAGE_UPLOAD_MB`), 32 to 8000 px per side,
at most 25 Mpx for JPEG and 12 Mpx for PNG / WebP; the pixel count is checked before decoding. Stored copies are
re-encoded: EXIF orientation applied, EXIF / GPS / XMP metadata removed, longest side at most 2560 px, and saved
under a random, unguessable file name.

**Rate limits** (`REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"]`, HTTP 429 with `Retry-After` when exceeded):
`auth` 20/min (register, login), `contact` 5/min (contact form), `ai` 60/min (every POST under `/api/ai/` except the
demo), `ai_public` 12/min (public demo), `complaint_burst` 6/min and `complaint_daily` 40/day (new complaints per
citizen, `POST /api/complaints/` only), plus the global `anon` 120/min and `user` 600/min. Client addresses come from
`REMOTE_ADDR` unless `NUM_PROXIES` trusted proxies are configured, so `X-Forwarded-For` cannot reset a limit.

## Health

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | /api/health/ | P | Liveness probe `{"status": "ok", "service", "model_mode", "demo_mode"}` (deployment health check). |
| GET | /api/ready/ | P | Readiness probe: database, cache, job queue (`counts`, `oldest_ready_seconds`, `problems`), AI and realtime mode. `ok` / `degraded` (200) or `unavailable` (503). |
| GET | /api/metrics/ | AD | Prometheus text metrics (requests, latency histogram, jobs, complaints by status). Also readable with `Authorization: Bearer <METRICS_TOKEN>`. |

## Authentication

| Method | Path | Permission | Description |
|---|---|---|---|
| POST | /api/auth/register/ | P | Citizen self-registration `{email, password, confirm_password, first_name, last_name, phone?}` → 201 `{user, access, refresh}`; the role is always citizen. Throttle `auth`. |
| POST | /api/auth/login/ | P | `{email, password}` → `{access, refresh, user}`; 401 for wrong credentials, 403 for a deactivated account. Throttle `auth`. |
| POST | /api/auth/refresh/ | P | `{refresh}` → `{access, refresh}` (refresh tokens rotate; the old one is blacklisted). |
| POST | /api/auth/logout/ | A | `{refresh}` → `{"detail": "Logged out."}` (blacklists the refresh token and the access token the request was made with; the refresh token must belong to the caller). |
| GET | /api/auth/profile/ | A | The signed-in User (citizen / officer profile, stats). |
| PUT | /api/auth/profile/ | A | Update the own profile (JSON or multipart: names, phone, avatar / `remove_avatar`, citizen profile fields). |
| PATCH | /api/auth/profile/ | A | Partial profile update (same fields as PUT). |
| GET | /api/auth/my-data/ | A | DPDP access request: JSON download of the account, citizen profile, complaints, feedback, supports, notifications and own audit activity. |
| POST | /api/auth/erase/ | C | DPDP erasure `{password, confirm: "ERASE"}`: anonymises the account, removes profile details, notifications and feedback text, ends every session. Complaints stay without the reporter's identity. Irreversible. |
| POST | /api/auth/change-password/ | A | `{old_password, new_password, confirm_password?}` (Django password validators) → `{detail, access, refresh}`. Every earlier session of the account ends (tokens carry a password fingerprint and outstanding refresh tokens are blacklisted); the returned pair keeps the current session signed in. |

## Users (administration)

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | /api/users/ | AD | Users with `complaint_count` and `civic_points`; filters `role`, `is_active`, `search`. |
| POST | /api/users/ | AD | Create a user of any role (officers should be created through `/api/officers/`). |
| GET | /api/users/{id}/ | AD | One user. |
| PUT | /api/users/{id}/ | AD | Update `first_name, last_name, phone, is_active, role`. |
| PATCH | /api/users/{id}/ | AD | Partial update (same fields as PUT). |
| DELETE | /api/users/{id}/ | AD | Soft delete (`is_active=false`); an administrator cannot delete their own account. |

## Officers

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | /api/officers/ | O/AD | OfficerOut list with live `active_workload`, `resolved_count`, `avg_resolution_hours`, `avg_rating`; filters `department`, `is_available`, `is_active`, `zone`, `search`; `ordering`. |
| POST | /api/officers/ | AD | Create `User(role=officer)` + OfficerProfile in one transaction. Optional `category` (id): the officer handles only this category of the department; `null` = every category. |
| GET | /api/officers/{id}/ | O/AD | One officer (`id` = user id). |
| PUT | /api/officers/{id}/ | AD | Update the officer account and profile (password optional). |
| PATCH | /api/officers/{id}/ | AD | Partial update. |
| DELETE | /api/officers/{id}/ | AD | Deactivate the account (history is kept); reports the open complaints that still need reassignment. |
| GET | /api/officers/{id}/workload/ | O/AD | `{active, capacity, utilization (0..1, clamped), overloaded (active > capacity), critical, by_status, complaints: [ComplaintList]}`; officers can read only their own workload. |
| GET | /api/officers/me/location/ | O | `{sharing, location}`: the signed-in officer's last shared position `{latitude, longitude, accuracy_m, heading, updated_at}` (stored rounded to 4 decimals, about 11 m), or `null` once older than `OFFICER_LOCATION_TTL_MINUTES`. |
| PUT | /api/officers/me/location/ | O | Share the current position (`latitude, longitude`, optional `accuracy_m, heading`); used by the officer job map while sharing is switched on. |
| DELETE | /api/officers/me/location/ | O | Stop sharing: removes the stored position. |
| GET | /api/officers/locations/ | AD | Active officers who shared a position within `OFFICER_LOCATION_TTL_MINUTES` (default 15): `[{officer_id, name, department, latitude, longitude, accuracy_m, heading, updated_at, active_jobs}]`. |

## Departments, categories and routing (non-paginated)

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | /api/departments/ | P | DepartmentOut list with officer / category / complaint counters; `?include_inactive=true` (admins). |
| POST | /api/departments/ | AD | Create a department. |
| GET | /api/departments/{id}/ | P | One department. |
| PUT | /api/departments/{id}/ | AD | Update a department. |
| PATCH | /api/departments/{id}/ | AD | Partial update. |
| DELETE | /api/departments/{id}/ | AD | Deactivate when it still has complaints or officers, otherwise delete. |
| GET | /api/departments/routing/ | A | Routing table `[{category, department, secondary_department}]`. |
| PUT | /api/departments/routing/ | AD | `{mappings: [{category, department, secondary_department}]}` → the updated table. |
| GET | /api/jurisdictions/ | A | Active ward / zone boundaries `[{id, name, code, kind, bbox, routes: [{category, department}]}]`; `?geometry=1` adds the GeoJSON geometry. Imported with `manage.py import_jurisdictions file.geojson`; per-ward routing overrides are edited in Django admin. |
| GET | /api/jurisdictions/lookup/ | A | `?lat=&lng=` → the smallest jurisdiction containing the point, or `null`. |
| POST | /api/jurisdictions/ | AD | Create a ward / zone `{name, code, kind, is_active, geometry (GeoJSON Polygon or MultiPolygon)}`; the bbox is computed. Used by Settings → Wards. |
| GET | /api/jurisdictions/{id}/ | A | One jurisdiction with its geometry. |
| PATCH | /api/jurisdictions/{id}/ | AD | Edit name, code, kind, active flag or geometry. |
| DELETE | /api/jurisdictions/{id}/ | AD | Delete a ward / zone (204); complaints tagged with it keep everything else, their jurisdiction link is cleared. |
| GET | /api/categories/ | P | CategoryOut list (keywords, vision labels, base severity, safety weight, SLA); `?include_inactive=true`. |
| POST | /api/categories/ | AD | Create a category (slug derived from the name when missing); the AI engines use it immediately. |
| GET | /api/categories/{id}/ | P | One category. |
| PUT | /api/categories/{id}/ | AD | Update a category. |
| PATCH | /api/categories/{id}/ | AD | Partial update. |
| DELETE | /api/categories/{id}/ | AD | Deactivate when complaints use it, otherwise delete. |

## Complaints

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | /api/complaints/ | A | ComplaintList scoped by role (citizen: own; officer: assigned, `?scope=department`; admin: all); filters `status, category, severity, priority_level, department, assigned_officer, citizen, date_from, date_to, is_overdue, has_duplicates, needs_review, unassigned, routing, is_emergency, jurisdiction, escalated, search, ordering` (`routing=triage`: the admin triage queue of complaints the confidence gate held back; `unassigned=true`: open complaints no officer is assigned to; `false`: every other complaint). |
| GET | /api/complaints/geo/ | A | Compact map rows for the visible area, role-scoped like the list: `?bbox=west,south,east,north` (required for large sets), the list filters, `ids=` for live batches; newest first, `{fields, rows, categories, count, truncated}`, one array per complaint in `fields` order (`id, lat, lng, category, priority, severity, status, emergency, created, jurisdiction, overdue, department, officer`); at most 20 000 rows. |
| POST | /api/complaints/ | C | Multipart submission (`description`, `image?`, `images?` (up to 4 more photos), `latitude`, `longitude`, address fields, `category` hint, `title`, `incident_at`, `ai_suggested_category?`, `linked_categories?` (up to 3, one linked complaint each, shared `group_id`), `client_request_id?`) → 201 ComplaintDetail + `analysis {steps, summary}`; an `Idempotency-Key` header or `client_request_id` already used by the same citizen returns 200 with the original complaint and `Idempotent-Replay: true`. Stored photos are redacted (faces / plates blurred, EXIF removed). The confidence gate holds low-confidence results for admin triage; emergencies are forced to critical priority; runs the whole AI pipeline (classification, severity, priority, duplicates, routing, auto-assignment, notifications). Throttles `complaint_burst`, `complaint_daily`. |
| GET | /api/complaints/map/ | A | Non-paginated map pins (newest 3000), same scope and filters as the list. |
| GET | /api/complaints/{id}/ | A | ComplaintDetail (object-scoped; citizens see public timeline events only; `allowed_actions` drives the UI). |
| PUT | /api/complaints/{id}/ | C (owner)/AD | Edit text / location fields while the complaint is editable; a changed description is re-analysed. |
| PATCH | /api/complaints/{id}/ | C (owner)/AD | Partial edit (same rules as PUT). |
| DELETE | /api/complaints/{id}/ | C (owner)/AD | Delete while editable → 204 (duplicate counts and priorities of linked complaints are refreshed). |
| GET | /api/complaints/{id}/timeline/ | A | `[TimelineEvent]` in chronological order. |
| GET | /api/complaints/{id}/duplicates/ | A | `[DuplicateLink]` in both directions. |
| POST | /api/complaints/{id}/support/ | C | "Me too": confirm another citizen's open complaint instead of filing a duplicate → `{supported, created, support_count}` (201 first time, 200 repeat). Counts like a duplicate report towards the priority; public timeline entry. 400 on own / closed complaints. |
| DELETE | /api/complaints/{id}/support/ | C | Withdraw the confirmation → `{supported: false, removed, support_count}`. |
| POST | /api/complaints/{id}/accept/ | O (assigned) | `{remarks?}` → ComplaintDetail (status accepted). |
| POST | /api/complaints/{id}/reject/ | O (assigned)/AD | `{remarks}` (required) → ComplaintDetail. |
| POST | /api/complaints/{id}/start/ | O (assigned) | `{remarks?}` → ComplaintDetail (status in progress). |
| POST | /api/complaints/{id}/update-status/ | O (assigned)/AD | `{status, remarks}`, validated against the lifecycle state machine. |
| POST | /api/complaints/{id}/resolve/ | O (assigned)/AD | Multipart `{remarks, after_image?}`; AI-assisted verification runs automatically when an after photo exists. |
| POST | /api/complaints/{id}/evidence/ | O (assigned)/AD | Multipart `{before_image?, after_image?, remarks?}` (at least one photo) → 201 Evidence. |
| POST | /api/complaints/{id}/verify/ | O (assigned)/AD | Run AI-assisted before/after verification on the latest evidence → Verification. |
| POST | /api/complaints/{id}/manual-verification/ | O (assigned)/AD | `{status, score?, explanation}` → Verification (human decision overrides the AI). |
| POST | /api/complaints/{id}/request-manual-verification/ | O (assigned) | `{remarks?}` → ComplaintDetail (flags the resolution for administrator review). |
| POST | /api/complaints/{id}/reopen/ | C (owner)/AD | `{reason}`; citizens can reopen within `REOPEN_WINDOW_DAYS` of the resolution. |
| POST | /api/complaints/{id}/remarks/ | O/AD | `{remarks, is_public?}` → 201 TimelineEvent (internal note when `is_public=false`). |
| POST | /api/complaints/{id}/override-ai/ | AD | `{category?, severity?, priority_score?, reason}` → ComplaintDetail (audited correction of the AI). |
| POST | /api/complaints/{id}/reanalyze/ | AD | Re-run the AI pipeline → ComplaintDetail + `analysis`. |
| POST | /api/complaints/{id}/close/ | AD | `{remarks?}` → ComplaintDetail (status closed). |

## Duplicate review

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | /api/duplicates/ | O/AD | Duplicate pairs in the caller's scope; filters `status`, `complaint`; ordered by similarity. |
| PATCH | /api/duplicates/{id}/ | O/AD | `{status: confirmed_duplicate \| not_duplicate, notes?}` → the reviewed pair. |

## AI engine

| Method | Path | Permission | Description |
|---|---|---|---|
| POST | /api/ai/analyze/ | A | Full analysis preview (vision, text, fusion, location risk, severity, priority, duplicates, department, recommended officer, steps); nothing is stored. Throttle `ai`. |
| POST | /api/ai/classify/ | A | `{image?, description?}` → `{vision, text, fusion, category, is_demo, mode, emergency}` (vision carries the structured multi-label result: `detections` with boxes, `secondary_categories`, `quality_gate` retake advice, `needs_review`; `emergency {is_emergency, reasons, safety_message}`). Throttle `ai`. |
| POST | /api/ai/priority/ | O/AD | `{complaint_id}` → recalculated PriorityBreakdown; or what-if inputs (+ optional `weights`) → engine output. Throttle `ai`. |
| POST | /api/ai/duplicates/ | A | `{complaint_id}` → re-run detection, `[DuplicateLink]`; or multipart `{description, latitude, longitude, image?}` → similar complaints nearby. Throttle `ai`. |
| POST | /api/ai/verify-resolution/ | O/AD | Multipart `{before_image, after_image, category?}` → verification engine output (nothing stored); or `{complaint_id}` → stored Verification. Throttle `ai`. |
| POST | /api/ai/sentiment/ | AD | `{text, rating?}` → sentiment engine output (model playground). Throttle `ai`. |
| POST | /api/ai/assistant/ | O/AD | `{question}` (3-500 characters) → `{answer, intent, evidence (enough / partial / none), citations [{id, reference, category, area, status, text, relevance, found_by}], figures [{label, count}], links, groups, steps, search_methods, complaints_searched, search_complete, processing_time_ms}`. Officers only get answers from their department's complaints. See [NLP_ADVANCED.md](NLP_ADVANCED.md). Throttle `ai`. |
| GET | /api/ai/model-info/ | A | `get_model_info()` with the live AI configuration (models, component parameters, registry, mode, disclaimer) + `{config}`. |
| POST | /api/ai/demo/ | P | Public landing-page demo: multipart `{image?, description?}` (at least one; description ≤ 1000 characters) → `{vision, text, fusion, category, severity_hint {level, score, reason}, is_demo, mode, disclaimer, processing_time_ms}`; no database writes, credentials ignored. Throttle `ai_public`. |
| GET | /api/ai/config/ | O/AD | AIConfiguration (priority weights, thresholds, fusion, duplicate, hotspot, verification and automation settings) + `updated_by`, `updated_at`. |
| PUT | /api/ai/config/ | AD | Validated update (weights sum to 100, thresholds ordered), audit-logged; `?recalculate=true` recalculates the priority of open complaints. |
| PATCH | /api/ai/config/ | AD | Partial update (same validation as PUT). |

## Vision Intelligence Engine V2 (`/api/vision/`, docs/VISION_V2.md)

Officers see their own analyses and those of complaints in their scope; administrators see all. Analyses run as a
background job (`vision.analyze`); poll the detail until `status` is `done` or `failed`. Nothing here changes a
complaint's category, severity, priority or department: the report only suggests them.

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | /api/vision/analyses/ | O/AD | Analysis history (newest first); filters `complaint`, `status`, `domain`, `needs_review`, `review_status`. |
| POST | /api/vision/analyses/ | O/AD | Multipart `{image?, complaint?, domains? (comma list of domain keys), ground_truth? (JSON list of {key, box[, polygon]})}`, image or complaint photo required → 202 queued analysis; 503 when the engine's weights are not installed. |
| GET | /api/vision/analyses/{id}/ | O/AD | Full report: objects (`id`, `key`, `label`, `confidence`, `cross_check`, `status` high/review/unidentified, `reasons`, `box`, `polygon`, `area_ratio`, `parent`, human review fields), domains, damage, quality, severity suggestion, interpretation, models, timings, `panel_names`. |
| DELETE | /api/vision/analyses/{id}/ | AD | Deletes the analysis and its stored panels. |
| GET | /api/vision/analyses/{id}/panels/{name}/ | O/AD | Rendered panel image: `original`, `boxes`, `segmentation`, `damage`, `ground_truth` (only when ground truth was given). |
| GET | /api/vision/analyses/{id}/export/ | O/AD | `?file=json` (default) or `?file=csv` → the report as a download (CSV cells are protected against formula injection). |
| POST | /api/vision/analyses/{id}/review/ | O/AD | Human verification of a finished analysis (409 otherwise): `{review_status?: pending|verified|corrected|rejected, note?, objects?: [{object_id, status: confirmed|rejected|relabelled|"" (clear), key? (required for relabelled)}]}` → the updated analysis. |
| POST | /api/vision/analyses/{id}/retry/ | O/AD | Re-queue a failed analysis (409 unless it failed). |
| GET | /api/vision/models/ | O/AD | `{available, reason, engine, models, thresholds, ..., domains (taxonomy summary), evaluation (latest evaluate.py summary or null)}`; never loads the models. |
| GET | /api/vision/stats/ | O/AD | Counts per status, review state and primary domain; objects per domain; open reviews; urgent-inspection count; `review_agreement` per verification status (reviewed, confirmed, precision = confirmed ÷ reviewed, null when nothing reviewed). |

## System and reference data

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | /api/system/config/ | P | Public app configuration: model mode / demo badge, map defaults, upload limits, reopen window, statuses, levels. |
| GET | /api/system/jobs/ | AD | Background job queue: counts per state, circuit-breaker state per job kind, the 100 latest jobs (`?state=queued|running|done|dead`) with attempts and last error. |
| POST | /api/system/jobs/{id}/retry/ | AD | Re-queue a dead-letter job with a fresh set of attempts (409 unless the job is dead). Audit-logged. |
| GET | /api/events/ | A | Real-time polling fallback of the `ws/events/?token=<access JWT>` WebSocket: `?after=<last id>` → `{events: [{type, id, key, topic, complaint, data, at}], last_id, reset, poll_seconds}` (no `after`: just the current `last_id`). Events are scoped: complaint events reach the citizen, the assigned officer, the department's officers and admins; notifications reach their recipient. |
| GET | /api/risk-zones/ | O/AD | Non-paginated risk zones (schools, hospitals, markets, junctions ...) used by the location-risk engine. |
| POST | /api/risk-zones/ | AD | Create a risk zone. |
| GET | /api/risk-zones/{id}/ | O/AD | One risk zone. |
| PUT | /api/risk-zones/{id}/ | AD | Update a risk zone. |
| PATCH | /api/risk-zones/{id}/ | AD | Partial update. |
| DELETE | /api/risk-zones/{id}/ | AD | Delete a risk zone. |
| POST | /api/contact/ | P | Contact form `{name, email, subject, message}` → 201. Throttle `contact`. |
| GET | /api/contact/ | AD | Contact messages; filter `is_resolved`, `search`. |
| GET | /api/contact/{id}/ | AD | One contact message. |
| PATCH | /api/contact/{id}/ | AD | `{is_resolved}`. |
| GET | /api/geo/reverse/ | P | `?lat=&lng=` → `{address, area, city, pincode, display_name, source}` (Nominatim proxy, 24 h cache, graceful fallback). |
| GET | /api/geo/search/ | P | `?q=` → `[{display_name, latitude, longitude, address, area, city, pincode}]`. |
| GET | /api/geo/suggest/ | P | Map search autocomplete: `?q=&lat=&lng=` (results biased near the viewport) → `{complaints, areas, landmarks, places, places_source}`, at most 5 of each; complaints only for signed-in users, scoped by role. Throttled by `THROTTLE_GEO`. |
| GET | /api/geo/route/ | A | Directions `?from=lat,lng&to=lat,lng&profile=driving|walking|cycling` → `{distance_m, duration_s, geometry (GeoJSON LineString), legs, steps: [{instruction, distance_m, duration_s, maneuver, modifier, location}], source}`; OSRM (default) or OpenRouteService (`ROUTING_PROVIDER`). Throttled by `THROTTLE_ROUTING`. |
| POST | /api/geo/trip/ | O/AD | Multi-stop route `{start: {lat, lng}, stops: [{id, lat, lng}], profile}` → `{order: [stop ids], route, straight_line_m}` (nearest neighbour + 2-opt); at most 12 stops. |
| GET | /api/audit-logs/ | AD | Audit trail; filters `action`, `entity_type`, `actor`, `date_from`, `date_to`, `search`. |
| GET | /api/audit-logs/{id}/ | AD | One audit entry. |
| GET | /api/audit-logs/verify/ | AD | Recompute the tamper-evident hash chain: `{"ok", "checked", "broken_at", "reason", "head_matches"}`. |

## Assignments

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | /api/assignments/ | O/AD | Assignments (admin: all, officer: own); filters `complaint`, `officer`, `is_active`. |
| POST | /api/assignments/ | AD | `{complaint, officer, notes?}` → 201 Assignment (a reassignment when one is active). |
| GET | /api/assignments/recommend/ | AD | `?complaint=<id>&limit=5` → ranked officers `{officer, score, workload, capacity, utilization, overloaded, distance_km, is_available, same_department, reasons, recommended}`. |
| GET | /api/assignments/{id}/ | O/AD | One assignment (officers: their own). |
| PUT | /api/assignments/{id}/ | AD | `{officer, notes?}` → reassigns the active assignment → new Assignment. |
| PATCH | /api/assignments/{id}/ | AD | Same as PUT. |

## Feedback

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | /api/feedback/ | A | Feedback (citizen: own, officer: their complaints, admin: all); filters `sentiment, rating, department, category, complaint, date_from, date_to`. |
| POST | /api/feedback/ | C | `{complaint, rating, text?}` → 201 Feedback + `suggest_reopen`; sentiment is analysed and the complaint is closed. |
| GET | /api/feedback/pending/ | C | Feedback requests `[{complaint: ComplaintMini, resolved_at}]`. |

## Notifications

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | /api/notifications/ | A | The caller's notifications; `?is_read=true\|false`. |
| GET | /api/notifications/unread-count/ | A | `{count}`. |
| POST | /api/notifications/read-all/ | A | Mark all as read → `{updated: n}`. |
| DELETE | /api/notifications/{id}/ | A | Delete one of the caller's notifications. |
| PUT | /api/notifications/{id}/read/ | A | Mark one as read → Notification. |
| POST | /api/notifications/{id}/read/ | A | Same as PUT. |

## Analytics (`/api/analytics/`)

Filters where sensible: `date_from`, `date_to`, `department`, `category`, `severity`, `status`. Time buckets are
computed in Python in `settings.TIME_ZONE` (no database date functions).

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | /api/analytics/dashboard/ | A | Role-aware dashboard: citizen (totals, recent and active complaint, feedback requests, notifications, civic points), officer (totals, workload, priority queue, recent activity), admin (= overview). |
| GET | /api/analytics/overview/ | AD | KPIs, status / severity / priority distributions, priority histogram, resolution-time buckets, recent critical complaints, hotspot count. |
| GET | /api/analytics/categories/ | AD | Per-category totals, open / resolved / critical, average priority and severity, resolution time and rate. |
| GET | /api/analytics/departments/ | AD | Per-department performance incl. SLA compliance, average rating, officer count and active workload. |
| GET | /api/analytics/trends/ | AD | `?period=day\|week\|month&days=90` → submitted / resolved / critical series, resolution-time trend, category series. |
| GET | /api/analytics/hotspots/ | O/AD | DBSCAN hotspot clusters + map points + recent alerts (`eps_m`, `min_samples`, `days`); officers see their department's complaints. |
| GET | /api/analytics/sentiment/ | AD | Feedback sentiment distribution, ratings, by department / category, over time, recent feedback and `top_keywords` (sentiment-lexicon opinion phrases merged with extracted keywords). |
| GET | /api/analytics/officers/ | AD | Per-officer workload (`active, capacity, utilization, overloaded`) and track record (resolved, resolution time, rating, critical). |
| GET | /api/analytics/ai/ | AD | AI performance: confidences, modality agreement, overrides, confusion pairs, duplicate precision, verification outcomes, processing time, model info. |
| GET | /api/analytics/ai/feedback/ | AD | Learning loop: per-category precision / recall / F1, accuracy and confusion matrix of human labels (citizen confirmations and corrections, admin overrides, triage decisions) against the AI prediction. Optional `source` (citizen / admin / triage), `model_version`, `days`. |
| GET | /api/analytics/text-mining/ | AD | Text mining of complaint descriptions: TF-IDF + NMF topics (terms, size, dominant category, examples), top terms, distinctive terms per category and emerging terms; `days` (default 90), optional `topics` (2-12) and the common filters. |
| GET | /api/analytics/public/ | P | Public aggregate statistics for the landing page (no personal data). |
| GET | /api/analytics/reports/ | AD | `?report=summary\|complaints\|departments\|officers\|feedback&format=json\|csv\|pdf` → JSON preview or file download (audit-logged). |
| POST | /api/analytics/run-checks/ | AD | Run the SLA breach check and the hotspot scan now → `{sla_alerts, hotspot_alerts}`. |
| GET | /api/analytics/alerts/ | AD | Hotspot alerts (`?is_acknowledged=`). |
| GET | /api/analytics/alerts/{id}/ | AD | One hotspot alert. |
| PATCH | /api/analytics/alerts/{id}/ | AD | `{is_acknowledged}`. |
