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
3. **Calibration** (`ai/vision/calibration.py`). Temperature scaling is fitted on the dev split
   (`ml_models/vision/calibration.json`). It is not applied to the demo heuristics.
4. **Structured result** (`ai/vision/structured.py`). The result has these fields: `detections` (box,
   confidence, defect label, emergency flag), `scene_objects`, `primary_category`, `secondary_categories`,
   `is_emergency` + `safety_message` (with 112), `needs_review` + `review_reasons`, and `model_version`.
5. **Fusion and confidence gate** (`ai/multimodal/fusion.py`). The description wins when the photo's category
   has no defect region. A complaint is **auto-routed only if fused confidence ≥ 0.75 and margin ≥ 0.20**.
   Otherwise it waits in the admin triage queue (`GET /api/complaints/?routing=triage`). The thresholds are
   editable in the AI settings.
6. **Several photos** (`ai/pipeline.py`). A complaint can have up to 5 photos. The best usable photo decides
   the category. When another photo confidently shows a different issue, the conflict goes to review.

## 2. Measured accuracy

The data is 134 real, credited Wikimedia Commons photos in 8 classes. They are split deterministically, per
class sorted by name: even positions form the dev set (used for tuning and calibration) and odd positions form
the test set (64 images, never tuned on). Reports are in `backend/sample_data/vision_eval_real_*.json`.

| Model (test split, 64 real photos) | Accuracy | Macro F1 | ECE | Image-only auto-route precision / coverage |
|---|---|---|---|---|
| Demo heuristics (OpenCV) | 26.6 % | 0.199 | – | never auto-routes on the image alone |
| Legacy whole-image CLIP | 65.6 % | 0.641 | 0.165 | 0.83 / 56 % |
| **clip-regions-1.1 (new default)** | **73.4 %** | **0.714** | **0.048** | **0.90 / 47 %** |

- Latency of the region model on CPU is about 1.2–1.5 s per photo, plus about 35 s for the first (cold) model
  load. Warm the model up at start-up.
- Weakest class: **water leak** (recall 0.14). Leaks are confused with drainage.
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
- `VISION_SHADOW=on` also runs the legacy whole-image model next to the live model and logs where they disagree.

## 5. Not verified here

- GPU inference, and any model larger than CLIP ViT-B/32: everything here was measured on CPU.
- Accuracy on a city's own photo stream. The test split is Commons photos. Collect feedback rows and re-measure.
- Redaction recall at scale. It was checked by eye on a handful of photos only.
