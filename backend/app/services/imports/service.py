"""Database-backed import staging, atomic apply and conflict-aware rollback.

No method publishes the public catalog or writes to the legacy Google spreadsheet.
"""

import hashlib
import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime
from pathlib import PurePath
from zoneinfo import ZoneInfo

from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.core.permissions import require_import
from app.models import (
    AuditLog,
    Branch,
    Brand,
    Category,
    ImportBatch,
    ImportRow,
    InventoryRecord,
    Product,
    ProductPrice,
    User,
)
from app.services.imports.normalization import (
    ImportValueError,
    normalize_header,
    normalize_sku,
    normalize_text,
)
from app.services.imports.preview import (
    ImportMode,
    ImportOptions,
    ProductState,
    build_preview,
    category_key,
)
from app.services.imports.reader import MAX_UPLOAD_BYTES, SourceTable, read_table
from app.services.imports.state import (
    ImportConflict,
    fingerprint,
    json_safe,
    require_unchanged,
    validate_price_date,
)

PRODUCT_FIELDS = (
    "id",
    "sku",
    "name",
    "brand_id",
    "category_id",
    "description",
    "specifications",
    "availability_status",
    "visibility_override",
    "is_draft",
    "archived_at",
    "last_import_batch_id",
    "source_data",
    "updated_at",
)
PRICE_FIELDS = (
    "id",
    "amount_rial",
    "source",
    "source_amount",
    "source_currency",
    "business_date",
    "valid_from",
)
INVENTORY_FIELDS = (
    "id",
    "branch_id",
    "quantity",
    "availability_status",
    "manual_override",
    "import_batch_id",
    "updated_at",
)


def pack(entity, fields):
    return (
        json_safe({name: getattr(entity, name) for name in fields}) if entity is not None else None
    )


@dataclass
class LoadedCatalog:
    products: dict
    prices: dict
    inventory: dict
    paths: dict
    taxonomy_digest: str
    branch_id: uuid.UUID | None

    def snapshot(self, sku: str) -> dict | None:
        product = self.products.get(sku)
        if product is None:
            return None
        return {
            "product": pack(product, PRODUCT_FIELDS),
            "price": pack(self.prices.get(product.id), PRICE_FIELDS),
            "inventory": pack(self.inventory.get(product.id), INVENTORY_FIELDS),
        }

    def states(self) -> dict[str, ProductState]:
        inverse = {value: key for key, value in self.paths.items()}
        states = {}
        for sku, product in self.products.items():
            inventory = self.inventory.get(product.id)
            price = self.prices.get(product.id)
            branch_status = inventory.availability_status if inventory else "ناموجود"
            states[sku] = ProductState(
                sku=sku,
                name=product.name,
                price_rial=price.amount_rial if price else None,
                quantity=inventory.quantity if inventory else None,
                availability=branch_status if self.branch_id else product.availability_status,
                visibility_override="inherit" if self.branch_id else product.visibility_override,
                category_path=inverse.get(product.category_id, ()),
                archived=product.archived_at is not None,
            )
        return states


