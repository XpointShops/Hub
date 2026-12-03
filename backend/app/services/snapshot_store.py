"""Immutable prepared versions and an atomic public pointer; never serves prepared data."""

import hashlib
import json
import os
import re
import stat
import tempfile
from contextlib import contextmanager
from pathlib import Path

from pydantic import ValidationError

from app.schemas.publishing import PublicationPointer
from app.services.media_store import MediaStoreUnavailable, PrivateMediaStore

VERSION = re.compile(r"v1-[a-f0-9]{64}\Z")
ASSET_PATH = re.compile(
    r"media/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/(?:(?:main|thumb|poster)\.webp|main\.mp4)\Z"
)
MAX_DATA = 32 * 1024 * 1024
MAX_ASSET = 8 * 1024 * 1024
MAX_VIDEO_ASSET = 64 * 1024 * 1024
MAX_MANIFEST = 2 * 1024 * 1024


def file_limit(name):
    if name == "data.json":
        return MAX_DATA
    return MAX_VIDEO_ASSET if name.endswith("/main.mp4") else MAX_ASSET


class PublicationUnavailable(RuntimeError):
    pass


class PublicationConflict(ValueError):
    pass


class PublicationMissing(ValueError):
    pass


def canonical(value):
    return json.dumps(
        value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False
    ).encode("utf-8")


def digest(value):
    return hashlib.sha256(value).hexdigest()


def _linked(path):
    return path.is_symlink() or (hasattr(path, "is_junction") and path.is_junction())


