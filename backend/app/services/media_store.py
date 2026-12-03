"""Private immutable blobs, independent of HTTP, Google Drive and ORM transactions.

Only application-generated SHA paths are accepted. Existing files are never overwritten.
Physical deletion/garbage collection requires a separate retention policy and is not implemented.
"""

import hashlib
import os
import re
import stat
import tempfile
from pathlib import Path

from app.media_worker import MAX_MAIN, MAX_THUMB
from app.services.images import PreparedImage
from app.services.videos import PreparedVideo
from app.video_worker import MAX_OUTPUT, MAX_POSTER

KEY = re.compile(r"images/[0-9a-f]{2}/[0-9a-f]{64}/(main|thumb)-([0-9a-f]{64})\.webp\Z")
VIDEO_KEY = re.compile(
    r"videos/[0-9a-f]{2}/[0-9a-f]{64}/(main|poster)-([0-9a-f]{64})\.(mp4|webp)\Z"
)


def blob_definition(key):
    if not isinstance(key, str):
        raise MediaStoreUnavailable("شناسه فایل رسانه معتبر نیست.")
    match = KEY.fullmatch(key)
    if match:
        return match[2], MAX_MAIN if match[1] == "main" else MAX_THUMB
    match = VIDEO_KEY.fullmatch(key)
    if match and (match[1], match[3]) in {("main", "mp4"), ("poster", "webp")}:
        return match[2], MAX_OUTPUT if match[1] == "main" else MAX_POSTER
    raise MediaStoreUnavailable("شناسه فایل رسانه معتبر نیست.")


class MediaStoreUnavailable(RuntimeError):
    pass


class MediaStoreConflict(RuntimeError):
    pass


def _linked(path):
    return path.is_symlink() or (hasattr(path, "is_junction") and path.is_junction())


