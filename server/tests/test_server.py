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

