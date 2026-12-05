"""Incremental audio library scanner, metadata/cover extractor, and real-time watcher."""

import asyncio
import base64
import hashlib
import io
import logging
from pathlib import Path
from typing import Any

from mutagen import File as MutagenFile
from mutagen.flac import FLAC, Picture
from mutagen.id3 import ID3
from mutagen.mp4 import MP4
from mutagen.oggopus import OggOpus
from PIL import Image
from watchdog.events import FileSystemEvent, FileSystemEventHandler
from watchdog.observers import Observer

from ..config import Settings
from ..database import Database
from ..models import TrackOut
from ..security import utc_iso

logger = logging.getLogger("kuro.scanner")

SUPPORTED_EXTENSIONS = {".flac", ".mp3", ".m4a", ".opus", ".wav"}
FOLDER_COVER_NAMES = ("cover.jpg", "cover.jpeg", "cover.png", "cover.webp", "folder.jpg", "folder.png")


def track_id_for_relpath(rel_path: str) -> str:
    return hashlib.sha256(rel_path.replace("\\", "/").encode("utf-8")).hexdigest()[:24]


def format_quality_label(
    fmt: str,
    bitrate: int | None,
    sample_rate: int | None,
    bit_depth: int | None,
) -> str:
    upper = fmt.upper()
    if upper in {"FLAC", "WAV"}:
        parts = [upper]
        if bit_depth:
            parts.append(f"{bit_depth}-bit")
        if sample_rate:
            khz = sample_rate / 1000
            parts.append(f"{khz:g}kHz")
        return " ".join(parts)
    if bitrate:
        kbps = round(bitrate / 1000)
        return f"{upper} {kbps}kbps"
    return upper


def row_to_track_out(row: Any) -> TrackOut:
    cover_hash = row["cover_hash"]
    cover_url = f"/api/library/covers/{cover_hash}.webp" if cover_hash else None
    cover_thumb_url = f"/api/library/covers/{cover_hash}_sm.webp" if cover_hash else None
    return TrackOut(
        id=row["id"],
        title=row["title"],
        artist=row["artist"],
        album=row["album"],
        album_artist=row["album_artist"],
        genre=row["genre"],
        year=row["year"],
        track_number=row["track_number"],
        disc_number=row["disc_number"],
        duration=row["duration"],
        format=row["format"],
        bitrate=row["bitrate"],
        sample_rate=row["sample_rate"],
        bit_depth=row["bit_depth"],
        channels=row["channels"],
        cover_url=cover_url,
        cover_thumb_url=cover_thumb_url,
        source=row["source"],
        ytm_video_id=row["ytm_video_id"],
        quality_label=format_quality_label(
            row["format"], row["bitrate"], row["sample_rate"], row["bit_depth"]
        ),
        created_at=row["created_at"],
    )


def _first_tag(tags: Any, keys: tuple[str, ...]) -> str | None:
    if not tags:
        return None
    for key in keys:
        if key in tags:
            val = tags[key]
            if isinstance(val, (list, tuple)):
                if val:
                    return str(val[0]).strip() or None
            elif hasattr(val, "text") and val.text:
                return str(val.text[0]).strip() or None
            else:
                text = str(val).strip()
                if text:
                    return text
    return None


def _parse_int_slash(raw: str | None) -> int | None:
    if not raw:
        return None
    head = raw.split("/")[0].strip()
    try:
        return int(head)
    except ValueError:
        return None


def _parse_year(raw: str | None) -> int | None:
    if not raw:
        return None
    digits = raw.strip()[:4]
    if digits.isdigit():
        return int(digits)
    return None


