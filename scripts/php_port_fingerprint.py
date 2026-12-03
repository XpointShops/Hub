"""Bind local gates and private packages to the exact executable PHP/SQL/template source."""

import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def source_fingerprint():
    base = ROOT / "backend-php"
    files = [base / "bootstrap.php", base / ".htaccess"]
    for folder in ("src", "bin", "migrations", "resources", "hosting"):
        files.extend(file for file in (base / folder).rglob("*") if file.is_file())
    entries = []
    for file in sorted(files):
        if file.is_symlink() or not file.resolve().is_relative_to(base.resolve()):
            raise ValueError("Linked PHP source cannot enter a test receipt")
        entries.append(
            {
                "path": file.relative_to(ROOT).as_posix(),
                "sha256": hashlib.sha256(file.read_bytes()).hexdigest(),
            }
        )
    return hashlib.sha256(
        json.dumps(entries, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()
