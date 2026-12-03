"""Authenticated images only; there is deliberately no anonymous/raw-path asset route."""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, UploadFile

from app.api.dependencies import DbDep, PrincipalDep
from app.api.routes.catalog import ERRORS as CATALOG_ERRORS
from app.api.routes.catalog import fail as catalog_fail
from app.core.config import get_settings
from app.core.permissions import Permission, require_permission
from app.media_worker import MAX_INPUT
from app.schemas.catalog import CategoryView
from app.schemas.media import (
    CategoryThumbnailChange,
    GalleryChange,
    GalleryView,
    MediaArchive,
    MediaPage,
    MediaView,
)
from app.services.images import ImageInvalid, ImageProcessingUnavailable
from app.services.media import MediaService, require_media_read
from app.services.media_store import MediaStoreConflict, MediaStoreUnavailable

router = APIRouter()


def media_service(db: DbDep):
    return MediaService(db, get_settings().media_root)


ServiceDep = Annotated[MediaService, Depends(media_service)]
ERRORS = (
    *CATALOG_ERRORS,
    ImageInvalid,
    ImageProcessingUnavailable,
    MediaStoreConflict,
    MediaStoreUnavailable,
)


def fail(exc):
    if isinstance(exc, ImageProcessingUnavailable | MediaStoreUnavailable):
        raise HTTPException(503, detail=str(exc)) from exc
    if isinstance(exc, MediaStoreConflict):
        raise HTTPException(409, detail=str(exc)) from exc
    if isinstance(exc, ImageInvalid):
        raise HTTPException(400, detail=str(exc)) from exc
    catalog_fail(exc)


@router.get("/media", response_model=MediaPage)
async def library(
    principal: PrincipalDep,
    service: ServiceDep,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    q: Annotated[str, Query(max_length=160)] = "",
    archived: bool = False,
):
    try:
        require_media_read(principal.user)
        rows, total = await service.list_assets(principal.user, offset, limit, q, archived)
        return MediaPage(items=rows, total=total, offset=offset, limit=limit)
    except ERRORS as exc:
        fail(exc)


@router.post("/media/images", response_model=MediaView)
async def upload(file: UploadFile, principal: PrincipalDep, service: ServiceDep):
    try:
        require_permission(principal.user, Permission.MEDIA)
        content = await file.read(MAX_INPUT + 1)
        if len(content) > MAX_INPUT:
            raise HTTPException(413, detail="حداکثر حجم فایل عکس ۱۰ مگابایت است.")
        return await service.upload_image(
            principal.user, content, file.content_type or "", file.filename
        )
    except ERRORS as exc:
        fail(exc)
    finally:
        await file.close()


@router.get("/media/{asset_id}", response_model=MediaView)
async def asset(asset_id: uuid.UUID, principal: PrincipalDep, service: ServiceDep):
    try:
        require_media_read(principal.user)
        return await service.get_asset(principal.user, asset_id)
    except ERRORS as exc:
        fail(exc)


@router.get("/media/{asset_id}/content", response_class=Response)
async def content(
    asset_id: uuid.UUID,
    principal: PrincipalDep,
    service: ServiceDep,
    variant: Literal["main", "thumb"] = "main",
):
    try:
        require_media_read(principal.user)
        image = await service.content(principal.user, asset_id, variant)
        return Response(
            image,
            media_type="image/webp",
            headers={
                "Content-Disposition": f'inline; filename="{asset_id}.webp"',
                "Content-Security-Policy": "default-src 'none'; sandbox",
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
            },
        )
    except ERRORS as exc:
        fail(exc)


@router.post("/media/{asset_id}/archive", response_model=MediaView)
async def archive(
    asset_id: uuid.UUID, payload: MediaArchive, principal: PrincipalDep, service: ServiceDep
):
    try:
        require_permission(principal.user, Permission.MEDIA)
        return await service.archive(principal.user, asset_id, payload)
    except ERRORS as exc:
        fail(exc)


@router.get("/products/{product_id}/images", response_model=GalleryView)
async def gallery(product_id: uuid.UUID, principal: PrincipalDep, service: ServiceDep):
    try:
        require_media_read(principal.user)
        return await service.gallery(principal.user, product_id)
    except ERRORS as exc:
        fail(exc)


@router.post("/categories/{category_id}/thumbnail", response_model=CategoryView)
async def category_thumbnail(
    category_id: uuid.UUID,
    payload: CategoryThumbnailChange,
    principal: PrincipalDep,
    service: ServiceDep,
):
    try:
        require_permission(principal.user, Permission.CATEGORIES)
        return await service.category_thumbnail(principal.user, category_id, payload)
    except ERRORS as exc:
        fail(exc)


@router.patch("/products/{product_id}/images", response_model=GalleryView)
async def change_gallery(
    product_id: uuid.UUID, payload: GalleryChange, principal: PrincipalDep, service: ServiceDep
):
    try:
        require_permission(principal.user, Permission.MEDIA)
        return await service.change_gallery(principal.user, product_id, payload)
    except ERRORS as exc:
        fail(exc)
