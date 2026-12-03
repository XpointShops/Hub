"""Validated, metadata-free image variants created by a killable decoder process."""

import hashlib
import json
import os
import re
import struct
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

from app.media_worker import MAX_INPUT, MAX_MAIN, MAX_PIXELS, MAX_SIDE, MAX_THUMB, SIGNATURE

CONTENT_TYPES = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}
PROCESSING_VERSION = "image-v1-pillow-13.0.0"


class ImageInvalid(ValueError):
    pass


class ImageProcessingUnavailable(RuntimeError):
    pass


@dataclass(frozen=True)
class PreparedImage:
    source_checksum: str
    source_format: str
    source_width: int
    source_height: int
    width: int
    height: int
    thumb_width: int
    thumb_height: int
    main_sha256: str
    thumb_sha256: str
    main: bytes
    thumb: bytes


def unpack_image(output: bytes, source_checksum: str, declared_type: str) -> PreparedImage:
    if not isinstance(output, bytes) or not 8 < len(output) <= MAX_MAIN + MAX_THUMB + 4104:
        raise ImageProcessingUnavailable("پاسخ پردازش تصویر معتبر نیست.")
    if output[:4] != SIGNATURE:
        raise ImageProcessingUnavailable("نسخه پاسخ پردازش تصویر معتبر نیست.")
    length = struct.unpack(">I", output[4:8])[0]
    if not 0 < length <= 4096 or 8 + length > len(output):
        raise ImageProcessingUnavailable("هدر پردازش تصویر معتبر نیست.")
    try:
        meta = json.loads(output[8 : 8 + length])
        fields = {
            "version",
            "source_format",
            "source_width",
            "source_height",
            "width",
            "height",
            "thumb_width",
            "thumb_height",
            "main_size",
            "thumb_size",
            "main_sha256",
            "thumb_sha256",
        }
        if (
            not isinstance(meta, dict)
            or set(meta) != fields
            or type(meta["version"]) is not int
            or meta["version"] != 1
        ):
            raise ValueError
        for name in fields - {"version", "source_format", "main_sha256", "thumb_sha256"}:
            if type(meta[name]) is not int or meta[name] <= 0:
                raise ValueError
        if (
            meta["main_size"] > MAX_MAIN
            or meta["thumb_size"] > MAX_THUMB
            or meta["source_width"] > MAX_SIDE
            or meta["source_height"] > MAX_SIDE
            or meta["source_width"] * meta["source_height"] > MAX_PIXELS
            or max(meta["width"], meta["height"]) > 2400
            or max(meta["thumb_width"], meta["thumb_height"]) > 360
        ):
            raise ValueError
        if any(
            not isinstance(meta[name], str) or not re.fullmatch(r"[0-9a-f]{64}", meta[name])
            for name in ("main_sha256", "thumb_sha256")
        ):
            raise ValueError
        start = 8 + length
        main = output[start : start + meta["main_size"]]
        thumb = output[start + meta["main_size"] :]
        if len(thumb) != meta["thumb_size"]:
            raise ValueError
        if (
            hashlib.sha256(main).hexdigest() != meta["main_sha256"]
            or hashlib.sha256(thumb).hexdigest() != meta["thumb_sha256"]
        ):
            raise ValueError
        for variant in (main, thumb):
            if (
                len(variant) < 12
                or variant[:4] != b"RIFF"
                or variant[8:12] != b"WEBP"
                or int.from_bytes(variant[4:8], "little") != len(variant) - 8
            ):
                raise ValueError
        if CONTENT_TYPES.get(meta["source_format"]) != declared_type:
            raise ImageInvalid("نوع واقعی عکس با نوع اعلام‌شده فایل هماهنگ نیست.")
    except ImageInvalid:
        raise
    except (ValueError, KeyError, TypeError, UnicodeDecodeError) as exc:
        raise ImageProcessingUnavailable("پاسخ پردازش تصویر معتبر نیست.") from exc
    return PreparedImage(
        source_checksum=source_checksum,
        **{
            name: meta[name]
            for name in (
                "source_format",
                "source_width",
                "source_height",
                "width",
                "height",
                "thumb_width",
                "thumb_height",
                "main_sha256",
                "thumb_sha256",
            )
        },
        main=main,
        thumb=thumb,
    )


def prepare_image(content: bytes, declared_type: str) -> PreparedImage:
    if not isinstance(content, bytes) or not content or len(content) > MAX_INPUT:
        raise ImageInvalid("فایل عکس خالی است یا از ۱۰ مگابایت بیشتر است.")
    if declared_type not in CONTENT_TYPES.values():
        raise ImageInvalid("فعلاً فقط عکس JPG، PNG یا WebP ثابت پذیرفته می‌شود.")
    # Exact executable/module, no shell, filename, URL or caller-controlled argument.
    # Do not copy the parent environment: it contains database/session secrets.
    environment = {
        "PYTHONPATH": str(Path(__file__).resolve().parents[2]),
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTHONIOENCODING": "utf-8",
    }
    if os.name == "nt" and os.environ.get("SystemRoot"):
        environment["SystemRoot"] = os.environ["SystemRoot"]
    try:
        result = subprocess.run(
            [sys.executable, "-m", "app.media_worker"],
            input=content,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env=environment,
            check=False,
            timeout=25,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
    except subprocess.TimeoutExpired as exc:
        raise ImageInvalid("پردازش عکس بیش از حد طول کشید؛ عکس کوچک‌تری انتخاب کنید.") from exc
    except OSError as exc:
        raise ImageProcessingUnavailable("پردازشگر عکس در دسترس نیست.") from exc
    if result.returncode != 0:
        raise ImageInvalid("عکس خراب، متحرک، بیش از حد بزرگ یا خارج از قالب‌های مجاز است.")
    return unpack_image(result.stdout, hashlib.sha256(content).hexdigest(), declared_type)
