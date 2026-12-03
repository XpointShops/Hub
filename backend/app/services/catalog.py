"""Private, transactional catalog maintenance; never publishes or edits legacy sources."""

import uuid
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from types import SimpleNamespace
from zoneinfo import ZoneInfo

from sqlalchemy import and_, exists, func, inspect, or_, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import Permission, effective_permissions, require_permission
from app.models import (
    AuditLog,
    Brand,
    Category,
    ImportBatch,
    InventoryRecord,
    MediaAsset,
    Product,
    ProductMedia,
    ProductPrice,
    User,
)
from app.schemas.catalog import (
    BrandView,
    CategoryView,
    InventoryHistoryView,
    PriceView,
    ProductChanges,
    ProductView,
)
from app.services.availability import public_availability
from app.services.imports.normalization import (
    normalize_digits,
    normalize_text,
    parse_integer,
    parse_money_to_rial,
)
from app.services.imports.preview import category_key
from app.services.imports.service import INVENTORY_FIELDS, PRICE_FIELDS, PRODUCT_FIELDS, pack
from app.services.imports.state import ImportConflict, fingerprint, validate_price_date

BRAND_FIELDS = ("id", "name", "normalized_name", "is_enabled", "updated_at")
CATEGORY_FIELDS = (
    "id",
    "parent_id",
    "name",
    "normalized_name",
    "slug",
    "level",
    "sort_order",
    "is_enabled",
    "thumbnail_media_id",
    "updated_at",
)
CATALOG_READ = {
    Permission.PRODUCTS,
    Permission.MEDIA,
    Permission.IMPORT_ADD,
    Permission.IMPORT_PRICES,
    Permission.IMPORT_INVENTORY,
    Permission.IMPORT_CATEGORIES,
}


class CatalogConflict(ValueError):
    pass


class CatalogMissing(ValueError):
    pass


class CatalogInvalid(ValueError):
    pass


def require_catalog_read(actor):
    if not CATALOG_READ.intersection(effective_permissions(actor)):
        raise PermissionError("دسترسی مشاهده اطلاعات کالا برای این حساب فعال نیست.")


def require_reference_read(actor, permission):
    if permission not in effective_permissions(actor):
        require_catalog_read(actor)


def normalized_brand(value):
    # Match ImportService's brand identity exactly; do not create a second normalization policy.
    return normalize_text(value).replace("ي", "ی").replace("ك", "ک").casefold()


class Taxonomy:
    """Validate all paths before writing, including disabled branches and subtree moves."""

    def __init__(self, rows):
        self.rows = {row.id: row for row in rows}
        if len(self.rows) > 5000:
            raise CatalogInvalid("ساختار بیش از ۵۰۰۰ دسته دارد؛ پیش از ویرایش بررسی فنی لازم است.")
        self.paths = {}
        names = set()
        for row in self.rows.values():
            chain, visited, cursor = [], set(), row
            while cursor is not None:
                if cursor.id in visited or len(chain) >= 3:
                    raise CatalogInvalid("دسته‌بندی چرخه دارد یا از سه سطح بیشتر می‌شود.")
                visited.add(cursor.id)
                chain.append(cursor)
                if cursor.parent_id is not None and cursor.parent_id not in self.rows:
                    raise CatalogInvalid("والد دسته‌بندی پیدا نشد.")
                cursor = self.rows.get(cursor.parent_id)
            chain.reverse()
            if any(node.level != index + 1 for index, node in enumerate(chain)):
                raise CatalogInvalid("سطح دسته با مسیر والد آن هماهنگ نیست.")
            sibling_key = (row.parent_id, category_key((row.name,))[0])
            if sibling_key in names:
                raise CatalogInvalid("نام دسته در این والد تکراری یا پس از یکسان‌سازی مبهم است.")
            names.add(sibling_key)
            self.paths[row.id] = chain
        self.revision = fingerprint(
            [
                pack(row, CATEGORY_FIELDS)
                for row in sorted(self.rows.values(), key=lambda row: str(row.id))
            ]
        )

    def enabled(self, category_id):
        return category_id in self.paths and all(row.is_enabled for row in self.paths[category_id])

    def view(self, row):
        return CategoryView(
            **{
                key: getattr(row, key)
                for key in (
                    "id",
                    "parent_id",
                    "name",
                    "slug",
                    "level",
                    "sort_order",
                    "is_enabled",
                    "thumbnail_media_id",
                    "updated_at",
                )
            },
            path=[node.name for node in self.paths[row.id]],
            effective_enabled=self.enabled(row.id),
            revision=fingerprint({"node": pack(row, CATEGORY_FIELDS), "tree": self.revision}),
        )

    def move_plan(self, target_id, changes):
        planned = {
            key: SimpleNamespace(**{name: getattr(row, name) for name in CATEGORY_FIELDS})
            for key, row in self.rows.items()
        }
        target = planned[target_id]
        old_level = target.level
        for key, value in changes.items():
            setattr(target, key, value)
        parent = planned.get(target.parent_id)
        if target.parent_id is not None and parent is None:
            raise CatalogInvalid("والد انتخاب‌شده وجود ندارد.")
        new_level = parent.level + 1 if parent else 1
        for key, path in self.paths.items():
            if any(node.id == target_id for node in path):
                planned[key].level += new_level - old_level
        # Cycle, duplicate sibling names and depth overflow are rejected before ORM mutation.
        Taxonomy(planned.values())
        return planned


