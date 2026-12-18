"""Delete or redact personal data past its retention period (see apps.core.retention)."""
from django.core.management.base import BaseCommand

from apps.core.retention import apply_retention


class Command(BaseCommand):
    help = "Apply the data-retention policy (DPDP)."

    def add_arguments(self, parser):
        parser.add_argument("--dry-run", action="store_true", help="Only count what would be removed.")

    def handle(self, *args, **options):
        result = apply_retention(dry_run=options["dry_run"])
        verb = "would affect" if options["dry_run"] else "affected"
        for name, count in result.items():
            self.stdout.write(f"{name}: {verb} {count}")
