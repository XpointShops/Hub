from fastapi import APIRouter, HTTPException

from app.api.dependencies import DbDep, PrincipalDep, SettingsDep
from app.core.permissions import require_owner
from app.schemas.operations import OperationsStatus
from app.services.operations import operations_status

router = APIRouter()


@router.get("/system/status", response_model=OperationsStatus)
async def system_status(principal: PrincipalDep, db: DbDep, settings: SettingsDep):
    try:
        require_owner(principal.user)
    except PermissionError as exc:
        raise HTTPException(403, detail="این بخش فقط در اختیار مدیرکل است.") from exc
    return await operations_status(db, settings)
