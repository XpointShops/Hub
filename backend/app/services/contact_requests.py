"""Private callback inbox. No PII in public receipts, analytics, audit payloads or URLs."""

import hmac
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import case, delete, func, or_, select, text, update
from sqlalchemy.dialects.postgresql import insert
from starlette.concurrency import run_in_threadpool

from app.core.permissions import Permission, require_permission
from app.models import AuditLog, ContactRateBucket, ContactRequest, Customer, Product
from app.schemas.contact_requests import ContactReceipt, ContactView
from app.schemas.publishing import SNAPSHOT_ADAPTER
from app.services.catalog import CatalogConflict, CatalogInvalid, CatalogMissing, CatalogService
from app.services.customers import CONSENT_VERSION as CUSTOMER_CONSENT_VERSION
from app.services.imports.service import pack
from app.services.imports.state import fingerprint
from app.services.snapshot_store import PublicationMissing, PublicationUnavailable, SnapshotStore

# Do not turn a masked/expired phone into a deterministic hash guessing oracle.
# Every authorized mutation updates updated_at, including note changes/erasure.
FIELDS = ("id", "status", "updated_at")
CONSENT_VERSION = "product-callback-v1"


class ContactRateLimited(ValueError):
    pass


def opaque(secret, value):
    return hmac.digest(secret.encode(), value.encode(), "sha256").hex()


def contact_view(row, now=None):
    expired = row.expires_at <= (now or datetime.now(UTC))
    return ContactView(
        **{
            key: getattr(row, key)
            for key in (
                "id",
                "product_id",
                "product_sku",
                "product_name",
                "consent_at",
                "created_at",
                "updated_at",
                "expires_at",
            )
        },
        phone=None if expired else row.phone,
        note=None if expired else row.note,
        status="expired" if expired and row.status != "erased" else row.status,
        revision=fingerprint(pack(row, FIELDS)),
    )


