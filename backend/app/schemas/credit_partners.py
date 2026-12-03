"""Plain approved descriptions; no raw HTML, external image URLs or lending decisions."""

import uuid
from typing import Self

from pydantic import Field, StrictBool, StrictStr, model_validator

from app.schemas.catalog import Command, Revision, clean_name


class CreditPartner(Command):
    id: uuid.UUID
    name: StrictStr = Field(min_length=1, max_length=160)
    description: StrictStr = Field(default="", max_length=4000)
    is_enabled: StrictBool = True
    logo_media_id: uuid.UUID | None = None

    @model_validator(mode="after")
    def normalized(self) -> Self:
        self.name = clean_name(self.name)
        self.description = self.description.strip()
        return self


class CreditDocument(Command):
    partners: list[CreditPartner] = Field(default_factory=list, max_length=48)

    @model_validator(mode="after")
    def unique(self) -> Self:
        if len({item.id for item in self.partners}) != len(self.partners):
            raise ValueError("شناسه همکار تکراری است.")
        if len({item.name.casefold() for item in self.partners}) != len(self.partners):
            raise ValueError("نام همکار تکراری است.")
        return self


class CreditSave(Command):
    expected_revision: Revision
    document: CreditDocument
    confirmed: StrictBool = False
