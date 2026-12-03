"""Filesystem-only public reads. No management dependencies, auth, sessions or DB imports."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from starlette.concurrency import run_in_threadpool

from app.core.byte_range import media_response
from app.core.public_config import PublicSettings, get_public_settings
from app.core.public_video_queue import VideoQueueBusy, VideoRequestGone
from app.schemas.publishing import PublicCurrent
from app.services.snapshot_store import (
    PublicationMissing,
    PublicationUnavailable,
    SnapshotStore,
)

public_router = APIRouter()
PublicSettingsDep = Annotated[PublicSettings, Depends(get_public_settings)]


def fail(exc):
    if isinstance(exc, PublicationMissing):
        raise HTTPException(404, detail="نسخه منتشرشده پیدا نشد.") from exc
    raise HTTPException(503, detail="کاتالوگ موقتاً در دسترس نیست.") from exc


def not_modified(request, etag):
    return any(
        value.strip().removeprefix("W/") in {etag, "*"}
        for value in request.headers.get("if-none-match", "").split(",")
    )


@public_router.get("/current", response_model=PublicCurrent)
async def current_public(request: Request, settings: PublicSettingsDep):
    try:
        pointer = await run_in_threadpool(
            lambda: SnapshotStore(settings.publication_root, read_only=True).current()
        )
        if pointer is None:
            raise PublicationMissing("هنوز نسخه‌ای منتشر نشده است.")
        etag = f'"{pointer.revision}"'
        headers = {"Cache-Control": "no-cache", "ETag": etag}
        if not_modified(request, etag):
            return Response(status_code=304, headers=headers)
        data = PublicCurrent(
            **pointer.model_dump(),
            data_url=f"{settings.api_prefix}/catalog/versions/{pointer.version}/data.json",
        )
        return Response(data.model_dump_json(), media_type="application/json", headers=headers)
    except (PublicationMissing, PublicationUnavailable) as exc:
        fail(exc)


async def public_file(request, settings, version, name, media_type):
    try:

        def read():
            store = SnapshotStore(settings.publication_root, read_only=True)
            manifest = store.public_manifest(version)
            content = store.verified_file(version, name, manifest)
            return content, manifest["files"][name]["sha256"]

        # verified_file already hashed the entire response and matched this digest.
        content, checksum = await run_in_threadpool(read)
        etag = f'"{checksum}"'
        headers = {
            "Cache-Control": "public, max-age=31536000, immutable",
            "ETag": etag,
            "Content-Security-Policy": "default-src 'none'; sandbox",
            "X-Content-Type-Options": "nosniff",
        }
        if not_modified(request, etag):
            return Response(status_code=304, headers=headers)
        if media_type == "video/mp4":
            return media_response(
                content,
                request,
                media_type=media_type,
                filename="main.mp4",
                cache_control=headers["Cache-Control"],
                etag=etag,
            )
        return Response(content, media_type=media_type, headers=headers)
    except (PublicationMissing, PublicationUnavailable) as exc:
        fail(exc)


@public_router.get("/versions/{version}/data.json")
async def public_data(version: str, request: Request, settings: PublicSettingsDep):
    return await public_file(request, settings, version, "data.json", "application/json")


@public_router.get("/versions/{version}/media/{media_id}/{variant}.webp")
async def public_image(
    version: str,
    media_id: str,
    variant: Literal["main", "thumb", "poster"],
    request: Request,
    settings: PublicSettingsDep,
):
    return await public_file(
        request, settings, version, f"media/{media_id}/{variant}.webp", "image/webp"
    )


@public_router.api_route("/versions/{version}/media/{media_id}/main.mp4", methods=["GET", "HEAD"])
async def public_video(version: str, media_id: str, request: Request, settings: PublicSettingsDep):
    try:
        async with request.app.state.public_video_queue.slot(request):
            return await public_file(
                request, settings, version, f"media/{media_id}/main.mp4", "video/mp4"
            )
    except VideoQueueBusy as error:
        raise HTTPException(
            503,
            detail="ویدئو در انتظار بارگذاری است؛ دوباره تلاش کنید.",
            headers={"Retry-After": "1", "Cache-Control": "no-store"},
        ) from error
    except VideoRequestGone as error:
        raise HTTPException(
            499, detail="درخواست ویدئو بسته شد.", headers={"Cache-Control": "no-store"}
        ) from error
