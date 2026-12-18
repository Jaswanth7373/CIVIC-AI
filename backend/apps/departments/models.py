"""Municipal departments and the configurable civic issue categories.

``CivicCategory`` is data, not code: admins can add new categories (with
keywords / vision labels / routing) from the admin panel and the AI engine
picks them up without code changes.  ``CivicCategory.department`` IS the
department routing table (category -> department), with an optional
secondary department used as a fallback (e.g. Open Manhole -> Roads / Drainage).
"""
from django.conf import settings
from django.db import models


class Department(models.Model):
    name = models.CharField(max_length=120, unique=True)
    code = models.CharField(max_length=20, unique=True, help_text="Short code, e.g. ROADS")
    description = models.TextField(blank=True)
    email = models.EmailField(blank=True)
    phone = models.CharField(max_length=20, blank=True)
    head_name = models.CharField(max_length=120, blank=True)
    head = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="headed_departments",
        help_text="Department head: receives emergency alerts and the last escalation step",
    )
    icon = models.CharField(max_length=50, default="building-2", help_text="lucide icon name (kebab-case)")
    color = models.CharField(max_length=7, default="#0B6E4F", help_text="Hex colour used in charts / badges")
    sla_hours = models.PositiveIntegerField(default=72, help_text="Target resolution time in hours")
    is_active = models.BooleanField(default=True, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return self.name


class CivicCategory(models.Model):
    name = models.CharField(max_length=100, unique=True)
    slug = models.SlugField(max_length=60, unique=True, help_text="Machine name used by the AI engine")
    description = models.TextField(blank=True)
    icon = models.CharField(max_length=50, default="circle-alert", help_text="lucide icon name (kebab-case)")
    color = models.CharField(max_length=7, default="#64748B")
    department = models.ForeignKey(
        Department, on_delete=models.SET_NULL, null=True, blank=True, related_name="categories",
        help_text="Primary routing department",
    )
    secondary_department = models.ForeignKey(
        Department, on_delete=models.SET_NULL, null=True, blank=True, related_name="secondary_categories",
        help_text="Fallback department (used when the primary has no available officer)",
    )
    keywords = models.JSONField(default=list, blank=True, help_text="Text keywords that indicate this category")
    vision_labels = models.JSONField(
        default=list, blank=True, help_text="Detector class names (YOLO/CLIP labels) that map to this category"
    )
    base_severity = models.PositiveSmallIntegerField(default=50, help_text="Inherent severity of the issue type, 0-100")
    public_safety_weight = models.FloatField(default=0.5, help_text="Inherent public-safety hazard, 0-1")
    sla_hours = models.PositiveIntegerField(null=True, blank=True, help_text="Overrides the department SLA")
    is_active = models.BooleanField(default=True, db_index=True)
    sort_order = models.PositiveSmallIntegerField(default=100)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["sort_order", "name"]
        verbose_name = "civic category"
        verbose_name_plural = "civic categories"

    def __str__(self):
        return self.name

    @property
    def effective_sla_hours(self):
        if self.sla_hours:
            return self.sla_hours
        if self.department_id and self.department:
            return self.department.sla_hours
        return 72

    def to_engine_dict(self):
        """Plain-dict representation consumed by the framework-independent ``ai`` package."""
        return {
            "id": self.id,
            "slug": self.slug,
            "name": self.name,
            "keywords": list(self.keywords or []),
            "vision_labels": list(self.vision_labels or []),
            "base_severity": int(self.base_severity),
            "public_safety_weight": float(self.public_safety_weight),
            "department_id": self.department_id,
            "secondary_department_id": self.secondary_department_id,
            "description": self.description,
        }


class Jurisdiction(models.Model):
    """A ward / zone / circle boundary as GeoJSON (Polygon or MultiPolygon, [lng, lat] order).

    Complaints are tagged with the smallest active jurisdiction containing their pin, and
    :class:`JurisdictionRoute` rows can send a category to a different department inside that jurisdiction
    (e.g. one zone's roads are maintained by a separate division). Import boundaries with
    ``python manage.py import_jurisdictions wards.geojson``.
    """

    class Kind(models.TextChoices):
        WARD = "ward", "Ward"
        ZONE = "zone", "Zone"
        CIRCLE = "circle", "Circle"

    name = models.CharField(max_length=120)
    code = models.CharField(max_length=40, unique=True)
    kind = models.CharField(max_length=10, choices=Kind.choices, default=Kind.WARD)
    geometry = models.JSONField(help_text="GeoJSON Polygon / MultiPolygon geometry")
    # Bounding box, filled on save: a cheap database pre-filter before the exact point-in-polygon test.
    min_lat = models.FloatField(default=0, db_index=True)
    max_lat = models.FloatField(default=0)
    min_lng = models.FloatField(default=0)
    max_lng = models.FloatField(default=0)
    area = models.FloatField(default=0, help_text="Planar area in squared degrees (smallest match wins)")
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["kind", "name"]

    def __str__(self):
        return f"{self.get_kind_display()} {self.name}"

    def save(self, *args, **kwargs):
        from .geo import bbox, planar_area

        self.min_lng, self.min_lat, self.max_lng, self.max_lat = bbox(self.geometry)
        self.area = planar_area(self.geometry)
        super().save(*args, **kwargs)


class JurisdictionRoute(models.Model):
    """Inside ``jurisdiction``, complaints of ``category`` go to ``department`` (overrides the city-wide table)."""

    jurisdiction = models.ForeignKey(Jurisdiction, on_delete=models.CASCADE, related_name="routes")
    category = models.ForeignKey(CivicCategory, on_delete=models.CASCADE, related_name="jurisdiction_routes")
    department = models.ForeignKey(Department, on_delete=models.CASCADE, related_name="jurisdiction_routes")

    class Meta:
        constraints = [models.UniqueConstraint(fields=["jurisdiction", "category"], name="uniq_jurisdiction_route")]

    def __str__(self):
        return f"{self.jurisdiction.code}: {self.category.slug} -> {self.department.code}"
