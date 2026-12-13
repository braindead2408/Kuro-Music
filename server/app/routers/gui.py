"""Backend Web GUI routes and admin overview diagnostics."""

from pathlib import Path

from fastapi import APIRouter, Depends, Query, Request, status
from fastapi.responses import FileResponse, RedirectResponse

from ..config import Settings, get_settings
from ..models import UserOut
from ..security import get_db, require_admin
from ..services.log_buffer import get_log_buffer

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"

router = APIRouter(tags=["gui"])


@router.get("/", include_in_schema=False)
async def gui_index() -> FileResponse:
    return FileResponse(
        STATIC_DIR / "index.html",
        media_type="text/html",
        headers={"Cache-Control": "no-cache"},
    )


@router.get("/gui", include_in_schema=False)
@router.get("/admin", include_in_schema=False)
async def gui_redirect() -> RedirectResponse:
    return RedirectResponse(url="/", status_code=307)


@router.get("/favicon.ico", include_in_schema=False)
async def favicon() -> FileResponse:
    return FileResponse(
        STATIC_DIR / "logo.svg",
        media_type="image/svg+xml",
        headers={"Cache-Control": "public, max-age=86400"},
    )


@router.get("/api/admin/overview")
async def admin_overview(
    request: Request,
    _admin: UserOut = Depends(require_admin),
    settings: Settings = Depends(get_settings),
) -> dict:
    db = get_db(request)

    async with db.conn.execute(
        "SELECT id, username, role, created_at FROM users ORDER BY created_at ASC"
    ) as cur:
        users = [dict(row) for row in await cur.fetchall()]

    async with db.conn.execute(
        """
        SELECT
            COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN source = 'local' THEN 1 ELSE 0 END), 0) AS local_count,
            COALESCE(SUM(CASE WHEN source = 'ytm_saved' THEN 1 ELSE 0 END), 0) AS ytm_saved_count,
            COALESCE(SUM(duration), 0) AS total_duration
        FROM tracks
        """
    ) as cur:
        track_stats = dict(await cur.fetchone())

    async with db.conn.execute("SELECT COUNT(*) AS cnt FROM playlists") as cur:
        playlists_total = (await cur.fetchone())["cnt"]

    async with db.conn.execute("SELECT COUNT(*) AS cnt FROM favorites") as cur:
        favorites_total = (await cur.fetchone())["cnt"]

    async with db.conn.execute("SELECT COUNT(*) AS cnt FROM play_history") as cur:
        history_total = (await cur.fetchone())["cnt"]

    async with db.conn.execute(
        """
        SELECT
            COUNT(*) AS total,
            COALESCE(SUM(CASE WHEN used_by IS NULL THEN 1 ELSE 0 END), 0) AS unused
        FROM invite_codes
        """
    ) as cur:
        invite_stats = dict(await cur.fetchone())

    async with db.conn.execute(
        """
        SELECT id, user_id, video_id, status, title, artist, track_id, error, created_at, updated_at
        FROM download_jobs
        ORDER BY created_at DESC
        LIMIT 20
        """
    ) as cur:
        recent_jobs = [dict(row) for row in await cur.fetchall()]

    jam_manager = request.app.state.jam
    jam_rooms = [
        {
            "room_code": room.room_code,
            "name": room.name,
            "host_username": room.host_username,
            "participant_count": len(room.participants),
            "is_playing": room.is_playing,
            "position_sec": round(room.effective_position(), 2),
            "current_track": room.current_track,
        }
        for room in jam_manager._rooms.values()
    ]

    tunnel_sync = getattr(request.app.state, "tunnel_sync", None)
    tunnel_info = tunnel_sync.status_dict() if tunnel_sync else {}

    return {
        "users": users,
        "tunnel": tunnel_info,
        "stats": {
            "tracks_total": track_stats["total"],
            "tracks_local": track_stats["local_count"],
            "tracks_ytm_saved": track_stats["ytm_saved_count"],
            "total_duration_sec": round(track_stats["total_duration"] or 0, 1),
            "playlists_total": playlists_total,
            "favorites_total": favorites_total,
            "history_total": history_total,
            "invites_total": invite_stats["total"],
            "invites_unused": invite_stats["unused"],
            "active_jam_rooms": len(jam_rooms),
        },
        "jam_rooms": jam_rooms,
        "recent_jobs": recent_jobs,
        "config": {
            "port": settings.port,
            "max_transcode_bitrate": settings.max_transcode_bitrate,
            "allow_registration": settings.allow_registration,
            "access_token_expire_minutes": settings.access_token_expire_minutes,
            "refresh_token_expire_days": settings.refresh_token_expire_days,
            "ytm_cache_max_size": settings.ytm_cache_max_size,
            "ytm_cache_ttl_seconds": settings.ytm_cache_ttl_seconds,
            "log_level": settings.log_level,
            "music_dir": str(settings.music_dir),
            "config_dir": str(settings.config_dir),
            "downloads_dir": str(settings.downloads_dir),
        },
    }


@router.get("/api/admin/logs")
async def get_admin_logs(
    level: str | None = Query(default=None, pattern=r"^(DEBUG|INFO|WARNING|ERROR|CRITICAL)$"),
    q: str | None = Query(default=None, max_length=200),
    since_seq: int = Query(default=0, ge=0),
    limit: int = Query(default=200, ge=1, le=500),
    _admin: UserOut = Depends(require_admin),
) -> dict:
    return get_log_buffer().query(level=level, q=q, since_seq=since_seq, limit=limit)


@router.delete("/api/admin/logs", status_code=status.HTTP_204_NO_CONTENT)
async def clear_admin_logs(
    _admin: UserOut = Depends(require_admin),
) -> None:
    get_log_buffer().clear()


@router.get("/api/admin/analytics")
async def get_admin_analytics(
    request: Request,
    window: str = Query(default="7d", pattern=r"^(24h|7d|30d)$"),
    sync: bool = Query(default=False),
    _admin: UserOut = Depends(require_admin),
) -> dict:
    telemetry = getattr(request.app.state, "telemetry", None)
    if telemetry is None:
        return {"error": "Telemetry service unavailable"}

    await telemetry.sync_from_worker(force=sync)
    return await telemetry.get_analytics_report(
        window=window,
        tunnel_sync=getattr(request.app.state, "tunnel_sync", None),
        ytm_service=getattr(request.app.state, "ytm", None),
        jam_manager=getattr(request.app.state, "jam", None),
    )


@router.post("/api/admin/analytics/sync")
async def sync_admin_analytics(
    request: Request,
    _admin: UserOut = Depends(require_admin),
) -> dict:
    telemetry = getattr(request.app.state, "telemetry", None)
    if telemetry is None:
        return {"synced": False, "reason": "Telemetry service unavailable"}
    return await telemetry.sync_from_worker(force=True)


@router.get("/api/admin/server-url")
async def get_admin_server_url(
    request: Request,
    _admin: UserOut = Depends(require_admin),
) -> dict:
    tunnel_sync = getattr(request.app.state, "tunnel_sync", None)
    return tunnel_sync.status_dict() if tunnel_sync else {}


@router.post("/api/admin/server-url/notify")
async def notify_admin_server_url(
    request: Request,
    _admin: UserOut = Depends(require_admin),
) -> dict:
    tunnel_sync = getattr(request.app.state, "tunnel_sync", None)
    if tunnel_sync is None:
        return {"sent": False, "reason": "TunnelSyncService unavailable"}
    return await tunnel_sync.send_server_url_now()

