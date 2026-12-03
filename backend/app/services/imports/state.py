"""Stable import state serialization and conflict detection, independent of HTTP/SQLAlchemy."""

import hashlib
import json
from datetime import date, datetime
from typing import Any


class ImportConflict(ValueError):
    pass


def json_safe(value: Any) -> Any:
    # Preserve exact input bytes separately; this representation is for readable staging/audit.
    return json.loads(json.dumps(value, ensure_ascii=False, default=str, allow_nan=False))


def fingerprint(value: Any) -> str:
    canonical = json.dumps(
        value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), default=str
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def require_unchanged(expected: dict | None, current: dict | None) -> None:
    if fingerprint(expected) != fingerprint(current):
        raise ImportConflict("اطلاعات پس از پیش‌نمایش تغییر کرده است؛ پیش‌نمایش تازه بگیرید.")


def validate_price_date(incoming: date | None, current: date | None, today: date) -> None:
    if incoming is None:
        raise ValueError("تاریخ قیمت روز باید مشخص باشد.")
    if isinstance(incoming, datetime) or incoming > today:
        raise ValueError("تاریخ قیمت روز معتبر نیست یا هنوز نرسیده است.")
    if current is not None and incoming < current:
        raise ImportConflict("این فایل از قیمت فعال قدیمی‌تر است و نباید جایگزین آن شود.")
