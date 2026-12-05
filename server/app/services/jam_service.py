"""Real-time WebSocket Jam Session (Listen-Together) room manager."""

import logging
import secrets
import time
from dataclasses import dataclass, field
from typing import Any

from fastapi import WebSocket

logger = logging.getLogger("kuro.jam")


@dataclass
class JamParticipant:
    user_id: str
    username: str
    websocket: WebSocket


@dataclass
class JamRoom:
    room_code: str
    name: str
    host_user_id: str
    host_username: str
    current_track: dict[str, Any] | None = None
    queue: list[dict[str, Any]] = field(default_factory=list)
    queue_index: int = 0
    is_playing: bool = False
    position_sec: float = 0.0
    updated_at: float = field(default_factory=time.time)
    participants: dict[str, JamParticipant] = field(default_factory=dict)

    def effective_position(self) -> float:
        if not self.is_playing:
            return self.position_sec
        return max(0.0, self.position_sec + (time.time() - self.updated_at))

    def to_snapshot(self) -> dict[str, Any]:
        return {
            "type": "state_sync",
            "room_code": self.room_code,
            "name": self.name,
            "host_user_id": self.host_user_id,
            "host_username": self.host_username,
            "participant_count": len(self.participants),
            "participants": [
                {"user_id": p.user_id, "username": p.username}
                for p in self.participants.values()
            ],
            "current_track": self.current_track,
            "queue": self.queue,
            "queue_index": self.queue_index,
            "is_playing": self.is_playing,
            "position_sec": round(self.effective_position(), 2),
            "server_ts": time.time(),
        }


class JamManager:
    """In-memory real-time WebSocket room coordinator for Jam Sessions."""

    def __init__(self) -> None:
        self._rooms: dict[str, JamRoom] = {}

    def create_room(self, name: str, host_user_id: str, host_username: str) -> JamRoom:
        alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
        code = "".join(secrets.choice(alphabet) for _ in range(6))
        while code in self._rooms:
            code = "".join(secrets.choice(alphabet) for _ in range(6))
        room = JamRoom(
            room_code=code,
            name=name,
            host_user_id=host_user_id,
            host_username=host_username,
        )
        self._rooms[code] = room
        return room

    def get_room(self, room_code: str) -> JamRoom | None:
        return self._rooms.get(room_code.upper().strip())

    async def join(
        self, room_code: str, user_id: str, username: str, websocket: WebSocket
    ) -> JamRoom | None:
        room = self.get_room(room_code)
        if room is None:
            return None
        await websocket.accept()
        room.participants[user_id] = JamParticipant(
            user_id=user_id,
            username=username,
            websocket=websocket,
        )
        await self.broadcast(room)
        return room

    async def leave(self, room_code: str, user_id: str) -> None:
        room = self.get_room(room_code)
        if room is None:
            return
        room.participants.pop(user_id, None)
        if not room.participants:
            # Keep room alive briefly or keep empty room available until server restart
            return
        await self.broadcast(room)

    async def handle_event(self, room: JamRoom, user_id: str, payload: dict[str, Any]) -> None:
        action = payload.get("type")
        now = time.time()

        if action == "play_track":
            track = payload.get("track")
            if isinstance(track, dict):
                queue = payload.get("queue")
                if isinstance(queue, list) and queue:
                    room.queue = queue
                    room.queue_index = int(payload.get("index", 0))
                else:
                    room.queue = [track]
                    room.queue_index = 0
                room.current_track = track
                room.is_playing = True
                room.position_sec = 0.0
                room.updated_at = now
        elif action == "add_to_queue":
            track = payload.get("track")
            if isinstance(track, dict):
                room.queue.append(track)
                if room.current_track is None:
                    room.current_track = track
                    room.queue_index = 0
                    room.is_playing = True
                    room.position_sec = 0.0
                    room.updated_at = now
        elif action == "pause":
            room.position_sec = room.effective_position()
            room.is_playing = False
            room.updated_at = now
        elif action == "resume":
            room.is_playing = True
            room.updated_at = now
        elif action == "seek":
            pos = float(payload.get("position_sec", 0.0))
            room.position_sec = max(0.0, pos)
            room.updated_at = now
        elif action == "skip_next":
            if room.queue and room.queue_index + 1 < len(room.queue):
                room.queue_index += 1
                room.current_track = room.queue[room.queue_index]
                room.position_sec = 0.0
                room.is_playing = True
                room.updated_at = now
        elif action == "skip_prev":
            if room.queue and room.queue_index > 0:
                room.queue_index -= 1
                room.current_track = room.queue[room.queue_index]
                room.position_sec = 0.0
                room.is_playing = True
                room.updated_at = now
        elif action == "ping":
            participant = room.participants.get(user_id)
            if participant:
                await participant.websocket.send_json(room.to_snapshot())
            return

        await self.broadcast(room)

    async def broadcast(self, room: JamRoom) -> None:
        snapshot = room.to_snapshot()
        dead_ids: list[str] = []
        for uid, participant in list(room.participants.items()):
            try:
                await participant.websocket.send_json(snapshot)
            except Exception:
                dead_ids.append(uid)
        for uid in dead_ids:
            room.participants.pop(uid, None)
