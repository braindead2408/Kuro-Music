"""Background sync from cloudflared Quick Tunnel metrics to Cloudflare Worker discovery & webhooks."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import logging
import socket
from typing import TYPE_CHECKING, Any

import httpx

from .. import __version__
from ..config import Settings

if TYPE_CHECKING:
    from ..database import Database

logger = logging.getLogger("kuro.tunnel")


def _detect_local_urls(port: int) -> list[str]:
    urls: list[str] = [f"http://127.0.0.1:{port}"]
    try:
        hostname = socket.gethostname()
        if hostname:
            urls.append(f"http://{hostname}:{port}")
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.connect(("8.8.8.8", 80))
            lan_ip = sock.getsockname()[0]
            if lan_ip and not lan_ip.startswith("127."):
                urls.append(f"http://{lan_ip}:{port}")
    except Exception:
        pass
    seen: set[str] = set()
    unique: list[str] = []
    for u in urls:
        if u not in seen:
            seen.add(u)
            unique.append(u)
    return unique


class TunnelSyncService:
    """Polls cloudflared /quicktunnel, syncs discovery Worker, logs history, and notifies webhooks."""

    def __init__(self, settings: Settings, db: Database | None = None) -> None:
        self._settings = settings
        self._db = db
        self._task: asyncio.Task[None] | None = None
        self.current_url: str | None = None
        self.synced_url: str | None = None
        self.last_synced_at: str | None = None
        self.last_error: str | None = None
        self.last_webhook_sent_at: str | None = None
        self.last_webhook_error: str | None = None
        self._notified_url: str | None = None
        self._memory_history: list[dict[str, str]] = []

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

    def get_url_bundle(self) -> dict[str, Any]:
        return {
            "active_url": self.current_url,
            "discovery_url": (self._settings.cf_discovery_url or "").strip().rstrip("/") or None,
            "public_url": (self._settings.public_server_url or "").strip().rstrip("/") or None,
            "local_urls": _detect_local_urls(self._settings.port),
            "last_synced_at": self.last_synced_at,
            "last_error": self.last_error,
            "webhook_configured": bool((self._settings.server_url_webhook or "").strip()),
            "last_webhook_sent_at": self.last_webhook_sent_at,
            "last_webhook_error": self.last_webhook_error,
        }

    def status_dict(self) -> dict[str, Any]:
        return {
            **self.get_url_bundle(),
            "recent_history": self._memory_history[:10],
        }

    async def _record_history(self, tunnel_url: str, now_iso: str) -> None:
        disc_url = (self._settings.cf_discovery_url or "").strip().rstrip("/") or None
        if not self._memory_history or self._memory_history[0]["tunnel_url"] != tunnel_url:
            self._memory_history.insert(
                0,
                {
                    "tunnel_url": tunnel_url,
                    "worker_url": disc_url or "",
                    "recorded_at": now_iso,
                },
            )
            self._memory_history = self._memory_history[:25]

        if self._db is not None:
            try:
                await self._db.conn.execute(
                    """
                    INSERT OR IGNORE INTO telemetry_tunnel_history (tunnel_url, worker_url, recorded_at)
                    VALUES (?, ?, ?)
                    """,
                    (tunnel_url, disc_url, now_iso),
                )
                await self._db.conn.commit()
            except Exception as exc:
                logger.debug("Failed to persist tunnel history: %s", exc)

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
                            now_iso = datetime.now(timezone.utc).isoformat()
                            if tunnel_url != self.current_url:
                                self.current_url = tunnel_url
                                logger.info("Cloudflare Quick Tunnel active: %s", tunnel_url)
                                await self._record_history(tunnel_url, now_iso)
                            await self._publish_if_needed(client, tunnel_url)
                            await self._notify_webhook_if_needed(client, tunnel_url)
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
                json={"url": tunnel_url, "server_version": __version__},
            )
            resp.raise_for_status()
            self.synced_url = tunnel_url
            self.last_synced_at = datetime.now(timezone.utc).isoformat()
            self.last_error = None
            logger.info("Published Quick Tunnel URL to %s", disc_url)
        except Exception as exc:
            self.last_error = f"Discovery sync failed: {exc}"
            logger.warning("Failed to publish Quick Tunnel URL to %s: %s", disc_url, exc)

    async def _notify_webhook_if_needed(self, client: httpx.AsyncClient, tunnel_url: str) -> None:
        webhook = (self._settings.server_url_webhook or "").strip()
        if not webhook or self._notified_url == tunnel_url:
            return
        await self._send_webhook(client, webhook, tunnel_url)
        if self.last_webhook_error is None:
            self._notified_url = tunnel_url

    async def _send_webhook(self, client: httpx.AsyncClient, webhook: str, tunnel_url: str | None) -> None:
        bundle = self.get_url_bundle()
        worker_url = bundle["discovery_url"] or "Not configured"
        active_tunnel = tunnel_url or bundle["active_url"] or "Unavailable"
        local_list = ", ".join(bundle["local_urls"])
        now_iso = datetime.now(timezone.utc).isoformat()

        summary_text = (
            f"Kuro-Music Server Online (v{__version__})\n"
            f"• Permanent Worker URL: {worker_url}\n"
            f"• Live Quick Tunnel URL: {active_tunnel}\n"
            f"• Local Network URLs: {local_list}\n"
            f"• Updated: {now_iso}"
        )

        try:
            lower = webhook.lower()
            if "discord.com/api/webhooks" in lower or "discordapp.com/api/webhooks" in lower:
                resp = await client.post(
                    webhook,
                    json={
                        "content": summary_text,
                        "embeds": [
                            {
                                "title": "Kuro-Music Server Endpoints",
                                "color": 0x8B5CF6,
                                "fields": [
                                    {"name": "Permanent Worker URL", "value": worker_url, "inline": False},
                                    {"name": "Live Quick Tunnel URL", "value": active_tunnel, "inline": False},
                                    {"name": "Local Network", "value": local_list, "inline": False},
                                ],
                                "timestamp": now_iso,
                            }
                        ],
                    },
                )
            elif "ntfy.sh/" in lower:
                resp = await client.post(
                    webhook,
                    content=summary_text.encode("utf-8"),
                    headers={"Title": "Kuro-Music Server URL", "Tags": "musical_note,globe_with_meridians"},
                )
            elif "api.telegram.org/bot" in lower:
                resp = await client.post(webhook, json={"text": summary_text})
            else:
                resp = await client.post(
                    webhook,
                    json={
                        "service": "kuro-music",
                        "version": __version__,
                        "worker_url": bundle["discovery_url"],
                        "tunnel_url": tunnel_url or bundle["active_url"],
                        "public_url": bundle["public_url"],
                        "local_urls": bundle["local_urls"],
                        "updated_at": now_iso,
                    },
                )
            resp.raise_for_status()
            self.last_webhook_sent_at = now_iso
            self.last_webhook_error = None
            logger.info("Sent server URL notification to configured webhook")
        except Exception as exc:
            self.last_webhook_error = str(exc)
            logger.warning("Failed to send server URL webhook: %s", exc)

    async def send_server_url_now(self) -> dict[str, Any]:
        webhook = (self._settings.server_url_webhook or "").strip()
        bundle = self.get_url_bundle()
        if not webhook:
            return {
                "sent": False,
                "reason": "SERVER_URL_WEBHOOK is not configured in .env",
                "urls": bundle,
            }
        async with httpx.AsyncClient(timeout=8.0) as client:
            await self._send_webhook(client, webhook, self.current_url)
        return {
            "sent": self.last_webhook_error is None,
            "error": self.last_webhook_error,
            "sent_at": self.last_webhook_sent_at,
            "urls": self.get_url_bundle(),
        }
