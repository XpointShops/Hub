"""Owner-only initial migration into an empty catalog, with full reconciliation.

No DDL, source edits, account creation, external fetch or publication. Draft import,
review and soft-archive rollback are separate explicitly confirmed transactions.
"""

import uuid
from datetime import UTC, datetime

from sqlalchemy import inspect, select
from starlette.concurrency import run_in_threadpool

from app.core.permissions import Permission, require_owner
from app.legacy_migration import stable_id
from app.models import (
    AuditLog,
    Brand,
    Campaign,
    CatalogSnapshot,
    Category,
    ImportBatch,
    InventoryRecord,
    MediaAsset,
    Product,
    ProductMedia,
    ProductPrice,
    ProductTag,
    Tag,
)
from app.services.catalog import CatalogConflict, CatalogService, normalized_brand
from app.services.images import PROCESSING_VERSION
from app.services.imports.preview import category_key
from app.services.imports.service import pack
from app.services.media import known_image, safe_filename
from app.services.migration_bundle import processed_variants
from app.services.snapshot_store import canonical, digest
from app.services.video_media import known_video
from app.video_worker import PROCESSING_VERSION as VIDEO_PROCESSING_VERSION

BUSINESS_MODELS = (
    Brand,
    Category,
    Product,
    ProductPrice,
    InventoryRecord,
    MediaAsset,
    ProductMedia,
    Tag,
    ProductTag,
    Campaign,
)


def media_id(row):
    return uuid.UUID(stable_id("media", row["source_sha256"]))


