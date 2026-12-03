"""Private sanitized images and atomic product galleries; never publishes an asset."""

import unicodedata
import uuid
from datetime import UTC, datetime
from pathlib import Path, PureWindowsPath

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.core.permissions import Permission, effective_permissions, require_permission
from app.models import AuditLog, Campaign, Category, MediaAsset, Product, ProductMedia
from app.schemas.media import GalleryImage, GalleryView, MediaView
from app.services.catalog import (
    CatalogConflict,
    CatalogMissing,
    CatalogService,
    Taxonomy,
    require_catalog_read,
)
from app.services.images import PROCESSING_VERSION, prepare_image
from app.services.imports.service import pack
from app.services.imports.state import fingerprint
from app.services.media_store import KEY, MediaStoreUnavailable, PrivateMediaStore

MEDIA_FIELDS = (
    "id",
    "storage_key",
    "original_name",
    "content_type",
    "size_bytes",
    "width",
    "height",
    "checksum_sha256",
    "metadata_json",
    "updated_at",
)
LINK_FIELDS = ("media_id", "role", "sort_order", "alt_text")


def require_media_read(actor):
    if not {Permission.MEDIA, Permission.CATEGORIES, Permission.CAMPAIGNS}.intersection(
        effective_permissions(actor)
    ):
        require_catalog_read(actor)


def safe_filename(value):
    # Treat either platform's separators as a path, never as a storage destination.
    name = PureWindowsPath(str(value or "image")).name
    name = "".join(char for char in name if not unicodedata.category(char).startswith("C"))
    return name.strip()[:255] or "image"


def known_image(asset):
    meta = asset.metadata_json or {}
    return (
        isinstance(meta, dict)
        and meta.get("kind") == "image"
        and type(meta.get("format_version")) is int
        and meta["format_version"] == 1
        and type(meta.get("archived")) is bool
        and asset.content_type == "image/webp"
    )


def image_link(link, asset):
    return known_image(asset) and link.role in {"primary", "gallery"}


def media_view(asset):
    if not known_image(asset):
        raise CatalogConflict("رسانه هنوز پردازش یا مهاجرت معتبر نشده است.")
    return MediaView(
        **{
            field: getattr(asset, field)
            for field in (
                "id",
                "original_name",
                "size_bytes",
                "width",
                "height",
                "created_at",
                "updated_at",
            )
        },
        archived=asset.metadata_json["archived"],
        revision=fingerprint(pack(asset, MEDIA_FIELDS)),
    )


def gallery_view(product, rows):
    state = {
        "product": {
            "id": str(product.id),
            "updated_at": product.updated_at,
            "archived_at": product.archived_at,
        },
        "links": [
            {
                "link": pack(link, LINK_FIELDS),
                "asset_revision": fingerprint(pack(asset, MEDIA_FIELDS)),
            }
            for link, asset in rows
        ],
    }
    images = [
        GalleryImage(
            **media_view(asset).model_dump(),
            role=link.role,
            sort_order=link.sort_order,
            alt_text=link.alt_text,
        )
        for link, asset in rows
        if image_link(link, asset)
    ]
    return GalleryView(
        product_id=product.id,
        revision=fingerprint(state),
        items=images,
        other_media_count=len(rows) - len(images),
    )


