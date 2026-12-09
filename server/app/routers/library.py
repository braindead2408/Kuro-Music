"""Local library browsing, search, cover art, and manual scan endpoints."""

from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import FileResponse

from ..config import Settings, get_settings
from ..models import TrackOut, UserOut
from ..security import get_current_user, get_db, require_admin, utc_iso
from ..services.library_scanner import row_to_track_out

router = APIRouter(prefix="/api/library", tags=["library"])


@router.get("/tracks", response_model=list[TrackOut])
async def list_tracks(
    request: Request,
    q: str | None = Query(default=None, max_length=200),
    artist: str | None = Query(default=None, max_length=200),
    album: str | None = Query(default=None, max_length=200),
    sort: str = Query(default="recent", pattern=r"^(recent|title|artist|album)$"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _user: UserOut = Depends(get_current_user),
) -> list[TrackOut]:
    db = get_db(request)
    clauses: list[str] = ["id NOT IN (SELECT track_id FROM user_removed_tracks WHERE user_id = ?)"]
    params: list[object] = [_user.id]

    if q:
        like = f"%{q.strip()}%"
        clauses.append("(title LIKE ? OR artist LIKE ? OR album LIKE ?)")
        params.extend([like, like, like])
    if artist:
        clauses.append("artist = ?")
        params.append(artist)
    if album:
        clauses.append("album = ?")
        params.append(album)

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    order_map = {
        "recent": "created_at DESC",
        "title": "title COLLATE NOCASE ASC",
        "artist": "artist COLLATE NOCASE ASC, album COLLATE NOCASE ASC, track_number ASC",
        "album": "album COLLATE NOCASE ASC, disc_number ASC, track_number ASC",
    }
    order_sql = order_map[sort]

    sql = f"SELECT * FROM tracks {where_sql} ORDER BY {order_sql} LIMIT ? OFFSET ?"
    params.extend([limit, offset])

    async with db.conn.execute(sql, tuple(params)) as cur:
        rows = await cur.fetchall()
    return [row_to_track_out(r) for r in rows]


@router.get("/tracks/{track_id}", response_model=TrackOut)
async def get_track(
    track_id: str,
    request: Request,
    _user: UserOut = Depends(get_current_user),
) -> TrackOut:
    db = get_db(request)
    async with db.conn.execute("SELECT * FROM tracks WHERE id = ?", (track_id,)) as cur:
        row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Track not found")
    return row_to_track_out(row)


@router.get("/tracks/{track_id}/lyrics")
async def get_track_lyrics(
    track_id: str,
    request: Request,
    settings: Settings = Depends(get_settings),
    _user: UserOut = Depends(get_current_user),
) -> dict[str, str | None]:
    db = get_db(request)
    async with db.conn.execute(
        "SELECT file_path, lyrics_lrc FROM tracks WHERE id = ?",
        (track_id,),
    ) as cur:
        row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Track not found")

    if row["lyrics_lrc"]:
        return {"synced_lrc": row["lyrics_lrc"]}

    lrc_path = (settings.music_dir / row["file_path"]).with_suffix(".lrc")
    if lrc_path.is_file():
        return {"synced_lrc": lrc_path.read_text(encoding="utf-8", errors="ignore")}
    return {"synced_lrc": None}


@router.get("/albums")
async def list_albums(
    request: Request,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _user: UserOut = Depends(get_current_user),
) -> list[dict]:
    db = get_db(request)
    async with db.conn.execute(
        """
        SELECT album,
               COALESCE(album_artist, artist) AS artist,
               COUNT(*) AS track_count,
               SUM(duration) AS total_duration,
               MAX(year) AS year,
               MAX(cover_hash) AS cover_hash
        FROM tracks
        WHERE id NOT IN (SELECT track_id FROM user_removed_tracks WHERE user_id = ?)
        GROUP BY album, COALESCE(album_artist, artist)
        ORDER BY MAX(created_at) DESC
        LIMIT ? OFFSET ?
        """,
        (_user.id, limit, offset),
    ) as cur:
        rows = await cur.fetchall()

    return [
        {
            "album": r["album"],
            "artist": r["artist"],
            "track_count": r["track_count"],
            "total_duration": r["total_duration"] or 0,
            "year": r["year"],
            "cover_url": f"/api/library/covers/{r['cover_hash']}.webp" if r["cover_hash"] else None,
            "cover_thumb_url": f"/api/library/covers/{r['cover_hash']}_sm.webp" if r["cover_hash"] else None,
        }
        for r in rows
    ]


@router.get("/artists")
async def list_artists(
    request: Request,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _user: UserOut = Depends(get_current_user),
) -> list[dict]:
    db = get_db(request)
    async with db.conn.execute(
        """
        SELECT artist,
               COUNT(*) AS track_count,
               COUNT(DISTINCT album) AS album_count,
               MAX(cover_hash) AS cover_hash
        FROM tracks
        WHERE id NOT IN (SELECT track_id FROM user_removed_tracks WHERE user_id = ?)
        GROUP BY artist
        ORDER BY artist COLLATE NOCASE ASC
        LIMIT ? OFFSET ?
        """,
        (_user.id, limit, offset),
    ) as cur:
        rows = await cur.fetchall()

    return [
        {
            "artist": r["artist"],
            "track_count": r["track_count"],
            "album_count": r["album_count"],
            "cover_thumb_url": f"/api/library/covers/{r['cover_hash']}_sm.webp" if r["cover_hash"] else None,
        }
        for r in rows
    ]


@router.get("/covers/{filename}")
async def get_cover(
    filename: str,
    settings: Settings = Depends(get_settings),
) -> FileResponse:
    # Prevent path traversal by forcing basename resolution
    safe_name = Path(filename).name
    if safe_name != filename or not safe_name.endswith(".webp"):
        raise HTTPException(status_code=400, detail="Invalid cover filename")

    cover_path = (settings.covers_dir / safe_name).resolve()
    if not str(cover_path).startswith(str(settings.covers_dir.resolve())) or not cover_path.is_file():
        raise HTTPException(status_code=404, detail="Cover art not found")

    return FileResponse(
        cover_path,
        media_type="image/webp",
        headers={"Cache-Control": "public, max-age=31536000, immutable"},
    )


@router.post("/scan")
async def trigger_scan(
    request: Request,
    _admin: UserOut = Depends(require_admin),
) -> dict[str, int]:
    scanner = request.app.state.scanner
    return await scanner.scan_all()


@router.post("/tracks/{track_id}/hd-cover", response_model=TrackOut)
async def refresh_track_hd_cover(
    track_id: str,
    request: Request,
    _user: UserOut = Depends(get_current_user),
) -> TrackOut:
    ytm = request.app.state.ytm
    await ytm.refresh_track_hd_cover(track_id)
    db = get_db(request)
    async with db.conn.execute("SELECT * FROM tracks WHERE id = ?", (track_id,)) as cur:
        row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Track not found")
    return row_to_track_out(row)


@router.post("/refresh-hd-covers")
async def refresh_all_hd_covers(
    request: Request,
    _admin: UserOut = Depends(require_admin),
) -> dict[str, int]:
    ytm = request.app.state.ytm
    return await ytm.refresh_all_hd_covers()


@router.delete("/tracks/{track_id}")
async def remove_track_for_account(
    track_id: str,
    request: Request,
    user: UserOut = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, object]:
    db = get_db(request)
    async with db.conn.execute(
        "SELECT id, file_path, cover_hash, source FROM tracks WHERE id = ?",
        (track_id,),
    ) as cur:
        row = await cur.fetchone()

    if row is None:
        raise HTTPException(status_code=404, detail="Track not found")

    is_admin = user.role == "admin"
    async with db.conn.execute(
        "SELECT 1 FROM download_jobs WHERE track_id = ? AND user_id = ? LIMIT 1",
        (track_id, user.id),
    ) as cur:
        saved_by_user = await cur.fetchone() is not None

    async with db.conn.execute(
        """
        SELECT 1 FROM favorites WHERE track_id = ? AND user_id != ?
        UNION ALL
        SELECT 1 FROM download_jobs WHERE track_id = ? AND user_id != ?
        UNION ALL
        SELECT 1 FROM playlist_items pi
        JOIN playlists p ON p.id = pi.playlist_id
        WHERE pi.track_id = ? AND p.user_id != ?
        LIMIT 1
        """,
        (track_id, user.id, track_id, user.id, track_id, user.id),
    ) as cur:
        used_by_others = await cur.fetchone() is not None

    can_delete_file = is_admin or (saved_by_user and not used_by_others)

    async with db.transaction() as conn:
        await conn.execute(
            "DELETE FROM favorites WHERE user_id = ? AND track_id = ?",
            (user.id, track_id),
        )
        await conn.execute(
            "DELETE FROM play_history WHERE user_id = ? AND track_id = ?",
            (user.id, track_id),
        )
        await conn.execute(
            """
            DELETE FROM playlist_items
            WHERE track_id = ? AND playlist_id IN (SELECT id FROM playlists WHERE user_id = ?)
            """,
            (track_id, user.id),
        )
        await conn.execute(
            "DELETE FROM download_jobs WHERE user_id = ? AND track_id = ?",
            (user.id, track_id),
        )

        if can_delete_file:
            await conn.execute("DELETE FROM tracks WHERE id = ?", (track_id,))
        else:
            await conn.execute(
                """
                INSERT INTO user_removed_tracks (user_id, track_id, removed_at)
                VALUES (?, ?, ?)
                ON CONFLICT(user_id, track_id) DO NOTHING
                """,
                (user.id, track_id, utc_iso()),
            )

    file_deleted = False
    if can_delete_file:
        music_root = settings.music_dir.resolve()
        full_path = (settings.music_dir / row["file_path"]).resolve()
        if str(full_path).startswith(str(music_root)) and full_path.is_file():
            try:
                full_path.unlink()
                file_deleted = True
            except OSError:
                pass
            lrc_path = full_path.with_suffix(".lrc")
            if lrc_path.is_file():
                try:
                    lrc_path.unlink()
                except OSError:
                    pass

        cover_hash = row["cover_hash"]
        if cover_hash:
            async with db.conn.execute(
                "SELECT 1 FROM tracks WHERE cover_hash = ? LIMIT 1",
                (cover_hash,),
            ) as cur:
                still_used = await cur.fetchone() is not None
            if not still_used:
                for suffix in (f"{cover_hash}.webp", f"{cover_hash}_sm.webp"):
                    cov = settings.covers_dir / suffix
                    if cov.is_file():
                        try:
                            cov.unlink()
                        except OSError:
                            pass

    return {
        "status": "deleted_from_server" if can_delete_file else "removed_for_account",
        "track_id": track_id,
        "file_deleted": file_deleted,
    }
