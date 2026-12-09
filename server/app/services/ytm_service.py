"""YouTube Music search, encrypted user auth, stream proxy, lyrics, and auto-mirroring."""

import asyncio
import json
import logging
import re
import shutil
import time
import urllib.parse
import uuid
from collections import OrderedDict
from dataclasses import dataclass
from pathlib import Path
from typing import Any, AsyncIterator

import httpx
from fastapi import HTTPException, Request, Response, status
from fastapi.responses import StreamingResponse
from yt_dlp import YoutubeDL
from ytmusicapi import YTMusic
from ytmusicapi.helpers import get_authorization

from ..config import Settings
from ..database import Database
from ..models import (
    DownloadJobOut,
    MirroredPlaylistOut,
    YTMAuthConnectRequest,
    YTMAuthStatusOut,
    YTMPlaylistSummaryOut,
    YTMTrackOut,
)
from ..security import decrypt_secret_payload, encrypt_secret_payload, utc_iso
from .library_scanner import LibraryScanner

logger = logging.getLogger("kuro.ytm")

DEFAULT_BROWSER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)


@dataclass
class CachedStreamInfo:
    video_id: str
    url: str
    mime_type: str
    http_headers: dict[str, str]
    content_length: int | None
    expires_at: float


class StreamURLCache:
    """Thread-safe LRU cache with per-entry TTL for YouTube Music audio stream URLs."""

    def __init__(self, max_size: int = 256, default_ttl: int = 14400) -> None:
        self.max_size = max(16, max_size)
        self.default_ttl = max(60, default_ttl)
        self._store: OrderedDict[str, CachedStreamInfo] = OrderedDict()
        self._lock = asyncio.Lock()

    async def get(self, video_id: str) -> CachedStreamInfo | None:
        async with self._lock:
            entry = self._store.get(video_id)
            if entry is None:
                return None
            if time.time() >= entry.expires_at:
                self._store.pop(video_id, None)
                return None
            self._store.move_to_end(video_id)
            return entry

    async def set(self, entry: CachedStreamInfo) -> None:
        async with self._lock:
            self._store[entry.video_id] = entry
            self._store.move_to_end(entry.video_id)
            while len(self._store) > self.max_size:
                self._store.popitem(last=False)

    async def invalidate(self, video_id: str) -> None:
        async with self._lock:
            self._store.pop(video_id, None)


def _extract_url_expiry(url: str, fallback_ttl: int) -> float:
    now = time.time()
    try:
        parsed = urllib.parse.urlparse(url)
        qs = urllib.parse.parse_qs(parsed.query)
        if "expire" in qs and qs["expire"]:
            exp = int(qs["expire"][0])
            return min(now + fallback_ttl, float(exp - 60))
    except Exception:
        pass
    return now + fallback_ttl


def _parse_duration_seconds(raw_duration: Any, duration_text: str | None) -> float | None:
    if isinstance(raw_duration, (int, float)):
        return float(raw_duration)
    if duration_text and ":" in duration_text:
        parts = duration_text.split(":")
        try:
            nums = [int(p) for p in parts]
            if len(nums) == 2:
                return float(nums[0] * 60 + nums[1])
            if len(nums) == 3:
                return float(nums[0] * 3600 + nums[1] * 60 + nums[2])
        except ValueError:
            return None
    return None


def upgrade_hd_cover_url(url: str | None) -> str | None:
    """Upgrade Google/YouTube Music thumbnail URLs to crisp 1200x1200 square HD artwork."""
    if not url:
        return None
    if "googleusercontent.com" in url or "ggpht.com" in url:
        # e.g. ...=w120-h120-l90-rj -> ...=w1200-h1200-l90-rj
        if "=" in url:
            base, _, suffix = url.rpartition("=")
            if re.match(r"^[whs]\d+", suffix):
                return f"{base}=w1200-h1200-l90-rj"
        return f"{url}=w1200-h1200-l90-rj"
    if "i.ytimg.com" in url:
        return re.sub(r"/(default|mqdefault|hqdefault|sddefault)\.jpg", "/maxresdefault.jpg", url)
    return url


def _pick_best_thumbnail(thumbnails: list[dict[str, Any]] | None) -> str | None:
    if not thumbnails:
        return None
    # Prefer square thumbnails (YTM album art) over rectangular video frames when available
    best = max(
        thumbnails,
        key=lambda t: (
            1 if (t.get("width") and t.get("width") == t.get("height")) else 0,
            (t.get("width") or 0) * (t.get("height") or 0),
        ),
    )
    return upgrade_hd_cover_url(best.get("url"))


def _sanitize_filename(value: str) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|]+', "_", value).strip()
    return cleaned[:100] or "Unknown"


def _parse_cookie_map(raw_cookies: str) -> dict[str, str]:
    parsed: dict[str, str] = {}
    for part in raw_cookies.split(";"):
        chunk = part.strip()
        if not chunk or "=" not in chunk:
            continue
        key, _, value = chunk.partition("=")
        parsed[key.strip()] = value.strip()
    return parsed


