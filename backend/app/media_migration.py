"""Offline, private media reconciliation. Never fetches a URL or mutates a DB/source.

Provider metadata is not trusted as an image decoder. Every local image passes the
same isolated, bounded conversion used by the admin upload API before it is ready.
Videos pass the same bounded, metadata-free first-party encoder as admin uploads.
"""

import argparse
import hashlib
import json
import os
import re
import stat
from pathlib import Path

from app.services.images import (
    CONTENT_TYPES,
    ImageInvalid,
    ImageProcessingUnavailable,
    prepare_image,
)
from app.services.media_store import MediaStoreConflict, MediaStoreUnavailable, PrivateMediaStore
from app.services.videos import VideoProcessingUnavailable, detect_video_type, prepare_video
from app.video_worker import PROCESSING_VERSION as VIDEO_PROCESSING_VERSION

IDENTITY = re.compile(r"[A-Za-z0-9_-]{10,160}\Z")


def private_directory(path):
    path = Path(path)
    if not path.is_absolute() or path.parent == path:
        raise ValueError("A specific absolute private directory is required")
    for part in (path, *path.parents):
        if part.is_symlink() or (hasattr(part, "is_junction") and part.is_junction()):
            raise ValueError("Linked media paths are refused")
    if not path.is_dir():
        raise ValueError("Private source must be a directory")
    return path.resolve(strict=True)


