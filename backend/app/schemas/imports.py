"""Explicit administration contracts; uploaded bytes never appear in JSON responses."""

import re
import uuid
from datetime import date, datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from app.services.imports.normalization import normalize_sku
from app.services.imports.preview import ImportMode, ImportOptions, InventoryPolicy

HeaderName = Annotated[str, StringConstraints(min_length=1, max_length=160)]
Sku = Annotated[str, StringConstraints(min_length=1, max_length=80)]


class PreviewInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: ImportMode
    mapping: dict[HeaderName, HeaderName] = Field(min_length=1, max_length=8)
    currency: Literal["rial", "toman"] | None = None
    inventory_policy: InventoryPolicy | None = None
    snapshot_scope_skus: list[Sku] = Field(default_factory=list, max_length=20_000)
    snapshot_confirmed: bool = Field(default=False, strict=True)
    price_date: date | None = None
    branch_id: uuid.UUID | None = None
    sheet_name: HeaderName | None = None

    @field_validator("price_date", mode="before")
    @classmethod
    def date_is_explicit(cls, value):
        if value is not None and (
            not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value)
        ):
            raise ValueError("تاریخ باید به‌شکل YYYY-MM-DD باشد.")
        return value

    def options(self) -> ImportOptions:
        return ImportOptions(
            mode=self.mode,
            mapping=self.mapping,
            currency=self.currency,
            inventory_policy=self.inventory_policy,
            snapshot_scope_skus=frozenset(normalize_sku(sku) for sku in self.snapshot_scope_skus),
            snapshot_confirmed=self.snapshot_confirmed,
        )


class ApplyInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    preview_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    confirmed: bool
    snapshot_confirmed: bool = False


class RollbackInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    confirmed: bool


class BatchView(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    mode: str
    status: str
    original_filename: str
    file_checksum: str
    currency_unit: str | None
    mapping_json: dict[str, str]
    scope_json: dict[str, Any]
    summary_json: dict[str, Any]
    created_by_id: uuid.UUID | None
    created_at: datetime
    applied_at: datetime | None
    rolled_back_at: datetime | None

    @property
    def can_apply(self) -> bool:
        return self.status == "previewed" and self.summary_json.get("error", 1) == 0


class RowView(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    row_number: int
    sku: str | None
    action: str
    normalized_data: dict[str, Any]
    errors: list[dict[str, Any]]
    before_data: dict[str, Any] | None
    after_data: dict[str, Any] | None
    applied_at: datetime | None


class BatchPage(BaseModel):
    items: list[BatchView]
    total: int
    offset: int
    limit: int


class RowPage(BaseModel):
    batch: BatchView
    items: list[RowView]
    total: int
    offset: int
    limit: int
    can_apply: bool


class InspectionView(BaseModel):
    headers: list[str]
    row_count: int
    sheet_name: str | None
    sheet_names: list[str] = Field(default_factory=list)
    file_checksum: str
    sample: list[dict[str, Any]]
