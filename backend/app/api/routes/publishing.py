"""Explicit private publishing; public reads only immutable, activated filesystem data."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from starlette.concurrency import run_in_threadpool

from app.api.dependencies import DbDep, PrincipalDep, SettingsDep
from app.api.routes.catalog import fail as catalog_fail
from app.core.byte_range import media_response
from app.core.permissions import Permission, require_permission
from app.schemas.publishing import (
    ActivateCommand,
    PrepareCommand,
    PublicationPointer,
    ReconcileCommand,
    ReconcileView,
    RollbackCommand,
    SnapshotPage,
    SnapshotPreview,
    SnapshotView,
)
from app.services.catalog import CatalogConflict, CatalogInvalid, CatalogMissing
from app.services.media_store import MediaStoreUnavailable
from app.services.publishing import PublicationService
from app.services.snapshot_store import (
    PublicationConflict,
    PublicationMissing,
    PublicationUnavailable,
    SnapshotStore,
)

admin_router = APIRouter()


def publication_service(db: DbDep, settings: SettingsDep):
    return PublicationService(db, settings.publication_root, settings.media_root)


ServiceDep = Annotated[PublicationService, Depends(publication_service)]
ERRORS = (
    CatalogConflict,
    CatalogInvalid,
    CatalogMissing,
    PermissionError,
    PublicationConflict,
    PublicationMissing,
    PublicationUnavailable,
    MediaStoreUnavailable,
)


def fail(exc):
    if isinstance(exc, PublicationMissing):
        raise HTTPException(404, detail=str(exc)) from exc
    if isinstance(exc, PublicationConflict):
        raise HTTPException(409, detail=str(exc)) from exc
    if isinstance(exc, PublicationUnavailable | MediaStoreUnavailable):
        raise HTTPException(
            503, detail="انتشار کاتالوگ در دسترس نیست؛ بررسی فنی لازم است."
        ) from exc
    catalog_fail(exc)


@admin_router.get("/snapshots", response_model=SnapshotPage)
async def snapshots(
    principal: PrincipalDep,
    service: ServiceDep,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
):
    try:
        require_permission(principal.user, Permission.PUBLISH)
        rows, total = await service.list_snapshots(principal.user, offset, limit)
        return SnapshotPage(items=rows, total=total, offset=offset, limit=limit)
    except ERRORS as exc:
        fail(exc)


@admin_router.get("/snapshots/current", response_model=PublicationPointer | None)
async def current_private(principal: PrincipalDep, settings: SettingsDep):
    try:
        require_permission(principal.user, Permission.PUBLISH)
        return await run_in_threadpool(lambda: SnapshotStore(settings.publication_root).current())
    except ERRORS as exc:
        fail(exc)


@admin_router.post("/snapshots/prepare", response_model=SnapshotView, status_code=201)
async def prepare(command: PrepareCommand, principal: PrincipalDep, service: ServiceDep):
    try:
        require_permission(principal.user, Permission.PUBLISH)
        return await service.prepare(principal.user, command)
    except ERRORS as exc:
        fail(exc)


@admin_router.get("/snapshots/previous", response_model=PublicationPointer | None)
async def previous_private(principal: PrincipalDep, settings: SettingsDep):
    try:
        require_permission(principal.user, Permission.PUBLISH)
        return await run_in_threadpool(lambda: SnapshotStore(settings.publication_root).previous())
    except ERRORS as exc:
        fail(exc)


@admin_router.post("/snapshots/reconcile", response_model=ReconcileView)
async def reconcile(command: ReconcileCommand, principal: PrincipalDep, service: ServiceDep):
    try:
        require_permission(principal.user, Permission.PUBLISH)
        return await service.reconcile(principal.user, command)
    except ERRORS as exc:
        fail(exc)


@admin_router.post("/snapshots/{version}/activate", response_model=SnapshotView)
async def activate(
    version: str, command: ActivateCommand, principal: PrincipalDep, service: ServiceDep
):
    try:
        require_permission(principal.user, Permission.PUBLISH)
        return await service.activate(principal.user, version, command)
    except ERRORS as exc:
        fail(exc)


@admin_router.post("/snapshots/rollback", response_model=SnapshotView)
async def rollback(command: RollbackCommand, principal: PrincipalDep, service: ServiceDep):
    try:
        require_permission(principal.user, Permission.PUBLISH)
        return await service.rollback(principal.user, command)
    except ERRORS as exc:
        fail(exc)


@admin_router.get("/snapshots/{version}/preview", response_model=SnapshotPreview)
async def preview(version: str, principal: PrincipalDep, service: ServiceDep):
    try:
        require_permission(principal.user, Permission.PUBLISH)
        return await service.preview(principal.user, version)
    except ERRORS as exc:
        fail(exc)


@admin_router.get("/snapshots/{version}/media/{media_id}/{variant}.webp")
async def preview_image(
    version: str,
    media_id: str,
    variant: Literal["main", "thumb", "poster"],
    principal: PrincipalDep,
    service: ServiceDep,
):
    try:
        require_permission(principal.user, Permission.PUBLISH)
        content = await service.preview_content(
            principal.user, version, f"media/{media_id}/{variant}.webp"
        )
        return Response(
            content,
            media_type="image/webp",
            headers={
                "Cache-Control": "no-store",
                "Content-Security-Policy": "default-src 'none'; sandbox",
            },
        )
    except ERRORS as exc:
        fail(exc)


@admin_router.api_route("/snapshots/{version}/media/{media_id}/main.mp4", methods=["GET", "HEAD"])
async def preview_video(
    version: str,
    media_id: str,
    request: Request,
    principal: PrincipalDep,
    service: ServiceDep,
):
    try:
        require_permission(principal.user, Permission.PUBLISH)
        content = await service.preview_content(
            principal.user, version, f"media/{media_id}/main.mp4"
        )
        return media_response(content, request, media_type="video/mp4", filename="preview.mp4")
    except ERRORS as exc:
        fail(exc)
