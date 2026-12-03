import hashlib
import uuid
from pathlib import PurePath
from typing import Annotated, NoReturn

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile
from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError
from starlette.concurrency import run_in_threadpool

from app.api.dependencies import DbDep, PrincipalDep
from app.core.permissions import (
    Permission,
    effective_permissions,
    require_any_import,
    require_import,
)
from app.schemas.imports import (
    ApplyInput,
    BatchPage,
    BatchView,
    InspectionView,
    PreviewInput,
    RollbackInput,
    RowPage,
    RowView,
)
from app.services.imports.normalization import ImportValueError
from app.services.imports.preview import ImportPreview, PreviewRow
from app.services.imports.reader import MAX_UPLOAD_BYTES, read_table
from app.services.imports.reports import error_report_csv
from app.services.imports.service import ImportService
from app.services.imports.state import ImportConflict, json_safe

router = APIRouter()


def require_history(user):
    if Permission.AUDIT not in effective_permissions(user):
        require_any_import(user)


async def readable_batch(service, batch_id, user):
    require_history(user)
    batch = await service.get_batch(batch_id)
    if batch.created_by_id != user.id and Permission.AUDIT not in effective_permissions(user):
        raise PermissionError("اجازه مشاهده فایل یا گزارش شخص دیگری را ندارید.")
    return batch


async def writable_batch(service, batch_id, user):
    batch = await readable_batch(service, batch_id, user)
    require_import(user, batch.mode, batch.scope_json.get("inventory_policy"))
    if user.is_owner is not True and batch.created_by_id != user.id:
        raise PermissionError("فقط مدیرکل می‌تواند فایل شخص دیگری را اعمال یا برگشت دهد.")
    return batch


def import_service(db: DbDep) -> ImportService:
    return ImportService(db)


ImportServiceDep = Annotated[ImportService, Depends(import_service)]
Offset = Annotated[int, Query(ge=0)]
Limit = Annotated[int, Query(ge=1, le=100)]


def fail(exc: Exception) -> NoReturn:
    if isinstance(exc, PermissionError):
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    if isinstance(exc, ImportConflict):
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if isinstance(exc, IntegrityError):
        raise HTTPException(
            status_code=409, detail="اطلاعات هم‌زمان تغییر کرده‌اند؛ پیش‌نمایش تازه بگیرید."
        ) from exc
    code = getattr(exc, "code", "invalid_import")
    status = 404 if code in {"missing_batch", "missing_source"} else 422
    if code == "file_too_large":
        status = 413
    raise HTTPException(status_code=status, detail={"code": code, "message": str(exc)}) from exc


async def file_bytes(file: UploadFile) -> bytes:
    try:
        content = await file.read(MAX_UPLOAD_BYTES + 1)
    finally:
        await file.close()
    if len(content) > MAX_UPLOAD_BYTES:
        fail(ImportValueError("file_too_large", "حداکثر حجم فایل ۱۰ مگابایت است."))
    return content


@router.post("/inspect", response_model=InspectionView)
async def inspect_file(
    principal: PrincipalDep,
    file: Annotated[UploadFile, File()],
    sheet_name: Annotated[str | None, Form(max_length=160)] = None,
) -> InspectionView:
    try:
        require_any_import(principal.user)
    except PermissionError as exc:
        fail(exc)
    content = await file_bytes(file)
    try:
        table = await run_in_threadpool(read_table, content, file.filename or "", sheet_name)
    except ImportValueError as exc:
        fail(exc)
    return InspectionView(
        headers=list(table.headers),
        row_count=len(table.rows),
        sheet_name=table.sheet_name,
        sheet_names=list(table.sheet_names),
        file_checksum=hashlib.sha256(content).hexdigest(),
        sample=json_safe([row.values for row in table.rows[:10]]),
    )


@router.post("/preview", response_model=RowPage, status_code=201)
async def preview_file(
    principal: PrincipalDep,
    service: ImportServiceDep,
    file: Annotated[UploadFile, File()],
    options: Annotated[str, Form(max_length=MAX_UPLOAD_BYTES)],
) -> RowPage:
    try:
        payload = PreviewInput.model_validate_json(options)
    except ValidationError as exc:
        # Do not echo the submitted source file/options back in validation errors.
        raise HTTPException(status_code=422, detail="تنظیمات ورود فایل معتبر نیست.") from exc
    content = await file_bytes(file)
    try:
        require_import(principal.user, payload.mode, payload.inventory_policy)
        batch = await service.stage(
            content,
            file.filename or "",
            payload.options(),
            principal.user,
            sheet_name=payload.sheet_name,
            price_date=payload.price_date,
            branch_id=payload.branch_id,
        )
        return await row_page(service, batch.id, 0, 100)
    except (ImportValueError, ImportConflict, PermissionError, ValueError, IntegrityError) as exc:
        fail(exc)


