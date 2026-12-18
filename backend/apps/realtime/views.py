"""``GET /api/events/?after=<id>`` - the polling fallback of the WebSocket (same events, same scoping).

Without ``after`` only the current cursor is returned (``{"events": [], "last_id": n}``), so a client starts
from "now". ``reset: true`` means more than 200 events were missed: reload the data, continue from ``last_id``.
"""
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .services import events_for, latest_id


class EventsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        raw = request.query_params.get("after")
        if raw in (None, ""):
            return Response({"events": [], "last_id": latest_id(), "reset": False, "poll_seconds": 5})
        try:
            after = max(0, int(raw))
        except ValueError:
            return Response({"after": ["A whole number (the last event id you received)."]}, status=400)
        events, last_id, truncated = events_for(request.user, after)
        if truncated:
            return Response({"events": [], "last_id": latest_id(), "reset": True, "poll_seconds": 5})
        return Response({"events": events, "last_id": last_id, "reset": False, "poll_seconds": 5})
