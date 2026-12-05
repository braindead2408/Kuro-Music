"""HTTP 206 Partial Content range streaming and on-the-fly ffmpeg transcoding."""

import asyncio
import logging
import mimetypes
from pathlib import Path
from typing import AsyncIterator

from fastapi import HTTPException, Request, Response, status
from fastapi.responses import StreamingResponse

logger = logging.getLogger("kuro.streaming")

CHUNK_SIZE = 64 * 1024  # 64 KiB

AUDIO_MIME_TYPES = {
    ".flac": "audio/flac",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".opus": "audio/ogg; codecs=opus",
    ".wav": "audio/wav",
}


def get_audio_mime(path: Path) -> str:
    ext = path.suffix.lower()
    if ext in AUDIO_MIME_TYPES:
        return AUDIO_MIME_TYPES[ext]
    guessed, _ = mimetypes.guess_type(str(path))
    return guessed or "application/octet-stream"


def parse_range_header(range_header: str, file_size: int) -> tuple[int, int]:
    """Parse HTTP Range header like 'bytes=0-1023', 'bytes=500-', or 'bytes=-500'."""
    if not range_header.startswith("bytes="):
        raise HTTPException(
            status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
            detail="Invalid Range unit",
            headers={"Content-Range": f"bytes */{file_size}"},
        )

    spec = range_header[6:].strip()
    if "," in spec:
        spec = spec.split(",", 1)[0].strip()

    if "-" not in spec:
        raise HTTPException(
            status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
            detail="Malformed Range header",
            headers={"Content-Range": f"bytes */{file_size}"},
        )

    start_s, end_s = spec.split("-", 1)
    try:
        if start_s == "":
            # Suffix range: bytes=-500
            suffix = int(end_s)
            if suffix <= 0:
                raise ValueError
            start = max(0, file_size - suffix)
            end = file_size - 1
        elif end_s == "":
            start = int(start_s)
            end = file_size - 1
        else:
            start = int(start_s)
            end = min(int(end_s), file_size - 1)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
            detail="Invalid byte range values",
            headers={"Content-Range": f"bytes */{file_size}"},
        ) from exc

    if start < 0 or start >= file_size or end < start:
        raise HTTPException(
            status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
            detail="Requested range not satisfiable",
            headers={"Content-Range": f"bytes */{file_size}"},
        )
    return start, end


async def _iter_file_range(path: Path, start: int, end: int) -> AsyncIterator[bytes]:
    remaining = end - start + 1
    with path.open("rb") as fh:
        fh.seek(start)
        while remaining > 0:
            to_read = min(CHUNK_SIZE, remaining)
            chunk = fh.read(to_read)
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk


def stream_local_original(file_path: Path, request: Request) -> Response:
    """Serve local audio file with full HTTP 206 Partial Content support."""
    if not file_path.is_file():
        raise HTTPException(status_code=404, detail="Audio file not found on disk")

    file_size = file_path.stat().st_size
    mime_type = get_audio_mime(file_path)
    range_header = request.headers.get("range")

    common_headers = {
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=3600",
    }

    if not range_header:
        headers = {
            **common_headers,
            "Content-Length": str(file_size),
        }
        if request.method == "HEAD":
            return Response(status_code=200, headers=headers, media_type=mime_type)
        return StreamingResponse(
            _iter_file_range(file_path, 0, max(0, file_size - 1)) if file_size > 0 else iter(()),
            status_code=200,
            media_type=mime_type,
            headers=headers,
        )

    start, end = parse_range_header(range_header, file_size)
    content_length = end - start + 1
    headers = {
        **common_headers,
        "Content-Range": f"bytes {start}-{end}/{file_size}",
        "Content-Length": str(content_length),
    }

    if request.method == "HEAD":
        return Response(status_code=206, headers=headers, media_type=mime_type)

    return StreamingResponse(
        _iter_file_range(file_path, start, end),
        status_code=206,
        media_type=mime_type,
        headers=headers,
    )


def resolve_transcode_bitrate(quality: str, max_bitrate: int) -> int:
    targets = {
        "low": 96,
        "medium": 192,
    }
    target = targets.get(quality, 192)
    return min(target, max(64, max_bitrate))


async def stream_local_transcoded(
    file_path: Path,
    quality: str,
    max_bitrate: int,
    seek_seconds: float | None = None,
) -> StreamingResponse:
    """Transcode audio file on the fly via ffmpeg to universal MP3 stream."""
    if not file_path.is_file():
        raise HTTPException(status_code=404, detail="Audio file not found on disk")

    bitrate_kbps = resolve_transcode_bitrate(quality, max_bitrate)
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error"]
    if seek_seconds is not None and seek_seconds > 0:
        cmd.extend(["-ss", f"{seek_seconds:.2f}"])
    cmd.extend([
        "-i",
        str(file_path),
        "-vn",
        "-map",
        "0:a:0",
        "-c:a",
        "libmp3lame",
        "-b:a",
        f"{bitrate_kbps}k",
        "-f",
        "mp3",
        "pipe:1",
    ])

    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="ffmpeg is not installed on server",
        ) from exc

    async def _stream_ffmpeg() -> AsyncIterator[bytes]:
        assert proc.stdout is not None
        try:
            while True:
                chunk = await proc.stdout.read(CHUNK_SIZE)
                if not chunk:
                    break
                yield chunk
        finally:
            if proc.returncode is None:
                proc.kill()
            await proc.wait()

    return StreamingResponse(
        _stream_ffmpeg(),
        status_code=200,
        media_type="audio/mpeg",
        headers={
            "X-Kuro-Transcode": f"mp3-{bitrate_kbps}k",
            "Cache-Control": "no-store",
        },
    )
