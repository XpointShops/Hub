"""Offline/private video preparation. No DB, publication, URL download or source writes."""

import argparse
import hashlib
import json
import os
import re
import stat
from pathlib import Path

from app.services.media_store import PrivateMediaStore
from app.services.videos import detect_video_type, prepare_video
from app.video_worker import MAX_INPUT, PROCESSING_VERSION


def prepare(source: Path, expected_sha256: str, destination: Path) -> dict:
    if not re.fullmatch(r"[a-f0-9]{64}", expected_sha256):
        raise ValueError("An independently checked source SHA-256 is required")
    source = source.absolute()
    if source.is_symlink() or not stat.S_ISREG(source.stat().st_mode):
        raise ValueError("Source must be a regular private file")
    if not 12 < source.stat().st_size <= MAX_INPUT:
        raise ValueError("Source video exceeds the size limit")
    destination = destination.absolute()
    if destination.exists() or destination.is_symlink() or not destination.parent.is_dir():
        raise ValueError("A new destination under an existing directory is required")
    with source.open("rb") as file:
        content = file.read(MAX_INPUT + 1)
    if len(content) > MAX_INPUT or hashlib.sha256(content).hexdigest() != expected_sha256:
        raise ValueError("Source checksum mismatch")
    video = prepare_video(content, detect_video_type(content))
    destination.mkdir(mode=0o700)
    store = PrivateMediaStore(destination)
    variants = store.write_video(video)
    for kind, key in variants.items():
        if hashlib.sha256(store.read_blob(key)).hexdigest() != getattr(video, f"{kind}_sha256"):
            raise ValueError("Prepared video did not round-trip")
    result = {
        "format_version": 1,
        "kind": "private-prepared-video",
        "processing_version": PROCESSING_VERSION,
        "source_sha256": video.source_checksum,
        "source_content_type": video.source_type,
        "width": video.width,
        "height": video.height,
        "poster_width": video.poster_width,
        "poster_height": video.poster_height,
        "duration_ms": video.duration_ms,
        "has_audio": video.has_audio,
        "variants": {
            kind: {
                "key": key,
                "sha256": getattr(video, f"{kind}_sha256"),
                "size_bytes": len(getattr(video, kind)),
            }
            for kind, key in variants.items()
        },
        "database_applied": False,
        "publicly_published": False,
    }
    report = destination / "video-evidence.json"
    descriptor = os.open(report, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8", newline="\n") as file:
        file.write(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
        file.flush()
        os.fsync(file.fileno())
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--sha256", required=True)
    parser.add_argument("--destination", type=Path, required=True)
    args = parser.parse_args()
    result = prepare(args.source, args.sha256, args.destination)
    print(json.dumps({key: value for key, value in result.items() if key != "variants"}))


if __name__ == "__main__":
    main()
