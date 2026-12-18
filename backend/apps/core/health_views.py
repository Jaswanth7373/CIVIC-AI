"""Readiness probe and Prometheus metrics.

* ``GET /api/health/`` (config/urls.py) - liveness: the process answers. Never touches the database, so a
  platform does not restart a healthy process during a database blip.
* ``GET /api/ready/`` - readiness: the database answers, the cache works and the job queue is moving. Answers
  503 while the database or cache is unavailable (take the instance out of the load balancer); a stuck or
  failing queue is reported as ``"degraded"`` with 200, because the API itself still works.
* ``GET /api/metrics/`` - Prometheus text format: per-process request counters and latency histogram
  (:mod:`apps.core.observability`) plus database gauges (job queue, complaints by status, open escalations).
  Administrators (JWT) or a scraper presenting ``Authorization: Bearer <METRICS_TOKEN>``.
"""
import hmac
import time

from django.conf import settings
from django.core.cache import cache
from django.db import connection
from django.db.models import Count, Min
from django.http import HttpResponse, JsonResponse
from django.utils import timezone
from rest_framework.permissions import BasePermission
from rest_framework.views import APIView

from .observability import LATENCY_BUCKETS, metrics
from .permissions import is_admin


def _check_database():
    with connection.cursor() as cursor:
        cursor.execute("SELECT 1")
        cursor.fetchone()


def _check_cache():
    key = "civicai:ready-probe"
    cache.set(key, "1", timeout=10)
    if cache.get(key) != "1":
        raise RuntimeError("cache read-back failed")


def queue_health(now=None):
    """Job-queue summary: counts per state, age of the oldest ready job, stale running jobs and a status."""
    from .models import Job

    now = now or timezone.now()
    counts = {state: 0 for state in Job.State.values}
    counts.update(dict(Job.objects.values_list("state").annotate(n=Count("id")).values_list("state", "n")))
    oldest = Job.objects.filter(state=Job.State.QUEUED, run_after__lte=now).aggregate(m=Min("run_after"))["m"]
    oldest_age = (now - oldest).total_seconds() if oldest else 0.0
    stale_after = getattr(settings, "JOB_STALE_SECONDS", 600)
    stale = Job.objects.filter(state=Job.State.RUNNING,
                               locked_at__lt=now - timezone.timedelta(seconds=stale_after)).count()
    backlog_limit = getattr(settings, "READY_QUEUE_MAX_AGE_SECONDS", 300)
    problems = []
    if oldest_age > backlog_limit:
        problems.append(f"oldest ready job waits {oldest_age:.0f}s (limit {backlog_limit}s): is a worker running?")
    if stale:
        problems.append(f"{stale} running job(s) look abandoned")
    if counts.get(Job.State.DEAD):
        problems.append(f"{counts[Job.State.DEAD]} job(s) in the dead-letter queue")
    return {"status": "degraded" if problems else "ok", "counts": counts,
            "oldest_ready_seconds": round(oldest_age, 1), "stale_running": stale, "problems": problems}


def ready(request):  # noqa: ARG001 - Django view signature
    started = time.perf_counter()
    checks, http_status = {}, 200
    for name, probe in (("database", _check_database), ("cache", _check_cache)):
        try:
            probe()
            checks[name] = {"status": "ok"}
        except Exception as exc:  # noqa: BLE001 - any failure means "not ready"
            checks[name] = {"status": "error", "error": exc.__class__.__name__}
            http_status = 503
    if checks["database"]["status"] == "ok":
        try:
            checks["jobs"] = queue_health()
        except Exception as exc:  # noqa: BLE001 - e.g. migrations not applied yet
            checks["jobs"] = {"status": "error", "error": exc.__class__.__name__}
            http_status = 503
    mode = settings.CIVICAI["MODEL_MODE"]
    checks["ai"] = {"status": "ok", "model_mode": mode, "analysis_mode": getattr(settings, "ANALYSIS_MODE", "sync")}
    channel_backend = settings.CHANNEL_LAYERS["default"]["BACKEND"].rsplit(".", 1)[-1]
    checks["realtime"] = {"status": "ok", "channel_layer": channel_backend}
    if http_status != 200:
        overall = "unavailable"
    elif any(check.get("status") == "degraded" for check in checks.values()):
        overall = "degraded"
    else:
        overall = "ok"
    return JsonResponse({"status": overall, "checks": checks,
                         "duration_ms": round((time.perf_counter() - started) * 1000, 1)}, status=http_status)


