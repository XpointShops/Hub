from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_prefix="APP_",
        case_sensitive=False,
        extra="ignore",
    )

    env: Literal["development", "test", "staging", "production"] = "development"
    secret_key: str = Field(min_length=32)
    database_url: str
    database_migration_url: str
    cors_origins: str = ""
    trusted_hosts: str = "localhost,127.0.0.1"
    log_level: str = "INFO"
    customer_service_phone: str = Field(default="0214170300", pattern=r"^0[0-9]{8,11}$")
    customer_service_extension: str = Field(default="2", pattern=r"^[0-9]{1,6}$")
    api_prefix: str = "/api/v1"
    session_ttl_seconds: int = Field(default=28800, ge=900, le=86400)
    session_cookie_name: str = "xpoint_admin_session"
    login_window_seconds: int = Field(default=900, ge=60, le=3600)
    login_user_limit: int = Field(default=10, ge=3, le=100)
    login_ip_limit: int = Field(default=60, ge=10, le=500)
    # Disabled until an explicitly provisioned private store is configured.
    media_root: Path | None = None
    publication_root: Path | None = None
    # Optional read-only, non-secret receipts. Never mount backup files into the API.
    recovery_status_root: Path | None = None
    # Opt-in, private tusd quarantine; disabled until both are explicitly provisioned.
    tusd_url: str | None = None
    upload_root: Path | None = None

    @property
    def secure_cookies(self) -> bool:
        return self.env in {"staging", "production"}

    @model_validator(mode="after")
    def validate_security_settings(self) -> "Settings":
        if bool(self.tusd_url) != bool(self.upload_root):
            raise ValueError("APP_TUSD_URL and APP_UPLOAD_ROOT must be configured together")
        if self.tusd_url:
            from urllib.parse import urlsplit

            upstream = urlsplit(self.tusd_url)
            if (
                upstream.scheme != "http"
                or upstream.hostname not in {"tusd", "127.0.0.1"}
                or upstream.username
                or upstream.password
                or upstream.path not in {"", "/"}
                or upstream.query
                or upstream.fragment
                or not upstream.port
            ):
                raise ValueError("APP_TUSD_URL must be an explicit private tusd/loopback origin")
            if not self.upload_root.is_absolute() or self.upload_root.parent == self.upload_root:
                raise ValueError("APP_UPLOAD_ROOT must be a specific absolute quarantine")
        if self.recovery_status_root is not None and (
            not self.recovery_status_root.is_absolute()
            or self.recovery_status_root.parent == self.recovery_status_root
        ):
            raise ValueError("APP_RECOVERY_STATUS_ROOT must be a specific absolute directory")
        if self.publication_root is not None and (
            not self.publication_root.is_absolute()
            or self.publication_root.parent == self.publication_root
        ):
            raise ValueError(
                "APP_PUBLICATION_ROOT must be an absolute private directory, not a root"
            )
        if self.media_root is not None and (
            not self.media_root.is_absolute() or self.media_root.parent == self.media_root
        ):
            raise ValueError("APP_MEDIA_ROOT must be an absolute private directory, not a root")
        if not self.database_url.startswith("postgresql+asyncpg://"):
            raise ValueError("APP_DATABASE_URL must use postgresql+asyncpg")
        if not self.database_migration_url.startswith("postgresql+psycopg://"):
            raise ValueError("APP_DATABASE_MIGRATION_URL must use postgresql+psycopg")
        if self.is_production:
            if self.secret_key.startswith("change-me") or len(set(self.secret_key)) < 10:
                raise ValueError("Production requires a unique random secret key")
            if not self.trusted_host_list or "*" in self.trusted_host_list:
                raise ValueError("Production requires explicit trusted hosts")
            if "*" in self.cors_origin_list:
                raise ValueError("Wildcard CORS is not allowed with credentials")
        return self

    @property
    def cors_origin_list(self) -> list[str]:
        return [item.strip() for item in self.cors_origins.split(",") if item.strip()]

    @property
    def trusted_host_list(self) -> list[str]:
        return [item.strip() for item in self.trusted_hosts.split(",") if item.strip()]

    @property
    def is_production(self) -> bool:
        return self.env.lower() == "production"


@lru_cache
def get_settings() -> Settings:
    return Settings()
