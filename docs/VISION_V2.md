# Vision Intelligence Engine V2

A second, separate vision engine for officers and administrators. It finds civic objects and damage in a photo across
12 domains, outlines them (boxes and instance masks), says how sure it is about each one, and leaves the final word to
a person. It runs **only on the server's own CPU**: photos are never sent to a cloud AI service.

It does not replace the citizen-facing classifier (`ai/vision`, [VISION_REAL_WORLD.md](VISION_REAL_WORLD.md)), and it
never changes a complaint's category, severity, priority or department. It writes a report that suggests them.

**Read the [measured results](#measured-results) before relying on it.** Out of the box it is a zero-shot system
(no training on civic photos), and its recall on the public test sets is low. It is useful as a reviewed
assistant that outlines candidates; it is not a reliable automatic detector until per-domain models are trained.

## Contents

- [What it does](#what-it-does)
- [Pipeline](#pipeline)
- [Domains and taxonomy](#domains-and-taxonomy)
- [Verification statuses](#verification-statuses)
- [Damage and safety wording](#damage-and-safety-wording)
- [Models and licences](#models-and-licences)
- [Setup](#setup)
- [Using it](#using-it)
- [Training per-domain models](#training-per-domain-models)
- [Evaluation](#evaluation)
- [Measured results](#measured-results)
- [Limits and what was not tested](#limits-and-what-was-not-tested)

## What it does

For one photo (an upload or a complaint's photo) it returns:

- every civic object or damage region it found: label, confidence, box, outline polygon, share of the image, which
  object it belongs to (a crack *on* a wall), and a status: **High confidence**, **Needs review** or
  **Unidentified** (shown without a name);
- the main domain and other domains seen, from a whole-scene check;
- damage summary: types, counts, damaged share of the image (union of masks), visible water coverage;
- photo quality (blur, darkness, size) and whether a person should check it;
- a suggested category, department and severity signal, never applied automatically;
- 4 rendered panels: original, boxes, segmentation, damage; a 5th, **ground truth**, only when ground truth was
  supplied with the upload (it is never invented);
- the models, thresholds and timings that produced it.

Officers confirm, reject or relabel each object and set an overall verdict (verified / corrected / rejected). Those
reviews are stored and give the field precision shown in `/api/vision/stats/`.

## Pipeline

`ai/vision_v2/engine.py`, `analyze(image, domains=None, ground_truth=None)`:

1. **Load and quality**: EXIF-corrected, longest side 2048 px; blur / darkness / size checks from `ai/vision`.
2. **Scene routing** (`clip_checks.py`): CLIP ViT-B/32 scores the photo against domain descriptions and a "no civic
   issue" description, on the whole image and its four quadrants (a small issue in a corner still counts at 0.7
   weight). The top domain is the **primary domain**: on the labelled real photos this was clearly more accurate than
   choosing it from detections (see results). Domains above `ROUTE_MIN` select which trained domain models run.
3. **Detection** (`detectors.py`): YOLOE-26 open-vocabulary segmentation with the whole 202-phrase vocabulary
   (or the requested domains only); large photos are also run as a 2×2 grid of overlapping tiles so small cracks are
   not lost. Trained per-domain models (`domains/<domain>.pt`), when present, run for routed domains. Overlapping
   results are merged: the same label at IoU ≥ 0.5 is one object; a different label at IoU ≥ 0.75 becomes an
   *alternative* of the stronger one (never counted twice).
4. **Cross-check** (`clip_checks.py`): each region is cropped (15% margin) and CLIP compares it with the objects of
   its domain plus distractor descriptions (shadow, wet road, painted line...).
5. **Verification** (`verification.py`): status and reasons for every region (next section).
6. **Damage** (`damage.py`): links damage to its parent object, measures damaged area and water coverage, and writes
   cautious safety notes.
7. **Report and panels** (`render.py`).

The Django app `apps/vision` stores each run (`VisionAnalysis`, one `VisionObject` per region), runs it as a
background job (`vision.analyze`, retried once), saves panels under `media/vision/panels/<id>/`, and serves the API
(`docs/API_ENDPOINTS.md`, section "Vision Intelligence Engine V2"). With `VISION_V2_AUTO` on, every new complaint with a
photo is queued once after its normal analysis.

## Domains and taxonomy

`ai/vision_v2/taxonomy.py`: 12 domains, 107 object and damage types, 202 detector phrasings.

| Domain | Key | Objects | Damage types | Damage examples |
|---|---|---|---|---|
| Roads and transportation | `roads` | 6 | 5 | Pothole, Asphalt crack, Road surface damage, Broken road edge |
| Electricity and electrical infrastructure | `electricity` | 6 | 6 | Leaning pole, Broken / fallen pole, Hanging / fallen wire, Exposed electrical component |
| Streetlight infrastructure | `streetlight` | 3 | 4 | Broken lamp fixture, Missing lamp, Bent pole, Exposed wiring |
| Drainage and sewage | `drainage` | 5 | 5 | Blocked drain, Sewage overflow, Open manhole, Broken drain cover |
| Water supply | `water_supply` | 5 | 4 | Pipe leakage, Broken pipeline, Damaged public tap, Water overflow |
| Waste management | `waste` | 14 | 3 | Waste accumulation, Overflowing bin, Illegal dumping |
| Trees and green infrastructure | `trees` | 4 | 4 | Fallen tree, Broken branch, Damaged tree guard, Road-blocking vegetation |
| Public infrastructure | `public_infrastructure` | 6 | 4 | Damaged bench, Damaged railing / fence, Damaged bus shelter, Visible structural damage |
| Flooding and waterlogging | `flooding` | 0 | 2 | Flood / standing water, Blocked stormwater outlet |
| Traffic and road safety | `traffic` | 5 | 4 | Damaged traffic signal, Damaged sign, Faded marking, Damaged barrier |
| Construction and structural damage | `construction` | 3 | 4 | Structural crack, Exposed reinforcement, Broken masonry, Construction debris |
| Environmental pollution | `pollution` | 0 | 5 | Smoke, Burning waste, Dust, Oil spill |

Each type has a severity prior, an optional safety key and the CivicAI category it suggests. Adding a type is a
taxonomy edit followed by `python manage.py vision_v2_setup` (re-encodes the vocabulary).

## Verification statuses

| Status | When |
|---|---|
| **High confidence** | detector score ≥ the high threshold (0.40 objects, 0.35 damage, or the fitted value) **and** CLIP agrees with the label or two detectors agree, and no strong conflicting label |
| **Needs review** | above the low threshold (0.12) but one of those conditions fails; the reasons are listed |
| **Unidentified** | below the low threshold, or the crop looks most like a distractor (shadow, wet road...) |

Confidence values are the detector's own scores, shown as they are; they are not probabilities of being correct.
Unidentified regions are drawn as dashed grey boxes without a name. `evaluate.py --fit-thresholds` can replace the high
thresholds with values fitted on calibration images (`ml_models/vision_v2/calibration.json`).

## Damage and safety wording

The engine never says a wire is live, a structure is unsafe, how deep water is, or whether a lamp works. Safety notes
are phrased as "may", "inspection suggested", and:

- a note that comes only from *Needs review* findings starts with "If a person confirms the finding: ...";
- **urgent inspection** (and the alert to administrators and the department's officers) is raised only for a
  *High confidence* finding of an electrical, open pit, sewage or fire type, and the alert says it "does not confirm a
  hazard".

## Models and licences

| Model | Use | Licence | Size |
|---|---|---|---|
| Ultralytics YOLOE-26s-seg (`yoloe-26s-seg.pt`) | open-vocabulary detection + instance masks | **AGPL-3.0** (Ultralytics) | 31 MB |
| MobileCLIP2-B text encoder (`mobileclip2_b.ts`) | encodes the vocabulary once, at setup | Apple MobileCLIP2 weights, downloaded by Ultralytics; their terms were not reviewed for this report, so check them before redistributing | 242 MB, setup only |
| CLIP ViT-B/32 (`sentence-transformers/clip-ViT-B-32`) | scene routing and crop cross-check | MIT | already used by `ai/vision` |
| Trained `domains/<domain>.pt` (optional) | per-domain detectors from `train_domain.py` | AGPL-3.0 (Ultralytics) + dataset CC BY 4.0 attribution | – |

AGPL-3.0 means that if the engine is offered to others over a network, the source of the whole service must be offered
to them as well (or an Ultralytics enterprise licence obtained). This project is an academic project; check this
before any public deployment.

Considered and **not used**: SAM 3 (weights gated behind an access request), Grounding DINO 1.6 (closed, paid API:
photos would leave the server), any cloud vision-language model (same reason). RF-DETR was not benchmarked.

## Setup

Needs the production ML requirements (`requirements-ml.txt`: torch, ultralytics, sentence-transformers, clip, ftfy)
and about 2 GB of free RAM.

```powershell
cd backend
.\venv\Scripts\Activate.ps1
pip install -r requirements-ml.txt
python manage.py migrate
python manage.py vision_v2_setup          # downloads YOLOE-26 weights, encodes the vocabulary
python manage.py vision_v2_setup --check  # prints what is installed
```

Weights live in `ml_models/vision_v2/` (`VISION_V2_DIR`); none are committed. Environment variables
(`backend/.env.example`):

| Variable | Default | Meaning |
|---|---|---|
| `VISION_V2_AUTO` | empty | `on` / `off`: queue an analysis for each new complaint photo; empty = on only when `MODEL_MODE=production` |
| `VISION_V2_DIR` | `MODEL_PATH/vision_v2` | weights folder |
| `VISION_V2_OPEN_VOCAB_WEIGHTS` | `yoloe-26s-seg.pt` | open-vocabulary weights |
| `VISION_V2_IMGSZ` | `640` | detector input size |

Without the weights the rest of CivicAI is unaffected: `/api/vision/models/` reports `available: false` with the
reason, uploads answer 503, and Demo AI mode keeps working.

## Using it

Admin and officer sidebar → **Vision AI** (`/admin/vision`): upload a photo (optionally limit the domains), or open an
analysis from the history. The viewer overlays boxes and outlines on the photo (switches for boxes, masks, labels,
unidentified regions; zoom; side-by-side compare), with tabs for the rendered panels. The table lists each object with
its status and reasons; confirm, reject or relabel it, then set the overall verdict. Reports download as JSON or CSV.

## Training per-domain models

`backend/scripts/vision_v2/train_domain.py` (and `train_domain.ipynb` for Kaggle / Colab GPUs) trains a YOLO26 model
for one domain from public CC BY 4.0 datasets and writes `<domain>.pt`, `<domain>.labels.json` (class → taxonomy key)
and `<domain>.train.json` (sources, splits, settings, validation metrics). Copy the first two into
`ml_models/vision_v2/domains/`; the engine picks them up for routed domains.

| Recipe | Task | Sources (train split only) | Validation |
|---|---|---|---|
| `roads` | segmentation (pothole, crack) | keremberke/pothole-segmentation, fcakyon/crack-instance-segmentation | 10% of pothole train; crack *valid* |
| `waste` | boxes (6 materials) | keremberke/garbage-object-detection | garbage *valid* |

Training never uses the splits that `evaluate.py` measures on. Recipes for the other 10 domains are not written: no
suitably licensed annotated set was wired in (RDD2022, TACO and others need their own converters).

No real model was trained for this report: this machine has no CUDA GPU. What was run: the data preparation of
`roads` (395 training / 81 validation images, labels checked) and a 1-epoch CPU smoke run (YOLO26n-seg, 320 px,
3.5 min; validation box AP50 0.09) whose weights the engine loaded and ran next to YOLOE (`models.detectors` showed
`roads:roads`, no errors). That 1-epoch model found nothing above the threshold on three pothole photos and was
removed; it only proves the pipeline.

## Evaluation

```powershell
python scripts/vision_v2/eval_data.py                     # downloads the public test sets (gitignored)
python scripts/vision_v2/evaluate.py --fit-thresholds     # measures, fits thresholds, writes sample_data/vision_v2_eval/
```

- **Object-level sets** (public, manually annotated, CC BY 4.0): `pothole` (test + valid splits), `crack` (test),
  `garbage` (first 200 test images). Each ground-truth class maps to a group of acceptable taxonomy keys (a crack may
  be reported as an asphalt crack or a structural crack). Measures: precision / recall / F1 at IoU 0.5 for identified
  regions and for High-confidence ones, AP50, AP50-95, mask AP50 where masks exist, per-class AP, count error,
  latency.
- **Routing**: the 119 labelled real photos in `sample_data/real_images/` with the domains each label may belong to.
- **Threshold fitting** (`--fit-thresholds`): fitted on odd-numbered images, reported on even-numbered ones, so the
  reported numbers are not measured on the images used to fit.

Domains with no annotated test set are reported as **not measured**, never estimated.

## Measured results

Run on 19 December 2026 on a Ryzen 5 4500U laptop (CPU only), zero-shot (no trained domain model), thresholds fitted
on the odd-numbered images; **the numbers below are from the even-numbered images only**. Files:
`backend/sample_data/vision_v2_eval/*.json`.

**Object detection** (IoU 0.5; "identified" = High confidence + Needs review):

| Set (domain) | Images | Objects | AP50 | AP50-95 | Mask AP50 | Identified P / R | High-confidence P / R | Mean time |
|---|---|---|---|---|---|---|---|---|
| crack (roads / construction) | 19 | 41 | 0.030 | 0.027 | 0.030 | 0.50 / 0.024 | – / 0.00 | 1.7 s |
| garbage (waste) | 100 | 347 | 0.078 | 0.056 | no masks | 0.56 / 0.063 | 0.94 / 0.043 | 1.7 s |
| pothole (roads) | 5 | 5 | 0.000 | 0.000 | 0.000 | – / 0.00 | – / 0.00 | 1.8 s |

Garbage per class (AP50, identified recall): metal 0.35 / 0.39, plastic 0.022 / 0.023, paper 0.017 / 0.016,
organic 0 / 0 (7 objects), cardboard 0 / 0 (1 object).

What this means: when it does mark something as High confidence it is usually right (15 of 16 on garbage), but it
**misses almost everything**: recall is 0–6%, so an empty result does not mean there is no issue. Potholes were not
found at all (only 5 test images, so this is a very small sample). The pothole and crack test sets are small; treat
those numbers as rough.

The fitted threshold (`calibration.json`) is 0.20 for objects, fitted on 62 object predictions; damage had only 2
predictions in the fitting half, so the damage threshold stays at the default 0.35.

**Scene routing** (119 labelled real photos, `sample_data/real_images/`; correct when the primary domain is one the
photo's category may belong to):

| | Before (detection-led primary) | Now (CLIP scene-led primary) |
|---|---|---|
| Primary domain correct (top-1) | 43.7% | **66.4%** |
| Expected domain among those reported | 78.2% | 78.2% |

Per photo category, primary correct: garbage 16/16, open manhole 14/15, drainage 13/13, fallen tree 12/15,
road crack 10/16, streetlight 7/15, pothole 4/14 (9 routed to drainage), water leak 3/15 (10 routed to flooding).
The switch to scene-led routing was chosen on the even-numbered photos (65.0% vs 46.7%) and confirmed on the
odd-numbered ones (67.8% vs 40.7%) before the full run. The real photos were chosen to show their category clearly,
so routing on everyday photos is likely lower.

**Not measured** (no annotated test set): electricity, streetlight objects, drainage objects, water supply, trees,
public infrastructure, flooding, traffic, pollution. Field precision will come from officers' reviews
(`/api/vision/stats/`); none have been collected yet apart from one test review.

## Limits and what was not tested

- Zero-shot detection of civic damage is weak (numbers above). Trained per-domain models are the intended fix; none
  was trained here.
- 9 of the 12 domains have no object-level test set: electricity, streetlight, drainage, water supply, trees, public
  infrastructure, flooding, traffic, pollution. Their detection quality is unknown.
- The public test sets are close-ups (cracks) or single items on plain backgrounds (garbage); street photos are harder.
- CPU only: about 2 s per photo after the models are loaded; the first analysis after a restart also loads them.
- Not tested: GPU inference, RF-DETR, SAM 2.1 refinement, concurrent analyses under load, very large uploads beyond
  the 2048 px analysis size, non-English labels.
- Safety notes are wording rules, not hazard detection; a person must judge every alert.
