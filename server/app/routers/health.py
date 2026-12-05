"""Health and diagnostics endpoint."""

import shutil

from fastapi import APIRouter, Depends, Request

from .. import __version__
from ..config import Settings, get_settings
from ..models import HealthOut
from ..security import get_db

router = APIRouter(prefix="/api", tags=["health"])


@router.get("/health", response_model=HealthOut)
async def health_check(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> HealthOut:
    db = get_db(request)

    async with db.conn.execute("SELECT COUNT(*) AS cnt FROM tracks") as cur:
        track_count = (await cur.fetchone())["cnt"]

    async with db.conn.execute("SELECT COUNT(*) AS cnt FROM users") as cur:
        user_count = (await cur.fetchone())["cnt"]

    target_dir = settings.music_dir if settings.music_dir.exists() else settings.config_dir
    usage = shutil.disk_usage(target_dir)

    yt_dlp_version: str | None = None
    yt_dlp_available = False
    try:
        from yt_dlp.version import __version__ as ytdlp_ver

        yt_dlp_version = ytdlp_ver
        yt_dlp_available = True
    except Exception:
        pass

    ffmpeg_available = shutil.which("ffmpeg") is not None

    return HealthOut(
        status="ok",
        version=__version__,
        library_track_count=track_count,
        disk_total_bytes=usage.total,
        disk_used_bytes=usage.used,
        disk_free_bytes=usage.free,
        yt_dlp_available=yt_dlp_available,
        yt_dlp_version=yt_dlp_version,
        ffmpeg_available=ffmpeg_available,
        registration_open=settings.allow_registration,
        setup_required=user_count == 0,
    )