class SnapshotStore:
    def __init__(self, root: Path | None, *, read_only=False):
        if root is None:
            raise PublicationUnavailable("انبار انتشار هنوز پیکربندی نشده است.")
        try:
            # Reuse the same pre-provisioned private-directory ownership/permissions contract.
            self.root = PrivateMediaStore(root, read_only=read_only).root
            self.read_only = read_only
        except MediaStoreUnavailable as exc:
            raise PublicationUnavailable("انبار انتشار خصوصی در دسترس نیست.") from exc

    def _path(self, relative, *, directories=False):
        parts = relative.split("/")
        if not relative or any(not item or item in {".", ".."} or "\\" in item for item in parts):
            raise PublicationUnavailable("مسیر انتشار معتبر نیست.")
        current = self.root
        try:
            for part in parts[:-1]:
                current = current / part
                if _linked(current):
                    raise PublicationUnavailable("مسیر انتشار نباید پیوند باشد.")
                if directories:
                    current.mkdir(mode=0o700, exist_ok=True)
                elif not current.exists():
                    raise PublicationMissing("نسخه منتشرشده پیدا نشد.")
                if not current.is_dir() or not current.resolve().is_relative_to(self.root):
                    raise PublicationUnavailable("پوشه انتشار در دسترس نیست.")
            candidate = current / parts[-1]
            if _linked(candidate):
                raise PublicationUnavailable("فایل انتشار نباید پیوند باشد.")
            return candidate
        except OSError as exc:
            raise PublicationUnavailable("فایل‌های انتشار در دسترس نیستند.") from exc

    @staticmethod
    def _sync(directory):
        if os.name == "posix":
            descriptor = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(descriptor)
            finally:
                os.close(descriptor)

    def _read(self, relative, maximum):
        path = self._path(relative)
        try:
            descriptor = os.open(
                path, os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0)
            )
            with os.fdopen(descriptor, "rb") as stream:
                info = os.fstat(stream.fileno())
                if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= maximum:
                    raise PublicationUnavailable("اندازه یا نوع فایل انتشار معتبر نیست.")
                content = stream.read(maximum + 1)
            if len(content) > maximum:
                raise PublicationUnavailable("اندازه فایل انتشار معتبر نیست.")
            return content
        except FileNotFoundError as exc:
            raise PublicationMissing("نسخه منتشرشده پیدا نشد.") from exc
        except OSError as exc:
            raise PublicationUnavailable("خواندن فایل انتشار ممکن نیست.") from exc

    def _atomic(self, relative, content, *, replace=False):
        if self.read_only:
            raise PublicationUnavailable("انبار انتشار فقط‌خواندنی است.")
        path = self._path(relative, directories=True)
        temporary = None
        try:
            descriptor, temporary = tempfile.mkstemp(prefix=".publication-", dir=path.parent)
            with os.fdopen(descriptor, "wb") as stream:
                stream.write(content)
                stream.flush()
                os.fsync(stream.fileno())
            if replace:
                os.replace(temporary, path)
                temporary = None
            else:
                os.link(temporary, path)
            self._sync(path.parent)
        except FileExistsError as exc:
            raise PublicationConflict("نسخه انتشار موجود هرگز بازنویسی نمی‌شود.") from exc
        except OSError as exc:
            raise PublicationUnavailable("نوشتن امن فایل انتشار ممکن نشد.") from exc
        finally:
            if temporary is not None:
                os.unlink(temporary)

    @contextmanager
    def lock(self):
        """OS releases this nonblocking lock on process exit; stale lock files are harmless."""
        if self.read_only:
            raise PublicationUnavailable("خواننده عمومی مجوز نوشتن ندارد.")
        path = self._path(".publication.lock")
        descriptor = None
        try:
            descriptor = os.open(path, os.O_RDWR | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0), 0o600)
            if not stat.S_ISREG(os.fstat(descriptor).st_mode):
                raise PublicationUnavailable("قفل انتشار معتبر نیست.")
            if os.name == "posix":
                import fcntl

                fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
            else:
                import msvcrt

                if os.fstat(descriptor).st_size == 0:
                    os.write(descriptor, b"1")
                    os.fsync(descriptor)
                os.lseek(descriptor, 0, os.SEEK_SET)
                msvcrt.locking(descriptor, msvcrt.LK_NBLCK, 1)
        except OSError as exc:
            if descriptor is not None:
                os.close(descriptor)
            raise PublicationConflict("انتشار دیگری در حال اجراست؛ کمی بعد تلاش کنید.") from exc
        try:
            yield
        finally:
            if descriptor is not None:
                os.close(descriptor)

    @staticmethod
    def _version(version):
        if not isinstance(version, str) or VERSION.fullmatch(version) is None:
            raise PublicationMissing("شناسه نسخه انتشار معتبر نیست.")
        return version

    def create_version(self, version, files, source_revision, product_count):
        self._version(version)
        if "data.json" not in files or any(
            path != "data.json" and ASSET_PATH.fullmatch(path) is None for path in files
        ):
            raise PublicationUnavailable("فهرست فایل‌های نسخه معتبر نیست.")
        for name, content in files.items():
            maximum = file_limit(name)
            if not isinstance(content, bytes) or not 0 < len(content) <= maximum:
                raise PublicationUnavailable("اندازه فایل نسخه معتبر نیست.")
        manifest = {
            "format_version": 1,
            "version": version,
            "source_revision": source_revision,
            "product_count": product_count,
            "files": {
                name: {"sha256": digest(content), "size": len(content)}
                for name, content in sorted(files.items())
            },
        }
        encoded = canonical(manifest)
        if len(encoded) > MAX_MANIFEST:
            raise PublicationUnavailable("فهرست نسخه بیش از حد بزرگ است.")
        destination = self._path(f"versions/{version}", directories=True)
        try:
            destination.mkdir(mode=0o700)
        except FileExistsError:
            existing = self.manifest(version)
            if existing != manifest:
                raise PublicationConflict("نسخه موجود با محتوای موردانتظار یکسان نیست.") from None
            self.verify(version)
            return existing
        except OSError as exc:
            raise PublicationUnavailable("ساخت پوشه نسخه ممکن نشد.") from exc
        for name, content in files.items():
            self._atomic(f"versions/{version}/{name}", content)
        # Manifest marks readiness; incomplete versions are never served or repaired implicitly.
        self._atomic(f"versions/{version}/manifest.json", encoded)
        self._sync(destination)
        self._sync(destination.parent)
        return manifest

    def manifest(self, version):
        self._version(version)
        content = self._read(f"versions/{version}/manifest.json", MAX_MANIFEST)
        try:
            value = json.loads(content)
            if (
                set(value)
                != {"format_version", "version", "source_revision", "product_count", "files"}
                or type(value["format_version"]) is not int
                or value["format_version"] != 1
                or value["version"] != version
                or re.fullmatch(r"[a-f0-9]{64}", value["source_revision"]) is None
                or type(value["product_count"]) is not int
                or value["product_count"] < 0
                or not isinstance(value["files"], dict)
                or "data.json" not in value["files"]
            ):
                raise ValueError
            for name, entry in value["files"].items():
                if name != "data.json" and ASSET_PATH.fullmatch(name) is None:
                    raise ValueError
                maximum = file_limit(name)
                if (
                    set(entry) != {"size", "sha256"}
                    or type(entry["size"]) is not int
                    or not 0 < entry["size"] <= maximum
                    or re.fullmatch(r"[a-f0-9]{64}", entry["sha256"]) is None
                ):
                    raise ValueError
            return value
        except (ValueError, TypeError, KeyError) as exc:
            raise PublicationUnavailable("فهرست فایل‌های نسخه خراب یا نامعتبر است.") from exc

    def verified_file(self, version, name, manifest=None):
        manifest = manifest or self.manifest(version)
        if name not in manifest["files"]:
            raise PublicationMissing("فایل این نسخه پیدا نشد.")
        entry = manifest["files"][name]
        content = self._read(f"versions/{version}/{name}", entry["size"])
        if len(content) != entry["size"] or digest(content) != entry["sha256"]:
            raise PublicationUnavailable("checksum نسخه انتشار هماهنگ نیست.")
        return content

    def verify(self, version):
        manifest = self.manifest(version)
        for name in manifest["files"]:
            self.verified_file(version, name, manifest)
        return manifest

    def _pointer(self, name, *, validated_manifest=None):
        try:
            content = self._read(name, 4096)
        except PublicationMissing:
            return None
        try:
            pointer = PublicationPointer.model_validate_json(content)
            # Only use a manifest already parsed by this read, and only for its version.
            manifest = (
                validated_manifest
                if validated_manifest and validated_manifest["version"] == pointer.version
                else self.manifest(pointer.version)
            )
            if (
                pointer.data_sha256 != manifest["files"]["data.json"]["sha256"]
                or pointer.product_count != manifest["product_count"]
            ):
                raise ValueError
            return pointer
        except (ValueError, ValidationError) as exc:
            raise PublicationUnavailable("اشاره‌گر انتشار معتبر نیست.") from exc

    def current(self):
        return self._pointer("current.json")

    def previous(self):
        return self._pointer("previous.json")

    def journal(self):
        try:
            content = self._read(".activation.json", 4096)
        except PublicationMissing:
            return None
        try:
            value = json.loads(content)
            if (
                set(value)
                != {"format_version", "version", "before_revision", "before_pointer", "token"}
                or type(value["format_version"]) is not int
                or value["format_version"] != 1
            ):
                raise ValueError
            self._version(value["version"])
            if (
                value["before_revision"] is not None
                and re.fullmatch(r"[a-f0-9]{64}", value["before_revision"]) is None
            ):
                raise ValueError
            if re.fullmatch(r"[a-f0-9]{64}", value["token"]) is None:
                raise ValueError
            before = value["before_pointer"]
            if before is None:
                if value["before_revision"] is not None:
                    raise ValueError
            elif PublicationPointer.model_validate(before).revision != value["before_revision"]:
                raise ValueError
            return value
        except (ValueError, TypeError, KeyError) as exc:
            raise PublicationUnavailable(
                "گزارش عملیات انتشار معتبر نیست؛ بررسی فنی لازم است."
            ) from exc

    def begin_activation(self, journal):
        if self.journal() is not None:
            raise PublicationConflict("انتشار قبلی نیاز به تطبیق وضعیت دارد.")
        self._atomic(".activation.json", canonical(journal))

    def activate(self, pointer):
        self.verify(pointer.version)
        journal = self.journal()
        before = (
            PublicationPointer.model_validate(journal["before_pointer"])
            if journal and journal["before_pointer"]
            else self.current()
        )
        self._atomic("current.json", canonical(pointer.model_dump(mode="json")), replace=True)
        self.mark_activated(pointer.version)
        self.remember_previous(before, pointer)

    def remember_previous(self, before, current):
        if before is not None and before.version != current.version:
            self._atomic("previous.json", canonical(before.model_dump(mode="json")), replace=True)

    def mark_activated(self, version):
        manifest = self.manifest(version)
        marker = canonical(
            {"version": version, "data_sha256": manifest["files"]["data.json"]["sha256"]}
        )
        relative = f"versions/{version}/activated.json"
        try:
            self._atomic(relative, marker)
        except PublicationConflict:
            if self._read(relative, 1024) != marker:
                raise PublicationUnavailable("نشانگر نسخه منتشرشده معتبر نیست.") from None

    def finish_activation(self, token):
        if self.read_only:
            raise PublicationUnavailable("خواننده عمومی مجوز تغییر گزارش انتشار ندارد.")
        current = self.journal()
        if current is None or current["token"] != token:
            raise PublicationConflict("گزارش انتشار هم‌زمان تغییر کرده است.")
        try:
            # Exact private journal owned by this activation, never a version or public data file.
            self._path(".activation.json").unlink()
            self._sync(self.root)
        except OSError as exc:
            raise PublicationUnavailable("بستن گزارش انتشار ممکن نشد؛ تطبیق لازم است.") from exc

    def public_manifest(self, version):
        manifest = self.manifest(version)
        pointer = self._pointer("current.json", validated_manifest=manifest)
        if pointer is not None and pointer.version == version:
            return manifest
        try:
            marker = json.loads(self._read(f"versions/{version}/activated.json", 1024))
        except PublicationMissing:
            raise PublicationMissing("این نسخه هنوز منتشر نشده است.") from None
        except (ValueError, TypeError) as exc:
            raise PublicationUnavailable("نشانگر انتشار نسخه معتبر نیست.") from exc
        if marker != {"version": version, "data_sha256": manifest["files"]["data.json"]["sha256"]}:
            raise PublicationUnavailable("نشانگر انتشار نسخه معتبر نیست.")
        return manifest
