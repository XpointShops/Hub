"""Validated immutable snapshots with durable activation intent and filesystem-only public reads."""

import secrets
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urlsplit

from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import defer
from starlette.concurrency import run_in_threadpool

from app.core.permissions import Permission, require_permission
from app.models import (
    AuditLog,
    Brand,
    Campaign,
    CatalogSnapshot,
    Category,
    CreditDirectory,
    MediaAsset,
    Product,
    ProductMedia,
    ProductPrice,
    ProductTag,
    Tag,
)
from app.schemas.credit_partners import CreditDocument
from app.schemas.publishing import (
    SNAPSHOT_ADAPTER,
    PublicationPointer,
    PublicBrand,
    PublicCampaign,
    PublicCampaignV3,
    PublicCategory,
    PublicCreditPartner,
    PublicImage,
    PublicProductV2,
    PublicSnapshotV2,
    PublicSnapshotV3,
    PublicSnapshotV4,
    PublicVideo,
    ReconcileView,
    RollbackCommand,
    SnapshotPreview,
    SnapshotView,
)
from app.services.availability import public_availability
from app.services.catalog import CatalogInvalid, CatalogService, Taxonomy
from app.services.imports.service import pack
from app.services.imports.state import fingerprint
from app.services.media import MEDIA_FIELDS, MediaService, known_image
from app.services.snapshot_store import (
    MAX_DATA,
    PublicationConflict,
    PublicationMissing,
    PublicationUnavailable,
    SnapshotStore,
    canonical,
    digest,
)
from app.services.video_media import VideoMediaService, known_video

MAX_PRODUCTS = 20_000
MAX_LINKS = 100_000
MAX_ASSET_BYTES = 512 * 1024 * 1024
PRODUCT_SOURCE_FIELDS = (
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
    "updated_at",
)


@dataclass
class PublicationSource:
    products: list
    prices: list
    categories: list
    brands: list
    media: list
    media_links: list
    tags: list
    tag_links: list
    campaigns: list
    credit_partners: list = field(default_factory=list)

    def revision(self):
        fields = {
            "credit_partners": ("id", "document"),
            "products": PRODUCT_SOURCE_FIELDS,
            "prices": ("id", "product_id", "amount_rial", "business_date", "valid_from"),
            "categories": (
                "id",
                "name",
                "parent_id",
                "slug",
                "level",
                "sort_order",
                "is_enabled",
                "thumbnail_media_id",
                "updated_at",
            ),
            "brands": ("id", "name", "is_enabled", "updated_at"),
            "media": MEDIA_FIELDS,
            "media_links": ("product_id", "media_id", "role", "sort_order", "alt_text"),
            "tags": ("id", "name"),
            "tag_links": ("product_id", "tag_id"),
            "campaigns": (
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
            ),
        }
        state = {}
        for name, keys in fields.items():
            rows = [pack(row, keys) for row in getattr(self, name)]
            state[name] = sorted(rows, key=lambda row: canonical(row))
        return fingerprint(state)


def valid_cta(value):
    if value is None or value == "":
        return None
    if any(ord(char) < 32 or char == "\\" for char in value):
        raise CatalogInvalid("لینک جشنواره دارای نویسه نامعتبر است.")
    parsed = urlsplit(value)
    if (
        value.startswith("/")
        and not value.startswith("//")
        and not parsed.scheme
        and not parsed.netloc
    ):
        return value
    if parsed.scheme == "https" and parsed.hostname and not parsed.username and not parsed.password:
        return value
    raise CatalogInvalid("لینک جشنواره باید HTTPS یا مسیر داخلی معتبر باشد.")


