# Real-world photo analysis: how it works, what was measured, what is not verified

This document covers the "real-world ready" upgrade of the complaint photo pipeline: region-based multi-label
detection, the quality gate, calibration, the confidence gate, emergencies, integrity checks, privacy redaction
and the learning loop. The numbers below are **measured**. Where something could not be tested here, the
document says so.

## 1. Pipeline for one photo

1. **Quality gate** (`ai/vision/quality.py`). The gate checks resolution, blur, darkness, over-exposure and
   screenshots. A `retake` issue asks the citizen for a new photo, but the citizen may still submit. A complaint
   with a retake issue goes to human review and is never auto-routed. Dark photos are enhanced with CLAHE
   before analysis.
2. **Region analysis** (`ai/vision/regions.py`, production mode only). CLIP ViT-B/32 scores the full photo and
   9 overlapping tiles (3×3, half size). Each defect prompt is contrasted with its intact counterpart, for
   example *fallen pole* vs *intact pole* and *hanging wire* vs *normal overhead cables*. Because of this
   contrast, a normal pole next to a pothole is reported as a **context object** and never as an issue.
   Optional TTA uses a horizontal flip.
3. **Few-shot adapter** (`ai/vision/adapter.py`, production mode). Zero-shot CLIP only compares the photo with
   sentences. The adapter also compares it with **labelled example photos**: a logistic regression on the CLIP
   embeddings the region analysis already computes (full photo + mean of the tiles), trained by
   `scripts/train_vision_adapter.py` on the dev half only. Final distribution = 0.7 × adapter + 0.3 × zero-shot
   (both values chosen by cross-validation on dev). When the two disagree on the top category, the photo goes
   to review and the report says which way each one pointed. `VISION_ADAPTER=off` switches it off. Admin-defined
   categories the adapter has not seen keep 30% of their zero-shot share.
4. **Calibration** (`ai/vision/calibration.py`). Temperature scaling is fitted on the dev split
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
| **clip-regions-1.1 + adapter-1 (default when the adapter file is present)** | **92.2 %** | **0.919** | **0.066** | **0.955 / 69 %** |

The adapter row (19 December 2026, `vision_eval_real_adapter.json`; training report `vision_adapter_eval.json`) is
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
- Weakest class: **water leak** (recall 0.14 without the adapter, 0.71 with it). Leaks are confused with drainage.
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
- Retraining the adapter with more labelled photos: add them to a folder with a `manifest.json` in the same format as
  `sample_data/real_images`, then `python scripts/train_vision_adapter.py --images <folder>` (it fits on the dev half
  and reports on the test half; check the report before keeping the new `clip_adapter.json`).
- `VISION_SHADOW=on` also runs the legacy whole-image model next to the live model and logs where they disagree.

## 5. Not verified here

- GPU inference, and any model larger than CLIP ViT-B/32: everything here was measured on CPU.
- Accuracy on a city's own photo stream. The test split is Commons photos. Collect feedback rows and re-measure.
- Redaction recall at scale. It was checked by eye on a handful of photos only.
