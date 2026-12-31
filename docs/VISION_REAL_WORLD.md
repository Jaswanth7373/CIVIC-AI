# Real-world photo analysis: how it works, what was measured, what is not verified

This document covers the "real-world ready" upgrade of the complaint photo pipeline: region-based multi-label
detection, the quality gate, calibration, the confidence gate, emergencies, integrity checks, privacy redaction
and the learning loop. The numbers below are **measured**. Where something could not be tested here, the
document says so.

## Switching it on

`VISION_MODE=production` in `backend/.env` uses this trained photo model while text, sentiment and the rest follow
`MODEL_MODE`. With `VISION_MODE` empty and `MODEL_MODE=demo`, photos go through hand-written OpenCV colour and texture
rules instead, which are right on only about a quarter of real photos and, for example, call garbage in a canal a water
leak. The photo model needs `requirements-ml.txt`, the CLIP weights (579 MB) and about 1 GB of free memory. Restart the
server after changing the setting.

## 1. Pipeline for one photo

1. **Quality gate** (`ai/vision/quality.py`). The gate checks resolution, blur, darkness, over-exposure and
   screenshots. A `retake` issue asks the citizen for a new photo, but the citizen may still submit. A complaint
   with a retake issue goes to human review and is never auto-routed. Dark photos are enhanced with CLAHE
   before analysis.
2. **Region analysis** (`ai/vision/regions.py`, only when `VISION_MODE` or `MODEL_MODE` is `production`). CLIP ViT-B/32 scores the full photo and
   9 overlapping tiles (3×3, half size). Each defect prompt is contrasted with its intact counterpart, for
   example *fallen pole* vs *intact pole* and *hanging wire* vs *normal overhead cables*. Because of this
   contrast, a normal pole next to a pothole is reported as a **context object** and never as an issue.
   Optional TTA uses a horizontal flip. A **trained check** (`ai/vision/region_check.py`) then decides whether a part of
   the photo that the sentences call damaged really is: it learned from photos of damage *and* of the same things in good
   order. Without it, clean asphalt was marked "cracked road surface" (see "Things in good order" in section 2).
   `VISION_REGION_CHECK=off` switches it off.
3. **Few-shot adapter** (`ai/vision/adapter.py`, production mode). Zero-shot CLIP only compares the photo with
   sentences. The adapter also compares it with **labelled example photos**: a logistic regression on the CLIP
   embeddings the region analysis already computes (full photo + mean of the tiles), trained by
   `scripts/train_vision_adapter.py` on the photos listed in `sample_data/training_photos.json` (see section 2). Final distribution = 0.6 × adapter + 0.4 × zero-shot
   (chosen by cross-validation on the training photos). When the two disagree on the top category, the photo goes
   to review and the report says which way each one pointed. `VISION_ADAPTER=off` switches it off. Admin-defined
   categories the adapter has not seen keep 30% of their zero-shot share.
4. **Calibration** (`ai/vision/calibration.py`). Temperature scaling is fitted on out-of-fold training predictions
   (`ml_models/vision/calibration.json`). It is not applied to the demo heuristics.
5. **Structured result** (`ai/vision/structured.py`). The result has these fields: `detections` (box,
   confidence, defect label, emergency flag), `scene_objects`, `primary_category`, `secondary_categories`,
   `is_emergency` + `safety_message` (with 112), `needs_review` + `review_reasons`, and `model_version`.
6. **Fusion and confidence gate** (`ai/multimodal/fusion.py`). The description wins when the photo's category
   has no defect region. A complaint is **auto-routed only if fused confidence ≥ 0.75 and margin ≥ 0.20**.
   Otherwise it waits in the admin triage queue (`GET /api/complaints/?routing=triage`). The thresholds are
   editable in the AI settings.
7. **Several photos** (`ai/pipeline.py`). A complaint can have up to 5 photos. The best usable photo decides
   the category. When another photo confidently shows a different issue, the conflict goes to review.

## 2. Measured accuracy

The data is 134 real, credited Wikimedia Commons photos in 8 classes. They are split deterministically, per
class sorted by name: even positions form the dev set (used for tuning and calibration) and odd positions form
the test set (64 images, never tuned on). Reports are in `backend/sample_data/vision_eval_real_*.json`.

