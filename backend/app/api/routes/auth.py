from fastapi import APIRouter, Depends, HTTPException, Request, Response, status

from app.api.dependencies import AuthServiceDep, PrincipalDep, SettingsDep, validate_admin_origin
from app.core.permissions import effective_permissions
from app.schemas.auth import LoginInput, SessionResponse
from app.services.auth import AuthenticationFailed, LoginRateLimited, Principal

router = APIRouter()


def session_response(principal: Principal) -> SessionResponse:
    return SessionResponse(
        user_id=principal.user.id,
        username=principal.user.username,
        display_name=principal.user.display_name,
        csrf_token=principal.csrf,
        is_owner=principal.user.is_owner is True,
        permissions=effective_permissions(principal.user),
    )


@router.post(
    "/login", response_model=SessionResponse, dependencies=[Depends(validate_admin_origin)]
)
async def login(
    payload: LoginInput,
    request: Request,
    response: Response,
    service: AuthServiceDep,
    settings: SettingsDep,
) -> SessionResponse:
    try:
        principal, token = await service.login(
            payload.username,
            payload.password.get_secret_value(),
            request.client.host if request.client else "unknown",
        )
    except LoginRateLimited as exc:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="تعداد تلاش‌های ورود زیاد است؛ کمی بعد دوباره امتحان کنید.",
            headers={"Retry-After": str(exc.retry_after)},
        ) from exc
    except AuthenticationFailed as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="نام کاربری یا رمز عبور درست نیست.",
        ) from exc
    response.headers["Cache-Control"] = "no-store"
    response.set_cookie(
        settings.session_cookie_name,
        token,
        max_age=settings.session_ttl_seconds,
        httponly=True,
        secure=settings.secure_cookies,
        samesite="strict",
        path=settings.api_prefix,
    )
    return session_response(principal)


@router.get("/me", response_model=SessionResponse)
async def me(principal: PrincipalDep) -> SessionResponse:
    return session_response(principal)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(
    response: Response,
    principal: PrincipalDep,
    service: AuthServiceDep,
    settings: SettingsDep,
) -> None:
    await service.logout(principal)
    response.delete_cookie(
        settings.session_cookie_name,
        path=settings.api_prefix,
        httponly=True,
        secure=settings.secure_cookies,
        samesite="strict",
    )
