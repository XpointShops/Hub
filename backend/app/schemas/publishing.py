"""Whitelisted public data, deliberately unrelated to private product/admin response models."""

import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, JsonValue, StrictBool, TypeAdapter

from app.schemas.catalog import Command, Revision


class PublicModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class PublicImage(PublicModel):
    id: uuid.UUID
    width: int
    height: int
    main: str
    thumbnail: str
    role: Literal["primary", "gallery"] = "gallery"
    alt_text: str | None = None


class PublicProduct(PublicModel):
    id: uuid.UUID
    sku: str
    name: str
    brand_id: uuid.UUID | None
    brand_name: str | None
    category_id: uuid.UUID | None
    category_path: list[str]
    availability_status: Literal["موجود", "ناموجود"]
    price_rial: str | None
    price_business_date: date | None
    description: str | None
    specifications: dict[str, JsonValue]
    tags: list[str]
    images: list[PublicImage]


class PublicBrand(PublicModel):
    id: uuid.UUID
    name: str


class PublicCategory(PublicModel):
    id: uuid.UUID
    parent_id: uuid.UUID | None
    name: str
    slug: str
    level: int
    sort_order: int
    path: list[str]
    product_count: int
    thumbnail: PublicImage | None


class PublicCampaign(PublicModel):
    id: uuid.UUID
    title: str
    description: str | None
    cta_text: str | None
    cta_url: str | None
    placement: str
    starts_at: datetime | None
    ends_at: datetime | None
    image: PublicImage | None


class PublicSnapshot(PublicModel):
    schema_version: Literal[1] = 1
    products: list[PublicProduct]
    brands: list[PublicBrand]
    categories: list[PublicCategory]
    campaigns: list[PublicCampaign]


class PublicVideo(PublicModel):
    id: uuid.UUID
    width: int
    height: int
    duration_ms: int = Field(gt=0, le=300_000)
    has_audio: bool
    main: str
    poster: str
    alt_text: str | None = None


class PublicProductV2(PublicProduct):
    video: PublicVideo | None = None


class PublicSnapshotV2(PublicSnapshot):
    schema_version: Literal[2] = 2
    products: list[PublicProductV2]


class PublicCampaignV3(PublicCampaign):
    product_ids: list[uuid.UUID] = Field(default_factory=list, max_length=2000)


class PublicSnapshotV3(PublicSnapshotV2):
    schema_version: Literal[3] = 3
    campaigns: list[PublicCampaignV3]


class PublicCreditPartner(PublicModel):
    id: uuid.UUID
    name: str = Field(min_length=1, max_length=160)
    description: str | None = Field(max_length=4000)
    image: PublicImage | None


class PublicSnapshotV4(PublicSnapshotV3):
    schema_version: Literal[4] = 4
    credit_partners: list[PublicCreditPartner] = Field(default_factory=list, max_length=48)


SNAPSHOT_ADAPTER = TypeAdapter(
    PublicSnapshotV4 | PublicSnapshotV3 | PublicSnapshotV2 | PublicSnapshot
)


class PrepareCommand(Command):
    confirmed: StrictBool = False
    allow_empty_catalog: StrictBool = False


class ActivateCommand(Command):
    expected_current_revision: Revision | None
    confirmed: StrictBool = False


class RollbackCommand(Command):
    expected_current_revision: Revision
    confirmed: StrictBool = False


class ReconcileCommand(Command):
    confirmed: StrictBool = False


class SnapshotView(BaseModel):
    id: uuid.UUID
    version: str
    state: str
    checksum_sha256: str | None
    product_count: int
    created_at: datetime
    published_at: datetime | None
    is_current: bool


class SnapshotPage(BaseModel):
    items: list[SnapshotView]
    total: int
    offset: int
    limit: int


class SnapshotPreview(BaseModel):
    snapshot: SnapshotView
    source_current: bool
    data: PublicSnapshotV4 | PublicSnapshotV3 | PublicSnapshotV2 | PublicSnapshot


class PublicationPointer(PublicModel):
    format_version: Literal[1] = 1
    version: str = Field(pattern=r"^v1-[a-f0-9]{64}$")
    data_sha256: Revision
    product_count: int = Field(ge=0)
    activated_at: datetime
    revision: Revision


class PublicCurrent(PublicationPointer):
    data_url: str


class ReconcileView(BaseModel):
    result: Literal["clean", "acknowledged", "not_activated"]
    current_revision: str | None