| Model (test split, 64 real photos) | Accuracy | Macro F1 | ECE | Image-only auto-route precision / coverage |
|---|---|---|---|---|
| Demo heuristics (OpenCV) | 26.6 % | 0.199 | – | never auto-routes on the image alone |
| Legacy whole-image CLIP | 65.6 % | 0.641 | 0.165 | 0.83 / 56 % |
| clip-regions-1.1 | 73.4 % | 0.714 | 0.048 | 0.90 / 47 % |
| clip-regions-1.1 + adapter-1 (trained on 70 photos, 19 December 2026) | 92.2 % | 0.919 | 0.066 | 0.955 / 69 % |
| clip-regions-1.1 + adapter-2 (trained on 748 photos, 23 December 2026) | 89.1 % | 0.887 | 0.055 | 0.929 / 66 % |
| **clip-regions-1.1 + adapter-3 + region check (trained on 1047 photos, installed)** | **89.1 %** | **0.887** | **0.069** | **0.950 / 62 %** |

### Things in good order: adapter-3 and the region check (24 December 2026)

A citizen's photo of a perfectly good road got boxes "cracked or broken road surface 76 % / 60 %". The decision about the
whole photo was right ("other"), but the boxes came from the comparison with sentences, which had never been trained on what
is normal. 428 photos of things in good order were added for every category (clean and wet roads, closed covers, working
lights, healthy trees, tidy bins, clean drains, dry pipes and taps). Most train both the adapter and the new region check, the rest
test them.

Photos never used for training (wider set): 184 photos without a problem, 169 with one.

| Photos in good order that got a mark | Before | **Now** |
|---|---|---|
| Clean road (pothole / crack) | 45 % / 30 % | **0 % / 0 %** |
| Tidy bins and streets | 46 % | **0 %** |
| Working streetlights | 29 % | **0 %** |
| Healthy trees | 25 % | **0 %** |
| Pipes and taps | 75 % | **25 %** |
| Drains | 43 % | **29 %** |
| Closed manhole covers | 97 % | **50 %** |
| Any other scene | 73 % | **27 %** |
| **All** | **61 %** | **20 %** |
| Real problems that are marked | 87.2 % | **88.3 %** |

- **Still weak: closed manhole covers.** Half of them are still taken for open ones. The category the whole photo points to
  is always marked when the sentences agree, so that a real emergency is not hidden; a stricter version marked only 11 %
  of all photos in good order but missed a collapsed power pole in the golden set, so it was not kept.
- Some groups are small (4 trees, 7 streetlights, 7 drains, 8 pipes and taps, 11 bins), so 0 % does not mean "never".
- Category accuracy on the wider set, which now also contains the new photos in good order: adapter-2 81.3 %, adapter-3
  82.4 %. Recall for road cracks went from 0.80 to 0.85, garbage 0.80 to 0.84, drainage 0.88 to 0.81.
- The stricter and the final version were both compared on these test photos, so expect slightly worse on new photos.

### adapter-2: trained on more and more varied photos (23 December 2026)

The 64 test photos come from the same small collection as the 70 photos adapter-1 learned from, so 92.2 % was too
optimistic. On a second, wider test set of 233 photos from other photographers and countries (many from India), adapter-1
was right on only **60.5 %**, less than CLIP without any adapter. Adapter-2 is trained on 748 photos of all 9 categories
and tested on both sets; none of the test photos was used for fitting, model selection or calibration.

| Photos never used for training | CLIP, no adapter | adapter-1 | **adapter-2** |
|---|---|---|---|
| Original test set (64) | 73.4 % | 92.2 % | **89.1 %** (2 photos fewer; within chance) |
| Wider test set (233) | 64.4 % | 60.5 % | **81.1 %** |

| Recall on the wider set | adapter-1 | adapter-2 | test photos |
|---|---|---|---|
| pothole | 0.41 | 0.78 | 32 |
| road crack | 0.55 | 0.80 | 20 |
| garbage | 0.72 | 0.80 | 25 |
| drainage | 0.88 | 0.88 | 16 |
| water leak | 0.50 | 0.61 | 18 |
| open manhole | 0.70 | 0.96 | 27 |
| fallen tree | 1.00 | 0.95 | 20 |
| streetlight | 0.64 | 0.82 | 11 |
| other (no issue) | 0.47 | 0.77 | 64 |

- **Weakest category: water leak.** A street flooded by a burst pipe looks the same as a blocked drain; the
  description has to decide. Intact round covers and grates are still sometimes taken for open manholes.
- **Data.** `sample_data/training_photos.json` lists every photo with label, author and licence (Wikimedia Commons,
  Openverse, seven Hugging Face / Roboflow datasets). The pictures are not in git. Dataset uploaders do not always own
  the photos they publish under a free licence, so check the sources before redistributing any picture.
