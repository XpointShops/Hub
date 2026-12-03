"""Authenticated video library and single product-video binding; never publishes."""

import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from starlette.concurrency import run_in_threadpool

from app.core.permissions import Permission, require_permission
from app.models import MediaAsset, ProductMedia
from app.schemas.media import ProductVideoView, VideoView
from app.services.catalog import CatalogConflict
from app.services.imports.service import pack
from app.services.imports.state import fingerprint
from app.services.media import (
    MEDIA_FIELDS,
    MediaService,
    gallery_view,
    require_media_read,
    safe_filename,
)
from app.services.media_store import VIDEO_KEY
from app.services.videos import prepare_video
from app.video_worker import MAX_DURATION_MS, PROCESSING_VERSION


def known_video(asset):
    if asset is None:
        return False
    meta = asset.metadata_json or {}
    return (
        isinstance(meta, dict)
        and meta.get("kind") == "video"
        and type(meta.get("format_version")) is int
        and meta["format_version"] == 1
        and meta.get("processing_version") == PROCESSING_VERSION
        and type(meta.get("archived")) is bool
        and type(meta.get("duration_ms")) is int
        and 0 < meta["duration_ms"] <= MAX_DURATION_MS
        and type(meta.get("has_audio")) is bool
        and asset.content_type == "video/mp4"
    )


def video_view(asset):
    if not known_video(asset):
        raise CatalogConflict("ویدئو هنوز پردازش معتبر نشده است.")
    return VideoView(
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
        duration_ms=asset.metadata_json["duration_ms"],
        has_audio=asset.metadata_json["has_audio"],
        archived=asset.metadata_json["archived"],
        revision=fingerprint(pack(asset, MEDIA_FIELDS)),
    )


def product_video_view(product, rows):
    videos = [(link, asset) for link, asset in rows if link.role == "video" and known_video(asset)]
    if len(videos) > 1:
        raise CatalogConflict("کالا چند ویدئوی اصلی دارد و نیازمند بررسی است.")
    return ProductVideoView(
        product_id=product.id,
        revision=gallery_view(product, rows).revision,
        item=video_view(videos[0][1]) if videos else None,
        alt_text=videos[0][0].alt_text if videos else None,
        unmanaged_video_count=sum(
            link.role == "video" and not known_video(asset) for link, asset in rows
        ),
    )


class VideoMediaService(MediaService):
    asset_kind = "video"
    asset_content_type = "video/mp4"
    asset_known = staticmethod(known_video)
    asset_view = staticmethod(video_view)
    asset_key_pattern = VIDEO_KEY
    asset_variants = ("main", "poster")

    async def upload_video(self, actor, content, declared_type, filename):
        require_permission(actor, Permission.MEDIA)
        store = self._store()
        prepared = await run_in_threadpool(prepare_video, content, declared_type)
        async with self.catalog._write(actor, Permission.MEDIA):
            existing = await self.db.scalar(
                select(MediaAsset)
                .where(MediaAsset.checksum_sha256 == prepared.source_checksum)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            if existing is not None:
                if not known_video(existing) or existing.metadata_json["archived"]:
                    raise CatalogConflict("این فایل قبلاً ثبت شده و نیازمند بررسی یا بازیابی است.")
                for variant in self.asset_variants:
                    await self._read_variant(existing, variant, store)
                return video_view(existing)
            keys = await run_in_threadpool(store.write_video, prepared)
            asset = MediaAsset(
                id=uuid.uuid4(),
                storage_key=keys["main"],
                original_name=safe_filename(filename),
                content_type="video/mp4",
                size_bytes=len(prepared.main),
                width=prepared.width,
                height=prepared.height,
                checksum_sha256=prepared.source_checksum,
                metadata_json={
                    "kind": "video",
                    "format_version": 1,
                    "processing_version": PROCESSING_VERSION,
                    "archived": False,
                    "source_type": prepared.source_type,
                    "duration_ms": prepared.duration_ms,
                    "has_audio": prepared.has_audio,
                    "poster_width": prepared.poster_width,
                    "poster_height": prepared.poster_height,
                    "variants": {
                        kind: {
                            "key": keys[kind],
                            "sha256": getattr(prepared, f"{kind}_sha256"),
                            "size_bytes": len(getattr(prepared, kind)),
                        }
                        for kind in self.asset_variants
                    },
                },
            )
            self.db.add(asset)
            await self.db.flush()
            await self.db.refresh(asset)
            result = video_view(asset)
            self._audit(actor, "video.upload", asset.id, None, result.model_dump(mode="json"))
        return result

    async def product_video(self, actor, product_id):
        require_media_read(actor)
        return product_video_view(*(await self._gallery(product_id)))

    async def change_product_video(self, actor, product_id, payload):
        async with self.catalog._write(actor, Permission.MEDIA):
            self.catalog._confirmed(payload.confirmed)
            product, previous = await self._gallery(product_id, lock=True)
            self.catalog._active(product)
            before = product_video_view(product, previous)
            if before.revision != payload.expected_revision:
                raise CatalogConflict("رسانه کالا تغییر کرده است؛ پرونده را بازخوانی کنید.")
            if before.unmanaged_video_count:
                raise CatalogConflict("ویدئوی قدیمی هنوز مهاجرت نشده است و با این فرم حذف نمی‌شود.")
            asset = None
            if payload.media_id is not None:
                asset = await self._asset(payload.media_id, lock=True)
                if asset.metadata_json["archived"]:
                    raise CatalogConflict("ویدئوی آرشیوشده قابل انتخاب نیست.")
                for variant in self.asset_variants:
                    await self._read_variant(asset, variant, self._store())
            preserved = []
            for link, old_asset in previous:
                if link.role == "video" and known_video(old_asset):
                    await self.db.delete(link)  # Binding only; never the media or product.
                else:
                    preserved.append((link, old_asset))
            if asset is not None and any(link.media_id == asset.id for link, _ in preserved):
                raise CatalogConflict("این رسانه اتصال دیگری در همین کالا دارد.")
            await self.db.flush()
            if asset is not None:
                occupied = {link.sort_order for link, _ in preserved}
                order = 0
                while order in occupied:
                    order += 1
                link = ProductMedia(
                    product_id=product.id,
                    media_id=asset.id,
                    role="video",
                    sort_order=order,
                    alt_text=payload.alt_text,
                )
                self.db.add(link)
                preserved.append((link, asset))
            product.updated_at = datetime.now(UTC)
            await self.db.flush()
            after = product_video_view(
                product,
                sorted(preserved, key=lambda row: (row[0].sort_order, str(row[0].media_id))),
            )
            self._audit(
                actor,
                "product.video",
                product.id,
                before.model_dump(mode="json"),
                after.model_dump(mode="json"),
                entity_type="product",
            )
        return after
