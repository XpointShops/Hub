"""Private offline migration transport. No DB, external network, or source mutation.

Business data is deliberately separate from the deployable source archive. Exports
contain only the approved plan/manifest and sanitized image variants; an unresolved
video is listed explicitly, never silently published or replaced with its Drive URL.
"""

import argparse
import gzip
import hashlib
import io
import json
import os
import re
import stat
import tarfile
from pathlib import Path, PurePosixPath

from app.services.media_store import KEY, VIDEO_KEY, PrivateMediaStore, blob_definition
from app.services.migration_bundle import MigrationBundle, approved_document, processed_variants
from app.services.snapshot_store import canonical, digest

MAX_PAYLOAD = 256 * 1024 * 1024
MAX_DOCUMENT = 16 * 1024 * 1024


def linked(path):
    return path.is_symlink() or (hasattr(path, "is_junction") and path.is_junction())


def read_bounded(path, maximum):
    path = Path(path)
    if any(linked(part) for part in (path, *path.parents)):
        raise ValueError("Linked payload paths are refused")
    flags = os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0)
    descriptor = os.open(path, flags)
    with os.fdopen(descriptor, "rb") as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= maximum:
            raise ValueError("Invalid payload file type or size")
        content = stream.read(maximum + 1)
    if len(content) != info.st_size:
        raise ValueError("Payload file changed during read")
    return content


def export_payload(plan_path, media_path, source_root, output, *, plan_sha256, media_sha256):
    plan_bytes = read_bounded(plan_path, MAX_DOCUMENT)
    media_bytes = read_bounded(media_path, 2 * 1024 * 1024)
    plan, media = json.loads(plan_bytes), json.loads(media_bytes)
    bundle = MigrationBundle(
        plan, media, expected_plan_sha256=plan_sha256, expected_media_sha256=media_sha256
    )
    store = PrivateMediaStore(source_root, read_only=True)
    documents = {"approved-plan.json": plan_bytes, "media-manifest.json": media_bytes}
    names = set(documents)
    for file in bundle.files.values():
        if processed_variants(file):
            names.update("media/" + key for key in file["storage_keys"].values())

    def content(name):
        return (
            documents[name] if name in documents else store.read_blob(name.removeprefix("media/"))
        )

    files = {}
    for name in sorted(names):
        data = content(name)
        files[name] = {"size": len(data), "sha256": digest(data)}
    if sum(row["size"] for row in files.values()) > MAX_PAYLOAD:
        raise ValueError("Migration payload exceeds safe bound")
    manifest = {
        "format_version": 1,
        "kind": "xpoint-private-migration-payload",
        "plan_sha256": plan_sha256,
        "media_sha256": media_sha256,
        "expected": bundle.expected_counts(),
        "files": files,
        "excluded_pending_files": sorted({task["source_file_id"] for task in bundle.pending}),
    }
    manifest["payload_sha256"] = digest(canonical(manifest))
    archive_files = {**files, "manifest.json": None}
    directories = {"payload"}
    for name in archive_files:
        directories.update(
            "payload/" + str(parent) for parent in PurePosixPath(name).parents if str(parent) != "."
        )
    output = Path(output)
    # Exclusive creation means a source file, prior archive or symlink is never replaced.
    descriptor = os.open(output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "wb") as raw:
        with gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0) as compressed:
            with tarfile.open(fileobj=compressed, mode="w|") as archive:
                for name in sorted(directories):
                    info = tarfile.TarInfo(name)
                    info.type, info.mode = tarfile.DIRTYPE, 0o755
                    archive.addfile(info)
                for name in sorted(archive_files):
                    data = canonical(manifest) if name == "manifest.json" else content(name)
                    if name != "manifest.json" and (
                        digest(data) != files[name]["sha256"] or len(data) != files[name]["size"]
                    ):
                        raise ValueError("Private source changed during packaging")
                    info = tarfile.TarInfo("payload/" + name)
                    info.mode, info.size = 0o644, len(data)
                    archive.addfile(info, io.BytesIO(data))
        raw.flush()
        os.fsync(raw.fileno())
    with output.open("rb") as stream:
        archive_sha256 = hashlib.file_digest(stream, "sha256").hexdigest()
    return {
        "archive": str(output),
        "archive_sha256": archive_sha256,
        "payload_sha256": manifest["payload_sha256"],
        "files": len(archive_files),
        "expected": manifest["expected"],
        "excluded_pending_files": len(manifest["excluded_pending_files"]),
        "applied_to_database": False,
    }


