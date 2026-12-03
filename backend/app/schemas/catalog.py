"""Private catalog commands. IDs, source provenance and SKU cannot be mass-assigned."""

import json
import unicodedata
import uuid
from datetime import date, datetime
from typing import Annotated, Literal, Self

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    JsonValue,
    StrictBool,
    StrictStr,
    StringConstraints,
    field_validator,
    model_validator,
)

from app.services.imports.normalization import normalize_sku, normalize_text

Revision = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
Availability = Literal["موجود", "ناموجود", "عدم نمایش"]
Visibility = Literal["inherit", "visible", "hidden"]
Slug = Annotated[str, StringConstraints(pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$", max_length=200)]


def clean_name(value: str) -> str:
    if not isinstance(value, str):
        raise ValueError("نام باید متن باشد.")
    value = normalize_text(value)
    if not value or any(
        unicodedata.category(char).startswith("C") for char in value if char != "\u200c"
    ):
        raise ValueError("نام معتبر و غیرخالی لازم است.")
    return value


class Command(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class ProductChanges(Command):
    name: StrictStr | None = Field(default=None, min_length=1, max_length=500)
    brand_id: uuid.UUID | None = None
    category_id: uuid.UUID | None = None
    description: StrictStr | None = Field(default=None, max_length=20_000)
    specifications: dict[str, JsonValue] | None = None
    is_draft: StrictBool | None = None
    visibility_override: Visibility | None = None

    @field_validator("name", mode="before")
    @classmethod
    def valid_name(cls, value):
        return clean_name(value) if value is not None else value

    @field_validator("specifications")
    @classmethod
    def bounded_specifications(cls, value):
        if value is None:
            return value
        if len(json.dumps(value, ensure_ascii=False, allow_nan=False).encode()) > 50_000:
            raise ValueError("حجم مشخصات فنی بیش از حد مجاز است.")
        pending, count = [(value, 0)], 0
        while pending:
            item, depth = pending.pop()
            count += 1
            if count > 512 or depth > 5:
                raise ValueError("ساختار مشخصات فنی بیش از حد بزرگ یا تو در تو است.")
            if isinstance(item, dict):
                if any(not key.strip() or len(key) > 160 for key in item):
                    raise ValueError("عنوان مشخصات فنی معتبر نیست.")
                pending.extend((child, depth + 1) for child in item.values())
            elif isinstance(item, list):
                pending.extend((child, depth + 1) for child in item)
        return value

    @model_validator(mode="after")
    def changes_are_explicit(self) -> Self:
        fields = self.model_fields_set & set(ProductChanges.model_fields)
        if type(self) is ProductChanges and not fields:
            raise ValueError("حداقل یک تغییر لازم است.")
        for name in fields - {"brand_id", "category_id", "description"}:
            if getattr(self, name) is None:
                raise ValueError("این فیلد نمی‌تواند خالی شود.")
        return self


class ProductCreate(ProductChanges):
    sku: StrictStr = Field(min_length=1, max_length=80)
    name: StrictStr = Field(min_length=1, max_length=500)
    # Creation is always a hidden draft; clients cannot override these defaults.
    is_draft: Literal[True] = True
    visibility_override: Literal["hidden"] = "hidden"

    @field_validator("sku", mode="before")
    @classmethod
    def text_sku(cls, value):
        if not isinstance(value, str):
            raise ValueError("کد کالا باید متن باشد تا صفرهای ابتدایی حفظ شوند.")
        return normalize_sku(value)


class ProductPatch(ProductChanges):
    expected_revision: Revision
    confirmed: StrictBool = False

    @model_validator(mode="after")
    def nonempty_patch(self) -> Self:
        if not self.model_fields_set & set(ProductChanges.model_fields):
            raise ValueError("حداقل یک تغییر لازم است.")
        return self


class Selection(Command):
    id: uuid.UUID
    expected_revision: Revision


class BulkProductPatch(Command):
    items: list[Selection] = Field(min_length=1, max_length=100)
    changes: ProductChanges
    confirmed: StrictBool

    @field_validator("items")
    @classmethod
    def unique_selection(cls, value):
        if len({item.id for item in value}) != len(value):
            raise ValueError("هر کالا فقط یک بار انتخاب شود.")
        return value


class ArchiveChange(Command):
    expected_revision: Revision
    archived: StrictBool
    confirmed: StrictBool


class PriceChange(Command):
    expected_revision: Revision
    amount: StrictStr = Field(min_length=1, max_length=80)
    currency: Literal["rial", "toman"]
    business_date: date
    confirmed: StrictBool
    large_change_confirmed: StrictBool = False


class InventoryChange(Command):
    expected_revision: Revision
    quantity: Annotated[int, Field(strict=True, ge=0, le=2_147_483_647)] | None = None
    availability_status: Availability | None = None
    confirmed: StrictBool

    @model_validator(mode="after")
    def nonempty_inventory(self) -> Self:
        if not self.model_fields_set & {"quantity", "availability_status"}:
            raise ValueError("تعداد یا وضعیت موجودی را صریح مشخص کنید.")
        if "availability_status" in self.model_fields_set and self.availability_status is None:
            raise ValueError("وضعیت موجودی نمی‌تواند خالی باشد.")
        return self


class BrandCreate(Command):
    name: StrictStr = Field(min_length=1, max_length=160)

    _clean_name = field_validator("name", mode="before")(clean_name)


class BrandPatch(Command):
    expected_revision: Revision
    name: StrictStr | None = Field(default=None, min_length=1, max_length=160)
    is_enabled: StrictBool | None = None
    confirmed: StrictBool = False

    @field_validator("name", mode="before")
    @classmethod
    def normalized_name(cls, value):
        return clean_name(value) if value is not None else value

    @model_validator(mode="after")
    def explicit_brand_changes(self) -> Self:
        changes = self.model_fields_set & {"name", "is_enabled"}
        if not changes or any(getattr(self, key) is None for key in changes):
            raise ValueError("حداقل یک تغییر غیرخالی لازم است.")
        if self.name is not None:
            self.name = clean_name(self.name)
        return self


class CategoryCreate(BrandCreate):
    parent_id: uuid.UUID | None = None
    slug: Slug
    sort_order: int = Field(default=0, strict=True, ge=0, le=2_147_483_647)


class CategoryPatch(BrandPatch):
    parent_id: uuid.UUID | None = None
    slug: Slug | None = None
    sort_order: int | None = Field(default=None, strict=True, ge=0, le=2_147_483_647)

    @model_validator(mode="after")
    def explicit_brand_changes(self) -> Self:
        changes = self.model_fields_set - {"expected_revision", "confirmed"}
        if not changes or any(getattr(self, key) is None for key in changes - {"parent_id"}):
            raise ValueError("حداقل یک تغییر معتبر لازم است.")
        if self.name is not None:
            self.name = clean_name(self.name)
        return self


class ProductSummary(BaseModel):
    id: uuid.UUID
    sku: str
    name: str
    brand_id: uuid.UUID | None
    brand_name: str | None
    category_id: uuid.UUID | None
    category_path: list[str]
    availability_status: Availability
    visibility_override: Visibility
    is_draft: bool
    archived_at: datetime | None
    public_visible: bool
    current_price_rial: str | None  # BigInt-safe JSON for browsers and future native clients.
    price_business_date: date | None
    hq_quantity: int | None  # Private only; never part of the future public snapshot DTO.
    updated_at: datetime
    revision: str


class ProductView(ProductSummary):
    description: str | None
    specifications: dict[str, JsonValue]


class ProductPage(BaseModel):
    items: list[ProductSummary]
    total: int
    offset: int
    limit: int


class BrandView(BaseModel):
    id: uuid.UUID
    name: str
    is_enabled: bool
    updated_at: datetime
    revision: str


class BrandPage(BaseModel):
    items: list[BrandView]
    total: int
    offset: int
    limit: int


class CategoryView(BrandView):
    thumbnail_media_id: uuid.UUID | None = None
    parent_id: uuid.UUID | None
    slug: str
    level: int
    sort_order: int
    path: list[str]
    effective_enabled: bool


class CategoryPage(BaseModel):
    items: list[CategoryView]
    total: int
    offset: int
    limit: int


class PriceView(BaseModel):
    id: uuid.UUID
    amount_rial: str
    source: str
    source_amount: str | None
    source_currency: str | None
    business_date: date | None
    valid_from: datetime
    valid_to: datetime | None


class PricePage(BaseModel):
    items: list[PriceView]
    total: int
    offset: int
    limit: int


class InventoryHistoryView(BaseModel):
    id: uuid.UUID
    action: str
    actor_name: str | None
    created_at: datetime
    branch_id: uuid.UUID | None
    before_quantity: int | None
    after_quantity: int | None
    before_status: Availability | None
    after_status: Availability | None


class InventoryHistoryPage(BaseModel):
    items: list[InventoryHistoryView]
    total: int
    offset: int
    limit: int
