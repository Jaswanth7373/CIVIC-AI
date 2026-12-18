"""``python manage.py run_worker`` - process the background job queue (AI analysis of new complaints, ...).

Runs until Ctrl+C. Works on Windows (no Redis needed). Use ``JOB_WORKER=external`` on the web process when a
separate worker runs, so the web process does not start its own worker thread. ``--once`` processes the jobs
that are ready now and exits (cron / CI).
"""
import threading

from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = "Process the database-backed background job queue."

    def add_arguments(self, parser):
        parser.add_argument("--once", action="store_true", help="Run the ready jobs, then exit")
        parser.add_argument("--poll", type=float, default=None, help="Seconds between queue checks (default 2)")

    def handle(self, *args, **options):
        from apps.core.jobs import WORKER_ID, worker_loop

        if options["once"]:
            from apps.core.jobs import _import_handlers, run_pending

            _import_handlers()
            self.stdout.write(f"Ran {run_pending()} job(s).")
            return
        self.stdout.write(f"Job worker {WORKER_ID} started. Press Ctrl+C to stop.")
        stop = threading.Event()
        try:
            worker_loop(stop=stop, poll_seconds=options["poll"])
        except KeyboardInterrupt:
            stop.set()
            self.stdout.write("Job worker stopped.")
