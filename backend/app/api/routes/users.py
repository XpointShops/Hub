import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query

from app.api.dependencies import DbDep, PrincipalDep
from app.core.permissions import ACCESS_PROFILES, Permission, require_owner, require_permission
from app.schemas.users import (
    AccessProfileView,
    AuditPage,
    PasswordReset,
    UserCreate,
    UserPage,
    UserPatch,
    UserView,
)
from app.services.users import UserConflict, UserMissing, UserService

router = APIRouter()


def user_service(db: DbDep):
    return UserService(db)


ServiceDep = Annotated[UserService, Depends(user_service)]
Offset = Annotated[int, Query(ge=0)]
Limit = Annotated[int, Query(ge=1, le=100)]


def fail(exc):
    code = 403 if isinstance(exc, PermissionError) else 404 if isinstance(exc, UserMissing) else 409
    raise HTTPException(status_code=code, detail=str(exc)) from exc


@router.get("/users", response_model=UserPage)
async def users(
    principal: PrincipalDep, service: ServiceDep, offset: Offset = 0, limit: Limit = 25
):
    try:
        require_owner(principal.user)
        rows, total = await service.list_users(principal.user, offset, limit)
        return UserPage(items=rows, total=total, offset=offset, limit=limit)
    except PermissionError as exc:
        fail(exc)


@router.get("/access-profiles", response_model=list[AccessProfileView])
async def access_profiles(principal: PrincipalDep):
    try:
        require_owner(principal.user)
        return ACCESS_PROFILES
    except PermissionError as exc:
        fail(exc)


@router.post("/users", response_model=UserView, status_code=201)
async def create(payload: UserCreate, principal: PrincipalDep, service: ServiceDep):
    try:
        require_owner(principal.user)
        return await service.create(principal.user, payload)
    except (PermissionError, UserConflict) as exc:
        fail(exc)


@router.patch("/users/{user_id}", response_model=UserView)
async def patch(
    user_id: uuid.UUID, payload: UserPatch, principal: PrincipalDep, service: ServiceDep
):
    try:
        require_owner(principal.user)
        return await service.patch(principal.user, user_id, payload)
    except (PermissionError, UserConflict, UserMissing) as exc:
        fail(exc)


@router.post("/users/{user_id}/password", response_model=UserView)
async def password(
    user_id: uuid.UUID, payload: PasswordReset, principal: PrincipalDep, service: ServiceDep
):
    try:
        require_owner(principal.user)
        return await service.reset_password(principal.user, user_id, payload)
    except (PermissionError, UserConflict, UserMissing) as exc:
        fail(exc)


@router.get("/audit", response_model=AuditPage)
async def audit(
    principal: PrincipalDep,
    service: ServiceDep,
    offset: Offset = 0,
    limit: Limit = 25,
    actor_id: uuid.UUID | None = None,
):
    try:
        require_permission(principal.user, Permission.AUDIT)
        rows, total = await service.audit(offset, limit, actor_id)
        return AuditPage(items=rows, total=total, offset=offset, limit=limit)
    except PermissionError as exc:
        fail(exc)
