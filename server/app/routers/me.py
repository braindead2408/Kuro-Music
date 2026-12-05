"""Per-user favorites, play history, and unified playlists (local + YouTube Music)."""

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from ..models import (
    FavoriteOut,
    FavoriteToggleRequest,
    PlayHistoryCreate,
    PlayHistoryOut,
    PlaylistCreate,
    PlaylistDetailOut,
    PlaylistItemAdd,
    PlaylistItemOut,
    PlaylistOut,
    PlaylistUpdate,
    UserOut,
)
from ..security import get_current_user, get_db, utc_iso

router = APIRouter(prefix="/api/me", tags=["user-library"])


def _build_item_key(source_type: str, track_id: str | None, ytm_video_id: str | None) -> str:
    if source_type == "local":
        if not track_id:
            raise HTTPException(status_code=400, detail="track_id is required for local tracks")
        return f"local:{track_id}"
    if not ytm_video_id:
        raise HTTPException(status_code=400, detail="ytm_video_id is required for YT Music tracks")
    return f"ytm:{ytm_video_id}"


# ------------------------------------------------------------------------------
# Favorites
# ------------------------------------------------------------------------------
@router.get("/favorites", response_model=list[FavoriteOut])
async def list_favorites(
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> list[FavoriteOut]:
    db = get_db(request)
    async with db.conn.execute(
        """
        SELECT item_key, source_type, track_id, ytm_video_id, title, artist, album,
               duration, cover_url, created_at
        FROM favorites
        WHERE user_id = ?
        ORDER BY created_at DESC
        """,
        (user.id,),
    ) as cur:
        rows = await cur.fetchall()
    return [FavoriteOut(**dict(row)) for row in rows]


@router.post("/favorites/toggle")
async def toggle_favorite(
    payload: FavoriteToggleRequest,
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> dict:
    db = get_db(request)
    item_key = _build_item_key(payload.source_type, payload.track_id, payload.ytm_video_id)

    async with db.conn.execute(
        "SELECT 1 FROM favorites WHERE user_id = ? AND item_key = ?",
        (user.id, item_key),
    ) as cur:
        exists = await cur.fetchone() is not None

    if exists:
        await db.conn.execute(
            "DELETE FROM favorites WHERE user_id = ? AND item_key = ?",
            (user.id, item_key),
        )
        await db.conn.commit()
        return {"favorited": False, "item_key": item_key}

    now_iso = utc_iso()
    await db.conn.execute(
        """
        INSERT INTO favorites (
            user_id, item_key, source_type, track_id, ytm_video_id,
            title, artist, album, duration, cover_url, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            user.id,
            item_key,
            payload.source_type,
            payload.track_id,
            payload.ytm_video_id,
            payload.title,
            payload.artist,
            payload.album,
            payload.duration,
            payload.cover_url,
            now_iso,
        ),
    )
    await db.conn.commit()
    return {"favorited": True, "item_key": item_key}


# ------------------------------------------------------------------------------
# Play History
# ------------------------------------------------------------------------------
@router.get("/history", response_model=list[PlayHistoryOut])
async def get_history(
    request: Request,
    limit: int = Query(default=40, ge=1, le=200),
    user: UserOut = Depends(get_current_user),
) -> list[PlayHistoryOut]:
    db = get_db(request)
    async with db.conn.execute(
        """
        SELECT id, source_type, track_id, ytm_video_id, title, artist, album,
               duration, cover_url, played_at
        FROM play_history
        WHERE user_id = ?
        ORDER BY played_at DESC
        LIMIT ?
        """,
        (user.id, limit),
    ) as cur:
        rows = await cur.fetchall()
    return [PlayHistoryOut(**dict(row)) for row in rows]


@router.post("/history", response_model=PlayHistoryOut, status_code=status.HTTP_201_CREATED)
async def record_play(
    payload: PlayHistoryCreate,
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> PlayHistoryOut:
    _build_item_key(payload.source_type, payload.track_id, payload.ytm_video_id)
    db = get_db(request)
    now_iso = utc_iso()
    cur = await db.conn.execute(
        """
        INSERT INTO play_history (
            user_id, source_type, track_id, ytm_video_id,
            title, artist, album, duration, cover_url, played_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            user.id,
            payload.source_type,
            payload.track_id,
            payload.ytm_video_id,
            payload.title,
            payload.artist,
            payload.album,
            payload.duration,
            payload.cover_url,
            now_iso,
        ),
    )
    await db.conn.commit()
    return PlayHistoryOut(
        id=cur.lastrowid or 0,
        source_type=payload.source_type,
        track_id=payload.track_id,
        ytm_video_id=payload.ytm_video_id,
        title=payload.title,
        artist=payload.artist,
        album=payload.album,
        duration=payload.duration,
        cover_url=payload.cover_url,
        played_at=now_iso,
    )


# ------------------------------------------------------------------------------
# Unified Playlists (Local + YouTube Music)
# ------------------------------------------------------------------------------
@router.get("/playlists", response_model=list[PlaylistOut])
async def list_playlists(
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> list[PlaylistOut]:
    db = get_db(request)
    async with db.conn.execute(
        """
        SELECT p.id, p.user_id, p.name, p.description, p.is_public, p.created_at, p.updated_at,
               COUNT(pi.id) AS item_count
        FROM playlists p
        LEFT JOIN playlist_items pi ON pi.playlist_id = p.id
        WHERE p.user_id = ? OR p.is_public = 1
        GROUP BY p.id
        ORDER BY p.updated_at DESC
        """,
        (user.id,),
    ) as cur:
        rows = await cur.fetchall()

    results: list[PlaylistOut] = []
    for row in rows:
        async with db.conn.execute(
            """
            SELECT DISTINCT cover_url FROM playlist_items
            WHERE playlist_id = ? AND cover_url IS NOT NULL
            ORDER BY position ASC
            LIMIT 4
            """,
            (row["id"],),
        ) as cov_cur:
            covers = [r["cover_url"] for r in await cov_cur.fetchall() if r["cover_url"]]

        results.append(
            PlaylistOut(
                id=row["id"],
                user_id=row["user_id"],
                name=row["name"],
                description=row["description"],
                is_public=bool(row["is_public"]),
                item_count=row["item_count"],
                cover_urls=covers,
                created_at=row["created_at"],
                updated_at=row["updated_at"],
            )
        )
    return results


@router.post("/playlists", response_model=PlaylistOut, status_code=status.HTTP_201_CREATED)
async def create_playlist(
    payload: PlaylistCreate,
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> PlaylistOut:
    db = get_db(request)
    pid = str(uuid.uuid4())
    now_iso = utc_iso()
    await db.conn.execute(
        """
        INSERT INTO playlists (id, user_id, name, description, is_public, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (pid, user.id, payload.name, payload.description, int(payload.is_public), now_iso, now_iso),
    )
    await db.conn.commit()
    return PlaylistOut(
        id=pid,
        user_id=user.id,
        name=payload.name,
        description=payload.description,
        is_public=payload.is_public,
        item_count=0,
        cover_urls=[],
        created_at=now_iso,
        updated_at=now_iso,
    )


@router.get("/playlists/{playlist_id}", response_model=PlaylistDetailOut)
async def get_playlist(
    playlist_id: str,
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> PlaylistDetailOut:
    db = get_db(request)
    async with db.conn.execute(
        "SELECT * FROM playlists WHERE id = ? AND (user_id = ? OR is_public = 1)",
        (playlist_id, user.id),
    ) as cur:
        pl = await cur.fetchone()
    if pl is None:
        raise HTTPException(status_code=404, detail="Playlist not found")

    async with db.conn.execute(
        "SELECT * FROM playlist_items WHERE playlist_id = ? ORDER BY position ASC",
        (playlist_id,),
    ) as cur:
        items = [PlaylistItemOut(**dict(r)) for r in await cur.fetchall()]

    covers = []
    for item in items:
        if item.cover_url and item.cover_url not in covers:
            covers.append(item.cover_url)
        if len(covers) >= 4:
            break

    return PlaylistDetailOut(
        id=pl["id"],
        user_id=pl["user_id"],
        name=pl["name"],
        description=pl["description"],
        is_public=bool(pl["is_public"]),
        item_count=len(items),
        cover_urls=covers,
        created_at=pl["created_at"],
        updated_at=pl["updated_at"],
        items=items,
    )


@router.patch("/playlists/{playlist_id}", response_model=PlaylistOut)
async def update_playlist(
    playlist_id: str,
    payload: PlaylistUpdate,
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> PlaylistOut:
    db = get_db(request)
    async with db.conn.execute(
        "SELECT * FROM playlists WHERE id = ? AND user_id = ?",
        (playlist_id, user.id),
    ) as cur:
        pl = await cur.fetchone()
    if pl is None:
        raise HTTPException(status_code=404, detail="Playlist not found")

    name = payload.name if payload.name is not None else pl["name"]
    description = payload.description if payload.description is not None else pl["description"]
    is_public = int(payload.is_public) if payload.is_public is not None else pl["is_public"]
    now_iso = utc_iso()

    await db.conn.execute(
        "UPDATE playlists SET name = ?, description = ?, is_public = ?, updated_at = ? WHERE id = ?",
        (name, description, is_public, now_iso, playlist_id),
    )
    await db.conn.commit()
    detail = await get_playlist(playlist_id, request, user)
    return PlaylistOut(**detail.model_dump(exclude={"items"}))


@router.delete("/playlists/{playlist_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_playlist(
    playlist_id: str,
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> None:
    db = get_db(request)
    cur = await db.conn.execute(
        "DELETE FROM playlists WHERE id = ? AND user_id = ?",
        (playlist_id, user.id),
    )
    await db.conn.commit()
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Playlist not found")


@router.post("/playlists/{playlist_id}/items", response_model=PlaylistItemOut, status_code=status.HTTP_201_CREATED)
async def add_playlist_item(
    playlist_id: str,
    payload: PlaylistItemAdd,
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> PlaylistItemOut:
    _build_item_key(payload.source_type, payload.track_id, payload.ytm_video_id)
    db = get_db(request)
    async with db.conn.execute(
        "SELECT id FROM playlists WHERE id = ? AND user_id = ?",
        (playlist_id, user.id),
    ) as cur:
        if await cur.fetchone() is None:
            raise HTTPException(status_code=404, detail="Playlist not found")

    async with db.conn.execute(
        "SELECT COALESCE(MAX(position), -1) + 1 AS next_pos FROM playlist_items WHERE playlist_id = ?",
        (playlist_id,),
    ) as cur:
        next_pos = (await cur.fetchone())["next_pos"]

    item_id = str(uuid.uuid4())
    now_iso = utc_iso()
    async with db.transaction() as conn:
        await conn.execute(
            """
            INSERT INTO playlist_items (
                id, playlist_id, position, source_type, track_id, ytm_video_id,
                title, artist, album, duration, cover_url, added_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                item_id,
                playlist_id,
                next_pos,
                payload.source_type,
                payload.track_id,
                payload.ytm_video_id,
                payload.title,
                payload.artist,
                payload.album,
                payload.duration,
                payload.cover_url,
                now_iso,
            ),
        )
        await conn.execute("UPDATE playlists SET updated_at = ? WHERE id = ?", (now_iso, playlist_id))

    return PlaylistItemOut(
        id=item_id,
        playlist_id=playlist_id,
        position=next_pos,
        source_type=payload.source_type,
        track_id=payload.track_id,
        ytm_video_id=payload.ytm_video_id,
        title=payload.title,
        artist=payload.artist,
        album=payload.album,
        duration=payload.duration,
        cover_url=payload.cover_url,
        added_at=now_iso,
    )


@router.delete("/playlists/{playlist_id}/items/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_playlist_item(
    playlist_id: str,
    item_id: str,
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> None:
    db = get_db(request)
    async with db.conn.execute(
        "SELECT id FROM playlists WHERE id = ? AND user_id = ?",
        (playlist_id, user.id),
    ) as cur:
        if await cur.fetchone() is None:
            raise HTTPException(status_code=404, detail="Playlist not found")

    cur = await db.conn.execute(
        "DELETE FROM playlist_items WHERE id = ? AND playlist_id = ?",
        (item_id, playlist_id),
    )
    await db.conn.commit()
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Playlist item not found")