class PrivateMediaStore:
    def __init__(self, root: Path, *, read_only: bool = False):
        root = Path(root)
        if not root.is_absolute() or root.parent == root:
            raise MediaStoreUnavailable("مسیر انبار خصوصی تصاویر معتبر نیست.")
        try:
            if any(_linked(item) for item in (root, *root.parents)):
                raise MediaStoreUnavailable("انبار تصاویر نباید مسیر پیوندی داشته باشد.")
            if not root.is_dir():
                raise MediaStoreUnavailable("انبار خصوصی تصاویر هنوز آماده نشده است.")
            if os.name == "posix":
                info = root.stat()
                if info.st_uid != os.getuid() or info.st_mode & 0o077:
                    raise MediaStoreUnavailable("مالک یا مجوز نوشتن انبار تصاویر امن نیست.")
            access = os.R_OK | os.X_OK | (0 if read_only else os.W_OK)
            if not os.access(root, access):
                raise MediaStoreUnavailable("انبار تصاویر باید برای برنامه خواندنی و نوشتنی باشد.")
            self.root = root.resolve(strict=True)
            self.read_only = read_only
        except OSError as exc:
            raise MediaStoreUnavailable("انبار خصوصی تصاویر در دسترس نیست.") from exc

    def _path(self, key, create=False):
        blob_definition(key)
        # Prefix is redundant by design, but must agree with the full source digest.
        parts = key.split("/")
        if parts[1] != parts[2][:2]:
            raise MediaStoreUnavailable("شناسه فایل تصویر معتبر نیست.")
        cursor = self.root
        try:
            for component in parts[:-1]:
                cursor = cursor / component
                if _linked(cursor):
                    raise MediaStoreUnavailable("مسیر پیوندی در انبار تصاویر مجاز نیست.")
                if create:
                    cursor.mkdir(mode=0o700, exist_ok=True)
                if not cursor.is_dir() or _linked(cursor):
                    raise MediaStoreUnavailable("پوشه تصویر در دسترس نیست.")
            candidate = cursor / parts[-1]
            if _linked(candidate) or not cursor.resolve(strict=True).is_relative_to(self.root):
                raise MediaStoreUnavailable("مسیر فایل تصویر معتبر نیست.")
            return candidate
        except OSError as exc:
            raise MediaStoreUnavailable("انبار خصوصی تصاویر در دسترس نیست.") from exc

    @staticmethod
    def _sync_directory(directory):
        if os.name == "posix":
            descriptor = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(descriptor)
            finally:
                os.close(descriptor)

    def write_blob(self, source_checksum: str, kind: str, content: bytes) -> str:
        if self.read_only:
            raise MediaStoreUnavailable("انبار در حالت فقط‌خواندنی است.")
        if kind not in {"main", "thumb"} or not re.fullmatch(r"[0-9a-f]{64}", source_checksum):
            raise MediaStoreUnavailable("شناسه فایل تصویر معتبر نیست.")
        maximum = MAX_MAIN if kind == "main" else MAX_THUMB
        if not isinstance(content, bytes) or not 0 < len(content) <= maximum:
            raise MediaStoreUnavailable("اندازه فایل پردازش‌شده معتبر نیست.")
        checksum = hashlib.sha256(content).hexdigest()
        key = f"images/{source_checksum[:2]}/{source_checksum}/{kind}-{checksum}.webp"
        return self._write_immutable(key, content)

    def _write_immutable(self, key, content):
        if self.read_only:
            raise MediaStoreUnavailable("انبار در حالت فقط‌خواندنی است.")
        expected, maximum = blob_definition(key)
        if (
            not isinstance(content, bytes)
            or not 0 < len(content) <= maximum
            or hashlib.sha256(content).hexdigest() != expected
        ):
            raise MediaStoreConflict("checksum یا اندازه رسانه پردازش‌شده معتبر نیست.")
        target = self._path(key, create=True)
        temporary = None
        try:
            descriptor, temporary = tempfile.mkstemp(prefix=".incoming-", dir=target.parent)
            with os.fdopen(descriptor, "wb") as file:
                file.write(content)
                file.flush()
                os.fsync(file.fileno())
            try:
                # Atomic no-replace creation. os.replace() would destroy existing user data.
                os.link(temporary, target)
                self._sync_directory(target.parent)
            except FileExistsError:
                if self.read_blob(key) != content:
                    raise MediaStoreConflict("فایل قبلی با محتوای موردانتظار یکسان نیست.") from None
            return key
        except OSError as exc:
            raise MediaStoreUnavailable("ذخیره امن تصویر ممکن نشد.") from exc
        finally:
            # Only this invocation's own temporary copy, never a blob or user-provided target.
            if temporary is not None:
                os.unlink(temporary)

    def write_image(self, image: PreparedImage) -> dict[str, str]:
        if (
            hashlib.sha256(image.main).hexdigest() != image.main_sha256
            or hashlib.sha256(image.thumb).hexdigest() != image.thumb_sha256
        ):
            raise MediaStoreConflict("checksum تصویر پردازش‌شده معتبر نیست.")
        return {
            "main": self.write_blob(image.source_checksum, "main", image.main),
            "thumb": self.write_blob(image.source_checksum, "thumb", image.thumb),
        }

    def read_blob(self, key: str) -> bytes:
        path = self._path(key)
        expected, maximum = blob_definition(key)
        try:
            flags = os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0)
            descriptor = os.open(path, flags)
            with os.fdopen(descriptor, "rb") as file:
                info = os.fstat(file.fileno())
                if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= maximum:
                    raise MediaStoreUnavailable("فایل تصویر معتبر نیست.")
                content = file.read(maximum + 1)
            if len(content) > maximum or hashlib.sha256(content).hexdigest() != expected:
                raise MediaStoreConflict("checksum فایل تصویر با نسخه ثبت‌شده هماهنگ نیست.")
            return content
        except OSError as exc:
            raise MediaStoreUnavailable("فایل تصویر در انبار خصوصی در دسترس نیست.") from exc

    def write_video(self, video: PreparedVideo) -> dict[str, str]:
        if not re.fullmatch(r"[0-9a-f]{64}", video.source_checksum):
            raise MediaStoreUnavailable("شناسه فایل ویدئو معتبر نیست.")
        result = {}
        for kind, extension in (("main", "mp4"), ("poster", "webp")):
            checksum = getattr(video, f"{kind}_sha256")
            key = (
                f"videos/{video.source_checksum[:2]}/{video.source_checksum}"
                f"/{kind}-{checksum}.{extension}"
            )
            result[kind] = self._write_immutable(key, getattr(video, kind))
        return result

    def write_verified_blob(self, key: str, content: bytes) -> str:
        """Copy an approved, sanitized blob with an exact SHA key; never a raw source path."""
        return self._write_immutable(key, content)
