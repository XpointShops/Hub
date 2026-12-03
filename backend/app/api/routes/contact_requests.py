import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import ValidationError
from sqlalchemy.exc import SQLAlchemyError

from app.api.dependencies import DbDep, PrincipalDep, SettingsDep, validate_admin_origin
from app.api.routes.catalog import ERRORS, fail
from app.core.permissions import Permission, require_permission
from app.schemas.contact_requests import (
    ContactChange,
    ContactCreate,
    ContactErase,
    ContactOptions,
    ContactPage,
    ContactReceipt,
    ContactView,
    CustomerExport,
    CustomerPage,
    Status,
)
from app.services.contact_requests import ContactRateLimited, ContactRequestService
from app.services.customers import CustomerService
from app.services.snapshot_store import PublicationMissing, PublicationUnavailable

router = APIRouter()


def contact_service(db: DbDep, settings: SettingsDep):
    return ContactRequestService(db, settings)


ServiceDep = Annotated[ContactRequestService, Depends(contact_service)]


@router.get("/contact-options", response_model=ContactOptions)
async def options(settings: SettingsDep, response: Response):
    response.headers["Cache-Control"] = "no-store"
    return ContactOptions(
        phone=settings.customer_service_phone,
        extension=settings.customer_service_extension,
        callback_available=settings.publication_root is not None,
    )


@router.post("/contact-requests", response_model=ContactReceipt, status_code=202)
async def create(
    payload: ContactCreate,
    request: Request,
    response: Response,
    settings: SettingsDep,
    service: ServiceDep,
):
    if request.headers.get("sec-fetch-site") not in (None, "same-origin"):
        raise HTTPException(403, "مبدأ درخواست مجاز نیست.")
    validate_admin_origin(request, settings)
    response.headers["Cache-Control"] = "no-store"
    try:
        return await service.create(payload, request.client.host if request.client else "unknown")
    except ContactRateLimited as exc:
        raise HTTPException(429, str(exc), headers={"Retry-After": "900"}) from None
    except PublicationMissing:
        raise HTTPException(409, "نسخه محصول تغییر کرده است؛ کاتالوگ را بازخوانی کنید.") from None
    except (PublicationUnavailable, ValidationError, SQLAlchemyError):
        raise HTTPException(
            503, "ثبت درخواست موقتاً در دسترس نیست؛ نتیجه ثبت تأیید نشده است."
        ) from None
    except ERRORS as exc:
        fail(exc)


@router.get("/admin/contact-requests", response_model=ContactPage)
async def inbox(
    principal: PrincipalDep,
    service: ServiceDep,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    status: Status | None = None,
    q: Annotated[str, Query(max_length=160)] = "",
):
    try:
        require_permission(principal.user, Permission.INQUIRIES)
        rows, total = await service.list(principal.user, offset, limit, status, q)
        return ContactPage(items=rows, total=total, offset=offset, limit=limit)
    except ERRORS as exc:
        fail(exc)
    except SQLAlchemyError:
        raise HTTPException(503, "صندوق درخواست‌ها موقتاً در دسترس نیست.") from None


@router.get("/admin/customers", response_model=CustomerPage)
async def customers(
    principal: PrincipalDep,
    service: ServiceDep,
    response: Response,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
):
    response.headers["Cache-Control"] = "private, no-store"
    try:
        require_permission(principal.user, Permission.INQUIRIES)
        rows, total = await CustomerService(service.db).list(principal.user, offset, limit)
        return CustomerPage(items=rows, total=total, offset=offset, limit=limit)
    except ERRORS as exc:
        fail(exc)
    except SQLAlchemyError:
        raise HTTPException(503, "فهرست مشتریان موقتاً در دسترس نیست.") from None


@router.post("/admin/customers/export.xlsx")
async def export_customers(
    payload: CustomerExport,
    principal: PrincipalDep,
    service: ServiceDep,
):
    try:
        content = await CustomerService(service.db).export(principal.user, payload.confirmed)
        return Response(
            content,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={
                "Cache-Control": "private, no-store",
                "Content-Disposition": 'attachment; filename="xpoint-customers.xlsx"',
            },
        )
    except ERRORS as exc:
        fail(exc)
    except SQLAlchemyError:
        raise HTTPException(503, "خروجی مشتریان موقتاً در دسترس نیست.") from None


@router.post("/admin/customers/{customer_id}/erase")
async def erase_customer(
    customer_id: uuid.UUID,
    payload: ContactErase,
    principal: PrincipalDep,
    service: ServiceDep,
):
    try:
        await CustomerService(service.db).erase(principal.user, customer_id, payload)
        return Response(status_code=204, headers={"Cache-Control": "private, no-store"})
    except ERRORS as exc:
        fail(exc)
    except SQLAlchemyError:
        raise HTTPException(503, "پاک‌شدن اطلاعات تأیید نشد؛ فهرست را بازخوانی کنید.") from None


@router.patch("/admin/contact-requests/{request_id}", response_model=ContactView)
async def change(
    request_id: uuid.UUID, payload: ContactChange, principal: PrincipalDep, service: ServiceDep
):
    try:
        require_permission(principal.user, Permission.INQUIRIES)
        return await service.change(principal.user, request_id, payload)
    except ERRORS as exc:
        fail(exc)
    except SQLAlchemyError:
        raise HTTPException(503, "نتیجه ذخیره تأیید نشد؛ فهرست را بازخوانی کنید.") from None


@router.post("/admin/contact-requests/{request_id}/erase", response_model=ContactView)
async def erase(
    request_id: uuid.UUID, payload: ContactErase, principal: PrincipalDep, service: ServiceDep
):
    try:
        require_permission(principal.user, Permission.INQUIRIES)
        return await service.change(principal.user, request_id, payload, erase=True)
    except ERRORS as exc:
        fail(exc)
    except SQLAlchemyError:
        raise HTTPException(503, "نتیجه پاک‌کردن تأیید نشد؛ فهرست را بازخوانی کنید.") from None
