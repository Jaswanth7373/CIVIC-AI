"""Request ids, structured logs, in-process metrics and the optional Sentry hook.

* :class:`RequestIdMiddleware` gives every request an id: the client's ``X-Request-ID`` (sanitised, at most 64
  characters) or a fresh UUID. The id is echoed in the response header and added to every log record written
  while the request runs (:class:`RequestIdFilter`), so one log line can be followed across the API, the
  pipeline and the audit trail.
* ``LOG_FORMAT=json`` switches the console log to one JSON object per line (:class:`JsonFormatter`), the format
  log collectors (Loki, CloudWatch, Datadog) parse without configuration.
* :data:`metrics` counts requests, response classes, latency buckets and exceptions per process.
  ``GET /api/metrics/`` renders them in the Prometheus text format together with queue and complaint gauges
  read from the database. The counters are per process: with several workers, scrape each one or rely on the
  database gauges.
* :func:`init_sentry` reports unhandled errors to Sentry when ``SENTRY_DSN`` is set and ``sentry-sdk`` is
  installed (``pip install sentry-sdk``). Without either it does nothing, so the dependency stays optional.
"""
import contextvars
import json
import logging
import re
import threading
import time
import uuid
from collections import defaultdict

request_id_var = contextvars.ContextVar("civicai_request_id", default="")

_SAFE_ID = re.compile(r"[^A-Za-z0-9._:\-]")
LATENCY_BUCKETS = (0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0)

logger = logging.getLogger("apps.core")


def clean_request_id(value):
    """The client's id restricted to safe characters (no log injection), or '' when unusable."""
    value = _SAFE_ID.sub("", str(value or ""))[:64]
    return value if len(value) >= 8 else ""


def current_request_id():
    return request_id_var.get()


class Metrics:
    """Thread-safe per-process counters (requests by method/status class, latency histogram, exceptions)."""

    def __init__(self):
        self._lock = threading.Lock()
        self.reset()

    def reset(self):
        with getattr(self, "_lock", threading.Lock()):
            self.requests = defaultdict(int)  # (method, status class) -> count
            self.latency = [0] * (len(LATENCY_BUCKETS) + 1)
            self.latency_sum = 0.0
            self.latency_count = 0
            self.exceptions = 0
            self.started = time.time()

    def observe(self, method, status, seconds):
        status_class = f"{int(status) // 100}xx"
        with self._lock:
            self.requests[(method, status_class)] += 1
            index = next((i for i, bound in enumerate(LATENCY_BUCKETS) if seconds <= bound), len(LATENCY_BUCKETS))
            self.latency[index] += 1
            self.latency_sum += seconds
            self.latency_count += 1

    def exception(self):
        with self._lock:
            self.exceptions += 1

    def snapshot(self):
        with self._lock:
            return {
                "requests": dict(self.requests),
                "latency": list(self.latency),
                "latency_sum": self.latency_sum,
                "latency_count": self.latency_count,
                "exceptions": self.exceptions,
                "uptime": time.time() - self.started,
            }


metrics = Metrics()


class RequestIdMiddleware:
    """Assigns the request id, times the request and records it in :data:`metrics`."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        rid = clean_request_id(request.META.get("HTTP_X_REQUEST_ID")) or uuid.uuid4().hex
        token = request_id_var.set(rid)
        request.request_id = rid
        started = time.perf_counter()
        try:
            response = self.get_response(request)
        finally:
            request_id_var.reset(token)
        elapsed = time.perf_counter() - started
        metrics.observe(request.method, response.status_code, elapsed)
        response["X-Request-ID"] = rid
        if elapsed > 2.0:
            logger.warning("Slow request %s %s took %.2fs (request %s)", request.method, request.path, elapsed, rid)
        return response

    def process_exception(self, request, exception):  # noqa: ARG002 - Django middleware hook
        metrics.exception()


class RequestIdFilter(logging.Filter):
    """Adds ``record.request_id`` ('-' outside a request) so every formatter can print it."""

    def filter(self, record):
        record.request_id = request_id_var.get() or "-"
        return True


class JsonFormatter(logging.Formatter):
    """One JSON object per line: time, level, logger, message, request id and the exception, if any."""

    def format(self, record):
        payload = {
            "time": self.formatTime(record, "%Y-%m-%dT%H:%M:%S%z"),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
            "request_id": getattr(record, "request_id", "-"),
        }
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, ensure_ascii=False)


def init_sentry(dsn, *, environment="", release="", traces_sample_rate=0.0):
    """Initialise Sentry when a DSN is given and sentry-sdk is installed. Returns True when enabled."""
    if not dsn:
        return False
    try:
        import sentry_sdk
        from sentry_sdk.integrations.django import DjangoIntegration
    except ImportError:
        logger.warning("SENTRY_DSN is set but sentry-sdk is not installed (pip install sentry-sdk); skipping.")
        return False
    sentry_sdk.init(dsn=dsn, integrations=[DjangoIntegration()], environment=environment or None,
                    release=release or None, traces_sample_rate=traces_sample_rate, send_default_pii=False)
    return True
