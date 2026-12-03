import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.api.dependencies import DbDep, PrincipalDep
from app.api.routes.catalog import ERRORS, fail
from app.core.permissions import Permission, require_permission
from app.schemas.tags import (
    BulkTagsChange,
    ProductTagsChange,
    ProductTagsView,
    TagCreate,
    TagPage,
    TagRename,
    TagsSelection,
    TagView,
)
from app.services.catalog import require_catalog_read
from app.services.tags import TagService

router = APIRouter()


def tag_service(db: DbDep):
    return TagService(db)


ServiceDep = Annotated[TagService, Depends(tag_service)]


@router.get("/tags", response_model=TagPage)
async def tags(
    principal: PrincipalDep,
    service: ServiceDep,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    q: Annotated[str, Query(max_length=160)] = "",
):
    try:
        require_catalog_read(principal.user)
        rows, total = await service.list_tags(principal.user, offset, limit, q)
        return TagPage(items=rows, total=total, offset=offset, limit=limit)
    except ERRORS as exc:
        fail(exc)


@router.post("/tags", response_model=TagView, status_code=201)
async def create_tag(payload: TagCreate, principal: PrincipalDep, service: ServiceDep):
    try:
        require_permission(principal.user, Permission.PRODUCTS)
        return await service.create(principal.user, payload)
    except ERRORS as exc:
        fail(exc)


@router.patch("/tags/{tag_id}", response_model=TagView)
async def rename(
    tag_id: uuid.UUID, payload: TagRename, principal: PrincipalDep, service: ServiceDep
):
    try:
        require_permission(principal.user, Permission.PRODUCTS)
        return await service.rename(principal.user, tag_id, payload)
    except ERRORS as exc:
        fail(exc)


@router.get("/products/{product_id}/tags", response_model=ProductTagsView)
async def product_tags(product_id: uuid.UUID, principal: PrincipalDep, service: ServiceDep):
    try:
        require_catalog_read(principal.user)
        return await service.get_product(principal.user, product_id)
    except ERRORS as exc:
        fail(exc)


@router.patch("/products/{product_id}/tags", response_model=ProductTagsView)
async def product_tags_change(
    product_id: uuid.UUID, payload: ProductTagsChange, principal: PrincipalDep, service: ServiceDep
):
    try:
        require_permission(principal.user, Permission.PRODUCTS)
        return await service.change_product(principal.user, product_id, payload)
    except ERRORS as exc:
        fail(exc)


@router.post("/products/tags/selection", response_model=list[ProductTagsView])
async def selection(payload: TagsSelection, principal: PrincipalDep, service: ServiceDep):
    try:
        require_catalog_read(principal.user)
        return await service.get_selection(principal.user, payload.ids)
    except ERRORS as exc:
        fail(exc)


@router.patch("/products/tags/bulk", response_model=list[ProductTagsView])
async def bulk(payload: BulkTagsChange, principal: PrincipalDep, service: ServiceDep):
    try:
        require_permission(principal.user, Permission.PRODUCTS)
        return await service.change_many(principal.user, payload)
    except ERRORS as exc:
        fail(exc)
