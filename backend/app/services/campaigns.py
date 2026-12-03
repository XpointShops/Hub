"""Private campaign management; changes require a later explicit Snapshot publication."""

import uuid
from datetime import UTC, datetime

from sqlalchemy import func, or_, select
from sqlalchemy.orm import load_only

from app.core.permissions import Permission, require_permission
from app.models import AuditLog, Campaign, Product
from app.schemas.campaigns import CampaignProduct, CampaignView
from app.services.catalog import CatalogConflict, CatalogInvalid, CatalogMissing, CatalogService
from app.services.imports.service import pack
from app.services.imports.state import fingerprint
from app.services.media import MediaService
from app.services.publishing import valid_cta

FIELDS = (
    "id",
    "title",
    "description",
    "cta_text",
    "cta_url",
    "placement",
    "starts_at",
    "ends_at",
    "is_enabled",
    "media_id",
    "product_ids",
    "updated_at",
)
VALUES = FIELDS[1:-1]


def campaign_view(row, now=None):
    now = now or datetime.now(UTC)
    state = (
        "disabled"
        if not row.is_enabled
        else (
            "ended"
            if row.ends_at and row.ends_at <= now
            else "scheduled"
            if row.starts_at and row.starts_at > now
            else "active"
        )
    )
    return CampaignView(
        **{
            field: getattr(row, field)
            for field in (*FIELDS[:-1], "created_at", "updated_at")
            if field != "product_ids"
        },
        product_ids=row.product_ids or [],
        revision=fingerprint(pack(row, FIELDS)),
        state=state,
    )


class CampaignService:
    def __init__(self, db, media_root):
        self.db = db
        self.catalog = CatalogService(db)
        self.media = MediaService(db, media_root)

    async def list(self, actor, offset=0, limit=25, q="", enabled=None):
        require_permission(actor, Permission.CAMPAIGNS)
        query = select(Campaign)
        if q:
            query = query.where(Campaign.title.icontains(q.strip(), autoescape=True))
        if enabled is not None:
            query = query.where(Campaign.is_enabled.is_(enabled))
        total = await self.db.scalar(select(func.count()).select_from(query.subquery()))
        rows = (
            await self.db.scalars(
                query.order_by(Campaign.updated_at.desc(), Campaign.id).offset(offset).limit(limit)
            )
        ).all()
        return [campaign_view(row) for row in rows], total

    async def get(self, actor, campaign_id):
        require_permission(actor, Permission.CAMPAIGNS)
        return campaign_view(await self._get(campaign_id))

    async def _get(self, campaign_id, *, lock=False):
        query = (
            select(Campaign)
            .where(Campaign.id == campaign_id)
            .execution_options(populate_existing=True)
        )
        row = await self.db.scalar(query.with_for_update() if lock else query)
        if row is None:
            raise CatalogMissing("جشنواره پیدا نشد.")
        return row

    async def _values(self, payload):
        result = payload.model_dump(include=set(VALUES))
        chosen = result.pop("product_ids", None)
        if chosen is not None:
            if chosen:
                found = set(
                    (
                        await self.db.scalars(
                            select(Product.id).where(
                                Product.id.in_(chosen), Product.archived_at.is_(None)
                            )
                        )
                    ).all()
                )
                if found != set(chosen):
                    raise CatalogInvalid(
                        "بعضی کالاهای انتخاب‌شده حذف یا آرشیو شده‌اند؛ انتخاب را بررسی کنید."
                    )
            result["product_ids"] = [str(value) for value in chosen]
        result["cta_url"] = valid_cta(result["cta_url"])
        if result["media_id"] is not None:
            asset = await self.media._asset(result["media_id"], lock=True)
            if asset.metadata_json["archived"]:
                raise CatalogConflict("تصویر جشنواره آرشیو شده است.")
            store = self.media._store()
            for variant in ("main", "thumb"):
                await self.media._read_variant(asset, variant, store)
        return result

    async def products(self, actor, offset=0, limit=25, q="", campaign_id=None):
        # A marketing-only account can select products without seeing prices, stock or sources.
        require_permission(actor, Permission.CAMPAIGNS)
        query = select(Product).options(
            load_only(Product.id, Product.sku, Product.name, Product.is_draft, Product.archived_at)
        )
        if campaign_id is not None:
            chosen = (await self._get(campaign_id)).product_ids or []
            query = query.where(Product.id.in_([uuid.UUID(value) for value in chosen]))
        else:
            query = query.where(Product.archived_at.is_(None))
        if q.strip():
            query = query.where(
                or_(
                    Product.name.icontains(q.strip(), autoescape=True),
                    Product.sku.icontains(q.strip(), autoescape=True),
                )
            )
        total = await self.db.scalar(select(func.count()).select_from(query.subquery()))
        rows = (
            await self.db.scalars(
                query.order_by(Product.sku, Product.id).offset(offset).limit(limit)
            )
        ).all()
        return [
            CampaignProduct(
                id=row.id,
                sku=row.sku,
                name=row.name,
                is_draft=row.is_draft,
                archived=row.archived_at is not None,
            )
            for row in rows
        ], total

    def _audit(self, actor, action, row, before, after):
        self.db.add(
            AuditLog(
                actor_user_id=actor.id,
                action=action,
                entity_type="campaign",
                entity_id=row.id,
                before_data=before,
                after_data=after.model_dump(mode="json"),
            )
        )

    async def create(self, actor, payload):
        async with self.catalog._write(actor, Permission.CAMPAIGNS):
            self.catalog._confirmed(payload.confirmed)
            row = Campaign(id=uuid.uuid4(), **(await self._values(payload)))
            self.db.add(row)
            await self.db.flush()
            await self.db.refresh(row)
            result = campaign_view(row)
            self._audit(actor, "campaign.created", row, None, result)
        return result

    async def change(self, actor, campaign_id, payload):
        async with self.catalog._write(actor, Permission.CAMPAIGNS):
            self.catalog._confirmed(payload.confirmed)
            row = await self._get(campaign_id, lock=True)
            before = campaign_view(row)
            if payload.expected_revision != before.revision:
                raise CatalogConflict("جشنواره تغییر کرده است؛ صفحه را بازخوانی کنید.")
            values = await self._values(payload)
            if all(getattr(row, key) == value for key, value in values.items()):
                return before
            for key, value in values.items():
                setattr(row, key, value)
            row.updated_at = datetime.now(UTC)
            await self.db.flush()
            result = campaign_view(row)
            self._audit(actor, "campaign.updated", row, before.model_dump(mode="json"), result)
        return result
