"""Pure import planning: this module cannot write to the database or source spreadsheet."""

import re
from collections import Counter
from dataclasses import asdict, dataclass, field
from enum import StrEnum
from typing import Any, Literal

from app.services.imports.normalization import (
    ImportValueError,
    normalize_availability,
    normalize_header,
    normalize_sku,
    normalize_text,
    parse_integer,
    parse_money_to_rial,
)
from app.services.imports.reader import SourceTable


class ImportMode(StrEnum):
    ADD = "add"
    PRICES = "prices"
    INVENTORY = "inventory"
    COMBINED = "combined"
    CATEGORIES = "categories"


class InventoryPolicy(StrEnum):
    MATCH_ONLY = "match_only"
    MARK_AVAILABLE = "mark_available"
    COMPLETE_SNAPSHOT = "complete_snapshot"


@dataclass(frozen=True)
class ProductState:
    sku: str
    name: str = ""
    price_rial: int | None = None
    quantity: int | None = None
    availability: str = "عدم نمایش"
    visibility_override: str = "inherit"
    category_path: tuple[str, ...] = ()
    archived: bool = False


@dataclass(frozen=True)
class ImportOptions:
    mode: ImportMode
    mapping: dict[str, str]
    currency: Literal["rial", "toman"] | None = None
    inventory_policy: InventoryPolicy | None = None
    snapshot_scope_skus: frozenset[str] = frozenset()
    snapshot_confirmed: bool = False


@dataclass
class PreviewRow:
    row_number: int | None
    sku: str | None
    action: str
    changes: dict[str, Any] = field(default_factory=dict)
    errors: list[dict[str, str]] = field(default_factory=list)
    warnings: list[dict[str, str]] = field(default_factory=list)
    category_suggestions: list[tuple[str, ...]] = field(default_factory=list)


@dataclass
class ImportPreview:
    mode: str
    rows: list[PreviewRow]

    @property
    def summary(self) -> dict[str, int]:
        counts = Counter(row.action for row in self.rows)
        return {key: counts[key] for key in ("add", "update", "unchanged", "skipped", "error")}

    def to_dict(self) -> dict[str, Any]:
        return {
            "mode": self.mode,
            "summary": self.summary,
            "can_apply": self.summary["error"] == 0,
            "rows": [asdict(row) for row in self.rows],
        }


def category_key(path: tuple[str, ...]) -> tuple[str, ...]:
    return tuple(
        re.sub(r"[\u200c\s_-]+", " ", normalize_text(value).replace("ي", "ی").replace("ك", "ک"))
        .strip()
        .casefold()
        for value in path
    )


def _issue(code: str, message: str) -> dict[str, str]:
    return {"code": code, "message": message}


def suggest_categories(name: str, paths: tuple[tuple[str, ...], ...]) -> list[tuple[str, ...]]:
    """Suggest existing paths only. Suggestions are never applied without human selection."""

    def words(value: str) -> str:
        return " ".join(re.sub(r"[^\w\s]", " ", category_key((value,))[0]).split())

    title = f" {words(name)} "
    candidates: dict[tuple[str, ...], int] = {}
    for path in paths:
        matched_depth, score = 0, 0
        for depth, segment in enumerate(path[1:], start=2):
            phrase = words(segment)
            if len(phrase) < 3 or phrase in {"سایر", "سایر مدل ها", "سایر محصولات"}:
                continue
            if f" {phrase} " in title:
                matched_depth, score = depth, score + len(phrase)
        if matched_depth:
            candidate = path[:matched_depth]
            candidates[candidate] = max(candidates.get(candidate, 0), score)
    # Do not display a broad parent when a more specific matching child is available.
    leaves = [
        path
        for path in candidates
        if not any(len(child) > len(path) and child[: len(path)] == path for child in candidates)
    ]
    return sorted(leaves, key=lambda path: (-candidates[path], path))[:3]


