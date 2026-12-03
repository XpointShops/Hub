from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.dependencies import DbDep, PrincipalDep, SettingsDep
from app.api.routes.catalog import ERRORS, fail
from app.schemas.credit_partners import CreditSave
from app.services.credit_partners import CreditPartnerService

router = APIRouter()


def credit_service(db: DbDep, settings: SettingsDep):
    return CreditPartnerService(db, settings.media_root)


ServiceDep = Annotated[CreditPartnerService, Depends(credit_service)]


@router.get("/credit-partners")
async def get_partners(principal: PrincipalDep, service: ServiceDep):
    try:
        return await service.get(principal.user)
    except ERRORS as exc:
        fail(exc)


@router.put("/credit-partners")
async def save_partners(payload: CreditSave, principal: PrincipalDep, service: ServiceDep):
    try:
        return await service.save(principal.user, payload)
    except ERRORS as exc:
        fail(exc)
