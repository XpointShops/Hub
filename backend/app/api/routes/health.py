from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.db.session import get_db
from app.services.media_store import MediaStoreUnavailable, PrivateMediaStore

router = APIRouter()


class HealthResponse(BaseModel):
    status: Literal["ok"]
    service: str = "xpoint-catalog-api"


@router.get("/live", response_model=HealthResponse)
async def live() -> HealthResponse:
    return HealthResponse(status="ok")


@router.get("/ready", response_model=HealthResponse)
async def ready(db: Annotated[AsyncSession, Depends(get_db)]) -> HealthResponse:
    try:
        await db.execute(text("SELECT 1"))
    except (SQLAlchemyError, OSError, TimeoutError) as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="database unavailable",
        ) from exc
    media_root = get_settings().media_root
    if media_root is not None:
        try:
            PrivateMediaStore(media_root)
        except MediaStoreUnavailable as exc:
            raise HTTPException(503, detail="private media storage unavailable") from exc
    return HealthResponse(status="ok")
