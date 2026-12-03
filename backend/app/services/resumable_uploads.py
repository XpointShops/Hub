"""Private tusd gateway. Upload IDs are locators, never authorization or public media."""

import base64
import json
import os
import re
import stat
import tempfile
import uuid
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

import httpx

from app.services.media import safe_filename
from app.services.media_store import PrivateMediaStore
from app.video_worker import MAX_INPUT

CHUNK_SIZE = 4 * 1024 * 1024
UPLOAD_ID = re.compile(r"[a-f0-9]{32}\Z")


class UploadError(RuntimeError):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


@dataclass(frozen=True)
class UploadInfo:
    id: str
    size: int
    offset: int
    metadata: dict[str, str]


def metadata_header(values):
    return ",".join(
        f"{key} {base64.b64encode(value.encode('utf-8')).decode('ascii')}"
        for key, value in values.items()
    )


def parse_metadata(header):
    try:
        if not isinstance(header, str) or len(header) > 2048:
            raise ValueError
        values = {}
        for part in header.split(","):
            key, encoded = part.strip().split(" ", 1)
            if key in values or not re.fullmatch(r"[a-z_]{1,32}", key):
                raise ValueError
            values[key] = base64.b64decode(encoded, validate=True).decode("utf-8")
        return values
    except (ValueError, UnicodeError) as exc:
        raise UploadError(400, "اطلاعات فایل بارگذاری معتبر نیست.") from exc


def upload_id(value):
    if not isinstance(value, str) or not UPLOAD_ID.fullmatch(value):
        raise UploadError(404, "بارگذاری پیدا نشد.")
    return value


