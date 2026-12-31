"""``python manage.py seed_category_officers`` - one demo officer per complaint category, with their own work.

Adds to an existing database (nothing is deleted or reassigned):

* nine officer accounts (``demo_data.CATEGORY_OFFICERS``), each limited to one category of its department through
  ``OfficerProfile.category``: they see, and are assigned, only complaints of that category;
* two citizens (``demo_data.CATEGORY_CITIZENS``), who report one problem of every category each;
* seven complaints per category in every stage - three closed, one waiting for the citizen's rating, one in
  progress, one accepted, one newly assigned. The remaining reports come from ``citizen1`` ... ``citizen15``.

The history is built like ``seed_demo`` builds its own: the texts and sample photos go through the real submission,
assignment, resolution and feedback services under a simulated clock, so every category, severity, priority and
sentiment comes from the AI engine. A report the AI puts into another category goes to that category's officer.

Running it again only creates what is missing: accounts that exist are left alone (their password too), and
complaints are added only while none of the nine officers has any. ``seed_demo --reset`` removes everything again.
"""
import os
import random
from datetime import date, timedelta
from decimal import Decimal
from unittest import mock

from django.core.management.base import CommandError
from django.db import connection, transaction
from django.db.models import Max, Q

from apps.accounts.models import CitizenProfile, User
from apps.audit.models import AuditLog
from apps.audit.services import log_action
from apps.complaints.models import Complaint
from apps.core import demo_data as demo
from apps.core import jobs
from apps.core.warmup import warm_up_models
from apps.departments.models import CivicCategory
from apps.notifications.models import Notification
from apps.officers.models import OfficerProfile

from . import seed_demo

#: (planned outcome, age in days, how the citizen describes it); "pending" stays assigned, waiting for the officer.
STORIES = [
    ("closed", 46.0, "standard"), ("closed", 31.0, "severe"), ("closed", 19.0, "standard"),
    ("awaiting_feedback", 8.0, "standard"), ("in_progress", 0.95, "standard"), ("accepted", 0.6, "standard"),
    ("pending", 0.22, "standard"),
]
DEMO_PAIR_STORY = 2  # this fix shows the AI before / after comparison (needs a generated scene of the category)
DAYS = 50


def address(name):
    return f"{name}{seed_demo.DEMO_DOMAIN}"


