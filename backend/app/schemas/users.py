import uuid
from datetime import datetime
from typing import Self

from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator, model_validator

from app.core.permissions import DEFAULT_PERMISSIONS, Permission


class UserCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    username: str = Field(min_length=3, max_length=120, pattern=r"^[a-zA-Z0-9][a-zA-Z0-9_.-]*$")
    display_name: str = Field(min_length=1, max_length=200)
    password: SecretStr = Field(min_length=12, max_length=128)
    permissions: list[Permission] = Field(
        default_factory=lambda: list(DEFAULT_PERMISSIONS), max_length=13
    )

    @field_validator("username")
    @classmethod
    def canonical_username(cls, value: str) -> str:
        return value.casefold()

    @field_validator("display_name")
    @classmethod
    def nonblank_name(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("نام نمایشی خالی نیست.")
        return value.strip()


class UserPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: str = Field(pattern=r"^[a-f0-9]{64}$")
    display_name: str | None = Field(default=None, min_length=1, max_length=200)
    is_active: bool | None = Field(default=None, strict=True)
    permissions: list[Permission] | None = Field(default=None, max_length=13)

    @model_validator(mode="after")
    def explicit_changes(self) -> Self:
        fields = self.model_fields_set - {"expected_revision"}
        if not fields or any(getattr(self, field) is None for field in fields):
            raise ValueError("حداقل یک تغییر معتبر و غیرخالی لازم است.")
        if self.display_name is not None:
            self.display_name = self.display_name.strip()
            if not self.display_name:
                raise ValueError("نام نمایشی الزامی است.")
        return self


class PasswordReset(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    expected_revision: str = Field(pattern=r"^[a-f0-9]{64}$")
    password: SecretStr = Field(min_length=12, max_length=128)
    confirmed: bool


class UserView(BaseModel):
    id: uuid.UUID
    username: str
    display_name: str
    is_active: bool
    is_owner: bool
    permissions: list[str]
    last_login_at: datetime | None
    updated_at: datetime
    revision: str


class UserPage(BaseModel):
    items: list[UserView]
    total: int
    offset: int
    limit: int


class AccessProfileView(BaseModel):
    id: str
    label: str
    description: str
    permissions: list[Permission]


class AuditView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    actor_user_id: uuid.UUID | None
    actor_name: str | None = None
    action: str
    entity_type: str
    entity_id: uuid.UUID | None
    before_data: dict | None
    after_data: dict | None
    created_at: datetime


class AuditPage(BaseModel):
    items: list[AuditView]
    total: int
    offset: int
    limit: int
