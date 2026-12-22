import json

from rest_framework import serializers

from ai.vision_v2 import taxonomy
from apps.core.fields import SafeImageField

from .models import VisionAnalysis, VisionObject

MAX_GROUND_TRUTH = 200


class VisionObjectSerializer(serializers.ModelSerializer):
    class Meta:
        model = VisionObject
        fields = ("object_id", "key", "domain", "kind", "label", "confidence", "cross_check", "status", "box",
                  "area_px", "area_ratio", "parent", "human_status", "human_key", "reviewed_at")


class VisionAnalysisListSerializer(serializers.ModelSerializer):
    complaint_number = serializers.CharField(source="complaint.complaint_number", default=None, read_only=True)
    created_by_name = serializers.SerializerMethodField()

    class Meta:
        model = VisionAnalysis
        fields = ("id", "status", "complaint", "complaint_number", "primary_domain", "object_count", "needs_review",
                  "urgent_inspection", "review_status", "requested_domains", "engine_version", "duration_ms",
                  "created_at", "finished_at", "created_by_name", "error")

    def get_created_by_name(self, obj):
        user = obj.created_by
        return (user.get_full_name() or user.email) if user else None


class VisionAnalysisSerializer(VisionAnalysisListSerializer):
    objects = VisionObjectSerializer(source="detected_objects", many=True, read_only=True)
    panel_names = serializers.SerializerMethodField()

    class Meta(VisionAnalysisListSerializer.Meta):
        fields = VisionAnalysisListSerializer.Meta.fields + (
            "report", "objects", "panel_names", "models_used", "reviewed_at", "review_note", "started_at")

    def get_panel_names(self, obj):
        order = ["original", "boxes", "segmentation", "damage", "ground_truth"]
        return [name for name in order if name in (obj.panels or {})]


def _ground_truth(value):
    """``[{key, box [x1, y1, x2, y2], polygon?}]`` in original-photo pixels (manual annotation)."""
    if value in (None, "", []):
        return None
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError as exc:
            raise serializers.ValidationError("Ground truth must be JSON.") from exc
    if not isinstance(value, list) or len(value) > MAX_GROUND_TRUTH:
        raise serializers.ValidationError(f"Ground truth must be a list of at most {MAX_GROUND_TRUTH} objects.")
    clean = []
    for item in value:
        if not isinstance(item, dict) or item.get("key") not in taxonomy.OBJECTS:
            raise serializers.ValidationError("Each ground-truth object needs a 'key' from the taxonomy.")
        box = item.get("box")
        if not (isinstance(box, list) and len(box) == 4 and all(isinstance(v, (int, float)) for v in box)
                and box[2] > box[0] and box[3] > box[1]):
            raise serializers.ValidationError("Each ground-truth object needs a 'box' [x1, y1, x2, y2].")
        polygon = item.get("polygon")
        if polygon is not None and not (isinstance(polygon, list) and len(polygon) >= 3 and all(
                isinstance(p, list) and len(p) == 2 for p in polygon)):
            raise serializers.ValidationError("A ground-truth 'polygon' is a list of [x, y] points.")
        clean.append({"key": item["key"], "box": [float(v) for v in box],
                      "polygon": [[float(x), float(y)] for x, y in polygon] if polygon else None})
    return clean


class VisionAnalysisCreateSerializer(serializers.Serializer):
    image = SafeImageField(required=False)
    complaint = serializers.IntegerField(required=False)
    domains = serializers.ListField(child=serializers.ChoiceField(choices=[d.key for d in taxonomy.DOMAINS]),
                                    required=False, allow_empty=True)
    ground_truth = serializers.JSONField(required=False)

    def to_internal_value(self, data):
        # multipart sends a list as repeated keys or one comma-separated value
        if hasattr(data, "getlist"):
            mutable = {key: data.get(key) for key in data}
            domains = data.getlist("domains")
            if len(domains) == 1 and "," in domains[0]:
                domains = [d.strip() for d in domains[0].split(",") if d.strip()]
            if domains:
                mutable["domains"] = domains
            elif "domains" in mutable:
                mutable.pop("domains")
            data = mutable
        return super().to_internal_value(data)

    def validate_ground_truth(self, value):
        return _ground_truth(value)

    def validate(self, attrs):
        if not attrs.get("image") and not attrs.get("complaint"):
            raise serializers.ValidationError("Upload a photo or choose a complaint.")
        if attrs.get("ground_truth") and not attrs.get("image"):
            raise serializers.ValidationError({"ground_truth": ["Ground truth can only be given with an uploaded photo."]})
        return attrs


class ObjectReviewSerializer(serializers.Serializer):
    object_id = serializers.CharField(max_length=8)
    status = serializers.ChoiceField(choices=["confirmed", "rejected", "relabelled", ""])
    key = serializers.ChoiceField(choices=list(taxonomy.OBJECTS), required=False, allow_blank=True)

    def validate(self, attrs):
        if attrs["status"] == "relabelled" and not attrs.get("key"):
            raise serializers.ValidationError({"key": ["Choose the correct label."]})
        return attrs


class ReviewSerializer(serializers.Serializer):
    objects = ObjectReviewSerializer(many=True, required=False)
    review_status = serializers.ChoiceField(choices=["verified", "corrected", "rejected", "pending"], required=False)
    note = serializers.CharField(max_length=2000, required=False, allow_blank=True)
