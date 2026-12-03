"""No anonymous access, raw storage path or caller-controlled processing command."""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, UploadFile

from app.api.dependencies import DbDep, PrincipalDep
from app.api.routes.media import ERRORS as MEDIA_ERRORS
from app.api.routes.media import fail as media_fail
from app.core.byte_range import media_response
from app.core.config import get_settings
from app.core.permissions import Permission, require_permission
from app.schemas.media import (
    MediaArchive,
    ProductVideoChange,
    ProductVideoView,
    VideoPage,
    VideoView,
)
from app.services.media import require_media_read
from app.services.video_media import VideoMediaService
from app.services.videos import VideoInvalid, VideoProcessingUnavailable
from app.video_worker import MAX_INPUT

router = APIRouter()


def video_service(db: DbDep):
    return VideoMediaService(db, get_settings().media_root)


ServiceDep = Annotated[VideoMediaService, Depends(video_service)]
ERRORS = (*MEDIA_ERRORS, VideoInvalid, VideoProcessingUnavailable)


def fail(exc):
    if isinstance(exc, VideoInvalid):
        raise HTTPException(400, detail=str(exc)) from exc
    if isinstance(exc, VideoProcessingUnavailable):
        raise HTTPException(503, detail=str(exc), headers={"Retry-After": "30"}) from exc
    media_fail(exc)


@router.get("/videos", response_model=VideoPage)
async def library(
    principal: PrincipalDep,
    service: ServiceDep,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    q: Annotated[str, Query(max_length=160)] = "",
    archived: bool = False,
):
    try:
        rows, total = await service.list_assets(principal.user, offset, limit, q, archived)
        return VideoPage(items=rows, total=total, offset=offset, limit=limit)
    except ERRORS as exc:
        fail(exc)


@router.post("/videos", response_model=VideoView)
async def upload(file: UploadFile, principal: PrincipalDep, service: ServiceDep):
    try:
        require_permission(principal.user, Permission.MEDIA)
        content = await file.read(MAX_INPUT + 1)
        if len(content) > MAX_INPUT:
            raise HTTPException(413, detail="حداکثر حجم ویدئو ۶۴ مگابایت است.")
        return await service.upload_video(
            principal.user, content, file.content_type or "", file.filename
        )
    except ERRORS as exc:
        fail(exc)
    finally:
        await file.close()


@router.get("/videos/{asset_id}", response_model=VideoView)
async def asset(asset_id: uuid.UUID, principal: PrincipalDep, service: ServiceDep):
    try:
        return await service.get_asset(principal.user, asset_id)
    except ERRORS as exc:
        fail(exc)


@router.api_route("/videos/{asset_id}/content", methods=["GET", "HEAD"])
async def content(
    asset_id: uuid.UUID,
    request: Request,
    principal: PrincipalDep,
    service: ServiceDep,
    variant: Literal["main", "poster"] = "main",
):
    try:
        require_media_read(principal.user)
        data = await service.content(principal.user, asset_id, variant)
        return media_response(
            data,
            request,
            media_type="video/mp4" if variant == "main" else "image/webp",
            filename=f"{asset_id}.{'mp4' if variant == 'main' else 'webp'}",
        )
    except ERRORS as exc:
        fail(exc)


@router.post("/videos/{asset_id}/archive", response_model=VideoView)
async def archive(
    asset_id: uuid.UUID,
    payload: MediaArchive,
    principal: PrincipalDep,
    service: ServiceDep,
):
    try:
        require_permission(principal.user, Permission.MEDIA)
        return await service.archive(principal.user, asset_id, payload)
    except ERRORS as exc:
        fail(exc)


@router.get("/products/{product_id}/video", response_model=ProductVideoView)
async def product_video(product_id: uuid.UUID, principal: PrincipalDep, service: ServiceDep):
    try:
        return await service.product_video(principal.user, product_id)
    except ERRORS as exc:
        fail(exc)


@router.patch("/products/{product_id}/video", response_model=ProductVideoView)
async def change_product_video(
    product_id: uuid.UUID,
    payload: ProductVideoChange,
    principal: PrincipalDep,
    service: ServiceDep,
):
    try:
        require_permission(principal.user, Permission.MEDIA)
        return await service.change_product_video(principal.user, product_id, payload)
    except ERRORS as exc:
        fail(exc)
