"""Text labels are independent of inventory and never authorize visibility changes."""

import uuid
from typing import Literal

from pydantic import BaseModel, Field, StrictBool, StrictStr, field_validator

from app.schemas.catalog import Command, Revision, Selection, clean_name


class TagCreate(Command):
    name: StrictStr = Field(min_length=1, max_length=120)

    @field_validator("name", mode="before")
    @classmethod
    def valid_name(cls, value):
        return clean_name(value)


class TagRename(TagCreate):
    expected_revision: Revision
    confirmed: StrictBool = False


class TagView(BaseModel):
    id: uuid.UUID
    name: str
    revision: str


class TagPage(BaseModel):
    items: list[TagView]
    total: int
    offset: int
    limit: int


class ProductTagsView(BaseModel):
    product_id: uuid.UUID
    revision: str
    items: list[TagView]


class TagsChange(Command):
    tag_ids: list[uuid.UUID] = Field(max_length=32)
    operation: Literal["add", "remove", "replace"]
    confirmed: StrictBool = False

    @field_validator("tag_ids")
    @classmethod
    def unique_tags(cls, value):
        if len(set(value)) != len(value):
            raise ValueError("هر برچسب فقط یک بار انتخاب شود.")
        return value


class ProductTagsChange(TagsChange):
    expected_revision: Revision


class TagsSelection(Command):
    ids: list[uuid.UUID] = Field(min_length=1, max_length=100)

    @field_validator("ids")
    @classmethod
    def unique_ids(cls, value):
        if len(set(value)) != len(value):
            raise ValueError("هر کالا فقط یک بار انتخاب شود.")
        return value


class BulkTagsChange(TagsChange):
    items: list[Selection] = Field(min_length=1, max_length=100)

    @field_validator("items")
    @classmethod
    def unique_products(cls, value):
        if len({item.id for item in value}) != len(value):
            raise ValueError("هر کالا فقط یک بار انتخاب شود.")
        return value