def validate_import_mapping(
    options: ImportOptions, headers: tuple[str, ...] | None = None
) -> dict[str, str]:
    """Shared static validation for reusable templates and actual file previews.

    Scope, date, actor authorization and file values are deliberately NOT reusable settings.
    """
    if options.mode not in set(ImportMode):
        raise ImportValueError("invalid_mode", "حالت Import معتبر نیست.")
    if options.inventory_policy is not None and options.inventory_policy not in set(
        InventoryPolicy
    ):
        raise ImportValueError("invalid_policy", "سیاست موجودی معتبر نیست.")
    allowed_fields = {
        ImportMode.ADD: {"sku", "name", "brand", "description", "group", "category", "subcategory"},
        ImportMode.PRICES: {"sku", "price"},
        ImportMode.INVENTORY: {"sku", "quantity", "availability"},
        ImportMode.COMBINED: {"sku", "price", "quantity", "availability"},
        ImportMode.CATEGORIES: {"sku", "group", "category", "subcategory"},
    }
    if set(options.mapping).difference(allowed_fields[options.mode]):
        raise ImportValueError("unsupported_mapping", "فیلد انتخاب‌شده در این حالت قابل تغییر نیست.")
    mapping = {field: normalize_header(header) for field, header in options.mapping.items()}
    required = {"sku"}
    if options.mode == ImportMode.ADD:
        required.add("name")
    if options.mode in {ImportMode.PRICES, ImportMode.COMBINED}:
        required.add("price")
        if options.currency not in {"rial", "toman"}:
            raise ImportValueError("currency_required", "واحد قیمت باید صریحاً انتخاب شود.")
    if options.mode == ImportMode.CATEGORIES:
        required.add("group")
    if not required.issubset(mapping):
        raise ImportValueError("missing_mapping", "نگاشت ستون‌های اجباری کامل نیست.")
    if headers is not None and any(header not in headers for header in mapping.values()):
        raise ImportValueError("missing_column", "ستون نگاشت‌شده در فایل وجود ندارد.")
    if len(set(mapping.values())) != len(mapping):
        raise ImportValueError("duplicate_mapping", "یک ستون به چند فیلد نگاشت شده است.")
    inventory_mode = options.mode in {ImportMode.INVENTORY, ImportMode.COMBINED}
    if options.mode == ImportMode.INVENTORY and options.inventory_policy is None:
        raise ImportValueError("inventory_policy_required", "روش تغییر موجودی را انتخاب کنید.")
    if (
        inventory_mode
        and options.inventory_policy
        in {InventoryPolicy.MATCH_ONLY, InventoryPolicy.COMPLETE_SNAPSHOT}
        and not {"quantity", "availability"}.intersection(mapping)
    ):
        raise ImportValueError("inventory_column_required", "ستون تعداد یا وضعیت موجودی لازم است.")
    if not inventory_mode and options.inventory_policy is not None:
        raise ImportValueError("invalid_inventory_policy", "این حالت نباید موجودی را تغییر دهد.")
    return mapping


