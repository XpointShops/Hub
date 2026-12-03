import re
import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, StrictBool, StrictStr, field_validator, model_validator

from app.schemas.catalog import Command, Revision

Status = Literal["new", "following", "contacted", "closed", "erased", "expired"]


def mobile(value):
    if not isinstance(value, str):
        raise ValueError("شماره همراه معتبر وارد کنید.")
    value = value.translate(str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789"))
    value = re.sub(r"[\s\-()]", "", value)
    if value.startswith("+98"):
        value = "0" + value[3:]
    if not re.fullmatch(r"09[0-9]{9}", value):
        raise ValueError("شماره همراه باید ۱۱ رقم و با ۰۹ آغاز شود.")
    return value


class ContactCreate(Command):
    request_id: uuid.UUID
    product_id: uuid.UUID
    snapshot_version: StrictStr = Field(pattern=r"^v1-[a-f0-9]{64}$")
    phone: StrictStr = Field(max_length=40, repr=False)
    consent: StrictBool
    full_name: StrictStr | None = Field(default=None, max_length=120, repr=False)
    save_customer: StrictBool = False

    @field_validator("full_name")
    @classmethod
    def clean_name(cls, value):
        if value is None:
            return None
        value = " ".join(value.split())
        if len(value) < 2 or any(ord(char) < 32 for char in value):
            raise ValueError("نام و نام خانوادگی معتبر وارد کنید.")
        return value

    @model_validator(mode="after")
    def customer_consent(self):
        if self.save_customer and not self.full_name:
            raise ValueError("نام برای ثبت در دفتر مشتریان لازم است.")
        return self

    @field_validator("phone", mode="before")
    @classmethod
    def normalized_phone(cls, value):
        return mobile(value)

    @field_validator("consent")
    @classmethod
    def explicit_consent(cls, value):
        if value is not True:
            raise ValueError("اجازه تماس برای ثبت درخواست لازم است.")
        return value


class ContactReceipt(BaseModel):
    received: Literal[True] = True
    reference: uuid.UUID


class ContactOptions(BaseModel):
    phone: str
    extension: str
    callback_available: bool = True


class ContactChange(Command):
    status: Literal["new", "following", "contacted", "closed"]
    note: StrictStr | None = Field(default=None, max_length=1000, repr=False)
    expected_revision: Revision
    confirmed: StrictBool = False


class ContactErase(Command):
    expected_revision: Revision
    confirmed: StrictBool = False


class CustomerExport(Command):
    confirmed: StrictBool = False


class ContactView(BaseModel):
    id: uuid.UUID
    product_id: uuid.UUID | None
    product_sku: str
    product_name: str
    phone: str | None
    status: Status
    note: str | None
    consent_at: datetime
    created_at: datetime
    updated_at: datetime
    expires_at: datetime
    revision: str


class ContactPage(BaseModel):
    items: list[ContactView]
    total: int
    offset: int
    limit: int


class CustomerView(BaseModel):
    id: uuid.UUID
    phone: str = Field(pattern=r"^09[0-9]{9}$", repr=False)
    full_name: str = Field(repr=False)
    request_count: int = Field(ge=1)
    first_requested_at: datetime
    last_requested_at: datetime
    consent_at: datetime
    revision: str


class CustomerPage(BaseModel):
    items: list[CustomerView]
    total: int
    offset: int
    limit: int
