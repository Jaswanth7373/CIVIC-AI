"""Export human severity labels (admin overrides) as a severity training file.

    python manage.py export_severity_labels                      # -> ml_models/severity/human_labels.csv
    python manage.py export_severity_labels --output other.csv

A complaint is exported when an administrator changed its severity through the AI-override service (an
``ai_overridden`` timeline event whose recorded changes include ``severity`` or ``severity_score``). The label is
the complaint's current severity; the features are rebuilt from the AI prediction stored *before* that override
(its ``raw_output`` keeps the vision / text / location outputs and the nearby counts), so the row shows what the
model saw and what the human decided. Read-only: nothing in the database changes. Only numeric features, the
category slug and the label are written - no description text, names or coordinates.
"""
from django.core.management.base import BaseCommand

from ai.severity.dataset import dataset_dir, make_row, write_rows
from apps.complaints.models import AIPrediction, Complaint, StatusHistory


class Command(BaseCommand):
    help = "Export admin severity overrides as labelled severity training data (read-only)."

    def add_arguments(self, parser):
        parser.add_argument("--output", default=None, help="CSV path (default ml_models/severity/human_labels.csv)")

    def handle(self, *args, **options):
        output = options["output"] or dataset_dir() / "human_labels.csv"
        events = (StatusHistory.objects.filter(event=StatusHistory.Event.AI_OVERRIDDEN)
                  .select_related("complaint", "complaint__category").order_by("complaint_id", "-timestamp"))
        rows, seen, skipped = [], set(), 0
        for event in events:
            changes = (event.metadata or {}).get("changes") or {}
            if event.complaint_id in seen or not ({"severity", "severity_score"} & set(changes)):
                continue
            complaint = event.complaint
            seen.add(complaint.pk)
            prediction = (AIPrediction.objects.filter(complaint=complaint, created_at__lte=event.timestamp)
                          .order_by("-created_at").first())
            if prediction is None or not complaint.severity or complaint.category_id is None:
                skipped += 1
                continue
            raw = prediction.raw_output or {}
            category = complaint.category
            rows.append(make_row(
                f"complaint-{complaint.pk}", "human_override", complaint.severity,
                category=category.slug,
                category_profile={"base_severity": category.base_severity,
                                  "public_safety_weight": category.public_safety_weight},
                vision=raw.get("vision"), text=raw.get("text"), location_risk=raw.get("location_risk"),
                nearby_count=raw.get("nearby_count") or 0, frequency_count=raw.get("frequency_count") or 0,
                duplicate_count=getattr(complaint, "duplicate_count", 0) or 0,
            ))
        write_rows(output, rows)
        total = Complaint.objects.count()
        self.stdout.write(f"Exported {len(rows)} human severity labels from {total} complaints -> {output}"
                          + (f" ({skipped} overrides skipped: no stored AI prediction)" if skipped else ""))
