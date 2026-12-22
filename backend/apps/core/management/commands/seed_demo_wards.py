"""Create demo ward boundaries for the map's ward layer: a 3 x 3 grid of square zones around the city centre.

These are NOT real municipal wards - they are named "Demo zone 1" ... "Demo zone 9" (codes DEMO-1 ... DEMO-9) so
nobody mistakes them for official boundaries. Import real wards with ``import_jurisdictions`` or draw them in
Admin -> Settings -> Wards and zones.

    python manage.py seed_demo_wards            # create (or redraw) the nine demo zones
    python manage.py seed_demo_wards --tag      # also tag existing complaints with the zone they fall in
    python manage.py seed_demo_wards --delete   # remove the demo zones again
"""
from django.conf import settings
from django.core.management.base import BaseCommand

from apps.complaints.models import Complaint
from apps.departments.geo import find_jurisdiction
from apps.departments.models import Jurisdiction

PREFIX = "DEMO-"
CELL_DEGREES = 0.06  # about 6.6 km


class Command(BaseCommand):
    help = "Create nine clearly labelled demo zones (not real wards) around the configured city centre."

    def add_arguments(self, parser):
        parser.add_argument("--delete", action="store_true", help="Remove the demo zones.")
        parser.add_argument("--tag", action="store_true", help="Tag complaints with the demo zone they fall in.")

    def handle(self, *args, **options):
        demo = Jurisdiction.objects.filter(code__startswith=PREFIX)
        if options["delete"]:
            count = demo.count()
            demo.delete()
            self.stdout.write(self.style.SUCCESS(f"Removed {count} demo zones."))
            return
        conf = getattr(settings, "CIVICAI", {}) or {}
        lat0, lng0 = float(conf.get("DEFAULT_LAT", 17.385)), float(conf.get("DEFAULT_LNG", 78.4867))
        number = 0
        for row in (1, 0, -1):
            for col in (-1, 0, 1):
                number += 1
                south = lat0 + (row - 0.5) * CELL_DEGREES
                west = lng0 + (col - 0.5) * CELL_DEGREES
                north, east = south + CELL_DEGREES, west + CELL_DEGREES
                ring = [[round(west, 6), round(south, 6)], [round(east, 6), round(south, 6)],
                        [round(east, 6), round(north, 6)], [round(west, 6), round(north, 6)],
                        [round(west, 6), round(south, 6)]]
                Jurisdiction.objects.update_or_create(code=f"{PREFIX}{number}", defaults={
                    "name": f"Demo zone {number}", "kind": Jurisdiction.Kind.ZONE, "is_active": True,
                    "geometry": {"type": "Polygon", "coordinates": [ring]},
                })
        self.stdout.write(self.style.SUCCESS("Created 9 demo zones (DEMO-1 ... DEMO-9)."))
        if options["tag"]:
            tagged = 0
            for complaint in Complaint.objects.filter(jurisdiction__isnull=True).select_related("location").iterator():
                found = find_jurisdiction(float(complaint.location.latitude), float(complaint.location.longitude))
                if found is not None:
                    Complaint.objects.filter(pk=complaint.pk).update(jurisdiction=found)
                    tagged += 1
            self.stdout.write(f"Tagged {tagged} complaints with their demo zone.")
