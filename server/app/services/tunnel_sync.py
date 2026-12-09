"""Background sync from cloudflared Quick Tunnel metrics to Cloudflare Worker discovery."""

import asyncio
from datetime import datetime, timezone
import logging
from typing import Any

import httpx

from ..config import Settings

logger = logging.getLogger("kuro.tunnel")


class TunnelSyncService:
    """Polls cloudflared /quicktunnel and publishes active URL to the discovery Worker."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._task: asyncio.Task[None] | None = None
        self.current_url: str | None = None
        self.synced_url: str | None = None
        self.last_synced_at: str | None = None
        self.last_error: str | None = None

    async def start(self) -> None:
        if not self._settings.tunnel_metrics_url:
            return
        self._task = asyncio.create_task(self._run_loop(), name="kuro-tunnel-sync")

    async def close(self) -> None:
        if self._task is not None:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None

    def status_dict(self) -> dict[str, Any]:
        return {
            "active_url": self.current_url,
            "discovery_url": self._settings.cf_discovery_url,
            "last_synced_at": self.last_synced_at,
            "last_error": self.last_error,
        }

    async def _run_loop(self) -> None:
        metrics_url = self._settings.tunnel_metrics_url
        if not metrics_url:
            return

        async with httpx.AsyncClient(timeout=6.0) as client:
            while True:
                delay = 30.0
                try:
                    res = await client.get(metrics_url)
                    if res.status_code == 200:
                        data = res.json()
                        hostname = (data.get("hostname") or "").strip()
                        if hostname:
                            tunnel_url = f"https://{hostname}"
                            if tunnel_url != self.current_url:
                                self.current_url = tunnel_url
                                logger.info("Cloudflare Quick Tunnel active: %s", tunnel_url)
                            await self._publish_if_needed(client, tunnel_url)
                        else:
                            delay = 5.0
                    else:
                        delay = 5.0
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    self.last_error = str(exc)
                    delay = 5.0 if not self.current_url else 15.0

                await asyncio.sleep(delay)

    async def _publish_if_needed(self, client: httpx.AsyncClient, tunnel_url: str) -> None:
        disc_url = (self._settings.cf_discovery_url or "").strip().rstrip("/")
        secret = (self._settings.cf_discovery_secret or "").strip()
        if not disc_url or not secret:
            return
        if self.synced_url == tunnel_url:
            return

        try:
            resp = await client.post(
                f"{disc_url}/_update",
                headers={"Authorization": f"Bearer {secret}"},
                json={"url": tunnel_url},
            )
            resp.raise_for_status()
            self.synced_url = tunnel_url
            self.last_synced_at = datetime.now(timezone.utc).isoformat()
            self.last_error = None
            logger.info("Published Quick Tunnel URL to %s", disc_url)
        except Exception as exc:
            self.last_error = f"Discovery sync failed: {exc}"
            logger.warning("Failed to publish Quick Tunnel URL to %s: %s", disc_url, exc)