def reconcile_media(metadata, raw_root: Path, store: PrivateMediaStore):
    if (
        not isinstance(metadata, dict)
        or set(metadata) != {"format_version", "files"}
        or type(metadata["format_version"]) is not int
        or metadata["format_version"] != 1
        or not isinstance(metadata["files"], list)
        or not 1 <= len(metadata["files"]) <= 2000
    ):
        raise ValueError("Invalid bounded media metadata")
    raw_root = private_directory(raw_root)
    seen, checked = set(), []
    # Validate the complete plan first, before processing any untrusted bytes.
    for entry in metadata["files"]:
        if not isinstance(entry, dict) or set(entry) != {
            "id",
            "mime_type",
            "size",
            "kind",
            "original_name",
            "required_for_public",
        }:
            raise ValueError("Unexpected media metadata fields")
        identity, kind, size = entry["id"], entry["kind"], entry["size"]
        if (
            not isinstance(identity, str)
            or not IDENTITY.fullmatch(identity)
            or identity in seen
            or not isinstance(kind, str)
            or kind not in {"image", "video"}
            or type(size) is not int
            or not 0 < size <= (10 * 1024 * 1024 if kind == "image" else 64 * 1024 * 1024)
            or not isinstance(entry["original_name"], str)
            or len(entry["original_name"]) > 1000
            or type(entry["required_for_public"]) is not bool
            or (kind == "image" and entry["mime_type"] not in CONTENT_TYPES.values())
            or (kind == "video" and entry["mime_type"] not in {"video/mp4", "video/webm"})
        ):
            raise ValueError("Invalid or duplicate media identity/type/size")
        seen.add(identity)
        checked.append(entry)
    records, prepared = [], {}
    for entry in checked:
        row = {**entry, "local_file": entry["id"] + ".bin"}
        file = raw_root / row["local_file"]
        descriptor = None
        try:
            if file.is_symlink() or (hasattr(file, "is_junction") and file.is_junction()):
                raise ValueError("Linked media source refused")
            descriptor = os.open(
                file, os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0)
            )
            with os.fdopen(descriptor, "rb") as stream:
                descriptor = None
                info = os.fstat(stream.fileno())
                if not stat.S_ISREG(info.st_mode) or info.st_size != entry["size"]:
                    raise ValueError("Local source size differs from provider metadata")
                content = stream.read(entry["size"] + 1)
            if len(content) != entry["size"]:
                raise ValueError("Local source changed during read")
            source_sha = hashlib.sha256(content).hexdigest()
            row["source_sha256"] = source_sha
            if entry["kind"] == "video":
                video = prepare_video(content, detect_video_type(content))
                keys = store.write_video(video)
                for variant in ("main", "poster"):
                    if hashlib.sha256(store.read_blob(keys[variant])).hexdigest() != getattr(
                        video, variant + "_sha256"
                    ):
                        raise MediaStoreConflict("Prepared video checksum mismatch")
                row.update(
                    status="video_processed_private",
                    processing_version=VIDEO_PROCESSING_VERSION,
                    source_content_type=video.source_type,
                    storage_keys=keys,
                    width=video.width,
                    height=video.height,
                    poster_width=video.poster_width,
                    poster_height=video.poster_height,
                    duration_ms=video.duration_ms,
                    has_audio=video.has_audio,
                    main_sha256=video.main_sha256,
                    poster_sha256=video.poster_sha256,
                )
            else:
                cache_key = (source_sha, entry["mime_type"])
                if cache_key not in prepared:
                    image = prepare_image(content, entry["mime_type"])
                    keys = store.write_image(image)
                    # A successful write must be readable through the same checksum guards.
                    assert (
                        hashlib.sha256(store.read_blob(keys["main"])).hexdigest()
                        == image.main_sha256
                    )
                    assert (
                        hashlib.sha256(store.read_blob(keys["thumb"])).hexdigest()
                        == image.thumb_sha256
                    )
                    prepared[cache_key] = {
                        "storage_keys": keys,
                        "width": image.width,
                        "height": image.height,
                        "thumb_width": image.thumb_width,
                        "thumb_height": image.thumb_height,
                        "main_sha256": image.main_sha256,
                        "thumb_sha256": image.thumb_sha256,
                        "source_width": image.source_width,
                        "source_height": image.source_height,
                    }
                row.update(prepared[cache_key], status="image_processed_private")
        except FileNotFoundError:
            row["status"] = "missing_local_source"
        except (ValueError, ImageInvalid):
            row["status"] = "invalid_local_source"
        except (OSError, ImageProcessingUnavailable, VideoProcessingUnavailable):
            row["status"] = "local_processing_unavailable"
        except (MediaStoreUnavailable, MediaStoreConflict):
            row["status"] = "private_storage_unavailable"
        finally:
            if descriptor is not None:
                os.close(descriptor)
        records.append(row)
    unresolved = [
        row
        for row in records
        if row["status"] not in {"image_processed_private", "video_processed_private"}
    ]
    result = {
        "format_version": 2,
        "kind": "offline-private-media-reconciliation",
        "summary": {
            "files": len(records),
            "processed_images": sum(row["status"] == "image_processed_private" for row in records),
            "processed_videos": sum(row["status"] == "video_processed_private" for row in records),
            "unresolved": len(unresolved),
            "unresolved_public_media": sum(row["required_for_public"] for row in unresolved),
        },
        "all_images_processed": all(
            row["status"] == "image_processed_private" for row in records if row["kind"] == "image"
        ),
        "all_videos_processed": all(
            row["status"] == "video_processed_private" for row in records if row["kind"] == "video"
        ),
        "media_ready_for_public_review": not any(row["required_for_public"] for row in unresolved),
        "publish_ready": False,
        "files": records,
    }
    result["manifest_sha256"] = hashlib.sha256(
        json.dumps(result, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()
    return result


def main():
    parser = argparse.ArgumentParser(
        description="Offline private media processing, no DB or network"
    )
    parser.add_argument("--metadata", type=Path, required=True)
    parser.add_argument("--raw-root", type=Path, required=True)
    parser.add_argument("--store-root", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.metadata.stat().st_size > 1024 * 1024:
        parser.error("Media metadata exceeds input limit")
    # Provisioning is explicit and never replaces a pre-existing store or output.
    if args.output.exists() or args.output.is_symlink():
        parser.error("Reconciliation output must be new")
    if not args.store_root.is_absolute():
        parser.error("Private store must be absolute")
    if not args.store_root.exists():
        args.store_root.mkdir(mode=0o700)
    store = PrivateMediaStore(args.store_root)
    result = reconcile_media(
        json.loads(args.metadata.read_text(encoding="utf-8")), args.raw_root, store
    )
    descriptor = os.open(args.output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as stream:
        json.dump(result, stream, ensure_ascii=False, indent=2)
    print(
        json.dumps(
            {
                "summary": result["summary"],
                "all_images_processed": result["all_images_processed"],
                "media_ready_for_public_review": result["media_ready_for_public_review"],
                "publish_ready": False,
                "manifest_sha256": result["manifest_sha256"],
            }
        )
    )


if __name__ == "__main__":
    main()
