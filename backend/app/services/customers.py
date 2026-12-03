"""Private consent-based registry and explicitly authorized XLSX export. Never public analytics."""

import io
from datetime import UTC, datetime

from openpyxl import Workbook
from sqlalchemy import func, select, update
from starlette.concurrency import run_in_threadpool

from app.core.permissions import Permission, require_permission
from app.models import AuditLog, ContactRequest, Customer
from app.schemas.contact_requests import CustomerView
from app.services.catalog import CatalogConflict, CatalogInvalid, CatalogMissing, CatalogService
from app.services.imports.state import fingerprint

CONSENT_VERSION = "customer-followup-v1"
EXPORT_LIMIT = 10_000


def customer_view(row):
    return CustomerView(
        id=row.id,
        phone=row.phone,
        full_name=row.full_name,
        request_count=row.request_count,
        first_requested_at=row.first_requested_at,
        last_requested_at=row.last_requested_at,
        consent_at=row.consent_at,
        revision=fingerprint({"id": str(row.id), "updated_at": row.updated_at.isoformat()}),
    )


def customer_workbook(rows):
    """Only explicit strings/numbers; formula-looking user names cannot become Excel formulas."""
    book = Workbook(write_only=False)
    sheet = book.active
    sheet.title = "مشتریان"
    sheet.sheet_view.rightToLeft = True
    sheet.append(
        [
            "نام و نام خانوادگی",
            "شماره همراه",
            "تعداد درخواست",
            "اولین ثبت (UTC)",
            "آخرین درخواست (UTC)",
            "زمان رضایت (UTC)",
            "مبنای ثبت",
        ]
    )
    for item in rows:
        sheet.append(
            [
                item.full_name,
                item.phone,
                item.request_count,
                item.first_requested_at.isoformat(),
                item.last_requested_at.isoformat(),
                item.consent_at.isoformat(),
                "پاسخ و پیگیری؛ بدون رضایت تبلیغات",
            ]
        )
        for cell in sheet[sheet.max_row]:
            if isinstance(cell.value, str):
                cell.data_type = "s"
        sheet.cell(sheet.max_row, 2).number_format = "@"
    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = sheet.dimensions
    for key, width in {"A": 30, "B": 18, "C": 18, "D": 30, "E": 30, "F": 30, "G": 42}.items():
        sheet.column_dimensions[key].width = width
    stream = io.BytesIO()
    book.save(stream)
    return stream.getvalue()


class CustomerService:
    def __init__(self, db):
        self.db = db
        self.catalog = CatalogService(db)

    @staticmethod
    def scope():
        return Customer.phone.is_not(None), Customer.erased_at.is_(None)

    async def list(self, actor, offset=0, limit=25):
        require_permission(actor, Permission.INQUIRIES)
        total = await self.db.scalar(
            select(func.count()).select_from(Customer).where(*self.scope())
        )
        rows = (
            await self.db.scalars(
                select(Customer)
                .where(*self.scope())
                .order_by(Customer.last_requested_at.desc(), Customer.id)
                .offset(offset)
                .limit(limit)
            )
        ).all()
        return [customer_view(row) for row in rows], total

    async def export(self, actor, confirmed=False):
        async with self.catalog._write(actor, Permission.INQUIRIES):
            self.catalog._confirmed(confirmed)
            rows = (
                await self.db.scalars(
                    select(Customer)
                    .where(*self.scope())
                    .order_by(Customer.last_requested_at.desc(), Customer.id)
                    .limit(EXPORT_LIMIT + 1)
                )
            ).all()
            if len(rows) > EXPORT_LIMIT:
                raise CatalogInvalid("بیش از ۱۰هزار مشتری ثبت شده؛ خروجی دسته‌بندی‌شده لازم است.")
            views = [customer_view(row) for row in rows]
            content = await run_in_threadpool(customer_workbook, views)
            self.db.add(
                AuditLog(
                    actor_user_id=actor.id,
                    action="customers.exported",
                    entity_type="customer_registry",
                    before_data=None,
                    after_data={"row_count": len(rows), "format": "xlsx"},
                )
            )
            return content

    async def erase(self, actor, customer_id, command):
        async with self.catalog._write(actor, Permission.INQUIRIES):
            self.catalog._confirmed(command.confirmed)
            row = await self.db.scalar(
                select(Customer)
                .where(Customer.id == customer_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            if row is None or row.erased_at is not None or row.phone is None:
                raise CatalogMissing("مشتری در دسترس نیست.")
            if customer_view(row).revision != command.expected_revision:
                raise CatalogConflict("اطلاعات تغییر کرده؛ فهرست را بازخوانی کنید.")
            await self.db.execute(
                update(ContactRequest)
                .where(ContactRequest.phone == row.phone)
                .values(phone=None, note=None, status="erased", updated_at=datetime.now(UTC))
            )
            row.phone = row.full_name = None
            row.erased_at = row.updated_at = datetime.now(UTC)
            self.db.add(
                AuditLog(
                    actor_user_id=actor.id,
                    action="customer.erased",
                    entity_type="customer",
                    entity_id=row.id,
                    before_data=None,
                    after_data={"personal_data_erased": True},
                )
            )