class LegacyMigrationService:
    def __init__(self, db, bundle, source_store, target_store):
        self.db, self.bundle = db, bundle
        self.source_store, self.target_store = source_store, target_store
        self.catalog = CatalogService(db)

    async def _state(self):
        state = {}
        for model in BUSINESS_MODELS:
            rows = list(
                (
                    await self.db.scalars(
                        select(model).limit(100001).execution_options(populate_existing=True)
                    )
                ).all()
            )
            if len(rows) > 100000:
                raise CatalogConflict("Migration target exceeds its safe bound")
            state[model] = rows
        return state

    @staticmethod
    def _revision(state):
        return digest(
            canonical(
                {
                    model.__tablename__: sorted(
                        [
                            pack(row, tuple(a.key for a in inspect(model).column_attrs))
                            for row in rows
                        ],
                        key=canonical,
                    )
                    for model, rows in state.items()
                }
            )
        )

    async def _batch(self):
        batch = await self.db.get(ImportBatch, self.bundle.batch_id, populate_existing=True)
        if batch is not None and (
            batch.mode != "legacy_migration"
            or batch.file_checksum != self.bundle.plan.source_sha256
            or batch.summary_json.get("plan_sha256") != self.bundle.plan.plan_sha256
            or batch.summary_json.get("media_sha256") != self.bundle.media_sha256
        ):
            raise CatalogConflict("Existing migration batch does not match the approved artifacts")
        return batch

    async def _copy_or_verify_images(self, *, copy):
        images = {}
        for file in self.bundle.files.values():
            if not processed_variants(file) or file["source_sha256"] in images:
                continue
            variants = {}
            for kind in processed_variants(file):
                key = file["storage_keys"][kind]
                # All reads verify content hashes. Writes are immutable and never overwrite a blob.
                content = await run_in_threadpool(
                    self.source_store.read_blob if copy else self.target_store.read_blob, key
                )
                if copy:
                    created = await run_in_threadpool(
                        self.target_store.write_verified_blob, key, content
                    )
                    if created != key:
                        raise CatalogConflict("Processed image differs from approved storage key")
                variants[kind] = {"key": key, "sha256": digest(content), "size_bytes": len(content)}
            images[file["source_sha256"]] = (file, variants)
        return images

    def _audit(self, actor, action, before, after):
        self.db.add(
            AuditLog(
                actor_user_id=actor.id,
                action=action,
                entity_type="legacy_migration",
                entity_id=self.bundle.batch_id,
                before_data=before,
                after_data=after,
            )
        )

    async def apply(self, actor, *, confirmed=False):
        require_owner(actor)
        if confirmed is not True:
            raise CatalogConflict("Explicit owner confirmation is required")
        async with self.catalog._write(actor, Permission.PRODUCTS):
            require_owner(actor)  # Rechecked after actor refresh and shared advisory lock.
            batch = await self._batch()
            state = await self._state()
            if batch is not None:
                if batch.status != "applied" or batch.summary_json.get(
                    "state_revision"
                ) != self._revision(state):
                    raise CatalogConflict(
                        "Migration was rolled back or the target has subsequently changed"
                    )
                report = await self._reconcile(state, batch)
                if not report["matched"]:
                    raise CatalogConflict("Existing migration no longer reconciles")
                return {**report, "already_applied": True}
            if (
                any(state.values())
                or await self.db.scalar(select(CatalogSnapshot.id).limit(1)) is not None
            ):
                raise CatalogConflict(
                    "Initial migration requires an empty business catalog; nothing was overwritten"
                )
            plan, now = self.bundle.plan, datetime.now(UTC)
            images = await self._copy_or_verify_images(copy=True)
            batch = ImportBatch(
                id=self.bundle.batch_id,
                mode="legacy_migration",
                status="applied",
                original_filename="approved-legacy-plan.json",
                file_checksum=plan.source_sha256,
                currency_unit=plan.currency,
                created_by_id=actor.id,
                applied_at=now,
                scope_json={"kind": "initial_empty_catalog"},
                mapping_json={},
                summary_json={
                    "plan_sha256": plan.plan_sha256,
                    "media_sha256": self.bundle.media_sha256,
                    "phase": "draft",
                    "expected": self.bundle.expected_counts(),
                },
            )
            self.db.add(batch)
            self.db.add_all(
                [
                    Brand(
                        id=b.id,
                        name=b.name,
                        normalized_name=normalized_brand(b.name),
                        is_enabled=True,
                    )
                    for b in plan.brands
                ]
            )
            await self.db.flush()  # Batch and brands before dependent products.
            for level in (1, 2, 3):
                self.db.add_all(
                    [
                        Category(
                            id=c.id,
                            name=c.name,
                            normalized_name=category_key((c.name,))[0],
                            parent_id=c.parent_id,
                            slug="legacy-" + c.id.hex,
                            level=c.level,
                            sort_order=order,
                            is_enabled=True,
                        )
                        for order, c in enumerate(plan.categories)
                        if c.level == level
                    ]
                )
                await self.db.flush()  # Each parent level precedes its FK children.
            for checksum, (file, variants) in images.items():
                self.db.add(
                    MediaAsset(
                        id=media_id(file),
                        storage_key=variants["main"]["key"],
                        original_name=safe_filename(file["original_name"]),
                        content_type="image/webp" if file["kind"] == "image" else "video/mp4",
                        size_bytes=variants["main"]["size_bytes"],
                        width=file["width"],
                        height=file["height"],
                        checksum_sha256=checksum,
                        metadata_json={
                            "kind": file["kind"],
                            "format_version": 1,
                            "archived": False,
                            "processing_version": PROCESSING_VERSION
                            if file["kind"] == "image"
                            else VIDEO_PROCESSING_VERSION,
                            "variants": variants,
                            **(
                                {}
                                if file["kind"] == "image"
                                else {
                                    "duration_ms": file["duration_ms"],
                                    "has_audio": file["has_audio"],
                                    "source_type": file["source_content_type"],
                                    "poster_width": file["poster_width"],
                                    "poster_height": file["poster_height"],
                                }
                            ),
                        },
                    )
                )
            tags = sorted({tag for p in plan.products for tag in p.tags})
            self.db.add_all([Tag(id=uuid.UUID(stable_id("tag", tag)), name=tag) for tag in tags])
            pending = {}
            for task in self.bundle.pending:
                pending.setdefault(task["sku"], []).append(task["source_file_id"])
            self.db.add_all(
                [
                    Product(
                        id=p.id,
                        sku=p.sku,
                        name=p.name,
                        brand_id=p.brand_id,
                        category_id=p.category_id,
                        description=p.description,
                        specifications={},
                        availability_status=p.availability_status,
                        visibility_override="inherit",
                        is_draft=True,
                        last_import_batch_id=batch.id,
                        source_data={
                            "legacy_plan_sha256": plan.plan_sha256,
                            "source_row": p.source_row,
                            "desired_public_visible": p.desired_public_visible,
                            "pending_media": pending.get(p.sku, []),
                        },
                    )
                    for p in plan.products
                ]
            )
            await (
                self.db.flush()
            )  # Explicitly prevent the original product/inventory FK ordering bug.
            for p in plan.products:
                self.db.add(
                    InventoryRecord(
                        id=uuid.uuid4(),
                        product_id=p.id,
                        branch_id=None,
                        quantity=p.hq_quantity,
                        availability_status=p.availability_status,
                        manual_override=True,
                        import_batch_id=batch.id,
                    )
                )
                if p.price_rial is not None:
                    amount = int(p.price_rial)
                    self.db.add(
                        ProductPrice(
                            id=uuid.uuid4(),
                            product_id=p.id,
                            amount_rial=amount,
                            source="legacy_migration",
                            source_amount=amount // (10 if plan.currency == "toman" else 1),
                            source_currency=plan.currency,
                            business_date=p.price_business_date,
                            valid_from=now,
                            import_batch_id=batch.id,
                        )
                    )
                self.db.add_all(
                    [
                        ProductTag(product_id=p.id, tag_id=uuid.UUID(stable_id("tag", tag)))
                        for tag in p.tags
                    ]
                )
            self.db.add_all(
                [
                    ProductMedia(
                        product_id=p.id, media_id=media_id(file), role=role, sort_order=order
                    )
                    for p, file, role, order in self.bundle.links
                ]
            )
            await self.db.flush()
            state = await self._state()
            report = await self._reconcile(state, batch)
            if not report["matched"]:
                raise CatalogConflict(
                    "Migration did not reconcile; its entire SQL transaction was rolled back"
                )
            batch.summary_json = {**batch.summary_json, "state_revision": report["state_revision"]}
            self._audit(actor, "migration.applied_as_drafts", None, report)
        return {**report, "already_applied": False}

    async def _reconcile(self, state, batch):
        b, errors = self.bundle, []

        def mismatch(code, identity=None):
            if len(errors) < 500:
                errors.append({"code": code, "identity": str(identity) if identity else None})

        products = {row.id: row for row in state[Product]}
        prices = {row.product_id: row for row in state[ProductPrice] if row.valid_to is None}
        inventories = {
            row.product_id: row for row in state[InventoryRecord] if row.branch_id is None
        }
        expected = b.expected_counts()
        actual = {
            "products": len(products),
            "brands": len(state[Brand]),
            "categories": len(state[Category]),
            "prices": len(state[ProductPrice]),
            "inventory": len(state[InventoryRecord]),
            "images": sum(known_image(row) for row in state[MediaAsset]),
            "image_links": sum(row.role in {"primary", "gallery"} for row in state[ProductMedia]),
            "tags": len(state[Tag]),
            "tag_links": len(state[ProductTag]),
            "pending_media": len(b.pending),
        }
        if "videos" in expected:
            actual.update(
                videos=sum(known_video(row) for row in state[MediaAsset]),
                video_links=sum(row.role == "video" for row in state[ProductMedia]),
            )
        if len(state[MediaAsset]) != actual["images"] + actual.get("videos", 0):
            mismatch("unknown_media")
        if actual != expected or state[Campaign]:
            mismatch("entity_counts")
        phase = batch.summary_json["phase"]
        for p in b.plan.products:
            product, inventory, price = products.get(p.id), inventories.get(p.id), prices.get(p.id)
            if product is None:
                mismatch("missing_product", p.sku)
                continue
            fields = (
                "sku",
                "name",
                "brand_id",
                "category_id",
                "description",
                "availability_status",
            )
            if (
                any(getattr(product, key) != getattr(p, key) for key in fields)
                or product.last_import_batch_id != batch.id
                or product.visibility_override != "inherit"
                or product.source_data.get("legacy_plan_sha256") != b.plan.plan_sha256
            ):
                mismatch("product_fields", p.sku)
            if product.is_draft != (phase != "reviewed") or (product.archived_at is not None) != (
                phase == "archived"
            ):
                mismatch("review_or_archive_state", p.sku)
            if (
                inventory is None
                or inventory.quantity != p.hq_quantity
                or inventory.availability_status != p.availability_status
                or inventory.import_batch_id != batch.id
            ):
                mismatch("independent_headquarters_inventory", p.sku)
            if (p.price_rial is None and price is not None) or (
                p.price_rial is not None
                and (
                    price is None
                    or price.amount_rial != int(p.price_rial)
                    or price.business_date != p.price_business_date
                    or price.source_currency != b.plan.currency
                    or price.import_batch_id != batch.id
                )
            ):
                mismatch("exact_price_and_date", p.sku)
        brand_rows = {r.id: r for r in state[Brand]}
        for row in b.plan.brands:
            current = brand_rows.get(row.id)
            if (
                current is None
                or current.name != row.name
                or current.normalized_name != normalized_brand(row.name)
                or not current.is_enabled
            ):
                mismatch("brand", row.id)
        categories = {r.id: r for r in state[Category]}
        for order, row in enumerate(b.plan.categories):
            current = categories.get(row.id)
            if (
                current is None
                or any(
                    getattr(current, key) != getattr(row, key)
                    for key in ("name", "parent_id", "level")
                )
                or current.sort_order != order
                or not current.is_enabled
            ):
                mismatch("category_parent_order", row.id)
        wanted_links = {(p.id, media_id(f), role, order) for p, f, role, order in b.links}
        if {
            (r.product_id, r.media_id, r.role, r.sort_order) for r in state[ProductMedia]
        } != wanted_links:
            mismatch("gallery_primary_order")
        if {(r.product_id, r.tag_id) for r in state[ProductTag]} != {
            (p.id, uuid.UUID(stable_id("tag", tag))) for p in b.plan.products for tag in p.tags
        } or {(r.id, r.name) for r in state[Tag]} != {
            (uuid.UUID(stable_id("tag", tag)), tag) for p in b.plan.products for tag in p.tags
        }:
            mismatch("product_tags")
        image_files = {f["source_sha256"]: f for f in b.files.values() if processed_variants(f)}
        for asset in state[MediaAsset]:
            file = image_files.get(asset.checksum_sha256)
            if (
                file is None
                or not (known_image(asset) if file["kind"] == "image" else known_video(asset))
                or asset.metadata_json["archived"]
                or asset.id != media_id(file)
                or asset.storage_key != file["storage_keys"]["main"]
                or asset.width != file["width"]
                or asset.height != file["height"]
            ):
                mismatch("processed_media", asset.id)
            elif file["kind"] == "video" and any(
                asset.metadata_json.get(field) != file[field]
                for field in ("duration_ms", "has_audio", "poster_width", "poster_height")
            ):
                mismatch("processed_video_metadata", asset.id)
        await self._copy_or_verify_images(copy=False)
        revision = self._revision(state)
        baseline = batch.summary_json.get("state_revision")
        if baseline is not None and baseline != revision:
            mismatch("target_modified_after_migration")
        return {
            "batch_id": str(batch.id),
            "plan_sha256": b.plan.plan_sha256,
            "state_revision": revision,
            "phase": phase,
            "expected": expected,
            "actual": actual,
            "matched": not errors,
            "mismatches": errors,
            "pending_public_media": sum(t["required_for_public_product"] for t in b.pending),
            "ready_for_review": not errors
            and not any(t["required_for_public_product"] for t in b.pending),
            "published": False,
        }

    async def reconcile(self, actor):
        require_owner(actor)
        async with self.catalog._write(actor, Permission.PRODUCTS):
            require_owner(actor)
            batch = await self._batch()
            if batch is None:
                raise CatalogConflict("Migration has not been applied")
            return await self._reconcile(await self._state(), batch)

    async def transition(self, actor, *, action, expected_revision, confirmed=False):
        require_owner(actor)
        if confirmed is not True or action not in {"review", "rollback"}:
            raise CatalogConflict("Explicit review or rollback confirmation is required")
        async with self.catalog._write(actor, Permission.PRODUCTS):
            require_owner(actor)
            batch = await self._batch()
            state = await self._state()
            if batch is None or batch.status != "applied":
                raise CatalogConflict("No applied migration is available")
            before = await self._reconcile(state, batch)
            if not before["matched"] or before["state_revision"] != expected_revision:
                raise CatalogConflict(
                    "Target changed after reconciliation; no newer edit was overwritten"
                )
            if action == "review" and not before["ready_for_review"]:
                raise CatalogConflict("Public media is unresolved; drafts cannot be promoted")
            if (
                await self.db.scalar(
                    select(CatalogSnapshot.id)
                    .where(CatalogSnapshot.published_at.is_not(None))
                    .limit(1)
                )
                is not None
            ):
                raise CatalogConflict(
                    "A published version exists; use the publication workflow "
                    "before migration rollback"
                )
            now = datetime.now(UTC)
            for product in state[Product]:
                product.is_draft = action == "rollback"
                product.archived_at = now if action == "rollback" else None
                product.updated_at = now
            phase = "reviewed" if action == "review" else "archived"
            if action == "rollback":
                batch.status, batch.rolled_back_at = "rolled_back", now
            batch.summary_json = {**batch.summary_json, "phase": phase}
            batch.summary_json = {
                k: v for k, v in batch.summary_json.items() if k != "state_revision"
            }
            await self.db.flush()
            after = await self._reconcile(await self._state(), batch)
            if not after["matched"]:
                raise CatalogConflict("Transition failed reconciliation; transaction rolled back")
            batch.summary_json = {**batch.summary_json, "state_revision": after["state_revision"]}
            self._audit(actor, "migration." + action, before, after)
        return after