def _extract_cover_bytes(audio: Any, file_path: Path) -> bytes | None:
    try:
        if isinstance(audio, FLAC) and audio.pictures:
            return audio.pictures[0].data
        if isinstance(audio, MP4) and audio.tags and "covr" in audio.tags:
            covers = audio.tags["covr"]
            if covers:
                return bytes(covers[0])
        if isinstance(audio, OggOpus) and audio.tags and "metadata_block_picture" in audio.tags:
            raw_b64 = audio.tags["metadata_block_picture"][0]
            pic = Picture(base64.b64decode(raw_b64))
            return pic.data
        if hasattr(audio, "tags") and isinstance(audio.tags, ID3):
            for key in audio.tags.keys():
                if key.startswith("APIC"):
                    return audio.tags[key].data
        # Fallback for easy/generic tags with APIC
        if hasattr(audio, "tags") and audio.tags is not None:
            for key in list(audio.tags.keys()):
                if str(key).startswith("APIC"):
                    frame = audio.tags[key]
                    if hasattr(frame, "data"):
                        return frame.data
    except Exception as exc:
        logger.debug("Cover extraction error for %s: %s", file_path, exc)

    # Check folder artwork fallback
    for candidate in FOLDER_COVER_NAMES:
        cand_path = file_path.parent / candidate
        if cand_path.is_file():
            try:
                return cand_path.read_bytes()
            except OSError:
                pass
    return None


def _save_webp_cover(raw_bytes: bytes, covers_dir: Path) -> str | None:
    cover_hash = hashlib.sha256(raw_bytes).hexdigest()[:20]
    full_path = covers_dir / f"{cover_hash}.webp"
    thumb_path = covers_dir / f"{cover_hash}_sm.webp"
    if full_path.exists() and thumb_path.exists():
        return cover_hash

    try:
        covers_dir.mkdir(parents=True, exist_ok=True)
        with Image.open(io.BytesIO(raw_bytes)) as img:
            rgb = img.convert("RGB")
            if not full_path.exists():
                full_img = rgb.copy()
                full_img.thumbnail((640, 640), Image.Resampling.LANCZOS)
                full_img.save(full_path, format="WEBP", quality=85, method=4)
            if not thumb_path.exists():
                thumb_img = rgb.copy()
                thumb_img.thumbnail((160, 160), Image.Resampling.LANCZOS)
                thumb_img.save(thumb_path, format="WEBP", quality=80, method=4)
        return cover_hash
    except Exception as exc:
        logger.debug("Failed to process WebP cover art: %s", exc)
        return None


def extract_audio_metadata(file_path: Path, music_dir: Path, covers_dir: Path) -> dict[str, Any]:
    """Synchronously read audio tags, stream info, and extract WebP cover art."""
    stat = file_path.stat()
    rel_path = file_path.relative_to(music_dir).as_posix()
    ext = file_path.suffix.lower().lstrip(".")

    audio_easy = MutagenFile(file_path, easy=True)
    audio_raw = MutagenFile(file_path, easy=False)

    title = _first_tag(getattr(audio_easy, "tags", None), ("title",)) or file_path.stem
    artist = _first_tag(getattr(audio_easy, "tags", None), ("artist", "albumartist")) or "Unknown Artist"
    album = _first_tag(getattr(audio_easy, "tags", None), ("album",)) or "Unknown Album"
    album_artist = _first_tag(getattr(audio_easy, "tags", None), ("albumartist",))
    genre = _first_tag(getattr(audio_easy, "tags", None), ("genre",))
    year = _parse_year(_first_tag(getattr(audio_easy, "tags", None), ("date", "year", "originaldate")))
    track_number = _parse_int_slash(_first_tag(getattr(audio_easy, "tags", None), ("tracknumber",)))
    disc_number = _parse_int_slash(_first_tag(getattr(audio_easy, "tags", None), ("discnumber",)))

    info = getattr(audio_raw, "info", None)
    duration = float(getattr(info, "length", 0.0) or 0.0)
    bitrate = getattr(info, "bitrate", None)
    sample_rate = getattr(info, "sample_rate", None)
    bit_depth = getattr(info, "bits_per_sample", None)
    channels = getattr(info, "channels", None)

    ytm_video_id: str | None = None
    source = "ytm_saved" if rel_path.startswith("downloads/") else "local"
    if audio_raw is not None and getattr(audio_raw, "tags", None):
        raw_tags = audio_raw.tags
        # Check custom tag if embedded during ytm save
        for k in ("----:com.apple.iTunes:KURO_YTM_ID", "TXXX:KURO_YTM_ID", "kuro_ytm_id"):
            if k in raw_tags:
                val = raw_tags[k]
                if isinstance(val, list) and val:
                    raw_v = val[0]
                    ytm_video_id = raw_v.decode("utf-8", errors="ignore") if isinstance(raw_v, bytes) else str(raw_v)
                elif hasattr(val, "text") and val.text:
                    ytm_video_id = str(val.text[0])
                else:
                    ytm_video_id = str(val)
                source = "ytm_saved"
                break

    cover_hash: str | None = None
    if audio_raw is not None:
        cover_bytes = _extract_cover_bytes(audio_raw, file_path)
        if cover_bytes:
            cover_hash = _save_webp_cover(cover_bytes, covers_dir)

    return {
        "id": track_id_for_relpath(rel_path),
        "file_path": rel_path,
        "file_size": stat.st_size,
        "mtime_ns": stat.st_mtime_ns,
        "title": title,
        "artist": artist,
        "album": album,
        "album_artist": album_artist,
        "genre": genre,
        "year": year,
        "track_number": track_number,
        "disc_number": disc_number,
        "duration": duration,
        "format": ext,
        "bitrate": int(bitrate) if bitrate else None,
        "sample_rate": int(sample_rate) if sample_rate else None,
        "bit_depth": int(bit_depth) if bit_depth else None,
        "channels": int(channels) if channels else None,
        "cover_hash": cover_hash,
        "source": source,
        "ytm_video_id": ytm_video_id,
    }


