"""Authentication, invite codes, and token refresh routes."""

import secrets
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, status

from ..config import Settings, get_settings
from ..database import Database
from ..models import (
    InviteCreateRequest,
    InviteOut,
    LoginRequest,
    RefreshRequest,
    RegisterRequest,
    TokenPair,
    UserOut,
)
from ..security import (
    create_access_token,
    create_refresh_token,
    decode_token,
    get_current_user,
    get_db,
    hash_password,
    hash_token,
    require_admin,
    utc_iso,
    utc_now,
    verify_password,
)

router = APIRouter(prefix="/auth", tags=["auth"])


async def _issue_token_pair(
    db: Database, user_row: dict, settings: Settings
) -> TokenPair:
    access_token = create_access_token(
        user_id=user_row["id"],
        username=user_row["username"],
        role=user_row["role"],
        settings=settings,
    )
    raw_refresh, token_id, expires_at = create_refresh_token(user_row["id"], settings)
    now_iso = utc_iso()
    await db.conn.execute(
        """
        INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, revoked, created_at)
        VALUES (?, ?, ?, ?, 0, ?)
        """,
        (token_id, user_row["id"], hash_token(raw_refresh), expires_at, now_iso),
    )
    await db.conn.commit()
    return TokenPair(
        access_token=access_token,
        refresh_token=raw_refresh,
        expires_in=settings.access_token_expire_minutes * 60,
        user=UserOut(
            id=user_row["id"],
            username=user_row["username"],
            role=user_row["role"],
            created_at=user_row["created_at"],
        ),
    )


@router.post("/register", response_model=TokenPair, status_code=status.HTTP_201_CREATED)
async def register(
    payload: RegisterRequest,
    request: Request,
    settings: Settings = Depends(get_settings),
) -> TokenPair:
    db = get_db(request)

    async with db.conn.execute("SELECT COUNT(*) AS cnt FROM users") as cur:
        user_count = (await cur.fetchone())["cnt"]

    is_first_run = user_count == 0
    role = "admin" if is_first_run else "user"
    invite_used: str | None = None

    if not is_first_run and not settings.allow_registration:
        if not payload.invite_code:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Registration is closed. A valid invite code is required.",
            )
        async with db.conn.execute(
            "SELECT code, used_by, expires_at FROM invite_codes WHERE code = ?",
            (payload.invite_code.strip(),),
        ) as cur:
            invite = await cur.fetchone()

        if invite is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Invalid invite code.",
            )
        if invite["used_by"] is not None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Invite code has already been used.",
            )
        if invite["expires_at"]:
            exp_dt = datetime.fromisoformat(invite["expires_at"])
            if exp_dt < utc_now():
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Invite code has expired.",
                )
        invite_used = invite["code"]

    # Check duplicate username
    async with db.conn.execute(
        "SELECT id FROM users WHERE LOWER(username) = LOWER(?)",
        (payload.username,),
    ) as cur:
        if await cur.fetchone() is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Username is already taken.",
            )

    user_id = str(uuid.uuid4())
    now_iso = utc_iso()
    pw_hash = hash_password(payload.password)

    async with db.transaction() as conn:
        await conn.execute(
            """
            INSERT INTO users (id, username, password_hash, role, created_at)
            VALUES (?, ?, ?, ?, ?)
            """,
            (user_id, payload.username, pw_hash, role, now_iso),
        )
        if invite_used:
            await conn.execute(
                "UPDATE invite_codes SET used_by = ?, used_at = ? WHERE code = ?",
                (user_id, now_iso, invite_used),
            )

    user_row = {
        "id": user_id,
        "username": payload.username,
        "role": role,
        "created_at": now_iso,
    }
    return await _issue_token_pair(db, user_row, settings)