class IsAdminOrMetricsToken(BasePermission):
    """Administrators, or a request carrying ``Authorization: Bearer <METRICS_TOKEN>`` (when one is configured)."""

    message = "Administrator access or the metrics token is required."

    def has_permission(self, request, view):
        token = getattr(settings, "METRICS_TOKEN", "")
        header = request.META.get("HTTP_AUTHORIZATION", "")
        if token and header.startswith("Bearer ") and hmac.compare_digest(header[7:].strip(), token):
            return True
        return is_admin(request.user)


class _TokenTolerantAuthMixin:
    """The metrics token is not a JWT: skip authentication errors so the permission check can accept it."""

    def perform_authentication(self, request):
        try:
            request.user  # noqa: B018 - triggers authentication
        except Exception:  # noqa: BLE001 - an invalid JWT here may be the metrics token
            from django.contrib.auth.models import AnonymousUser

            request._user, request._auth = AnonymousUser(), None


def render_metrics():
    """The metrics document in the Prometheus text exposition format (version 0.0.4)."""
    from apps.complaints.models import Complaint

    snap = metrics.snapshot()
    lines = [
        "# HELP civicai_http_requests_total HTTP requests handled by this process.",
        "# TYPE civicai_http_requests_total counter",
    ]
    for (method, status_class), count in sorted(snap["requests"].items()):
        lines.append(f'civicai_http_requests_total{{method="{method}",status="{status_class}"}} {count}')
    lines += ["# HELP civicai_http_request_duration_seconds Request latency.",
              "# TYPE civicai_http_request_duration_seconds histogram"]
    cumulative = 0
    for bound, count in zip(LATENCY_BUCKETS, snap["latency"]):
        cumulative += count
        lines.append(f'civicai_http_request_duration_seconds_bucket{{le="{bound}"}} {cumulative}')
    lines.append(f'civicai_http_request_duration_seconds_bucket{{le="+Inf"}} {snap["latency_count"]}')
    lines.append(f"civicai_http_request_duration_seconds_sum {snap['latency_sum']:.6f}")
    lines.append(f"civicai_http_request_duration_seconds_count {snap['latency_count']}")
    lines += ["# TYPE civicai_http_exceptions_total counter", f"civicai_http_exceptions_total {snap['exceptions']}",
              "# TYPE civicai_process_uptime_seconds gauge", f"civicai_process_uptime_seconds {snap['uptime']:.0f}"]

    queue = queue_health()
    lines += ["# HELP civicai_jobs Background jobs by state.", "# TYPE civicai_jobs gauge"]
    for state, count in sorted(queue["counts"].items()):
        lines.append(f'civicai_jobs{{state="{state}"}} {count}')
    lines += ["# TYPE civicai_jobs_oldest_ready_seconds gauge",
              f"civicai_jobs_oldest_ready_seconds {queue['oldest_ready_seconds']}"]

    lines += ["# HELP civicai_complaints Complaints by status.", "# TYPE civicai_complaints gauge"]
    by_status = dict(Complaint.objects.values_list("status").annotate(n=Count("id")).values_list("status", "n"))
    for status in Complaint.Status.values:
        lines.append(f'civicai_complaints{{status="{status}"}} {by_status.get(status, 0)}')
    open_statuses = [s for s in Complaint.Status.values if s not in ("resolved", "verified", "closed", "rejected")]
    lines += ["# TYPE civicai_complaints_escalated gauge",
              "civicai_complaints_escalated "
              f"{Complaint.objects.filter(status__in=open_statuses, escalation_level__gt=0).count()}",
              "# TYPE civicai_complaints_analysis_pending gauge",
              "civicai_complaints_analysis_pending "
              f"{Complaint.objects.filter(analysis_state__in=['queued', 'analyzing']).count()}"]
    return "\n".join(lines) + "\n"


class MetricsView(_TokenTolerantAuthMixin, APIView):
    permission_classes = [IsAdminOrMetricsToken]
    throttle_classes = []

    def get(self, request):
        return HttpResponse(render_metrics(), content_type="text/plain; version=0.0.4; charset=utf-8")
