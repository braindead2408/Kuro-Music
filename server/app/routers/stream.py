"""Local audio streaming endpoint with HTTP 206 Range and ffmpeg transcoding."""

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response

from ..config import Settings, get_settings
from ..models import UserOut
from ..security import get_current_user, get_db
from ..services.streaming import stream_local_original, stream_local_transcoded

router = APIRouter(prefix="/api/stream", tags=["streaming"])


@router.api_route("/local/{track_id}", methods=["GET", "HEAD"])
async def stream_local_track(
    track_id: str,
    request: Request,
    quality: Literal["original", "medium", "low"] = Query(default="original"),
    seek: float | None = Query(default=None, ge=0.0),
    _user: UserOut = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> Response:
    db = get_db(request)
    async with db.conn.execute(
        "SELECT file_path FROM tracks WHERE id = ?",
        (track_id,),
    ) as cur:
        row = await cur.fetchone()

    if row is None:
        raise HTTPException(status_code=404, detail="Track not found")

    full_path = (settings.music_dir / row["file_path"]).resolve()
    if not str(full_path).startswith(str(settings.music_dir.resolve())):
        raise HTTPException(status_code=403, detail="Invalid track path")

    if quality == "original":
        return stream_local_original(full_path, request)

    if request.method == "HEAD":
        return Response(status_code=200, media_type="audio/mpeg")

    return await stream_local_transcoded(
        file_path=full_path,
        quality=quality,
        max_bitrate=settings.max_transcode_bitrate,
        seek_seconds=seek,
    )