class PublicationService:
    def __init__(self, db: AsyncSession, publication_root: Path | None, media_root: Path | None):
        self.db = db
        self.publication_root = publication_root
        self.media_root = media_root
        self.catalog = CatalogService(db)

    def _store(self):
        return SnapshotStore(self.publication_root)

    async def _rows(self, model, limit, query=None):
        rows = (
            await self.db.scalars(
                (query if query is not None else select(model))
                .limit(limit + 1)
                .execution_options(populate_existing=True)
            )
        ).all()
        if len(rows) > limit:
            raise CatalogInvalid(
                "اندازه داده انتشار از سقف ایمن این نسخه بیشتر است؛ تنظیم فنی لازم است."
            )
        return list(rows)

    async def load_source(self):
        # Uploaded source/provenance is not needed or loaded into a public build.
        products = await self._rows(
            Product, MAX_PRODUCTS, select(Product).options(defer(Product.source_data))
        )
        return PublicationSource(
            products=products,
            prices=await self._rows(
                ProductPrice,
                MAX_PRODUCTS,
                select(ProductPrice).where(ProductPrice.valid_to.is_(None)),
            ),
            categories=await self._rows(Category, 5000),
            brands=await self._rows(Brand, 10_000),
            media=await self._rows(MediaAsset, MAX_LINKS),
            media_links=await self._rows(ProductMedia, MAX_LINKS),
            tags=await self._rows(Tag, 5000),
            tag_links=await self._rows(ProductTag, MAX_LINKS),
            campaigns=await self._rows(Campaign, 5000),
            credit_partners=await self._rows(CreditDirectory, 1),
        )

    async def build_public(self, source):
        tree = Taxonomy(source.categories)
        brands = {brand.id: brand for brand in source.brands}
        assets = {asset.id: asset for asset in source.media}
        prices = {price.product_id: price for price in source.prices}
        if len(prices) != len(source.prices):
            raise CatalogInvalid("قیمت فعال تکراری است؛ ابتدا یکپارچگی داده بررسی شود.")
        tag_names = {tag.id: tag.name for tag in source.tags}
        tags_by_product = {}
        for link in source.tag_links:
            if link.tag_id not in tag_names:
                raise CatalogInvalid("برچسب متصل‌شده وجود ندارد.")
            tags_by_product.setdefault(link.product_id, []).append(tag_names[link.tag_id])
        media_by_product = {}
        for link in source.media_links:
            media_by_product.setdefault(link.product_id, []).append(link)
        files, images, videos = {}, {}, {}
        media_service = MediaService(self.db, self.media_root)
        video_service = VideoMediaService(self.db, self.media_root)

        async def image(asset_id, *, role="gallery", alt_text=None):
            asset = assets.get(asset_id)
            if asset is None or not known_image(asset) or asset.metadata_json["archived"]:
                raise CatalogInvalid(
                    "یک رسانه عمومی هنوز تصویر معتبر پردازش‌شده نیست؛ انتشار متوقف شد."
                )
            if asset_id not in images:
                private_store = media_service._store()
                for variant in ("main", "thumb"):
                    content = await media_service._read_variant(asset, variant, private_store)
                    files[f"media/{asset.id}/{variant}.webp"] = content
                if sum(len(value) for value in files.values()) > MAX_ASSET_BYTES:
                    raise CatalogInvalid(
                        "حجم رسانه این انتشار از ۵۱۲MiB بیشتر است؛ بررسی ظرفیت لازم است."
                    )
                images[asset_id] = dict(
                    id=asset.id,
                    width=asset.width,
                    height=asset.height,
                    main=f"media/{asset.id}/main.webp",
                    thumbnail=f"media/{asset.id}/thumb.webp",
                )
            return PublicImage(**images[asset_id], role=role, alt_text=alt_text)

        async def video(asset_id, alt_text):
            asset = assets.get(asset_id)
            if not known_video(asset) or asset.metadata_json["archived"]:
                raise CatalogInvalid("یک ویدئوی عمومی هنوز پردازش معتبر نشده است؛ انتشار متوقف شد.")
            if asset_id not in videos:
                private_store = video_service._store()
                for variant, extension in (("main", "mp4"), ("poster", "webp")):
                    content = await video_service._read_variant(asset, variant, private_store)
                    files[f"media/{asset.id}/{variant}.{extension}"] = content
                if sum(len(value) for value in files.values()) > MAX_ASSET_BYTES:
                    raise CatalogInvalid("حجم رسانه این انتشار از ۵۱۲MiB بیشتر است.")
                videos[asset_id] = dict(
                    id=asset.id,
                    width=asset.width,
                    height=asset.height,
                    duration_ms=asset.metadata_json["duration_ms"],
                    has_audio=asset.metadata_json["has_audio"],
                    main=f"media/{asset.id}/main.mp4",
                    poster=f"media/{asset.id}/poster.webp",
                )
            return PublicVideo(**videos[asset_id], alt_text=alt_text)

        public_products, counts, used_brands = [], {}, set()
        for product in sorted(source.products, key=lambda row: row.sku):
            brand = brands.get(product.brand_id)
            complete = bool(product.sku.strip() and product.name.strip())
            complete = complete and (
                product.brand_id is None or brand is not None and brand.is_enabled
            )
            complete = complete and (
                product.category_id is None or tree.enabled(product.category_id)
            )
            visibility = public_availability(
                product.availability_status,
                product.visibility_override,
                is_draft=product.is_draft,
                archived=product.archived_at is not None,
                required_fields_complete=complete,
            )
            if not visibility.visible:
                continue
            product_images, product_video = [], None
            links = sorted(
                media_by_product.get(product.id, []),
                key=lambda link: (link.sort_order, str(link.media_id)),
            )
            if (
                len(links) > 33
                or sum(link.role in {"primary", "gallery"} for link in links) > 32
                or sum(link.role == "primary" for link in links) > 1
                or sum(link.role == "video" for link in links) > 1
            ):
                raise CatalogInvalid("گالری یک کالای عمومی نیاز به بررسی دارد.")
            for link in links:
                if link.role == "video":
                    product_video = await video(link.media_id, link.alt_text)
                    continue
                if link.role not in {"primary", "gallery"}:
                    raise CatalogInvalid(
                        "ویدئو یا رسانه قدیمی عمومی هنوز مهاجرت نشده است؛ انتشار مجاز نیست."
                    )
                product_images.append(
                    await image(link.media_id, role=link.role, alt_text=link.alt_text)
                )
            path = tree.paths.get(product.category_id, [])
            for node in path:
                counts[node.id] = counts.get(node.id, 0) + 1
            if brand is not None:
                used_brands.add(brand.id)
            price = prices.get(product.id)
            public_products.append(
                PublicProductV2(
                    id=product.id,
                    sku=product.sku,
                    name=product.name,
                    brand_id=product.brand_id,
                    brand_name=brand.name if brand else None,
                    category_id=product.category_id,
                    category_path=[node.name for node in path],
                    availability_status=visibility.status,
                    price_rial=str(price.amount_rial) if price else None,
                    price_business_date=price.business_date if price else None,
                    description=product.description,
                    specifications=product.specifications,
                    tags=sorted(set(tags_by_product.get(product.id, []))),
                    images=product_images,
                    video=product_video,
                )
            )
        public_categories = []
        for category in sorted(
            source.categories, key=lambda row: (row.level, row.sort_order, row.slug)
        ):
            if not tree.enabled(category.id):
                continue
            thumbnail = (
                await image(category.thumbnail_media_id, role="primary")
                if category.thumbnail_media_id
                else None
            )
            public_categories.append(
                PublicCategory(
                    id=category.id,
                    parent_id=category.parent_id,
                    name=category.name,
                    slug=category.slug,
                    level=category.level,
                    sort_order=category.sort_order,
                    path=[node.name for node in tree.paths[category.id]],
                    product_count=counts.get(category.id, 0),
                    thumbnail=thumbnail,
                )
            )
        campaigns = []
        public_ids = {str(product.id) for product in public_products}
        credit_rows = [
            partner
            for directory in source.credit_partners
            for partner in CreditDocument.model_validate(directory.document).partners
            if partner.is_enabled
        ]
        targeted = bool(credit_rows) or any(
            campaign.is_enabled and campaign.product_ids for campaign in source.campaigns
        )
        for campaign in sorted(source.campaigns, key=lambda row: str(row.id)):
            if not campaign.is_enabled:
                continue
            if campaign.starts_at and campaign.ends_at and campaign.ends_at <= campaign.starts_at:
                raise CatalogInvalid("زمان‌بندی جشنواره عمومی معتبر نیست.")
            selected_ids = sorted(public_ids.intersection(campaign.product_ids or []))
            if campaign.product_ids and not selected_ids:
                # Never turn a private/empty selection into a link to the entire catalog.
                continue
            campaigns.append(
                (PublicCampaignV3 if targeted else PublicCampaign)(
                    id=campaign.id,
                    title=campaign.title,
                    description=campaign.description,
                    cta_text=campaign.cta_text,
                    cta_url=f"/?festival={campaign.id}#products"
                    if selected_ids
                    else valid_cta(campaign.cta_url),
                    placement=campaign.placement,
                    starts_at=campaign.starts_at,
                    ends_at=campaign.ends_at,
                    image=await image(campaign.media_id) if campaign.media_id else None,
                    **({"product_ids": selected_ids} if targeted else {}),
                )
            )
        credits = [
            PublicCreditPartner(
                id=partner.id,
                name=partner.name,
                description=partner.description or None,
                image=await image(partner.logo_media_id, alt_text=partner.name)
                if partner.logo_media_id
                else None,
            )
            for partner in credit_rows
        ]
        if len(campaigns) > 5000:
            raise CatalogInvalid("تعداد محتوای عمومی از حد مجاز انتشار بیشتر است.")
        dataset = (
            PublicSnapshotV4 if credits else PublicSnapshotV3 if targeted else PublicSnapshotV2
        )(
            products=public_products,
            categories=public_categories,
            campaigns=campaigns,
            **({"credit_partners": credits} if credits else {}),
            brands=[
                PublicBrand(id=brand.id, name=brand.name)
                for brand in sorted(source.brands, key=lambda row: row.name)
                if brand.id in used_brands
            ],
        )
        encoded = canonical(dataset.model_dump(mode="json"))
        if len(encoded) > MAX_DATA:
            raise CatalogInvalid("داده عمومی از ۳۲MiB بیشتر است؛ انتشار مجاز نیست.")
        files["data.json"] = encoded
        return dataset, files

    @staticmethod
    def _view(row, current):
        return SnapshotView(
            id=row.id,
            version=row.version,
            state=row.state,
            checksum_sha256=row.checksum_sha256,
            product_count=row.product_count,
            created_at=row.created_at,
            published_at=row.published_at,
            is_current=current is not None and current.version == row.version,
        )

    def _audit(self, actor_id, action, row, after):
        self.db.add(
            AuditLog(
                actor_user_id=actor_id,
                action=action,
                entity_type="snapshot",
                entity_id=row.id,
                before_data=None,
                after_data=after,
            )
        )

    async def list_snapshots(self, actor, offset=0, limit=25):
        require_permission(actor, Permission.PUBLISH)
        current = await run_in_threadpool(self._store().current)
        total = await self.db.scalar(select(func.count(CatalogSnapshot.id)))
        rows = (
            await self.db.scalars(
                select(CatalogSnapshot)
                .order_by(CatalogSnapshot.created_at.desc(), CatalogSnapshot.id)
                .offset(offset)
                .limit(limit)
            )
        ).all()
        return [self._view(row, current) for row in rows], total

    async def prepare(self, actor, command):
        store = self._store()
        with store.lock():
            async with self.catalog._write(actor, Permission.PUBLISH):
                self.catalog._confirmed(command.confirmed)
                source = await self.load_source()
                try:
                    dataset, files = await self.build_public(source)
                except ValidationError as exc:
                    raise CatalogInvalid(
                        "ساختار داده عمومی معتبر نیست؛ داده‌ها بررسی شوند."
                    ) from exc
                if not dataset.products and not command.allow_empty_catalog:
                    raise CatalogInvalid(
                        "کاتالوگ خالی است؛ انتشار خالی به انتخاب صریح جدا نیاز دارد."
                    )
                source_revision = source.revision()
                version = "v1-" + fingerprint(
                    {
                        "source_revision": source_revision,
                        "files": {name: digest(content) for name, content in sorted(files.items())},
                    }
                )
                await run_in_threadpool(
                    store.create_version, version, files, source_revision, len(dataset.products)
                )
                row = await self.db.scalar(
                    select(CatalogSnapshot)
                    .where(CatalogSnapshot.version == version)
                    .with_for_update()
                )
                if row is None:
                    row = CatalogSnapshot(
                        id=uuid.uuid4(),
                        version=version,
                        state="prepared",
                        checksum_sha256=digest(files["data.json"]),
                        storage_key=f"versions/{version}",
                        product_count=len(dataset.products),
                    )
                    self.db.add(row)
                    await self.db.flush()
                    await self.db.refresh(row)
                    self._audit(
                        actor.id,
                        "snapshot.prepared",
                        row,
                        {"version": version, "product_count": row.product_count},
                    )
                current = store.current()
                result = self._view(row, current)
        return result

    async def _snapshot(self, version):
        row = await self.db.scalar(
            select(CatalogSnapshot)
            .where(CatalogSnapshot.version == version)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if row is None:
            raise PublicationMissing("نسخه آماده انتشار پیدا نشد.")
        return row

    async def preview(self, actor, version):
        require_permission(actor, Permission.PUBLISH)
        row, store = await self._snapshot(version), self._store()
        manifest = await run_in_threadpool(store.verify, version)
        if row.checksum_sha256 != manifest["files"]["data.json"]["sha256"]:
            raise PublicationConflict("نسخه دیتابیس و فایل آماده هماهنگ نیستند.")
        content = await run_in_threadpool(store.verified_file, version, "data.json", manifest)
        try:
            data = SNAPSHOT_ADAPTER.validate_json(content)
        except ValidationError as exc:
            raise PublicationUnavailable("داده نسخه آماده معتبر نیست.") from exc
        return SnapshotPreview(
            snapshot=self._view(row, store.current()),
            data=data,
            source_current=(await self.load_source()).revision() == manifest["source_revision"],
        )

    async def preview_content(self, actor, version, name):
        require_permission(actor, Permission.PUBLISH)
        await self._snapshot(version)
        store = self._store()
        return await run_in_threadpool(store.verified_file, version, name)

    async def rollback(self, actor, command: RollbackCommand):
        require_permission(actor, Permission.PUBLISH)
        self.catalog._confirmed(command.confirmed)
        previous = self._store().previous()
        if previous is None:
            raise PublicationConflict("نسخه سالم قبلی برای بازگشت وجود ندارد.")
        from app.schemas.publishing import ActivateCommand

        return await self.activate(
            actor,
            previous.version,
            ActivateCommand(
                expected_current_revision=command.expected_current_revision, confirmed=True
            ),
            _rollback=True,
        )

    async def activate(self, actor, version, command, *, _rollback=False):
        require_permission(actor, Permission.PUBLISH)
        self.catalog._confirmed(command.confirmed)
        store = self._store()
        with store.lock():
            if store.journal() is not None:
                raise PublicationConflict("انتشار قبلی باید ابتدا تطبیق داده شود.")
            before = store.current()
            if command.expected_current_revision != (before.revision if before else None):
                raise PublicationConflict("نسخه منتشرشده تغییر کرده است؛ وضعیت تازه را بخوانید.")
            if _rollback:
                previous = store.previous()
                if (
                    previous is None
                    or previous.version != version
                    or before is None
                    or previous.version == before.version
                ):
                    raise PublicationConflict(
                        "نسخه سالم قبلی تغییر کرده است؛ وضعیت را بازخوانی کنید."
                    )
                store.public_manifest(version)
            token, actor_id = secrets.token_hex(32), actor.id
            pointer = None
            # Commit authorization + validated intent BEFORE exposing any new public pointer.
            async with self.catalog._write(actor, Permission.PUBLISH):
                row = await self._snapshot(version)
                manifest = await run_in_threadpool(store.verify, version)
                if row.state not in {"prepared", "published", "activation_failed"}:
                    raise PublicationConflict("وضعیت نسخه برای انتشار معتبر نیست.")
                if (
                    row.checksum_sha256 != manifest["files"]["data.json"]["sha256"]
                    or row.product_count != manifest["product_count"]
                ):
                    raise PublicationConflict("نسخه دیتابیس و فایل آماده هماهنگ نیستند.")
                if (
                    not _rollback
                    and (await self.load_source()).revision() != manifest["source_revision"]
                ):
                    raise PublicationConflict(
                        "اطلاعات پس از آماده‌سازی تغییر کرده است؛ نسخه تازه بسازید."
                    )
                pointer = PublicationPointer(
                    version=version,
                    data_sha256=row.checksum_sha256,
                    product_count=row.product_count,
                    activated_at=datetime.now(UTC),
                    revision=token,
                )
                store.begin_activation(
                    {
                        "format_version": 1,
                        "version": version,
                        "before_revision": before.revision if before else None,
                        "before_pointer": before.model_dump(mode="json") if before else None,
                        "token": token,
                    }
                )
                row.state = "activation_pending"
                row.published_by_id = actor_id
                self._audit(
                    actor_id,
                    "snapshot.rollback_requested" if _rollback else "snapshot.activation_requested",
                    row,
                    pointer.model_dump(mode="json"),
                )
            # Failed intent commit leaves a private journal. Reconciliation clears it.
            await run_in_threadpool(store.activate, pointer)
            try:
                row = await self._snapshot(version)
                row.state, row.published_at = "published", pointer.activated_at
                self._audit(
                    actor_id,
                    "snapshot.rolled_back" if _rollback else "snapshot.published",
                    row,
                    pointer.model_dump(mode="json"),
                )
                await self.db.commit()
            except Exception as exc:
                await self.db.rollback()
                # Public bytes are complete and were authorized by the committed intent.
                # Keep the durable journal; later activation is blocked until reconciliation.
                raise PublicationUnavailable(
                    "نسخه فعال شد اما ثبت نهایی نیاز به تطبیق وضعیت دارد."
                ) from exc
            store.finish_activation(token)
            return self._view(row, pointer)

    async def reconcile(self, actor, command):
        store = self._store()
        with store.lock():
            async with self.catalog._write(actor, Permission.PUBLISH):
                self.catalog._confirmed(command.confirmed)
                journal, current = store.journal(), store.current()
                if journal is None:
                    return ReconcileView(
                        result="clean", current_revision=current.revision if current else None
                    )
                row = await self.db.scalar(
                    select(CatalogSnapshot)
                    .where(CatalogSnapshot.version == journal["version"])
                    .with_for_update()
                )
                if (
                    current is not None
                    and current.version == journal["version"]
                    and current.revision == journal["token"]
                ):
                    if row is None:
                        raise PublicationConflict(
                            "اشاره‌گر بدون رکورد دیتابیس معتبر است؛ بررسی فنی لازم است."
                        )
                    await run_in_threadpool(store.verify, current.version)
                    store.mark_activated(current.version)
                    before = (
                        PublicationPointer.model_validate(journal["before_pointer"])
                        if journal["before_pointer"]
                        else None
                    )
                    store.remember_previous(before, current)
                    row.state, row.published_at = "published", current.activated_at
                    self._audit(
                        actor.id,
                        "snapshot.reconciled",
                        row,
                        {"version": row.version, "result": "acknowledged"},
                    )
                    result = "acknowledged"
                elif (current.revision if current else None) == journal["before_revision"]:
                    if row is not None and row.state == "activation_pending":
                        row.state = "activation_failed"
                        self._audit(
                            actor.id,
                            "snapshot.reconciled",
                            row,
                            {"version": row.version, "result": "not_activated"},
                        )
                    result = "not_activated"
                else:
                    raise PublicationConflict(
                        "اشاره‌گر با گزارش انتشار هماهنگ نیست؛ هیچ تغییری اعمال نشد."
                    )
            # Remove the journal after committed acknowledgement; never mutate the public pointer.
            store.finish_activation(journal["token"])
            return ReconcileView(
                result=result, current_revision=current.revision if current else None
            )
