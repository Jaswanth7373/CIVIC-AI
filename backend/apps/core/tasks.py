"""Celery entry point of the database job queue (only used with ``USE_CELERY=True``)."""
from celery import shared_task


@shared_task(name="apps.core.tasks.run_job")
def run_job(job_id):
    """Claim and run one queued job; a job another worker already claimed is skipped."""
    from .jobs import _import_handlers, claim, execute

    _import_handlers()
    job = claim(job_id)
    return execute(job) if job is not None else "skipped"