class LibraryScanner:
    """Indexes audio files into SQLite and keeps library synced via watchdog."""

    def __init__(self, db: Database, settings: Settings) -> None:
        self.db = db
        self.settings = settings
        self._lock = asyncio.Lock()
        self._observer: Observer | None = None

    async def index_file(self, file_path: Path, ytm_video_id_override: str | None = None) -> str | None:
        if not file_path.is_file() or file_path.suffix.lower() not in SUPPORTED_EXTENSIONS:
            return None

        try:
            rel_path = file_path.relative_to(self.settings.music_dir).as_posix()
        except ValueError:
            return None

        stat = file_path.stat()
        track_id = track_id_for_relpath(rel_path)

        async with self._lock:
            async with self.db.conn.execute(
                "SELECT id, file_size, mtime_ns FROM tracks WHERE file_path = ?",
                (rel_path,),
            ) as cur:
                existing = await cur.fetchone()

            if (
                existing is not None
                and existing["file_size"] == stat.st_size
                and existing["mtime_ns"] == stat.st_mtime_ns
                and ytm_video_id_override is None
            ):
                return existing["id"]

            meta = await asyncio.to_thread(
                extract_audio_metadata,
                file_path,
                self.settings.music_dir,
                self.settings.covers_dir,
            )
            if ytm_video_id_override:
                meta["ytm_video_id"] = ytm_video_id_override
                meta["source"] = "ytm_saved"

            now_iso = utc_iso()
            await self.db.conn.execute(
                """
                INSERT INTO tracks (
                    id, file_path, file_size, mtime_ns, title, artist, album, album_artist,
                    genre, year, track_number, disc_number, duration, format, bitrate,
                    sample_rate, bit_depth, channels, cover_hash, source, ytm_video_id,
                    created_at, updated_at
                ) VALUES (
                    :id, :file_path, :file_size, :mtime_ns, :title, :artist, :album, :album_artist,
                    :genre, :year, :track_number, :disc_number, :duration, :format, :bitrate,
                    :sample_rate, :bit_depth, :channels, :cover_hash, :source, :ytm_video_id,
                    :created_at, :updated_at
                )
                ON CONFLICT(file_path) DO UPDATE SET
                    file_size = excluded.file_size,
                    mtime_ns = excluded.mtime_ns,
                    title = excluded.title,
                    artist = excluded.artist,
                    album = excluded.album,
                    album_artist = excluded.album_artist,
                    genre = excluded.genre,
                    year = excluded.year,
                    track_number = excluded.track_number,
                    disc_number = excluded.disc_number,
                    duration = excluded.duration,
                    format = excluded.format,
                    bitrate = excluded.bitrate,
                    sample_rate = excluded.sample_rate,
                    bit_depth = excluded.bit_depth,
                    channels = excluded.channels,
                    cover_hash = COALESCE(excluded.cover_hash, tracks.cover_hash),
                    source = excluded.source,
                    ytm_video_id = COALESCE(excluded.ytm_video_id, tracks.ytm_video_id),
                    updated_at = excluded.updated_at
                """,
                {**meta, "created_at": now_iso, "updated_at": now_iso},
            )
            await self.db.conn.commit()
            return track_id

    async def remove_file(self, file_path: Path) -> None:
        try:
            rel_path = file_path.relative_to(self.settings.music_dir).as_posix()
        except ValueError:
            return
        async with self._lock:
            await self.db.conn.execute("DELETE FROM tracks WHERE file_path = ?", (rel_path,))
            await self.db.conn.commit()

    async def scan_all(self) -> dict[str, int]:
        """Incremental scan of MUSIC_DIR: adds/updates changed files and prunes deleted ones."""
        music_dir = self.settings.music_dir
        if not music_dir.exists():
            return {"scanned": 0, "indexed": 0, "removed": 0}

        discovered: dict[str, Path] = {}
        for path in music_dir.rglob("*"):
            if path.is_file() and path.suffix.lower() in SUPPORTED_EXTENSIONS:
                rel = path.relative_to(music_dir).as_posix()
                discovered[rel] = path

        async with self._lock:
            async with self.db.conn.execute(
                "SELECT file_path, file_size, mtime_ns FROM tracks"
            ) as cur:
                existing_rows = {r["file_path"]: (r["file_size"], r["mtime_ns"]) for r in await cur.fetchall()}

        removed_paths = set(existing_rows.keys()) - set(discovered.keys())
        if removed_paths:
            async with self._lock:
                for rel in removed_paths:
                    await self.db.conn.execute("DELETE FROM tracks WHERE file_path = ?", (rel,))
                await self.db.conn.commit()

        indexed = 0
        for rel, path in discovered.items():
            try:
                stat = path.stat()
            except OSError:
                continue
            prev = existing_rows.get(rel)
            if prev is None or prev[0] != stat.st_size or prev[1] != stat.st_mtime_ns:
                tid = await self.index_file(path)
                if tid:
                    indexed += 1

        logger.info(
            "Library scan complete: discovered=%d indexed=%d removed=%d",
            len(discovered),
            indexed,
            len(removed_paths),
        )
        return {"scanned": len(discovered), "indexed": indexed, "removed": len(removed_paths)}

    def start_watcher(self, loop: asyncio.AbstractEventLoop) -> None:
        if self._observer is not None:
            return
        self.settings.music_dir.mkdir(parents=True, exist_ok=True)
        handler = _MusicEventHandler(self, loop)
        observer = Observer()
        observer.schedule(handler, str(self.settings.music_dir), recursive=True)
        observer.daemon = True
        observer.start()
        self._observer = observer
        logger.info("Started real-time filesystem watcher on %s", self.settings.music_dir)

    def stop_watcher(self) -> None:
        if self._observer is not None:
            self._observer.stop()
            self._observer.join(timeout=5)
            self._observer = None


