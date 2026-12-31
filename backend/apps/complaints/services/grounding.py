"""Grounding DINO on a complaint's photo (``ai/vision/grounding.py``), after the complaint's own analysis.

The detector takes seconds on a CPU, so it is a background job (``complaint.ground``): the citizen never waits for it.
It adds to the stored prediction and changes no decision:

* ``detected_objects`` / ``bounding_boxes``: the exact box of the reported issue replaces the approximate region;
* ``analysis_report["grounding"]``: which things named in the description were found in the photo.

Category, severity, priority and department stay exactly as they were.
"""
from django.db import transaction

from ai.vision import grounding as engine

from .helpers import json_safe, stored_image_input

JOB_KIND = "complaint.ground"


def queue_grounding(complaint):
    """Queue the job for the latest prediction of a complaint with a photo (None when there is nothing to do)."""
    if engine.unavailable_reason() or complaint.primary_image is None:
        return None
    prediction = complaint.predictions.first()
    if prediction is None:
        return None
    from apps.core.jobs import enqueue

    return enqueue(JOB_KIND, {"prediction": prediction.pk}, max_attempts=2)


def ground_prediction(prediction_id):
    from ai.vision.preprocessing import load_image

    from ..models import AIPrediction

    prediction = (AIPrediction.objects.select_related("complaint", "final_category").filter(pk=prediction_id).first())
    if prediction is None:
        return {"skipped": "prediction deleted"}
    if (prediction.analysis_report or {}).get("grounding"):
        return {"skipped": "already done"}
    complaint, photo = prediction.complaint, prediction.complaint.primary_image
    source = stored_image_input(photo.image) if photo is not None else None
    if source is None:
        return {"skipped": "no readable photo"}
    category = prediction.final_category_slug
    result = engine.ground(load_image(source), category=category, text=complaint.description,
                           category_name=prediction.final_category.name if prediction.final_category else "")
    if result["status"] != "ok":
        return {"skipped": result["reason"]}

    with transaction.atomic():   # only these three columns, on a fresh copy of the row
        row = AIPrediction.objects.select_for_update().get(pk=prediction_id)
        analysed_by = ((row.raw_output or {}).get("vision") or {}).get("model_name")
        objects = engine.exact_objects(row.detected_objects, result, category, trained=analysed_by == "yolo")
        row.detected_objects = json_safe(objects)
        row.bounding_boxes = json_safe([o["box"] for o in objects if o.get("box")])
        row.analysis_report = {**(row.analysis_report or {}), "grounding": json_safe({
            "model_version": result["model_version"], "located": any(o["source"] == "category" for o in result["objects"]),
            "objects": result["objects"], "mentioned": result["mentioned"],
            "processing_time_ms": result["processing_time_ms"]})}
        row.save(update_fields=["detected_objects", "bounding_boxes", "analysis_report"])
    return {"prediction": prediction_id, "objects": len(result["objects"]), "ms": result["processing_time_ms"]}
