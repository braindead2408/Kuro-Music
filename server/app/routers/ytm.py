"""YouTube Music search, personalized hub, two-way actions, proxy, and mirroring."""

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status

from ..models import (
    DownloadJobOut,
    MirroredPlaylistOut,
    UserOut,
    YTMPlaylistEditRequest,
    YTMPlaylistMirrorRequest,
    YTMPlaylistSummaryOut,
    YTMRateRequest,
    YTMTrackOut,
)
from ..security import get_current_user

router = APIRouter(prefix="/api/ytm", tags=["youtube-music"])


@router.get("/search", response_model=list[YTMTrackOut])
async def search_ytm(
    request: Request,
    q: str = Query(min_length=1, max_length=200),
    limit: int = Query(default=20, ge=1, le=50),
    _user: UserOut = Depends(get_current_user),
) -> list[YTMTrackOut]:
    ytm = request.app.state.ytm
    return await ytm.search(q.strip(), limit=limit)


@router.get("/home")
async def get_ytm_home(
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> dict:
    ytm = request.app.state.ytm
    return await ytm.get_home_hub(user.id)


@router.get("/moods/{params}", response_model=list[YTMPlaylistSummaryOut])
async def get_ytm_mood_playlists(
    params: str,
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> list[YTMPlaylistSummaryOut]:
    ytm = request.app.state.ytm
    return await ytm.get_mood_playlists(user.id, params)


@router.get("/library")
async def get_ytm_user_library(
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> dict:
    ytm = request.app.state.ytm
    return await ytm.get_user_library(user.id)


@router.get("/playlists/{playlist_id}")
async def get_ytm_playlist(
    playlist_id: str,
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> dict:
    ytm = request.app.state.ytm
    return await ytm.get_ytm_playlist_detail(user.id, playlist_id)


@router.post("/playlists/{playlist_id}/mirror")
async def toggle_ytm_playlist_mirror(
    playlist_id: str,
    payload: YTMPlaylistMirrorRequest,
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> dict:
    ytm = request.app.state.ytm
    return await ytm.set_playlist_mirror(user.id, playlist_id, payload.enabled, payload.title)


@router.get("/mirrors", response_model=list[MirroredPlaylistOut])
async def list_ytm_mirrors(
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> list[MirroredPlaylistOut]:
    ytm = request.app.state.ytm
    return await ytm.list_mirrors(user.id)


@router.post("/rate/{video_id}")
async def rate_ytm_song(
    video_id: str,
    payload: YTMRateRequest,
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> dict:
    ytm = request.app.state.ytm
    return await ytm.rate_song(user.id, video_id, payload.rating)


@router.post("/playlists/{playlist_id}/items")
async def add_items_to_ytm_playlist(
    playlist_id: str,
    payload: YTMPlaylistEditRequest,
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> dict:
    ytm = request.app.state.ytm
    return await ytm.add_playlist_items(user.id, playlist_id, payload.video_ids)


@router.delete("/playlists/{playlist_id}/items")
async def remove_items_from_ytm_playlist(
    playlist_id: str,
    payload: YTMPlaylistEditRequest,
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> dict:
    ytm = request.app.state.ytm
    return await ytm.remove_playlist_items(user.id, playlist_id, payload.video_ids)


@router.api_route("/stream/{video_id}", methods=["GET", "HEAD"])
async def stream_ytm(
    video_id: str,
    request: Request,
    _user: UserOut = Depends(get_current_user),
) -> Response:
    ytm = request.app.state.ytm
    return await ytm.proxy_stream(video_id, request)


@router.post("/save/{video_id}", response_model=DownloadJobOut, status_code=status.HTTP_202_ACCEPTED)
async def save_ytm_track(
    video_id: str,
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> DownloadJobOut:
    ytm = request.app.state.ytm
    return await ytm.enqueue_save(video_id, user.id)


@router.get("/jobs", response_model=list[DownloadJobOut])
async def list_download_jobs(
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> list[DownloadJobOut]:
    ytm = request.app.state.ytm
    return await ytm.list_jobs(user.id)


@router.get("/jobs/{job_id}", response_model=DownloadJobOut)
async def get_download_job(
    job_id: str,
    request: Request,
    _user: UserOut = Depends(get_current_user),
) -> DownloadJobOut:
    ytm = request.app.state.ytm
    job = await ytm.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Download job not found")
    return job
