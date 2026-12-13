"""Integration tests for Kuro-Music FastAPI server."""

import io
import struct
import wave
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.main import create_app


def _write_test_wav(path: Path, duration_sec: float = 0.2, sample_rate: int = 44100) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    num_frames = int(duration_sec * sample_rate)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(struct.pack("<" + "h" * (num_frames * 2), *([0] * num_frames * 2)))
    path.write_bytes(buf.getvalue())


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    music_dir = tmp_path / "music"
    config_dir = tmp_path / "config"
    downloads_dir = tmp_path / "downloads"
    music_dir.mkdir()
    config_dir.mkdir()
    downloads_dir.mkdir()

    _write_test_wav(music_dir / "Artist A" / "Test Track.wav")

    test_settings = Settings(
        PORT=2000,
        JWT_SECRET="test-secret-key-with-more-than-32-characters",
        MUSIC_DIR=music_dir,
        CONFIG_DIR=config_dir,
        DOWNLOADS_DIR=downloads_dir,
        ALLOW_REGISTRATION=False,
    )
    get_settings.cache_clear()
    monkeypatch.setattr("app.config.get_settings", lambda: test_settings)
    monkeypatch.setattr("app.main.get_settings", lambda: test_settings)

    app = create_app()
    app.dependency_overrides[get_settings] = lambda: test_settings
    with TestClient(app) as tc:
        # Run scan on TestClient's own event loop portal so aiosqlite shares the loop
        assert tc.portal is not None
        tc.portal.call(tc.app.state.scanner.scan_all)
        yield tc

    get_settings.cache_clear()


