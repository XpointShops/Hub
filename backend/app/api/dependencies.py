import hmac
from typing import Annotated

from fastapi import Depends, HTTPException, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.db.session import get_db
from app.services.auth import AuthenticationFailed, AuthService, Principal

DbDep = Annotated[AsyncSession, Depends(get_db)]
SettingsDep = Annotated[Settings, Depends(get_settings)]


def auth_service(db: DbDep, settings: SettingsDep) -> AuthService:
    return AuthService(db, settings)


AuthServiceDep = Annotated[AuthService, Depends(auth_service)]


def validate_admin_origin(request: Request, settings: SettingsDep) -> None:
    origin = request.headers.get("origin", "")
    same_origin = f"{request.url.scheme}://{request.url.netloc}"
    if not origin or origin not in {*settings.cors_origin_list, same_origin}:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="مبدأ درخواست مجاز نیست.")


async def current_principal(
    request: Request,
    response: Response,
    service: AuthServiceDep,
    settings: SettingsDep,
) -> Principal:
    response.headers["Cache-Control"] = "no-store"
    token = request.cookies.get(settings.session_cookie_name)
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="ابتدا وارد شوید.")
    try:
        principal = await service.authenticate(token)
    except AuthenticationFailed as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="ورود شما معتبر نیست."
        ) from exc
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        validate_admin_origin(request, settings)
        supplied = request.headers.get("x-csrf-token", "")
        if not hmac.compare_digest(supplied.encode("utf-8"), principal.csrf.encode("ascii")):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN, detail="توکن امنیتی معتبر نیست."
            )
    return principal


PrincipalDep = Annotated[Principal, Depends(current_principal)]