def build_preview(
    table: SourceTable,
    options: ImportOptions,
    existing: dict[str, ProductState],
    category_paths: tuple[tuple[str, ...], ...] = (),
    *,
    authorized_snapshot: bool = False,
) -> ImportPreview:
    """Build a plan. Authorization must come from a trusted caller, not upload data."""
    mapping = validate_import_mapping(options, table.headers)
    inventory_mode = options.mode in {ImportMode.INVENTORY, ImportMode.COMBINED}
    if options.inventory_policy == InventoryPolicy.COMPLETE_SNAPSHOT:
        if (
            not authorized_snapshot
            or not options.snapshot_confirmed
            or not options.snapshot_scope_skus
        ):
            raise ImportValueError(
                "snapshot_not_authorized", "تصویر کامل موجودی به مجوز، محدوده و تأیید نیاز دارد."
            )
        if not options.snapshot_scope_skus.issubset(existing):
            raise ImportValueError("invalid_scope", "محدوده شامل کد محصول ناشناخته است.")

    # Every existing prefix is valid, including a main group without deeper categories.
    taxonomy = {
        category_key(path[:depth]): path[:depth]
        for path in category_paths
        for depth in range(1, len(path) + 1)
    }
    raw_records = []
    codes = []
    for source in table.rows:
        values = {field: source.values[header] for field, header in mapping.items()}
        try:
            sku = normalize_sku(values.get("sku"))
            codes.append(sku)
            raw_records.append((source.number, sku, values, None))
        except ImportValueError as exc:
            raw_records.append((source.number, None, values, exc))
    duplicates = {sku for sku, count in Counter(codes).items() if count > 1}
    rows = []
    for number, sku, values, sku_error in raw_records:
        result = PreviewRow(number, sku, "unchanged")
        rows.append(result)
        try:
            if sku_error:
                raise sku_error
            assert sku is not None
            if sku in duplicates:
                raise ImportValueError(
                    "duplicate_sku", "کد محصول در فایل تکراری است؛ هیچ ردیف آن اعمال نمی‌شود."
                )
            if isinstance(values["sku"], (int, float)):
                result.warnings.append(
                    _issue("numeric_sku", "کد عددی است؛ صفر ابتدایی احتمالی قابل بازیابی نیست.")
                )
                if len(sku) > 15:
                    raise ImportValueError(
                        "unsafe_numeric_sku", "کد عددی بیش از ۱۵ رقم دقت قابل اعتماد Excel ندارد."
                    )
            current = existing.get(sku)
            if options.mode == ImportMode.ADD and current:
                result.action = "skipped"
                continue
            if options.mode != ImportMode.ADD and current is None:
                raise ImportValueError("unmatched_sku", "محصولی با این کد پیدا نشد.")
            if current and current.archived:
                raise ImportValueError(
                    "archived_product", "محصول آرشیوشده باید ابتدا با مجوز بازیابی شود."
                )
            if options.inventory_policy == InventoryPolicy.COMPLETE_SNAPSHOT:
                if sku not in options.snapshot_scope_skus:
                    raise ImportValueError(
                        "outside_scope", "کد محصول خارج از محدوده تصویر کامل موجودی است."
                    )

            if options.mode == ImportMode.ADD:
                name = normalize_text(values.get("name"))
                if not name or name.startswith("=") or len(name) > 500:
                    raise ImportValueError(
                        "invalid_name", "نام محصول الزامی و حداکثر ۵۰۰ نویسه است."
                    )
                result.changes = {
                    "name": name,
                    "brand": normalize_text(values.get("brand")),
                    "description": normalize_text(values.get("description")),
                    "availability": "عدم نمایش",
                    "is_draft": True,
                }
            if options.mode in {ImportMode.ADD, ImportMode.CATEGORIES}:
                group = normalize_text(values.get("group"))
                category = normalize_text(values.get("category"))
                subcategory = normalize_text(values.get("subcategory"))
                if group or category or subcategory or options.mode == ImportMode.CATEGORIES:
                    if not group or (subcategory and not category):
                        raise ImportValueError(
                            "invalid_category", "رابطه گروه، دسته و زیرمجموعه معتبر نیست."
                        )
                    path = (
                        (group, category, subcategory)
                        if subcategory
                        else (group, category)
                        if category
                        else (group,)
                    )
                    canonical = taxonomy.get(category_key(path))
                    if canonical is None:
                        raise ImportValueError(
                            "invalid_category", "رابطه گروه، دسته و زیرمجموعه معتبر نیست."
                        )
                    if current is None or current.category_path != canonical:
                        result.changes["category_path"] = canonical
                else:
                    result.category_suggestions = suggest_categories(name, category_paths)
                    result.warnings.append(
                        _issue(
                            "category_review_required", "دسته مشخص نیست؛ نیاز به بررسی انسانی دارد."
                        )
                    )
            if options.mode in {ImportMode.PRICES, ImportMode.COMBINED}:
                assert current is not None and options.currency is not None
                price = parse_money_to_rial(values.get("price"), options.currency)
                if price != current.price_rial:
                    result.changes["price_rial"] = price
                if (
                    current.price_rial
                    and abs(price - current.price_rial) * 100 > current.price_rial * 50
                ):
                    result.warnings.append(
                        _issue("large_price_change", "قیمت بیش از ۵۰ درصد تغییر می‌کند.")
                    )
            if inventory_mode and options.inventory_policy is not None:
                assert current is not None
                quantity = None
                availability = None
                if options.inventory_policy == InventoryPolicy.MARK_AVAILABLE:
                    availability = "موجود"
                else:
                    if "quantity" in mapping:
                        quantity = parse_integer(
                            values.get("quantity"), field_name="quantity", allow_empty=True
                        )
                        if quantity is not None and not 0 <= quantity <= 2_147_483_647:
                            raise ImportValueError(
                                "invalid_quantity", "تعداد موجودی باید عدد صحیح نامنفی باشد."
                            )
                    if "availability" in mapping and normalize_text(values.get("availability")):
                        availability = normalize_availability(values["availability"])
                    if quantity is None and availability is None:
                        raise ImportValueError(
                            "missing_inventory", "تعداد یا وضعیت موجودی خالی است."
                        )
                    if availability is None:
                        availability = "موجود" if quantity else "ناموجود"
                if quantity is not None and quantity != current.quantity:
                    result.changes["quantity"] = quantity
                if current.visibility_override == "hidden" or current.availability == "عدم نمایش":
                    result.warnings.append(
                        _issue("manual_hiding_preserved", "پنهان‌بودن محصول محفوظ می‌ماند.")
                    )
                elif availability != current.availability:
                    result.changes["availability"] = availability
            result.action = (
                "add" if current is None else ("update" if result.changes else "unchanged")
            )
        except ImportValueError as exc:
            result.action = "error"
            result.changes = {}
            result.errors.append(_issue(exc.code, str(exc)))

    if options.inventory_policy == InventoryPolicy.COMPLETE_SNAPSHOT:
        # Any invalid row blocks destructive inference for the entire snapshot.
        if not any(row.action == "error" for row in rows):
            for sku in sorted(options.snapshot_scope_skus.difference(codes)):
                current = existing[sku]
                row = PreviewRow(None, sku, "unchanged")
                if current.archived:
                    row.action = "skipped"
                else:
                    if current.quantity != 0:
                        row.changes["quantity"] = 0
                    if (
                        current.availability == "عدم نمایش"
                        or current.visibility_override == "hidden"
                    ):
                        row.warnings.append(
                            _issue("manual_hiding_preserved", "پنهان‌بودن محصول محفوظ می‌ماند.")
                        )
                    elif current.availability != "ناموجود":
                        row.changes["availability"] = "ناموجود"
                    row.action = "update" if row.changes else "unchanged"
                rows.append(row)
    return ImportPreview(options.mode, rows)
