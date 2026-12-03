"""Build a deny-all cPanel private-preview ZIP. Never uploads, configures or publishes a host."""

import argparse
import hashlib
import json
import re
import zipfile
from pathlib import Path

from php_port_fingerprint import ROOT, source_fingerprint


def package(foundation: Path, mariadb: Path):
    fingerprint = source_fingerprint()
    gates = []
    for path, state in (
        (foundation, "local-php-foundation-passed"),
        (mariadb, "local-real-mariadb-catalog-passed"),
    ):
        path = path.resolve(strict=True)
        if not path.is_relative_to(ROOT / ".artifacts/php-port"):
            raise ValueError("Only local PHP gate reports are accepted")
        report = json.loads(path.read_text(encoding="utf-8"))
        if (
            report.get("state") != state
            or report.get("source_fingerprint") != fingerprint
            or report.get("host_changed", report.get("hosting_changed")) is not False
        ):
            raise ValueError("Gate is stale, incomplete or from a different PHP source")
        gates.append(
            {
                "path": path.relative_to(ROOT).as_posix(),
                "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            }
        )
    if (
        report.get("backup_restore_checks", 0) < 18
        or report.get("migration_checks", 0) < 12
        or report.get("native_https_checks", 0) < 33
    ):
        raise ValueError("Real backup/restore and migration gates are required")
    payload = {}

    def add_tree(source, destination, allowed=None):
        source = source.resolve(strict=True)
        for file in sorted(source.rglob("*")):
            if file.is_symlink():
                raise ValueError("Linked package input refused")
            if not file.is_file():
                continue
            relative = file.relative_to(source).as_posix()
            if allowed and not allowed(file):
                continue
            name = destination + "/" + relative
            if name in payload or not file.resolve().is_relative_to(source):
                raise ValueError("Duplicate or escaping package path")
            payload[name] = file.read_bytes()

    add_tree(ROOT / "catalog-v2/dist", "public_html")
    runtime = payload.get("public_html/runtime-config.mjs", b"")
    if (
        b'"allowInsecureLocalhost":false' not in runtime
        or b'"apiBaseUrl":"/api/v1"' not in runtime
    ):
        raise ValueError(
            "Catalog must be rebuilt without --local-dev and use same-origin API"
        )
    add_tree(ROOT / "admin-v2/dist", "public_html/admin")
    if "public_html/admin/index.html" not in payload:
        raise ValueError("A built React admin is required")
    add_tree(ROOT / "backend-php/hosting/public_html", "public_html")
    if (
        not payload["public_html/.htaccess"]
        .decode()
        .startswith("# PRIVATE PREVIEW PACKAGE")
        or "Require all denied" not in payload["public_html/.htaccess"].decode()
    ):
        raise ValueError("Package may not disable its private access gate")
    for folder in ("src", "bin", "migrations", "resources"):
        add_tree(
            ROOT / "backend-php" / folder,
            "xpoint-private/app/" + folder,
            lambda file: file.suffix in {".php", ".sql", ".json"},
        )
    for name in ("bootstrap.php", ".htaccess"):
        payload["xpoint-private/app/" + name] = (
            ROOT / "backend-php" / name
        ).read_bytes()
    payload["INSTALL-PRIVATE.md"] = (
        ROOT / "docs/CPANEL_PRIVATE_INSTALL.md"
    ).read_bytes()
    payload["xpoint-private/.htaccess"] = b"Require all denied\nOptions -Indexes\n"
    for name, content in payload.items():
        if re.search(
            r"(^|/)(application|operations)\.json$|(^|/)\.env(?:$|\.)|\.pem$|\.key$",
            name,
        ) or re.search(r"\.(xlsx|csv|zip|log)$", name):
            raise ValueError(
                "Private configuration, customer data or secrets cannot enter this package"
            )
        if name.startswith("public_html/") and re.search(
            r"\.(sql|bak|ini)$|(^|/)(backend|tests|node_modules)/", name
        ):
            raise ValueError("Private source cannot enter public assets")
        if (
            name.endswith((".mjs", ".js", ".html"))
            and name.startswith("public_html/")
            and re.search(
                rb"https?://(?:docs\.google\.com/spreadsheets|script\.google\.com|drive\.google\.com)/",
                content,
            )
        ):
            raise ValueError("Legacy Google runtime dependency found in public output")
    entries = [
        {
            "path": name,
            "sha256": hashlib.sha256(content).hexdigest(),
            "size": len(content),
        }
        for name, content in sorted(payload.items())
    ]
    manifest = {
        "format_version": 1,
        "kind": "private-cpanel-preview",
        "public_release_ready": False,
        "source_fingerprint": fingerprint,
        "video_management": "on-hold-owner-request",
        "contains_real_data": False,
        "contains_credentials": False,
        "gates": gates,
        "files": entries,
    }
    encoded = json.dumps(
        manifest, ensure_ascii=False, sort_keys=True, indent=2
    ).encode()
    release = hashlib.sha256(encoded).hexdigest()[:12]
    directory = ROOT / ".artifacts/cpanel-packages" / release
    directory.mkdir(parents=True, exist_ok=False)
    archive = directory / ("xpoint-cpanel-private-" + release + ".zip")
    directories = {
        "xpoint-private/storage/",
        "xpoint-private/publications/",
        "xpoint-private/temporary/",
        "xpoint-private/backups/",
        "xpoint-private/recovery/",
    }
    for name in payload:
        parts = name.split("/")
        directories.update("/".join(parts[:i]) + "/" for i in range(1, len(parts)))
    with zipfile.ZipFile(archive, "x", compression=zipfile.ZIP_DEFLATED) as zip:
        for name in sorted(directories):
            item = zipfile.ZipInfo(name, (2026, 12, 3, 0, 0, 0))
            item.create_system = 3
            item.external_attr = (
                (0o40700 if name.startswith("xpoint-private/") else 0o40755) << 16
            ) | 0x10
            zip.writestr(item, b"")
        for name, content in sorted(
            (payload | {"PACKAGE-MANIFEST.json": encoded}).items()
        ):
            item = zipfile.ZipInfo(name, (2026, 12, 3, 0, 0, 0))
            item.create_system = 3
            item.external_attr = (
                0o100600 if name.startswith("xpoint-private/") else 0o100644
            ) << 16
            zip.writestr(item, content, compress_type=zipfile.ZIP_DEFLATED)
    # Read the completed archive, not just the input list, before reporting success.
    with zipfile.ZipFile(archive) as zip:
        if zip.testzip() is not None:
            raise ValueError("Completed private package is corrupt")
        for entry in entries:
            if hashlib.sha256(zip.read(entry["path"])).hexdigest() != entry["sha256"]:
                raise ValueError("Completed package checksum mismatch")
    receipt = {
        "state": "private-cpanel-package-prepared",
        "release": release,
        "archive": str(archive),
        "sha256": hashlib.sha256(archive.read_bytes()).hexdigest(),
        "files": len(entries),
        "public_access": "denied-by-default",
        "real_data_included": False,
        "host_changed": False,
        "public_release_ready": False,
    }
    (directory / "receipt.json").write_text(
        json.dumps(receipt, indent=2) + "\n", encoding="utf-8"
    )
    print(json.dumps(receipt))
    return receipt


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--foundation", type=Path, required=True)
    parser.add_argument("--mariadb", type=Path, required=True)
    args = parser.parse_args()
    package(args.foundation, args.mariadb)
