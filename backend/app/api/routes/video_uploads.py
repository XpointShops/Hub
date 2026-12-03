"""Same-origin, authenticated Tus facade. The raw tusd listener is never public."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from starlette.concurrency import run_in_threadpool

from app.api.dependencies import PrincipalDep, SettingsDep
from app.api.routes.videos import ERRORS, ServiceDep, fail
from app.core.permissions import Permission, require_permission
from app.services.resumable_uploads import CHUNK_SIZE, ResumableUploads, UploadError
from app.video_worker import MAX_INPUT

router = APIRouter()


def permitted(principal):
    try:
        require_permission(principal.user, Permission.MEDIA)
    except PermissionError as exc:
        raise HTTPException(403, detail=str(exc)) from exc


def gateway(principal: PrincipalDep, settings: SettingsDep):
    permitted(principal)
    if not settings.tusd_url or not settings.upload_root:
        raise HTTPException(503, detail="بارگذاری ادامه‌پذیر هنوز فعال نشده است.")
    try:
        return ResumableUploads(settings.upload_root, settings.tusd_url)
    except RuntimeError as exc:
        raise HTTPException(503, detail="انبار بارگذاری ادامه‌پذیر آماده نیست.") from exc


GatewayDep = Annotated[ResumableUploads, Depends(gateway)]


def tus_request(request):
    if request.headers.get("Tus-Resumable") != "1.0.0":
        raise HTTPException(
            412, detail="نسخه پروتکل بارگذاری معتبر نیست.", headers={"Tus-Version": "1.0.0"}
        )
    if any(name in request.headers for name in ("Upload-Defer-Length", "Upload-Concat")):
        raise HTTPException(400, detail="طول قطعی فایل لازم است؛ ترکیب قطعه‌ها مجاز نیست.")


def protocol_response(status=204, **headers):
    return Response(
        status_code=status,
        headers={"Tus-Resumable": "1.0.0", "Cache-Control": "no-store", **headers},
    )


@router.get("/config")
async def configuration(principal: PrincipalDep, settings: SettingsDep):
    permitted(principal)
    return {
        "enabled": bool(settings.tusd_url and settings.upload_root),
        "max_size": MAX_INPUT,
        "chunk_size": CHUNK_SIZE,
    }


@router.options("")
async def options(principal: PrincipalDep, service: GatewayDep):
    return protocol_response(
        **{
            "Tus-Version": "1.0.0",
            "Tus-Extension": "creation,termination",
            "Tus-Max-Size": str(MAX_INPUT),
        }
    )


@router.get("")
async def pending(principal: PrincipalDep, service: GatewayDep):
    try:
        return {"items": await run_in_threadpool(service.pending, principal.user.id)}
    except UploadError as exc:
        raise HTTPException(exc.status, detail=str(exc)) from exc


@router.post("")
async def create(
    request: Request, principal: PrincipalDep, service: GatewayDep, settings: SettingsDep
):
    tus_request(request)
    if await request.body():
        raise HTTPException(400, detail="ایجاد بارگذاری باید بدون محتوای فایل باشد.")
    try:
        identifier = await run_in_threadpool(
            service.create,
            principal.user.id,
            request.headers.get("Upload-Length"),
            request.headers.get("Upload-Metadata"),
        )
        return protocol_response(
            201, Location=f"{settings.api_prefix}/admin/video-uploads/{identifier}"
        )
    except UploadError as exc:
        raise HTTPException(exc.status, detail=str(exc)) from exc


@router.head("/{identifier}")
async def head(identifier: str, request: Request, principal: PrincipalDep, service: GatewayDep):
    tus_request(request)
    try:
        info = await run_in_threadpool(service.info, principal.user.id, identifier)
        return protocol_response(
            200,
            **{
                "Upload-Length": str(info.size),
                "Upload-Offset": str(info.offset),
                "Upload-Metadata": "",
            },
        )
    except UploadError as exc:
        raise HTTPException(exc.status, detail=str(exc)) from exc


@router.patch("/{identifier}")
async def append(identifier: str, request: Request, principal: PrincipalDep, service: GatewayDep):
    tus_request(request)
    if request.headers.get("Content-Type") != "application/offset+octet-stream":
        raise HTTPException(415, detail="نوع قطعه بارگذاری معتبر نیست.")
    try:
        data = await request.body()
        if len(data) > CHUNK_SIZE:
            raise UploadError(413, "قطعه بارگذاری بیش از ۴ مگابایت است.")
        offset = await run_in_threadpool(
            service.append,
            principal.user.id,
            identifier,
            request.headers.get("Upload-Offset"),
            data,
        )
        return protocol_response(**{"Upload-Offset": str(offset)})
    except UploadError as exc:
        raise HTTPException(exc.status, detail=str(exc)) from exc


@router.delete("/{identifier}")
async def cancel(identifier: str, request: Request, principal: PrincipalDep, service: GatewayDep):
    tus_request(request)
    try:
        await run_in_threadpool(service.cancel, principal.user.id, identifier)
        return protocol_response()
    except UploadError as exc:
        raise HTTPException(exc.status, detail=str(exc)) from exc


@router.post("/{identifier}/finalize")
async def finalize(
    identifier: str, principal: PrincipalDep, gateway: GatewayDep, service: ServiceDep
):
    try:
        receipt = await run_in_threadpool(gateway.receipt, principal.user.id, identifier)
        if receipt:
            return await service.get_asset(principal.user, receipt)
        info, data = await run_in_threadpool(gateway.completed_bytes, principal.user.id, identifier)
        result = await service.upload_video(
            principal.user, data, info.metadata["type"], info.metadata["name"]
        )
        await run_in_threadpool(gateway.finish, principal.user.id, identifier, result.id)
        return result
    except UploadError as exc:
        raise HTTPException(exc.status, detail=str(exc)) from exc
    except ERRORS as exc:
        fail(exc)
