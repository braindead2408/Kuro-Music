"""Edge Cloudflare Worker KV telemetry sync + backend performance & advanced analytics engine."""

from __future__ import annotations

import asyncio
from collections import Counter, deque
from datetime import datetime, timedelta, timezone
import logging
import math
import time
from typing import TYPE_CHECKING, Any

import httpx

from ..config import Settings

if TYPE_CHECKING:
    from ..database import Database
    from .jam_service import JamManager
    from .tunnel_sync import TunnelSyncService
    from .ytm_service import YTMusicService

logger = logging.getLogger("kuro.telemetry")


def _percentile(sorted_vals: list[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    if len(sorted_vals) == 1:
        return round(sorted_vals[0], 1)
    k = (len(sorted_vals) - 1) * (pct / 100.0)
    f = math.floor(k)
    c = math.ceil(k)
    if f == c:
        return round(sorted_vals[int(k)], 1)
    d0 = sorted_vals[f] * (c - k)
    d1 = sorted_vals[c] * (k - f)
    return round(d0 + d1, 1)


def _latency_bucket_label(ms: float) -> str:
    if ms < 250:
        return "lt_250"
    if ms < 600:
        return "250_600"
    if ms < 1200:
        return "600_1200"
    if ms < 2500:
        return "1200_2500"
    return "gte_2500"


class TelemetryService:
    """Bridges Cloudflare Worker KV presence/shards into SQLite and computes analytics."""

    def __init__(self, settings: Settings, db: Database) -> None:
        self._settings = settings
        self._db = db
        self._task: asyncio.Task[None] | None = None
        self._sync_lock = asyncio.Lock()

        # Live Cloudflare KV state (4-minute TTL presence radar)
        self.active_now: list[dict[str, Any]] = []
        self.worker_url: str | None = (settings.cf_discovery_url or "").strip().rstrip("/") or None
        self.worker_telemetry_ready: bool | None = None
        self.last_synced_at: str | None = None
        self.last_sync_monotonic: float = 0.0
        self.last_error: str | None = None

        # FastAPI local request/stream telemetry ring buffer
        self._started_at = time.monotonic()
        self._req_total = 0
        self._req_errors = 0
        self._bytes_served = 0
        self._req_latencies: deque[float] = deque(maxlen=600)
        self._req_timestamps: deque[float] = deque(maxlen=1000)
        self._endpoint_counts: Counter[str] = Counter()

    async def start(self) -> None:
        interval = max(15, int(self._settings.telemetry_sync_interval_seconds))
        disc = (self._settings.cf_discovery_url or "").strip()
        secret = (self._settings.cf_discovery_secret or "").strip()
        if not disc or not secret:
            return
        self._task = asyncio.create_task(self._sync_loop(interval), name="kuro-telemetry-sync")

    async def close(self) -> None:
        if self._task is not None:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None

    def record_http_request(
        self,
        *,
        method: str,
        path: str,
        status_code: int,
        duration_ms: float,
        response_bytes: int = 0,
    ) -> None:
        if path.startswith("/static/") or path == "/api/admin/logs":
            return
        now_mono = time.monotonic()
        self._req_total += 1
        if status_code >= 500:
            self._req_errors += 1
        if response_bytes > 0:
            self._bytes_served += response_bytes
        self._req_latencies.append(round(duration_ms, 2))
        self._req_timestamps.append(now_mono)
        # Normalize dynamic IDs for endpoint breakdown
        parts = path.split("/")
        norm = "/".join(parts[:4]) if len(parts) > 4 else path
        self._endpoint_counts[f"{method} {norm}"] += 1

    async def _sync_loop(self, interval: int) -> None:
        # Initial slight delay so server startup completes immediately
        await asyncio.sleep(3.0)
        while True:
            try:
                await self.sync_from_worker(force=True)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                self.last_error = str(exc)
            await asyncio.sleep(interval)

    async def sync_from_worker(self, force: bool = False) -> dict[str, Any]:
        disc_url = (self._settings.cf_discovery_url or "").strip().rstrip("/")
        secret = (self._settings.cf_discovery_secret or "").strip()
        self.worker_url = disc_url or None
        if not disc_url or not secret:
            self.worker_telemetry_ready = None
            return {"synced": False, "reason": "CF_DISCOVERY_URL or CF_DISCOVERY_SECRET not configured"}

        now_mono = time.monotonic()
        if not force and (now_mono - self.last_sync_monotonic) < 15.0 and self.last_synced_at:
            return {"synced": True, "cached": True, "last_synced_at": self.last_synced_at}

        async with self._sync_lock:
            since_hour = (datetime.now(timezone.utc) - timedelta(hours=72)).strftime("%Y-%m-%dT%H")
            try:
                async with httpx.AsyncClient(timeout=12.0, follow_redirects=False) as client:
                    resp = await client.get(
                        f"{disc_url}/_telemetry/snapshot",
                        params={"since_hour": since_hour},
                        headers={"Authorization": f"Bearer {secret}"},
                    )
                if resp.status_code in (301, 302, 307, 404, 503):
                    self.worker_telemetry_ready = False
                    self.last_error = (
                        f"Discovery Worker returned HTTP {resp.status_code} for /_telemetry/snapshot. "
                        "Deploy the updated cloudflare/worker.js to enable edge analytics."
                    )
                    return {"synced": False, "telemetry_ready": False, "error": self.last_error}
                resp.raise_for_status()
                payload = resp.json()
            except Exception as exc:
                self.worker_telemetry_ready = False
                self.last_error = f"Worker sync error: {exc}"
                return {"synced": False, "telemetry_ready": False, "error": self.last_error}

            await self.ingest_snapshot(payload)
            return {
                "synced": True,
                "telemetry_ready": True,
                "last_synced_at": self.last_synced_at,
                "active_now": len(self.active_now),
                "shards_ingested": len(payload.get("shards") or []),
            }

    async def ingest_snapshot(self, payload: dict[str, Any]) -> None:
        """Persist a Worker KV snapshot idempotently into SQLite warehouse tables."""
        now_iso = datetime.now(timezone.utc).isoformat()
        self.worker_telemetry_ready = bool(payload.get("telemetry_ready", True))
        if payload.get("worker_url"):
            self.worker_url = str(payload["worker_url"]).rstrip("/")

        active_now = payload.get("active_now")
        if isinstance(active_now, list):
            self.active_now = active_now
        else:
            self.active_now = []

        users_meta = payload.get("users_meta") or []
        shards = payload.get("shards") or []
        tunnel = payload.get("tunnel") or {}

        async with self._db.transaction() as conn:
            # 1. Upsert daily active cohorts & device registry from users_meta
            for u in users_meta:
                if not isinstance(u, dict) or not u.get("id"):
                    continue
                iid = str(u["id"])
                fs = str(u.get("fs") or now_iso[:10])
                ld = str(u.get("ld") or fs)
                dc = int(u.get("dc") or 1)
                country = str(u.get("c") or "XX")
                platform = str(u.get("p") or "android")
                variant = str(u.get("v") or "standalone")

                await conn.execute(
                    """
                    INSERT INTO telemetry_devices (
                        install_id, first_seen_day, last_seen_day, last_seen_at,
                        days_active, country, variant, platform
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(install_id) DO UPDATE SET
                        first_seen_day = MIN(telemetry_devices.first_seen_day, excluded.first_seen_day),
                        last_seen_day = MAX(telemetry_devices.last_seen_day, excluded.last_seen_day),
                        days_active = MAX(telemetry_devices.days_active, excluded.days_active),
                        country = COALESCE(NULLIF(excluded.country, ''), telemetry_devices.country),
                        variant = COALESCE(NULLIF(excluded.variant, ''), telemetry_devices.variant),
                        platform = COALESCE(NULLIF(excluded.platform, ''), telemetry_devices.platform)
                    """,
                    (iid, fs, ld, now_iso, dc, country, variant, platform),
                )
                await conn.execute(
                    """
                    INSERT OR IGNORE INTO telemetry_daily_active (day, install_id, country, variant, platform)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (ld, iid, country, variant, platform),
                )

            # 2. Enrich device records from live active_now presence metadata
            for dev in self.active_now:
                if not isinstance(dev, dict) or not dev.get("id"):
                    continue
                iid = str(dev["id"])
                ts = str(dev.get("ts") or now_iso)
                day = ts[:10]
                await conn.execute(
                    """
                    INSERT INTO telemetry_devices (
                        install_id, first_seen_day, last_seen_day, last_seen_at,
                        days_active, country, colo, variant, platform, app_version,
                        os_version, device_model, ytm_signed_in, ytm_premium,
                        theme_id, eq_preset, eq_enabled
                    ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(install_id) DO UPDATE SET
                        last_seen_day = MAX(telemetry_devices.last_seen_day, excluded.last_seen_day),
                        last_seen_at = MAX(telemetry_devices.last_seen_at, excluded.last_seen_at),
                        country = COALESCE(NULLIF(excluded.country, ''), telemetry_devices.country),
                        colo = COALESCE(NULLIF(excluded.colo, ''), telemetry_devices.colo),
                        variant = COALESCE(NULLIF(excluded.variant, ''), telemetry_devices.variant),
                        platform = COALESCE(NULLIF(excluded.platform, ''), telemetry_devices.platform),
                        app_version = COALESCE(NULLIF(excluded.app_version, ''), telemetry_devices.app_version),
                        os_version = COALESCE(NULLIF(excluded.os_version, ''), telemetry_devices.os_version),
                        device_model = COALESCE(NULLIF(excluded.device_model, ''), telemetry_devices.device_model),
                        ytm_signed_in = excluded.ytm_signed_in,
                        ytm_premium = excluded.ytm_premium,
                        theme_id = COALESCE(NULLIF(excluded.theme_id, ''), telemetry_devices.theme_id),
                        eq_preset = COALESCE(NULLIF(excluded.eq_preset, ''), telemetry_devices.eq_preset),
                        eq_enabled = excluded.eq_enabled
                    """,
                    (
                        iid,
                        day,
                        day,
                        ts,
                        dev.get("c") or "XX",
                        dev.get("co") or "EDGE",
                        dev.get("v") or "standalone",
                        dev.get("p") or "android",
                        dev.get("av") or "1.0.0",
                        dev.get("ov") or "",
                        dev.get("dm") or "",
                        1 if dev.get("ys") else 0,
                        1 if dev.get("yp") else 0,
                        dev.get("th") or "obsidian",
                        dev.get("ep") or "flat",
                        1 if dev.get("eq") else 0,
                    ),
                )
                await conn.execute(
                    """
                    INSERT OR IGNORE INTO telemetry_daily_active (day, install_id, country, variant, platform)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (day, iid, dev.get("c") or "XX", dev.get("v") or "standalone", dev.get("p") or "android"),
                )

            # 3. Upsert hourly shards & granular deduplicated events
            for sh in shards:
                if not isinstance(sh, dict):
                    continue
                shard_key = str(sh.get("key") or f"ev:{sh.get('hour', '')}:{sh.get('shard', 0)}")
                hour = str(sh.get("hour") or shard_key[3:16])
                day = hour[:10]
                c = sh.get("counts") or {}

                await conn.execute(
                    """
                    INSERT INTO telemetry_shards (
                        shard_key, hour, listening_sec, dl_bytes, plays, play_starts,
                        play_engaged, play_completes, play_skips, play_errors,
                        resolves_ok, resolves_fail, cache_hits, downloads_ok, downloads_fail,
                        searches, lyrics_opens, share_cards, spotify_imports,
                        sponsor_skips, sponsor_sec_saved, auto_radio_triggers, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(shard_key) DO UPDATE SET
                        listening_sec = MAX(telemetry_shards.listening_sec, excluded.listening_sec),
                        dl_bytes = MAX(telemetry_shards.dl_bytes, excluded.dl_bytes),
                        plays = MAX(telemetry_shards.plays, excluded.plays),
                        play_starts = MAX(telemetry_shards.play_starts, excluded.play_starts),
                        play_engaged = MAX(telemetry_shards.play_engaged, excluded.play_engaged),
                        play_completes = MAX(telemetry_shards.play_completes, excluded.play_completes),
                        play_skips = MAX(telemetry_shards.play_skips, excluded.play_skips),
                        play_errors = MAX(telemetry_shards.play_errors, excluded.play_errors),
                        resolves_ok = MAX(telemetry_shards.resolves_ok, excluded.resolves_ok),
                        resolves_fail = MAX(telemetry_shards.resolves_fail, excluded.resolves_fail),
                        cache_hits = MAX(telemetry_shards.cache_hits, excluded.cache_hits),
                        downloads_ok = MAX(telemetry_shards.downloads_ok, excluded.downloads_ok),
                        downloads_fail = MAX(telemetry_shards.downloads_fail, excluded.downloads_fail),
                        searches = MAX(telemetry_shards.searches, excluded.searches),
                        lyrics_opens = MAX(telemetry_shards.lyrics_opens, excluded.lyrics_opens),
                        share_cards = MAX(telemetry_shards.share_cards, excluded.share_cards),
                        spotify_imports = MAX(telemetry_shards.spotify_imports, excluded.spotify_imports),
                        sponsor_skips = MAX(telemetry_shards.sponsor_skips, excluded.sponsor_skips),
                        sponsor_sec_saved = MAX(telemetry_shards.sponsor_sec_saved, excluded.sponsor_sec_saved),
                        auto_radio_triggers = MAX(telemetry_shards.auto_radio_triggers, excluded.auto_radio_triggers),
                        updated_at = excluded.updated_at
                    """,
                    (
                        shard_key,
                        hour,
                        int(c.get("listening_sec") or 0),
                        int(c.get("dl_bytes") or 0),
                        int(c.get("plays") or 0),
                        int(c.get("play_starts") or 0),
                        int(c.get("play_engaged") or 0),
                        int(c.get("play_completes") or 0),
                        int(c.get("play_skips") or 0),
                        int(c.get("play_errors") or 0),
                        int(c.get("resolves_ok") or 0),
                        int(c.get("resolves_fail") or 0),
                        int(c.get("cache_hits") or 0),
                        int(c.get("downloads_ok") or 0),
                        int(c.get("downloads_fail") or 0),
                        int(c.get("searches") or 0),
                        int(c.get("lyrics_opens") or 0),
                        int(c.get("share_cards") or 0),
                        int(c.get("spotify_imports") or 0),
                        int(c.get("sponsor_skips") or 0),
                        int(c.get("sponsor_sec_saved") or 0),
                        int(c.get("auto_radio_triggers") or 0),
                        str(sh.get("updated_at") or now_iso),
                    ),
                )

                for uid in sh.get("unique_ids") or []:
                    if not uid:
                        continue
                    await conn.execute(
                        """
                        INSERT OR IGNORE INTO telemetry_daily_active (day, install_id, variant, platform)
                        VALUES (?, ?, ?, ?)
                        """,
                        (day, str(uid), "standalone", "android"),
                    )

                for ev in sh.get("events") or []:
                    if not isinstance(ev, dict) or not ev.get("id") or not ev.get("type"):
                        continue
                    ev_ts = str(ev.get("ts") or now_iso)
                    await conn.execute(
                        """
                        INSERT OR IGNORE INTO telemetry_events (
                            id, install_id, event_type, ts, day, hour,
                            country, colo, variant, platform, client,
                            latency_ms, bitrate_kbps, codec, quality,
                            cache_hit, success, track_key, title, artist,
                            query, error, engine, bytes, mbps, saved_sec
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            str(ev["id"]),
                            str(ev.get("install_id") or "anon"),
                            str(ev["type"]),
                            ev_ts,
                            ev_ts[:10],
                            ev_ts[:13],
                            ev.get("country"),
                            ev.get("colo"),
                            ev.get("variant"),
                            ev.get("platform"),
                            ev.get("client"),
                            ev.get("latency_ms"),
                            ev.get("bitrate_kbps"),
                            ev.get("codec"),
                            ev.get("quality"),
                            1 if ev.get("cache_hit") is True else (0 if ev.get("cache_hit") is False else None),
                            1 if ev.get("success") is True else (0 if ev.get("success") is False else None),
                            ev.get("track_key"),
                            ev.get("title"),
                            ev.get("artist"),
                            ev.get("query"),
                            ev.get("error"),
                            ev.get("engine"),
                            ev.get("bytes"),
                            ev.get("mbps"),
                            ev.get("saved_sec"),
                        ),
                    )

            # 4. Sync tunnel URL rotation history from Worker KV
            for hist in tunnel.get("history") or []:
                if isinstance(hist, dict) and hist.get("url") and hist.get("updated_at"):
                    await conn.execute(
                        """
                        INSERT OR IGNORE INTO telemetry_tunnel_history (tunnel_url, worker_url, recorded_at)
                        VALUES (?, ?, ?)
                        """,
                        (str(hist["url"]), self.worker_url, str(hist["updated_at"])),
                    )

        self.last_synced_at = now_iso
        self.last_sync_monotonic = time.monotonic()
        self.last_error = None

    async def get_analytics_report(
        self,
        *,
        window: str = "7d",
        tunnel_sync: TunnelSyncService | None = None,
        ytm_service: YTMusicService | None = None,
        jam_manager: JamManager | None = None,
    ) -> dict[str, Any]:
        now = datetime.now(timezone.utc)
        today_str = now.strftime("%Y-%m-%d")

        if window == "24h":
            days_back = 1
            since_dt = now - timedelta(hours=24)
        elif window == "30d":
            days_back = 30
            since_dt = now - timedelta(days=30)
        else:
            window = "7d"
            days_back = 7
            since_dt = now - timedelta(days=7)

        since_day = since_dt.strftime("%Y-%m-%d")
        since_hour = since_dt.strftime("%Y-%m-%dT%H")
        since_iso = since_dt.isoformat()
        wau_day = (now - timedelta(days=7)).strftime("%Y-%m-%d")
        mau_day = (now - timedelta(days=30)).strftime("%Y-%m-%d")

        conn = self._db.conn

        # ------------------------------------------------------------------
        # 1. Live KV Presence Radar (filter strictly within last 5 minutes)
        # ------------------------------------------------------------------
        cutoff_iso = (now - timedelta(minutes=5)).isoformat()
        live_devices: list[dict[str, Any]] = []
        for dev in self.active_now:
            ts = str(dev.get("ts") or "")
            if ts and ts < cutoff_iso:
                continue
            age_sec = 0
            if ts:
                try:
                    dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
                    age_sec = max(0, int((now - dt).total_seconds()))
                except Exception:
                    age_sec = 0
            live_devices.append(
                {
                    "id": str(dev.get("id") or "")[:8],
                    "variant": dev.get("v") or "standalone",
                    "platform": dev.get("p") or "android",
                    "app_version": dev.get("av") or "1.0.0",
                    "os_version": dev.get("ov") or "",
                    "device_model": dev.get("dm") or "",
                    "country": dev.get("c") or "XX",
                    "colo": dev.get("co") or "EDGE",
                    "net_type": dev.get("nt") or "unknown",
                    "is_playing": bool(dev.get("pl")),
                    "screen": dev.get("sc") or "Home",
                    "ytm_signed_in": bool(dev.get("ys")),
                    "ytm_premium": bool(dev.get("yp")),
                    "quality": dev.get("q") or "auto",
                    "bitrate_kbps": int(dev.get("br") or 0),
                    "codec": dev.get("cd") or "",
                    "client_used": dev.get("cl") or "",
                    "eq_enabled": bool(dev.get("eq")),
                    "eq_preset": dev.get("ep") or "flat",
                    "theme_id": dev.get("th") or "obsidian",
                    "offline_tracks": int(dev.get("ot") or 0),
                    "offline_mb": float(dev.get("om") or 0),
                    "age_sec": age_sec,
                    "ts": ts,
                }
            )
        live_devices.sort(key=lambda d: (0 if d["is_playing"] else 1, d["age_sec"]))

        playing_now = sum(1 for d in live_devices if d["is_playing"])
        idle_now = len(live_devices) - playing_now

        live_countries = Counter(d["country"] for d in live_devices)
        live_colos = Counter(d["colo"] for d in live_devices)
        live_nets = Counter(d["net_type"] for d in live_devices)
        live_screens = Counter(d["screen"] for d in live_devices)
        live_variants = Counter(d["variant"] for d in live_devices)
        live_platforms = Counter(d["platform"] for d in live_devices)

        # ------------------------------------------------------------------
        # 2. Growth, Stickiness (DAU/WAU/MAU) & Cohort Retention
        # ------------------------------------------------------------------
        async with conn.execute(
            """
            SELECT
                (SELECT COUNT(*) FROM telemetry_daily_active WHERE day = ?) AS dau,
                (SELECT COUNT(DISTINCT install_id) FROM telemetry_daily_active WHERE day >= ?) AS wau,
                (SELECT COUNT(DISTINCT install_id) FROM telemetry_daily_active WHERE day >= ?) AS mau,
                (SELECT COUNT(*) FROM telemetry_devices) AS total_devices,
                (SELECT COUNT(*) FROM telemetry_devices WHERE first_seen_day = ?) AS new_today,
                (SELECT COUNT(*) FROM telemetry_devices WHERE last_seen_day >= ? AND ytm_signed_in = 1) AS signed_in_30d,
                (SELECT COUNT(*) FROM telemetry_devices WHERE last_seen_day >= ? AND ytm_premium = 1) AS premium_30d,
                (SELECT COUNT(*) FROM telemetry_devices WHERE last_seen_day >= ? AND eq_enabled = 1) AS eq_30d
            """,
            (today_str, wau_day, mau_day, today_str, mau_day, mau_day, mau_day),
        ) as cur:
            g = dict(await cur.fetchone())

        dau = int(g["dau"] or 0)
        wau = int(g["wau"] or 0)
        mau = int(g["mau"] or 0)
        new_today = int(g["new_today"] or 0)
        returning_today = max(0, dau - new_today)
        stickiness_pct = round((dau / mau) * 100, 1) if mau > 0 else 0.0
        ytm_signed_in_pct = round((int(g["signed_in_30d"] or 0) / mau) * 100, 1) if mau > 0 else 0.0
        ytm_premium_pct = round((int(g["premium_30d"] or 0) / mau) * 100, 1) if mau > 0 else 0.0
        eq_adoption_pct = round((int(g["eq_30d"] or 0) / mau) * 100, 1) if mau > 0 else 0.0

        # Cohort Retention Matrix (last 7 acquisition days)
        cohort_start = (now - timedelta(days=7)).strftime("%Y-%m-%d")
        async with conn.execute(
            """
            SELECT d.first_seen_day AS cohort_day,
                   COUNT(DISTINCT d.install_id) AS size,
                   COUNT(DISTINCT CASE WHEN a.day = date(d.first_seen_day, '+1 day') THEN a.install_id END) AS d1,
                   COUNT(DISTINCT CASE WHEN a.day = date(d.first_seen_day, '+2 day') THEN a.install_id END) AS d2,
                   COUNT(DISTINCT CASE WHEN a.day = date(d.first_seen_day, '+3 day') THEN a.install_id END) AS d3,
                   COUNT(DISTINCT CASE WHEN a.day = date(d.first_seen_day, '+7 day') THEN a.install_id END) AS d7
            FROM telemetry_devices d
            LEFT JOIN telemetry_daily_active a ON a.install_id = d.install_id
            WHERE d.first_seen_day >= ?
            GROUP BY d.first_seen_day
            ORDER BY d.first_seen_day DESC
            LIMIT 7
            """,
            (cohort_start,),
        ) as cur:
            cohort_rows = []
            for r in await cur.fetchall():
                size = max(1, int(r["size"]))
                cohort_rows.append(
                    {
                        "day": r["cohort_day"],
                        "size": int(r["size"]),
                        "d0": 100.0,
                        "d1": round((int(r["d1"]) / size) * 100, 1),
                        "d2": round((int(r["d2"]) / size) * 100, 1),
                        "d3": round((int(r["d3"]) / size) * 100, 1),
                        "d7": round((int(r["d7"]) / size) * 100, 1),
                    }
                )

        # ------------------------------------------------------------------
        # 3. Sharded Aggregate Metrics & Time Series
        # ------------------------------------------------------------------
        async with conn.execute(
            """
            SELECT
                COALESCE(SUM(listening_sec), 0) AS listening_sec,
                COALESCE(SUM(dl_bytes), 0) AS dl_bytes,
                COALESCE(SUM(plays), 0) AS plays,
                COALESCE(SUM(play_starts), 0) AS play_starts,
                COALESCE(SUM(play_engaged), 0) AS play_engaged,
                COALESCE(SUM(play_completes), 0) AS play_completes,
                COALESCE(SUM(play_skips), 0) AS play_skips,
                COALESCE(SUM(play_errors), 0) AS play_errors,
                COALESCE(SUM(resolves_ok), 0) AS resolves_ok,
                COALESCE(SUM(resolves_fail), 0) AS resolves_fail,
                COALESCE(SUM(cache_hits), 0) AS cache_hits,
                COALESCE(SUM(downloads_ok), 0) AS downloads_ok,
                COALESCE(SUM(downloads_fail), 0) AS downloads_fail,
                COALESCE(SUM(searches), 0) AS searches,
                COALESCE(SUM(lyrics_opens), 0) AS lyrics_opens,
                COALESCE(SUM(share_cards), 0) AS share_cards,
                COALESCE(SUM(spotify_imports), 0) AS spotify_imports,
                COALESCE(SUM(sponsor_skips), 0) AS sponsor_skips,
                COALESCE(SUM(sponsor_sec_saved), 0) AS sponsor_sec_saved,
                COALESCE(SUM(auto_radio_triggers), 0) AS auto_radio_triggers
            FROM telemetry_shards
            WHERE hour >= ?
            """,
            (since_hour,),
        ) as cur:
            agg = dict(await cur.fetchone())

        timeseries: list[dict[str, Any]] = []
        if window == "24h":
            async with conn.execute(
                """
                SELECT hour,
                       SUM(plays) AS plays,
                       SUM(play_errors + resolves_fail) AS errors,
                       SUM(listening_sec) AS listening_sec,
                       SUM(dl_bytes) AS dl_bytes
                FROM telemetry_shards
                WHERE hour >= ?
                GROUP BY hour
                """,
                (since_hour,),
            ) as cur:
                hour_map = {row["hour"]: dict(row) for row in await cur.fetchall()}

            async with conn.execute(
                """
                SELECT hour, COUNT(DISTINCT install_id) AS active_devices
                FROM telemetry_events
                WHERE hour >= ?
                GROUP BY hour
                """,
                (since_hour,),
            ) as cur:
                hour_users = {row["hour"]: int(row["active_devices"]) for row in await cur.fetchall()}

            for offset in range(23, -1, -1):
                hk = (now - timedelta(hours=offset)).strftime("%Y-%m-%dT%H")
                m = hour_map.get(hk, {})
                timeseries.append(
                    {
                        "key": hk,
                        "label": f"{hk[11:13]}:00",
                        "active_devices": hour_users.get(hk, 0),
                        "plays": int(m.get("plays") or 0),
                        "errors": int(m.get("errors") or 0),
                        "listening_min": round(int(m.get("listening_sec") or 0) / 60.0, 1),
                        "dl_mb": round(int(m.get("dl_bytes") or 0) / (1024 * 1024), 1),
                    }
                )
        else:
            async with conn.execute(
                """
                SELECT substr(hour, 1, 10) AS day,
                       SUM(plays) AS plays,
                       SUM(play_errors + resolves_fail) AS errors,
                       SUM(listening_sec) AS listening_sec,
                       SUM(dl_bytes) AS dl_bytes
                FROM telemetry_shards
                WHERE substr(hour, 1, 10) >= ?
                GROUP BY day
                """,
                (since_day,),
            ) as cur:
                day_map = {row["day"]: dict(row) for row in await cur.fetchall()}

            async with conn.execute(
                """
                SELECT day, COUNT(DISTINCT install_id) AS active_devices
                FROM telemetry_daily_active
                WHERE day >= ?
                GROUP BY day
                """,
                (since_day,),
            ) as cur:
                day_users = {row["day"]: int(row["active_devices"]) for row in await cur.fetchall()}

            for offset in range(days_back - 1, -1, -1):
                dk = (now - timedelta(days=offset)).strftime("%Y-%m-%d")
                m = day_map.get(dk, {})
                timeseries.append(
                    {
                        "key": dk,
                        "label": dk[5:],
                        "active_devices": day_users.get(dk, 0),
                        "plays": int(m.get("plays") or 0),
                        "errors": int(m.get("errors") or 0),
                        "listening_min": round(int(m.get("listening_sec") or 0) / 60.0, 1),
                        "dl_mb": round(int(m.get("dl_bytes") or 0) / (1024 * 1024), 1),
                    }
                )

        # ------------------------------------------------------------------
        # 4. Granular Events: Latency Percentiles, Clients, Audio Quality, Errors
        # ------------------------------------------------------------------
        async with conn.execute(
            """
            SELECT client, latency_ms, bitrate_kbps, codec, quality, cache_hit, success
            FROM telemetry_events
            WHERE event_type = 'ytm_resolve' AND ts >= ?
            """,
            (since_iso,),
        ) as cur:
            resolve_rows = await cur.fetchall()

        lat_vals: list[float] = []
        lat_buckets = {"lt_250": 0, "250_600": 0, "600_1200": 0, "1200_2500": 0, "gte_2500": 0}
        client_stats: dict[str, dict[str, Any]] = {}
        bitrate_counts: Counter[str] = Counter()
        codec_counts: Counter[str] = Counter()

        for r in resolve_rows:
            cl = r["client"] or "UNKNOWN"
            if cl not in client_stats:
                client_stats[cl] = {"ok": 0, "fail": 0, "cache_hits": 0, "lats": []}
            if r["success"] == 0:
                client_stats[cl]["fail"] += 1
            else:
                client_stats[cl]["ok"] += 1
            if r["cache_hit"] == 1:
                client_stats[cl]["cache_hits"] += 1
            if r["latency_ms"] is not None and r["latency_ms"] > 0:
                ms = float(r["latency_ms"])
                lat_vals.append(ms)
                lat_buckets[_latency_bucket_label(ms)] += 1
                client_stats[cl]["lats"].append(ms)
            if r["bitrate_kbps"] and r["bitrate_kbps"] > 0:
                br = int(r["bitrate_kbps"])
                bucket_br = (
                    "256+ kbps (Premium)" if br >= 220
                    else "160 kbps (HQ OPUS)" if br >= 145
                    else "128 kbps (AAC)" if br >= 110
                    else "Saver (<=96 kbps)"
                )
                bitrate_counts[bucket_br] += 1
            if r["codec"]:
                codec_counts[str(r["codec"]).upper()] += 1

        lat_vals.sort()
        latency_summary = {
            "p50_ms": _percentile(lat_vals, 50),
            "p95_ms": _percentile(lat_vals, 95),
            "p99_ms": _percentile(lat_vals, 99),
            "avg_ms": round(sum(lat_vals) / len(lat_vals), 1) if lat_vals else 0.0,
            "samples_count": len(lat_vals),
            "buckets": lat_buckets,
        }

        clients_matrix = []
        for cl, st in client_stats.items():
            attempts = st["ok"] + st["fail"]
            lats = sorted(st["lats"])
            clients_matrix.append(
                {
                    "client": cl,
                    "attempts": attempts,
                    "ok": st["ok"],
                    "fail": st["fail"],
                    "success_pct": round((st["ok"] / attempts) * 100, 1) if attempts else 0.0,
                    "cache_hits": st["cache_hits"],
                    "avg_ms": round(sum(lats) / len(lats), 1) if lats else 0.0,
                    "p95_ms": _percentile(lats, 95),
                }
            )
        clients_matrix.sort(key=lambda c: c["attempts"], reverse=True)

        # Download engine speed & reliability
        async with conn.execute(
            """
            SELECT engine, bytes, mbps, success
            FROM telemetry_events
            WHERE event_type = 'download' AND ts >= ?
            """,
            (since_iso,),
        ) as cur:
            dl_rows = await cur.fetchall()
        dl_speeds = sorted(float(r["mbps"]) for r in dl_rows if r["mbps"] and r["mbps"] > 0)
        dl_engines = Counter((r["engine"] or "unknown") for r in dl_rows)

        # Theme & EQ preset distributions from registered devices active in window
        async with conn.execute(
            """
            SELECT theme_id, eq_preset, eq_enabled, country
            FROM telemetry_devices
            WHERE last_seen_day >= ?
            """,
            (since_day,),
        ) as cur:
            dev_rows = await cur.fetchall()
        theme_counts = Counter((r["theme_id"] or "obsidian") for r in dev_rows)
        eq_preset_counts = Counter((r["eq_preset"] or "flat") for r in dev_rows if r["eq_enabled"])
        geo_countries = Counter((r["country"] or "XX") for r in dev_rows)

        # Top Tracks, Artists, Queries & Errors (edge telemetry)
        async with conn.execute(
            """
            SELECT COALESCE(track_key, title) AS k, title, artist, COUNT(*) AS plays
            FROM telemetry_events
            WHERE event_type IN ('play_start', 'play_engaged', 'play_attempt')
              AND title IS NOT NULL AND ts >= ?
            GROUP BY k, title, artist
            ORDER BY plays DESC
            LIMIT 10
            """,
            (since_iso,),
        ) as cur:
            edge_top_tracks = [dict(r) for r in await cur.fetchall()]

        async with conn.execute(
            """
            SELECT artist, COUNT(*) AS plays
            FROM telemetry_events
            WHERE event_type IN ('play_start', 'play_engaged', 'play_attempt')
              AND artist IS NOT NULL AND artist != '' AND ts >= ?
            GROUP BY artist
            ORDER BY plays DESC
            LIMIT 8
            """,
            (since_iso,),
        ) as cur:
            edge_top_artists = [dict(r) for r in await cur.fetchall()]

        async with conn.execute(
            """
            SELECT LOWER(TRIM(query)) AS query, COUNT(*) AS count
            FROM telemetry_events
            WHERE event_type = 'search' AND query IS NOT NULL AND TRIM(query) != '' AND ts >= ?
            GROUP BY LOWER(TRIM(query))
            ORDER BY count DESC
            LIMIT 10
            """,
            (since_iso,),
        ) as cur:
            top_queries = [dict(r) for r in await cur.fetchall()]

        async with conn.execute(
            """
            SELECT ts, event_type, client, platform, variant, country, error, title
            FROM telemetry_events
            WHERE (event_type IN ('play_error', 'ytm_resolve', 'download') AND success = 0 OR event_type = 'play_error')
              AND ts >= ?
            ORDER BY ts DESC
            LIMIT 25
            """,
            (since_iso,),
        ) as cur:
            recent_errors = [dict(r) for r in await cur.fetchall()]

        # Local Server Play History fallback / complement
        async with conn.execute(
            """
            SELECT title, artist, source_type, COUNT(*) AS plays
            FROM play_history
            WHERE played_at >= ?
            GROUP BY title, artist, source_type
            ORDER BY plays DESC
            LIMIT 10
            """,
            (since_iso,),
        ) as cur:
            local_top_tracks = [dict(r) for r in await cur.fetchall()]

        async with conn.execute(
            "SELECT COUNT(*) AS cnt FROM play_history WHERE played_at >= ?",
            (since_iso,),
        ) as cur:
            local_plays_window = int((await cur.fetchone())["cnt"] or 0)

        # Funnel summary
        plays_att = int(agg["plays"] or 0)
        resolves_ok = int(agg["resolves_ok"] or 0)
        resolves_fail = int(agg["resolves_fail"] or 0)
        play_starts = int(agg["play_starts"] or 0)
        play_engaged = int(agg["play_engaged"] or 0)
        completes_plus_dl = int(agg["play_completes"] or 0) + int(agg["downloads_ok"] or 0)

        # Server HTTP telemetry & YTM cache metrics
        now_mono = time.monotonic()
        uptime_sec = max(1, int(now_mono - self._started_at))
        one_min_ago = now_mono - 60.0
        rpm = sum(1 for t in self._req_timestamps if t >= one_min_ago)
        srv_lats = sorted(self._req_latencies)
        ytm_stats = ytm_service.cache_stats() if ytm_service and hasattr(ytm_service, "cache_stats") else {}
        jam_rooms_count = len(jam_manager._rooms) if jam_manager else 0
        jam_listeners = (
            sum(len(r.participants) for r in jam_manager._rooms.values())
            if jam_manager
            else 0
        )

        # Tunnel URL history from SQLite
        async with conn.execute(
            """
            SELECT tunnel_url, worker_url, recorded_at
            FROM telemetry_tunnel_history
            ORDER BY recorded_at DESC
            LIMIT 15
            """
        ) as cur:
            tunnel_history = [dict(r) for r in await cur.fetchall()]

        return {
            "window": window,
            "generated_at": now.isoformat(),
            "worker_status": {
                "configured": bool((self._settings.cf_discovery_url or "").strip()),
                "discovery_url": self.worker_url,
                "telemetry_ready": self.worker_telemetry_ready,
                "last_synced_at": self.last_synced_at,
                "last_error": self.last_error,
                "online_kv_count": len(live_devices),
            },
            "server_urls": {
                **(tunnel_sync.get_url_bundle() if tunnel_sync else {}),
                "history": tunnel_history,
            },
            "presence": {
                "online_now": len(live_devices),
                "playing_now": playing_now,
                "idle_now": idle_now,
                "devices": live_devices[:40],
                "countries": [{"key": k, "count": v} for k, v in live_countries.most_common(12)],
                "colos": [{"key": k, "count": v} for k, v in live_colos.most_common(12)],
                "networks": [{"key": k, "count": v} for k, v in live_nets.most_common(6)],
                "screens": [{"key": k, "count": v} for k, v in live_screens.most_common(8)],
                "variants": [{"key": k, "count": v} for k, v in live_variants.most_common(4)],
                "platforms": [{"key": k, "count": v} for k, v in live_platforms.most_common(4)],
            },
            "growth": {
                "dau": dau,
                "wau": wau,
                "mau": mau,
                "stickiness_pct": stickiness_pct,
                "total_devices": int(g["total_devices"] or 0),
                "new_today": new_today,
                "returning_today": returning_today,
                "ytm_signed_in_pct": ytm_signed_in_pct,
                "ytm_premium_pct": ytm_premium_pct,
                "geo_countries": [{"key": k, "count": v} for k, v in geo_countries.most_common(15)],
            },
            "cohorts": cohort_rows,
            "timeseries": timeseries,
            "funnel": {
                "searches": int(agg["searches"] or 0),
                "play_attempts": plays_att,
                "stream_resolves": resolves_ok,
                "play_starts": play_starts,
                "engaged_plays": play_engaged,
                "completes_or_downloads": completes_plus_dl,
                "resolve_success_pct": round(
                    (resolves_ok / max(1, resolves_ok + resolves_fail)) * 100, 1
                ),
                "engagement_pct": round(
                    (play_engaged / max(1, play_starts)) * 100, 1
                ) if play_starts else 0.0,
            },
            "latency": latency_summary,
            "clients": clients_matrix,
            "audio_quality": {
                "bitrates": [{"key": k, "count": v} for k, v in bitrate_counts.most_common(8)],
                "codecs": [{"key": k, "count": v} for k, v in codec_counts.most_common(8)],
            },
            "downloads": {
                "total_ok": int(agg["downloads_ok"] or 0),
                "total_fail": int(agg["downloads_fail"] or 0),
                "total_mb": round(int(agg["dl_bytes"] or 0) / (1024 * 1024), 1),
                "avg_mbps": round(sum(dl_speeds) / len(dl_speeds), 2) if dl_speeds else 0.0,
                "p95_mbps": _percentile(dl_speeds, 95),
                "engines": [{"key": k, "count": v} for k, v in dl_engines.most_common(6)],
                "cache_hits": int(agg["cache_hits"] or 0),
                "cache_hit_pct": round(
                    (int(agg["cache_hits"] or 0) / max(1, resolves_ok + int(agg["cache_hits"] or 0))) * 100,
                    1,
                ),
            },
            "features": {
                "total_listening_hours": round(int(agg["listening_sec"] or 0) / 3600.0, 2),
                "sponsor_skips": int(agg["sponsor_skips"] or 0),
                "sponsor_min_saved": round(int(agg["sponsor_sec_saved"] or 0) / 60.0, 1),
                "auto_radio_triggers": int(agg["auto_radio_triggers"] or 0),
                "lyrics_opens": int(agg["lyrics_opens"] or 0),
                "share_cards": int(agg["share_cards"] or 0),
                "spotify_imports": int(agg["spotify_imports"] or 0),
                "play_skips": int(agg["play_skips"] or 0),
                "eq_adoption_pct": eq_adoption_pct,
                "eq_presets": [{"key": k, "count": v} for k, v in eq_preset_counts.most_common(6)],
                "themes": [{"key": k, "count": v} for k, v in theme_counts.most_common(8)],
            },
            "top_content": {
                "edge_top_tracks": edge_top_tracks,
                "edge_top_artists": edge_top_artists,
                "top_queries": top_queries,
                "local_top_tracks": local_top_tracks,
            },
            "diagnostics": {
                "recent_errors": recent_errors,
                "play_errors": int(agg["play_errors"] or 0),
                "resolves_fail": resolves_fail,
                "resolve_fail_rate_pct": round(
                    (resolves_fail / max(1, resolves_ok + resolves_fail)) * 100, 1
                ),
            },
            "server_telemetry": {
                "uptime_sec": uptime_sec,
                "total_requests": self._req_total,
                "requests_per_min": rpm,
                "error_rate_pct": round(
                    (self._req_errors / max(1, self._req_total)) * 100, 2
                ),
                "p50_ms": _percentile(srv_lats, 50),
                "p95_ms": _percentile(srv_lats, 95),
                "p99_ms": _percentile(srv_lats, 99),
                "bytes_served": self._bytes_served,
                "active_jam_rooms": jam_rooms_count,
                "active_jam_listeners": jam_listeners,
                "local_plays_window": local_plays_window,
                "ytm_cache": ytm_stats,
                "top_endpoints": [
                    {"endpoint": k, "hits": v} for k, v in self._endpoint_counts.most_common(8)
                ],
            },
        }
