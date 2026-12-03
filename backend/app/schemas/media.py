"""Private image-library and gallery contracts. No caller-controlled storage paths."""

import uuid
from datetime import datetime
from typing import Literal, Self

from pydantic import BaseModel, Field, StrictBool, StrictStr, field_validator, model_validator

from app.schemas.catalog import Command, Revision, clean_name


class MediaView(BaseModel):
    id: uuid.UUID
    kind: Literal["image"] = "image"
    original_name: str
    content_type: Literal["image/webp"] = "image/webp"
    size_bytes: int
    width: int
    height: int
    archived: bool
    created_at: datetime
    updated_at: datetime
    revision: str


class MediaPage(BaseModel):
    items: list[MediaView]
    total: int
    offset: int
    limit: int


class MediaArchive(Command):
    expected_revision: Revision
    archived: StrictBool
    confirmed: StrictBool = False


class CategoryThumbnailChange(Command):
    expected_revision: Revision
    media_id: uuid.UUID | None
    confirmed: StrictBool = False


class GalleryItem(Command):
    media_id: uuid.UUID
    role: Literal["primary", "gallery"] = "gallery"
    alt_text: StrictStr | None = Field(default=None, max_length=500)

    @field_validator("alt_text")
    @classmethod
    def valid_alt(cls, value):
        return clean_name(value) if value is not None and value.strip() else None


class GalleryChange(Command):
    expected_revision: Revision
    items: list[GalleryItem] = Field(max_length=32)
    confirmed: StrictBool = False

    @model_validator(mode="after")
    def unique_images(self) -> Self:
        if len({item.media_id for item in self.items}) != len(self.items):
            raise ValueError("هر عکس فقط یک بار در گالری انتخاب می‌شود.")
        if sum(item.role == "primary" for item in self.items) > 1:
            raise ValueError("حداکثر یک عکس اصلی می‌توان انتخاب کرد.")
        return self


class GalleryImage(MediaView):
    role: Literal["primary", "gallery"]
    sort_order: int
    alt_text: str | None


class GalleryView(BaseModel):
    product_id: uuid.UUID
    revision: str
    items: list[GalleryImage]
    other_media_count: int


class VideoView(BaseModel):
    id: uuid.UUID
    kind: Literal["video"] = "video"
    content_type: Literal["video/mp4"] = "video/mp4"
    original_name: str
    size_bytes: int
    width: int
    height: int
    duration_ms: int = Field(gt=0, le=300_000)
    has_audio: bool
    archived: bool
    created_at: datetime
    updated_at: datetime
    revision: str


class VideoPage(BaseModel):
    items: list[VideoView]
    total: int
    offset: int
    limit: int


class ProductVideoView(BaseModel):
    product_id: uuid.UUID
    revision: str
    item: VideoView | None
    alt_text: str | None
    unmanaged_video_count: int


class ProductVideoChange(Command):
    expected_revision: Revision
    media_id: uuid.UUID | None
    alt_text: StrictStr | None = Field(default=None, max_length=500)
    confirmed: StrictBool = False

    @field_validator("alt_text")
    @classmethod
    def valid_alt(cls, value):
        return clean_name(value) if value is not None and value.strip() else None
