"""Administrator view of the background job queue.

* ``GET /api/system/jobs/?state=dead`` - counts per state, the circuit breaker state per kind, and the 100 most
  recent jobs (optionally of one state) with attempts and last error.
* ``POST /api/system/jobs/{id}/retry/`` - re-queue a dead job with a fresh set of attempts (audit-logged).
"""
from django.db.models import Count
from django.shortcuts import get_object_or_404
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.audit.services import log_action

from . import jobs
from .models import Job
from .permissions import IsAdmin


def _job(job):
    return {"id": job.pk, "kind": job.kind, "state": job.state, "attempts": job.attempts,
            "max_attempts": job.max_attempts, "run_after": job.run_after, "last_error": job.last_error,
            "payload": job.payload, "created_at": job.created_at, "finished_at": job.finished_at}


class JobListView(APIView):
    permission_classes = [IsAdmin]

    def get(self, request):
        state = request.query_params.get("state")
        if state and state not in Job.State.values:
            return Response({"state": [f"Use one of: {', '.join(Job.State.values)}."]}, status=400)
        rows = Job.objects.order_by("-created_at")
        if state:
            rows = rows.filter(state=state)
        counts = dict(Job.objects.order_by().values("state").annotate(n=Count("id")).values_list("state", "n"))
        kinds = sorted(set(Job.objects.order_by().values_list("kind", flat=True).distinct()))
        return Response({"counts": {s: counts.get(s, 0) for s in Job.State.values},
                         "breakers": {k: jobs.breaker.state(k) for k in kinds},
                         "results": [_job(j) for j in rows[:100]]})


class JobRetryView(APIView):
    permission_classes = [IsAdmin]

    def post(self, request, pk):
        job = get_object_or_404(Job, pk=pk)
        if job.state != Job.State.DEAD:
            return Response({"detail": "Only dead-letter jobs can be retried."}, status=409)
        jobs.retry_dead(job)
        log_action(request.user, "job_retry", description=f"Retried background job {job.kind}#{job.pk}",
                   request=request)
        return Response(_job(job))
