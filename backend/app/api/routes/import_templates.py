"""Private saved mappings plus a fresh, explicit preview for every uploaded file."""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from pydantic import ValidationError

from app.api.dependencies import DbDep, PrincipalDep
from app.api.routes.catalog import fail as catalog_fail
from app.api.routes.imports import fail as import_fail
from app.api.routes.imports import file_bytes, row_page
from app.core.permissions import require_any_import
from app.schemas.import_templates import (
    TemplateArchive,
    TemplateCreate,
    TemplatePage,
    TemplateUpdate,
    TemplateUse,
    TemplateView,
)
from app.schemas.imports import RowPage
from app.services.catalog import CatalogConflict, CatalogInvalid, CatalogMissing
from app.services.import_templates import ImportTemplateService
from app.services.imports.normalization import ImportValueError
from app.services.imports.state import ImportConflict

router = APIRouter()


def template_service(db: DbDep):
    return ImportTemplateService(db)


ServiceDep = Annotated[ImportTemplateService, Depends(template_service)]
ERRORS = (
    CatalogConflict,
    CatalogInvalid,
    CatalogMissing,
    PermissionError,
    ImportValueError,
    ImportConflict,
    ValueError,
)


def fail(exc):
    if isinstance(exc, CatalogConflict | CatalogInvalid | CatalogMissing | PermissionError):
        catalog_fail(exc)
    import_fail(exc)


@router.get("/import-templates", response_model=TemplatePage)
async def templates(
    principal: PrincipalDep,
    service: ServiceDep,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    q: Annotated[str, Query(max_length=160)] = "",
    archived: Literal["active", "archived", "all"] = "active",
):
    try:
        require_any_import(principal.user)
        rows, total = await service.list_templates(principal.user, offset, limit, q, archived)
        return TemplatePage(items=rows, total=total, offset=offset, limit=limit)
    except ERRORS as exc:
        fail(exc)


@router.get("/import-templates/{template_id}", response_model=TemplateView)
async def template(template_id: uuid.UUID, principal: PrincipalDep, service: ServiceDep):
    try:
        require_any_import(principal.user)
        return await service.get(principal.user, template_id)
    except ERRORS as exc:
        fail(exc)


@router.post("/import-templates", response_model=TemplateView, status_code=201)
async def create(payload: TemplateCreate, principal: PrincipalDep, service: ServiceDep):
    try:
        require_any_import(principal.user)
        return await service.create(principal.user, payload)
    except ERRORS as exc:
        fail(exc)


@router.patch("/import-templates/{template_id}", response_model=TemplateView)
async def update(
    template_id: uuid.UUID, payload: TemplateUpdate, principal: PrincipalDep, service: ServiceDep
):
    try:
        require_any_import(principal.user)
        return await service.update(principal.user, template_id, payload)
    except ERRORS as exc:
        fail(exc)


@router.post("/import-templates/{template_id}/archive", response_model=TemplateView)
async def archive(
    template_id: uuid.UUID, payload: TemplateArchive, principal: PrincipalDep, service: ServiceDep
):
    try:
        require_any_import(principal.user)
        return await service.archive(principal.user, template_id, payload)
    except ERRORS as exc:
        fail(exc)


@router.post(
    "/imports/preview-from-template/{template_id}", response_model=RowPage, status_code=201
)
async def preview(
    template_id: uuid.UUID,
    principal: PrincipalDep,
    service: ServiceDep,
    file: Annotated[UploadFile, File()],
    options: Annotated[str, Form(max_length=64 * 1024)],
):
    try:
        require_any_import(principal.user)
    except PermissionError as exc:
        await file.close()
        fail(exc)
    try:
        runtime = TemplateUse.model_validate_json(options)
    except ValidationError as exc:
        await file.close()
        raise HTTPException(422, detail="تنظیمات تازه ورود با قالب معتبر نیست.") from exc
    content = await file_bytes(file)
    try:
        batch = await service.preview(
            principal.user, template_id, content, file.filename or "", runtime
        )
        return await row_page(service.imports, batch.id, 0, 100)
    except ERRORS as exc:
        fail(exc)
