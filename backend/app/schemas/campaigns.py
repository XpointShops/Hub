"""Campaign commands accept processed media IDs, never raw files/HTML/storage URLs."""

import uuid
from datetime import datetime
from typing import Literal, Self

from pydantic import (
    AwareDatetime,
    BaseModel,
    Field,
    StrictBool,
    StrictStr,
    field_validator,
    model_validator,
)

from app.schemas.catalog import Command, Revision, clean_name


class CampaignValues(Command):
    title: StrictStr = Field(min_length=1, max_length=250)
    description: StrictStr | None = Field(default=None, max_length=20_000)
    cta_text: StrictStr | None = Field(default=None, max_length=120)
    cta_url: StrictStr | None = Field(default=None, max_length=1000)
    placement: Literal["festival", "banner"] = "festival"
    starts_at: AwareDatetime | None = None
    ends_at: AwareDatetime | None = None
    is_enabled: StrictBool = False
    media_id: uuid.UUID | None = None

    @field_validator("title", mode="before")
    @classmethod
    def valid_title(cls, value):
        return clean_name(value)

    @field_validator("description", "cta_text", "cta_url")
    @classmethod
    def optional_text(cls, value):
        return value.strip() or None if value is not None else None

    @model_validator(mode="after")
    def valid_schedule_and_media(self) -> Self:
        if self.starts_at and self.ends_at and self.ends_at <= self.starts_at:
            raise ValueError("پایان جشنواره باید بعد از شروع باشد.")
        if self.is_enabled and self.placement == "banner" and self.media_id is None:
            raise ValueError("بنر فعال باید یک تصویر پردازش‌شده داشته باشد.")
        return self


class CampaignCreate(CampaignValues):
    product_ids: list[uuid.UUID] = Field(default_factory=list, max_length=2000)
    confirmed: StrictBool = False

    @field_validator("product_ids")
    @classmethod
    def unique_products(cls, value):
        if value is not None and len(set(value)) != len(value):
            raise ValueError("کالای تکراری در جشنواره انتخاب شده است.")
        return sorted(value, key=str) if value is not None else None


class CampaignChange(CampaignCreate):
    # Omission by an older client must not erase an existing selection.
    product_ids: list[uuid.UUID] | None = Field(default=None, max_length=2000)
    expected_revision: Revision


class CampaignView(BaseModel):
    id: uuid.UUID
    title: str
    description: str | None
    cta_text: str | None
    cta_url: str | None
    placement: str
    starts_at: datetime | None
    ends_at: datetime | None
    is_enabled: bool
    media_id: uuid.UUID | None
    product_ids: list[uuid.UUID] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime
    revision: str
    state: Literal["disabled", "scheduled", "active", "ended"]


class CampaignPage(BaseModel):
    items: list[CampaignView]
    total: int
    offset: int
    limit: int


class CampaignProduct(BaseModel):
    id: uuid.UUID
    sku: str
    name: str
    is_draft: bool
    archived: bool


class CampaignProductPage(BaseModel):
    items: list[CampaignProduct]
    total: int
    offset: int
    limit: int
