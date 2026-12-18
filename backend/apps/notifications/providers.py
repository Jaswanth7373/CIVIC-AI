"""Provider-agnostic outbound notifications (beyond the in-app inbox).

Every in-app :class:`~apps.notifications.models.Notification` whose type is listed in ``NOTIFY_EXTERNAL_TYPES``
(default: emergencies and escalations) is also delivered through each channel in ``NOTIFY_CHANNELS``:

* ``console`` - writes the message to the log (development; the default).
* ``email``   - Django ``send_mail`` (configure ``EMAIL_BACKEND`` / ``EMAIL_HOST`` ...).
* ``sms``     - HTTP POST ``{"to", "message", "reference"}`` as JSON to ``SMS_WEBHOOK_URL`` (with
  ``Authorization: Bearer SMS_WEBHOOK_TOKEN``). Point it at a small adapter for the SMS gateway in use
  (MSG91, Twilio, AWS SNS ...), so no vendor SDK is baked in.

Delivery runs in the background job queue (``notify.deliver``): a gateway outage is retried with backoff and
ends in the dead-letter queue, never in a lost alert or a slow request. Adding a channel = one class with
``name`` and ``send(notification) -> str`` registered in :data:`PROVIDERS`.
"""
import logging

import requests
from django.conf import settings

logger = logging.getLogger("apps.notifications")


class ProviderError(Exception):
    pass


class ConsoleProvider:
    name = "console"

    def send(self, notification):
        logger.info("[notify:%s] to %s: %s - %s", notification.notification_type, notification.user_id,
                    notification.title, notification.message)
        return "logged"


class EmailProvider:
    name = "email"

    def send(self, notification):
        from django.core.mail import send_mail

        address = getattr(notification.user, "email", "")
        if not address:
            return "skipped: no e-mail address"
        send_mail(subject=f"[CivicAI] {notification.title}", message=notification.message,
                  from_email=getattr(settings, "DEFAULT_FROM_EMAIL", None), recipient_list=[address])
        return "sent"


class WebhookSMSProvider:
    name = "sms"

    def send(self, notification):
        url = getattr(settings, "SMS_WEBHOOK_URL", "")
        phone = (getattr(notification.user, "phone", "") or "").strip()
        if not url:
            return "skipped: SMS_WEBHOOK_URL not set"
        if not phone:
            return "skipped: no phone number"
        headers = {"Content-Type": "application/json"}
        token = getattr(settings, "SMS_WEBHOOK_TOKEN", "")
        if token:
            headers["Authorization"] = f"Bearer {token}"
        text = f"{notification.title}: {notification.message}"[:480]
        try:
            response = requests.post(url, json={"to": phone, "message": text, "reference": f"notif-{notification.pk}"},
                                     headers=headers, timeout=10)
        except requests.RequestException as exc:
            raise ProviderError(f"SMS gateway unreachable: {exc}") from exc
        if response.status_code >= 400:
            raise ProviderError(f"SMS gateway answered HTTP {response.status_code}")
        return "sent"


PROVIDERS = {cls.name: cls for cls in (ConsoleProvider, EmailProvider, WebhookSMSProvider)}


def configured_channels():
    names = [n.strip() for n in str(getattr(settings, "NOTIFY_CHANNELS", "console")).split(",") if n.strip()]
    return [n for n in names if n in PROVIDERS]


def external_types():
    raw = str(getattr(settings, "NOTIFY_EXTERNAL_TYPES", "emergency,escalation"))
    return {t.strip() for t in raw.split(",") if t.strip()}


def queue_delivery(notification):
    """Queue outbound delivery of one in-app notification (one job per channel, so retries are independent)."""
    if notification.notification_type not in external_types():
        return 0
    from apps.core.jobs import enqueue

    channels = configured_channels()
    for channel in channels:
        enqueue("notify.deliver", {"notification": notification.pk, "channel": channel}, max_attempts=5)
    return len(channels)
