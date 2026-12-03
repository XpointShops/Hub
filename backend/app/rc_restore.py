"""Verify the restored synthetic media and release files in an empty isolated container."""

import hashlib
import json
import sys
import tarfile
import tempfile
from pathlib import Path, PurePosixPath

from app.schemas.publishing import SNAPSHOT_ADAPTER
from app.services.media_store import KEY, VIDEO_KEY
from app.services.snapshot_store import SnapshotStore


def extract_storage(reader, root):
    entries = reader.getmembers()
    seen = set()
    private_roots = {"media", "publications"}
    directory_roots = set()
    for item in entries:
        path = PurePosixPath(item.name)
        if (
            path.is_absolute()
            or not path.parts
            or path.parts[0] not in private_roots
            or ".." in path.parts
            or path in seen
            or not (item.isfile() or item.isdir())
        ):
            raise ValueError("Unexpected file backup entry")
        seen.add(path)
        if len(path.parts) == 1 and item.isdir():
            directory_roots.add(path.name)
    if directory_roots != private_roots:
        raise ValueError("Expected both private storage directories")
    # The data filter removes archive directory modes. Precreate only the two
    # roots in this new temp directory so umask 022 cannot turn them into 0755.
    for directory in private_roots:
        (root / directory).mkdir(mode=0o700)
    reader.extractall(root, members=entries, filter="data")
    return len(seen)


def restore(expected_sha):
    with tempfile.TemporaryDirectory(prefix="xpoint-rc-restore-") as temporary:
        root = Path(temporary)
        archive = root / "archive.tar"
        content = sys.stdin.buffer.read(32 * 1024 * 1024 + 1)
        if len(content) > 32 * 1024 * 1024 or hashlib.sha256(content).hexdigest() != expected_sha:
            raise ValueError("Restored file archive exceeds bound or checksum differs")
        archive.write_bytes(content)
        with tarfile.open(archive, mode="r:") as reader:
            restored_files = extract_storage(reader, root)
        store = SnapshotStore(root / "publications", read_only=True)
        pointer = store.current()
        if pointer is None:
            raise ValueError("Restored pointer is missing")
        manifest = store.verify(pointer.version)
        snapshot = SNAPSHOT_ADAPTER.validate_json(
            store.verified_file(pointer.version, "data.json", manifest)
        )
        if len(snapshot.products) != 1 or snapshot.products[0].sku != "RC-0001":
            raise ValueError("Only the synthetic Staging dataset can be restored by this probe")
        private = []
        for path in (root / "media").rglob("*"):
            if path.is_file():
                relative = path.relative_to(root / "media").as_posix()
                if not (KEY.fullmatch(relative) or VIDEO_KEY.fullmatch(relative)):
                    raise ValueError("Unrecognized private media file")
                private.append(hashlib.sha256(path.read_bytes()).hexdigest())
        if len(private) != 4 or not all(
            row["sha256"] in private
            for name, row in manifest["files"].items()
            if name != "data.json"
        ):
            raise ValueError("Private photo/video and published media do not reconcile")
        print(
            json.dumps(
                {
                    "restored_files": restored_files,
                    "verified_private_variants": len(private),
                    "verified_snapshot": pointer.version,
                    "scope": "synthetic",
                }
            )
        )


if __name__ == "__main__":
    restore(sys.argv[1])