class ContactRequestService:
    def __init__(self, db, settings):
        self.db, self.settings = db, settings
        self.catalog = CatalogService(db)

    def _published(self, version, product_id):
        if self.settings.publication_root is None:
            raise PublicationUnavailable("انتشار کاتالوگ هنوز پیکربندی نشده است.")
        store = SnapshotStore(self.settings.publication_root, read_only=True)
        manifest = store.public_manifest(version)
        data = SNAPSHOT_ADAPTER.validate_json(store.verified_file(version, "data.json", manifest))
        product = next((row for row in data.products if row.id == product_id), None)
        if product is None:
            raise PublicationMissing("محصول در نسخه منتشرشده نیست.")
        return product

    async def _quota(self, scope, value, now, seconds, maximum):
        table = ContactRateBucket
        window = datetime.fromtimestamp(int(now.timestamp()) // seconds * seconds, UTC)
        expired = table.window_started_at < window
        command = insert(table).values(
            bucket_key=opaque(self.settings.secret_key, f"contact:{scope}:{value}"),
            window_started_at=window,
            received_count=1,
        )
        query = command.on_conflict_do_update(
            index_elements=[table.bucket_key],
            set_={
                "window_started_at": case((expired, window), else_=table.window_started_at),
                "received_count": case((expired, 1), else_=table.received_count + 1),
            },
            where=or_(expired, table.received_count < maximum),
        ).returning(table.received_count)
        if await self.db.scalar(query) is None:
            raise ContactRateLimited("تعداد درخواست‌ها زیاد است؛ کمی بعد دوباره تلاش کنید.")

    async def _existing(self, key):
        return await self.db.scalar(select(ContactRequest).where(ContactRequest.request_key == key))

    async def create(self, payload, peer, *, now=None):
        now = now or datetime.now(UTC)
        secret = self.settings.secret_key
        key = opaque(secret, "contact.request:" + str(payload.request_id))
        identity = (
            f"{payload.product_id}:{payload.snapshot_version}:{payload.phone}:{CONSENT_VERSION}"
        )
        if payload.save_customer:
            identity += f":{CUSTOMER_CONSENT_VERSION}:{payload.full_name}"
        signature = opaque(secret, identity)
        try:
            existing = await self._existing(key)
            if existing is not None:
                if not hmac.compare_digest(existing.payload_digest, signature):
                    raise CatalogConflict(
                        "محتوای این درخواست تغییر کرده است؛ فرم را دوباره باز کنید."
                    )
                reference = existing.id
                await self.db.rollback()
                return ContactReceipt(reference=reference)
            await self.db.rollback()
            # Persist accepted quotas even when publication/product validation fails later.
            for scope, value, seconds, limit in (
                ("global", "catalog", 900, 200),
                ("peer", peer, 900, 60),
                ("phone", payload.phone, 86400, 3),
            ):
                await self._quota(scope, value, now, seconds, limit)
            await self.db.commit()
            # Same request cannot race a second insert. Nonblocking; no automatic retry.
            lock_id = int(key[:15], 16)
            if not await self.db.scalar(
                text("SELECT pg_try_advisory_xact_lock(:key)").bindparams(key=lock_id)
            ):
                raise CatalogConflict(
                    "همین درخواست در حال ثبت است؛ کمی بعد نتیجه را دوباره بررسی کنید."
                )
            existing = await self._existing(key)
            if existing is not None:
                if not hmac.compare_digest(existing.payload_digest, signature):
                    raise CatalogConflict(
                        "محتوای این درخواست تغییر کرده است؛ فرم را دوباره باز کنید."
                    )
                reference = existing.id
                await self.db.rollback()
                return ContactReceipt(reference=reference)
            product = await run_in_threadpool(
                self._published, payload.snapshot_version, payload.product_id
            )
            if (
                await self.db.scalar(select(Product.id).where(Product.id == payload.product_id))
                is None
            ):
                raise CatalogConflict("اطلاعات محصول تغییر کرده است؛ کاتالوگ را بازخوانی کنید.")
            row = ContactRequest(
                id=uuid.uuid4(),
                request_key=key,
                payload_digest=signature,
                product_id=product.id,
                product_sku=product.sku,
                product_name=product.name,
                snapshot_version=payload.snapshot_version,
                phone=payload.phone,
                status="new",
                consent_version=CONSENT_VERSION,
                consent_at=now,
                expires_at=now + timedelta(days=90),
                created_at=now,
                updated_at=now,
            )
            self.db.add(row)
            if payload.save_customer:
                customer = insert(Customer).values(
                    id=uuid.uuid4(),
                    phone=payload.phone,
                    full_name=payload.full_name,
                    consent_version=CUSTOMER_CONSENT_VERSION,
                    consent_at=now,
                    first_requested_at=now,
                    last_requested_at=now,
                    request_count=1,
                    created_at=now,
                    updated_at=now,
                )
                await self.db.execute(
                    customer.on_conflict_do_update(
                        index_elements=[Customer.phone],
                        set_={
                            "last_requested_at": now,
                            "updated_at": now,
                            "request_count": Customer.request_count + 1,
                        },
                    )
                )
            # Only expired contact PII/counters; never product/catalog data or prior valid requests.
            await self.purge_expired(now=now)
            await self.db.commit()
            return ContactReceipt(reference=row.id)
        except Exception:
            await self.db.rollback()
            raise

    async def purge_expired(self, *, now=None):
        """Also usable by the opt-in daily cleanup CLI; caller owns the transaction."""
        now = now or datetime.now(UTC)
        ids = (
            select(ContactRequest.id)
            .where(ContactRequest.expires_at <= now, ContactRequest.phone.is_not(None))
            .limit(500)
        )
        result = await self.db.execute(
            update(ContactRequest)
            .where(ContactRequest.id.in_(ids))
            .values(phone=None, note=None, status="expired", updated_at=now)
        )
        keys = (
            select(ContactRateBucket.bucket_key)
            .where(ContactRateBucket.window_started_at < now - timedelta(days=2))
            .limit(500)
        )
        await self.db.execute(
            delete(ContactRateBucket).where(ContactRateBucket.bucket_key.in_(keys))
        )
        return result.rowcount

    async def list(self, actor, offset=0, limit=25, status=None, q=""):
        require_permission(actor, Permission.INQUIRIES)
        query = select(ContactRequest)
        if status:
            if status == "expired":
                query = query.where(
                    ContactRequest.expires_at <= datetime.now(UTC),
                    ContactRequest.status != "erased",
                )
            elif status == "erased":
                query = query.where(ContactRequest.status == "erased")
            else:
                query = query.where(
                    ContactRequest.status == status, ContactRequest.expires_at > datetime.now(UTC)
                )
        if q.strip():
            query = query.where(
                or_(
                    ContactRequest.product_sku.icontains(q.strip(), autoescape=True),
                    ContactRequest.product_name.icontains(q.strip(), autoescape=True),
                )
            )
        total = await self.db.scalar(select(func.count()).select_from(query.subquery()))
        rows = (
            await self.db.scalars(
                query.order_by(ContactRequest.created_at.desc(), ContactRequest.id)
                .offset(offset)
                .limit(limit)
            )
        ).all()
        return [contact_view(row) for row in rows], total

    async def change(self, actor, request_id, payload, *, erase=False):
        async with self.catalog._write(actor, Permission.INQUIRIES):
            self.catalog._confirmed(payload.confirmed)
            row = await self.db.scalar(
                select(ContactRequest)
                .where(ContactRequest.id == request_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            if row is None:
                raise CatalogMissing("درخواست تماس پیدا نشد.")
            before = contact_view(row)
            if before.revision != payload.expected_revision:
                raise CatalogConflict("درخواست توسط همکار دیگری تغییر کرده است؛ بازخوانی کنید.")
            if erase:
                row.phone = row.note = None
                row.status = "erased"
            else:
                if before.status in {"erased", "expired"}:
                    raise CatalogInvalid("این درخواست اطلاعات قابل تماس ندارد.")
                row.status = payload.status
                row.note = payload.note.strip() or None if payload.note else None
            row.updated_at = datetime.now(UTC)
            await self.db.flush()
            self.db.add(
                AuditLog(
                    actor_user_id=actor.id,
                    action="contact.erased" if erase else "contact.updated",
                    entity_type="contact_request",
                    entity_id=row.id,
                    before_data={"status": before.status},
                    after_data={"status": row.status, "phone_erased": erase},
                )
            )
            return contact_view(row)
