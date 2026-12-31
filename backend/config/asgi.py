"""ASGI config for CivicAI: HTTP (Django) + WebSockets (``ws/events/``, Django Channels).

Serve with ``daphne -b 0.0.0.0 -p 8000 config.asgi:application`` (works on Windows). ``manage.py runserver``
(WSGI) still serves the whole API; the frontend then uses the polling fallback ``GET /api/events/``.
"""
import os

from django.core.asgi import get_asgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

django_asgi_app = get_asgi_application()

from channels.routing import ProtocolTypeRouter, URLRouter  # noqa: E402 - Django must be set up first
from channels.security.websocket import OriginValidator  # noqa: E402
from django.conf import settings  # noqa: E402

from apps.realtime.routing import websocket_urlpatterns  # noqa: E402

if not settings.TESTING:   # real AI models load in the background, so the first photo does not wait for them
    from apps.core.warmup import is_production_mode, warm_up_in_background

    if is_production_mode():
        warm_up_in_background()

_origins = list(getattr(settings, "CORS_ALLOWED_ORIGINS", []) or []) + list(getattr(settings, "ALLOWED_HOSTS", []))
application = ProtocolTypeRouter({
    "http": django_asgi_app,
    # JWT in the query string authenticates the socket; the Origin check stops other sites from opening one.
    "websocket": OriginValidator(URLRouter(websocket_urlpatterns), ["*"] if settings.DEBUG else _origins),
})
