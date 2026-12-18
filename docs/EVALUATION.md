# Evaluation: golden scenarios, accuracy and latency (Phase 4)

All numbers below were measured on 18 December 2026, on a Windows 11 laptop with an AMD Ryzen 5 4500U (6 cores,
no GPU) and 7.4 GB of RAM. The JSON reports are in `backend/sample_data/`. The commands to reproduce them are in
section 5.

## 1. The ten golden scenarios

`backend/apps/core/test_golden_scenarios.py` has one test per scenario, named `test_scenario_01` to
`test_scenario_10`. They run end to end through the HTTP API, the job queue or real ASGI WebSocket sockets.

| # | Scenario | Test result | Notes |
|---|---|---|---|
| 1 | Pothole road + intact pole → roads; the pole is only a scene object | **pass** (production) | 2 photos, plus 3 photos of intact poles that must not become "electrical". Needs CLIP, so it is skipped where CLIP isn't cached (e.g. CI). |
| 2 | Fallen pole with hanging wires → electrical + emergency | **pass** (production) | 5 real photos. Needs CLIP. |
| 3 | Pothole + damaged transformer → both detected, split offered | **pass** (production) | 1 *synthetic* composite (no suitable licensed real photo). Needs CLIP. |
| 4 | Night / blurry photo → retake asked or needs review | **pass** | `/api/ai/analyze/` asks for a retake (`too_dark`, `blurry`). Submitted anyway, the complaint goes to triage and is never auto-assigned. Both photos are synthetic degradations of real ones. |
| 5 | Reused or screenshot image → flagged, trust reduced | **pass** | A synthetic screenshot gets the `screenshot` flag. A photo reused ~11 km away gets `reused_photo_elsewhere` and goes to triage. Trust drops after each. |
| 6 | Faces / number plates → blurred in the stored copy | **pass** | Faces: YuNet, real street photo. Plates: YOLO26 vehicle detection, real photo; the test is skipped when the YOLO weights aren't downloaded. Pixels of the stored copy are checked. |
| 7 | Offline submission → queued, uploaded once | **pass** | The same `Idempotency-Key` sent 3 times gives 1 complaint; replays answer 200 `Idempotent-Replay: true`. In async mode the analysis job is also created only once. The browser outbox (IndexedDB plus service worker) was **not** tested in a browser. |
| 8 | Worker killed / WebSocket dropped → nothing lost, replayed | **pass** | A job claimed by a worker that died is recovered after `JOB_STALE_SECONDS` and analysed exactly once. A socket dropped while 2 events happened gets both, in order and exactly once, after `resume`. |
| 9 | Officer ignores a critical complaint → escalates after the SLA | **pass** | Nothing happens before the deadline. After it: officer, then department head, then administrators, one level per `SLA_ESCALATION_STEP_HOURS`. The citizen's timeline shows it. |
| 10 | Citizen A reads citizen B's complaint or events → denied | **pass** | Detail, timeline, edit and delete answer 403/404; B's complaint is missing from A's list, from the polling endpoint and from A's WebSocket. B does get the event. |

**Result:** 14 tests (some scenarios have two), all passing. Scenarios 1–3 need the production vision model.
The other scenarios run with the shipped demo engine and in CI.

## 2. Vision accuracy on real photos (P/R/F1, confusion matrix)

**Data:** `sample_data/real_images`, 9 categories. Only the held-out **test split** (odd file indices) is used,
**64 photos**. The prompt design and the temperature calibration were tuned on the dev split (even indices) in
Phase 1; the test photos were not used for tuning. With 6–8 photos per class, a single photo moves a class's
recall by 12–17 points, so read the per-class numbers as indications.

### Production model (`clip-regions-1.1:clip-ViT-B-32`, CPU)

**Overall:**
- Accuracy 0.734. Macro precision 0.825, recall 0.738, F1 0.714.
- Calibration error (ECE) 0.048.
- 1.34 s per photo.

**Confidence gate:** 30 of 64 photos (47%) are confident enough to route from the image alone, and 27 of those
30 (**precision 0.90**) are right. The other 34 go to human review.

