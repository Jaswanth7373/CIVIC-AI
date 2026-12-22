"""CivicAI Vision Intelligence Engine V2 - multi-domain civic object and damage analysis (docs/VISION_V2.md).

Runs next to ``ai.vision`` (V1), whose contract and behaviour are unchanged. Public API:

    analyze(image, *, domains=None, ground_truth=None, tiled=None, render=True) -> {"report", "panels"}
    available() -> (bool, reason)          cheap check, no model loading
    describe() -> dict                     models, thresholds, taxonomy size
    taxonomy.summary() -> list[dict]       the 12 domains with their objects and damage types
"""
from . import taxonomy  # noqa: F401
from .engine import ENGINE_VERSION, analyze, available, describe  # noqa: F401
