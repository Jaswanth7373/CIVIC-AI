"""Stored Vision V2 analyses (docs/VISION_V2.md, "Storage").

``VisionAnalysis`` keeps one run of the engine on one photo: the photo (or a link to the complaint whose photo it
is), the full report (JSON), the annotated panels (files), the model versions and the human verification.
``VisionObject`` is one row per detected object, so object-level history, reviews and statistics can be queried
without parsing reports.
"""
from django.conf import settings
from django.db import models


class VisionAnalysis(models.Model):
    class Status(models.TextChoices):
        QUEUED = "queued", "Queued"
        RUNNING = "running", "Running"
        DONE = "done", "Done"
        FAILED = "failed", "Failed"

    class Review(models.TextChoices):
        PENDING = "pending", "Not reviewed"
        VERIFIED = "verified", "Verified"
        CORRECTED = "corrected", "Corrected"
        REJECTED = "rejected", "Rejected"

    complaint = models.ForeignKey("complaints.Complaint", on_delete=models.CASCADE, null=True, blank=True,
                                  related_name="vision_analyses")
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
                                   related_name="+")
    image = models.ImageField(upload_to="vision/originals/%Y/%m/", null=True, blank=True)
    requested_domains = models.JSONField(default=list, blank=True)
    ground_truth = models.JSONField(null=True, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.QUEUED, db_index=True)
    error = models.TextField(blank=True)
    report = models.JSONField(null=True, blank=True)
    panels = models.JSONField(default=dict, blank=True)  # {panel name: storage path}
    primary_domain = models.CharField(max_length=32, blank=True, db_index=True)
    object_count = models.PositiveIntegerField(default=0)
    needs_review = models.BooleanField(default=False)
    urgent_inspection = models.BooleanField(default=False)
    engine_version = models.CharField(max_length=40, blank=True)
    models_used = models.JSONField(default=dict, blank=True)
    duration_ms = models.PositiveIntegerField(null=True, blank=True)
    review_status = models.CharField(max_length=10, choices=Review.choices, default=Review.PENDING, db_index=True)
    reviewed_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
                                    related_name="+")
    reviewed_at = models.DateTimeField(null=True, blank=True)
    review_note = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    started_at = models.DateTimeField(null=True, blank=True)
    finished_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]
        verbose_name = "vision analysis"
        verbose_name_plural = "vision analyses"

    def __str__(self):
        return f"Vision analysis #{self.pk} ({self.status})"

    @property
    def photo(self):
        """The analysed photo: the upload, or the complaint's photo."""
        if self.image:
            return self.image
        if self.complaint_id:
            image = self.complaint.primary_image
            return image.image if image is not None else None
        return None


class VisionObject(models.Model):
    class HumanStatus(models.TextChoices):
        NONE = "", "Not reviewed"
        CONFIRMED = "confirmed", "Confirmed"
        REJECTED = "rejected", "Rejected"
        RELABELLED = "relabelled", "Relabelled"

    analysis = models.ForeignKey(VisionAnalysis, on_delete=models.CASCADE, related_name="detected_objects")
    object_id = models.CharField(max_length=8)
    key = models.CharField(max_length=64, db_index=True)
    domain = models.CharField(max_length=32, db_index=True)
    kind = models.CharField(max_length=8)
    label = models.CharField(max_length=80)
    confidence = models.FloatField()
    cross_check = models.FloatField(null=True, blank=True)
    status = models.CharField(max_length=16, db_index=True)
    box = models.JSONField()
    polygon = models.JSONField(null=True, blank=True)
    area_px = models.PositiveIntegerField(default=0)
    area_ratio = models.FloatField(default=0)
    parent = models.CharField(max_length=8, blank=True)
    human_status = models.CharField(max_length=10, choices=HumanStatus.choices, blank=True, default="")
    human_key = models.CharField(max_length=64, blank=True)
    reviewed_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
                                    related_name="+")
    reviewed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["analysis_id", "id"]
        constraints = [models.UniqueConstraint(fields=["analysis", "object_id"], name="vision_object_unique_id")]

    def __str__(self):
        return f"{self.object_id} {self.label}"
