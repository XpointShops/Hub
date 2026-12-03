"""Disposable, network-free recovery proof for an approved private data copy.

No database, live storage, credentials or production path is opened by this module.
"""

import hashlib
import json
import re
import sys
import tarfile
import tempfile
from pathlib import Path

from app.rc_restore import extract_storage
from app.schemas.publishing import SNAPSHOT_ADAPTER
from app.services.media_store import PrivateMediaStore
from app.services.snapshot_store import SnapshotStore

MAX_ARCHIVE = 128 * 1024 * 1024


def verify_storage(root, expected_sha, public_count, private_count):
    if not re.fullmatch(r"[a-f0-9]{64}", expected_sha):
        raise ValueError("An independently recorded dataset SHA is required")
    if any(
        type(value) is not int or not 0 < value <= 100000 for value in (public_count, private_count)
    ):
        raise ValueError("Exact positive approved-copy counts are required")
    store = SnapshotStore(root / "publications", read_only=True)
    if store.journal() is not None:
        raise ValueError("Unfinished publication cannot be accepted as a recovery point")
    pointer = store.current()
    if (
        pointer is None
        or pointer.data_sha256 != expected_sha
        or pointer.product_count != public_count
    ):
        raise ValueError("Restored pointer differs from the independently recorded copy")
    manifest = store.verify(pointer.version)
    snapshot = SNAPSHOT_ADAPTER.validate_json(
        store.verified_file(pointer.version, "data.json", manifest)
    )
    if len(snapshot.products) != public_count:
        raise ValueError("Restored public dataset count differs")
    media = PrivateMediaStore(root / "media", read_only=True)
    checksums = set()
    variants = 0
    for path in media.root.rglob("*"):
        if path.is_symlink():
            raise ValueError("Linked private backup entries are not allowed")
        if path.is_file():
            # The normal store validates the SHA-named key, ownership, size and bytes.
            content = media.read_blob(path.relative_to(media.root).as_posix())
            checksums.add(hashlib.sha256(content).hexdigest())
            variants += 1
    if variants != private_count or any(
        value["sha256"] not in checksums
        for name, value in manifest["files"].items()
        if name != "data.json"
    ):
        raise ValueError("Private variants and published image/video copies do not reconcile")
    return {
        "verified_private_variants": variants,
        "public_product_count": public_count,
        "verified_snapshot": pointer.version,
        "data_sha256": expected_sha,
        "scope": "restored approved copy in a disposable network-free container",
    }


def restore(stream, archive_sha, expected_sha, public_count, private_count):
    if not re.fullmatch(r"[a-f0-9]{64}", archive_sha):
        raise ValueError("An independently recorded archive SHA is required")
    with tempfile.TemporaryDirectory(prefix="xpoint-data-recovery-") as temporary:
        root = Path(temporary)
        archive = root / "storage.tar"
        digest, total = hashlib.sha256(), 0
        with archive.open("xb") as target:
            while chunk := stream.read(1024 * 1024):
                total += len(chunk)
                if total > MAX_ARCHIVE:
                    raise ValueError("Private-copy archive exceeds recovery bound")
                digest.update(chunk)
                target.write(chunk)
        if digest.hexdigest() != archive_sha:
            raise ValueError("Private-copy archive SHA differs")
        with tarfile.open(archive, mode="r:") as reader:
            entries = reader.getmembers()
            if len(entries) > 10000 or sum(row.size for row in entries) > MAX_ARCHIVE:
                raise ValueError("Private-copy archive entries exceed recovery bounds")
            count = extract_storage(reader, root)
        return {
            "restored_entries": count,
            **verify_storage(root, expected_sha, public_count, private_count),
        }


if __name__ == "__main__":
    try:
        if len(sys.argv) != 5:
            raise ValueError("Provide archive SHA, approved dataset SHA and two exact counts")
        print(
            json.dumps(
                restore(
                    sys.stdin.buffer, sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
                ),
                sort_keys=True,
            )
        )
    except Exception as error:
        raise SystemExit("Private data recovery failed: " + type(error).__name__) from None