def test_health_and_first_run_auth_flow(client: TestClient):
    # Health before setup
    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["setup_required"] is True
    assert body["library_track_count"] == 1

    # First user becomes admin
    reg = client.post(
        "/auth/register",
        json={"username": "admin", "password": "supersecretpassword"},
    )
    assert reg.status_code == 201
    tokens = reg.json()
    assert tokens["user"]["role"] == "admin"
    admin_headers = {"Authorization": f"Bearer {tokens['access_token']}"}

    # Second user without invite fails when ALLOW_REGISTRATION=false
    blocked = client.post(
        "/auth/register",
        json={"username": "alice", "password": "alicepassword"},
    )
    assert blocked.status_code == 403

    # Admin creates invite
    inv = client.post("/auth/invites", json={"expires_hours": 24}, headers=admin_headers)
    assert inv.status_code == 201
    invite_code = inv.json()["code"]

    # Second user registers with invite
    alice_reg = client.post(
        "/auth/register",
        json={"username": "alice", "password": "alicepassword", "invite_code": invite_code},
    )
    assert alice_reg.status_code == 201
    assert alice_reg.json()["user"]["role"] == "user"

    # Refresh token rotation
    ref = client.post("/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert ref.status_code == 200
    new_tokens = ref.json()
    assert new_tokens["refresh_token"] != tokens["refresh_token"]

    # Reusing rotated refresh token fails
    reuse = client.post("/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert reuse.status_code == 401


def test_library_range_streaming_and_unified_playlist(client: TestClient):
    reg = client.post(
        "/auth/register",
        json={"username": "kuro", "password": "kuropassword"},
    )
    token = reg.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # List tracks
    tracks_res = client.get("/api/library/tracks", headers=headers)
    assert tracks_res.status_code == 200
    tracks = tracks_res.json()
    assert len(tracks) == 1
    track_id = tracks[0]["id"]
    assert tracks[0]["format"] == "wav"

    # 206 Partial Content range request
    range_res = client.get(
        f"/api/stream/local/{track_id}",
        headers={**headers, "Range": "bytes=0-43"},
    )
    assert range_res.status_code == 206
    assert range_res.headers["accept-ranges"] == "bytes"
    assert range_res.headers["content-range"].startswith("bytes 0-43/")
    assert len(range_res.content) == 44

    # Unified playlist mixing local + YTM track
    pl = client.post(
        "/api/me/playlists",
        json={"name": "Late Night OLED", "description": "Mixed sources"},
        headers=headers,
    )
    assert pl.status_code == 201
    pl_id = pl.json()["id"]

    add_local = client.post(
        f"/api/me/playlists/{pl_id}/items",
        json={
            "source_type": "local",
            "track_id": track_id,
            "title": tracks[0]["title"],
            "artist": tracks[0]["artist"],
            "duration": tracks[0]["duration"],
        },
        headers=headers,
    )
    assert add_local.status_code == 201

    add_ytm = client.post(
        f"/api/me/playlists/{pl_id}/items",
        json={
            "source_type": "ytm",
            "ytm_video_id": "dQw4w9WgXcQ",
            "title": "YTM Track",
            "artist": "YTM Artist",
            "duration": 212,
        },
        headers=headers,
    )
    assert add_ytm.status_code == 201

    detail = client.get(f"/api/me/playlists/{pl_id}", headers=headers)
    assert detail.status_code == 200
    items = detail.json()["items"]
    assert len(items) == 2
    assert [i["source_type"] for i in items] == ["local", "ytm"]

    # Favorites toggle + play history
    fav_on = client.post(
        "/api/me/favorites/toggle",
        json={
            "source_type": "local",
            "track_id": track_id,
            "title": tracks[0]["title"],
            "artist": tracks[0]["artist"],
        },
        headers=headers,
    )
    assert fav_on.status_code == 200
    assert fav_on.json()["favorited"] is True

    fav_off = client.post(
        "/api/me/favorites/toggle",
        json={
            "source_type": "local",
            "track_id": track_id,
            "title": tracks[0]["title"],
            "artist": tracks[0]["artist"],
        },
        headers=headers,
    )
    assert fav_off.status_code == 200
    assert fav_off.json()["favorited"] is False

    hist_post = client.post(
        "/api/me/history",
        json={
            "source_type": "local",
            "track_id": track_id,
            "title": tracks[0]["title"],
            "artist": tracks[0]["artist"],
        },
        headers=headers,
    )
    assert hist_post.status_code == 201
    hist_list = client.get("/api/me/history", headers=headers)
    assert hist_list.status_code == 200
    assert len(hist_list.json()) == 1


def test_cover_webp_generation_and_lru_cache(client: TestClient, tmp_path: Path):
    from PIL import Image
    from app.services.library_scanner import _save_webp_cover
    from app.services.ytm_service import CachedStreamInfo, StreamURLCache

    # Generate an in-memory PNG and resize to WebP variants
    img_buf = io.BytesIO()
    Image.new("RGB", (800, 800), color=(139, 92, 246)).save(img_buf, format="PNG")
    covers_dir = client.app.dependency_overrides[get_settings]().covers_dir
    cover_hash = _save_webp_cover(img_buf.getvalue(), covers_dir)
    assert cover_hash is not None
    assert (covers_dir / f"{cover_hash}.webp").is_file()
    assert (covers_dir / f"{cover_hash}_sm.webp").is_file()

    cov_res = client.get(f"/api/library/covers/{cover_hash}.webp")
    assert cov_res.status_code == 200
    assert cov_res.headers["content-type"] == "image/webp"

    # LRU cache check via TestClient portal
    async def _check_lru():
        cache = StreamURLCache(max_size=16, default_ttl=300)
        for i in range(17):
            await cache.set(
                CachedStreamInfo(
                    video_id=f"vid-{i}",
                    url=f"https://example.com/{i}",
                    mime_type="audio/mp4",
                    http_headers={},
                    content_length=100,
                    expires_at=9999999999.0,
                )
            )
        assert await cache.get("vid-0") is None  # Evicted oldest
        assert (await cache.get("vid-16")) is not None

    assert client.portal is not None
    client.portal.call(_check_lru)


def test_encrypted_ytm_auth_mirrors_lyrics_and_jam_ws(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    reg = client.post(
        "/auth/register",
        json={"username": "jamhost", "password": "hostpassword"},
    )
    token = reg.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Missing SAPISID/SID cookie should return 400
    bad_auth = client.post(
        "/api/user/ytm-auth",
        json={"cookies": "PREF=tz=UTC"},
        headers=headers,
    )
    assert bad_auth.status_code == 400

    # Mock YTMusic.get_account_info so no external network call is made
    class _FakeYTM:
        def __init__(self, auth=None):
            self.auth = auth

        def get_account_info(self):
            return {"accountName": "Kuro Tester"}

        def get_playlist(self, playlist_id, limit=100):
            return {"title": "Night Drive", "tracks": []}

    monkeypatch.setattr("app.services.ytm_service.YTMusic", _FakeYTM)

    secret_cookie = "SAPISID=supersecret_cookie_value; SID=abc123"
    ok_auth = client.post(
        "/api/user/ytm-auth",
        json={"cookies": secret_cookie, "user_agent": "KuroTest/1.0"},
        headers=headers,
    )
    assert ok_auth.status_code == 200
    assert ok_auth.json()["connected"] is True
    assert ok_auth.json()["account_label"] == "Kuro Tester"

    # Verify stored payload in SQLite is Fernet-encrypted (no plaintext cookie leak)
    async def _check_encrypted():
        async with client.app.state.db.conn.execute(
            "SELECT encrypted_auth_json FROM user_ytm_auth"
        ) as cur:
            row = await cur.fetchone()
        assert row is not None
        assert "supersecret_cookie_value" not in row["encrypted_auth_json"]

    assert client.portal is not None
    client.portal.call(_check_encrypted)

    # Toggle Auto-Mirror on a YTM playlist
    mirror_res = client.post(
        "/api/ytm/playlists/PL_TEST_123/mirror",
        json={"enabled": True, "title": "Night Drive"},
        headers=headers,
    )
    assert mirror_res.status_code == 200
    assert mirror_res.json()["auto_mirror"] is True

    mirrors = client.get("/api/ytm/mirrors", headers=headers)
    assert mirrors.status_code == 200
    assert len(mirrors.json()) == 1

    # Lyrics endpoint returns synced_lrc=None when no .lrc exists
    tracks = client.get("/api/library/tracks", headers=headers).json()
    lyr = client.get(f"/api/library/tracks/{tracks[0]['id']}/lyrics", headers=headers)
    assert lyr.status_code == 200
    assert lyr.json()["synced_lrc"] is None

    # Create Jam room & verify WebSocket state_sync broadcast
    room_res = client.post("/api/jam/rooms", json={"name": "Test Jam"}, headers=headers)
    assert room_res.status_code == 201
    room_code = room_res.json()["room_code"]

    with client.websocket_connect(f"/ws/jam/{room_code}?token={token}") as ws:
        initial = ws.receive_json()
        assert initial["type"] == "state_sync"
        assert initial["participant_count"] == 1

        ws.send_json(
            {
                "type": "play_track",
                "track": {
                    "key": f"local:{tracks[0]['id']}",
                    "sourceType": "local",
                    "trackId": tracks[0]["id"],
                    "title": tracks[0]["title"],
                    "artist": tracks[0]["artist"],
                    "album": tracks[0]["album"],
                    "duration": tracks[0]["duration"],
                    "qualityLabel": tracks[0]["quality_label"],
                },
            }
        )
        updated = ws.receive_json()
        assert updated["is_playing"] is True
        assert updated["current_track"]["title"] == tracks[0]["title"]


def test_backend_gui_and_admin_overview(client: TestClient):
    # Root serves Backend GUI HTML and static assets
    index_res = client.get("/")
    assert index_res.status_code == 200
    assert "Kuro-Music Server" in index_res.text
    assert 'id="player-close"' in index_res.text
    assert 'id="logs-viewer"' in index_res.text

    css_res = client.get("/static/styles.css")
    assert css_res.status_code == 200
    js_res = client.get("/static/app.js")
    assert js_res.status_code == 200
    logo_res = client.get("/static/logo.svg")
    assert logo_res.status_code == 200
    fav_res = client.get("/favicon.ico")
    assert fav_res.status_code == 200

    # First user is admin and can access /api/admin/overview
    admin_reg = client.post(
        "/auth/register",
        json={"username": "admin", "password": "adminpassword"},
    )
    assert admin_reg.status_code == 201
    admin_headers = {"Authorization": f"Bearer {admin_reg.json()['access_token']}"}

    ov_res = client.get("/api/admin/overview", headers=admin_headers)
    assert ov_res.status_code == 200
    ov = ov_res.json()
    assert len(ov["users"]) == 1
    assert ov["users"][0]["username"] == "admin"
    assert "password_hash" not in ov["users"][0]
    assert ov["stats"]["tracks_total"] == 1

    # Non-admin user cannot access /api/admin/overview
    inv = client.post("/auth/invites", json={"expires_hours": 12}, headers=admin_headers)
    user_reg = client.post(
        "/auth/register",
        json={"username": "listener", "password": "listenerpassword", "invite_code": inv.json()["code"]},
    )
    assert user_reg.status_code == 201
    user_headers = {"Authorization": f"Bearer {user_reg.json()['access_token']}"}
    forbidden = client.get("/api/admin/overview", headers=user_headers)
    assert forbidden.status_code == 403
    assert client.get("/api/admin/logs", headers=user_headers).status_code == 403

    # Admin can inspect, filter, and clear live logs
    import logging
    logging.getLogger("kuro.test").warning("sample diagnostic log entry")
    logs_res = client.get("/api/admin/logs?level=WARNING&q=diagnostic", headers=admin_headers)
    assert logs_res.status_code == 200
    logs_body = logs_res.json()
    assert any("sample diagnostic log entry" in e["message"] for e in logs_body["logs"])

    clear_res = client.delete("/api/admin/logs", headers=admin_headers)
    assert clear_res.status_code == 204
    after_clear = client.get("/api/admin/logs", headers=admin_headers).json()
    assert after_clear["buffer_size"] == 0


def test_ytm_playlist_detail_normalization_and_ytdlp_fallback(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    reg = client.post(
        "/auth/register",
        json={"username": "pltester", "password": "plpassword"},
    )
    assert reg.status_code == 201
    headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}

    seen_calls: list[tuple[str, int | None]] = []

    class _FakeYTM:
        def get_playlist(self, playlist_id: str, limit: int | None = 100):
            seen_calls.append((playlist_id, limit))
            if playlist_id == "PL_FAILS_YTM":
                raise RuntimeError("browse rejected")
            return {
                "title": "All Tracks",
                "tracks": [
                    {
                        "videoId": "vid001",
                        "title": "Song One",
                        "artists": [{"name": "Artist A"}],
                        "duration_seconds": 180,
                    }
                ],
            }

    class _FakeYDL:
        def __init__(self, _opts):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def extract_info(self, _url: str, download: bool = False):
            assert download is False
            return {
                "title": "YouTube Fallback Playlist",
                "entries": [
                    {
                        "id": "ytVid99",
                        "title": "YT Track",
                        "uploader": "YT Channel",
                        "duration": 215,
                    }
                ],
            }

    client.app.state.ytm._ytmusic = _FakeYTM()
    monkeypatch.setattr("app.services.ytm_service.YoutubeDL", _FakeYDL)

    # VL prefix is stripped and limit=None is passed to load all tracks
    res_vl = client.get("/api/ytm/playlists/VLPL_FULL_LIST", headers=headers)
    assert res_vl.status_code == 200
    body_vl = res_vl.json()
    assert body_vl["playlist_id"] == "PL_FULL_LIST"
    assert body_vl["track_count"] == 1
    assert seen_calls[0] == ("PL_FULL_LIST", None)

    # Falls back to yt-dlp when ytmusicapi fails on a playlist ID
    res_fb = client.get("/api/ytm/playlists/PL_FAILS_YTM", headers=headers)
    assert res_fb.status_code == 200
    body_fb = res_fb.json()
    assert body_fb["title"] == "YouTube Fallback Playlist"
    assert body_fb["tracks"][0]["video_id"] == "ytVid99"
    assert body_fb["tracks"][0]["artist"] == "YT Channel"


def test_tunnel_sync_publishes_to_discovery_worker(tmp_path: Path):
    import asyncio
    import httpx
    from app.services.tunnel_sync import TunnelSyncService

    published: list[dict] = []

    def _handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/_update":
            published.append(
                {
                    "auth": request.headers.get("Authorization"),
                    "body": request.read().decode("utf-8"),
                }
            )
            return httpx.Response(200, json={"ok": True})
        return httpx.Response(404)

    settings = Settings(
        PORT=2000,
        JWT_SECRET="test-secret-key-with-more-than-32-characters",
        MUSIC_DIR=tmp_path / "music",
        CONFIG_DIR=tmp_path / "config",
        DOWNLOADS_DIR=tmp_path / "downloads",
        CF_DISCOVERY_URL="https://kuro-music.example.workers.dev",
        CF_DISCOVERY_SECRET="super-secret-token",
    )
    svc = TunnelSyncService(settings)

    async def _run():
        transport = httpx.MockTransport(_handler)
        async with httpx.AsyncClient(transport=transport) as mock_client:
            await svc._publish_if_needed(mock_client, "https://sample-abc.trycloudflare.com")
            # Second call with same URL should be deduplicated
            await svc._publish_if_needed(mock_client, "https://sample-abc.trycloudflare.com")

    asyncio.run(_run())
    assert len(published) == 1
    assert published[0]["auth"] == "Bearer super-secret-token"
    assert "https://sample-abc.trycloudflare.com" in published[0]["body"]
    assert svc.status_dict()["discovery_url"] == "https://kuro-music.example.workers.dev"


def test_ytm_browser_auth_payload_enables_ytmusic_browser_mode():
    import json
    from ytmusicapi import YTMusic
    from ytmusicapi.auth.types import AuthType
    from app.models import YTMAuthConnectRequest
    from app.services.ytm_service import build_browser_auth_payload

    payload = build_browser_auth_payload(
        YTMAuthConnectRequest(cookies="SAPISID=test_sapisid_value; SID=test_sid_value")
    )
    assert payload["Authorization"].startswith("SAPISIDHASH ")
    assert payload["X-Origin"] == "https://music.youtube.com"
    assert "__Secure-3PAPISID=test_sapisid_value" in payload["Cookie"]

    ytm = YTMusic(auth=json.dumps(payload))
    assert ytm.auth_type == AuthType.BROWSER
    assert ytm.sapisid == "test_sapisid_value"


def test_hd_cover_upgrade_and_per_account_track_removal(client: TestClient):
    from PIL import Image
    from app.services.library_scanner import _save_webp_cover
    from app.services.ytm_service import upgrade_hd_cover_url

    assert (
        upgrade_hd_cover_url("https://lh3.googleusercontent.com/abc=w120-h120-l90-rj")
        == "https://lh3.googleusercontent.com/abc=w1200-h1200-l90-rj"
    )

    # Save 1400x1400 source image -> WebP full should scale to 1200x1200 (not 640x640)
    buf = io.BytesIO()
    Image.new("RGB", (1400, 1400), color=(56, 189, 248)).save(buf, format="PNG")
    covers_dir = client.app.dependency_overrides[get_settings]().covers_dir
    chash = _save_webp_cover(buf.getvalue(), covers_dir)
    assert chash is not None
    with Image.open(covers_dir / f"{chash}.webp") as out_img:
        assert out_img.size == (1200, 1200)

    # First user = admin, second user = standard user
    admin_reg = client.post("/auth/register", json={"username": "admin", "password": "adminpassword"})
    admin_headers = {"Authorization": f"Bearer {admin_reg.json()['access_token']}"}

    inv = client.post("/auth/invites", json={"expires_hours": 12}, headers=admin_headers)
    user_reg = client.post(
        "/auth/register",
        json={"username": "alice", "password": "alicepassword", "invite_code": inv.json()["code"]},
    )
    user_headers = {"Authorization": f"Bearer {user_reg.json()['access_token']}"}

    tracks = client.get("/api/library/tracks", headers=user_headers).json()
    assert len(tracks) == 1
    tid = tracks[0]["id"]

    # Non-admin removes shared track -> hidden for alice, still visible for admin & file kept
    rem_user = client.delete(f"/api/library/tracks/{tid}", headers=user_headers)
    assert rem_user.status_code == 200
    assert rem_user.json()["file_deleted"] is False
    assert client.get("/api/library/tracks", headers=user_headers).json() == []
    assert len(client.get("/api/library/tracks", headers=admin_headers).json()) == 1

    # Admin removes track -> deleted from server & disk
    rem_admin = client.delete(f"/api/library/tracks/{tid}", headers=admin_headers)
    assert rem_admin.status_code == 200
    assert rem_admin.json()["file_deleted"] is True
    assert client.get("/api/library/tracks", headers=admin_headers).json() == []


def test_advanced_analytics_warehouse_and_server_url_endpoints(client: TestClient):
    from datetime import datetime, timezone

    # Setup admin & standard user
    admin_reg = client.post(
        "/auth/register",
        json={"username": "analyticsadmin", "password": "adminpassword123"},
    )
    assert admin_reg.status_code == 201
    admin_headers = {"Authorization": f"Bearer {admin_reg.json()['access_token']}"}

    inv = client.post("/auth/invites", json={"expires_hours": 12}, headers=admin_headers)
    user_reg = client.post(
        "/auth/register",
        json={
            "username": "regularuser",
            "password": "userpassword123",
            "invite_code": inv.json()["code"],
        },
    )
    assert user_reg.status_code == 201
    user_headers = {"Authorization": f"Bearer {user_reg.json()['access_token']}"}

    # Standard user cannot access analytics or server URL endpoints
    assert client.get("/api/admin/analytics", headers=user_headers).status_code == 403
    assert client.post("/api/admin/server-url/notify", headers=user_headers).status_code == 403

    # Ingest a realistic Cloudflare Worker KV snapshot directly and verify idempotency
    now = datetime.now(timezone.utc)
    today = now.strftime("%Y-%m-%d")
    hour = now.strftime("%Y-%m-%dT%H")
    now_iso = now.isoformat()

    snapshot_payload = {
        "telemetry_ready": True,
        "worker_url": "https://kuro-music.example.workers.dev",
        "tunnel": {
            "url": "https://abc-sample.trycloudflare.com",
            "history": [
                {"url": "https://abc-sample.trycloudflare.com", "updated_at": now_iso}
            ],
        },
        "active_now": [
            {
                "id": "dev-alpha-0001",
                "v": "standalone",
                "p": "android",
                "av": "1.0.0",
                "c": "IN",
                "co": "BOM",
                "nt": "wifi",
                "pl": 1,
                "sc": "Home",
                "ys": 1,
                "yp": 1,
                "q": "high",
                "br": 256,
                "cd": "OPUS",
                "cl": "ANDROID_MUSIC",
                "eq": 1,
                "ep": "bass",
                "th": "crimson",
                "ts": now_iso,
            },
            {
                "id": "dev-beta-0002",
                "v": "selfhosted",
                "p": "ios",
                "av": "1.0.0",
                "c": "US",
                "co": "SJC",
                "nt": "cellular",
                "pl": 0,
                "sc": "Search",
                "ys": 0,
                "yp": 0,
                "q": "auto",
                "br": 128,
                "cd": "AAC",
                "cl": "IOS_PRODUCER",
                "eq": 0,
                "ep": "flat",
                "th": "obsidian",
                "ts": now_iso,
            },
        ],
        "users_meta": [
            {"id": "dev-alpha-0001", "fs": today, "ld": today, "dc": 1, "c": "IN", "p": "android", "v": "standalone"},
            {"id": "dev-beta-0002", "fs": today, "ld": today, "dc": 1, "c": "US", "p": "ios", "v": "selfhosted"},
        ],
        "shards": [
            {
                "key": f"ev:{hour}:0",
                "hour": hour,
                "updated_at": now_iso,
                "unique_ids": ["dev-alpha-0001", "dev-beta-0002"],
                "counts": {
                    "heartbeats": 4,
                    "plays": 5,
                    "play_starts": 5,
                    "play_engaged": 4,
                    "play_completes": 3,
                    "play_skips": 1,
                    "play_errors": 1,
                    "resolves_ok": 4,
                    "resolves_fail": 1,
                    "cache_hits": 2,
                    "downloads_ok": 2,
                    "downloads_fail": 0,
                    "searches": 3,
                    "lyrics_opens": 2,
                    "share_cards": 1,
                    "spotify_imports": 1,
                    "sponsor_skips": 2,
                    "sponsor_sec_saved": 42,
                    "auto_radio_triggers": 2,
                    "listening_sec": 720,
                    "dl_bytes": 12582912,
                },
                "events": [
                    {
                        "id": "evt-res-1",
                        "install_id": "dev-alpha-0001",
                        "type": "ytm_resolve",
                        "ts": now_iso,
                        "client": "ANDROID_MUSIC",
                        "latency_ms": 180,
                        "bitrate_kbps": 256,
                        "codec": "OPUS",
                        "cache_hit": False,
                        "success": True,
                    },
                    {
                        "id": "evt-res-2",
                        "install_id": "dev-beta-0002",
                        "type": "ytm_resolve",
                        "ts": now_iso,
                        "client": "VISIONOS",
                        "latency_ms": 940,
                        "bitrate_kbps": 160,
                        "codec": "OPUS",
                        "cache_hit": True,
                        "success": True,
                    },
                    {
                        "id": "evt-res-fail",
                        "install_id": "dev-beta-0002",
                        "type": "ytm_resolve",
                        "ts": now_iso,
                        "client": "IOS_PRODUCER",
                        "latency_ms": 1850,
                        "success": False,
                        "error": "HTTP 403",
                    },
                    {
                        "id": "evt-dl-1",
                        "install_id": "dev-alpha-0001",
                        "type": "download",
                        "ts": now_iso,
                        "engine": "native_chunked",
                        "bytes": 12582912,
                        "mbps": 14.5,
                        "success": True,
                    },
                    {
                        "id": "evt-play-1",
                        "install_id": "dev-alpha-0001",
                        "type": "play_start",
                        "ts": now_iso,
                        "track_key": "ytm:abc123",
                        "title": "Midnight Drive",
                        "artist": "Kuro Synth",
                    },
                ],
            }
        ],
    }

    assert client.portal is not None
    # Ingest twice to verify shard & event deduplication (no double counting)
    client.portal.call(client.app.state.telemetry.ingest_snapshot, snapshot_payload)
    client.portal.call(client.app.state.telemetry.ingest_snapshot, snapshot_payload)

    res = client.get("/api/admin/analytics?window=7d", headers=admin_headers)
    assert res.status_code == 200
    body = res.json()

    assert body["presence"]["online_now"] == 2
    assert body["presence"]["playing_now"] == 1
    assert body["presence"]["idle_now"] == 1
    assert body["growth"]["dau"] == 2
    assert body["growth"]["mau"] == 2
    assert body["growth"]["stickiness_pct"] == 100.0
    assert body["growth"]["ytm_premium_pct"] == 50.0
    assert body["funnel"]["play_attempts"] == 5
    assert body["funnel"]["engaged_plays"] == 4
    assert body["funnel"]["resolve_success_pct"] == 80.0
    assert body["latency"]["samples_count"] == 3
    assert body["latency"]["p50_ms"] == 940.0
    assert body["downloads"]["total_mb"] == 12.0
    assert body["downloads"]["avg_mbps"] == 14.5
    assert body["features"]["sponsor_skips"] == 2
    assert body["features"]["share_cards"] == 1
    assert body["top_content"]["edge_top_tracks"][0]["title"] == "Midnight Drive"
    assert body["diagnostics"]["recent_errors"][0]["error"] == "HTTP 403"
    assert body["server_telemetry"]["total_requests"] >= 1
    assert body["server_urls"]["history"][0]["tunnel_url"] == "https://abc-sample.trycloudflare.com"

    # Server URL bundle & webhook notification (when webhook unset)
    srv_url = client.get("/api/admin/server-url", headers=admin_headers)
    assert srv_url.status_code == 200
    assert "local_urls" in srv_url.json()

    notify_res = client.post("/api/admin/server-url/notify", headers=admin_headers)
    assert notify_res.status_code == 200
    assert notify_res.json()["sent"] is False
    assert "local_urls" in notify_res.json()["urls"]





