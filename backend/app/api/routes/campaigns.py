"""Authenticated campaign administration; never activates a public Snapshot."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.api.dependencies import DbDep, PrincipalDep
from app.api.routes.media import ERRORS, fail
from app.core.config import get_settings
from app.core.permissions import Permission, require_permission
from app.schemas.campaigns import (
    CampaignChange,
    CampaignCreate,
    CampaignPage,
    CampaignProductPage,
    CampaignView,
)
from app.services.campaigns import CampaignService

router = APIRouter()


def campaign_service(db: DbDep):
    return CampaignService(db, get_settings().media_root)


ServiceDep = Annotated[CampaignService, Depends(campaign_service)]


@router.get("/campaign-products", response_model=CampaignProductPage)
async def campaign_products(
    principal: PrincipalDep,
    service: ServiceDep,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    q: Annotated[str, Query(max_length=160)] = "",
):
    try:
        require_permission(principal.user, Permission.CAMPAIGNS)
        rows, total = await service.products(principal.user, offset, limit, q)
        return CampaignProductPage(items=rows, total=total, offset=offset, limit=limit)
    except ERRORS as exc:
        fail(exc)


@router.get("/campaigns/{campaign_id}/products", response_model=CampaignProductPage)
async def selected_campaign_products(
    campaign_id: uuid.UUID, principal: PrincipalDep, service: ServiceDep
):
    try:
        require_permission(principal.user, Permission.CAMPAIGNS)
        rows, total = await service.products(principal.user, limit=2000, campaign_id=campaign_id)
        return CampaignProductPage(items=rows, total=total, offset=0, limit=2000)
    except ERRORS as exc:
        fail(exc)


@router.get("/campaigns", response_model=CampaignPage)
async def campaigns(
    principal: PrincipalDep,
    service: ServiceDep,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    q: Annotated[str, Query(max_length=160)] = "",
    enabled: bool | None = None,
):
    try:
        rows, total = await service.list(principal.user, offset, limit, q, enabled)
        return CampaignPage(items=rows, total=total, offset=offset, limit=limit)
    except ERRORS as exc:
        fail(exc)


@router.post("/campaigns", response_model=CampaignView)
async def create(payload: CampaignCreate, principal: PrincipalDep, service: ServiceDep):
    try:
        return await service.create(principal.user, payload)
    except ERRORS as exc:
        fail(exc)


@router.get("/campaigns/{campaign_id}", response_model=CampaignView)
async def get(campaign_id: uuid.UUID, principal: PrincipalDep, service: ServiceDep):
    try:
        return await service.get(principal.user, campaign_id)
    except ERRORS as exc:
        fail(exc)


@router.patch("/campaigns/{campaign_id}", response_model=CampaignView)
async def change(
    campaign_id: uuid.UUID, payload: CampaignChange, principal: PrincipalDep, service: ServiceDep
):
    try:
        return await service.change(principal.user, campaign_id, payload)
    except ERRORS as exc:
        fail(exc)
