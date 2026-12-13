-- Kuro-Music SQLite Schema (WAL Mode Enabled)

CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS invite_codes (
    code TEXT PRIMARY KEY,
    created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    used_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT,
    used_at TEXT
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    revoked INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tracks (
    id TEXT PRIMARY KEY,
    file_path TEXT UNIQUE NOT NULL,
    file_size INTEGER NOT NULL,
    mtime_ns INTEGER NOT NULL,
    title TEXT NOT NULL,
    artist TEXT NOT NULL DEFAULT 'Unknown Artist',
    album TEXT NOT NULL DEFAULT 'Unknown Album',
    album_artist TEXT,
    genre TEXT,
    year INTEGER,
    track_number INTEGER,
    disc_number INTEGER,
    duration REAL NOT NULL DEFAULT 0,
    format TEXT NOT NULL,
    bitrate INTEGER,
    sample_rate INTEGER,
    bit_depth INTEGER,
    channels INTEGER,
    cover_hash TEXT,
    source TEXT NOT NULL DEFAULT 'local' CHECK (source IN ('local', 'ytm_saved')),
    ytm_video_id TEXT,
    lyrics_lrc TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_removed_tracks (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    removed_at TEXT NOT NULL,
    PRIMARY KEY (user_id, track_id)
);

CREATE TABLE IF NOT EXISTS user_ytm_auth (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    encrypted_auth_json TEXT NOT NULL,
    account_label TEXT,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mirrored_ytm_playlists (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    ytm_playlist_id TEXT NOT NULL,
    title TEXT NOT NULL,
    auto_mirror INTEGER NOT NULL DEFAULT 1,
    last_synced_at TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (user_id, ytm_playlist_id)
);

CREATE TABLE IF NOT EXISTS favorites (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_key TEXT NOT NULL,
    source_type TEXT NOT NULL CHECK (source_type IN ('local', 'ytm')),
    track_id TEXT REFERENCES tracks(id) ON DELETE SET NULL,
    ytm_video_id TEXT,
    title TEXT NOT NULL,
    artist TEXT NOT NULL,
    album TEXT,
    duration REAL,
    cover_url TEXT,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, item_key)
);

CREATE TABLE IF NOT EXISTS play_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source_type TEXT NOT NULL CHECK (source_type IN ('local', 'ytm')),
    track_id TEXT REFERENCES tracks(id) ON DELETE SET NULL,
    ytm_video_id TEXT,
    title TEXT NOT NULL,
    artist TEXT NOT NULL,
    album TEXT,
    duration REAL,
    cover_url TEXT,
    played_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS playlists (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    is_public INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS playlist_items (
    id TEXT PRIMARY KEY,
    playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    source_type TEXT NOT NULL CHECK (source_type IN ('local', 'ytm')),
    track_id TEXT REFERENCES tracks(id) ON DELETE SET NULL,
    ytm_video_id TEXT,
    title TEXT NOT NULL,
    artist TEXT NOT NULL,
    album TEXT,
    duration REAL,
    cover_url TEXT,
    added_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS download_jobs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    video_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('queued', 'downloading', 'processing', 'completed', 'failed')),
    title TEXT,
    artist TEXT,
    track_id TEXT,
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tracks_title ON tracks(title);
CREATE INDEX IF NOT EXISTS idx_tracks_artist ON tracks(artist);
CREATE INDEX IF NOT EXISTS idx_tracks_album ON tracks(album);
CREATE INDEX IF NOT EXISTS idx_tracks_created_at ON tracks(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tracks_ytm_id ON tracks(ytm_video_id);
CREATE INDEX IF NOT EXISTS idx_play_history_user_time ON play_history(user_id, played_at DESC);
CREATE INDEX IF NOT EXISTS idx_playlist_items_order ON playlist_items(playlist_id, position);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_download_jobs_user ON download_jobs(user_id, created_at DESC);

-- Telemetry & Edge Analytics Warehouse (populated from Cloudflare Worker + KV)
CREATE TABLE IF NOT EXISTS telemetry_devices (
    install_id TEXT PRIMARY KEY,
    first_seen_day TEXT NOT NULL,
    last_seen_day TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    days_active INTEGER NOT NULL DEFAULT 1,
    country TEXT,
    colo TEXT,
    variant TEXT,
    platform TEXT,
    app_version TEXT,
    os_version TEXT,
    device_model TEXT,
    ytm_signed_in INTEGER NOT NULL DEFAULT 0,
    ytm_premium INTEGER NOT NULL DEFAULT 0,
    theme_id TEXT,
    eq_preset TEXT,
    eq_enabled INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS telemetry_daily_active (
    day TEXT NOT NULL,
    install_id TEXT NOT NULL,
    country TEXT,
    variant TEXT,
    platform TEXT,
    PRIMARY KEY (day, install_id)
);

CREATE TABLE IF NOT EXISTS telemetry_shards (
    shard_key TEXT PRIMARY KEY,
    hour TEXT NOT NULL,
    listening_sec INTEGER NOT NULL DEFAULT 0,
    dl_bytes INTEGER NOT NULL DEFAULT 0,
    plays INTEGER NOT NULL DEFAULT 0,
    play_starts INTEGER NOT NULL DEFAULT 0,
    play_engaged INTEGER NOT NULL DEFAULT 0,
    play_completes INTEGER NOT NULL DEFAULT 0,
    play_skips INTEGER NOT NULL DEFAULT 0,
    play_errors INTEGER NOT NULL DEFAULT 0,
    resolves_ok INTEGER NOT NULL DEFAULT 0,
    resolves_fail INTEGER NOT NULL DEFAULT 0,
    cache_hits INTEGER NOT NULL DEFAULT 0,
    downloads_ok INTEGER NOT NULL DEFAULT 0,
    downloads_fail INTEGER NOT NULL DEFAULT 0,
    searches INTEGER NOT NULL DEFAULT 0,
    lyrics_opens INTEGER NOT NULL DEFAULT 0,
    share_cards INTEGER NOT NULL DEFAULT 0,
    spotify_imports INTEGER NOT NULL DEFAULT 0,
    sponsor_skips INTEGER NOT NULL DEFAULT 0,
    sponsor_sec_saved INTEGER NOT NULL DEFAULT 0,
    auto_radio_triggers INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS telemetry_events (
    id TEXT PRIMARY KEY,
    install_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    ts TEXT NOT NULL,
    day TEXT NOT NULL,
    hour TEXT NOT NULL,
    country TEXT,
    colo TEXT,
    variant TEXT,
    platform TEXT,
    client TEXT,
    latency_ms INTEGER,
    bitrate_kbps INTEGER,
    codec TEXT,
    quality TEXT,
    cache_hit INTEGER,
    success INTEGER,
    track_key TEXT,
    title TEXT,
    artist TEXT,
    query TEXT,
    error TEXT,
    engine TEXT,
    bytes INTEGER,
    mbps REAL,
    saved_sec INTEGER
);

CREATE TABLE IF NOT EXISTS telemetry_tunnel_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tunnel_url TEXT NOT NULL,
    worker_url TEXT,
    recorded_at TEXT NOT NULL,
    UNIQUE (tunnel_url, recorded_at)
);

CREATE INDEX IF NOT EXISTS idx_telemetry_events_day ON telemetry_events(day, event_type);
CREATE INDEX IF NOT EXISTS idx_telemetry_events_ts ON telemetry_events(ts DESC);
CREATE INDEX IF NOT EXISTS idx_telemetry_shards_hour ON telemetry_shards(hour);
CREATE INDEX IF NOT EXISTS idx_telemetry_daily_day ON telemetry_daily_active(day);