class _MusicEventHandler(FileSystemEventHandler):
    def __init__(self, scanner: LibraryScanner, loop: asyncio.AbstractEventLoop) -> None:
        self.scanner = scanner
        self.loop = loop

    def _is_audio(self, path_str: str) -> bool:
        return Path(path_str).suffix.lower() in SUPPORTED_EXTENSIONS

    def on_created(self, event: FileSystemEvent) -> None:
        if not event.is_directory and self._is_audio(event.src_path):
            asyncio.run_coroutine_threadsafe(
                self.scanner.index_file(Path(event.src_path)),
                self.loop,
            )

    def on_modified(self, event: FileSystemEvent) -> None:
        if not event.is_directory and self._is_audio(event.src_path):
            asyncio.run_coroutine_threadsafe(
                self.scanner.index_file(Path(event.src_path)),
                self.loop,
            )

    def on_deleted(self, event: FileSystemEvent) -> None:
        if not event.is_directory and self._is_audio(event.src_path):
            asyncio.run_coroutine_threadsafe(
                self.scanner.remove_file(Path(event.src_path)),
                self.loop,
            )

    def on_moved(self, event: FileSystemEvent) -> None:
        if not event.is_directory:
            if self._is_audio(event.src_path):
                asyncio.run_coroutine_threadsafe(
                    self.scanner.remove_file(Path(event.src_path)),
                    self.loop,
                )
            if hasattr(event, "dest_path") and self._is_audio(event.dest_path):
                asyncio.run_coroutine_threadsafe(
                    self.scanner.index_file(Path(event.dest_path)),
                    self.loop,
                )