- **Labels** were set by Claude (an AI assistant) from contact sheets of all candidates; no person has checked them one
  by one. Part of the remaining error may be wrong labels, in the test set too.
- Photos by one photographer, and photos that look like the same scene, are never in both training and test.
- During development the test results were looked at a few times and the weighting of the original photos was added after
  the first trial, so expect slightly less than 81 % on new photos.
- Report: `backend/sample_data/vision_adapter_eval.json` (all numbers, and the list of mistakes).

### adapter-1

The adapter-1 row (19 December 2026, `vision_eval_real_adapter.json`; training report: git history of `vision_adapter_eval.json`) is
the full complaint pipeline on the same 64 test photos. Those photos were not used to fit the adapter, to choose
its settings (C = 2, blend 0.7, chosen by 5-fold cross-validation inside dev: 92.9%) or to fit its temperature
(fitted on out-of-fold dev predictions; T = 0.25, the lower end of the search range). Recall per class, before →
after: water leak 0.14 → 0.71, road crack 0.50 → 1.00, streetlight 0.57 → 0.86, pothole 0.71 → 0.86, fallen tree
0.71 → 0.86; garbage, drainage, open manhole and "other" stay at 1.00. The 5 remaining errors: 2 water leaks read as
drainage, a pothole as a road crack, a streetlight as "other", a fallen tree as a water leak. Calibration got
slightly worse (ECE 0.048 → 0.066). Caveats: 64 test photos is a small sample (one photo = 1.6 points); dev and test
come from the same Wikimedia Commons collection, so photos from a real city will likely score lower. The golden set
still passes 34 of 34 with the adapter.

- Latency of the region model on CPU is about 1.2–1.5 s per photo, plus about 35 s for the first (cold) model
  load. Warm the model up at start-up.
- Golden set (`backend/sample_data/golden/`, 13 scenario photos, `scripts/evaluate_golden.py`): 34 of 34
  expectations pass. Some of these photos were looked at while tuning, so treat the golden set as a
  **regression suite, not a held-out accuracy figure**.
- The demo heuristics are not accurate on real photos. In demo mode, every image-only decision is sent for
  human review.

## 3. Abuse, fraud and privacy

- **Integrity** (`apps/complaints/services/integrity.py`) flags:
  - a reused photo (perceptual hash; another citizen's photo more than 500 m away weighs more)
  - EXIF capture time much older than the incident
  - EXIF GPS more than 2 km from the pin
  - screenshots and irrelevant uploads

  Each flag lowers the citizen's **trust score**. Below 0.5, every complaint goes to triage, and the daily
  submission limit shrinks in proportion to the score (minimum 3 per day).
- **Privacy** (`apps/core/privacy.py`): faces (YuNet) and number plates (bands under YOLO-detected vehicles) are
  blurred in the stored photo, and EXIF (including GPS) is removed after the integrity facts are read.
  - **Limitation, measured:** a close-up two-wheeler plate was missed because the scene detector did not see
    the scooter. Expect some missed plates and occasional false-positive face blurs.
  - Redaction should not replace a human check where privacy is critical.

## 4. Learning loop

These events become `AIFeedback` rows (predicted vs human label):
- a citizen confirms or changes the suggested category
- an admin overrides the AI
- an admin releases a complaint from triage

- `GET /api/analytics/ai/feedback/` (admin) shows per-category precision, recall and F1 plus a confusion matrix.
- `python scripts/export_ai_feedback.py --out feedback.jsonl` exports the rows for retraining or recalibration.
- Retraining the adapter and the region check: `python scripts/collect_training_photos.py restore` downloads the training photos, then
  `python scripts/train_vision_adapter.py --no-save` measures and the same command without `--no-save` installs the
  result. To add photos, add rows to `sample_data/training_photos.json` and check the report before keeping the model.
  `collect_training_photos.py search --source fine` looks for things in good order; such rows have the label `other` and,
  in `like`, the category they could be mistaken for.
- `VISION_SHADOW=on` also runs the legacy whole-image model next to the live model and logs where they disagree.

## 5. Not verified here

- GPU inference, and any model larger than CLIP ViT-B/32: everything here was measured on CPU.
- Accuracy on a city's own photo stream. The test split is Commons photos. Collect feedback rows and re-measure.
- Redaction recall at scale. It was checked by eye on a handful of photos only.
