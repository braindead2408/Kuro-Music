"""Pydantic request and response schemas for Kuro-Music API."""

from typing import Literal
from pydantic import BaseModel, Field


class UserOut(BaseModel):
    id: str
    username: str
    role: Literal["admin", "user"]
    created_at: str


class TokenPair(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserOut


class LoginRequest(BaseModel):
    username: str = Field(min_length=2, max_length=64)
    password: str = Field(min_length=4, max_length=128)


class RegisterRequest(BaseModel):
    username: str = Field(min_length=2, max_length=64, pattern=r"^[a-zA-Z0-9_.-]+$")
    password: str = Field(min_length=6, max_length=128)
    invite_code: str | None = None


class RefreshRequest(BaseModel):
    refresh_token: str


class InviteCreateRequest(BaseModel):
    expires_hours: int | None = Field(default=72, ge=1, le=720)


class InviteOut(BaseModel):
    code: str
    created_by: str
    used_by: str | None = None
    created_at: str
    expires_at: str | None = None
    used_at: str | None = None


class TrackOut(BaseModel):
    id: str
    title: str
    artist: str
    album: str
    album_artist: str | None = None
    genre: str | None = None
    year: int | None = None
    track_number: int | None = None
    disc_number: int | None = None
    duration: float
    format: str
    bitrate: int | None = None
    sample_rate: int | None = None
    bit_depth: int | None = None
    channels: int | None = None
    cover_url: str | None = None
    cover_thumb_url: str | None = None
    source: Literal["local", "ytm_saved"] = "local"
    ytm_video_id: str | None = None
    quality_label: str
    created_at: str


class YTMTrackOut(BaseModel):
    video_id: str
    title: str
    artist: str
    album: str | None = None
    duration: float | None = None
    cover_url: str | None = None
    is_explicit: bool = False
    saved_track_id: str | None = None


class FavoriteToggleRequest(BaseModel):
    source_type: Literal["local", "ytm"]
    track_id: str | None = None
    ytm_video_id: str | None = None
    title: str
    artist: str
    album: str | None = None
    duration: float | None = None
    cover_url: str | None = None


class FavoriteOut(BaseModel):
    item_key: str
    source_type: Literal["local", "ytm"]
    track_id: str | None = None
    ytm_video_id: str | None = None
    title: str
    artist: str
    album: str | None = None
    duration: float | None = None
    cover_url: str | None = None
    created_at: str


class PlayHistoryCreate(BaseModel):
    source_type: Literal["local", "ytm"]
    track_id: str | None = None
    ytm_video_id: str | None = None
    title: str
    artist: str
    album: str | None = None
    duration: float | None = None
    cover_url: str | None = None


class PlayHistoryOut(PlayHistoryCreate):
    id: int
    played_at: str


class PlaylistCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=500)
    is_public: bool = False


class PlaylistUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    is_public: bool | None = None


class PlaylistItemAdd(BaseModel):
    source_type: Literal["local", "ytm"]
    track_id: str | None = None
    ytm_video_id: str | None = None
    title: str
    artist: str
    album: str | None = None
    duration: float | None = None
    cover_url: str | None = None


class PlaylistItemOut(BaseModel):
    id: str
    playlist_id: str
    position: int
    source_type: Literal["local", "ytm"]
    track_id: str | None = None
    ytm_video_id: str | None = None
    title: str
    artist: str
    album: str | None = None
    duration: float | None = None
    cover_url: str | None = None
    added_at: str


class PlaylistOut(BaseModel):
    id: str
    user_id: str
    name: str
    description: str
    is_public: bool
    item_count: int = 0
    cover_urls: list[str] = Field(default_factory=list)
    created_at: str
    updated_at: str


class PlaylistDetailOut(PlaylistOut):
    items: list[PlaylistItemOut] = Field(default_factory=list)


class DownloadJobOut(BaseModel):
    id: str
    video_id: str
    status: Literal["queued", "downloading", "processing", "completed", "failed"]
    title: str | None = None
    artist: str | None = None
    track_id: str | None = None
    error: str | None = None
    created_at: str
    updated_at: str


class HealthOut(BaseModel):
    status: str
    version: str
    library_track_count: int
    disk_total_bytes: int
    disk_used_bytes: int
    disk_free_bytes: int
    yt_dlp_available: bool
    yt_dlp_version: str | None = None
    ffmpeg_available: bool
    registration_open: bool
    setup_required: bool


class YTMAuthConnectRequest(BaseModel):
    cookies: str = Field(min_length=8)
    user_agent: str | None = None
    auth_user: str = "0"


class YTMAuthStatusOut(BaseModel):
    connected: bool
    account_label: str | None = None
    updated_at: str | None = None


class YTMRateRequest(BaseModel):
    rating: Literal["LIKE", "DISLIKE", "INDIFFERENT"]


class YTMPlaylistEditRequest(BaseModel):
    video_ids: list[str] = Field(min_length=1, max_length=50)


class YTMPlaylistSummaryOut(BaseModel):
    playlist_id: str
    title: str
    subtitle: str | None = None
    cover_url: str | None = None
    track_count: int | None = None
    auto_mirror: bool = False


class YTMPlaylistMirrorRequest(BaseModel):
    enabled: bool
    title: str | None = None


class MirroredPlaylistOut(BaseModel):
    id: str
    ytm_playlist_id: str
    title: str
    auto_mirror: bool
    last_synced_at: str | None = None
    created_at: str


class JamRoomCreateRequest(BaseModel):
    name: str = Field(default="Kuro Jam", min_length=1, max_length=80)


class JamRoomOut(BaseModel):
    room_code: str
    name: str
    host_user_id: str
    host_username: str
    participant_count: int
    is_playing: bool
    position_sec: float
    current_track: dict | None = None
    queue: list[dict] = Field(default_factory=list)
