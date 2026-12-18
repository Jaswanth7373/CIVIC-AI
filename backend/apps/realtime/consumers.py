"""WebSocket endpoint ``ws/events/?token=<JWT access token>``.

Protocol (JSON messages):

* server -> ``{"type": "hello", "last_id": n, "heartbeat": 25}`` after the token is accepted (close code 4401
  when it is missing, invalid or expired - the client refreshes it and reconnects).
* client -> ``{"type": "resume", "after": id}``: the server sends every missed event of the user's audience
  (at most 200; beyond that ``{"type": "reset"}`` tells the client to reload its data).
* server -> ``{"type": "event", "id", "key", "topic", "complaint", "data", "at"}`` as events happen.
* heartbeats: the server sends ``{"type": "ping"}`` every 25 s; the client answers ``{"type": "pong"}`` (and may
  send its own ``ping``, answered with ``pong``). A socket that misses two heartbeats is closed.

Delivery does not depend on a shared channel layer: each socket also checks the database event log every
``REALTIME_DB_POLL_SECONDS`` (1 s), so events published by the background worker process reach browsers even
with the in-memory layer on Windows; a nudge through the channel layer only makes delivery immediate.
"""
import asyncio
import time
from urllib.parse import parse_qs

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer
from django.conf import settings

from .services import GROUP, events_for, latest_id

HEARTBEAT_SECONDS = 25


@database_sync_to_async
def _user_from_token(token):
    from django.contrib.auth import get_user_model
    from rest_framework_simplejwt.exceptions import TokenError
    from rest_framework_simplejwt.tokens import AccessToken

    try:
        access = AccessToken(token)
    except TokenError:
        return None
    user = get_user_model().objects.select_related("officer_profile").filter(pk=access.get("user_id")).first()
    return user if user is not None and user.is_active else None


class EventsConsumer(AsyncJsonWebsocketConsumer):
    async def connect(self):
        query = parse_qs(self.scope.get("query_string", b"").decode())
        token = (query.get("token") or [""])[0]
        self.user = await _user_from_token(token) if token else None
        if self.user is None:
            await self.close(code=4401)
            return
        await self.accept()
        self.cursor = await database_sync_to_async(latest_id)()
        self.resumed = False
        self.last_seen = time.monotonic()
        self.lock = asyncio.Lock()
        if self.channel_layer is not None:
            await self.channel_layer.group_add(GROUP, self.channel_name)
        await self.send_json({"type": "hello", "last_id": self.cursor, "heartbeat": HEARTBEAT_SECONDS})
        self.loop_task = asyncio.ensure_future(self._loop())

    async def disconnect(self, code):
        task = getattr(self, "loop_task", None)
        if task is not None:
            task.cancel()
        if getattr(self, "user", None) is not None and self.channel_layer is not None:
            await self.channel_layer.group_discard(GROUP, self.channel_name)

    async def receive_json(self, content, **kwargs):
        self.last_seen = time.monotonic()
        kind = content.get("type") if isinstance(content, dict) else None
        if kind == "ping":
            await self.send_json({"type": "pong"})
        elif kind == "resume":
            try:
                after = max(0, int(content.get("after") or 0))
            except (TypeError, ValueError):
                after = 0
            self.cursor = after
            await self._flush(replay=True)

    async def events_nudge(self, message):
        await self._flush()

    async def _flush(self, replay=False):
        async with self.lock:
            messages, last_id, truncated = await database_sync_to_async(events_for)(self.user, self.cursor)
            if replay and truncated:
                self.cursor = await database_sync_to_async(latest_id)()
                await self.send_json({"type": "reset", "last_id": self.cursor})
                return
            self.cursor = last_id
            for message in messages:
                await self.send_json(message)
            if truncated:   # more than MAX_REPLAY new events at once: keep draining
                asyncio.ensure_future(self._flush())

    async def _loop(self):
        poll = float(getattr(settings, "REALTIME_DB_POLL_SECONDS", 1.0))
        last_ping = time.monotonic()
        try:
            while True:
                await asyncio.sleep(poll)
                await self._flush()
                now = time.monotonic()
                if now - last_ping >= HEARTBEAT_SECONDS:
                    last_ping = now
                    await self.send_json({"type": "ping"})
                if now - self.last_seen > 2 * HEARTBEAT_SECONDS + 10:
                    await self.close(code=4408)   # the client stopped answering heartbeats
                    return
        except asyncio.CancelledError:
            pass


