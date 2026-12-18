from django.apps import AppConfig


class RealtimeConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.realtime"
    verbose_name = "Real-time events"

    def ready(self):
        from . import signals  # noqa: F401 - connects the publishers
