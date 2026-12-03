"""SKU-independent permanent labels; only explicitly selected product links may change."""

import uuid
from collections import defaultdict
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import Permission
from app.models import AuditLog, Product, ProductTag, Tag
from app.schemas.catalog import Selection
from app.schemas.tags import BulkTagsChange, ProductTagsView, TagView
from app.services.catalog import (
    CatalogConflict,
    CatalogInvalid,
    CatalogMissing,
    CatalogService,
    require_catalog_read,
)
from app.services.imports.preview import category_key
from app.services.imports.state import fingerprint


def tag_view(tag):
    return TagView(
        id=tag.id, name=tag.name, revision=fingerprint({"id": str(tag.id), "name": tag.name})
    )


def product_tags_view(product, links):
    items = sorted((tag_view(tag) for _, tag in links), key=lambda tag: (tag.name, str(tag.id)))
    state = {
        "id": str(product.id),
        "updated_at": product.updated_at,
        "archived_at": product.archived_at,
        "tags": sorted((item.model_dump(mode="json") for item in items), key=lambda tag: tag["id"]),
    }
    return ProductTagsView(product_id=product.id, revision=fingerprint(state), items=items)


class TagService:
    def __init__(self, db: AsyncSession):
        self.db = db
        self.catalog = CatalogService(db)

    async def _all(self, lock=False):
        query = select(Tag).order_by(Tag.id).limit(5001).execution_options(populate_existing=True)
        if lock:
            query = query.with_for_update()
        tags = (await self.db.scalars(query)).all()
        if len(tags) > 5000:
            raise CatalogConflict("بیش از ۵۰۰۰ برچسب نیاز به بررسی فنی دارد.")
        names = [category_key((tag.name,))[0] for tag in tags]
        if not all(names) or len(set(names)) != len(names):
            raise CatalogConflict("نام برچسب‌های قبلی پس از یکسان‌سازی مبهم است؛ ابتدا بررسی شوند.")
        return {tag.id: tag for tag in tags}

    def _audit(self, actor, action, entity_type, entity_id, before, after):
        self.db.add(
            AuditLog(
                actor_user_id=actor.id,
                action=action,
                entity_type=entity_type,
                entity_id=entity_id,
                before_data=before,
                after_data=after,
            )
        )

    async def list_tags(self, actor, offset=0, limit=25, q=""):
        require_catalog_read(actor)
        key = category_key((q,))[0]
        rows = [
            tag_view(tag)
            for tag in (await self._all()).values()
            if key in category_key((tag.name,))[0]
        ]
        rows.sort(key=lambda tag: (tag.name, str(tag.id)))
        return rows[offset : offset + limit], len(rows)

    async def create(self, actor, payload):
        async with self.catalog._write(actor, Permission.PRODUCTS):
            tags = await self._all(lock=True)
            if len(tags) >= 5000:
                raise CatalogInvalid("سقف برچسب‌ها پر شده است.")
            if any(
                category_key((tag.name,)) == category_key((payload.name,)) for tag in tags.values()
            ):
                raise CatalogConflict("این برچسب قبلاً ثبت شده است.")
            tag = Tag(id=uuid.uuid4(), name=payload.name)
            self.db.add(tag)
            await self.db.flush()
            after = tag_view(tag)
            self._audit(actor, "tags.created", "tag", tag.id, None, after.model_dump(mode="json"))
        return after

    async def rename(self, actor, tag_id, payload):
        async with self.catalog._write(actor, Permission.PRODUCTS):
            self.catalog._confirmed(payload.confirmed)
            tags = await self._all(lock=True)
            if tag_id not in tags:
                raise CatalogMissing("برچسب پیدا نشد.")
            tag = tags[tag_id]
            before = tag_view(tag)
            if payload.expected_revision != before.revision:
                raise CatalogConflict("برچسب تغییر کرده است؛ صفحه را بازخوانی کنید.")
            if any(
                other.id != tag_id and category_key((other.name,)) == category_key((payload.name,))
                for other in tags.values()
            ):
                raise CatalogConflict("نام برچسب تکراری است.")
            tag.name = payload.name
            await self.db.flush()
            after = tag_view(tag)
            self._audit(
                actor,
                "tags.renamed",
                "tag",
                tag.id,
                before.model_dump(mode="json"),
                after.model_dump(mode="json"),
            )
        return after

    async def _states(self, ids, lock=False):
        query = select(Product).where(Product.id.in_(ids)).execution_options(populate_existing=True)
        if lock:
            query = query.with_for_update()
        products = {product.id: product for product in (await self.db.scalars(query)).all()}
        if set(products) != set(ids):
            raise CatalogMissing("یک یا چند کالا پیدا نشدند.")
        links = defaultdict(list)
        rows = (
            await self.db.execute(
                select(ProductTag, Tag)
                .join(Tag, ProductTag.tag_id == Tag.id)
                .where(ProductTag.product_id.in_(ids))
                .execution_options(populate_existing=True)
            )
        ).all()
        for link, tag in rows:
            links[link.product_id].append((link, tag))
        return products, links

    async def get_product(self, actor, product_id):
        require_catalog_read(actor)
        products, links = await self._states([product_id])
        return product_tags_view(products[product_id], links[product_id])

    async def get_selection(self, actor, ids):
        require_catalog_read(actor)
        products, links = await self._states(ids)
        return [product_tags_view(products[product_id], links[product_id]) for product_id in ids]

    async def change_product(self, actor, product_id, payload):
        selection = Selection(id=product_id, expected_revision=payload.expected_revision)
        bulk = BulkTagsChange(
            items=[selection], **payload.model_dump(exclude={"expected_revision"})
        )
        return (await self.change_many(actor, bulk))[0]

    async def change_many(self, actor, payload):
        async with self.catalog._write(actor, Permission.PRODUCTS):
            self.catalog._confirmed(payload.confirmed)
            tags = await self._all(lock=True)
            chosen = set(payload.tag_ids)
            if not chosen.issubset(tags):
                raise CatalogMissing("یک یا چند برچسب وجود ندارند.")
            ids = [item.id for item in payload.items]
            products, links = await self._states(ids, lock=True)
            plan = []
            # Validate every selection before mutation; stale data rejects the batch.
            for selection in payload.items:
                product = products[selection.id]
                self.catalog._active(product)
                before = product_tags_view(product, links[product.id])
                if before.revision != selection.expected_revision:
                    raise CatalogConflict(
                        "برچسب یا کالای انتخاب‌شده تغییر کرده است؛ صفحه را بازخوانی کنید."
                    )
                current = {link.tag_id for link, _ in links[product.id]}
                desired = (
                    current | chosen
                    if payload.operation == "add"
                    else current - chosen
                    if payload.operation == "remove"
                    else chosen
                )
                if len(desired) > 32:
                    raise CatalogInvalid("هر کالا حداکثر ۳۲ برچسب دارد.")
                plan.append((product, current, desired, before))
            result = []
            for product, current, desired, before in plan:
                previous = links[product.id]
                for link, _ in previous:
                    if link.tag_id not in desired:
                        await self.db.delete(link)  # Product-tag binding only, never a tag/product.
                updated = [(link, tag) for link, tag in previous if link.tag_id in desired]
                for tag_id in sorted(desired - current, key=str):
                    link = ProductTag(product_id=product.id, tag_id=tag_id)
                    self.db.add(link)
                    updated.append((link, tags[tag_id]))
                if current != desired:
                    product.updated_at = datetime.now(UTC)
                    after = product_tags_view(product, updated)
                    self._audit(
                        actor,
                        "product.tags",
                        "product",
                        product.id,
                        before.model_dump(mode="json"),
                        after.model_dump(mode="json"),
                    )
                else:
                    after = before
                result.append(after)
            await self.db.flush()
        return result