class ImportService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def get_batch(self, batch_id: uuid.UUID) -> ImportBatch:
        batch = await self.db.get(ImportBatch, batch_id)
        if batch is None:
            raise ImportValueError("missing_batch", "این فایل وارداتی پیدا نشد.")
        return batch

    async def list_batches(
        self, offset: int = 0, limit: int = 25, *, actor_id: uuid.UUID | None = None
    ) -> tuple[list[ImportBatch], int]:
        filters = [ImportBatch.created_by_id == actor_id] if actor_id else []
        total = await self.db.scalar(select(func.count()).select_from(ImportBatch).where(*filters))
        batches = list(
            (
                await self.db.execute(
                    select(ImportBatch)
                    .where(*filters)
                    .order_by(ImportBatch.created_at.desc(), ImportBatch.id.desc())
                    .offset(offset)
                    .limit(limit)
                )
            ).scalars()
        )
        return batches, total

    async def list_rows(self, batch_id: uuid.UUID, offset: int = 0, limit: int = 100):
        return list(
            (
                await self.db.execute(
                    select(ImportRow)
                    .where(ImportRow.batch_id == batch_id)
                    .order_by(ImportRow.row_number)
                    .offset(offset)
                    .limit(limit)
                )
            ).scalars()
        )

    async def source(self, batch_id: uuid.UUID) -> bytes:
        await self.get_batch(batch_id)
        content = await self.db.scalar(
            select(ImportBatch.source_bytes).where(ImportBatch.id == batch_id)
        )
        if content is None:
            raise ImportValueError("missing_source", "فایل اصلی این ورود در دسترس نیست.")
        return content

    async def _load(
        self, skus: set[str], branch_id: uuid.UUID | None, *, lock: bool = False
    ) -> LoadedCatalog:
        if branch_id is not None:
            branch = await self.db.get(Branch, branch_id)
            if branch is None or not branch.is_enabled:
                raise ImportValueError("invalid_branch", "شعبه انتخاب‌شده معتبر یا فعال نیست.")
        query = select(Product).where(Product.sku.in_(sorted(skus))).order_by(Product.sku)
        if lock:
            query = query.with_for_update()
        products = {
            p.sku: p
            for p in (
                await self.db.execute(query.execution_options(populate_existing=True))
            ).scalars()
        }
        ids = [p.id for p in products.values()]
        prices = {
            p.product_id: p
            for p in (
                await self.db.execute(
                    select(ProductPrice)
                    .where(ProductPrice.product_id.in_(ids), ProductPrice.valid_to.is_(None))
                    .execution_options(populate_existing=True)
                )
            ).scalars()
        }
        inventory = {
            item.product_id: item
            for item in (
                await self.db.execute(
                    select(InventoryRecord)
                    .where(
                        InventoryRecord.product_id.in_(ids), InventoryRecord.branch_id == branch_id
                    )
                    .execution_options(populate_existing=True)
                )
            ).scalars()
        }
        categories = list((await self.db.execute(select(Category).order_by(Category.id))).scalars())
        by_id = {item.id: item for item in categories}
        paths = {}
        normalized_paths = set()
        for item in categories:
            chain, visited, cursor = [], set(), item
            while cursor is not None:
                if cursor.id in visited or len(chain) >= 3:
                    raise ImportConflict("ساختار دسته‌بندی چرخه یا بیش از سه سطح دارد.")
                visited.add(cursor.id)
                chain.append(cursor)
                cursor = by_id.get(cursor.parent_id)
            chain.reverse()
            if len(chain) != item.level or any(c.level != i + 1 for i, c in enumerate(chain)):
                raise ImportConflict("رابطه سطح و والد دسته‌بندی معتبر نیست.")
            if all(c.is_enabled for c in chain):
                path = tuple(c.name for c in chain)
                key = category_key(path)
                if key in normalized_paths:
                    raise ImportConflict("نام دسته‌بندی‌ها پس از یکسان‌سازی مبهم است.")
                normalized_paths.add(key)
                paths[path] = item.id
        taxonomy_digest = fingerprint(
            [
                {
                    "id": str(c.id),
                    "parent": str(c.parent_id),
                    "name": c.name,
                    "enabled": c.is_enabled,
                    "updated": str(c.updated_at),
                }
                for c in categories
            ]
        )
        return LoadedCatalog(products, prices, inventory, paths, taxonomy_digest, branch_id)

    async def stage(
        self,
        content: bytes,
        filename: str,
        options: ImportOptions,
        actor: User,
        *,
        sheet_name: str | None = None,
        price_date: date | None = None,
        branch_id: uuid.UUID | None = None,
        template_reference: dict[str, str] | None = None,
    ) -> ImportBatch:
        if not actor.is_active:
            raise PermissionError("حساب مدیریت فعال نیست.")
        require_import(actor, options.mode, options.inventory_policy)
        # XLSX decompression/XML parsing must not block other API requests.
        table = await run_in_threadpool(read_table, content, filename, sheet_name)
        extra = {"template_reference": template_reference} if template_reference is not None else {}
        return await self.stage_table(
            table,
            content,
            filename,
            options,
            actor,
            price_date=price_date,
            branch_id=branch_id,
            **extra,
        )

    async def stage_table(
        self,
        table: SourceTable,
        content: bytes,
        filename: str,
        options: ImportOptions,
        actor: User,
        *,
        price_date: date | None = None,
        branch_id: uuid.UUID | None = None,
        template_reference: dict[str, str] | None = None,
    ) -> ImportBatch:
        if not actor.is_active:
            raise PermissionError("حساب مدیریت فعال نیست.")
        require_import(actor, options.mode, options.inventory_policy)
        if len(content) > MAX_UPLOAD_BYTES:
            raise ImportValueError("file_too_large", "حداکثر حجم فایل ۱۰ مگابایت است.")
        sku_header = normalize_header(options.mapping.get("sku", ""))
        if sku_header not in table.headers:
            raise ImportValueError("missing_mapping", "نگاشت کد محصول لازم است.")
        if branch_id is not None and options.mode not in {
            ImportMode.INVENTORY,
            ImportMode.COMBINED,
        }:
            raise ImportValueError(
                "invalid_scope", "انتخاب شعبه فقط برای موجودی یا حالت ترکیبی مجاز است."
            )
        today = datetime.now(ZoneInfo("Asia/Tehran")).date()
        price_mode = options.mode in {ImportMode.PRICES, ImportMode.COMBINED}
        if price_mode:
            validate_price_date(price_date, None, today)
        skus = set(options.snapshot_scope_skus)
        for row in table.rows:
            try:
                skus.add(normalize_sku(row.values[sku_header]))
            except ImportValueError:
                pass  # build_preview retains the original row and its error.
        try:
            loaded = await self._load(skus, branch_id)
            preview = await run_in_threadpool(
                build_preview,
                table,
                options,
                loaded.states(),
                tuple(loaded.paths),
                authorized_snapshot=True,
            )
            if price_mode:
                for row in preview.rows:
                    if row.action not in {"update", "unchanged"} or row.row_number is None:
                        continue
                    product = loaded.products.get(row.sku)
                    current = loaded.prices.get(product.id) if product else None
                    try:
                        validate_price_date(
                            price_date, current.business_date if current else None, today
                        )
                        # An unchanged amount on a newer business date is still a new daily quote.
                        # Otherwise an older file could incorrectly replace it later.
                        if current and (
                            current.business_date is None or price_date > current.business_date
                        ):
                            row.changes.setdefault("price_rial", current.amount_rial)
                            row.action = "update"
                    except ImportConflict as exc:
                        row.action, row.changes = "error", {}
                        row.errors.append({"code": "stale_price_date", "message": str(exc)})
            scope = {
                "branch_id": str(branch_id) if branch_id else None,
                "price_date": price_date.isoformat() if price_date else None,
                "inventory_policy": options.inventory_policy,
                "snapshot_scope_skus": sorted(options.snapshot_scope_skus),
                "snapshot_confirmed": options.snapshot_confirmed,
                "taxonomy_digest": loaded.taxonomy_digest,
            }
            if template_reference is not None:
                # Internal provenance only; templates never replace frozen batch options at apply.
                if set(template_reference) != {"id", "revision"}:
                    raise ImportValueError("invalid_template", "مرجع قالب معتبر نیست.")
                uuid.UUID(template_reference["id"])
                revision = template_reference["revision"]
                if len(revision) != 64 or any(char not in "0123456789abcdef" for char in revision):
                    raise ImportValueError("invalid_template", "نسخه مرجع قالب معتبر نیست.")
                scope["template_reference"] = dict(template_reference)
            batch = ImportBatch(
                id=uuid.uuid4(),
                mode=options.mode,
                status="previewed",
                original_filename=PurePath(filename.replace("\\", "/")).name[:255],
                source_bytes=content,
                file_checksum=hashlib.sha256(content).hexdigest(),
                currency_unit=options.currency,
                scope_json=json_safe(scope),
                mapping_json=options.mapping,
                created_by_id=actor.id,
            )
            self.db.add(batch)
            await self.db.flush()
            by_number = {row.number: row.values for row in table.rows}
            staged = []
            for ordinal, result in enumerate(preview.rows, start=1):
                staged.append(
                    ImportRow(
                        id=uuid.uuid4(),
                        batch_id=batch.id,
                        row_number=ordinal,
                        sku=result.sku,
                        action=result.action,
                        raw_data=json_safe(
                            by_number.get(result.row_number, {"snapshot_absent": True})
                        ),
                        normalized_data=json_safe(
                            {
                                "source_row": result.row_number,
                                "changes": result.changes,
                                "warnings": result.warnings,
                                "category_suggestions": result.category_suggestions,
                            }
                        ),
                        errors=result.errors,
                        before_data=loaded.snapshot(result.sku),
                    )
                )
            digest = fingerprint(
                {
                    "scope": scope,
                    "rows": [
                        {
                            "sku": r.sku,
                            "action": r.action,
                            "changes": r.normalized_data,
                            "before": r.before_data,
                            "errors": r.errors,
                        }
                        for r in staged
                    ],
                }
            )
            batch.summary_json = {**preview.summary, "preview_digest": digest}
            self.db.add_all(staged)
            self.db.add(
                AuditLog(
                    actor_user_id=actor.id,
                    action="imports.preview",
                    entity_type="import_batch",
                    entity_id=batch.id,
                    after_data=batch.summary_json,
                )
            )
            await self.db.commit()
            return batch
        except Exception:
            await self.db.rollback()
            raise

    async def _locked_batch(self, batch_id: uuid.UUID) -> tuple[ImportBatch, list[ImportRow]]:
        # Serialize imports across the three administrators; public reads do not wait.
        acquired = await self.db.scalar(text("SELECT pg_try_advisory_xact_lock(1481658452)"))
        if not acquired:
            raise ImportConflict("فایل دیگری در حال اعمال یا برگشت است؛ کمی بعد دوباره تلاش کنید.")
        batch = (
            await self.db.execute(
                select(ImportBatch)
                .where(ImportBatch.id == batch_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if batch is None:
            raise ImportValueError("missing_batch", "این فایل وارداتی پیدا نشد.")
        rows = list(
            (
                await self.db.execute(
                    select(ImportRow)
                    .where(ImportRow.batch_id == batch_id)
                    .order_by(ImportRow.row_number)
                    .execution_options(populate_existing=True)
                )
            ).scalars()
        )
        return batch, rows

    async def apply(
        self,
        batch_id: uuid.UUID,
        actor: User,
        expected_digest: str,
        *,
        confirmed: bool,
        snapshot_confirmed: bool = False,
    ) -> ImportBatch:
        if not actor.is_active or not confirmed:
            raise PermissionError("ورود فعال و تأیید پیش‌نمایش لازم است.")
        try:
            batch, rows = await self._locked_batch(batch_id)
            await self.db.refresh(
                actor,
                attribute_names=["is_active", "is_owner", "permissions"],
                with_for_update=True,
            )
            require_import(actor, batch.mode, batch.scope_json.get("inventory_policy"))
            if actor.is_owner is not True and batch.created_by_id != actor.id:
                raise PermissionError("فقط مدیرکل می‌تواند ورود فایل شخص دیگری را اعمال کند.")
            if expected_digest != batch.summary_json.get("preview_digest"):
                raise ImportConflict("پیش‌نمایش تأییدشده با این فایل یکسان نیست.")
            if batch.status == "applied":
                await self.db.commit()
                return batch  # Idempotent retry must not duplicate history or mutations.
            if batch.status != "previewed" or any(row.action == "error" for row in rows):
                raise ImportConflict("فایل دارای خطا یا وضعیت نامعتبر است و قابل اعمال نیست.")
            if (
                batch.scope_json.get("inventory_policy") == "complete_snapshot"
                and not snapshot_confirmed
            ):
                raise PermissionError("جایگزینی کامل موجودی به تأیید روشن محدوده نیاز دارد.")
            branch_id = (
                uuid.UUID(batch.scope_json["branch_id"])
                if batch.scope_json.get("branch_id")
                else None
            )
            loaded = await self._load({row.sku for row in rows if row.sku}, branch_id, lock=True)
            if (
                batch.mode in {"add", "categories"}
                and loaded.taxonomy_digest != batch.scope_json["taxonomy_digest"]
            ):
                raise ImportConflict("دسته‌بندی‌ها تغییر کرده‌اند؛ پیش‌نمایش تازه بگیرید.")
            changed = [row for row in rows if row.action in {"add", "update"}]
            for row in changed:
                require_unchanged(row.before_data, loaded.snapshot(row.sku))
            now = datetime.now(UTC)
            # Close existing active prices before inserting new ones (partial unique index).
            for row in changed:
                product = loaded.products.get(row.sku)
                old_price = loaded.prices.get(product.id) if product else None
                if "price_rial" in row.normalized_data["changes"] and old_price:
                    old_price.valid_to = now
            await self.db.flush()
            brands = {
                item.normalized_name: item
                for item in (await self.db.execute(select(Brand))).scalars()
            }
            new_products = []
            new_brands = False
            for row in changed:
                if row.action != "add":
                    continue
                changes = row.normalized_data["changes"]
                brand_id = None
                if changes.get("brand"):
                    key = (
                        normalize_text(changes["brand"])
                        .replace("ي", "ی")
                        .replace("ك", "ک")
                        .casefold()
                    )
                    if key not in brands:
                        brands[key] = Brand(
                            id=uuid.uuid4(), name=changes["brand"], normalized_name=key
                        )
                        self.db.add(brands[key])
                        new_brands = True
                    brand_id = brands[key].id
                new_products.append(
                    Product(
                        id=uuid.uuid4(),
                        sku=row.sku,
                        name=changes["name"],
                        brand_id=brand_id,
                        description=changes.get("description"),
                        is_draft=True,
                        availability_status="عدم نمایش",
                        visibility_override="hidden",
                        source_data=row.raw_data,
                    )
                )
            # Scalar FKs alone do not establish ORM relationship dependency edges.
            # Flush parent tables in batches before queuing children, all within
            # this same transaction: a flush is not a commit.
            if new_brands:
                await self.db.flush()
            for product in new_products:
                self.db.add(product)
            if new_products:
                await self.db.flush()
                loaded.products.update({product.sku: product for product in new_products})
            for row in changed:
                changes = row.normalized_data["changes"]
                product = loaded.products[row.sku]
                if "category_path" in changes:
                    product.category_id = loaded.paths[tuple(changes["category_path"])]
                if "price_rial" in changes:
                    self.db.add(
                        ProductPrice(
                            id=uuid.uuid4(),
                            product_id=product.id,
                            amount_rial=changes["price_rial"],
                            source="daily_import",
                            source_amount=changes["price_rial"]
                            // (10 if batch.currency_unit == "toman" else 1),
                            source_currency=batch.currency_unit,
                            business_date=date.fromisoformat(batch.scope_json["price_date"]),
                            valid_from=now,
                            import_batch_id=batch.id,
                        )
                    )
                if "quantity" in changes or "availability" in changes:
                    record = loaded.inventory.get(product.id)
                    if record is None:
                        record = InventoryRecord(
                            id=uuid.uuid4(),
                            product_id=product.id,
                            branch_id=branch_id,
                            availability_status=product.availability_status,
                        )
                        self.db.add(record)
                    if "quantity" in changes:
                        record.quantity = changes["quantity"]
                    if "availability" in changes:
                        record.availability_status = changes["availability"]
                        if branch_id is None:
                            product.availability_status = changes["availability"]
                    record.import_batch_id = batch.id
                product.last_import_batch_id = batch.id
                row.applied_at = now
            await self.db.flush()
            after = await self._load({row.sku for row in changed}, branch_id)
            for row in changed:
                row.after_data = after.snapshot(row.sku)
                self.db.add(
                    AuditLog(
                        actor_user_id=actor.id,
                        action="imports.product_applied",
                        entity_type="product",
                        entity_id=after.products[row.sku].id,
                        before_data=row.before_data,
                        after_data=row.after_data,
                    )
                )
            batch.status, batch.applied_at = "applied", now
            self.db.add(
                AuditLog(
                    actor_user_id=actor.id,
                    action="imports.applied",
                    entity_type="import_batch",
                    entity_id=batch.id,
                    after_data=batch.summary_json,
                )
            )
            await self.db.commit()
            return batch
        except Exception:
            await self.db.rollback()
            raise

    async def rollback(self, batch_id: uuid.UUID, actor: User, *, confirmed: bool) -> ImportBatch:
        if not actor.is_active or not confirmed:
            raise PermissionError("ورود فعال و تأیید برگشت لازم است.")
        try:
            batch, rows = await self._locked_batch(batch_id)
            await self.db.refresh(
                actor,
                attribute_names=["is_active", "is_owner", "permissions"],
                with_for_update=True,
            )
            require_import(actor, batch.mode, batch.scope_json.get("inventory_policy"))
            if actor.is_owner is not True and batch.created_by_id != actor.id:
                raise PermissionError("فقط مدیرکل می‌تواند ورود فایل شخص دیگری را برگشت دهد.")
            if batch.status == "rolled_back":
                await self.db.commit()
                return batch
            if batch.status != "applied":
                raise ImportConflict("فقط فایل اعمال‌شده قابل برگشت است.")
            changed = [row for row in rows if row.applied_at is not None]
            branch_id = (
                uuid.UUID(batch.scope_json["branch_id"])
                if batch.scope_json.get("branch_id")
                else None
            )
            loaded = await self._load({row.sku for row in changed}, branch_id, lock=True)
            for row in changed:
                require_unchanged(row.after_data, loaded.snapshot(row.sku))
            now = datetime.now(UTC)
            for row in changed:
                if "price_rial" in row.normalized_data["changes"]:
                    active = loaded.prices.get(loaded.products[row.sku].id)
                    if active:
                        active.valid_to = now
            await self.db.flush()
            for row in changed:
                product = loaded.products[row.sku]
                before = row.before_data
                if before is None:
                    # Keep the SKU and original product permanently; never hard-delete new rows.
                    product.archived_at, product.is_draft = now, True
                    product.availability_status, product.visibility_override = "عدم نمایش", "hidden"
                else:
                    for name, value in before["product"].items():
                        if name in {"id", "sku", "updated_at"}:
                            continue
                        if name.endswith("_id") and value is not None:
                            value = uuid.UUID(value)
                        if name == "archived_at" and value:
                            value = datetime.fromisoformat(value)
                        setattr(product, name, value)
                    if "price_rial" in row.normalized_data["changes"] and before["price"]:
                        old = before["price"]
                        self.db.add(
                            ProductPrice(
                                id=uuid.uuid4(),
                                product_id=product.id,
                                amount_rial=old["amount_rial"],
                                source=f"rollback:{batch.id}",
                                source_currency=old["source_currency"],
                                source_amount=old["source_amount"],
                                business_date=date.fromisoformat(old["business_date"])
                                if old["business_date"]
                                else None,
                                valid_from=now,
                                import_batch_id=batch.id,
                            )
                        )
                    record = loaded.inventory.get(product.id)
                    if record and before["inventory"] is None:
                        await self.db.delete(record)
                    elif record and before["inventory"]:
                        for name in (
                            "quantity",
                            "availability_status",
                            "manual_override",
                            "import_batch_id",
                        ):
                            value = before["inventory"][name]
                            setattr(
                                record,
                                name,
                                uuid.UUID(value) if name.endswith("_id") and value else value,
                            )
            await self.db.flush()
            restored = await self._load({row.sku for row in changed}, branch_id)
            for row in changed:
                self.db.add(
                    AuditLog(
                        actor_user_id=actor.id,
                        action="imports.product_rolled_back",
                        entity_type="product",
                        entity_id=restored.products[row.sku].id,
                        before_data=row.after_data,
                        after_data=restored.snapshot(row.sku),
                    )
                )
            batch.status, batch.rolled_back_at = "rolled_back", now
            self.db.add(
                AuditLog(
                    actor_user_id=actor.id,
                    action="imports.rolled_back",
                    entity_type="import_batch",
                    entity_id=batch.id,
                )
            )
            await self.db.commit()
            return batch
        except Exception:
            await self.db.rollback()
            raise
