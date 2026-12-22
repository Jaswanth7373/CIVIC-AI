"""Background job of the Vision V2 engine (registered through settings.JOB_HANDLER_MODULES)."""
from apps.core.jobs import register

from .services import JOB_KIND, run_analysis


@register(JOB_KIND)
def analyze_photo(payload):
    return run_analysis(payload["analysis"])