class MigrationPayload:
    def __init__(self, root, expected_sha256):
        root = Path(root)
        if (
            not root.is_absolute()
            or root.parent == root
            or any(linked(p) for p in (root, *root.parents))
        ):
            raise ValueError("A specific non-linked absolute payload root is required")
        self.root = root.resolve(strict=True)
        if not self.root.is_dir():
            raise ValueError("A real payload directory is required")
        manifest = json.loads(read_bounded(self.root / "manifest.json", 2 * 1024 * 1024))
        approved_document(manifest, "payload_sha256", expected_sha256)
        if (
            manifest.get("kind") != "xpoint-private-migration-payload"
            or type(manifest.get("format_version")) is not int
            or manifest["format_version"] != 1
            or not isinstance(manifest.get("files"), dict)
            or not 2 <= len(manifest["files"]) <= 4002
        ):
            raise ValueError("Invalid payload manifest")
        self.files, total = manifest["files"], 0
        for name, row in self.files.items():
            if name not in {"approved-plan.json", "media-manifest.json"} and (
                not name.startswith("media/")
                or (KEY.fullmatch(name[6:]) is None and VIDEO_KEY.fullmatch(name[6:]) is None)
            ):
                raise ValueError("Unexpected payload path")
            maximum = (
                MAX_DOCUMENT
                if name == "approved-plan.json"
                else 2 * 1024 * 1024
                if name == "media-manifest.json"
                else blob_definition(name[6:])[1]
            )
            if (
                not isinstance(row, dict)
                or set(row) != {"size", "sha256"}
                or type(row["size"]) is not int
                or not 0 < row["size"] <= maximum
                or not isinstance(row["sha256"], str)
                or not re.fullmatch(r"[a-f0-9]{64}", row["sha256"])
            ):
                raise ValueError("Invalid payload entry size/hash")
            total += row["size"]
            if total > MAX_PAYLOAD:
                raise ValueError("Migration payload exceeds safe bound")
            data = read_bounded(self.root.joinpath(*PurePosixPath(name).parts), maximum)
            if len(data) != row["size"] or digest(data) != row["sha256"]:
                raise ValueError("Migration payload checksum mismatch")
        if total > MAX_PAYLOAD:
            raise ValueError("Migration payload exceeds safe bound")
        actual = set()
        for path in self.root.rglob("*"):
            if linked(path):
                raise ValueError("Linked payload content is refused")
            if path.is_file():
                actual.add(path.relative_to(self.root).as_posix())
        if actual != set(self.files) | {"manifest.json"}:
            raise ValueError("Unexpected or missing payload files")
        plan = json.loads(read_bounded(self.root / "approved-plan.json", MAX_DOCUMENT))
        media = json.loads(read_bounded(self.root / "media-manifest.json", 2 * 1024 * 1024))
        self.bundle = MigrationBundle(
            plan,
            media,
            expected_plan_sha256=manifest["plan_sha256"],
            expected_media_sha256=manifest["media_sha256"],
        )
        expected_names = {"approved-plan.json", "media-manifest.json"} | {
            "media/" + key
            for file in self.bundle.files.values()
            if processed_variants(file)
            for key in file["storage_keys"].values()
        }
        if (
            set(self.files) != expected_names
            or manifest.get("expected") != self.bundle.expected_counts()
        ):
            raise ValueError("Payload does not reconcile with its approved plan/media")
        if manifest.get("excluded_pending_files") != sorted(
            {t["source_file_id"] for t in self.bundle.pending}
        ):
            raise ValueError("Pending media must be reported, never silently dropped")
        self.manifest = manifest

    def materialize_source_store(self, destination):
        # A readonly exported payload may have a different owner. Re-create only
        # verified sanitized blobs in a new app-owned private temporary directory.
        destination = Path(destination)
        destination.mkdir(mode=0o700)
        store = PrivateMediaStore(destination)
        for file in self.bundle.files.values():
            if not processed_variants(file):
                continue
            for key in file["storage_keys"].values():
                data = read_bounded(self.root / "media" / key, blob_definition(key)[1])
                if store.write_verified_blob(key, data) != key:
                    raise ValueError("Sanitized source differs from approved blob")
        return store


def main():
    parser = argparse.ArgumentParser(description="Private offline migration payload, no DB/network")
    parser.add_argument("command", choices=("export", "verify"))
    parser.add_argument("--plan", type=Path)
    parser.add_argument("--media-manifest", type=Path)
    parser.add_argument("--source-media-root", type=Path)
    parser.add_argument("--plan-sha256")
    parser.add_argument("--media-sha256")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--root", type=Path)
    parser.add_argument("--payload-sha256")
    args = parser.parse_args()
    if args.command == "export":
        if any(
            getattr(args, field) is None
            for field in (
                "plan",
                "media_manifest",
                "source_media_root",
                "plan_sha256",
                "media_sha256",
                "output",
            )
        ):
            parser.error("Explicit approved input paths/checksums and a new output are required")
        result = export_payload(
            args.plan,
            args.media_manifest,
            args.source_media_root,
            args.output,
            plan_sha256=args.plan_sha256,
            media_sha256=args.media_sha256,
        )
    else:
        if args.root is None or args.payload_sha256 is None:
            parser.error("An explicit payload root and independent approved checksum are required")
        payload = MigrationPayload(args.root, args.payload_sha256)
        result = {
            "verified": True,
            "payload_sha256": payload.manifest["payload_sha256"],
            "expected": payload.bundle.expected_counts(),
            "applied_to_database": False,
        }
    print(json.dumps(result))


if __name__ == "__main__":
    main()
