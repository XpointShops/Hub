"""Public reader configuration deliberately has no database, session or management secrets."""

from functools import lru_cache
from pathlib import Path

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class PublicSettings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="APP_", extra="ignore")
    publication_root: Path | None = None
    trusted_hosts: str = "localhost,127.0.0.1"
    api_prefix: str = "/api/v1"

    @model_validator(mode="after")
    def valid_paths(self):
        if self.publication_root is not None and (
            not self.publication_root.is_absolute()
            or self.publication_root.parent == self.publication_root
        ):
            raise ValueError("Public reader requires an absolute private publication directory")
        if not self.api_prefix.startswith("/") or self.api_prefix.endswith("/"):
            raise ValueError("API prefix must be an absolute path without a trailing slash")
        if not self.hosts or "*" in self.hosts:
            raise ValueError("Public reader requires explicit trusted hosts")
        return self

    @property
    def hosts(self):
        return [host.strip() for host in self.trusted_hosts.split(",") if host.strip()]


@lru_cache
def get_public_settings():
    return PublicSettings()
