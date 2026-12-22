"""Download the Vision V2 detector and build its vocabulary embeddings (run once, and after taxonomy changes).

    python manage.py vision_v2_setup            # yoloe-26s-seg.pt (~31 MB) + text encoder (~242 MB, setup only)
    python manage.py vision_v2_setup --check    # report what is installed, download nothing
"""
from django.core.management.base import BaseCommand, CommandError

from ai.vision_v2 import describe, detectors


class Command(BaseCommand):
    help = "Download the Vision V2 open-vocabulary detector and build the vocabulary embeddings."

    def add_arguments(self, parser):
        parser.add_argument("--check", action="store_true", help="Only report the current state.")

    def handle(self, *args, **options):
        status, detail = detectors.open_vocab_status()
        if options["check"]:
            self.stdout.write(f"Open-vocabulary detector: {status} - {detail}")
            info = describe()
            self.stdout.write(f"Trained domain models: {info['domain_models'] or 'none'}")
            self.stdout.write(f"Thresholds calibrated: {info['thresholds']['calibrated']}")
            return
        if status == "ready":
            self.stdout.write(self.style.SUCCESS(f"Already set up: {detail}"))
            return
        try:
            result = detectors.build_embeddings(log=self.stdout.write)
        except Exception as exc:
            raise CommandError(f"Setup failed: {exc}") from exc
        self.stdout.write(self.style.SUCCESS(
            f"Built embeddings for {result['phrasings']} phrasings ({result['objects']} objects): {result['file']}"))
