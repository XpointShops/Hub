"""Authenticated administration only. No public product endpoint or publication side effects."""

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import AwareDatetime

from app.api.dependencies import DbDep, PrincipalDep
from app.core.permissions import Permission, require_permission
from app.schemas.catalog import (
    ArchiveChange,
    Availability,
    BrandCreate,
    BrandPage,
    BrandPatch,
    BrandView,
    BulkProductPatch,
    CategoryCreate,
    CategoryPage,
    CategoryPatch,
    CategoryView,
    InventoryChange,
    InventoryHistoryPage,
    PriceChange,
    PricePage,
    ProductCreate,
    ProductPage,
    ProductPatch,
    ProductView,
)
from app.services.catalog import (
    CatalogConflict,
    CatalogInvalid,
    CatalogMissing,
    CatalogService,
    require_catalog_read,
    require_reference_read,
)
from app.services.imports.normalization import ImportValueError
from app.services.imports.state import ImportConflict

router = APIRouter()


def catalog_service(db: DbDep):
    return CatalogService(db)


ServiceDep = Annotated[CatalogService, Depends(catalog_service)]
Offset = Annotated[int, Query(ge=0)]
Limit = Annotated[int, Query(ge=1, le=100)]
Search = Annotated[str, Query(max_length=160)]
ERRORS = (
    PermissionError,
    CatalogConflict,
    CatalogMissing,
    CatalogInvalid,
    ImportValueError,
    ImportConflict,
)


def fail(exc):
    code = (
        403
        if isinstance(exc, PermissionError)
        else 404
        if isinstance(exc, CatalogMissing)
        else 409
        if isinstance(exc, CatalogConflict | ImportConflict)
        else 400
    )
    raise HTTPException(status_code=code, detail=str(exc)) from exc


@router.get("/products", response_model=ProductPage)
async def products(
    principal: PrincipalDep,
    service: ServiceDep,
    offset: Offset = 0,
    limit: Limit = 25,
    q: Search = "",
    category_id: uuid.UUID | None = None,
    brand_id: uuid.UUID | None = None,
    availability: Availability | None = None,
    archived: Literal["active", "archived", "all"] = "active",
    visibility: Literal["all", "visible", "hidden"] = "all",
    missing_price: bool = False,
    missing_images: bool = False,
    updated_since: AwareDatetime | None = None,
    latest_import: bool = False,
):
    try:
        require_catalog_read(principal.user)
        rows, total = await service.list_products(
            principal.user,
            offset=offset,
            limit=limit,
            q=q,
            category_id=category_id,
            brand_id=brand_id,
            availability=availability,
            archived=archived,
            visibility=visibility,
            missing_price=missing_price,
            missing_images=missing_images,
            updated_since=updated_since,
            latest_import=latest_import,
        )
        return ProductPage(items=rows, total=total, offset=offset, limit=limit)
    except ERRORS as exc:
        fail(exc)


@router.get("/products/{product_id}", response_model=ProductView)
async def product(product_id: uuid.UUID, principal: PrincipalDep, service: ServiceDep):
    try:
        require_catalog_read(principal.user)
        return await service.get_product(principal.user, product_id)
    except ERRORS as exc:
        fail(exc)


@router.post("/products", response_model=ProductView, status_code=201)
async def create_product(payload: ProductCreate, principal: PrincipalDep, service: ServiceDep):
    try:
        require_permission(principal.user, Permission.PRODUCTS)
        return await service.create_product(principal.user, payload)
    except ERRORS as exc:
        fail(exc)


@router.patch("/products/bulk", response_model=list[ProductView])
async def bulk_products(payload: BulkProductPatch, principal: PrincipalDep, service: ServiceDep):
    try:
        require_permission(principal.user, Permission.PRODUCTS)
        return await service.patch_products(principal.user, payload)
    except ERRORS as exc:
        fail(exc)


@router.patch("/products/{product_id}", response_model=ProductView)
async def patch_product(
    product_id: uuid.UUID, payload: ProductPatch, principal: PrincipalDep, service: ServiceDep
):
    try:
        require_permission(principal.user, Permission.PRODUCTS)
        return await service.patch_product(principal.user, product_id, payload)
    except ERRORS as exc:
        fail(exc)


