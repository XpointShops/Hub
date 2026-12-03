"""Explicit, owner-run staging migration CLI. Never creates an account or publishes."""

import argparse
import asyncio
import json
import os
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.engine import make_url

from app.services.legacy_apply import LegacyMigrationService
from app.services.media_store import PrivateMediaStore
from app.services.migration_bundle import MigrationBundle


def validate_staging_target(settings):
    url = make_url(settings.database_url)
    if (
        settings.env != "staging"
        or url.drivername != "postgresql+asyncpg"
        or url.host != "postgres"
        or url.database != "xpoint_staging"
        or url.username != "xpoint_staging"
        or url.query
    ):
        raise ValueError("Only the explicit private Docker staging database is supported")


def read_document(path, maximum):
    path = Path(path)
    if (
        path.is_symlink()
        or (hasattr(path, "is_junction") and path.is_junction())
        or not 0 < path.stat().st_size <= maximum
    ):
        raise ValueError("Invalid or oversized migration input")
    return json.loads(path.read_text(encoding="utf-8"))


async def execute(args, bundle, settings):
    # Import the engine only after the CLI's strict staging-target check.
    from app.db.session import SessionFactory, engine
    from app.models import User

    try:
        async with SessionFactory() as db:
            actor = await db.scalar(select(User).where(User.username == args.username))
            if actor is None:
                raise PermissionError(
                    "An existing owner account is required; no account was created"
                )
            service = LegacyMigrationService(
                db,
                bundle,
                PrivateMediaStore(args.source_media_root),
                PrivateMediaStore(settings.media_root),
            )
            if args.command == "apply":
                return await service.apply(actor, confirmed=args.confirm_empty_staging)
            if args.command == "reconcile":
                return await service.reconcile(actor)
            return await service.transition(
                actor,
                action=args.command,
                expected_revision=args.expected_revision,
                confirmed=args.confirm_empty_staging,
            )
    finally:
        await engine.dispose()


def main():
    parser = argparse.ArgumentParser(
        description="Explicit owner-only migration into isolated staging"
    )
    parser.add_argument("command", choices=("apply", "reconcile", "review", "rollback"))
    parser.add_argument("--plan", type=Path, required=True)
    parser.add_argument("--media-manifest", type=Path, required=True)
    parser.add_argument("--plan-sha256", required=True)
    parser.add_argument("--media-sha256", required=True)
    parser.add_argument("--source-media-root", type=Path, required=True)
    parser.add_argument("--username", required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--expected-revision")
    parser.add_argument("--confirm-empty-staging", action="store_true")
    args = parser.parse_args()
    from app.core.config import get_settings

    settings = get_settings()
    validate_staging_target(settings)
    if settings.media_root is None:
        parser.error("Private target media volume must already exist")
    if args.command in {"review", "rollback"} and args.expected_revision is None:
        parser.error("The exact reconciliation revision is required")
    bundle = MigrationBundle(
        read_document(args.plan, 16 * 1024 * 1024),
        read_document(args.media_manifest, 2 * 1024 * 1024),
        expected_plan_sha256=args.plan_sha256,
        expected_media_sha256=args.media_sha256,
    )
    # Reserve a NEW private output before any DB write. No source or prior report is overwritten.
    descriptor = os.open(args.output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as stream:
        result = asyncio.run(execute(args, bundle, settings))
        json.dump(result, stream, ensure_ascii=False, indent=2)
        stream.flush()
        os.fsync(stream.fileno())
    print(
        json.dumps(
            {
                "batch_id": result["batch_id"],
                "phase": result["phase"],
                "matched": result["matched"],
                "actual": result["actual"],
                "state_revision": result["state_revision"],
                "pending_public_media": result["pending_public_media"],
                "published": False,
            }
        )
    )


if __name__ == "__main__":
    main()
