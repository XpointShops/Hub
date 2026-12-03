"""Same catalog session/CSRF; public endpoint returns ONLY explicitly published records."""

from typing import Annotated

from fastapi import APIRouter, Depends, Response

from app.api.dependencies import DbDep, PrincipalDep
from app.api.routes.catalog import ERRORS, fail
from app.schemas.branch_directory import (
    BranchDirectoryView,
    BranchDocument,
    BranchPublish,
    BranchSave,
)
from app.services.branch_directory import BranchDirectoryService

router = APIRouter()


def branch_service(db: DbDep):
    return BranchDirectoryService(db)


ServiceDep = Annotated[BranchDirectoryService, Depends(branch_service)]


@router.get("/branches", response_model=BranchDocument, response_model_exclude_none=True)
async def public_branches(response: Response, service: ServiceDep):
    response.headers["Cache-Control"] = "no-store"
    try:
        return await service.public()
    except ERRORS as exc:
        fail(exc)


@router.get("/admin/branches", response_model=BranchDirectoryView)
async def branches(principal: PrincipalDep, service: ServiceDep):
    try:
        return await service.get(principal.user)
    except ERRORS as exc:
        fail(exc)


@router.put("/admin/branches", response_model=BranchDirectoryView)
async def save(payload: BranchSave, principal: PrincipalDep, service: ServiceDep):
    try:
        return await service.save(principal.user, payload)
    except ERRORS as exc:
        fail(exc)


@router.post("/admin/branches/publish", response_model=BranchDirectoryView)
async def publish(payload: BranchPublish, principal: PrincipalDep, service: ServiceDep):
    try:
        return await service.publish(principal.user, payload)
    except ERRORS as exc:
        fail(exc)
