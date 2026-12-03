"""Non-secret last-success receipts shared by the host CLI and backend contract tests.

Standard library only: no Docker, subprocess, database, application settings or credentials.
The API does not expose a writer endpoint.
"""

import json
import os
import re
import stat
import tempfile
from datetime import UTC, datetime
from pathlib import Path

HASH = re.compile(r"[a-f0-9]{64}\Z")


def checked_path(path, *, directory=False):
    path = Path(path)
    if not path.is_absolute() or path != path.resolve(strict=True) or path.parent == path:
        raise ValueError("Use a specific absolute receipt path without links")
    if any(
        item.is_symlink() or (hasattr(item, "is_junction") and item.is_junction())
        for item in (path, *path.parents)
    ):
        raise ValueError("Linked receipt paths are not allowed")
    info = path.stat()
    if not (stat.S_ISDIR if directory else stat.S_ISREG)(info.st_mode):
        raise ValueError("Invalid receipt file or directory type")
    if os.name == "posix" and (info.st_uid != os.getuid() or info.st_mode & 0o022):
        raise ValueError("Receipt path must be operator-owned and not publicly writable")
    return path


def status_directory(path):
    return checked_path(path, directory=True)


def write_status_receipt(root, operation, checksum):
    """Only a last-success receipt, never a dump, env, log or server path."""
    root = status_directory(root)
    if (
        operation not in {"backup", "restore-rehearsal"}
        or not isinstance(checksum, str)
        or not HASH.fullmatch(checksum)
    ):
        raise ValueError("Invalid recovery receipt")
    destination = root / f"last-{operation}.json"
    if destination.exists() or destination.is_symlink():
        prior = checked_path(destination)
        if prior.stat().st_size > 8192 or prior.stat().st_nlink != 1:
            raise ValueError("Refusing unrelated receipt file")
        old = json.loads(prior.read_text())
        if (
            not isinstance(old, dict)
            or set(old) != {"format", "operation", "completed_at", "manifest_sha256"}
            or old["format"] != "xpoint-recovery-receipt/1"
            or old["operation"] != operation
            or not isinstance(old["manifest_sha256"], str)
            or not HASH.fullmatch(old["manifest_sha256"])
        ):
            raise ValueError("Refusing to replace an unrelated file")
    data = {
        "format": "xpoint-recovery-receipt/1",
        "operation": operation,
        "completed_at": datetime.now(UTC).isoformat(),
        "manifest_sha256": checksum,
    }
    descriptor, temporary = tempfile.mkstemp(prefix=".recovery-receipt-", dir=root)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            json.dump(data, handle, sort_keys=True)
            handle.flush()
            os.fsync(handle.fileno())
        # Non-secret metadata only; API's different UID reads through an explicit RO mount.
        os.chmod(temporary, 0o644)
        os.replace(temporary, destination)
        if os.name == "posix":
            directory = os.open(root, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(directory)
            finally:
                os.close(directory)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)  # Only the temporary file created above.