def build_browser_auth_payload(payload: YTMAuthConnectRequest) -> dict[str, str]:
    """Build ytmusicapi browser-auth header dictionary from captured Google/YouTube cookies."""
    cookies = payload.cookies.strip()
    cookie_map = _parse_cookie_map(cookies)
    sapisid = (
        cookie_map.get("__Secure-3PAPISID")
        or cookie_map.get("SAPISID")
        or cookie_map.get("__Secure-1PAPISID")
    )
    has_session_token = bool(sapisid) or any(
        k in cookie_map for k in ("SID", "__Secure-3PSID", "HSID", "SSID")
    )
    if not has_session_token or not sapisid:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "Captured cookies do not contain an authenticated Google/YouTube session "
                "(missing SAPISID / __Secure-3PAPISID)."
            ),
        )

    if "__Secure-3PAPISID" not in cookie_map:
        cookies = f"{cookies}; __Secure-3PAPISID={sapisid}"

    origin = "https://music.youtube.com"
    return {
        "Accept": "*/*",
        "Accept-Language": "en-US,en;q=0.9",
        "Authorization": get_authorization(f"{sapisid} {origin}"),
        "Content-Type": "application/json",
        "Origin": origin,
        "X-Origin": origin,
        "Referer": f"{origin}/",
        "User-Agent": (payload.user_agent or DEFAULT_BROWSER_UA).strip(),
        "X-Goog-AuthUser": payload.auth_user or "0",
        "Cookie": cookies,
    }