async def row_page(service: ImportService, batch_id: uuid.UUID, offset: int, limit: int) -> RowPage:
    batch = BatchView.model_validate(await service.get_batch(batch_id))
    rows = await service.list_rows(batch_id, offset, limit)
    total = sum(
        batch.summary_json.get(key, 0) for key in ("add", "update", "unchanged", "skipped", "error")
    )
    return RowPage(
        batch=batch,
        items=[RowView.model_validate(row) for row in rows],
        total=total,
        offset=offset,
        limit=limit,
        can_apply=batch.can_apply,
    )


@router.get("", response_model=BatchPage)
async def history(
    principal: PrincipalDep, service: ImportServiceDep, offset: Offset = 0, limit: Limit = 25
) -> BatchPage:
    try:
        require_history(principal.user)
    except PermissionError as exc:
        fail(exc)
    actor_id = (
        None if Permission.AUDIT in effective_permissions(principal.user) else principal.user.id
    )
    batches, total = await service.list_batches(offset, limit, actor_id=actor_id)
    return BatchPage(
        items=[BatchView.model_validate(batch) for batch in batches],
        total=total,
        offset=offset,
        limit=limit,
    )


@router.get("/{batch_id}", response_model=RowPage)
async def detail(
    batch_id: uuid.UUID,
    principal: PrincipalDep,
    service: ImportServiceDep,
    offset: Offset = 0,
    limit: Limit = 100,
) -> RowPage:
    try:
        await readable_batch(service, batch_id, principal.user)
        return await row_page(service, batch_id, offset, limit)
    except (ImportValueError, PermissionError) as exc:
        fail(exc)


@router.post("/{batch_id}/apply", response_model=BatchView)
async def apply_batch(
    batch_id: uuid.UUID, payload: ApplyInput, principal: PrincipalDep, service: ImportServiceDep
) -> BatchView:
    try:
        await writable_batch(service, batch_id, principal.user)
        return BatchView.model_validate(
            await service.apply(
                batch_id,
                principal.user,
                payload.preview_digest,
                confirmed=payload.confirmed,
                snapshot_confirmed=payload.snapshot_confirmed,
            )
        )
    except (ImportValueError, ImportConflict, PermissionError, IntegrityError) as exc:
        fail(exc)


@router.post("/{batch_id}/rollback", response_model=BatchView)
async def rollback_batch(
    batch_id: uuid.UUID, payload: RollbackInput, principal: PrincipalDep, service: ImportServiceDep
) -> BatchView:
    try:
        await writable_batch(service, batch_id, principal.user)
        return BatchView.model_validate(
            await service.rollback(
                batch_id,
                principal.user,
                confirmed=payload.confirmed,
            )
        )
    except (ImportValueError, ImportConflict, PermissionError, IntegrityError) as exc:
        fail(exc)


@router.get("/{batch_id}/source")
async def original_file(
    batch_id: uuid.UUID, principal: PrincipalDep, service: ImportServiceDep
) -> Response:
    try:
        batch = await readable_batch(service, batch_id, principal.user)
        content = await service.source(batch_id)
    except (ImportValueError, PermissionError) as exc:
        fail(exc)
    extension = PurePath(batch.original_filename).suffix.lower()
    if extension not in {".csv", ".xlsx"}:
        extension = ".bin"
    return Response(
        content,
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": f'attachment; filename="import-{batch_id}{extension}"',
        },
    )


@router.get("/{batch_id}/report.csv")
async def report(
    batch_id: uuid.UUID, principal: PrincipalDep, service: ImportServiceDep
) -> Response:
    try:
        batch = await readable_batch(service, batch_id, principal.user)
        rows = await service.list_rows(batch_id, 0, 40_000)  # source + absent snapshot rows
    except (ImportValueError, PermissionError) as exc:
        fail(exc)
    preview = ImportPreview(
        batch.mode,
        [
            PreviewRow(
                row.normalized_data.get("source_row"),
                row.sku,
                row.action,
                errors=row.errors,
                warnings=row.normalized_data.get("warnings", []),
            )
            for row in rows
        ],
    )
    content = await run_in_threadpool(error_report_csv, preview)
    return Response(
        content,
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="import-{batch_id}-report.csv"',
        },
    )
