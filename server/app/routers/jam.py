"""Jam Session (Listen-Together) REST and WebSocket endpoints."""

from fastapi import APIRouter, Depends, HTTPException, Query, Request, WebSocket, WebSocketDisconnect, status

from ..config import Settings, get_settings
from ..models import JamRoomCreateRequest, JamRoomOut, UserOut
from ..security import authenticate_ws_token, get_current_user, get_db

router = APIRouter(tags=["jam"])


@router.post("/api/jam/rooms", response_model=JamRoomOut, status_code=status.HTTP_201_CREATED)
async def create_jam_room(
    payload: JamRoomCreateRequest,
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> JamRoomOut:
    jam = request.app.state.jam
    room = jam.create_room(payload.name, user.id, user.username)
    return JamRoomOut(
        room_code=room.room_code,
        name=room.name,
        host_user_id=room.host_user_id,
        host_username=room.host_username,
        participant_count=len(room.participants),
        is_playing=room.is_playing,
        position_sec=room.effective_position(),
        current_track=room.current_track,
        queue=room.queue,
    )


@router.get("/api/jam/rooms/{room_code}", response_model=JamRoomOut)
async def get_jam_room(
    room_code: str,
    request: Request,
    _user: UserOut = Depends(get_current_user),
) -> JamRoomOut:
    jam = request.app.state.jam
    room = jam.get_room(room_code)
    if room is None:
        raise HTTPException(status_code=404, detail="Jam room not found")
    return JamRoomOut(
        room_code=room.room_code,
        name=room.name,
        host_user_id=room.host_user_id,
        host_username=room.host_username,
        participant_count=len(room.participants),
        is_playing=room.is_playing,
        position_sec=room.effective_position(),
        current_track=room.current_track,
        queue=room.queue,
    )


@router.websocket("/ws/jam/{room_code}")
async def jam_websocket(
    websocket: WebSocket,
    room_code: str,
    token: str | None = Query(default=None),
    settings: Settings = Depends(get_settings),
) -> None:
    db = websocket.app.state.db
    jam = websocket.app.state.jam
    user = await authenticate_ws_token(token, db, settings)
    if user is None:
        await websocket.close(code=4401, reason="Unauthorized")
        return

    room = await jam.join(room_code, user.id, user.username, websocket)
    if room is None:
        await websocket.close(code=4404, reason="Room not found")
        return

    try:
        while True:
            data = await websocket.receive_json()
            if isinstance(data, dict):
                await jam.handle_event(room, user.id, data)
    except WebSocketDisconnect:
        await jam.leave(room.room_code, user.id)
    except Exception:
        await jam.leave(room.room_code, user.id)