class Command(seed_demo.Command):
    events_per_commit = 1  # short transactions: a running server shares the database
    help = "Add one demo officer per complaint category, two citizens and complaints for each of them."

    def add_arguments(self, parser):
        parser.add_argument("--seed", type=int, default=42, help="Random seed (default 42).")
        parser.add_argument("--accounts-only", action="store_true", help="Create the accounts without complaints.")
        parser.add_argument("--quiet", action="store_true", help="Only print a one-line result.")

    def handle(self, *args, **options):
        self.quiet = options["quiet"] or options["verbosity"] == 0
        self.started, self.timings, self.failures, self.last_seen = seed_demo.time.perf_counter(), {}, [], {}
        self.anchor = self._anchor(None)
        self.admin = User.objects.filter(role=User.Role.ADMIN, is_active=True).order_by("pk").first()
        self.categories = {row.slug: row for row in CivicCategory.objects.filter(
            slug__in=demo.CATEGORY_OFFICERS, is_active=True).select_related("department")}
        missing = sorted(set(demo.CATEGORY_OFFICERS) - set(self.categories))
        if missing or self.admin is None:
            raise CommandError("Run `manage.py init_civicai` first: "
                               + (f"missing categories {', '.join(missing)}." if missing else "no administrator."))
        officer_emails = [address(person["email"]) for person in demo.CATEGORY_OFFICERS.values()]
        self._share_sqlite()
        self.clock = seed_demo.SimulatedClock()
        launch = self.anchor - timedelta(days=DAYS + 10)
        with self._quiet_service_logs(options["verbosity"]), self.clock.installed():
            with self.clock.at(launch):
                created = [self._officer(slug, person) for slug, person in demo.CATEGORY_OFFICERS.items()]
                created += [self._citizen(person) for person in demo.CATEGORY_CITIZENS]
            has_work = Complaint.objects.filter(assigned_officer__email__in=officer_emails).exists()
            if not options["accounts_only"] and not has_work:
                self._history(options["seed"])
        total = Complaint.objects.filter(assigned_officer__email__in=officer_emails).count()
        self.stdout.write(self.style.SUCCESS(
            f"Category officers: {sum(created)} new accounts, {len(created) - sum(created)} already there; "
            f"{total} complaints assigned to the {len(officer_emails)} officers."))
        for failure in self.failures:
            self._warn(f"Step failed - {failure}")
        if not self.quiet:
            self._print_accounts()

    @staticmethod
    def _share_sqlite():
        """SQLite has one writer at a time. Take the write lock at the start of each transaction and wait for it,
        instead of failing with "database is locked" when a running server writes in between."""
        if connection.vendor == "sqlite" and not connection.in_atomic_block:
            connection.close()
            connection.settings_dict["OPTIONS"] = {**connection.settings_dict.get("OPTIONS", {}), "timeout": 60,
                                                   "transaction_mode": "IMMEDIATE"}

    # --- accounts ---------------------------------------------------------------------------------------------------
    def _officer(self, slug, person):
        """Create the officer of ``slug`` (True) unless the account exists (False)."""
        email, category = address(person["email"]), self.categories[slug]
        if User.objects.filter(email__iexact=email).exists():
            return False
        if OfficerProfile.objects.filter(employee_id=person["employee_id"]).exists():
            raise CommandError(f"Employee id {person['employee_id']} is already used by another officer.")
        user = User(email=email, role=User.Role.OFFICER, first_name=person["first_name"],
                    last_name=person["last_name"], phone=person["phone"])
        user.set_password(demo.OFFICER_PASSWORD)  # deliberately slow, so before the transaction
        latitude, longitude = person["base"]
        with transaction.atomic():
            user.save()
            OfficerProfile.objects.update_or_create(user=user, defaults={
                "department": category.department, "category": category, "employee_id": person["employee_id"],
                "designation": person["designation"], "zone": f"{demo.CITY} - all wards",
                "base_latitude": Decimal(f"{latitude:.6f}"), "base_longitude": Decimal(f"{longitude:.6f}"),
                "max_active_complaints": demo.CATEGORY_OFFICER_CAPACITY, "is_available": True,
                "skills": person["skills"], "joined_on": date.fromisoformat(person["joined_on"])})
            log_action(self.admin, AuditLog.Action.CREATE, entity=user,
                       description=f"Created officer {email} ({person['employee_id']})",
                       changes={"department": category.department.code, "category": slug,
                                "employee_id": person["employee_id"]})
        return True

    @staticmethod
    def _citizen(person):
        email = address(person["email"])
        if User.objects.filter(email__iexact=email).exists():
            return False
        user = User(email=email, role=User.Role.CITIZEN, first_name=person["first_name"],
                    last_name=person["last_name"], phone=person["phone"])
        user.set_password(demo.CITIZEN_PASSWORD)
        with transaction.atomic():
            user.save()
            CitizenProfile.objects.filter(user=user).update(
                address=person["address"], area=person["area"], city=demo.CITY, pincode=person["pincode"],
                gender=person["gender"], date_of_birth=date.fromisoformat(person["date_of_birth"]),
                preferred_language=person["language"])
            log_action(user, AuditLog.Action.REGISTER, entity=user, description=f"Citizen account registered: {email}")
        return True

    # --- complaints -------------------------------------------------------------------------------------------------
    def _history(self, seed):
        self._phase("warm-up", warm_up_models)  # load the AI models before the first transaction, not inside it
        self.photos = seed_demo.SamplePhotos()
        self.rng = random.Random(f"{seed}:category-lifecycle")
        planner = seed_demo.DemoPlanner(total=0, days=DAYS, seed=seed, anchor=self.anchor, photos=self.photos)
        planner.citizens += [dict(person, email=address(person["email"])) for person in demo.CATEGORY_CITIZENS]
        self.citizens = {user.email: user for user in User.objects.filter(
            role=User.Role.CITIZEN, is_active=True, email__in=[spec["email"] for spec in planner.citizens])}
        self.tracks = self._plan(planner)
        self.by_index = {track.index: track for track in self.tracks}
        self._queue, self._sequence = [], seed_demo.itertools.count()
        for track in self.tracks:
            self._schedule(track.created_at, "submit", track)
        last_notice = Notification.objects.aggregate(last=Max("pk"))["last"] or 0
        # The notices of this invented history appear in the app but are never sent out (e-mail, push): the server's
        # worker would announce weeks-old emergencies as new. The photo locator is left out as well: it would keep a
        # small computer busy for several minutes.
        enqueue = jobs.enqueue

        def without_delivery(kind, *args, **kwargs):
            return None if kind == "notify.deliver" else enqueue(kind, *args, **kwargs)

        with mock.patch.object(jobs, "enqueue", without_delivery), mock.patch.object(
                jobs, "ensure_thread_worker"), mock.patch.dict(os.environ, {"GROUNDING_DINO": "off"}):
            self._phase("simulation", self._run_queue)
        Notification.objects.filter(pk__gt=last_notice, is_read=False,
                                    created_at__lt=self.anchor - timedelta(hours=24)).update(
            is_read=True, read_at=self.anchor)
        for user_id, seen in self.last_seen.items():  # never moves a real, later login back
            User.objects.filter(pk=user_id).filter(Q(last_login__isnull=True) | Q(last_login__lt=seen)).update(
                last_login=seen)
        for track in self.tracks:
            complaint = Complaint.objects.filter(pk=track.complaint_id).select_related("category", "department").first()
            if complaint is not None and complaint.sla_due_at != complaint.compute_sla_due():
                Complaint.objects.filter(pk=complaint.pk).update(sla_due_at=complaint.compute_sla_due())

    def _plan(self, planner):
        """Seven stories per category. The two new citizens each take one story per category, a different stage
        every time, so their own pages show every status."""
        new = [address(person["email"]) for person in demo.CATEGORY_CITIZENS]
        away = tuple(spec["email"] for spec in planner.citizens if spec["email"] not in self.citizens)
        tracks = []
        for number, slug in enumerate(demo.CATEGORY_OFFICERS):
            for step, (outcome, age, tone) in enumerate(STORIES):
                index = len(tracks)
                rng = planner.track_rng("category", index)
                age *= rng.uniform(0.9, 1.1)
                moment = self.anchor - timedelta(days=age)
                if age > 2:
                    moment = planner.report_time(age, rng)
                spot, jitter, _ = planner.choose_spot(rng)
                place = planner.place_in(spot, jitter_m=jitter, rng=rng, busy=tone == "severe")
                if step == number % len(STORIES):
                    citizen = new[0]
                elif step == (number + 3) % len(STORIES):
                    citizen = new[1]
                else:
                    others = [email for email in self.citizens if email not in (*new, demo.MAIN_CITIZEN_EMAIL)]
                    citizen = planner.citizen_for(place, rng, exclude=(*new, *away)) if others else new[index % 2]
                text, slots, duration = planner.write_text(slug, place, "en", moment, rng, tone=tone)
                track = seed_demo.Track(
                    index=index, role="main", created_at=moment, age=age, citizen=citizen, slug=slug, language="en",
                    place=place, slots=slots, description=text, title=planner.title_for(slug, slots, rng),
                    reported=slug, outcome=outcome, tone=tone, incident_hours=planner.incident_hours(duration, rng),
                    photo=planner.photo_for(slug, place, moment, rng, required=True,
                                            tier=seed_demo.PHOTO_TIER[tone], text=text),
                    rng=random.Random(f"{planner.seed}:category-story:{index}"))
                if step == DEMO_PAIR_STORY and planner._pairable(track):
                    planner._use_demo_pair(track)
                tracks.append(track)
        return tracks

    # --- report -----------------------------------------------------------------------------------------------------
    def _print_accounts(self):
        for slug, person in demo.CATEGORY_OFFICERS.items():
            self.stdout.write(f"  Officer  {address(person['email']):<34} {demo.OFFICER_PASSWORD}  "
                              f"{self.categories[slug].name}")
        for person in demo.CATEGORY_CITIZENS:
            self.stdout.write(f"  Citizen  {address(person['email']):<34} {demo.CITIZEN_PASSWORD}  "
                              f"{person['first_name']} {person['last_name']}")
