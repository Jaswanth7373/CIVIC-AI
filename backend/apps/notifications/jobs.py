"""Job handler: deliver one notification through one outbound channel (see providers.py)."""
from apps.core.jobs import register


@register("notify.deliver")
def deliver(payload):
    from .models import Notification
    from .providers import PROVIDERS

    notification = Notification.objects.select_related("user").filter(pk=payload.get("notification")).first()
    if notification is None:
        return {"skipped": "notification deleted"}
    provider = PROVIDERS[payload["channel"]]()
    return {"channel": provider.name, "result": provider.send(notification)}
