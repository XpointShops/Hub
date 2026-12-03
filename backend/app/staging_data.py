"""Owner-run approved-copy installation into a fresh private Staging, never Production."""

import argparse
import asyncio
import json
import tempfile
import uuid
from pathlib import Path

from sqlalchemy import func, select, text
from sqlalchemy.engine import make_url

from app.migrate_legacy import validate_staging_target
from app.migration_payload import MigrationPayload
from app.models import (
    AuditLog,
    Brand,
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
    User,
)
from app.schemas.publishing import ActivateCommand, PrepareCommand
from app.services.legacy_apply import LegacyMigrationService
from app.services.media_store import PrivateMediaStore
from app.services.publishing import PublicationService
from app.services.snapshot_store import SnapshotStore

EMPTY_MODELS = (
    Product,
    Brand,
    Category,
    MediaAsset,
    ProductMedia,
    Tag,
    ProductTag,
    ProductPrice,
    InventoryRecord,
    ImportBatch,
    CatalogSnapshot,
    AuditLog,
    User,
)
PRIVATE_ORIGIN = "https://127.0.0.1:9543"


def validate_target(settings, confirmed):
    validate_staging_target(settings)
    migration = make_url(settings.database_migration_url)
    if (
        confirmed is not True
        or (migration.drivername, migration.host, migration.database, migration.username)
        != ("postgresql+psycopg", "postgres", "xpoint_staging", "xpoint_staging")
        or migration.query
        or (migration.port or 5432) != 5432
        or (make_url(settings.database_url).port or 5432) != 5432
        or set(settings.cors_origin_list)
        not in ({PRIVATE_ORIGIN}, {PRIVATE_ORIGIN, "https://localhost:9543"})
        or settings.media_root != Path("/var/lib/xpoint/media")
        or settings.publication_root != Path("/var/lib/xpoint/publications")
    ):
        raise ValueError("Explicit new private data Staging on loopback 9543 is required")


async def install(db, bundle, source, target, publication_root, *, approve_snapshot=False):
    """Use normal migration/publisher services and leave no enabled test administrator."""
    store = SnapshotStore(publication_root)
    if any(store.root.iterdir()) or any(target.root.iterdir()):
        raise ValueError("Only new and empty private storage volumes are supported")
    if not await db.scalar(text("SELECT pg_try_advisory_xact_lock(1481658452)")):
        raise ValueError("Another catalog operation is in progress")
    for model in EMPTY_MODELS:
        if await db.scalar(select(func.count()).select_from(model)):
            raise ValueError("Only a new empty Staging database is supported; nothing overwritten")
    actor_id = uuid.uuid4()
    actor = User(
        id=actor_id,
        username="test.data-stage." + uuid.uuid4().hex,
        display_name="عامل ساختگی انتقال کپی آزمایشی",
        # Intentionally not a password hash. This fixture cannot authenticate, even on failure.
        password_hash="not-a-login-credential",
        is_active=True,
        is_owner=True,
        permissions=[],
    )
    db.add(actor)
    await db.commit()
    try:
        service = LegacyMigrationService(db, bundle, source, target)
        result = await service.apply(actor, confirmed=True)
        if not result["matched"] or result["actual"] != bundle.expected_counts():
            raise ValueError("The complete private copy did not reconcile")
        second = await service.apply(actor, confirmed=True)
        if not second["already_applied"] or second["state_revision"] != result["state_revision"]:
            raise ValueError("Repeated application is not idempotent")
        version, data_sha, public_count = None, None, 0
        if approve_snapshot:
            result = await service.transition(
                actor, action="review", expected_revision=result["state_revision"], confirmed=True
            )
            publisher = PublicationService(db, publication_root, target.root)
            prepared = await publisher.prepare(actor, PrepareCommand(confirmed=True))
            preview = await publisher.preview(actor, prepared.version)
            if not preview.source_current or store.current() is not None:
                raise ValueError("A fresh unchanged preview without prior publication is required")
            published = await publisher.activate(
                actor,
                prepared.version,
                ActivateCommand(expected_current_revision=None, confirmed=True),
            )
            pointer = store.current()
            if not pointer or pointer.version != published.version:
                raise ValueError("Private Staging publication pointer does not match")
            store.verify(pointer.version)
            version, data_sha, public_count = (
                pointer.version,
                pointer.data_sha256,
                pointer.product_count,
            )
        return {
            "scope": "approved copy in isolated private Staging; not Production",
            "matched": result["matched"],
            "actual": result["actual"],
            "phase": result["phase"],
            "pending_public_media": result["pending_public_media"],
            "idempotent": True,
            "version": version,
            "data_sha256": data_sha,
            "public_product_count": public_count,
            "private_snapshot_activated": approve_snapshot,
        }
    finally:
        await db.rollback()
        saved = await db.get(User, actor_id, populate_existing=True)
        if saved:
            saved.is_active = False
            saved.is_owner = False
            await db.commit()


async def execute(settings, expected_payload, approve_snapshot):
    # Target and private input checks run before creating the database engine/session.
    payload = MigrationPayload(Path("/migration-input"), expected_payload)
    target = PrivateMediaStore(settings.media_root)
    from app.db.session import SessionFactory, engine

    try:
        with tempfile.TemporaryDirectory(prefix="xpoint-data-stage-") as temporary:
            source = payload.materialize_source_store(Path(temporary) / "source")
            async with SessionFactory() as db:
                return await install(
                    db,
                    payload.bundle,
                    source,
                    target,
                    settings.publication_root,
                    approve_snapshot=approve_snapshot,
                )
    finally:
        await engine.dispose()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--payload-sha256", required=True)
    parser.add_argument("--confirm-new-private-staging", action="store_true")
    parser.add_argument("--confirm-private-snapshot", action="store_true")
    args = parser.parse_args()
    from app.core.config import get_settings

    settings = get_settings()
    try:
        validate_target(settings, args.confirm_new_private_staging)
        print(
            json.dumps(
                asyncio.run(execute(settings, args.payload_sha256, args.confirm_private_snapshot)),
                ensure_ascii=False,
                sort_keys=True,
            )
        )
    except Exception as error:
        # Do not print DSNs, SQL parameters or source records in console logs.
        raise SystemExit(f"Private data Staging failed: {type(error).__name__}") from None


if __name__ == "__main__":
    main()
