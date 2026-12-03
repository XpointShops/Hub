from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class RecoveryReceipt(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    format: Literal["xpoint-recovery-receipt/1"]
    operation: Literal["backup", "restore-rehearsal"]
    completed_at: datetime
    manifest_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")

    @field_validator("completed_at")
    @classmethod
    def aware(cls, value):
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("Receipt time must include timezone")
        return value


class RecoveryStatus(BaseModel):
    state: Literal["not_configured", "not_reported", "reported", "invalid"]
    backup: RecoveryReceipt | None = None
    restore: RecoveryReceipt | None = None


class StorageStatus(BaseModel):
    state: Literal["not_configured", "available", "unavailable"]
    active_version: str | None = None
    product_count: int | None = None
    activation_pending: bool | None = None


class OperationsStatus(BaseModel):
    environment: Literal["development", "test", "staging", "production"]
    database: Literal["available", "unavailable"]
    schema_revision: str | None
    media: StorageStatus
    publication: StorageStatus
    recovery: RecoveryStatus
    session_ttl_seconds: int
    secure_cookies: bool
    timezone: Literal["Asia/Tehran"] = "Asia/Tehran"
    storage_currency: Literal["rial"] = "rial"
    public_currency: Literal["toman"] = "toman"