def product_state(product, price, inventory):
    return {
        "product": pack(product, PRODUCT_FIELDS),
        "price": pack(price, PRICE_FIELDS),
        "inventory": pack(inventory, INVENTORY_FIELDS),
    }


def brand_view(brand):
    return BrandView(
        **{key: getattr(brand, key) for key in ("id", "name", "is_enabled", "updated_at")},
        revision=fingerprint(pack(brand, BRAND_FIELDS)),
    )


class CatalogService:
    def __init__(self, db: AsyncSession):
        self.db = db

    @asynccontextmanager
    async def _write(self, actor, permission):
        try:
            # Rollback expires ORM attributes even with expire_on_commit=False. Reload with
            # awaited I/O before a synchronous permission check can trigger async lazy I/O.
            # Full refresh also restores the PK needed by the later audit write.
            actor_state = inspect(actor, raiseerr=False)
            if actor_state is not None and actor_state.expired_attributes:
                await self.db.refresh(actor)
            require_permission(actor, permission)
            # Shared with account revocation and imports; no interleaved stale write can commit.
            if not await self.db.scalar(text("SELECT pg_try_advisory_xact_lock(1481658452)")):
                raise CatalogConflict("عملیات دیگری در حال اجراست؛ کمی بعد دوباره تلاش کنید.")
            await self.db.refresh(
                actor,
                attribute_names=["is_active", "is_owner", "permissions"],
                with_for_update=True,
            )
            require_permission(actor, permission)
            yield
            await self.db.commit()
        except IntegrityError as exc:
            await self.db.rollback()
            raise CatalogConflict(
                "کد، نام یا شناسه تکراری است یا مرجع اطلاعات تغییر کرده است."
            ) from exc
        except Exception:
            await self.db.rollback()
            raise

    async def _tree(self, lock=False):
        query = select(Category).order_by(Category.id).limit(5001)
        if lock:
            query = query.with_for_update()
        rows = (await self.db.scalars(query.execution_options(populate_existing=True))).all()
        return Taxonomy(rows)

    def _audit(self, actor, action, entity, before, after):
        self.db.add(
            AuditLog(
                actor_user_id=actor.id,
                action=action,
                entity_type={"categories": "category", "brands": "brand", "products": "product"}[
                    entity.__tablename__
                ],
                entity_id=entity.id,
                before_data=before,
                after_data=after,
            )
        )

    @staticmethod
    def _check_revision(expected, state):
        if expected != fingerprint(state):
            raise CatalogConflict(
                "اطلاعات تغییر کرده است؛ صفحه را بازخوانی و تغییر را دوباره بررسی کنید."
            )

    @staticmethod
    def _confirmed(value):
        if value is not True:
            raise CatalogInvalid("این تغییر به تأیید صریح نیاز دارد.")

    @staticmethod
    def _active(product):
        if product.archived_at is not None:
            raise CatalogConflict("کالای آرشیوشده ابتدا باید بازیابی شود.")

    async def _references(self, fields, tree):
        if fields.get("brand_id") is not None:
            brand = await self.db.get(Brand, fields["brand_id"], populate_existing=True)
            if brand is None or not brand.is_enabled:
                raise CatalogInvalid("برند انتخاب‌شده وجود ندارد یا غیرفعال است.")
        if fields.get("category_id") is not None and not tree.enabled(fields["category_id"]):
            raise CatalogInvalid("دسته انتخاب‌شده یا یکی از والدهای آن غیرفعال یا نامعتبر است.")

    def _query(self):
        return (
            select(Product, ProductPrice, InventoryRecord, Brand)
            .select_from(Product)
            .outerjoin(
                ProductPrice,
                and_(ProductPrice.product_id == Product.id, ProductPrice.valid_to.is_(None)),
            )
            .outerjoin(
                InventoryRecord,
                and_(InventoryRecord.product_id == Product.id, InventoryRecord.branch_id.is_(None)),
            )
            .outerjoin(Brand, Brand.id == Product.brand_id)
        )

    @staticmethod
    def _view(row, tree):
        product, price, inventory, brand = row
        complete = bool(product.sku.strip() and product.name.strip())
        complete = complete and (brand is None or brand.is_enabled)
        complete = complete and (product.category_id is None or tree.enabled(product.category_id))
        visible = public_availability(
            product.availability_status,
            product.visibility_override,
            is_draft=product.is_draft,
            archived=product.archived_at is not None,
            required_fields_complete=complete,
        ).visible
        return ProductView(
            **{
                key: getattr(product, key)
                for key in (
                    "id",
                    "sku",
                    "name",
                    "brand_id",
                    "category_id",
                    "availability_status",
                    "visibility_override",
                    "is_draft",
                    "archived_at",
                    "updated_at",
                    "description",
                )
            },
            specifications=product.specifications or {},
            brand_name=brand.name if brand else None,
            category_path=[node.name for node in tree.paths.get(product.category_id, [])],
            public_visible=visible,
            current_price_rial=str(price.amount_rial) if price else None,
            price_business_date=price.business_date if price else None,
            hq_quantity=inventory.quantity if inventory else None,
            revision=fingerprint(product_state(product, price, inventory)),
        )

    async def _rows(self, ids, lock=False):
        if lock:
            # PostgreSQL rejects FOR UPDATE on the nullable side of our outer joins.
            await self.db.scalars(
                select(Product)
                .where(Product.id.in_(ids))
                .order_by(Product.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        result = await self.db.execute(
            self._query().where(Product.id.in_(ids)).execution_options(populate_existing=True)
        )
        return {row[0].id: row for row in result.all()}

    async def _target(self, product_id, expected=None, lock=False):
        row = (await self._rows([product_id], lock)).get(product_id)
        if row is None:
            raise CatalogMissing("کالا پیدا نشد.")
        if expected is not None:
            self._check_revision(expected, product_state(*row[:3]))
        return row

    async def get_product(self, actor, product_id):
        require_catalog_read(actor)
        return self._view(await self._target(product_id), await self._tree())

    async def list_products(
        self,
        actor,
        *,
        offset=0,
        limit=25,
        q="",
        category_id=None,
        brand_id=None,
        availability=None,
        archived="active",
        visibility="all",
        missing_price=False,
        missing_images=False,
        updated_since=None,
        latest_import=False,
    ):
        require_catalog_read(actor)
        tree = await self._tree()
        enabled = [key for key in tree.rows if tree.enabled(key)]
        visible = and_(
            Product.is_draft.is_(False),
            Product.archived_at.is_(None),
            Product.visibility_override != "hidden",
            Product.availability_status != "عدم نمایش",
            or_(Product.brand_id.is_(None), Brand.is_enabled.is_(True)),
            or_(Product.category_id.is_(None), Product.category_id.in_(enabled)),
        )
        filters = []
        if q:
            term = normalize_text(q)
            category_term = category_key((term,))[0]
            matching_categories = [
                key
                for key, path in tree.paths.items()
                if category_term in category_key((" ".join(node.name for node in path),))[0]
            ]
            filters.append(
                or_(
                    Product.name.icontains(term, autoescape=True),
                    Product.sku.icontains(normalize_digits(term), autoescape=True),
                    Brand.name.icontains(term, autoescape=True),
                    Brand.normalized_name.contains(normalized_brand(term), autoescape=True),
                    Product.category_id.in_(matching_categories),
                )
            )
        if category_id is not None:
            if category_id not in tree.rows:
                raise CatalogInvalid("دسته فیلتر پیدا نشد.")
            descendants = [
                key
                for key, path in tree.paths.items()
                if any(node.id == category_id for node in path)
            ]
            filters.append(Product.category_id.in_(descendants))
        if brand_id is not None:
            filters.append(Product.brand_id == brand_id)
        if availability is not None:
            filters.append(Product.availability_status == availability)
        if archived != "all":
            filters.append(
                Product.archived_at.is_(None)
                if archived == "active"
                else Product.archived_at.is_not(None)
            )
        if visibility != "all":
            filters.append(visible if visibility == "visible" else ~visible)
        if missing_price:
            filters.append(ProductPrice.id.is_(None))
        if missing_images:
            filters.append(
                ~exists(
                    select(ProductMedia.product_id)
                    .join(MediaAsset, MediaAsset.id == ProductMedia.media_id)
                    .where(
                        ProductMedia.product_id == Product.id,
                        MediaAsset.content_type.like("image/%"),
                    )
                )
            )
        if updated_since is not None:
            filters.append(Product.updated_at >= updated_since)
        if latest_import:
            latest = (
                select(ImportBatch.id)
                .where(ImportBatch.status == "applied")
                .order_by(ImportBatch.applied_at.desc(), ImportBatch.id.desc())
                .limit(1)
                .scalar_subquery()
            )
            filters.append(Product.last_import_batch_id == latest)
        query = self._query().where(*filters)
        total = await self.db.scalar(select(func.count()).select_from(query.subquery()))
        rows = (
            await self.db.execute(
                query.order_by(Product.updated_at.desc(), Product.id.desc())
                .offset(offset)
                .limit(limit)
            )
        ).all()
        return [self._view(row, tree) for row in rows], total

    async def create_product(self, actor, payload):
        async with self._write(actor, Permission.PRODUCTS):
            fields = payload.model_dump(
                exclude={"sku", "is_draft", "visibility_override"}, exclude_unset=True
            )
            tree = await self._tree()
            await self._references(fields, tree)
            product = Product(
                id=uuid.uuid4(),
                sku=payload.sku,
                **fields,
                is_draft=True,
                availability_status="عدم نمایش",
                visibility_override="hidden",
                source_data={},
            )
            self.db.add(product)
            await self.db.flush()  # Flush parent before inventory; scalar FKs are not ORM edges.
            self.db.add(
                InventoryRecord(
                    id=uuid.uuid4(),
                    product_id=product.id,
                    quantity=None,
                    availability_status="عدم نمایش",
                    manual_override=False,
                )
            )
            await self.db.flush()
            row = await self._target(product.id)
            self._audit(actor, "products.created", product, None, product_state(*row[:3]))
            result = self._view(row, tree)
        return result

    async def patch_products(self, actor, payload):
        async with self._write(actor, Permission.PRODUCTS):
            self._confirmed(payload.confirmed)
            rows = await self._rows([item.id for item in payload.items], lock=True)
            tree = await self._tree()
            fields = payload.changes.model_dump(exclude_unset=True)
            await self._references(fields, tree)
            before = {}
            for item in payload.items:
                if item.id not in rows:
                    raise CatalogMissing("یکی از کالاهای انتخاب‌شده پیدا نشد؛ هیچ تغییری اعمال نشد.")
                row = rows[item.id]
                self._active(row[0])
                before[item.id] = product_state(*row[:3])
                self._check_revision(item.expected_revision, before[item.id])
            for row in rows.values():
                for key, value in fields.items():
                    setattr(row[0], key, value)
            await self.db.flush()
            after = await self._rows(list(rows))
            for key, row in after.items():
                self._audit(actor, "products.updated", row[0], before[key], product_state(*row[:3]))
            result = [self._view(after[item.id], tree) for item in payload.items]
        return result

    async def patch_product(self, actor, product_id, payload):
        from app.schemas.catalog import BulkProductPatch, Selection

        fields = payload.model_dump(include=set(ProductChanges.model_fields), exclude_unset=True)
        sensitive = bool({"is_draft", "visibility_override"}.intersection(fields))
        result = await self.patch_products(
            actor,
            BulkProductPatch(
                items=[Selection(id=product_id, expected_revision=payload.expected_revision)],
                changes=ProductChanges(**fields),
                confirmed=payload.confirmed or not sensitive,
            ),
        )
        return result[0]

    async def archive_product(self, actor, product_id, payload):
        async with self._write(actor, Permission.PRODUCTS):
            self._confirmed(payload.confirmed)
            row = await self._target(product_id, payload.expected_revision, lock=True)
            product = row[0]
            before = product_state(*row[:3])
            if payload.archived:
                product.archived_at = product.archived_at or datetime.now(UTC)
            else:
                if product.archived_at is None:
                    raise CatalogInvalid("این کالا آرشیو نشده است.")
                product.archived_at = None
                product.is_draft = True
                product.visibility_override = "hidden"  # Restoring never republishes a product.
            await self.db.flush()
            after = await self._target(product_id)
            action = "products.archived" if payload.archived else "products.restored"
            self._audit(actor, action, product, before, product_state(*after[:3]))
            result = self._view(after, await self._tree())
        return result

    async def change_price(self, actor, product_id, payload):
        async with self._write(actor, Permission.IMPORT_PRICES):
            self._confirmed(payload.confirmed)
            row = await self._target(product_id, payload.expected_revision, lock=True)
            product, old_price, _, _ = row
            self._active(product)
            amount = parse_money_to_rial(payload.amount, payload.currency)
            today = datetime.now(ZoneInfo("Asia/Tehran")).date()
            try:
                validate_price_date(
                    payload.business_date, old_price.business_date if old_price else None, today
                )
            except ImportConflict:
                raise
            except ValueError as exc:
                raise CatalogInvalid(str(exc)) from exc
            if (
                old_price
                and abs(amount - old_price.amount_rial) * 100 > max(old_price.amount_rial, 1) * 50
            ):
                self._confirmed(payload.large_change_confirmed)
            before = product_state(*row[:3])
            now = datetime.now(UTC)
            product.updated_at = now
            if old_price:
                old_price.valid_to = now
                await self.db.flush()  # Free the partial unique active-price index first.
            self.db.add(
                ProductPrice(
                    id=uuid.uuid4(),
                    product_id=product_id,
                    amount_rial=amount,
                    source="manual",
                    source_amount=parse_integer(payload.amount, field_name="price"),
                    source_currency=payload.currency,
                    business_date=payload.business_date,
                    valid_from=now,
                )
            )
            await self.db.flush()
            after = await self._target(product_id)
            self._audit(actor, "prices.updated", product, before, product_state(*after[:3]))
            result = self._view(after, await self._tree())
        return result

    async def change_inventory(self, actor, product_id, payload):
        async with self._write(actor, Permission.IMPORT_INVENTORY):
            self._confirmed(payload.confirmed)
            row = await self._target(product_id, payload.expected_revision, lock=True)
            product, _, inventory, _ = row
            self._active(product)
            before = product_state(*row[:3])
            if inventory is None:
                inventory = InventoryRecord(
                    id=uuid.uuid4(),
                    product_id=product_id,
                    availability_status=product.availability_status,
                    manual_override=False,
                )
                self.db.add(inventory)
            if "quantity" in payload.model_fields_set:
                inventory.quantity = payload.quantity
            if "availability_status" in payload.model_fields_set:
                inventory.availability_status = payload.availability_status
                product.availability_status = payload.availability_status
                inventory.manual_override = True
            inventory.import_batch_id = None
            product.updated_at = datetime.now(UTC)
            # No branch aggregation, price update, draft release or visibility override here.
            await self.db.flush()
            after = await self._target(product_id)
            self._audit(actor, "inventory.updated", product, before, product_state(*after[:3]))
            result = self._view(after, await self._tree())
        return result

    async def price_history(self, actor, product_id, offset=0, limit=25):
        require_permission(actor, Permission.IMPORT_PRICES)
        await self._target(product_id)
        filters = [ProductPrice.product_id == product_id]
        total = await self.db.scalar(select(func.count()).select_from(ProductPrice).where(*filters))
        rows = (
            await self.db.scalars(
                select(ProductPrice)
                .where(*filters)
                .order_by(ProductPrice.valid_from.desc(), ProductPrice.id.desc())
                .offset(offset)
                .limit(limit)
            )
        ).all()
        return [
            PriceView(
                id=row.id,
                amount_rial=str(row.amount_rial),
                source=row.source,
                source_amount=str(row.source_amount) if row.source_amount is not None else None,
                source_currency=row.source_currency,
                business_date=row.business_date,
                valid_from=row.valid_from,
                valid_to=row.valid_to,
            )
            for row in rows
        ], total

    async def inventory_history(self, actor, product_id, offset=0, limit=25):
        require_permission(actor, Permission.IMPORT_INVENTORY)
        await self._target(product_id)
        filters = [
            AuditLog.entity_id == product_id,
            AuditLog.entity_type == "product",
            AuditLog.action.in_(
                (
                    "inventory.updated",
                    "products.created",
                    "imports.product_applied",
                    "imports.product_rolled_back",
                )
            ),
            AuditLog.before_data["inventory"].is_distinct_from(AuditLog.after_data["inventory"]),
        ]
        total = await self.db.scalar(select(func.count()).select_from(AuditLog).where(*filters))
        rows = (
            await self.db.execute(
                select(AuditLog, User.display_name)
                .outerjoin(User, User.id == AuditLog.actor_user_id)
                .where(*filters)
                .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
                .offset(offset)
                .limit(limit)
            )
        ).all()
        views = []
        for entry, name in rows:
            before = (entry.before_data or {}).get("inventory") or {}
            after = (entry.after_data or {}).get("inventory") or {}
            views.append(
                InventoryHistoryView(
                    id=entry.id,
                    action=entry.action,
                    actor_name=name,
                    created_at=entry.created_at,
                    branch_id=after.get("branch_id") or before.get("branch_id"),
                    before_quantity=before.get("quantity"),
                    after_quantity=after.get("quantity"),
                    before_status=before.get("availability_status"),
                    after_status=after.get("availability_status"),
                )
            )
        return views, total

    async def list_brands(self, actor, offset=0, limit=25, q=""):
        require_reference_read(actor, Permission.BRANDS)
        filters = [Brand.name.icontains(normalize_text(q), autoescape=True)] if q else []
        total = await self.db.scalar(select(func.count()).select_from(Brand).where(*filters))
        rows = (
            await self.db.scalars(
                select(Brand)
                .where(*filters)
                .order_by(Brand.name, Brand.id)
                .offset(offset)
                .limit(limit)
            )
        ).all()
        return [brand_view(row) for row in rows], total

    async def create_brand(self, actor, payload):
        async with self._write(actor, Permission.BRANDS):
            brand = Brand(
                id=uuid.uuid4(),
                name=payload.name,
                normalized_name=normalized_brand(payload.name),
                is_enabled=True,
            )
            self.db.add(brand)
            await self.db.flush()
            await self.db.refresh(brand)
            self._audit(actor, "brands.created", brand, None, pack(brand, BRAND_FIELDS))
            result = brand_view(brand)
        return result

    async def patch_brand(self, actor, brand_id, payload):
        async with self._write(actor, Permission.BRANDS):
            brand = await self.db.get(Brand, brand_id, with_for_update=True, populate_existing=True)
            if brand is None:
                raise CatalogMissing("برند پیدا نشد.")
            before = pack(brand, BRAND_FIELDS)
            self._check_revision(payload.expected_revision, before)
            if "is_enabled" in payload.model_fields_set:
                self._confirmed(payload.confirmed)
            if payload.name is not None:
                brand.name, brand.normalized_name = payload.name, normalized_brand(payload.name)
            if payload.is_enabled is not None:
                brand.is_enabled = payload.is_enabled
            await self.db.flush()
            await self.db.refresh(brand)
            self._audit(actor, "brands.updated", brand, before, pack(brand, BRAND_FIELDS))
            result = brand_view(brand)
        return result

    async def list_categories(self, actor, offset=0, limit=100):
        require_reference_read(actor, Permission.CATEGORIES)
        tree = await self._tree()
        rows = sorted(
            tree.rows.values(), key=lambda row: (row.level, row.sort_order, row.name, str(row.id))
        )
        return [tree.view(row) for row in rows[offset : offset + limit]], len(rows)

    async def create_category(self, actor, payload):
        async with self._write(actor, Permission.CATEGORIES):
            tree = await self._tree(lock=True)
            parent = tree.rows.get(payload.parent_id)
            if payload.parent_id is not None and parent is None:
                raise CatalogInvalid("والد دسته‌بندی پیدا نشد.")
            category = Category(
                id=uuid.uuid4(),
                **payload.model_dump(),
                level=parent.level + 1 if parent else 1,
                normalized_name=category_key((payload.name,))[0],
                is_enabled=True,
            )
            Taxonomy([*tree.rows.values(), category])
            self.db.add(category)
            await self.db.flush()
            tree = await self._tree()
            self._audit(
                actor, "categories.created", category, None, pack(category, CATEGORY_FIELDS)
            )
            result = tree.view(category)
        return result

    async def patch_category(self, actor, category_id, payload):
        async with self._write(actor, Permission.CATEGORIES):
            tree = await self._tree(lock=True)
            category = tree.rows.get(category_id)
            if category is None:
                raise CatalogMissing("دسته پیدا نشد.")
            if tree.view(category).revision != payload.expected_revision:
                raise CatalogConflict("ساختار دسته‌ها تغییر کرده؛ فهرست را بازخوانی کنید.")
            fields = payload.model_dump(
                exclude_unset=True, exclude={"expected_revision", "confirmed"}
            )
            if {"parent_id", "is_enabled"}.intersection(fields):
                self._confirmed(payload.confirmed)
            if "name" in fields:
                fields["normalized_name"] = category_key((fields["name"],))[0]
            planned = tree.move_plan(category_id, fields)
            before = {key: pack(row, CATEGORY_FIELDS) for key, row in tree.rows.items()}
            affected = []
            for key, candidate in planned.items():
                row = tree.rows[key]
                if any(getattr(row, name) != getattr(candidate, name) for name in CATEGORY_FIELDS):
                    for name in CATEGORY_FIELDS:
                        if name not in {"id", "updated_at"}:
                            setattr(row, name, getattr(candidate, name))
                    affected.append(key)
            await self.db.flush()
            after = await self._tree()
            for key in affected:
                self._audit(
                    actor,
                    "categories.updated",
                    after.rows[key],
                    before[key],
                    pack(after.rows[key], CATEGORY_FIELDS),
                )
            result = after.view(after.rows[category_id])
        return result
