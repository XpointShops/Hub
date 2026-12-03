"""Standard-library-only release checks and host-side staging secret generation."""

import argparse
import hashlib
import json
import os
import re
import secrets
import subprocess
from pathlib import Path, PurePosixPath
from urllib.parse import urlsplit

FULL_STACK_FILES = {
    "admin-v2/Dockerfile",
    "admin-v2/package-lock.json",
    "admin-v2/src/main.tsx",
    "docker-compose.admin-staging.yml",
    "infra/nginx/admin-staging.conf",
    "infra/nginx/admin-security-headers.conf",
}
CATALOG_FILES = {
    "catalog-v2/Dockerfile",
    "catalog-v2/build.mjs",
    "catalog-v2/browser-hooks.txt",
    "catalog-v2/legacy/app.js",
    "catalog-v2/legacy/index.html",
    "catalog-v2/legacy/styles.css",
    "docker-compose.catalog-staging.yml",
    "infra/nginx/catalog-staging.conf",
}
FRONTEND_KINDS = {"private-fullstack-staging", "private-catalog-staging"}


def verify_release(root: Path) -> dict:
    root = root.resolve(strict=True)
    manifest_path = root / "release-manifest.json"
    if manifest_path.is_symlink() or manifest_path.stat().st_size > 2 * 1024 * 1024:
        raise ValueError("Invalid release manifest")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    files = manifest.get("files", {})
    if (
        manifest.get("format_version") != 1
        or manifest.get("kind") not in {"backend-staging-only", *FRONTEND_KINDS}
        or not isinstance(files, dict)
        or not 1 <= len(files) <= 2000
    ):
        raise ValueError("Unsupported staging release")
    if manifest["kind"] in FRONTEND_KINDS and not FULL_STACK_FILES.issubset(files):
        raise ValueError("Incomplete private full-stack release")
    if manifest["kind"] == "private-catalog-staging" and not CATALOG_FILES.issubset(files):
        raise ValueError("Incomplete private catalog release")
    lines = []
    for relative, checksum in sorted(files.items()):
        path = PurePosixPath(relative)
        if (
            path.is_absolute()
            or ".." in path.parts
            or "\\" in relative
            or not re.fullmatch(r"[a-f0-9]{64}", str(checksum))
        ):
            raise ValueError("Unsafe release entry")
        target = root.joinpath(*path.parts)
        if target.is_symlink() or not target.resolve(strict=True).is_relative_to(root):
            raise ValueError("Release entry escapes the release directory")
        if target.stat().st_size > 5 * 1024 * 1024:
            raise ValueError("Unexpectedly large source file")
        if hashlib.sha256(target.read_bytes()).hexdigest() != checksum:
            raise ValueError(f"Release checksum mismatch: {relative}")
        lines.append(f"{relative}\0{checksum}\n")
    digest = hashlib.sha256("".join(lines).encode()).hexdigest()
    if manifest.get("content_sha256") != digest or manifest.get("release_id") != digest[:12]:
        raise ValueError("Release identity mismatch")
    return manifest


def initialize_env(root: Path, origin: str = "https://catalog.apps.xpoint.ir") -> Path:
    root = root.resolve(strict=True)
    manifest = verify_release(root)
    parsed = urlsplit(origin)
    if (
        parsed.scheme != "https"
        or not re.fullmatch(r"[a-zA-Z0-9.-]+", parsed.hostname or "")
        or parsed.username is not None
        or parsed.password is not None
        or parsed.path not in {"", "/"}
        or parsed.query
        or parsed.fragment
        or any(c.isspace() or ord(c) < 32 for c in origin)
    ):
        raise ValueError("Provide an HTTPS origin without a path or credentials")
    origin = f"https://{parsed.netloc}"
    password, secret = secrets.token_hex(32), secrets.token_hex(32)
    values = {
        "APP_ENV": "staging",
        "APP_SECRET_KEY": secret,
        "APP_DATABASE_URL": f"postgresql+asyncpg://xpoint_staging:{password}@postgres:5432/xpoint_staging",
        "APP_DATABASE_MIGRATION_URL": f"postgresql+psycopg://xpoint_staging:{password}@postgres:5432/xpoint_staging",
        "APP_CORS_ORIGINS": origin,
        "APP_TRUSTED_HOSTS": f"127.0.0.1,localhost,api,{parsed.hostname}",
        "APP_LOG_LEVEL": "INFO",
        "POSTGRES_DB": "xpoint_staging",
        "POSTGRES_USER": "xpoint_staging",
        "POSTGRES_PASSWORD": password,
        "XPOINT_RELEASE_ID": manifest["release_id"],
    }
    if manifest["kind"] in FRONTEND_KINDS:
        if not hasattr(os, "getuid") or os.getuid() <= 0 or os.getgid() <= 0:
            raise ValueError(
                "Initialize private full-stack env as a non-root Linux deployment user"
            )
        values["XPOINT_TLS_UID"], values["XPOINT_TLS_GID"] = str(os.getuid()), str(os.getgid())
    destination = root / ".env.staging"
    # O_EXCL prevents overwriting an existing environment file or following an existing symlink.
    descriptor = os.open(destination, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8", newline="\n") as stream:
        stream.write("".join(f"{key}={value}\n" for key, value in values.items()))
    return destination


def initialize_private_tls(root: Path) -> Path:
    """Localhost-only test certificate. Never configures SSH, system trust, DNS or a public site."""
    root = root.resolve(strict=True)
    if verify_release(root)["kind"] not in FRONTEND_KINDS:
        raise ValueError("TLS preparation requires a private full-stack release")
    if not hasattr(os, "getuid") or os.getuid() <= 0:
        raise ValueError("Prepare TLS as the non-root Linux deployment user")
    directory = root / ".private-tls"
    directory.mkdir(
        mode=0o700
    )  # Refuse existing directories/symlinks; never replace existing keys.
    key, certificate = directory / "server.key", directory / "server.crt"
    try:
        subprocess.run(
            [
                "openssl",
                "req",
                "-x509",
                "-newkey",
                "rsa:3072",
                "-nodes",
                "-days",
                "14",
                "-keyout",
                str(key),
                "-out",
                str(certificate),
                "-subj",
                "/CN=localhost",
                "-addext",
                "subjectAltName=DNS:localhost,IP:127.0.0.1",
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )
    except (subprocess.CalledProcessError, OSError) as exc:
        raise ValueError(
            "Local test TLS generation failed; no existing certificate was overwritten"
        ) from exc
    key.chmod(0o600)
    certificate.chmod(0o644)
    return directory


def main():
    parser = argparse.ArgumentParser(
        description="Private backend staging helper; no SSH credentials"
    )
    parser.add_argument("command", choices=["verify", "init-env", "init-tls"])
    parser.add_argument("--root", type=Path, default=Path.cwd())
    parser.add_argument("--origin", default="https://catalog.apps.xpoint.ir")
    arguments = parser.parse_args()
    try:
        if arguments.command == "verify":
            manifest = verify_release(arguments.root)
            print(
                f"Verified {manifest['kind']} release {manifest['release_id']}: "
                f"{len(manifest['files'])} files"
            )
        elif arguments.command == "init-env":
            initialize_env(arguments.root, arguments.origin)
            print("Created private .env.staging; no secret values are displayed.")
        else:
            initialize_private_tls(arguments.root)
            print("Created localhost-only test TLS files; no key values are displayed.")
    except (ValueError, OSError, KeyError, TypeError) as exc:
        parser.exit(1, f"Staging preparation failed: {exc}\n")


if __name__ == "__main__":
    main()
