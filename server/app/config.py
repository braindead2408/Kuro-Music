"""Application configuration loaded from environment variables / .env."""

from functools import lru_cache
from pathlib import Path
from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    port: int = Field(default=2000, alias="PORT")
    jwt_secret: str = Field(
        default="dev-insecure-secret-change-in-production-32chars",
        alias="JWT_SECRET",
    )
    access_token_expire_minutes: int = Field(default=30, alias="ACCESS_TOKEN_EXPIRE_MINUTES")
    refresh_token_expire_days: int = Field(default=30, alias="REFRESH_TOKEN_EXPIRE_DAYS")

    music_dir: Path = Field(default=Path("/music"), alias="MUSIC_DIR")
    config_dir: Path = Field(default=Path("/config"), alias="CONFIG_DIR")
    downloads_dir: Path = Field(default=Path("/downloads"), alias="DOWNLOADS_DIR")

    max_transcode_bitrate: int = Field(default=320, alias="MAX_TRANSCODE_BITRATE")
    allow_registration: bool = Field(default=False, alias="ALLOW_REGISTRATION")
    cors_origins: str = Field(default="*", alias="CORS_ORIGINS")

    ytm_cache_max_size: int = Field(default=256, alias="YTM_CACHE_MAX_SIZE")
    ytm_cache_ttl_seconds: int = Field(default=14400, alias="YTM_CACHE_TTL_SECONDS")
    log_level: str = Field(default="INFO", alias="LOG_LEVEL")

    tunnel_metrics_url: str | None = Field(default=None, alias="TUNNEL_METRICS_URL")
    cf_discovery_url: str | None = Field(default=None, alias="CF_DISCOVERY_URL")
    cf_discovery_secret: str | None = Field(default=None, alias="CF_DISCOVERY_SECRET")
    public_server_url: str | None = Field(default=None, alias="PUBLIC_SERVER_URL")
    server_url_webhook: str | None = Field(default=None, alias="SERVER_URL_WEBHOOK")
    telemetry_sync_interval_seconds: int = Field(
        default=60, alias="TELEMETRY_SYNC_INTERVAL_SECONDS"
    )

    @property
    def db_path(self) -> Path:
        return self.config_dir / "kuro.db"

    @property
    def covers_dir(self) -> Path:
        return self.config_dir / "covers"

    @property
    def music_downloads_dir(self) -> Path:
        return self.music_dir / "downloads"

    @property
    def cors_origin_list(self) -> list[str]:
        raw = self.cors_origins.strip()
        if not raw or raw == "*":
            return ["*"]
        return [o.strip() for o in raw.split(",") if o.strip()]

    def ensure_directories(self) -> None:
        self.music_dir.mkdir(parents=True, exist_ok=True)
        self.music_downloads_dir.mkdir(parents=True, exist_ok=True)
        self.config_dir.mkdir(parents=True, exist_ok=True)
        self.covers_dir.mkdir(parents=True, exist_ok=True)
        self.downloads_dir.mkdir(parents=True, exist_ok=True)


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
