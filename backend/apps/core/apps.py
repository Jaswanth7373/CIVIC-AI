import os

from django.apps import AppConfig


class CoreConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.core"
    label = "core"
    verbose_name = "Core & System Settings"

    def ready(self):
        # `manage.py runserver`: load the real AI models in the background, so the first photo does not wait for them.
        # (RUN_MAIN marks the process that serves; daphne, gunicorn and Celery have their own hook.)
        if os.environ.get("RUN_MAIN") == "true":
            from .warmup import is_production_mode, warm_up_in_background

            if is_production_mode():
                warm_up_in_background()