class MediaService:
    asset_kind = "image"
    asset_content_type = "image/webp"
    asset_known = staticmethod(known_image)
    asset_view = staticmethod(media_view)
    asset_key_pattern = KEY
    asset_variants = ("main", "thumb")

    def __init__(self, db: AsyncSession, root: Path | None):
        self.db = db
        self.root = root
        self.catalog = CatalogService(db)

    def _store(self):
        if self.root is None:
            raise MediaStoreUnavailable("انبار خصوصی تصاویر هنوز پیکربندی نشده است.")
        return PrivateMediaStore(self.root)

    async def _asset(self, asset_id, lock=False):
        query = (
            select(MediaAsset)
            .where(MediaAsset.id == asset_id)
            .execution_options(populate_existing=True)
        )
        if lock:
            query = query.with_for_update()
        asset = await self.db.scalar(query)
        if asset is None:
            raise CatalogMissing("رسانه پیدا نشد.")
        if not self.asset_known(asset):
            raise CatalogConflict("رسانه هنوز پردازش یا مهاجرت معتبر نشده است.")
        return asset

    def _audit(self, actor, action, entity_id, before, after, entity_type="media"):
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

    async def list_assets(self, actor, offset=0, limit=25, q="", archived=False):
        require_media_read(actor)
        query = select(MediaAsset).where(
            MediaAsset.metadata_json["kind"].astext == self.asset_kind,
            MediaAsset.metadata_json["format_version"].astext == "1",
            MediaAsset.metadata_json["archived"].astext == ("true" if archived else "false"),
            MediaAsset.content_type == self.asset_content_type,
        )
        if q:
            query = query.where(MediaAsset.original_name.icontains(q.strip(), autoescape=True))
        total = await self.db.scalar(select(func.count()).select_from(query.subquery()))
        rows = (
            await self.db.scalars(
                query.order_by(MediaAsset.created_at.desc(), MediaAsset.id)
                .offset(offset)
                .limit(limit)
            )
        ).all()
        return [self.asset_view(asset) for asset in rows], total

    async def get_asset(self, actor, asset_id):
        require_media_read(actor)
        return self.asset_view(await self._asset(asset_id))

    async def upload_image(self, actor, content, declared_type, filename):
        require_permission(actor, Permission.MEDIA)
        store = self._store()
        # CPU/decoder work is outside the event loop AND outside the catalog write lock.
        prepared = await run_in_threadpool(prepare_image, content, declared_type)
        async with self.catalog._write(actor, Permission.MEDIA):
            existing = await self.db.scalar(
                select(MediaAsset)
                .where(
                    MediaAsset.checksum_sha256 == prepared.source_checksum,
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            if existing is not None:
                if not known_image(existing) or existing.metadata_json["archived"]:
                    raise CatalogConflict("این فایل قبلاً ثبت شده و نیاز به بررسی یا بازیابی دارد.")
                # Validate immutable files; never repair or overwrite an existing asset implicitly.
                await self._read_variant(existing, "main", store)
                await self._read_variant(existing, "thumb", store)
                return media_view(existing)
            keys = await run_in_threadpool(store.write_image, prepared)
            asset = MediaAsset(
                id=uuid.uuid4(),
                storage_key=keys["main"],
                original_name=safe_filename(filename),
                content_type="image/webp",
                size_bytes=len(prepared.main),
                width=prepared.width,
                height=prepared.height,
                checksum_sha256=prepared.source_checksum,
                metadata_json={
                    "kind": "image",
                    "format_version": 1,
                    "processing_version": PROCESSING_VERSION,
                    "archived": False,
                    "source_format": prepared.source_format,
                    "variants": {
                        kind: {
                            "key": keys[kind],
                            "sha256": getattr(prepared, f"{kind}_sha256"),
                            "size_bytes": len(getattr(prepared, kind)),
                        }
                        for kind in ("main", "thumb")
                    },
                },
            )
            self.db.add(asset)
            # Flush the parent before any future FK binding; transaction commits only once.
            await self.db.flush()
            await self.db.refresh(asset)
            result = media_view(asset)
            self._audit(actor, "media.upload", asset.id, None, result.model_dump(mode="json"))
        return result

    async def _read_variant(self, asset, variant, store):
        try:
            details = asset.metadata_json["variants"][variant]
            key = details["key"]
            match = self.asset_key_pattern.fullmatch(key)
            if (
                match is None
                or match[1] != variant
                or key.split("/")[2] != asset.checksum_sha256
                or match[2] != details["sha256"]
                or (variant == "main" and key != asset.storage_key)
            ):
                raise ValueError
            content = await run_in_threadpool(store.read_blob, key)
            if type(details["size_bytes"]) is not int or len(content) != details["size_bytes"]:
                raise ValueError
            return content
        except (KeyError, TypeError, ValueError) as exc:
            raise MediaStoreUnavailable("اطلاعات نسخه تصویر معتبر نیست.") from exc

    async def content(self, actor, asset_id, variant="main"):
        require_media_read(actor)
        if variant not in self.asset_variants:
            raise CatalogMissing("نسخه تصویر پیدا نشد.")
        asset = await self._asset(asset_id)
        if asset.metadata_json["archived"]:
            raise CatalogMissing("این تصویر آرشیو شده است.")
        return await self._read_variant(asset, variant, self._store())

    async def archive(self, actor, asset_id, payload):
        async with self.catalog._write(actor, Permission.MEDIA):
            self.catalog._confirmed(payload.confirmed)
            asset = await self._asset(asset_id, lock=True)
            before = self.asset_view(asset)
            if payload.expected_revision != before.revision:
                raise CatalogConflict("اطلاعات تصویر تغییر کرده است؛ صفحه را بازخوانی کنید.")
            if payload.archived:
                for model, field in (
                    (ProductMedia, ProductMedia.media_id),
                    (Category, Category.thumbnail_media_id),
                    (Campaign, Campaign.media_id),
                ):
                    if (
                        await self.db.scalar(select(model).where(field == asset.id).limit(1))
                        is not None
                    ):
                        raise CatalogConflict(
                            "تصویر در کالا، دسته یا جشنواره استفاده شده و قابل آرشیو نیست."
                        )
            else:
                store = self._store()
                for variant in self.asset_variants:
                    await self._read_variant(asset, variant, store)
            asset.metadata_json = {**asset.metadata_json, "archived": payload.archived}
            asset.updated_at = datetime.now(UTC)
            await self.db.flush()
            after = self.asset_view(asset)
            self._audit(
                actor,
                "media.archive" if payload.archived else "media.restore",
                asset.id,
                before.model_dump(mode="json"),
                after.model_dump(mode="json"),
            )
        return after

    async def _gallery(self, product_id, lock=False):
        query = (
            select(Product)
            .where(Product.id == product_id)
            .execution_options(populate_existing=True)
        )
        if lock:
            query = query.with_for_update()
        product = await self.db.scalar(query)
        if product is None:
            raise CatalogMissing("کالا پیدا نشد.")
        rows = (
            await self.db.execute(
                select(ProductMedia, MediaAsset)
                .outerjoin(MediaAsset, ProductMedia.media_id == MediaAsset.id)
                .where(ProductMedia.product_id == product_id)
                .order_by(ProductMedia.sort_order, ProductMedia.media_id)
                .limit(257)
                .execution_options(populate_existing=True)
            )
        ).all()
        if len(rows) > 256 or any(asset is None for _, asset in rows):
            raise CatalogConflict("گالری قبلی نیاز به بررسی یکپارچگی دارد.")
        return product, rows

    async def category_thumbnail(self, actor, category_id, payload):
        async with self.catalog._write(actor, Permission.CATEGORIES):
            self.catalog._confirmed(payload.confirmed)
            tree = await self.catalog._tree(lock=True)
            category = tree.rows.get(category_id)
            if category is None:
                raise CatalogMissing("دسته پیدا نشد.")
            before = tree.view(category)
            if before.revision != payload.expected_revision:
                raise CatalogConflict("ساختار دسته‌ها تغییر کرده است؛ صفحه را بازخوانی کنید.")
            if payload.media_id is not None:
                asset = await self._asset(payload.media_id, lock=True)
                if asset.metadata_json["archived"]:
                    raise CatalogConflict("تصویر آرشیوشده قابل انتخاب نیست.")
                store = self._store()
                await self._read_variant(asset, "main", store)
                await self._read_variant(asset, "thumb", store)
            category.thumbnail_media_id = payload.media_id
            category.updated_at = datetime.now(UTC)
            await self.db.flush()
            after = Taxonomy(tree.rows.values()).view(category)
            self._audit(
                actor,
                "category.thumbnail",
                category.id,
                before.model_dump(mode="json"),
                after.model_dump(mode="json"),
                entity_type="category",
            )
        return after

    async def gallery(self, actor, product_id):
        require_media_read(actor)
        return gallery_view(*(await self._gallery(product_id)))

    async def change_gallery(self, actor, product_id, payload):
        async with self.catalog._write(actor, Permission.MEDIA):
            self.catalog._confirmed(payload.confirmed)
            product, previous = await self._gallery(product_id, lock=True)
            self.catalog._active(product)
            before = gallery_view(product, previous)
            if payload.expected_revision != before.revision:
                raise CatalogConflict("اطلاعات گالری تغییر کرده است؛ صفحه را بازخوانی کنید.")
            assets = {}
            if payload.items:
                assets = {
                    asset.id: asset
                    for asset in (
                        await self.db.scalars(
                            select(MediaAsset)
                            .where(MediaAsset.id.in_([item.media_id for item in payload.items]))
                            .with_for_update()
                            .execution_options(populate_existing=True)
                        )
                    ).all()
                }
            preserved = [(link, asset) for link, asset in previous if not image_link(link, asset)]
            reserved_ids = {link.media_id for link, _ in preserved}
            store = self._store() if payload.items else None
            # Validate every target before deleting any old binding or touching product metadata.
            for item in payload.items:
                asset = assets.get(item.media_id)
                if (
                    asset is None
                    or not known_image(asset)
                    or asset.metadata_json["archived"]
                    or item.media_id in reserved_ids
                ):
                    raise CatalogConflict("عکس انتخاب‌شده معتبر و فعال نیست یا اتصال دیگری دارد.")
                await self._read_variant(asset, "main", store)
                await self._read_variant(asset, "thumb", store)
            for link, asset in previous:
                if image_link(link, asset):
                    await self.db.delete(
                        link
                    )  # Only this product's image binding, never a product or asset.
            await (
                self.db.flush()
            )  # Release composite/ordering keys before adding reordered bindings.
            occupied = {link.sort_order for link, _ in preserved}
            rows, order = list(preserved), 0
            for item in payload.items:
                while order in occupied:
                    order += 1
                link = ProductMedia(
                    product_id=product.id,
                    media_id=item.media_id,
                    role=item.role,
                    sort_order=order,
                    alt_text=item.alt_text,
                )
                self.db.add(link)
                rows.append((link, assets[item.media_id]))
                order += 1
            product.updated_at = datetime.now(UTC)
            await self.db.flush()
            after = gallery_view(
                product, sorted(rows, key=lambda row: (row[0].sort_order, str(row[0].media_id)))
            )
            self._audit(
                actor,
                "product.images",
                product.id,
                before.model_dump(mode="json"),
                after.model_dump(mode="json"),
                entity_type="product",
            )
        return after
