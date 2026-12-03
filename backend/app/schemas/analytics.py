"""Bounded first-party telemetry; no raw URL/IP/user agent or arbitrary properties accepted."""

import ipaddress
import re
import unicodedata
import uuid
from typing import Literal, Self

from pydantic import BaseModel, Field, StrictInt, StrictStr, field_validator, model_validator

from app.schemas.catalog import Command
from app.services.imports.normalization import normalize_digits

EventName = Literal[
    "page_view",
    "section_view",
    "category_select",
    "product_view",
    "search",
    "festival_click",
    "section_time",
    "journey_start",
    "purchase_physical",
    "purchase_phone",
    "branch_locator_click",
    "customer_service_click",
    "theme_change",
]
Section = Literal[
    "hero",
    "categories",
    "products",
    "recent",
    "guide",
    "product_detail",
    "search",
    "festival",
    "banner",
    "other",
    "purchase_journey",
]
Device = Literal["mobile", "tablet", "desktop", "unknown"]
Period = Literal["today", "7d", "30d", "all"]


def safe_term(value, maximum=200):
    if value is None:
        return None
    value = " ".join(unicodedata.normalize("NFKC", value).split())
    value = normalize_digits(value)
    value = "".join(
        c for c in value if not unicodedata.category(c).startswith("C") or c == "\u200c"
    )
    value = re.sub(
        r"\S*@\S*|https?://\S+|www\.\S+|\+?(?:[0-9][\s-]*){10,}", "[حذف‌شده]", value, flags=re.I
    )
    return value.strip()[:maximum] or None


class AnalyticsContext(Command):
    device: Device = "unknown"
    source_host: StrictStr = Field(default="direct", max_length=253)
    utm_source: StrictStr | None = Field(default=None, max_length=120)
    utm_medium: StrictStr | None = Field(default=None, max_length=120)
    utm_campaign: StrictStr | None = Field(default=None, max_length=120)
    branch_code: StrictStr | None = Field(default=None, pattern=r"^[A-Za-z0-9_-]{1,40}$")

    @field_validator("utm_source", "utm_medium", "utm_campaign")
    @classmethod
    def sanitize_utm(cls, value):
        value = safe_term(value, 120)
        return value if value and re.fullmatch(r"[\w-]{1,80}", value) else None

    @field_validator("source_host")
    @classmethod
    def domain_only(cls, value):
        value = value.lower().strip().removeprefix("www.")
        if value in {"direct", "مستقیم", ""}:
            return "direct"
        try:
            ipaddress.ip_address(value)
            return "unknown"
        except ValueError:
            pass
        try:
            domain = value.encode("idna").decode("ascii")
        except UnicodeError:
            return "unknown"
        if not re.fullmatch(r"[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?", domain) or "." not in domain:
            return "unknown"
        return domain


class UsageEvent(Command):
    id: uuid.UUID
    name: EventName
    product_id: uuid.UUID | None = None
    category_id: uuid.UUID | None = None
    campaign_id: uuid.UUID | None = None
    query: StrictStr | None = Field(default=None, max_length=200)
    section: Section = "other"
    duration_ms: StrictInt = Field(default=0, ge=0, le=60_000)
    theme_preference: Literal["system", "light", "dark"] | None = None

    @field_validator("query")
    @classmethod
    def sanitize_query(cls, value):
        return safe_term(value)

    @model_validator(mode="after")
    def coherent(self) -> Self:
        if self.name == "product_view" and self.product_id is None:
            raise ValueError("Product view needs an explicit published product ID")
        if (
            self.name
            in {"journey_start", "purchase_physical", "purchase_phone", "customer_service_click"}
            and self.product_id is None
        ):
            raise ValueError("Product action needs an explicit published product ID")
        if self.name == "theme_change" and self.theme_preference is None:
            raise ValueError("Theme selection needs a whitelisted preference")
        if self.name == "festival_click" and self.campaign_id is None:
            raise ValueError("Campaign click needs a published campaign ID")
        if self.name == "section_time" and not self.duration_ms:
            raise ValueError("Section time must be positive")
        return self


class UsageBatch(Command):
    visit_id: uuid.UUID
    snapshot_version: StrictStr = Field(pattern=r"^v1-[a-f0-9]{64}$")
    context: AnalyticsContext = Field(default_factory=AnalyticsContext)
    events: list[UsageEvent] = Field(min_length=1, max_length=20)

    @model_validator(mode="after")
    def unique_ids(self) -> Self:
        if len({event.id for event in self.events}) != len(self.events):
            raise ValueError("Duplicate event IDs in the same batch")
        return self


class UsageReceipt(BaseModel):
    received: int
    stored: int
    duplicates: int
    ignored: int


class UsageMetric(BaseModel):
    id: str | None = None
    label: str
    count: int
    seconds: int = 0


class PurchaseProductMetric(BaseModel):
    id: uuid.UUID | None = None
    label: str
    sku: str
    journey_start: int = Field(ge=0)
    purchase_physical: int = Field(ge=0)
    purchase_phone: int = Field(ge=0)
    branch_locator_click: int = Field(ge=0)
    customer_service_click: int = Field(ge=0)
    callback_requests: int = Field(ge=0)


class PurchaseUsageReport(BaseModel):
    actions: list[UsageMetric]
    callback_requests: int = Field(ge=0)
    open_callbacks: int = Field(ge=0)
    callback_statuses: list[UsageMetric]
    products: list[PurchaseProductMetric]


class UsageReport(BaseModel):
    period: Period
    page_views: int
    product_views: int
    searches: int
    events: int
    engagement_percent: float
    products: list[UsageMetric]
    categories: list[UsageMetric]
    searches_top: list[UsageMetric]
    sources: list[UsageMetric]
    devices: list[UsageMetric]
    campaigns: list[UsageMetric]
    utm_campaigns: list[UsageMetric]
    branches: list[UsageMetric]
    section_times: list[UsageMetric]
    daily: list[UsageMetric]
    purchase: PurchaseUsageReport | None = None
    theme_preferences: list[UsageMetric] = Field(default_factory=list)
