"""Anonymous catalog events and authenticated aggregate analytics."""

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import ValidationError
from sqlalchemy.exc import SQLAlchemyError

from app.api.dependencies import DbDep, PrincipalDep, SettingsDep, validate_admin_origin
from app.schemas.analytics import Period, UsageBatch, UsageReceipt, UsageReport
from app.services.analytics import AnalyticsService, UsageRateLimited, report_csv
from app.services.snapshot_store import PublicationUnavailable

router = APIRouter()


@router.post("/analytics/events", status_code=202, response_model=UsageReceipt)
async def ingest(
    batch: UsageBatch, request: Request, response: Response, db: DbDep, settings: SettingsDep
):
    if request.headers.get("sec-fetch-site") not in (None, "same-origin"):
        raise HTTPException(403, "مبدأ درخواست مجاز نیست.")
    validate_admin_origin(request, settings)
    response.headers["Cache-Control"] = "no-store"
    peer = request.client.host if request.client else "unknown"
    try:
        return await AnalyticsService(db, settings).ingest(batch, peer)
    except UsageRateLimited as exc:
        raise HTTPException(429, str(exc), headers={"Retry-After": "60"}) from exc
    except (PublicationUnavailable, ValidationError, SQLAlchemyError) as exc:
        raise HTTPException(503, "ثبت آمار موقتاً در دسترس نیست.") from exc


async def aggregate(principal: PrincipalDep, db: DbDep, settings: SettingsDep, period: Period):
    try:
        return await AnalyticsService(db, settings).report(principal.user, period)
    except PermissionError as exc:
        raise HTTPException(403, str(exc)) from exc
    except SQLAlchemyError as exc:
        raise HTTPException(503, "گزارش آمار موقتاً در دسترس نیست.") from exc


@router.get("/admin/analytics", response_model=UsageReport)
async def analytics(
    principal: PrincipalDep, db: DbDep, settings: SettingsDep, period: Period = "30d"
):
    return await aggregate(principal, db, settings, period)


@router.get("/admin/analytics/report.csv")
async def export(principal: PrincipalDep, db: DbDep, settings: SettingsDep, period: Period = "30d"):
    result = await aggregate(principal, db, settings, period)
    return Response(
        report_csv(result),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="xpoint-usage.csv"'},
    )
