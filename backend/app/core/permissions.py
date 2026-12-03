"""Explicit owner-controlled capabilities. Missing or unknown grants fail closed."""

from __future__ import annotations

import json
from enum import StrEnum
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from app.models import User


class Permission(StrEnum):
    IMPORT_ADD = "imports.add"
    IMPORT_PRICES = "imports.prices"
    IMPORT_INVENTORY = "imports.inventory"
    IMPORT_CATEGORIES = "imports.categories"
    PRODUCTS = "products.manage"
    CATEGORIES = "categories.manage"
    BRANDS = "brands.manage"
    BRANCHES = "branches.manage"
    MEDIA = "media.manage"
    CAMPAIGNS = "campaigns.manage"
    INQUIRIES = "inquiries.manage"
    REPORTS = "reports.view"
    AUDIT = "audit.view"
    PUBLISH = "catalog.publish"


ALL_PERMISSIONS = tuple(sorted(item.value for item in Permission))
DEFAULT_PERMISSIONS = (Permission.IMPORT_PRICES.value, Permission.IMPORT_INVENTORY.value)
# Owner-selected presets, not a new privilege system or an automatic account migration.
# The existing explicit capabilities remain authoritative at every write endpoint.
ACCESS_PROFILES = (
    {
        "id": "supply",
        "label": "تأمین کالا",
        "description": "به‌روزرسانی کالا، قیمت، موجودی و تصاویر؛ بدون تأیید یا انتشار کاتالوگ.",
        "permissions": sorted(
            [
                Permission.IMPORT_ADD.value,
                Permission.IMPORT_PRICES.value,
                Permission.IMPORT_INVENTORY.value,
                Permission.IMPORT_CATEGORIES.value,
                Permission.PRODUCTS.value,
                Permission.MEDIA.value,
            ]
        ),
    },
    {
        "id": "marketing",
        "label": "مدیر بازاریابی",
        "description": (
            "بررسی و انتشار، مدیریت جشنواره، مشاهده گزارش و پیگیری درخواست تماس مشتری؛ "
            "بدون تغییر قیمت و موجودی."
        ),
        "permissions": sorted(
            [
                Permission.PUBLISH.value,
                Permission.REPORTS.value,
                Permission.AUDIT.value,
                Permission.CAMPAIGNS.value,
                Permission.INQUIRIES.value,
                Permission.BRANCHES.value,
                Permission.MEDIA.value,
            ]
        ),
    },
)
PERMISSION_CHECK_SQL = (
    "jsonb_typeof(permissions) = 'array' AND permissions <@ '"
    + json.dumps(ALL_PERMISSIONS)
    + "'::jsonb"
)


def effective_permissions(user: User) -> list[str]:
    if user.is_active is not True:
        return []
    if user.is_owner is True:
        return list(ALL_PERMISSIONS)
    return sorted(
        {
            value
            for value in (user.permissions or [])
            if isinstance(value, str) and value in ALL_PERMISSIONS
        }
    )


def require_permission(user: User, permission: str) -> None:
    if permission not in effective_permissions(user):
        raise PermissionError("اجازه انجام این عملیات را ندارید؛ از مدیرکل دسترسی بگیرید.")


def require_owner(user: User) -> None:
    if user.is_active is not True or user.is_owner is not True:
        raise PermissionError("این بخش فقط در اختیار مدیرکل است.")


def require_import(user: User, mode: str, inventory_policy: str | None = None) -> None:
    # Replacing an entire scoped inventory is more powerful than day-to-day updates.
    if inventory_policy == "complete_snapshot":
        require_owner(user)
    if mode == "combined":
        require_permission(user, Permission.IMPORT_PRICES)
        if inventory_policy is not None:
            require_permission(user, Permission.IMPORT_INVENTORY)
    else:
        permission = {
            "add": Permission.IMPORT_ADD,
            "prices": Permission.IMPORT_PRICES,
            "inventory": Permission.IMPORT_INVENTORY,
            "categories": Permission.IMPORT_CATEGORIES,
        }.get(mode)
        if permission is None:
            raise PermissionError("نوع عملیات مجاز نیست.")
        require_permission(user, permission)


def require_any_import(user: User) -> None:
    if not any(value.startswith("imports.") for value in effective_permissions(user)):
        raise PermissionError("دسترسی ورود فایل برای این حساب فعال نیست.")
