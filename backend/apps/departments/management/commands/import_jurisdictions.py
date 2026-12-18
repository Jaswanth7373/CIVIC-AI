"""``python manage.py import_jurisdictions wards.geojson [--kind ward] [--name-prop name] [--code-prop code]``

Imports (or updates, matched by code) ward / zone boundaries from a GeoJSON FeatureCollection. Features without
a Polygon / MultiPolygon geometry are skipped and reported. ``--deactivate-missing`` turns off jurisdictions of
the same kind that are not in the file.
"""
import json

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.departments.models import Jurisdiction


class Command(BaseCommand):
    help = "Import ward / zone boundaries from a GeoJSON FeatureCollection."

    def add_arguments(self, parser):
        parser.add_argument("path")
        parser.add_argument("--kind", default="ward", choices=Jurisdiction.Kind.values)
        parser.add_argument("--name-prop", default="name")
        parser.add_argument("--code-prop", default="code")
        parser.add_argument("--deactivate-missing", action="store_true")

    def handle(self, path, kind, name_prop, code_prop, deactivate_missing, **options):
        try:
            with open(path, encoding="utf-8") as handle:
                data = json.load(handle)
        except (OSError, ValueError) as exc:
            raise CommandError(f"Cannot read {path}: {exc}") from exc
        features = data.get("features") if isinstance(data, dict) else None
        if not isinstance(features, list):
            raise CommandError("Expected a GeoJSON FeatureCollection.")
        created = updated = skipped = 0
        seen = []
        with transaction.atomic():
            for index, feature in enumerate(features, start=1):
                props = feature.get("properties") or {}
                geometry = feature.get("geometry") or {}
                code = str(props.get(code_prop) or props.get(name_prop) or "").strip()[:40]
                name = str(props.get(name_prop) or code).strip()[:120]
                if not code or geometry.get("type") not in ("Polygon", "MultiPolygon"):
                    skipped += 1
                    self.stderr.write(f"Feature {index}: skipped (no {code_prop} / polygon geometry)")
                    continue
                try:
                    _, was_created = Jurisdiction.objects.update_or_create(
                        code=code, defaults={"name": name, "kind": kind, "geometry": geometry, "is_active": True})
                except (ValueError, TypeError, IndexError) as exc:
                    skipped += 1
                    self.stderr.write(f"Feature {index} ({code}): invalid geometry - {exc}")
                    continue
                seen.append(code)
                created += was_created
                updated += not was_created
            deactivated = 0
            if deactivate_missing:
                deactivated = Jurisdiction.objects.filter(kind=kind).exclude(code__in=seen).update(is_active=False)
        self.stdout.write(f"Jurisdictions: {created} created, {updated} updated, {skipped} skipped, "
                          f"{deactivated} deactivated.")
