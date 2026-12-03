"""Owner-only read model. No Docker execution, writes, credentials or backup contents."""

import os
import stat
from datetime import UTC, datetime, timedelta
from pathlib import Path

from pydantic import ValidationError
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool

from app.schemas.operations import OperationsStatus, RecoveryReceipt, RecoveryStatus, StorageStatus
from app.services.media_store import MediaStoreUnavailable, PrivateMediaStore
from app.services.snapshot_store import PublicationMissing, PublicationUnavailable, SnapshotStore


def _checked_path(path):
    if not path.is_absolute() or path.parent == path or path.resolve(strict=True) != path:
        raise ValueError("Receipt paths must be specific, absolute and not linked")
    if any(
        item.is_symlink() or (hasattr(item, "is_junction") and item.is_junction())
        for item in (path, *path.parents)
    ):
        raise ValueError("Linked receipt path")
    if os.name == "posix" and path.stat().st_mode & 0o022:
        raise ValueError("Group/other writable receipt path")


def recovery_status(root: Path | None):
    if root is None:
        return RecoveryStatus(state="not_configured")
    try:
        _checked_path(root)
        if not root.is_dir():
            raise ValueError("Receipt directory is missing")
        found = {}
        for operation, key in (("backup", "backup"), ("restore-rehearsal", "restore")):
            path = root / f"last-{operation}.json"
            if not path.exists() and not path.is_symlink():
                continue
            _checked_path(path)
            descriptor = os.open(
                path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
            )
            with os.fdopen(descriptor, "rb") as handle:
                info = os.fstat(handle.fileno())
                if (
                    not stat.S_ISREG(info.st_mode)
                    or not 0 < info.st_size <= 8192
                    or info.st_nlink != 1
                ):
                    raise ValueError("Invalid receipt file")
                content = handle.read(8193)
            if len(content) > 8192:
                raise ValueError("Oversized receipt")
            receipt = RecoveryReceipt.model_validate_json(content)
            if receipt.operation != operation or receipt.completed_at > datetime.now(
                UTC
            ) + timedelta(minutes=5):
                raise ValueError("Inconsistent or future receipt")
            found[key] = receipt
        return RecoveryStatus(state="reported" if found else "not_reported", **found)
    except (OSError, ValueError, ValidationError):
        return RecoveryStatus(state="invalid")


def storage_status(root, *, publication=False):
    if root is None:
        return StorageStatus(state="not_configured")
    try:
        if publication:
            store = SnapshotStore(root, read_only=True)
            pointer = store.current()
            return StorageStatus(
                state="available",
                active_version=pointer.version if pointer else None,
                product_count=pointer.product_count if pointer else None,
                activation_pending=store.journal() is not None,
            )
        PrivateMediaStore(root, read_only=True)
        return StorageStatus(state="available")
    except (MediaStoreUnavailable, PublicationUnavailable, PublicationMissing, OSError):
        return StorageStatus(state="unavailable")


async def operations_status(db, settings):
    state, revision = "available", None
    try:
        revision = await db.scalar(text("SELECT version_num FROM alembic_version"))
        if not isinstance(revision, str) or not revision or len(revision) > 64:
            state, revision = "unavailable", None
    except (SQLAlchemyError, OSError, TimeoutError):
        await db.rollback()
        state = "unavailable"
    return OperationsStatus(
        environment=settings.env,
        database=state,
        schema_revision=revision,
        media=await run_in_threadpool(storage_status, settings.media_root),
        publication=await run_in_threadpool(
            storage_status, settings.publication_root, publication=True
        ),
        recovery=await run_in_threadpool(recovery_status, settings.recovery_status_root),
        session_ttl_seconds=settings.session_ttl_seconds,
        secure_cookies=settings.secure_cookies,
    )
