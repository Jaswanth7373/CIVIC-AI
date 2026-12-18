"""Verify the tamper-evident audit chain; exits 1 when it is broken (usable from cron or CI).

    python manage.py verify_audit_chain
    python manage.py verify_audit_chain --reseal "reason"   # after a sanctioned purge; the reseal is audited
"""
from django.core.management.base import BaseCommand, CommandError

from apps.audit.chain import reseal_chain, verify_chain


class Command(BaseCommand):
    help = "Verify the audit log hash chain."

    def add_arguments(self, parser):
        parser.add_argument("--reseal", metavar="REASON", help="Re-link the chain from the first break (audited).")

    def handle(self, *args, **options):
        result = reseal_chain(options["reseal"]) if options.get("reseal") else verify_chain()
        if result["ok"]:
            self.stdout.write(self.style.SUCCESS(f"Audit chain intact ({result['checked']} entries)."))
            return
        raise CommandError(f"Audit chain broken at entry {result['broken_at']}: {result['reason']} "
                           f"({result['checked']} entries verified before it).")