| Category | Precision | Recall | F1 | Photos |
|---|---|---|---|---|
| pothole | 0.625 | 0.714 | 0.667 | 7 |
| garbage | 1.000 | 1.000 | 1.000 | 8 |
| drainage | 0.462 | 1.000 | 0.632 | 6 |
| streetlight / electricity | 1.000 | 0.571 | 0.727 | 7 |
| water_leak | 1.000 | 0.143 | **0.250** | 7 |
| open_manhole | 1.000 | 1.000 | 1.000 | 7 |
| road_crack | 0.800 | 0.500 | 0.615 | 8 |
| fallen_tree | 1.000 | 0.714 | 0.833 | 7 |
| other | 0.538 | 1.000 | 0.700 | 7 |

Confusion matrix (rows = true category, columns = predicted):

```
               pothole garbage drainage streetl water_l manhole crack tree other
pothole              5       0        1       0       0       0     1    0     0
garbage              0       8        0       0       0       0     0    0     0
drainage             0       0        6       0       0       0     0    0     0
streetlight          0       0        0       4       0       0     0    0     3
water_leak           1       0        4       0       1       0     0    0     1
open_manhole         0       0        0       0       0       7     0    0     0
road_crack           1       0        2       0       0       0     4    0     1
fallen_tree          1       0        0       0       0       0     0    5     1
other                0       0        0       0       0       0     0    0     7
```

**Weak spots:**
- **Water leaks are mostly seen as drainage** (4 of 7). Both show water on a road, and the photo alone rarely
  shows the pipe. The description text usually separates them; the fused decision is not part of this
  image-only test.
- **Road cracks** go to drainage or pothole.
- **Broken streetlights** become "other". A dark lamp is hard to tell from a working one in daylight.

### Demo engine (`demo-opencv-heuristic-1.0`, the default without model downloads)

**Overall:**
- Accuracy 0.266. Macro precision 0.246, recall 0.252, F1 0.199.
- Calibration error (ECE) 0.288.
- 0.70 s per photo.

**Confidence gate:** routes nothing by image alone (0 of 64); every complaint goes to review. That is the
intended safety behaviour of Demo AI Mode.

| Category | Precision | Recall | F1 |
|---|---|---|---|
| pothole | 0.667 | 0.286 | 0.400 |
| garbage | 0.750 | 0.375 | 0.500 |
| drainage | 0.000 | 0.000 | 0.000 |
| streetlight | 0.000 | 0.000 | 0.000 |
| water_leak | 0.152 | 0.714 | 0.250 |
| open_manhole | 0.000 | 0.000 | 0.000 |
| road_crack | 0.316 | 0.750 | 0.444 |
| fallen_tree | 0.333 | 0.143 | 0.200 |
| other | 0.000 | 0.000 | 0.000 |

```
               pothole garbage drainage streetl water_l manhole crack tree other
pothole              2       0        0       0       4       0     1    0     0
garbage              0       3        0       0       5       0     0    0     0
drainage             0       0        0       0       3       0     2    1     0
streetlight          0       0        0       0       5       0     1    1     0
water_leak           0       1        0       0       5       0     1    0     0
open_manhole         1       0        0       0       2       0     4    0     0
road_crack           0       0        1       0       0       0     6    0     1
fallen_tree          0       0        0       0       5       0     1    1     0
other                0       0        0       0       4       0     3    0     0
```

The demo engine is colour and texture heuristics, close to chance on real photos (11% for 9 classes). That is
why it never routes on its own, and why the app shows the "Demo AI Mode" badge. Use `MODEL_MODE=production`
for real deployments.

### Golden photo set (`sample_data/golden`, 13 cases with explicit expectations)

| Mode | Result |
|---|---|
| Production | **34 of 34 expectations passed**. All 5 fallen-pole/transformer photos are emergencies; no intact pole was called "electrical"; scenario 3 found both pothole and streetlight; both degraded photos were asked to be retaken. |
| Demo | Only the 4 mode-independent quality-gate expectations count, and all 4 pass. The vision expectations fail as expected: for example, fallen poles are read as `water_leak` and not flagged as emergencies. |

These photos were looked at while the region prompts were designed in Phase 1. 34/34 shows that the intended
behaviour works on them; it is **not** an unbiased accuracy estimate. Use the real-image test split above for
that.

## 3. Latency against the targets

`backend/scripts/measure_latency.py`, against a live daphne server (HTTP + WebSocket) on an isolated SQLite
database, demo mode, 10 runs each after one warm-up call. The officer is connected to `/ws/events/` the way the
dashboard is.

