"""Owner-managed accounts, explicit grants and private audit reporting."""

import uuid
from datetime import UTC, datetime

from sqlalchemy import func, select, text, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.core.permissions import ALL_PERMISSIONS, require_owner
from app.core.security import hash_password
from app.models import AuditLog, User, UserSession
from app.schemas.users import AuditView, PasswordReset, UserCreate, UserPatch, UserView
from app.services.imports.state import fingerprint, json_safe


class UserConflict(ValueError):
    pass


class UserMissing(ValueError):
    pass


def user_state(user: User) -> dict:
    # Never include hashes, passwords, cookies or session tokens in audit/revision payloads.
    return json_safe(
        {
            name: getattr(user, name)
            for name in (
                "id",
                "username",
                "display_name",
                "is_active",
                "is_owner",
                "permissions",
                "updated_at",
            )
        }
    )


def user_view(user: User) -> UserView:
    state = user_state(user)
    return UserView(
        **{
            name: getattr(user, name)
            for name in (
                "id",
                "username",
                "display_name",
                "is_active",
                "is_owner",
                "last_login_at",
                "updated_at",
            )
        },
        permissions=list(ALL_PERMISSIONS)
        if user.is_owner
        else sorted({value for value in (user.permissions or []) if value in ALL_PERMISSIONS}),
        revision=fingerprint(state),
    )


class UserService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def _owner_write(self, actor: User):
        require_owner(actor)
        # Same namespace as ImportService: revocation cannot race a protected import commit.
        if not await self.db.scalar(text("SELECT pg_try_advisory_xact_lock(1481658452)")):
            raise UserConflict("عملیات دیگری در حال اجراست؛ کمی بعد دوباره تلاش کنید.")
        await self.db.refresh(
            actor, attribute_names=["is_active", "is_owner", "permissions"], with_for_update=True
        )
        require_owner(actor)

    async def _target(self, user_id, expected_revision):
        target = (
            await self.db.scalars(
                select(User)
                .where(User.id == user_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).one_or_none()
        if target is None:
            raise UserMissing("این حساب پیدا نشد.")
        if fingerprint(user_state(target)) != expected_revision:
            raise UserConflict("حساب تغییر کرده است؛ فهرست را بازخوانی کنید.")
        return target

    def _audit(self, actor, target, action, before):
        self.db.add(
            AuditLog(
                actor_user_id=actor.id,
                action=action,
                entity_type="user",
                entity_id=target.id,
                before_data=before,
                after_data=user_state(target),
            )
        )

    async def list_users(self, actor, offset=0, limit=25):
        require_owner(actor)
        total = await self.db.scalar(select(func.count()).select_from(User))
        rows = list(
            (
                await self.db.scalars(
                    select(User).order_by(User.username, User.id).offset(offset).limit(limit)
                )
            ).all()
        )
        return [user_view(row) for row in rows], total

    async def create(self, actor: User, payload: UserCreate):
        require_owner(actor)
        encoded = await run_in_threadpool(hash_password, payload.password.get_secret_value())
        try:
            await self._owner_write(actor)
            target = User(
                id=uuid.uuid4(),
                username=payload.username,
                display_name=payload.display_name,
                password_hash=encoded,
                is_owner=False,
                is_active=True,
                permissions=sorted(set(payload.permissions)),
            )
            self.db.add(target)
            await self.db.flush()
            await self.db.refresh(target)
            self._audit(actor, target, "users.created", None)
            await self.db.commit()
            return user_view(target)
        except IntegrityError as exc:
            await self.db.rollback()
            raise UserConflict("نام کاربری تکراری است یا اطلاعات حساب معتبر نیست.") from exc
        except Exception:
            await self.db.rollback()
            raise

    async def patch(self, actor, user_id, payload: UserPatch):
        try:
            await self._owner_write(actor)
            target = await self._target(user_id, payload.expected_revision)
            changes = payload.model_dump(exclude_unset=True, exclude={"expected_revision"})
            if target.is_owner and ("permissions" in changes or changes.get("is_active") is False):
                raise PermissionError("مدیرکل را نمی‌توان غیرفعال یا دسترسی او را محدود کرد.")
            before = user_state(target)
            for key, value in changes.items():
                setattr(target, key, sorted(set(value)) if key == "permissions" else value)
            if "permissions" in changes or changes.get("is_active") is False:
                await self._revoke_sessions(target.id)
            await self.db.flush()
            await self.db.refresh(target)
            self._audit(actor, target, "users.updated", before)
            await self.db.commit()
            return user_view(target)
        except Exception:
            await self.db.rollback()
            raise

    async def _revoke_sessions(self, user_id):
        await self.db.execute(
            update(UserSession)
            .where(UserSession.user_id == user_id, UserSession.revoked_at.is_(None))
            .values(revoked_at=datetime.now(UTC))
        )

    async def reset_password(self, actor, user_id, payload: PasswordReset):
        require_owner(actor)
        if not payload.confirmed:
            raise PermissionError("تغییر رمز به تأیید روشن نیاز دارد.")
        encoded = await run_in_threadpool(hash_password, payload.password.get_secret_value())
        try:
            await self._owner_write(actor)
            target = await self._target(user_id, payload.expected_revision)
            before = user_state(target)
            target.password_hash = encoded
            await self._revoke_sessions(target.id)
            await self.db.flush()
            await self.db.refresh(target)
            self._audit(actor, target, "users.password_reset", before)
            await self.db.commit()
            return user_view(target)
        except Exception:
            await self.db.rollback()
            raise

    async def audit(self, offset=0, limit=25, actor_id=None):
        filters = [AuditLog.actor_user_id == actor_id] if actor_id else []
        total = await self.db.scalar(select(func.count()).select_from(AuditLog).where(*filters))
        rows = (
            await self.db.execute(
                select(AuditLog, User.display_name)
                .outerjoin(User, User.id == AuditLog.actor_user_id)
                .where(*filters)
                .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
                .offset(offset)
                .limit(limit)
            )
        ).all()
        return [
            AuditView.model_validate(row).model_copy(update={"actor_name": name})
            for row, name in rows
        ], total