@router.post("/login", response_model=TokenPair)
async def login(
    payload: LoginRequest,
    request: Request,
    settings: Settings = Depends(get_settings),
) -> TokenPair:
    db = get_db(request)
    async with db.conn.execute(
        "SELECT id, username, password_hash, role, created_at FROM users WHERE LOWER(username) = LOWER(?)",
        (payload.username,),
    ) as cur:
        row = await cur.fetchone()

    if row is None or not verify_password(payload.password, row["password_hash"]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password.",
        )

    return await _issue_token_pair(db, dict(row), settings)


@router.post("/refresh", response_model=TokenPair)
async def refresh_tokens(
    payload: RefreshRequest,
    request: Request,
    settings: Settings = Depends(get_settings),
) -> TokenPair:
    db = get_db(request)
    decoded = decode_token(payload.refresh_token, settings, expected_type="refresh")
    token_id = decoded.get("jti")
    user_id = decoded.get("sub")
    if not token_id or not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid refresh token")

    async with db.conn.execute(
        """
        SELECT rt.id, rt.user_id, rt.token_hash, rt.expires_at, rt.revoked,
               u.username, u.role, u.created_at
        FROM refresh_tokens rt
        JOIN users u ON u.id = rt.user_id
        WHERE rt.id = ?
        """,
        (token_id,),
    ) as cur:
        row = await cur.fetchone()

    if row is None or row["revoked"] or row["token_hash"] != hash_token(payload.refresh_token):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token revoked or invalid.",
        )

    if datetime.fromisoformat(row["expires_at"]) < utc_now():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token expired.",
        )

    # Rotate: revoke old refresh token and issue a fresh pair
    await db.conn.execute("UPDATE refresh_tokens SET revoked = 1 WHERE id = ?", (token_id,))
    await db.conn.commit()

    user_row = {
        "id": row["user_id"],
        "username": row["username"],
        "role": row["role"],
        "created_at": row["created_at"],
    }
    return await _issue_token_pair(db, user_row, settings)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(
    payload: RefreshRequest,
    request: Request,
    settings: Settings = Depends(get_settings),
) -> None:
    db = get_db(request)
    try:
        decoded = decode_token(payload.refresh_token, settings, expected_type="refresh")
    except HTTPException:
        return
    token_id = decoded.get("jti")
    if token_id:
        await db.conn.execute("UPDATE refresh_tokens SET revoked = 1 WHERE id = ?", (token_id,))
        await db.conn.commit()


@router.get("/me", response_model=UserOut)
async def get_me(user: UserOut = Depends(get_current_user)) -> UserOut:
    return user


@router.post("/invites", response_model=InviteOut, status_code=status.HTTP_201_CREATED)
async def create_invite(
    payload: InviteCreateRequest,
    request: Request,
    admin: UserOut = Depends(require_admin),
) -> InviteOut:
    db = get_db(request)
    code = f"KURO-{secrets.token_hex(4).upper()}"
    now = datetime.now(timezone.utc)
    expires_at = (
        (now + timedelta(hours=payload.expires_hours)).isoformat()
        if payload.expires_hours is not None
        else None
    )
    now_iso = now.isoformat()
    await db.conn.execute(
        """
        INSERT INTO invite_codes (code, created_by, created_at, expires_at)
        VALUES (?, ?, ?, ?)
        """,
        (code, admin.id, now_iso, expires_at),
    )
    await db.conn.commit()
    return InviteOut(
        code=code,
        created_by=admin.id,
        created_at=now_iso,
        expires_at=expires_at,
    )


@router.get("/invites", response_model=list[InviteOut])
async def list_invites(
    request: Request,
    _admin: UserOut = Depends(require_admin),
) -> list[InviteOut]:
    db = get_db(request)
    async with db.conn.execute(
        "SELECT code, created_by, used_by, created_at, expires_at, used_at FROM invite_codes ORDER BY created_at DESC"
    ) as cur:
        rows = await cur.fetchall()
    return [InviteOut(**dict(row)) for row in rows]
