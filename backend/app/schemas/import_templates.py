"""Only reusable settings can be saved; business decisions are fresh per uploaded file."""

import uuid
from datetime import date, datetime
from typing import Literal, Self

from pydantic import BaseModel, Field, StrictBool, StrictStr, field_validator, model_validator

from app.schemas.catalog import Command, Revision, clean_name
from app.schemas.imports import HeaderName, PreviewInput, Sku
from app.services.imports.normalization import ImportValueError, normalize_header
from app.services.imports.preview import (
    ImportMode,
    ImportOptions,
    InventoryPolicy,
    validate_import_mapping,
)


class TemplateConfiguration(Command):
    mode: ImportMode
    mapping: dict[HeaderName, HeaderName] = Field(min_length=1, max_length=8)
    currency: Literal["rial", "toman"] | None = None
    inventory_policy: InventoryPolicy | None = None
    sheet_name: HeaderName | None = None

    @model_validator(mode="after")
    def valid_reusable_options(self) -> Self:
        for header in self.mapping.values():
            clean_name(header)
            if not normalize_header(header):
                raise ValueError("عنوان ستون قالب نمی‌تواند خالی باشد.")
        if self.sheet_name is not None:
            clean_name(self.sheet_name)
        try:
            self.mapping = validate_import_mapping(
                ImportOptions(self.mode, self.mapping, self.currency, self.inventory_policy)
            )
        except ImportValueError as exc:
            raise ValueError(str(exc)) from exc
        if self.mode not in {ImportMode.PRICES, ImportMode.COMBINED} and self.currency is not None:
            raise ValueError("قالب بدون قیمت نباید واحد قیمت داشته باشد.")
        return self


class TemplateCreate(Command):
    name: StrictStr = Field(min_length=1, max_length=120)
    configuration: TemplateConfiguration
    is_shared: StrictBool = False

    @field_validator("name", mode="before")
    @classmethod
    def valid_name(cls, value):
        return clean_name(value)


class TemplateUpdate(TemplateCreate):
    expected_revision: Revision
    confirmed: StrictBool = False


class TemplateArchive(Command):
    expected_revision: Revision
    archived: StrictBool
    confirmed: StrictBool = False


class TemplateUse(Command):
    expected_revision: Revision
    price_date: date | None = None
    branch_id: uuid.UUID | None = None
    snapshot_scope_skus: list[Sku] = Field(default_factory=list, max_length=20_000)
    snapshot_confirmed: StrictBool = False

    @field_validator("price_date", mode="before")
    @classmethod
    def explicit_date(cls, value):
        return PreviewInput.date_is_explicit(value)


class TemplateView(BaseModel):
    id: uuid.UUID
    name: str
    configuration: TemplateConfiguration
    is_shared: bool
    is_archived: bool
    created_by_id: uuid.UUID
    updated_by_id: uuid.UUID
    created_at: datetime
    updated_at: datetime
    revision: str
    can_edit: bool


class TemplatePage(BaseModel):
    items: list[TemplateView]
    total: int
    offset: int
    limit: int
