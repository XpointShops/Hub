"""Read-only recovery probe for the independent origin, using the API database role."""

import asyncio
import json

from sqlalchemy import func, select, text
from sqlalchemy.engine import make_url

from app.core.config import get_settings
from app.models import CatalogSnapshot, Category, InventoryRecord, MediaAsset, Product, ProductPrice
from app.schemas.publishing import SNAPSHOT_ADAPTER
from app.services.media import known_image
from app.services.media_store import KEY, VIDEO_KEY, PrivateMediaStore
from app.services.snapshot_store import SnapshotStore
from app.services.video_media import known_video


def verify_media(store, asset):
    image = known_image(asset)
    if not (image or known_video(asset)):
        raise ValueError("Unresolved private media in database")
    variants = asset.metadata_json["variants"]
    expected = {"main", "thumb"} if image else {"main", "poster"}
    if set(variants) != expected or variants["main"]["key"] != asset.storage_key:
        raise ValueError("Media variant metadata does not match its asset")
    for name, variant in variants.items():
        key = variant["key"]
        match = (KEY if image else VIDEO_KEY).fullmatch(key)
        if (
            match is None
            or match[1] != name
            or key.split("/")[2] != asset.checksum_sha256
            or match[2] != variant["sha256"]
            or type(variant["size_bytes"]) is not int
            or len(store.read_blob(key)) != variant["size_bytes"]
        ):
            raise ValueError("Media variant does not match its database checksum")


async def probe():
    settings = get_settings()
    for dsn in (settings.database_url, settings.database_migration_url):
        url = make_url(dsn)
        if (url.host, url.database, url.username, url.port or 5432) != (
            "postgres",
            "xpoint",
            "xpoint_runtime",
            5432,
        ) or url.query:
            raise ValueError("Probe requires the confined origin runtime role")
    if settings.env != "production":
        raise ValueError("Probe requires the independent origin configuration")
    from app.db.session import SessionFactory, engine

    try:
        store = SnapshotStore(settings.publication_root, read_only=True)
        media = PrivateMediaStore(settings.media_root, read_only=True)
        if store.journal() is not None:
            raise ValueError("Reconcile pending publication before creating a recovery point")
        pointer = store.current()
        async with SessionFactory() as session, session.begin():
            await session.execute(
                text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            )
            head = await session.scalar(text("SELECT version_num FROM alembic_version"))
            if not head:
                raise ValueError("Origin schema has no migration revision")
            counts = {
                model.__tablename__: await session.scalar(select(func.count()).select_from(model))
                for model in (
                    Product,
                    Category,
                    ProductPrice,
                    InventoryRecord,
                    MediaAsset,
                    CatalogSnapshot,
                )
            }
            rows = await session.stream_scalars(select(MediaAsset).execution_options(yield_per=64))
            async for row in rows:
                await asyncio.to_thread(verify_media, media, row)
            if pointer:
                row = await session.scalar(
                    select(CatalogSnapshot).where(CatalogSnapshot.version == pointer.version)
                )
                if (
                    not row
                    or row.state != "published"
                    or row.checksum_sha256 != pointer.data_sha256
                ):
                    raise ValueError("Active publication is inconsistent with PostgreSQL")
                manifest = await asyncio.to_thread(store.verify, pointer.version)
                data = await asyncio.to_thread(
                    store.verified_file, pointer.version, "data.json", manifest
                )
                if len(SNAPSHOT_ADAPTER.validate_json(data).products) != pointer.product_count:
                    raise ValueError("Active snapshot count does not match publication pointer")
        return {
            "schema_revision": head,
            "counts": counts,
            "active_version": pointer.version if pointer else None,
            "active_sha256": pointer.data_sha256 if pointer else None,
        }
    finally:
        await engine.dispose()


if __name__ == "__main__":
    try:
        print(json.dumps(asyncio.run(probe()), sort_keys=True))
    except Exception as error:
        raise SystemExit(f"Origin recovery probe failed: {type(error).__name__}") from None
