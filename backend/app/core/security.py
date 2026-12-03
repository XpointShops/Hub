"""Self-hosted password and opaque-session primitives; no third-party identity service."""

import base64
import hashlib
import hmac
import re
import secrets
import threading

SCRYPT_N = 131072
SCRYPT_R = 8
SCRYPT_P = 1
SCRYPT_MEMORY_LIMIT = 256 * 1024 * 1024
TOKEN_PATTERN = re.compile(r"[A-Za-z0-9_-]{43}\Z")
_password_slots = threading.BoundedSemaphore(2)


def _derive_key(password: str, salt: bytes) -> bytes:
    # Bound memory-heavy work per worker. HTTP handlers call this in a thread, not the event loop.
    with _password_slots:
        return hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=SCRYPT_N,
            r=SCRYPT_R,
            p=SCRYPT_P,
            dklen=32,
            maxmem=SCRYPT_MEMORY_LIMIT,
        )


def _encode(value: bytes) -> str:
    return base64.b64encode(value).decode("ascii")


def hash_password(password: str) -> str:
    if not 12 <= len(password) <= 128 or len(password.encode("utf-8")) > 512:
        raise ValueError("رمز عبور باید بین ۱۲ تا ۱۲۸ نویسه باشد.")
    salt = secrets.token_bytes(16)
    digest = _derive_key(password, salt)
    return f"scrypt${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}${_encode(salt)}${_encode(digest)}"


def verify_password(password: str, encoded: str) -> bool:
    if not isinstance(password, str) or len(password) > 128 or len(encoded) > 255:
        return False
    try:
        algorithm, n, r, p, salt64, digest64 = encoded.split("$")
        if (algorithm, n, r, p) != ("scrypt", str(SCRYPT_N), str(SCRYPT_R), str(SCRYPT_P)):
            return False
        salt = base64.b64decode(salt64, validate=True)
        expected = base64.b64decode(digest64, validate=True)
        if len(salt) != 16 or len(expected) != 32:
            return False
        actual = _derive_key(password, salt)
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError):
        return False


# This is not a real credential: it gives unknown usernames the same expensive verification path.
DUMMY_PASSWORD_HASH = (
    f"scrypt${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}${_encode(bytes(16))}${_encode(bytes(32))}"
)


def issue_session_token() -> str:
    return secrets.token_urlsafe(32)


def session_token_digest(token: str) -> str:
    if not TOKEN_PATTERN.fullmatch(token):
        raise ValueError("invalid session token")
    return hashlib.sha256(token.encode("ascii")).hexdigest()


def csrf_token(token_digest: str, secret: str) -> str:
    return hmac.new(
        secret.encode("utf-8"),
        ("csrf:" + token_digest).encode("ascii"),
        hashlib.sha256,
    ).hexdigest()


def login_bucket_key(scope: str, value: str, secret: str) -> str:
    return hmac.new(
        secret.encode("utf-8"),
        f"login:{scope}:{value}".encode(),
        hashlib.sha256,
    ).hexdigest()
