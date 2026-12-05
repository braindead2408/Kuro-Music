"""Thread-safe in-memory ring-buffer logging handler for the backend GUI."""

from collections import deque
from datetime import datetime, timezone
import logging
import threading
from typing import Any


class InMemoryLogHandler(logging.Handler):
    """Captures application and Uvicorn access/error logs into a bounded ring buffer."""

    def __init__(self, maxlen: int = 1000) -> None:
        super().__init__()
        self._lock = threading.Lock()
        self._entries: deque[dict[str, Any]] = deque(maxlen=maxlen)
        self._seq = 0
        self._seen_records: deque[int] = deque(maxlen=64)

    def emit(self, record: logging.LogRecord) -> None:
        rec_id = id(record)
        with self._lock:
            # Avoid duplicate capture when a logger both has this handler and propagates to root
            if rec_id in self._seen_records:
                return
            self._seen_records.append(rec_id)
            self._seq += 1
            try:
                msg = record.getMessage()
            except Exception:
                msg = str(record.msg)
            if record.exc_info:
                formatter = self.formatter or logging.Formatter()
                msg = f"{msg}\n{formatter.formatException(record.exc_info)}"

            ts = datetime.fromtimestamp(record.created, tz=timezone.utc).isoformat()
            self._entries.append(
                {
                    "seq": self._seq,
                    "timestamp": ts,
                    "level": record.levelname,
                    "logger": record.name,
                    "message": msg,
                }
            )

    def query(
        self,
        *,
        level: str | None = None,
        q: str | None = None,
        since_seq: int = 0,
        limit: int = 200,
    ) -> dict[str, Any]:
        level_upper = level.upper().strip() if level else None
        q_lower = q.lower().strip() if q else None

        with self._lock:
            latest_seq = self._seq
            total = len(self._entries)
            items = list(self._entries)

        filtered: list[dict[str, Any]] = []
        for entry in items:
            if since_seq and entry["seq"] <= since_seq:
                continue
            if level_upper and entry["level"] != level_upper:
                continue
            if q_lower and (
                q_lower not in entry["message"].lower()
                and q_lower not in entry["logger"].lower()
            ):
                continue
            filtered.append(entry)

        if len(filtered) > limit:
            filtered = filtered[-limit:]

        return {
            "logs": filtered,
            "latest_seq": latest_seq,
            "buffer_size": total,
        }

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()


_log_buffer = InMemoryLogHandler(maxlen=1000)


def get_log_buffer() -> InMemoryLogHandler:
    return _log_buffer


def install_log_buffer() -> InMemoryLogHandler:
    """Attach the singleton ring-buffer handler to root and Uvicorn loggers."""
    target_names = ("", "uvicorn", "uvicorn.error", "uvicorn.access")
    for name in target_names:
        logger = logging.getLogger(name)
        if _log_buffer not in logger.handlers:
            logger.addHandler(_log_buffer)
    return _log_buffer
