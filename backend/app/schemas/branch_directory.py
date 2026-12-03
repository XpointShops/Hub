"""Bounded public branch records; no staff, credentials or arbitrary media URLs."""

import re
from datetime import date
from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.services.branch_geo import province_map


class BranchPhoto(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    src: str = Field(pattern=r"^assets/storefronts/branch-\d{3,8}\.webp$")
    width: int = Field(gt=0, le=10000)
    height: int = Field(gt=0, le=10000)


class DirectoryBranch(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: str = Field(pattern=r"^branch-\d{3,8}$")
    name: str = Field(min_length=1, max_length=200)
    category: Literal["xpoint", "maadiran", "kanon", "xvision"]
    status: Literal["فعال", "غیرفعال", "در حال بازسازی", "طراحی مجدد"]
    province: str = Field(min_length=1, max_length=80)
    city: str = Field(min_length=1, max_length=160)
    address: str = Field(min_length=1, max_length=2000)
    phone: str = Field(max_length=1000)
    phones: list[str] = Field(max_length=20)
    hours: str = Field(max_length=1000)
    latitude: float | None = Field(default=None, ge=24, le=40, allow_inf_nan=False)
    longitude: float | None = Field(default=None, ge=44, le=64, allow_inf_nan=False)
    neshanUrl: str | None = Field(default=None, max_length=2048)
    photo: BranchPhoto | None = None
    locationMethod: str | None = Field(default=None, max_length=100)
    locationCode: str | None = Field(default=None, max_length=100)

    @model_validator(mode="after")
    def safe_record(self) -> Self:
        if self.province not in province_map():
            raise ValueError("استان با نقشه کاتالوگ هماهنگ نیست.")
        if any(not getattr(self, key).strip() for key in ("name", "province", "city", "address")):
            raise ValueError("نام، استان، شهر و نشانی شعبه لازم است.")
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("هر دو مختصات لازم است؛ موقعیت حدس زده نمی‌شود.")
        if any(not re.fullmatch(r"0\d{10}", phone, flags=re.ASCII) for phone in self.phones):
            raise ValueError("شماره قابل تماس باید ۱۱ رقم و با صفر آغاز شود.")
        if len(set(self.phones)) != len(self.phones):
            raise ValueError("شماره تماس تکراری است.")
        if self.photo and self.photo.src != f"assets/storefronts/{self.id}.webp":
            raise ValueError("عکس باید متعلق به همین شناسه شعبه باشد.")
        if self.neshanUrl and not re.fullmatch(
            r"https://(?:neshan\.org|nshn\.ir)/[^\s\\\x00-\x1f]*", self.neshanUrl
        ):
            raise ValueError("پیوند مسیریابی معتبر نیست.")
        return self


class BranchDocument(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    updatedAt: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    source: str | None = Field(default=None, max_length=1000)
    nextBranchNumber: int = Field(default=1, ge=1, le=100000000)
    branches: list[DirectoryBranch] = Field(max_length=2000)

    @model_validator(mode="after")
    def unique_ids(self) -> Self:
        date.fromisoformat(self.updatedAt)
        if len({row.id for row in self.branches}) != len(self.branches):
            raise ValueError("شناسه شعبه تکراری است.")
        self.nextBranchNumber = max(
            self.nextBranchNumber,
            max((int(row.id[7:]) + 1 for row in self.branches), default=1),
        )
        return self


class BranchSave(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    expected_revision: str = Field(pattern=r"^[a-f0-9]{64}$")
    document: BranchDocument
    confirmed: bool


class BranchPublish(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    expected_revision: str = Field(pattern=r"^[a-f0-9]{64}$")
    confirmed: bool


class BranchDirectoryView(BaseModel):
    document: BranchDocument | None
    revision: str
    published_revision: str | None
    has_unpublished_changes: bool
