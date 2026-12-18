"""Database-backed background job queue with retries, a dead-letter state and a circuit breaker.

Why not only Celery: Celery needs Redis/RabbitMQ and does not officially support Windows, which must remain a
supported development platform. This queue needs nothing but the database:

* :func:`enqueue` stores a :class:`~apps.core.models.Job` and wakes a worker.
* Workers - a daemon thread inside the web process (``JOB_WORKER=thread``, the default), a separate process
  (``python manage.py run_worker``, ``JOB_WORKER=external``) or Celery (``USE_CELERY=True``: each job is also
  sent to the ``apps.core.tasks.run_job`` task) - claim jobs with a conditional UPDATE, so two workers never run
  the same job (portable: no ``SELECT ... SKIP LOCKED`` needed).
* A failing handler is retried with exponential backoff (``JOB_RETRY_BASE_SECONDS`` × 2^attempt, capped); after
  ``max_attempts`` the job is *dead* (dead-letter): kept with its last error, admins are notified, and
  ``POST /api/system/jobs/{id}/retry/`` re-queues it.
* A job whose worker died (``running`` for longer than ``JOB_STALE_SECONDS``) is re-queued.
* :class:`CircuitBreaker`: after ``threshold`` consecutive failures of a kind the breaker opens and jobs of that
  kind are deferred (not failed) for ``cooldown`` seconds, so an engine outage does not burn every job's retries.

Handlers: ``register(kind)(function(payload) -> dict)``; raising :class:`Retry` asks for a retry without
counting it as a breaker failure.
"""
import logging
import os
import socket
import threading
import time
from datetime import timedelta

from django.conf import settings
from django.db import close_old_connections, transaction
from django.utils import timezone

logger = logging.getLogger("apps.core.jobs")

_HANDLERS = {}
_worker_lock = threading.Lock()
_worker_thread = None
_wake = threading.Event()
WORKER_ID = f"{socket.gethostname()}:{os.getpid()}"


class Retry(Exception):
    """Raised by a handler to ask for a later retry (e.g. the analysis engine fell back / is warming up)."""


def register(kind):
    def decorator(func):
        _HANDLERS[kind] = func
        return func
    return decorator


def _setting(name, default):
    return getattr(settings, name, default)


# ------------------------------------------------------------------------------------------------ breaker
class CircuitBreaker:
    """Per-kind breaker: closed -> open after ``threshold`` consecutive failures -> half-open after ``cooldown``
    seconds (one trial job) -> closed on success / open again on failure. In-process state (each worker
    process protects itself)."""

    def __init__(self, threshold=3, cooldown=60.0, clock=time.monotonic):
        self.threshold, self.cooldown, self.clock = threshold, cooldown, clock
        self._failures = {}
        self._opened = {}
        self._lock = threading.Lock()

    def allow(self, kind):
        with self._lock:
            opened = self._opened.get(kind)
            if opened is None:
                return True
            if self.clock() - opened >= self.cooldown:
                self._opened[kind] = self.clock()   # half-open: let exactly one trial through per cooldown
                return True
            return False

    def state(self, kind):
        with self._lock:
            opened = self._opened.get(kind)
            if opened is None:
                return "closed"
            return "half-open" if self.clock() - opened >= self.cooldown else "open"

    def success(self, kind):
        with self._lock:
            self._failures.pop(kind, None)
            self._opened.pop(kind, None)

    def failure(self, kind):
        with self._lock:
            count = self._failures.get(kind, 0) + 1
            self._failures[kind] = count
            if count >= self.threshold:
                self._opened[kind] = self.clock()
                logger.warning("Circuit breaker for %s jobs is open after %d failures", kind, count)


breaker = CircuitBreaker(threshold=int(os.environ.get("JOB_BREAKER_THRESHOLD", 3)),
                         cooldown=float(os.environ.get("JOB_BREAKER_COOLDOWN_SECONDS", 60)))


# ------------------------------------------------------------------------------------------------ queue
def enqueue(kind, payload=None, *, max_attempts=None, delay=0):
    """Store a job and wake a worker after the surrounding transaction commits. Returns the Job."""
    from .models import Job

    job = Job.objects.create(kind=kind, payload=payload or {},
                             max_attempts=max_attempts or int(_setting("JOB_MAX_ATTEMPTS", 4)),
                             run_after=timezone.now() + timedelta(seconds=delay))
    transaction.on_commit(lambda: _dispatch(job.pk))
    return job


def _dispatch(job_id):
    if getattr(settings, "USE_CELERY", False):
        try:
            from .tasks import run_job

            run_job.delay(job_id)
            return
        except Exception:   # broker down: the database queue still holds the job for any worker
            logger.exception("Could not send job %s to Celery; a database worker will pick it up", job_id)
    if _setting("JOB_WORKER", "thread") == "thread" and not getattr(settings, "TESTING", False):
        ensure_thread_worker()
    _wake.set()


def claim(job_id=None, now=None):
    """Atomically claim one ready job (or the given one). Returns the Job or None."""
    from .models import Job

    now = now or timezone.now()
    ready = Job.objects.filter(state=Job.State.QUEUED, run_after__lte=now)
    if job_id is not None:
        ready = ready.filter(pk=job_id)
    for candidate in ready.order_by("run_after", "id").values_list("pk", flat=True)[:5]:
        won = Job.objects.filter(pk=candidate, state=Job.State.QUEUED).update(
            state=Job.State.RUNNING, locked_at=now, locked_by=WORKER_ID)
        if won:
            return Job.objects.get(pk=candidate)
    return None


