"""Export the learning loop's human labels (``AIFeedback``) for retraining, calibration or offline evaluation.

Each JSON line: complaint number, source (citizen / admin / triage), predicted and corrected category, the AI
confidence, model version, the photo path (relative to MEDIA_ROOT; photos are stored already redacted - faces
and plates blurred, EXIF removed), the description and the date. Prints the measured precision / recall
summary at the end.

    python scripts/export_ai_feedback.py --out feedback.jsonl [--source admin] [--days 90] [--corrections-only]
"""
import argparse
import json
import os
import sys
from datetime import timedelta
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", default="ai_feedback.jsonl", help="Output JSONL file")
    parser.add_argument("--source", choices=["citizen", "admin", "triage"])
    parser.add_argument("--days", type=int, help="Only labels from the last N days")
    parser.add_argument("--corrections-only", action="store_true", help="Skip rows where the AI was right")
    args = parser.parse_args(argv)

    import django

    django.setup()
    from django.db.models import F
    from django.utils import timezone

    from apps.complaints.services.feedback import feedback_metrics, feedback_queryset

    since = timezone.now() - timedelta(days=args.days) if args.days else None
    rows = feedback_queryset(source=args.source, since=since)
    if args.corrections_only:
        rows = rows.exclude(predicted_category=F("corrected_category"))
    count = 0
    with open(args.out, "w", encoding="utf-8") as out:
        for row in rows.select_related("complaint", "image").order_by("created_at").iterator():
            out.write(json.dumps({
                "complaint": row.complaint.complaint_number,
                "source": row.source,
                "predicted": row.predicted_category,
                "label": row.corrected_category,
                "confidence": row.predicted_confidence,
                "model_version": row.model_version,
                "image": row.image.image.name if row.image_id and row.image.image else None,
                "description": row.complaint.description,
                "created_at": row.created_at.isoformat(),
            }, ensure_ascii=False) + "\n")
            count += 1
    metrics = feedback_metrics(rows)
    print(f"Exported {count} labels to {args.out}")
    print(f"Accuracy {metrics['accuracy']}  macro P {metrics['macro_precision']}  R {metrics['macro_recall']}  "
          f"F1 {metrics['macro_f1']}  ({metrics['total']} labelled predictions)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
