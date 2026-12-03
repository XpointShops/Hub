import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.core.config import Settings
from app.core.security import (
    DUMMY_PASSWORD_HASH,
    csrf_token,
    issue_session_token,
    login_bucket_key,
    session_token_digest,
    verify_password,
)
from app.models import AuditLog, LoginBucket, User, UserSession


class AuthenticationFailed(Exception):
    pass


class LoginRateLimited(Exception):
    def __init__(self, retry_after: int):
        self.retry_after = retry_after


@dataclass(frozen=True)
class Principal:
    user: User
    session: UserSession
    csrf: str


class AuthService:
    def __init__(self, db: AsyncSession, settings: Settings):
        self.db = db
        self.settings = settings

    async def _count_attempt(self, scope: str, value: str, window: datetime) -> int:
        statement = insert(LoginBucket).values(
            key_hash=login_bucket_key(scope, value, self.settings.secret_key),
            window_started_at=window,
            attempts=1,
        )
        statement = statement.on_conflict_do_update(
            index_elements=[LoginBucket.key_hash, LoginBucket.window_started_at],
            set_={"attempts": LoginBucket.attempts + 1},
        ).returning(LoginBucket.attempts)
        return (await self.db.execute(statement)).scalar_one()

    async def enforce_login_limit(self, username: str, client_ip: str, now: datetime) -> None:
        window_seconds = self.settings.login_window_seconds
        timestamp = int(now.timestamp())
        window = datetime.fromtimestamp(timestamp - timestamp % window_seconds, UTC)
        ip_count = await self._count_attempt("ip", client_ip, window)
        user_count = 0
        if ip_count <= self.settings.login_ip_limit:
            user_count = await self._count_attempt("username", username, window)
        await self.db.execute(
            delete(LoginBucket).where(LoginBucket.window_started_at < now - timedelta(days=2))
        )
        # Commit before password verification so failed attempts cannot roll back their limit.
        await self.db.commit()
        if ip_count > self.settings.login_ip_limit or user_count > self.settings.login_user_limit:
            raise LoginRateLimited(window_seconds - timestamp % window_seconds)

    async def login(self, username: str, password: str, client_ip: str) -> tuple[Principal, str]:
        now = datetime.now(UTC)
        await self.enforce_login_limit(username, client_ip, now)
        user = (
            await self.db.execute(select(User).where(User.username == username))
        ).scalar_one_or_none()
        encoded = user.password_hash if user is not None else DUMMY_PASSWORD_HASH
        valid = await run_in_threadpool(verify_password, password, encoded)
        if user is None or not valid or not user.is_active:
            await self.db.rollback()
            raise AuthenticationFailed
        # Password checks are expensive: do not hold a row lock while doing them. Recheck after
        # acquiring the lock so a concurrent password reset cannot issue a stale session.
        expected_hash = encoded
        user = (
            await self.db.execute(
                select(User)
                .where(User.id == user.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if user is None or not user.is_active or user.password_hash != expected_hash:
            await self.db.rollback()
            raise AuthenticationFailed
        token = issue_session_token()
        digest = session_token_digest(token)
        session = UserSession(
            id=uuid.uuid4(),
            user_id=user.id,
            token_digest=digest,
            expires_at=now + timedelta(seconds=self.settings.session_ttl_seconds),
        )
        self.db.add(session)
        user.last_login_at = now
        self.db.add(
            AuditLog(
                actor_user_id=user.id,
                action="auth.login",
                entity_type="user_session",
                entity_id=session.id,
            )
        )
        await self.db.commit()
        return Principal(user, session, csrf_token(digest, self.settings.secret_key)), token

    async def authenticate(self, token: str) -> Principal:
        try:
            digest = session_token_digest(token)
        except ValueError as exc:
            raise AuthenticationFailed from exc
        result = (
            await self.db.execute(
                select(UserSession, User)
                .join(User, User.id == UserSession.user_id)
                .where(UserSession.token_digest == digest)
            )
        ).one_or_none()
        if result is None:
            raise AuthenticationFailed
        session, user = result
        if (
            not user.is_active
            or session.revoked_at is not None
            or session.expires_at <= datetime.now(UTC)
        ):
            raise AuthenticationFailed
        return Principal(user, session, csrf_token(digest, self.settings.secret_key))

    async def logout(self, principal: Principal) -> None:
        principal.session.revoked_at = datetime.now(UTC)
        self.db.add(
            AuditLog(
                actor_user_id=principal.user.id,
                action="auth.logout",
                entity_type="user_session",
                entity_id=principal.session.id,
            )
        )
        await self.db.commit()
