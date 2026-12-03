"""Versioned boundary to a killable, secret-free MP4 worker."""

import hashlib
import json
import os
import re
import struct
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from threading import BoundedSemaphore

from app.video_worker import (
    MAX_DURATION_MS,
    MAX_INPUT,
    MAX_OUTPUT,
    MAX_POSTER,
    SIGNATURE,
)

_VIDEO_SLOT = BoundedSemaphore(1)


class VideoInvalid(ValueError):
    pass


class VideoProcessingUnavailable(RuntimeError):
    pass


@dataclass(frozen=True)
class PreparedVideo:
    source_checksum: str
    source_type: str
    width: int
    height: int
    poster_width: int
    poster_height: int
    duration_ms: int
    has_audio: bool
    main_sha256: str
    poster_sha256: str
    main: bytes
    poster: bytes


def unpack_video(output: bytes, source_checksum: str) -> PreparedVideo:
    try:
        if not isinstance(output, bytes) or not 8 < len(output) <= MAX_OUTPUT + MAX_POSTER + 4104:
            raise ValueError
        if output[:4] != SIGNATURE or not re.fullmatch("[0-9a-f]{64}", source_checksum):
            raise ValueError
        length = struct.unpack(">I", output[4:8])[0]
        if not 0 < length <= 4096 or 8 + length > len(output):
            raise ValueError
        meta = json.loads(output[8 : 8 + length])
        fields = {
            "version",
            "source_type",
            "width",
            "height",
            "poster_width",
            "poster_height",
            "duration_ms",
            "has_audio",
            "main_size",
            "poster_size",
            "main_sha256",
            "poster_sha256",
        }
        if not isinstance(meta, dict) or set(meta) != fields:
            raise ValueError
        if type(meta["version"]) is not int or meta["version"] != 1:
            raise ValueError
        if type(meta["has_audio"]) is not bool:
            raise ValueError
        if meta["source_type"] not in {"video/mp4", "video/webm"}:
            raise ValueError
        numbers = fields - {"version", "source_type", "has_audio", "main_sha256", "poster_sha256"}
        if any(type(meta[name]) is not int or meta[name] <= 0 for name in numbers):
            raise ValueError
        if (
            max(meta["width"], meta["height"]) > 1280
            or min(meta["width"], meta["height"]) > 720
            or meta["width"] % 2
            or meta["height"] % 2
            or max(meta["poster_width"], meta["poster_height"]) > 360
            or meta["duration_ms"] > MAX_DURATION_MS
            or meta["main_size"] > MAX_OUTPUT
            or meta["poster_size"] > MAX_POSTER
        ):
            raise ValueError
        main = output[8 + length : 8 + length + meta["main_size"]]
        poster = output[8 + length + meta["main_size"] :]
        if len(main) != meta["main_size"] or len(poster) != meta["poster_size"]:
            raise ValueError
        for name, content in (("main", main), ("poster", poster)):
            checksum = meta[f"{name}_sha256"]
            if not isinstance(checksum, str) or not re.fullmatch("[0-9a-f]{64}", checksum):
                raise ValueError
            if hashlib.sha256(content).hexdigest() != checksum:
                raise ValueError
        if len(main) < 12 or main[4:8] != b"ftyp":
            raise ValueError
        if len(poster) < 12 or poster[:4] != b"RIFF" or poster[8:12] != b"WEBP":
            raise ValueError
        if int.from_bytes(poster[4:8], "little") != len(poster) - 8:
            raise ValueError
    except (ValueError, TypeError, KeyError, UnicodeDecodeError, struct.error) as exc:
        raise VideoProcessingUnavailable("پاسخ پردازش ویدئو معتبر نیست.") from exc
    return PreparedVideo(
        source_checksum=source_checksum,
        **{name: meta[name] for name in fields - {"version", "main_size", "poster_size"}},
        main=main,
        poster=poster,
    )


def detect_video_type(content: bytes) -> str:
    if isinstance(content, bytes) and len(content) > 12:
        if content[4:8] == b"ftyp":
            return "video/mp4"
        if content.startswith(b"\x1aE\xdf\xa3") and b"webm" in content[:256]:
            return "video/webm"
    raise VideoInvalid("نوع واقعی فایل ویدئو MP4 یا WebM نیست.")


def prepare_video(content: bytes, declared_type: str) -> PreparedVideo:
    if not isinstance(content, bytes) or not 12 < len(content) <= MAX_INPUT:
        raise VideoInvalid("فایل ویدئو خالی است یا از ۶۴ مگابایت بیشتر است.")
    if declared_type not in {"video/mp4", "video/webm"}:
        raise VideoInvalid("ویدئوی MP4 یا WebM با حداکثر زمان پنج دقیقه پذیرفته می‌شود.")
    if detect_video_type(content) != declared_type:
        raise VideoInvalid("نوع واقعی ویدئو با نوع اعلام‌شده فایل هماهنگ نیست.")
    if not _VIDEO_SLOT.acquire(blocking=False):
        raise VideoProcessingUnavailable("یک ویدئو در حال پردازش است؛ کمی بعد دوباره تلاش کنید.")
    try:
        return _decode_video(content, declared_type)
    finally:
        _VIDEO_SLOT.release()


def _decode_video(content, declared_type):
    environment = {
        "PYTHONPATH": str(Path(__file__).resolve().parents[2]),
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTHONIOENCODING": "utf-8",
    }
    if os.name == "nt" and os.environ.get("SystemRoot"):
        environment["SystemRoot"] = os.environ["SystemRoot"]
    try:
        result = subprocess.run(
            [sys.executable, "-m", "app.video_worker"],
            input=content,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env=environment,
            check=False,
            timeout=180,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
    except subprocess.TimeoutExpired as exc:
        raise VideoInvalid("پردازش ویدئو بیش از حد طول کشید؛ فایل کوچک‌تری انتخاب کنید.") from exc
    except OSError as exc:
        raise VideoProcessingUnavailable("پردازشگر ویدئو در دسترس نیست.") from exc
    if result.returncode == 3:
        raise VideoProcessingUnavailable("وابستگی پردازش ویدئو نصب نشده است.")
    if result.returncode != 0:
        raise VideoInvalid("ویدئو خراب، طولانی یا خارج از قالب‌ها و محدودیت‌های مجاز است.")
    video = unpack_video(result.stdout, hashlib.sha256(content).hexdigest())
    if video.source_type != declared_type:
        raise VideoProcessingUnavailable("نوع پاسخ پردازش ویدئو معتبر نیست.")
    return video