class YTMusicService:
    """Encapsulates YTMusic search, per-user encrypted auth, streaming, lyrics, and mirroring."""

    def __init__(self, db: Database, settings: Settings, scanner: LibraryScanner) -> None:
        self.db = db
        self.settings = settings
        self.scanner = scanner
        self.cache = StreamURLCache(
            max_size=settings.ytm_cache_max_size,
            default_ttl=settings.ytm_cache_ttl_seconds,
        )
        self._ytmusic: YTMusic | None = None
        self._http = httpx.AsyncClient(
            follow_redirects=True,
            timeout=httpx.Timeout(connect=10.0, read=60.0, write=30.0, pool=10.0),
        )
        self._queue: asyncio.Queue[tuple[str, str]] = asyncio.Queue()
        self._worker_task: asyncio.Task[None] | None = None
        self._mirror_task: asyncio.Task[None] | None = None

    def _get_ytmusic(self) -> YTMusic:
        if self._ytmusic is None:
            self._ytmusic = YTMusic()
        return self._ytmusic

    async def start(self) -> None:
        if self._worker_task is None:
            self._worker_task = asyncio.create_task(self._download_worker(), name="kuro-ytm-saver")
        if self._mirror_task is None:
            self._mirror_task = asyncio.create_task(self._mirror_sync_loop(), name="kuro-ytm-mirror")

    async def close(self) -> None:
        for task in (self._worker_task, self._mirror_task):
            if task is not None:
                task.cancel()
                try:
                    await task
                except asyncio.CancelledError:
                    pass
        self._worker_task = None
        self._mirror_task = None
        await self._http.aclose()

    # --------------------------------------------------------------------------
    # Per-User Encrypted Google / YouTube Music Auth
    # --------------------------------------------------------------------------
    async def connect_user_account(
        self, user_id: str, payload: YTMAuthConnectRequest
    ) -> YTMAuthStatusOut:
        auth_dict = build_browser_auth_payload(payload)
        auth_json = json.dumps(auth_dict)

        def _verify() -> str | None:
            ytm = YTMusic(auth=auth_json)
            info = ytm.get_account_info()
            return info.get("accountName") if isinstance(info, dict) else None

        try:
            account_label = await asyncio.to_thread(_verify)
        except Exception as exc:
            logger.warning("YTM account verification failed for user %s: %s", user_id, exc)
            cookie_map = _parse_cookie_map(payload.cookies)
            missing_httponly = not any(
                k in cookie_map for k in ("HSID", "SSID", "__Secure-1PSID", "__Secure-3PSID")
            )
            hint = (
                " Missing HttpOnly Google session cookies (HSID/SSID/__Secure-3PSID). "
                "Mobile WebView document.cookie cannot read HttpOnly cookies—paste your full "
                "Cookie header from desktop browser DevTools on music.youtube.com in the Web Console "
                "(YouTube Music -> YTM Session Auth)."
                if missing_httponly
                else ""
            )
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail=f"YouTube Music rejected these session cookies: {exc}.{hint}",
            ) from exc

        encrypted = encrypt_secret_payload(auth_json, self.settings)
        now_iso = utc_iso()
        await self.db.conn.execute(
            """
            INSERT INTO user_ytm_auth (user_id, encrypted_auth_json, account_label, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET
                encrypted_auth_json = excluded.encrypted_auth_json,
                account_label = excluded.account_label,
                updated_at = excluded.updated_at
            """,
            (user_id, encrypted, account_label or "YouTube Music Account", now_iso),
        )
        await self.db.conn.commit()
        return YTMAuthStatusOut(
            connected=True,
            account_label=account_label or "YouTube Music Account",
            updated_at=now_iso,
        )

    async def get_user_ytm_status(self, user_id: str) -> YTMAuthStatusOut:
        async with self.db.conn.execute(
            "SELECT account_label, updated_at FROM user_ytm_auth WHERE user_id = ?",
            (user_id,),
        ) as cur:
            row = await cur.fetchone()
        if row is None:
            return YTMAuthStatusOut(connected=False)
        return YTMAuthStatusOut(
            connected=True,
            account_label=row["account_label"],
            updated_at=row["updated_at"],
        )

    async def disconnect_user_account(self, user_id: str) -> None:
        await self.db.conn.execute("DELETE FROM user_ytm_auth WHERE user_id = ?", (user_id,))
        await self.db.conn.commit()

    async def _get_user_ytmusic(self, user_id: str, require_auth: bool = False) -> tuple[YTMusic, bool]:
        async with self.db.conn.execute(
            "SELECT encrypted_auth_json FROM user_ytm_auth WHERE user_id = ?",
            (user_id,),
        ) as cur:
            row = await cur.fetchone()
        if row is None:
            if require_auth:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Connect your YouTube Music account in Settings first.",
                )
            return self._get_ytmusic(), False

        auth_json = decrypt_secret_payload(row["encrypted_auth_json"], self.settings)
        return YTMusic(auth=auth_json), True

    async def _map_saved_track_ids(self, video_ids: list[str]) -> dict[str, str]:
        if not video_ids:
            return {}
        placeholders = ",".join("?" for _ in video_ids)
        async with self.db.conn.execute(
            f"SELECT id, ytm_video_id FROM tracks WHERE ytm_video_id IN ({placeholders})",
            tuple(video_ids),
        ) as cur:
            return {
                row["ytm_video_id"]: row["id"]
                for row in await cur.fetchall()
                if row["ytm_video_id"]
            }

    def _normalize_ytm_tracks(
        self, raw_tracks: list[dict[str, Any]], saved_map: dict[str, str]
    ) -> list[YTMTrackOut]:
        items: list[YTMTrackOut] = []
        for entry in raw_tracks:
            vid = entry.get("videoId")
            if not vid:
                continue
            artists = ", ".join(
                a.get("name", "") for a in entry.get("artists") or [] if a.get("name")
            )
            album_obj = entry.get("album")
            album_name = album_obj.get("name") if isinstance(album_obj, dict) else None
            duration = _parse_duration_seconds(entry.get("duration_seconds"), entry.get("duration"))
            items.append(
                YTMTrackOut(
                    video_id=vid,
                    title=entry.get("title") or "Unknown Title",
                    artist=artists or "Unknown Artist",
                    album=album_name,
                    duration=duration,
                    cover_url=_pick_best_thumbnail(entry.get("thumbnails")),
                    is_explicit=bool(entry.get("isExplicit")),
                    saved_track_id=saved_map.get(vid),
                )
            )
        return items

    # --------------------------------------------------------------------------
    # YTM Search, Personalized Home Hub, Library, Liked Songs, Two-Way Actions
    # --------------------------------------------------------------------------
    async def search(self, query: str, limit: int = 20) -> list[YTMTrackOut]:
        def _do_search() -> list[dict[str, Any]]:
            return self._get_ytmusic().search(query, filter="songs", limit=limit)

        try:
            raw_results = await asyncio.to_thread(_do_search)
        except Exception as exc:
            logger.warning("YTMusic search failed for %r: %s", query, exc)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"YouTube Music search failed: {exc}",
            ) from exc

        vids = [r.get("videoId") for r in raw_results if r.get("videoId")]
        saved_map = await self._map_saved_track_ids(vids)
        return self._normalize_ytm_tracks(raw_results, saved_map)

    async def get_home_hub(self, user_id: str) -> dict[str, Any]:
        ytm, is_connected = await self._get_user_ytmusic(user_id, require_auth=False)

        def _fetch_hub() -> dict[str, Any]:
            home_shelves = ytm.get_home(limit=6)
            mood_cats = ytm.get_mood_categories()
            return {"shelves": home_shelves, "moods": mood_cats}

        try:
            raw = await asyncio.to_thread(_fetch_hub)
        except Exception as exc:
            logger.warning("YTM home fetch failed: %s", exc)
            raw = {"shelves": [], "moods": {}}

        all_vids: list[str] = []
        for shelf in raw.get("shelves") or []:
            for item in shelf.get("contents") or []:
                if item.get("videoId"):
                    all_vids.append(item["videoId"])
        saved_map = await self._map_saved_track_ids(all_vids)

        shelves_out: list[dict[str, Any]] = []
        for shelf in raw.get("shelves") or []:
            tracks: list[dict[str, Any]] = []
            playlists: list[dict[str, Any]] = []
            for item in shelf.get("contents") or []:
                if item.get("videoId"):
                    tracks.extend(
                        t.model_dump() for t in self._normalize_ytm_tracks([item], saved_map)
                    )
                elif item.get("playlistId"):
                    playlists.append(
                        {
                            "playlist_id": item["playlistId"],
                            "title": item.get("title") or "Mix",
                            "subtitle": item.get("description")
                            or ", ".join(a.get("name", "") for a in item.get("artists") or []),
                            "cover_url": _pick_best_thumbnail(item.get("thumbnails")),
                        }
                    )
            if tracks or playlists:
                shelves_out.append(
                    {
                        "title": shelf.get("title") or "Recommended",
                        "tracks": tracks,
                        "playlists": playlists,
                    }
                )

        # Extract curated mood pills matching Chill, Workout, Focus, Late Night + others
        moods_out: list[dict[str, str]] = []
        for _group, entries in (raw.get("moods") or {}).items():
            for entry in entries or []:
                if entry.get("title") and entry.get("params"):
                    moods_out.append({"title": entry["title"], "params": entry["params"]})

        return {
            "connected": is_connected,
            "shelves": shelves_out,
            "moods": moods_out[:16],
        }

    async def get_mood_playlists(self, user_id: str, params: str) -> list[YTMPlaylistSummaryOut]:
        ytm, _ = await self._get_user_ytmusic(user_id, require_auth=False)
        try:
            raw = await asyncio.to_thread(ytm.get_mood_playlists, params)
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Failed to load mood playlists: {exc}") from exc

        async with self.db.conn.execute(
            "SELECT ytm_playlist_id FROM mirrored_ytm_playlists WHERE user_id = ? AND auto_mirror = 1",
            (user_id,),
        ) as cur:
            mirrored = {r["ytm_playlist_id"] for r in await cur.fetchall()}

        return [
            YTMPlaylistSummaryOut(
                playlist_id=p["playlistId"],
                title=p.get("title") or "Mood Mix",
                subtitle=p.get("description"),
                cover_url=_pick_best_thumbnail(p.get("thumbnails")),
                auto_mirror=p["playlistId"] in mirrored,
            )
            for p in raw or []
            if p.get("playlistId")
        ]

    async def get_user_library(self, user_id: str) -> dict[str, Any]:
        ytm, is_connected = await self._get_user_ytmusic(user_id, require_auth=False)
        if not is_connected:
            return {
                "connected": False,
                "playlists": [],
                "liked_songs": [],
                "subscribed_artists": [],
            }

        def _fetch() -> dict[str, Any]:
            playlists = ytm.get_library_playlists(limit=40)
            liked = ytm.get_liked_songs(limit=40)
            artists = ytm.get_library_subscriptions(limit=30)
            return {"playlists": playlists, "liked": liked, "artists": artists}

        try:
            raw = await asyncio.to_thread(_fetch)
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Failed to sync YouTube Music library: {exc}") from exc

        liked_raw = (raw.get("liked") or {}).get("tracks") or []
        saved_map = await self._map_saved_track_ids(
            [t.get("videoId") for t in liked_raw if t.get("videoId")]
        )

        async with self.db.conn.execute(
            "SELECT ytm_playlist_id FROM mirrored_ytm_playlists WHERE user_id = ? AND auto_mirror = 1",
            (user_id,),
        ) as cur:
            mirrored = {r["ytm_playlist_id"] for r in await cur.fetchall()}

        playlists = [
            YTMPlaylistSummaryOut(
                playlist_id=p["playlistId"],
                title=p.get("title") or "Untitled Playlist",
                subtitle=p.get("description"),
                cover_url=_pick_best_thumbnail(p.get("thumbnails")),
                track_count=p.get("count"),
                auto_mirror=p["playlistId"] in mirrored,
            ).model_dump()
            for p in raw.get("playlists") or []
            if p.get("playlistId")
        ]

        artists = [
            {
                "browse_id": a.get("browseId"),
                "artist": a.get("artist") or "Artist",
                "subscribers": a.get("subscribers"),
                "cover_url": _pick_best_thumbnail(a.get("thumbnails")),
            }
            for a in raw.get("artists") or []
        ]

        return {
            "connected": True,
            "playlists": playlists,
            "liked_songs": [t.model_dump() for t in self._normalize_ytm_tracks(liked_raw, saved_map)],
            "subscribed_artists": artists,
        }

    def _extract_playlist_via_ytdlp(self, playlist_id: str) -> dict[str, Any]:
        opts = {
            "quiet": True,
            "no_warnings": True,
            "extract_flat": "in_playlist",
            "skip_download": True,
            "ignoreerrors": True,
        }
        url = f"https://www.youtube.com/playlist?list={playlist_id}"
        with YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=False) or {}
        entries = info.get("entries") or []
        tracks: list[dict[str, Any]] = []
        for entry in entries:
            if not isinstance(entry, dict):
                continue
            vid = entry.get("id")
            if not vid or len(str(vid)) > 20:
                continue
            artist_name = entry.get("uploader") or entry.get("channel") or "Unknown Artist"
            thumbs = entry.get("thumbnails")
            if not thumbs and entry.get("thumbnail"):
                thumbs = [{"url": entry["thumbnail"], "width": 480, "height": 360}]
            tracks.append(
                {
                    "videoId": vid,
                    "title": entry.get("title") or "Unknown Title",
                    "artists": [{"name": artist_name}],
                    "duration_seconds": entry.get("duration"),
                    "thumbnails": thumbs,
                }
            )
        return {
            "title": info.get("title") or "Playlist",
            "description": info.get("description"),
            "thumbnails": info.get("thumbnails"),
            "tracks": tracks,
        }

    async def get_ytm_playlist_detail(self, user_id: str, playlist_id: str) -> dict[str, Any]:
        clean_id = playlist_id[2:] if playlist_id.startswith("VL") and len(playlist_id) > 4 else playlist_id
        ytm, _ = await self._get_user_ytmusic(user_id, require_auth=False)
        try:
            raw = await asyncio.to_thread(ytm.get_playlist, clean_id, None)
        except Exception as ytm_exc:
            logger.info("ytmusicapi get_playlist failed for %s (%s); trying yt-dlp fallback", clean_id, ytm_exc)
            try:
                raw = await asyncio.to_thread(self._extract_playlist_via_ytdlp, clean_id)
                if not raw.get("tracks"):
                    raise ValueError("No tracks returned by yt-dlp")
            except Exception as exc:
                raise HTTPException(status_code=502, detail=f"Failed to load playlist: {ytm_exc}") from exc

        raw_tracks = raw.get("tracks") or []
        saved_map = await self._map_saved_track_ids(
            [t.get("videoId") for t in raw_tracks if t.get("videoId")]
        )
        tracks = [t.model_dump() for t in self._normalize_ytm_tracks(raw_tracks, saved_map)]

        async with self.db.conn.execute(
            "SELECT auto_mirror, last_synced_at FROM mirrored_ytm_playlists WHERE user_id = ? AND ytm_playlist_id = ?",
            (user_id, clean_id),
        ) as cur:
            mirror_row = await cur.fetchone()

        return {
            "playlist_id": clean_id,
            "title": raw.get("title") or "Playlist",
            "description": raw.get("description"),
            "cover_url": _pick_best_thumbnail(raw.get("thumbnails")),
            "track_count": len(tracks),
            "auto_mirror": bool(mirror_row and mirror_row["auto_mirror"]),
            "last_synced_at": mirror_row["last_synced_at"] if mirror_row else None,
            "tracks": tracks,
        }

    async def rate_song(self, user_id: str, video_id: str, rating: str) -> dict[str, Any]:
        ytm, _ = await self._get_user_ytmusic(user_id, require_auth=True)
        try:
            await asyncio.to_thread(ytm.rate_song, video_id, rating)
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"YouTube Music rating failed: {exc}") from exc
        return {"video_id": video_id, "rating": rating}

    async def add_playlist_items(self, user_id: str, playlist_id: str, video_ids: list[str]) -> dict[str, Any]:
        ytm, _ = await self._get_user_ytmusic(user_id, require_auth=True)
        try:
            res = await asyncio.to_thread(ytm.add_playlist_items, playlist_id, video_ids)
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Failed to add to YTM playlist: {exc}") from exc
        return {"status": "ok", "result": res}

    async def remove_playlist_items(self, user_id: str, playlist_id: str, video_ids: list[str]) -> dict[str, Any]:
        ytm, _ = await self._get_user_ytmusic(user_id, require_auth=True)
        try:
            pl = await asyncio.to_thread(ytm.get_playlist, playlist_id, 200)
            to_remove = [
                {"videoId": t["videoId"], "setVideoId": t["setVideoId"]}
                for t in pl.get("tracks") or []
                if t.get("videoId") in video_ids and t.get("setVideoId")
            ]
            if to_remove:
                await asyncio.to_thread(ytm.remove_playlist_items, playlist_id, to_remove)
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Failed to remove from YTM playlist: {exc}") from exc
        return {"status": "ok", "removed_count": len(to_remove)}

    # --------------------------------------------------------------------------
    # Auto-Mirror to Server (Tracks + Cover Art + Synced Lyrics)
    # --------------------------------------------------------------------------
    async def set_playlist_mirror(
        self, user_id: str, playlist_id: str, enabled: bool, title: str | None = None
    ) -> dict[str, Any]:
        now_iso = utc_iso()
        resolved_title = title
        if not resolved_title:
            try:
                detail = await self.get_ytm_playlist_detail(user_id, playlist_id)
                resolved_title = detail["title"]
            except Exception:
                resolved_title = playlist_id

        mirror_id = str(uuid.uuid4())
        await self.db.conn.execute(
            """
            INSERT INTO mirrored_ytm_playlists (id, user_id, ytm_playlist_id, title, auto_mirror, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(user_id, ytm_playlist_id) DO UPDATE SET
                auto_mirror = excluded.auto_mirror,
                title = excluded.title
            """,
            (mirror_id, user_id, playlist_id, resolved_title, int(enabled), now_iso),
        )
        await self.db.conn.commit()

        queued_jobs = 0
        if enabled:
            queued_jobs = await self.sync_mirrored_playlist(user_id, playlist_id)

        return {
            "ytm_playlist_id": playlist_id,
            "title": resolved_title,
            "auto_mirror": enabled,
            "queued_tracks": queued_jobs,
        }

    async def list_mirrors(self, user_id: str) -> list[MirroredPlaylistOut]:
        async with self.db.conn.execute(
            "SELECT * FROM mirrored_ytm_playlists WHERE user_id = ? ORDER BY created_at DESC",
            (user_id,),
        ) as cur:
            rows = await cur.fetchall()
        return [
            MirroredPlaylistOut(
                id=r["id"],
                ytm_playlist_id=r["ytm_playlist_id"],
                title=r["title"],
                auto_mirror=bool(r["auto_mirror"]),
                last_synced_at=r["last_synced_at"],
                created_at=r["created_at"],
            )
            for r in rows
        ]

    async def sync_mirrored_playlist(self, user_id: str, playlist_id: str) -> int:
        detail = await self.get_ytm_playlist_detail(user_id, playlist_id)
        queued = 0
        for t in detail["tracks"]:
            if not t.get("saved_track_id"):
                job = await self.enqueue_save(t["video_id"], user_id)
                if job.status != "completed":
                    queued += 1
        await self.db.conn.execute(
            "UPDATE mirrored_ytm_playlists SET last_synced_at = ? WHERE user_id = ? AND ytm_playlist_id = ?",
            (utc_iso(), user_id, playlist_id),
        )
        await self.db.conn.commit()
        return queued

    async def _mirror_sync_loop(self) -> None:
        while True:
            try:
                await asyncio.sleep(900)  # Sync enabled mirrored playlists every 15m
                async with self.db.conn.execute(
                    "SELECT user_id, ytm_playlist_id FROM mirrored_ytm_playlists WHERE auto_mirror = 1"
                ) as cur:
                    rows = await cur.fetchall()
                for row in rows:
                    try:
                        await self.sync_mirrored_playlist(row["user_id"], row["ytm_playlist_id"])
                    except Exception as exc:
                        logger.debug("Mirror sync failed for %s: %s", row["ytm_playlist_id"], exc)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.warning("Mirror sync loop error: %s", exc)

    async def _fetch_lrclib_synced_lyrics(
        self, title: str, artist: str, duration: float | None
    ) -> str | None:
        try:
            params: dict[str, Any] = {"track_name": title, "artist_name": artist}
            if duration and duration > 0:
                params["duration"] = int(round(duration))
            res = await self._http.get("https://lrclib.net/api/get", params=params, timeout=8.0)
            if res.status_code == 200:
                data = res.json()
                return data.get("syncedLyrics") or data.get("plainLyrics")
        except Exception:
            pass
        return None

    # --------------------------------------------------------------------------
    # Audio Stream Resolution, Proxy & Background Save Worker
    # --------------------------------------------------------------------------
    async def resolve_stream_info(self, video_id: str, force_refresh: bool = False) -> CachedStreamInfo:
        if not force_refresh:
            cached = await self.cache.get(video_id)
            if cached is not None:
                return cached

        def _extract() -> dict[str, Any]:
            opts = {
                "format": "bestaudio[ext=m4a]/bestaudio/best",
                "quiet": True,
                "no_warnings": True,
                "noplaylist": True,
                "skip_download": True,
            }
            with YoutubeDL(opts) as ydl:
                return ydl.extract_info(f"https://music.youtube.com/watch?v={video_id}", download=False)

        try:
            info = await asyncio.to_thread(_extract)
        except Exception as exc:
            logger.warning("yt-dlp resolve failed for %s: %s", video_id, exc)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Failed to resolve audio stream for {video_id}",
            ) from exc

        stream_url = info.get("url")
        if not stream_url:
            raise HTTPException(status_code=502, detail="No playable audio URL returned by yt-dlp")

        ext = (info.get("ext") or "m4a").lower()
        mime_map = {
            "m4a": "audio/mp4",
            "mp4": "audio/mp4",
            "webm": "audio/webm",
            "opus": "audio/ogg; codecs=opus",
            "mp3": "audio/mpeg",
        }
        mime_type = mime_map.get(ext, "audio/mp4")
        raw_headers = info.get("http_headers") or {}
        http_headers = {str(k): str(v) for k, v in raw_headers.items()}
        content_length = info.get("filesize") or info.get("filesize_approx")

        entry = CachedStreamInfo(
            video_id=video_id,
            url=stream_url,
            mime_type=mime_type,
            http_headers=http_headers,
            content_length=int(content_length) if content_length else None,
            expires_at=_extract_url_expiry(stream_url, self.settings.ytm_cache_ttl_seconds),
        )
        await self.cache.set(entry)
        return entry

    async def proxy_stream(self, video_id: str, request: Request) -> Response:
        """Proxy YouTube Music audio stream cleanly with HTTP Range support."""
        entry = await self.resolve_stream_info(video_id)
        upstream_headers = dict(entry.http_headers)
        range_header = request.headers.get("range")
        if range_header:
            upstream_headers["Range"] = range_header

        req = self._http.build_request("GET", entry.url, headers=upstream_headers)
        resp = await self._http.send(req, stream=True)

        if resp.status_code in (403, 410):
            await resp.aclose()
            await self.cache.invalidate(video_id)
            entry = await self.resolve_stream_info(video_id, force_refresh=True)
            upstream_headers = dict(entry.http_headers)
            if range_header:
                upstream_headers["Range"] = range_header
            req = self._http.build_request("GET", entry.url, headers=upstream_headers)
            resp = await self._http.send(req, stream=True)

        if resp.status_code >= 400:
            await resp.aclose()
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Upstream audio CDN returned {resp.status_code}",
            )

        out_headers: dict[str, str] = {
            "Accept-Ranges": "bytes",
            "Cache-Control": "private, max-age=1800",
        }
        for h in ("content-length", "content-range"):
            if h in resp.headers:
                out_headers[h.title()] = resp.headers[h]

        content_type = resp.headers.get("content-type") or entry.mime_type

        if request.method == "HEAD":
            await resp.aclose()
            return Response(status_code=resp.status_code, headers=out_headers, media_type=content_type)

        async def _stream_upstream() -> AsyncIterator[bytes]:
            try:
                async for chunk in resp.aiter_bytes(chunk_size=64 * 1024):
                    yield chunk
            finally:
                await resp.aclose()

        return StreamingResponse(
            _stream_upstream(),
            status_code=resp.status_code,
            media_type=content_type,
            headers=out_headers,
        )

    async def enqueue_save(self, video_id: str, user_id: str) -> DownloadJobOut:
        async with self.db.conn.execute(
            "SELECT id, title, artist FROM tracks WHERE ytm_video_id = ?",
            (video_id,),
        ) as cur:
            existing = await cur.fetchone()
        if existing is not None:
            now_iso = utc_iso()
            return DownloadJobOut(
                id=f"existing-{existing['id']}",
                video_id=video_id,
                status="completed",
                title=existing["title"],
                artist=existing["artist"],
                track_id=existing["id"],
                created_at=now_iso,
                updated_at=now_iso,
            )

        job_id = str(uuid.uuid4())
        now_iso = utc_iso()
        await self.db.conn.execute(
            """
            INSERT INTO download_jobs (id, user_id, video_id, status, created_at, updated_at)
            VALUES (?, ?, ?, 'queued', ?, ?)
            """,
            (job_id, user_id, video_id, now_iso, now_iso),
        )
        await self.db.conn.commit()
        await self._queue.put((job_id, video_id))

        return DownloadJobOut(
            id=job_id,
            video_id=video_id,
            status="queued",
            created_at=now_iso,
            updated_at=now_iso,
        )

    async def get_job(self, job_id: str) -> DownloadJobOut | None:
        async with self.db.conn.execute(
            "SELECT * FROM download_jobs WHERE id = ?",
            (job_id,),
        ) as cur:
            row = await cur.fetchone()
        if row is None:
            return None
        return DownloadJobOut(
            id=row["id"],
            video_id=row["video_id"],
            status=row["status"],
            title=row["title"],
            artist=row["artist"],
            track_id=row["track_id"],
            error=row["error"],
            created_at=row["created_at"],
            updated_at=row["updated_at"],
        )

    async def list_jobs(self, user_id: str) -> list[DownloadJobOut]:
        async with self.db.conn.execute(
            "SELECT * FROM download_jobs WHERE user_id = ? ORDER BY created_at DESC LIMIT 30",
            (user_id,),
        ) as cur:
            rows = await cur.fetchall()
        return [
            DownloadJobOut(
                id=r["id"],
                video_id=r["video_id"],
                status=r["status"],
                title=r["title"],
                artist=r["artist"],
                track_id=r["track_id"],
                error=r["error"],
                created_at=r["created_at"],
                updated_at=r["updated_at"],
            )
            for r in rows
        ]

    async def _update_job(self, job_id: str, **fields: Any) -> None:
        fields["updated_at"] = utc_iso()
        assignments = ", ".join(f"{k} = ?" for k in fields)
        values = [*fields.values(), job_id]
        await self.db.conn.execute(f"UPDATE download_jobs SET {assignments} WHERE id = ?", values)
        await self.db.conn.commit()

    async def _download_worker(self) -> None:
        logger.info("Started YTMusic background download worker")
        while True:
            job_id, video_id = await self._queue.get()
            staging_dir = self.settings.downloads_dir / job_id
            try:
                await self._update_job(job_id, status="downloading")
                staging_dir.mkdir(parents=True, exist_ok=True)

                def _run_yt_dlp() -> tuple[Path, str, str, float | None]:
                    opts = {
                        "format": "bestaudio/best",
                        "outtmpl": str(staging_dir / "%(title)s.%(ext)s"),
                        "writethumbnail": True,
                        "quiet": True,
                        "no_warnings": True,
                        "noplaylist": True,
                        "postprocessors": [
                            {
                                "key": "FFmpegExtractAudio",
                                "preferredcodec": "m4a",
                                "preferredquality": "0",
                            },
                            {"key": "FFmpegMetadata", "add_metadata": True},
                            {"key": "EmbedThumbnail"},
                        ],
                    }
                    with YoutubeDL(opts) as ydl:
                        info = ydl.extract_info(
                            f"https://music.youtube.com/watch?v={video_id}",
                            download=True,
                        )
                    title = info.get("track") or info.get("title") or video_id
                    artist = info.get("artist") or info.get("uploader") or "Unknown Artist"
                    duration = info.get("duration")
                    audio_files = [
                        p
                        for p in staging_dir.iterdir()
                        if p.is_file() and p.suffix.lower() in {".m4a", ".opus", ".mp3", ".flac"}
                    ]
                    if not audio_files:
                        raise RuntimeError("yt-dlp produced no audio output file")
                    return audio_files[0], str(title), str(artist), float(duration) if duration else None

                staged_file, title, artist, duration = await asyncio.to_thread(_run_yt_dlp)
                await self._update_job(job_id, status="processing", title=title, artist=artist)

                dest_dir = self.settings.music_downloads_dir
                dest_dir.mkdir(parents=True, exist_ok=True)
                safe_name = f"{_sanitize_filename(artist)} - {_sanitize_filename(title)}{staged_file.suffix.lower()}"
                dest_path = dest_dir / safe_name
                if dest_path.exists():
                    dest_path = dest_dir / f"{_sanitize_filename(artist)} - {_sanitize_filename(title)} [{video_id}]{staged_file.suffix.lower()}"

                shutil.move(str(staged_file), str(dest_path))
                track_id = await self.scanner.index_file(dest_path, ytm_video_id_override=video_id)

                if track_id:
                    hd_cover = await self.fetch_hd_cover_bytes(title, artist, video_id=video_id)
                    if hd_cover:
                        await self.scanner.update_track_cover(track_id, hd_cover, embed_in_file=True)

                # Fetch & save synced lyrics sidecar + SQLite column
                lrc = await self._fetch_lrclib_synced_lyrics(title, artist, duration)
                if lrc and track_id:
                    dest_path.with_suffix(".lrc").write_text(lrc, encoding="utf-8")
                    await self.db.conn.execute(
                        "UPDATE tracks SET lyrics_lrc = ? WHERE id = ?",
                        (lrc, track_id),
                    )
                    await self.db.conn.commit()

                await self._update_job(job_id, status="completed", track_id=track_id)
                logger.info("Saved YTM track %s -> %s (track_id=%s)", video_id, dest_path.name, track_id)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.exception("YTM download job %s (%s) failed", job_id, video_id)
                await self._update_job(job_id, status="failed", error=str(exc))
            finally:
                shutil.rmtree(staging_dir, ignore_errors=True)
                self._queue.task_done()

    async def fetch_hd_cover_bytes(
        self, title: str, artist: str, video_id: str | None = None
    ) -> bytes | None:
        """Fetch genuine 1:1 square HD cover art from YTM get_song or iTunes Search API."""
        candidate_urls: list[str] = []

        if video_id:
            try:
                song = await asyncio.to_thread(self._get_ytmusic().get_song, video_id)
                thumbs = (
                    (song or {}).get("videoDetails", {}).get("thumbnail", {}).get("thumbnails")
                    or []
                )
                for t in sorted(
                    thumbs,
                    key=lambda x: (
                        1 if x.get("width") and x.get("width") == x.get("height") else 0,
                        (x.get("width") or 0) * (x.get("height") or 0),
                    ),
                    reverse=True,
                ):
                    raw_u = t.get("url")
                    if raw_u and ("googleusercontent.com" in raw_u or "ggpht.com" in raw_u):
                        hd_u = upgrade_hd_cover_url(raw_u)
                        if hd_u:
                            candidate_urls.append(hd_u)
            except Exception:
                pass

        # iTunes Search API fallback returns crisp 1200x1200 square album artwork
        clean_artist = re.sub(r"\s*,\s*.*$", "", (artist or "")).strip()
        clean_title = re.sub(r"\s*[\(\[].*?[\)\]]", "", (title or "")).strip() or title
        query = f"{clean_artist} {clean_title}".strip()
        if query:
            try:
                res = await self._http.get(
                    "https://itunes.apple.com/search",
                    params={"term": query, "entity": "song", "limit": "5"},
                    timeout=8.0,
                )
                if res.status_code == 200:
                    for item in res.json().get("results") or []:
                        art = item.get("artworkUrl100")
                        if art:
                            candidate_urls.append(
                                re.sub(r"\d+x\d+bb", "1200x1200bb", art)
                            )
                            break
            except Exception:
                pass

        for url in candidate_urls:
            try:
                resp = await self._http.get(url, timeout=10.0)
                if resp.status_code == 200 and resp.content and len(resp.content) > 4096:
                    return resp.content
            except Exception:
                continue
        return None

    async def refresh_track_hd_cover(self, track_id: str) -> str | None:
        async with self.db.conn.execute(
            "SELECT id, title, artist, ytm_video_id FROM tracks WHERE id = ?",
            (track_id,),
        ) as cur:
            row = await cur.fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Track not found")
        hd_bytes = await self.fetch_hd_cover_bytes(
            row["title"], row["artist"], video_id=row["ytm_video_id"]
        )
        if not hd_bytes:
            return None
        return await self.scanner.update_track_cover(track_id, hd_bytes, embed_in_file=True)

    async def refresh_all_hd_covers(self) -> dict[str, int]:
        async with self.db.conn.execute(
            "SELECT id, title, artist, ytm_video_id FROM tracks"
        ) as cur:
            rows = await cur.fetchall()
        updated = 0
        for r in rows:
            hd_bytes = await self.fetch_hd_cover_bytes(
                r["title"], r["artist"], video_id=r["ytm_video_id"]
            )
            if hd_bytes:
                cover_hash = await self.scanner.update_track_cover(
                    r["id"], hd_bytes, embed_in_file=True
                )
                if cover_hash:
                    updated += 1
        return {"checked": len(rows), "updated": updated}
