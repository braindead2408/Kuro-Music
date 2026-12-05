"""Per-user encrypted Google / YouTube Music session connection endpoints."""

from fastapi import APIRouter, Depends, Request, status

from ..models import UserOut, YTMAuthConnectRequest, YTMAuthStatusOut
from ..security import get_current_user

router = APIRouter(prefix="/api/user", tags=["user-ytm-auth"])


@router.post("/ytm-auth", response_model=YTMAuthStatusOut)
async def connect_ytm_auth(
    payload: YTMAuthConnectRequest,
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> YTMAuthStatusOut:
    ytm = request.app.state.ytm
    return await ytm.connect_user_account(user.id, payload)


@router.get("/ytm-auth", response_model=YTMAuthStatusOut)
async def get_ytm_auth_status(
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> YTMAuthStatusOut:
    ytm = request.app.state.ytm
    return await ytm.get_user_ytm_status(user.id)


@router.delete("/ytm-auth", status_code=status.HTTP_204_NO_CONTENT)
async def disconnect_ytm_auth(
    request: Request,
    user: UserOut = Depends(get_current_user),
) -> None:
    ytm = request.app.state.ytm
    await ytm.disconnect_user_account(user.id)
