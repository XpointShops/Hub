"""Explicit local administration; no default account and no public registration endpoint."""

import argparse
import asyncio
import getpass
import re
import uuid

from sqlalchemy import select, text

from app.core.permissions import DEFAULT_PERMISSIONS
from app.core.security import hash_password
from app.db.session import SessionFactory, engine
from app.models import AuditLog, User


async def create_admin(
    username: str, display_name: str, password_hash: str, *, owner=False
) -> None:
    try:
        async with SessionFactory() as db, db.begin():
            if not await db.scalar(text("SELECT pg_try_advisory_xact_lock(1481658452)")):
                raise ValueError("عملیات دیگری در حال اجراست؛ بعداً دوباره تلاش کنید.")
            if owner and await db.scalar(select(User.id).where(User.is_owner.is_(True)).limit(1)):
                raise ValueError("مدیرکل قبلاً تعریف شده است؛ هیچ حسابی ارتقا پیدا نکرد.")
            existing = (
                await db.execute(select(User.id).where(User.username == username))
            ).scalar_one_or_none()
            if existing is not None:
                raise ValueError("این نام کاربری وجود دارد؛ هیچ حسابی تغییر نکرد.")
            user = User(
                id=uuid.uuid4(),
                username=username,
                display_name=display_name,
                password_hash=password_hash,
                is_active=True,
                is_owner=owner,
                permissions=[] if owner else list(DEFAULT_PERMISSIONS),
            )
            db.add(user)
            await db.flush()
            db.add(
                AuditLog(
                    actor_user_id=user.id,
                    action="users.bootstrap_admin",
                    entity_type="user",
                    entity_id=user.id,
                    after_data={
                        "is_owner": owner,
                        "permissions": user.permissions,
                        "source": "local_bootstrap",
                    },
                )
            )
    finally:
        await engine.dispose()


def main() -> int:
    parser = argparse.ArgumentParser(description="مدیریت محلی X.Point Catalog")
    commands = parser.add_subparsers(dest="command", required=True)
    admin = commands.add_parser("create-admin")
    admin.add_argument("--username", required=True)
    admin.add_argument("--display-name", required=True)
    admin.add_argument(
        "--owner", action="store_true", help="ایجاد اولین مدیرکل؛ فقط اجرای محلی مالک"
    )
    args = parser.parse_args()
    username = args.username.strip().casefold()
    if not re.fullmatch(r"[a-z0-9][a-z0-9_.-]{2,119}", username):
        parser.error("نام کاربری باید ۳ تا ۱۲۰ نویسه انگلیسی، عدد یا . _ - باشد.")
    if not 1 <= len(args.display_name.strip()) <= 200:
        parser.error("نام نمایشی باید ۱ تا ۲۰۰ نویسه باشد.")
    password = getpass.getpass("Password (12–128 characters): ")
    confirmation = getpass.getpass("Confirm password: ")
    if password != confirmation:
        parser.error("تکرار رمز عبور یکسان نیست.")
    try:
        encoded = hash_password(password)
        asyncio.run(create_admin(username, args.display_name.strip(), encoded, owner=args.owner))
    except ValueError as exc:
        parser.error(str(exc))
    print("Administrator created; no password or session token was printed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