@router.post("/products/{product_id}/archive", response_model=ProductView)
async def archive_product(
    product_id: uuid.UUID, payload: ArchiveChange, principal: PrincipalDep, service: ServiceDep
):
    try:
        require_permission(principal.user, Permission.PRODUCTS)
        return await service.archive_product(principal.user, product_id, payload)
    except ERRORS as exc:
        fail(exc)


@router.post("/products/{product_id}/price", response_model=ProductView)
async def price(
    product_id: uuid.UUID, payload: PriceChange, principal: PrincipalDep, service: ServiceDep
):
    try:
        require_permission(principal.user, Permission.IMPORT_PRICES)
        return await service.change_price(principal.user, product_id, payload)
    except ERRORS as exc:
        fail(exc)


@router.get("/products/{product_id}/prices", response_model=PricePage)
async def price_history(
    product_id: uuid.UUID,
    principal: PrincipalDep,
    service: ServiceDep,
    offset: Offset = 0,
    limit: Limit = 25,
):
    try:
        require_permission(principal.user, Permission.IMPORT_PRICES)
        rows, total = await service.price_history(principal.user, product_id, offset, limit)
        return PricePage(items=rows, total=total, offset=offset, limit=limit)
    except ERRORS as exc:
        fail(exc)


@router.get("/products/{product_id}/inventory-history", response_model=InventoryHistoryPage)
async def inventory_history(
    product_id: uuid.UUID,
    principal: PrincipalDep,
    service: ServiceDep,
    offset: Offset = 0,
    limit: Limit = 25,
):
    try:
        require_permission(principal.user, Permission.IMPORT_INVENTORY)
        rows, total = await service.inventory_history(principal.user, product_id, offset, limit)
        return InventoryHistoryPage(items=rows, total=total, offset=offset, limit=limit)
    except ERRORS as exc:
        fail(exc)


@router.post("/products/{product_id}/inventory", response_model=ProductView)
async def inventory(
    product_id: uuid.UUID, payload: InventoryChange, principal: PrincipalDep, service: ServiceDep
):
    try:
        require_permission(principal.user, Permission.IMPORT_INVENTORY)
        return await service.change_inventory(principal.user, product_id, payload)
    except ERRORS as exc:
        fail(exc)


@router.get("/brands", response_model=BrandPage)
async def brands(
    principal: PrincipalDep,
    service: ServiceDep,
    offset: Offset = 0,
    limit: Limit = 25,
    q: Search = "",
):
    try:
        require_reference_read(principal.user, Permission.BRANDS)
        rows, total = await service.list_brands(principal.user, offset, limit, q)
        return BrandPage(items=rows, total=total, offset=offset, limit=limit)
    except ERRORS as exc:
        fail(exc)


@router.post("/brands", response_model=BrandView, status_code=201)
async def create_brand(payload: BrandCreate, principal: PrincipalDep, service: ServiceDep):
    try:
        require_permission(principal.user, Permission.BRANDS)
        return await service.create_brand(principal.user, payload)
    except ERRORS as exc:
        fail(exc)


@router.patch("/brands/{brand_id}", response_model=BrandView)
async def patch_brand(
    brand_id: uuid.UUID, payload: BrandPatch, principal: PrincipalDep, service: ServiceDep
):
    try:
        require_permission(principal.user, Permission.BRANDS)
        return await service.patch_brand(principal.user, brand_id, payload)
    except ERRORS as exc:
        fail(exc)


@router.get("/categories", response_model=CategoryPage)
async def categories(
    principal: PrincipalDep, service: ServiceDep, offset: Offset = 0, limit: Limit = 100
):
    try:
        require_reference_read(principal.user, Permission.CATEGORIES)
        rows, total = await service.list_categories(principal.user, offset, limit)
        return CategoryPage(items=rows, total=total, offset=offset, limit=limit)
    except ERRORS as exc:
        fail(exc)


@router.post("/categories", response_model=CategoryView, status_code=201)
async def create_category(payload: CategoryCreate, principal: PrincipalDep, service: ServiceDep):
    try:
        require_permission(principal.user, Permission.CATEGORIES)
        return await service.create_category(principal.user, payload)
    except ERRORS as exc:
        fail(exc)


@router.patch("/categories/{category_id}", response_model=CategoryView)
async def patch_category(
    category_id: uuid.UUID, payload: CategoryPatch, principal: PrincipalDep, service: ServiceDep
):
    try:
        require_permission(principal.user, Permission.CATEGORIES)
        return await service.patch_category(principal.user, category_id, payload)
    except ERRORS as exc:
        fail(exc)
