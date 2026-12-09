"""Kuro-Music FastAPI application entrypoint."""

import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from . import __version__
from .config import get_settings
from .database import Database
from .routers import auth, gui, health, jam, library, me, stream, user_ytm, ytm
from .services.jam_service import JamManager
from .services.library_scanner import LibraryScanner
from .services.log_buffer import install_log_buffer
from .services.tunnel_sync import TunnelSyncService
from .services.ytm_service import YTMusicService


def configure_logging(level: str) -> None:
    logging.basicConfig(
        level=getattr(logging, level.upper(), logging.INFO),
        format="%(asctime)s | %(levelname)-8s | %(name)s | %(message)s",
    )


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    configure_logging(settings.log_level)
    install_log_buffer()
    logger = logging.getLogger("kuro.main")

    settings.ensure_directories()

    if "dev-insecure" in settings.jwt_secret or len(settings.jwt_secret) < 24:
        logger.warning(
            "JWT_SECRET is using a weak/default value. Set a strong secret in .env before exposing externally."
        )

    db = Database(settings.db_path)
    await db.connect()

    scanner = LibraryScanner(db=db, settings=settings)
    ytm_service = YTMusicService(db=db, settings=settings, scanner=scanner)
    jam_manager = JamManager()
    tunnel_sync = TunnelSyncService(settings=settings)

    app.state.db = db
    app.state.scanner = scanner
    app.state.ytm = ytm_service
    app.state.jam = jam_manager
    app.state.tunnel_sync = tunnel_sync

    # Run initial scan in background so startup/healthcheck responds immediately
    loop = asyncio.get_running_loop()
    scan_task = asyncio.create_task(scanner.scan_all(), name="kuro-initial-scan")
    scanner.start_watcher(loop)
    await ytm_service.start()
    await tunnel_sync.start()

    try:
        yield
    finally:
        scan_task.cancel()
        scanner.stop_watcher()
        await tunnel_sync.close()
        await ytm_service.close()
        await db.close()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="Kuro-Music Server",
        version=__version__,
        description="Self-hosted hi-res & YouTube Music streaming backend",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["Accept-Ranges", "Content-Range", "Content-Length", "X-Kuro-Transcode"],
    )

    app.include_router(gui.router)
    app.include_router(auth.router)
    app.include_router(health.router)
    app.include_router(library.router)
    app.include_router(stream.router)
    app.include_router(ytm.router)
    app.include_router(user_ytm.router)
    app.include_router(me.router)
    app.include_router(jam.router)

    static_dir = Path(__file__).resolve().parent / "static"
    static_dir.mkdir(parents=True, exist_ok=True)
    app.mount("/static", StaticFiles(directory=static_dir), name="static")

    return app


app = create_app()
