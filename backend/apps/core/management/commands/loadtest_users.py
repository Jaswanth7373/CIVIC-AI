"""Create (or remove) the accounts the Locust load test signs in with.

    python manage.py loadtest_users --count 200            # load1..load200@loadtest.invalid + loadadmin@...
    python manage.py loadtest_users --delete               # remove them (and their complaints) again

Password for all of them: LOADTEST_PASSWORD (default "Load#Test2026"). Never run against production data.
"""
import os

from django.core.management.base import BaseCommand

from apps.accounts.models import User

DOMAIN = "loadtest.invalid"


class Command(BaseCommand):
    help = "Create or delete load-test accounts."

    def add_arguments(self, parser):
        parser.add_argument("--count", type=int, default=200)
        parser.add_argument("--delete", action="store_true")

    def handle(self, *args, **options):
        accounts = User.objects.filter(email__endswith=f"@{DOMAIN}")
        if options["delete"]:
            deleted = accounts.delete()[0]
            self.stdout.write(f"Deleted {deleted} rows belonging to load-test accounts.")
            return
        password = os.environ.get("LOADTEST_PASSWORD", "Load#Test2026")
        existing = set(accounts.values_list("email", flat=True))
        created = 0
        wanted = [(f"load{i}@{DOMAIN}", User.Role.CITIZEN) for i in range(1, options["count"] + 1)]
        wanted.append((f"loadadmin@{DOMAIN}", User.Role.ADMIN))
        for email, role in wanted:
            if email not in existing:
                User.objects.create_user(email, password, first_name="Load", last_name="Test", role=role)
                created += 1
        self.stdout.write(f"{created} load-test accounts created ({len(wanted)} in total).")