| Measure | Sync analysis (default) | Async analysis | Target | Met? |
|---|---|---|---|---|
| Analysis preview `POST /api/ai/analyze/` | median **1.22 s**, p95 1.98 s | median 1.27 s, p95 2.17 s | < 3 s (demo) | **yes** |
| First preview of a fresh process (model loading) | 16–19 s | 16 s | – | one-off per process |
| Submit HTTP response | median 3.11 s, p95 3.59 s | median **0.60 s** (202), p95 0.71 s | – | – |
| **Submit → routing event on the officer's socket** | median **3.11 s**, p95 3.59 s | median 3.35 s, p95 3.47 s | ≤ 2 s | **no** |
| Commit → officer's socket (event transport alone) | median 1 ms | – | – | – |
| Admin assigns → assigned officer's socket | median **181 ms**, p95 275 ms | median 173 ms, p95 188 ms | ≤ 2 s | **yes** |

**Why the routing target is missed.**
- **The event is published only after the analysis.** Delivery itself is fast: the event reaches the socket
  within about 1 ms of the database commit, and 0.2 s after an assignment. But the routing event can only be
  published once the AI pipeline has decided the department and whether the complaint may skip triage.
- **The analysis takes about 3 s on this CPU.** Profile of one sync submission (3.6 s in total):

  | Step | Time |
  |---|---|
  | AI engine (vision + text + fusion + severity + priority) | 2.0 s |
  | Duplicate search | 0.37 s |
  | Writing 12 realtime events, one SQLite commit each | 0.31 s |
  | Notifications | 0.24 s |
  | Face/plate blur | 0.21 s |

- **Async mode doesn't help the officer.** The citizen gets an answer in 0.6 s instead of 3.1 s, but the routing
  event still waits for the same analysis, now in the background worker.

**What would get under 2 s (none of it done or measured here):**
- a faster CPU or a GPU;
- running duplicate search and notifications after the routing event is published;
- writing a submission's realtime events in one batch;
- PostgreSQL instead of SQLite.

**Fixed along the way:**
- An audit write that failed inside a request transaction used to make that transaction unusable (the admin's
  assignment was lost with a 500). Audit writes now run in a savepoint, with a regression test.
- The photo-reuse check is about 5× faster (Phase 3).

## 4. What could not be tested here

- **Hardware and real services:** a GPU; real SMS or e-mail delivery; a real S3 bucket; PostgreSQL and the
  Docker stack (neither is installed on this machine).
- **Browser features:** the offline outbox and Background Sync, camera capture, voice input, and the WebSocket
  client UI. Their logic has unit tests and the server side is tested, but nothing was clicked through in a
  browser in this phase.
- **Production-mode latency:** CLIP preview is about 1.3 s per photo plus text models. Latency was measured in
  demo mode only, which is what the target names.

## 5. Reproduce

```powershell
cd backend
# scenarios (1-3 need the CLIP weights cached; set GOLDEN_TESTS=0 to skip them)
python manage.py test apps.core.test_golden_scenarios
# accuracy (held-out test split) and the golden set, both modes
$env:MODEL_MODE="production"; python scripts\evaluate_vision.py --images sample_data\real_images --split test --output sample_data\vision_eval_phase4_production.json
$env:MODEL_MODE="demo";       python scripts\evaluate_vision.py --images sample_data\real_images --split test --output sample_data\vision_eval_phase4_demo.json
$env:MODEL_MODE="production"; python scripts\evaluate_golden.py --output sample_data\golden_report_production.json
$env:MODEL_MODE="demo";       python scripts\evaluate_golden.py --output sample_data\golden_report_demo.json
Remove-Item Env:MODEL_MODE
# latency (throw-away database; first terminal runs the server)
$env:DB_ENGINE="sqlite"; $env:SQLITE_NAME="C:\temp\latency.sqlite3"; python manage.py migrate; python manage.py init_civicai --keep-existing
$env:SECURE_SSL_REDIRECT="False"; $env:THROTTLE_AI="1000/min"; $env:THROTTLE_COMPLAINT_BURST="1000/min"
python -m daphne -b 127.0.0.1 -p 8766 config.asgi:application
# second terminal, same DB_ENGINE / SQLITE_NAME:
python scripts\measure_latency.py --base http://127.0.0.1:8766 --runs 10
```