class ResumableUploads:
    def __init__(self, root: Path, upstream: str, *, transport=None):
        self.root = PrivateMediaStore(root).root
        self.upstream = upstream.rstrip("/")
        self.transport = transport

    def _request(self, method, suffix="", headers=None, content=b""):
        # No browser Cookie/Authorization/Origin is ever forwarded to the sidecar.
        try:
            with httpx.Client(
                base_url=self.upstream,
                timeout=20,
                trust_env=False,
                follow_redirects=False,
                transport=self.transport,
            ) as client:
                with client.stream(
                    method,
                    "/files/" + suffix,
                    headers={"Tus-Resumable": "1.0.0", **(headers or {})},
                    content=content,
                ) as streamed:
                    body = bytearray()
                    for part in streamed.iter_bytes(chunk_size=8192):
                        if len(body) + len(part) > 8192:
                            raise UploadError(503, "پاسخ سرویس بارگذاری معتبر نیست.")
                        body.extend(part)
                    response = httpx.Response(
                        streamed.status_code, headers=streamed.headers, content=bytes(body)
                    )
            if response.status_code not in {200, 201, 204}:
                status = response.status_code
                raise UploadError(
                    status if status in {404, 409, 413, 423, 429} else 503,
                    "انتقال فایل کامل نشد؛ وضعیت بارگذاری را بررسی و سپس ادامه دهید.",
                )
            if len(response.content) > 8192:
                raise UploadError(503, "پاسخ سرویس بارگذاری معتبر نیست.")
            return response
        except httpx.HTTPError as exc:
            raise UploadError(503, "سرویس بارگذاری موقتاً در دسترس نیست.") from exc

    def _read_json(self, filename):
        try:
            path = self.root / filename
            if path.is_symlink() or (hasattr(path, "is_junction") and path.is_junction()):
                raise ValueError
            fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0))
            with os.fdopen(fd, "rb") as stream:
                info = os.fstat(stream.fileno())
                if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size > 4096:
                    raise ValueError
                return json.loads(stream.read(4097))
        except FileNotFoundError:
            return None
        except (OSError, ValueError) as exc:
            raise UploadError(503, "انبار موقت بارگذاری نیازمند بررسی است.") from exc

    @contextmanager
    def _quota_lock(self):
        # Shared OS/file lock, not per-process counters; run this method off the event loop.
        try:
            lock_path = self.root / ".quota-lock"
            if lock_path.is_symlink() or (
                hasattr(lock_path, "is_junction") and lock_path.is_junction()
            ):
                raise OSError
            fd = os.open(
                lock_path,
                os.O_RDWR | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0),
                0o600,
            )
            with os.fdopen(fd, "r+b") as lock:
                if (
                    not stat.S_ISREG(os.fstat(lock.fileno()).st_mode)
                    or os.fstat(lock.fileno()).st_nlink != 1
                ):
                    raise OSError
                if os.name == "nt":
                    import msvcrt

                    if not os.fstat(lock.fileno()).st_size:
                        lock.write(b"0")
                        lock.flush()
                    lock.seek(0)
                    msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl

                    fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                yield
        except OSError as exc:
            raise UploadError(
                429, "بارگذاری دیگری در حال آماده‌سازی است؛ کمی بعد تلاش کنید."
            ) from exc

    def create(self, owner, size, metadata):
        if not re.fullmatch(r"[1-9][0-9]{0,8}", size or "") or int(size) > MAX_INPUT:
            raise UploadError(413, "ویدئو باید بین یک بایت و ۶۴ مگابایت باشد.")
        incoming = parse_metadata(metadata)
        if set(incoming) != {"name", "type"} or incoming["type"] not in {"video/mp4", "video/webm"}:
            raise UploadError(400, "فقط فایل MP4 یا WebM با نام و نوع مشخص مجاز است.")
        values = {
            "name": safe_filename(incoming["name"]),
            "type": incoming["type"],
            "owner": str(uuid.UUID(str(owner))),
        }
        with self._quota_lock():
            count = own = 0
            for entry in self.root.iterdir():
                if entry.name.endswith(".info"):
                    count += 1
                    if count >= 16:
                        raise UploadError(
                            429, "ظرفیت بارگذاری‌های موقت پر است؛ بارگذاری قبلی را تمام یا لغو کنید."
                        )
                    data = self._read_json(entry.name)
                    if not isinstance(data, dict):
                        raise UploadError(503, "انبار موقت بارگذاری معتبر نیست.")
                    metadata = data.get("MetaData")
                    if not isinstance(metadata, dict):
                        raise UploadError(503, "فراداده بارگذاری موقت معتبر نیست.")
                    own += metadata.get("owner") == values["owner"]
            if own >= 2:
                raise UploadError(429, "حداکثر دو بارگذاری نیمه‌تمام برای هر مدیر مجاز است.")
            response = self._request(
                "POST", headers={"Upload-Length": size, "Upload-Metadata": metadata_header(values)}
            )
        location = urlsplit(response.headers.get("Location", ""))
        if location.scheme and (location.scheme, location.netloc) != (
            urlsplit(self.upstream).scheme,
            urlsplit(self.upstream).netloc,
        ):
            raise UploadError(503, "نشانی سرویس بارگذاری معتبر نیست.")
        if (
            location.query
            or location.fragment
            or not re.fullmatch(r"/files/[a-f0-9]{32}", location.path)
        ):
            raise UploadError(503, "شناسه سرویس بارگذاری معتبر نیست.")
        return upload_id(location.path.rsplit("/", 1)[1])

    def info(self, owner, identifier):
        identifier = upload_id(identifier)
        response = self._request("HEAD", identifier)
        meta = parse_metadata(response.headers.get("Upload-Metadata", ""))
        if meta.get("owner") != str(owner):
            raise UploadError(404, "بارگذاری پیدا نشد.")
        try:
            size, offset = (
                int(response.headers["Upload-Length"]),
                int(response.headers["Upload-Offset"]),
            )
            if (
                not 0 <= offset <= size <= MAX_INPUT
                or not size
                or set(meta) != {"name", "type", "owner"}
                or meta["type"] not in {"video/mp4", "video/webm"}
            ):
                raise ValueError
        except (KeyError, ValueError) as exc:
            raise UploadError(503, "وضعیت سرویس بارگذاری معتبر نیست.") from exc
        return UploadInfo(identifier, size, offset, meta)

    def append(self, owner, identifier, offset, data):
        info = self.info(owner, identifier)
        if not re.fullmatch(r"[0-9]{1,9}", offset or "") or int(offset) != info.offset:
            raise UploadError(409, "جایگاه فایل تغییر کرده است؛ وضعیت را بازخوانی کنید.")
        if not data or len(data) > CHUNK_SIZE or info.offset + len(data) > info.size:
            raise UploadError(413, "اندازه قطعه بارگذاری مجاز نیست.")
        response = self._request(
            "PATCH",
            identifier,
            {"Upload-Offset": offset, "Content-Type": "application/offset+octet-stream"},
            data,
        )
        if response.headers.get("Upload-Offset") != str(info.offset + len(data)):
            raise UploadError(503, "جایگاه نهایی فایل تأیید نشد؛ وضعیت را بازخوانی کنید.")
        return info.offset + len(data)

    def cancel(self, owner, identifier):
        self.info(owner, identifier)
        self._request("DELETE", identifier)

    def pending(self, owner):
        result = []
        for index, path in enumerate(self.root.glob("*.info")):
            if index >= 16:
                raise UploadError(503, "تعداد فایل‌های موقت نیازمند بررسی است.")
            data = self._read_json(path.name)
            if not isinstance(data, dict) or not isinstance(data.get("MetaData"), dict):
                raise UploadError(503, "فراداده بارگذاری موقت معتبر نیست.")
            if data["MetaData"].get("owner") != str(owner):
                continue
            try:
                info = self.info(owner, path.stem)
            except UploadError as exc:
                if exc.status == 404:
                    continue  # It may have just been canceled by its owner.
                raise
            result.append(
                {
                    "id": info.id,
                    "name": info.metadata["name"],
                    "size": info.size,
                    "offset": info.offset,
                }
            )
        return result

    def completed_bytes(self, owner, identifier):
        info = self.info(owner, identifier)
        if info.offset != info.size:
            raise UploadError(409, "انتقال فایل هنوز کامل نشده است.")
        path = self.root / info.id
        if path.is_symlink() or (hasattr(path, "is_junction") and path.is_junction()):
            raise UploadError(503, "فایل بارگذاری معتبر نیست.")
        try:
            fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0))
            with os.fdopen(fd, "rb") as stream:
                status = os.fstat(stream.fileno())
                if (
                    not stat.S_ISREG(status.st_mode)
                    or status.st_nlink != 1
                    or status.st_size != info.size
                ):
                    raise ValueError
                data = stream.read(MAX_INPUT + 1)
            if len(data) != info.size:
                raise ValueError
        except (OSError, ValueError) as exc:
            raise UploadError(503, "فایل بارگذاری کامل و ایمن نیست.") from exc
        return info, data

    def receipt(self, owner, identifier):
        data = self._read_json(upload_id(identifier) + ".receipt")
        if data is None:
            return None
        try:
            if data["owner"] != str(owner):
                raise UploadError(404, "بارگذاری پیدا نشد.")
            return uuid.UUID(data["asset_id"])
        except (KeyError, ValueError, TypeError) as exc:
            raise UploadError(503, "رسید پردازش معتبر نیست.") from exc

    def finish(self, owner, identifier, asset_id):
        # Call only AFTER the ordinary video service committed its DB transaction.
        destination = self.root / (upload_id(identifier) + ".receipt")
        with tempfile.NamedTemporaryFile(dir=self.root, prefix=".receipt-", delete=False) as stream:
            temporary = Path(stream.name)
            stream.write(json.dumps({"owner": str(owner), "asset_id": str(asset_id)}).encode())
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, destination)
        # Raw quarantine is temporary, never a product/media/Snapshot blob.
        try:
            self.cancel(owner, identifier)
        except UploadError:
            pass  # Receipt permits safe replay; no database retry or data deletion.
