"""Load-test data for the map: many synthetic complaints, created in bulk (no AI pipeline, no notifications).

Use it on a COPY of the database (docs/TESTING.md, "Working on a copy of the demo database"): the rows are real
complaints as far as every screen is concerned. They are easy to recognise and remove: numbers ``LOAD-000001``
..., titles start with ``[map load test]``, and they belong to the demo citizen.

    python manage.py seed_map_load --count 10000 --yes
    python manage.py seed_map_load --delete --yes

Points are spread around the configured city centre in a few dense neighbourhoods plus scattered noise, so
clustering, the heatmap and hotspots have something realistic to work on. Category, department, status,
priority, emergency flag and dates (last 90 days) are random but consistent with each other.
"""
import random
from datetime import timedelta
from decimal import Decimal

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from apps.complaints.models import Complaint, Level, Location
from apps.departments.models import CivicCategory

PREFIX = "LOAD-"
TITLE = "[map load test]"
BATCH = 1000
STATUSES = [("submitted", 8), ("assigned", 20), ("accepted", 8), ("in_progress", 22), ("resolved", 22),
            ("closed", 15), ("rejected", 5)]
LEVELS = [(Level.LOW, 30), (Level.MEDIUM, 40), (Level.HIGH, 22), (Level.CRITICAL, 8)]


def pick(rng, weighted):
    values, weights = zip(*weighted)
    return rng.choices(values, weights=weights, k=1)[0]


class Command(BaseCommand):
    help = "Create (or delete) synthetic complaints for map performance tests. Use a copy of the database."

    def add_arguments(self, parser):
        parser.add_argument("--count", type=int, default=10000)
        parser.add_argument("--delete", action="store_true", help="Delete the load-test complaints.")
        parser.add_argument("--seed", type=int, default=7, help="Random seed (same seed, same points).")
        parser.add_argument("--yes", action="store_true", help="Confirm: this writes to the configured database.")

    def handle(self, *args, **options):
        if not options["yes"]:
            raise CommandError("This writes to the configured database. Use a copy, then add --yes.")
        existing = Complaint.objects.filter(complaint_number__startswith=PREFIX)
        if options["delete"]:
            locations = list(existing.values_list("location_id", flat=True))
            count = existing.count()
            existing.delete()
            Location.objects.filter(pk__in=locations).delete()
            self.stdout.write(self.style.SUCCESS(f"Deleted {count} load-test complaints."))
            return
        count = max(1, min(int(options["count"]), 100000))
        citizen = (get_user_model().objects.filter(email="citizen@civicai.local").first()
                   or get_user_model().objects.filter(role="citizen").first())
        if citizen is None:
            raise CommandError("No citizen account to file the complaints under (run seed_demo first).")
        categories = list(CivicCategory.objects.select_related("department").all())
        if not categories:
            raise CommandError("No categories (run init_civicai first).")
        conf = getattr(settings, "CIVICAI", {}) or {}
        lat0, lng0 = float(conf.get("DEFAULT_LAT", 17.385)), float(conf.get("DEFAULT_LNG", 78.4867))
        rng = random.Random(options["seed"])
        centres = [(lat0 + rng.uniform(-0.09, 0.09), lng0 + rng.uniform(-0.09, 0.09), rng.uniform(0.004, 0.012))
                   for _ in range(14)]
        start = existing.count()
        now = timezone.now()
        made = 0
        while made < count:
            size = min(BATCH, count - made)
            locations, complaints = [], []
            for _ in range(size):
                if rng.random() < 0.8:
                    lat_c, lng_c, spread = rng.choice(centres)
                    lat, lng = rng.gauss(lat_c, spread), rng.gauss(lng_c, spread)
                else:
                    lat, lng = lat0 + rng.uniform(-0.15, 0.15), lng0 + rng.uniform(-0.15, 0.15)
                locations.append(Location(latitude=Decimal(f"{lat:.6f}"), longitude=Decimal(f"{lng:.6f}"),
                                          address="Synthetic map load-test point", city=conf.get("DEFAULT_CITY", "")))
            with transaction.atomic():
                Location.objects.bulk_create(locations)
                for index, location in enumerate(locations):
                    number = start + made + index + 1
                    category = rng.choice(categories)
                    level = pick(rng, LEVELS)
                    state = pick(rng, STATUSES)
                    created = now - timedelta(minutes=rng.randint(0, 90 * 24 * 60))
                    done = state in ("resolved", "closed")
                    complaints.append(Complaint(
                        complaint_number=f"{PREFIX}{number:06d}", citizen=citizen,
                        title=f"{TITLE} {category.name} #{number}",
                        description="Synthetic complaint created by seed_map_load for map performance tests.",
                        category=category, reported_category=category,
                        department=category.department,
                        status=state, severity=level, priority_level=level,
                        severity_score=rng.randint(10, 95), priority_score=rng.randint(10, 95),
                        location=location, created_at=created, incident_at=created,
                        sla_due_at=created + timedelta(hours=rng.choice((24, 48, 72, 120))),
                        resolved_at=created + timedelta(hours=rng.randint(4, 200)) if done else None,
                        is_emergency=level == Level.CRITICAL and rng.random() < 0.25,
                    ))
                Complaint.objects.bulk_create(complaints)
            made += size
            self.stdout.write(f"  {made} / {count}")
        self.stdout.write(self.style.SUCCESS(f"Created {count} load-test complaints ({PREFIX}...)."))
