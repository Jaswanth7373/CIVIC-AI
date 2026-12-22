from django.contrib import admin

from .models import VisionAnalysis, VisionObject


class VisionObjectInline(admin.TabularInline):
    model = VisionObject
    extra = 0
    fields = ("object_id", "label", "status", "confidence", "cross_check", "human_status", "human_key")
    readonly_fields = ("object_id", "label", "status", "confidence", "cross_check")


@admin.register(VisionAnalysis)
class VisionAnalysisAdmin(admin.ModelAdmin):
    list_display = ("id", "status", "primary_domain", "object_count", "needs_review", "urgent_inspection",
                    "review_status", "complaint", "created_at")
    list_filter = ("status", "primary_domain", "review_status", "needs_review", "urgent_inspection")
    raw_id_fields = ("complaint", "created_by", "reviewed_by")
    readonly_fields = ("report", "panels", "models_used")
    inlines = [VisionObjectInline]