def recover_stale(now=None):
    """Re-queue jobs whose worker vanished. Returns how many."""
    from .models import Job

    now = now or timezone.now()
    cutoff = now - timedelta(seconds=int(_setting("JOB_STALE_SECONDS", 600)))
    return Job.objects.filter(state=Job.State.RUNNING, locked_at__lt=cutoff).update(
        state=Job.State.QUEUED, locked_at=None, locked_by="", run_after=now)


def backoff_seconds(attempt):
    base = float(_setting("JOB_RETRY_BASE_SECONDS", 10))
    return min(base * (2 ** max(0, attempt - 1)), float(_setting("JOB_RETRY_MAX_SECONDS", 900)))


def execute(job):
    """Run a claimed job; records the outcome. Returns the final state."""
    from .models import Job

    handler = _HANDLERS.get(job.kind)
    if handler is None:
        _import_handlers()
        handler = _HANDLERS.get(job.kind)
    if not breaker.allow(job.kind):
        Job.objects.filter(pk=job.pk).update(state=Job.State.QUEUED, locked_at=None, locked_by="",
                                             run_after=timezone.now() + timedelta(seconds=breaker.cooldown))
        return Job.State.QUEUED
    job.attempts += 1
    try:
        if handler is None:
            raise LookupError(f"No handler registered for job kind {job.kind!r}")
        result = handler(job.payload) or {}
    except Exception as exc:  # noqa: BLE001 - every failure is recorded, never lost
        counted = not isinstance(exc, Retry)
        if counted:
            breaker.failure(job.kind)
        job.last_error = f"{type(exc).__name__}: {exc}"[:4000]
        if job.attempts >= job.max_attempts or isinstance(exc, LookupError):
            job.state = Job.State.DEAD
            job.finished_at = timezone.now()
            logger.error("Job %s is dead after %d attempts: %s", job, job.attempts, job.last_error)
        else:
            job.state = Job.State.QUEUED
            job.run_after = timezone.now() + timedelta(seconds=backoff_seconds(job.attempts))
            logger.warning("Job %s failed (attempt %d), retrying: %s", job, job.attempts, job.last_error)
        job.locked_at, job.locked_by = None, ""
        job.save(update_fields=["attempts", "last_error", "state", "finished_at", "run_after", "locked_at",
                                "locked_by"])
        if job.state == Job.State.DEAD:
            _on_dead(job)
        return job.state
    breaker.success(job.kind)
    job.state, job.finished_at, job.result = Job.State.DONE, timezone.now(), _json_safe(result)
    job.locked_at, job.locked_by, job.last_error = None, "", ""
    job.save(update_fields=["attempts", "state", "finished_at", "result", "locked_at", "locked_by", "last_error"])
    return job.state


def run_pending(limit=100):
    """Run ready jobs until none is left (or ``limit``). Returns how many ran. Used by workers and tests."""
    recover_stale()
    ran = 0
    while ran < limit:
        job = claim()
        if job is None:
            break
        execute(job)
        ran += 1
    return ran


def retry_dead(job):
    """Administrator action: give a dead job a fresh set of attempts."""
    from .models import Job

    job.state, job.attempts, job.run_after, job.finished_at = Job.State.QUEUED, 0, timezone.now(), None
    job.save(update_fields=["state", "attempts", "run_after", "finished_at"])
    transaction.on_commit(lambda: _dispatch(job.pk))
    return job


def _on_dead(job):
    hook = _HANDLERS.get(f"{job.kind}:dead")
    try:
        if hook:
            hook(job.payload, job.last_error)
        from apps.complaints.services.notify import notify_admins

        notify_admins(notification_type="system", title=f"Background job failed: {job.kind}",
                      message=f"Job #{job.pk} failed {job.attempts} times and was moved to the dead-letter queue: "
                              f"{job.last_error[:300]}", level="warning")
    except Exception:
        logger.exception("Dead-letter hook for job %s failed", job)


def _json_safe(value):
    import json

    try:
        json.dumps(value)
        return value
    except (TypeError, ValueError):
        return {"repr": repr(value)[:2000]}


def _import_handlers():
    """Handlers live next to their domain code; importing these modules registers them."""
    import importlib

    for path in _setting("JOB_HANDLER_MODULES", ["apps.complaints.jobs", "apps.notifications.jobs"]):
        try:
            importlib.import_module(path)
        except Exception:
            logger.exception("Could not import job handlers from %s", path)


# ------------------------------------------------------------------------------------------------ workers
def worker_loop(*, stop=None, poll_seconds=None, once=False):
    """Process jobs forever (or until ``stop`` is set). Wakes immediately on :func:`enqueue` in this process."""
    poll = float(poll_seconds if poll_seconds is not None else _setting("JOB_POLL_SECONDS", 2))
    _import_handlers()
    while stop is None or not stop.is_set():
        close_old_connections()
        try:
            run_pending()
        except Exception:
            logger.exception("Job worker iteration failed")
        finally:
            close_old_connections()
        if once:
            return
        _wake.wait(poll)
        _wake.clear()


def ensure_thread_worker():
    """Start the in-process worker thread once per process."""
    global _worker_thread
    with _worker_lock:
        if _worker_thread is not None and _worker_thread.is_alive():
            return _worker_thread
        _worker_thread = threading.Thread(target=worker_loop, name="civicai-job-worker", daemon=True)
        _worker_thread.start()
        logger.info("Started the in-process job worker")
        return _worker_thread
