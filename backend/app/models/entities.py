import uuid
from datetime import date, datetime
from enum import StrEnum
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.permissions import DEFAULT_PERMISSIONS, PERMISSION_CHECK_SQL
from app.db.base import Base


class AvailabilityStatus(StrEnum):
    AVAILABLE = "موجود"
    UNAVAILABLE = "ناموجود"
    HIDDEN = "عدم نمایش"


class VisibilityOverride(StrEnum):
    INHERIT = "inherit"
    VISIBLE = "visible"
    HIDDEN = "hidden"


class ImportStatus(StrEnum):
    UPLOADED = "uploaded"
    PREVIEWED = "previewed"
    APPLYING = "applying"
    APPLIED = "applied"
    FAILED = "failed"
    ROLLED_BACK = "rolled_back"


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class UuidPrimaryKeyMixin:
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)


class Brand(UuidPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "brands"

    name: Mapped[str] = mapped_column(String(160), nullable=False, unique=True)
    normalized_name: Mapped[str] = mapped_column(String(160), nullable=False, unique=True)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class MediaAsset(UuidPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "media_assets"

    storage_key: Mapped[str] = mapped_column(String(512), nullable=False, unique=True)
    original_name: Mapped[str] = mapped_column(String(255), nullable=False)
    content_type: Mapped[str] = mapped_column(String(120), nullable=False)
    size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    width: Mapped[int | None] = mapped_column(Integer)
    height: Mapped[int | None] = mapped_column(Integer)
    checksum_sha256: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    metadata_json: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)


class Category(UuidPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "categories"
    __table_args__ = (
        Index(
            "uq_categories_parent_name",
            "parent_id",
            "normalized_name",
            unique=True,
            postgresql_nulls_not_distinct=True,
        ),
        CheckConstraint("level BETWEEN 1 AND 3", name="level_range"),
        CheckConstraint(
            "(level = 1 AND parent_id IS NULL) OR (level > 1 AND parent_id IS NOT NULL)",
            name="level_parent_shape",
        ),
    )

    parent_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("categories.id", ondelete="RESTRICT"), index=True
    )
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    normalized_name: Mapped[str] = mapped_column(String(160), nullable=False)
    slug: Mapped[str] = mapped_column(String(200), nullable=False, unique=True)
    level: Mapped[int] = mapped_column(Integer, nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    thumbnail_media_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("media_assets.id", ondelete="SET NULL")
    )


class ImportTemplate(UuidPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "import_templates"
    __table_args__ = (
        UniqueConstraint("created_by_id", "normalized_name", name="uq_import_templates_owner_name"),
        CheckConstraint("version > 0", name="version_positive"),
        CheckConstraint(
            "mode IN ('add', 'prices', 'inventory', 'combined', 'categories')", name="valid_mode"
        ),
        CheckConstraint("length(btrim(normalized_name)) > 0", name="name_not_blank"),
        CheckConstraint(
            "jsonb_typeof(configuration) = 'object' "
            "AND configuration ?& ARRAY['mode','mapping'] "
            "AND jsonb_typeof(configuration->'mode') = 'string' "
            "AND configuration->>'mode' = mode "
            "AND jsonb_typeof(configuration->'mapping') = 'object' "
            "AND configuration - ARRAY['mode','mapping','currency',"
            "'inventory_policy','sheet_name'] = '{}'::jsonb",
            name="reusable_configuration",
        ),
        Index(
            "ix_import_templates_visibility", "created_by_id", "is_shared", "is_archived", "mode"
        ),
    )

    name: Mapped[str] = mapped_column(String(120), nullable=False)
    normalized_name: Mapped[str] = mapped_column(String(512), nullable=False)
    mode: Mapped[str] = mapped_column(String(40), nullable=False)
    configuration: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    is_shared: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    is_archived: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    version: Mapped[int] = mapped_column(
        Integer, default=1, server_default=text("1"), nullable=False
    )
    created_by_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    updated_by_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )


class ImportBatch(UuidPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "import_batches"

    mode: Mapped[str] = mapped_column(String(40), nullable=False)
    status: Mapped[str] = mapped_column(String(32), default=ImportStatus.UPLOADED, nullable=False)
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    file_checksum: Mapped[str] = mapped_column(String(64), nullable=False)
    source_bytes: Mapped[bytes | None] = mapped_column(LargeBinary, deferred=True)
    currency_unit: Mapped[str | None] = mapped_column(String(12))
    scope_json: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)
    mapping_json: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)
    summary_json: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    applied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    rolled_back_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Product(UuidPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "products"
    __table_args__ = (
        CheckConstraint("length(btrim(sku)) > 0", name="sku_not_blank"),
        CheckConstraint(
            "availability_status IN ('موجود', 'ناموجود', 'عدم نمایش')", name="valid_availability"
        ),
        CheckConstraint(
            "visibility_override IN ('inherit', 'visible', 'hidden')", name="valid_visibility"
        ),
        Index("ix_products_search", "name", "sku"),
    )

    sku: Mapped[str] = mapped_column(String(80), nullable=False, unique=True)
    name: Mapped[str] = mapped_column(String(500), nullable=False)
    brand_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("brands.id", ondelete="SET NULL"), index=True
    )
    category_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("categories.id", ondelete="RESTRICT"), index=True
    )
    description: Mapped[str | None] = mapped_column(Text)
    specifications: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)
    availability_status: Mapped[str] = mapped_column(
        String(32), default=AvailabilityStatus.HIDDEN, nullable=False, index=True
    )
    visibility_override: Mapped[str] = mapped_column(
        String(16), default=VisibilityOverride.INHERIT, nullable=False
    )
    is_draft: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True)
    source_data: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)
    last_import_batch_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("import_batches.id", ondelete="SET NULL"), index=True
    )


class ProductPrice(UuidPrimaryKeyMixin, Base):
    __tablename__ = "product_prices"
    __table_args__ = (
        CheckConstraint("amount_rial >= 0", name="amount_non_negative"),
        Index("ix_product_prices_current", "product_id", "valid_to"),
        Index(
            "uq_product_prices_active",
            "product_id",
            unique=True,
            postgresql_where=text("valid_to IS NULL"),
        ),
    )

    product_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("products.id", ondelete="CASCADE"), nullable=False
    )
    amount_rial: Mapped[int] = mapped_column(BigInteger, nullable=False)
    source: Mapped[str] = mapped_column(String(80), nullable=False)
    source_amount: Mapped[int | None] = mapped_column(BigInteger)
    source_currency: Mapped[str | None] = mapped_column(String(12))
    business_date: Mapped[date | None] = mapped_column(Date)
    valid_from: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    valid_to: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    import_batch_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("import_batches.id", ondelete="SET NULL")
    )


class BranchDirectory(Base):
    __tablename__ = "branch_directory"
    __table_args__ = (CheckConstraint("id = 1", name="singleton"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    draft: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    published: Mapped[dict[str, Any] | None] = mapped_column(JSONB)


class Branch(UuidPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "branches"

    code: Mapped[str] = mapped_column(String(40), nullable=False, unique=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class InventoryRecord(UuidPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "inventory_records"
    __table_args__ = (
        Index(
            "uq_inventory_product_branch",
            "product_id",
            "branch_id",
            unique=True,
            postgresql_nulls_not_distinct=True,
        ),
        CheckConstraint("quantity IS NULL OR quantity >= 0", name="quantity_non_negative"),
    )

    product_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("products.id", ondelete="CASCADE"), nullable=False
    )
    branch_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("branches.id", ondelete="CASCADE")
    )
    quantity: Mapped[int | None] = mapped_column(Integer)
    availability_status: Mapped[str] = mapped_column(String(32), nullable=False)
    manual_override: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    import_batch_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("import_batches.id", ondelete="SET NULL")
    )


class Tag(UuidPrimaryKeyMixin, Base):
    __tablename__ = "tags"

    name: Mapped[str] = mapped_column(String(120), nullable=False, unique=True)


class ProductTag(Base):
    __tablename__ = "product_tags"

    product_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("products.id", ondelete="CASCADE"), primary_key=True
    )
    tag_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("tags.id", ondelete="CASCADE"), primary_key=True
    )


class ProductMedia(Base):
    __tablename__ = "product_media"
    __table_args__ = (UniqueConstraint("product_id", "sort_order", name="uq_media_sort"),)

    product_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("products.id", ondelete="CASCADE"), primary_key=True
    )
    media_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("media_assets.id", ondelete="RESTRICT"), primary_key=True
    )
    role: Mapped[str] = mapped_column(String(24), default="gallery", nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    alt_text: Mapped[str | None] = mapped_column(String(500))


class ImportRow(UuidPrimaryKeyMixin, Base):
    __tablename__ = "import_rows"
    __table_args__ = (UniqueConstraint("batch_id", "row_number", name="uq_import_row_number"),)

    batch_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("import_batches.id", ondelete="CASCADE"), nullable=False
    )
    row_number: Mapped[int] = mapped_column(Integer, nullable=False)
    sku: Mapped[str | None] = mapped_column(String(80), index=True)
    action: Mapped[str] = mapped_column(String(32), nullable=False)
    raw_data: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)
    normalized_data: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)
    errors: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list, nullable=False)
    before_data: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    after_data: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    applied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class CreditDirectory(Base):
    __tablename__ = "credit_directory"
    __table_args__ = (CheckConstraint("id = 1", name="single_credit_directory"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    document: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)


class Campaign(UuidPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "campaigns"
    __table_args__ = (
        CheckConstraint(
            "jsonb_typeof(product_ids) = 'array' AND jsonb_array_length(product_ids) <= 2000",
            name="valid_product_ids",
        ),
    )

    title: Mapped[str] = mapped_column(String(250), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    cta_text: Mapped[str | None] = mapped_column(String(120))
    cta_url: Mapped[str | None] = mapped_column(String(1000))
    product_ids: Mapped[list[str]] = mapped_column(
        JSONB, default=list, server_default=text("'[]'::jsonb"), nullable=False
    )
    placement: Mapped[str] = mapped_column(String(80), nullable=False)
    starts_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    media_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("media_assets.id", ondelete="SET NULL")
    )


class CatalogSnapshot(UuidPrimaryKeyMixin, Base):
    __tablename__ = "catalog_snapshots"

    version: Mapped[str] = mapped_column(String(80), nullable=False, unique=True)
    state: Mapped[str] = mapped_column(String(24), nullable=False)
    checksum_sha256: Mapped[str | None] = mapped_column(String(64))
    storage_key: Mapped[str | None] = mapped_column(String(512))
    product_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    published_by_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )


class User(UuidPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "users"
    __table_args__ = (CheckConstraint(PERMISSION_CHECK_SQL, name="valid_permissions"),)

    username: Mapped[str] = mapped_column(String(120), nullable=False, unique=True)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    display_name: Mapped[str] = mapped_column(String(200), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_owner: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false"), nullable=False
    )
    permissions: Mapped[list[str]] = mapped_column(
        JSONB,
        default=lambda: list(DEFAULT_PERMISSIONS),
        nullable=False,
        server_default=text('\'["imports.prices", "imports.inventory"]\'::jsonb'),
    )
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class UserSession(UuidPrimaryKeyMixin, Base):
    __tablename__ = "user_sessions"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    token_digest: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class LoginBucket(Base):
    __tablename__ = "login_buckets"
    __table_args__ = (Index("ix_login_buckets_window", "window_started_at"),)

    key_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    window_started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), primary_key=True)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False)


class AnalyticsRateBucket(Base):
    __tablename__ = "analytics_rate_buckets"
    __table_args__ = (
        CheckConstraint("received_count >= 0", name="count_non_negative"),
        Index("ix_analytics_rate_window", "window_started_at"),
    )

    bucket_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    window_started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    received_count: Mapped[int] = mapped_column(Integer, nullable=False)


class Customer(UuidPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "customers"
    __table_args__ = (
        CheckConstraint("phone IS NULL OR phone ~ '^09[0-9]{9}$'", name="valid_phone"),
        CheckConstraint("request_count >= 1", name="positive_requests"),
        Index("ix_customers_last_requested", "last_requested_at"),
    )
    phone: Mapped[str | None] = mapped_column(String(11), unique=True)
    full_name: Mapped[str | None] = mapped_column(String(120))
    consent_version: Mapped[str] = mapped_column(String(40), nullable=False)
    consent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    first_requested_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    last_requested_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    request_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    erased_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ContactRequest(UuidPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "contact_requests"
    __table_args__ = (
        CheckConstraint("phone IS NULL OR phone ~ '^09[0-9]{9}$'", name="valid_phone"),
        CheckConstraint(
            "status IN ('new','following','contacted','closed','erased','expired')",
            name="valid_status",
        ),
        Index("ix_contact_requests_status_created", "status", "created_at"),
        Index("ix_contact_requests_expires", "expires_at"),
    )
    request_key: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    payload_digest: Mapped[str] = mapped_column(String(64), nullable=False)
    product_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("products.id", ondelete="SET NULL")
    )
    product_sku: Mapped[str] = mapped_column(String(80), nullable=False)
    product_name: Mapped[str] = mapped_column(String(500), nullable=False)
    snapshot_version: Mapped[str] = mapped_column(String(80), nullable=False)
    phone: Mapped[str | None] = mapped_column(String(11))
    status: Mapped[str] = mapped_column(
        String(20), nullable=False, default="new", server_default="new"
    )
    note: Mapped[str | None] = mapped_column(String(1000))
    consent_version: Mapped[str] = mapped_column(String(40), nullable=False)
    consent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class ContactRateBucket(Base):
    __tablename__ = "contact_rate_buckets"
    __table_args__ = (CheckConstraint("received_count >= 0", name="count_non_negative"),)
    bucket_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    window_started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    received_count: Mapped[int] = mapped_column(Integer, nullable=False)


class AnalyticsEvent(UuidPrimaryKeyMixin, Base):
    __tablename__ = "analytics_events"
    __table_args__ = (
        Index("ix_analytics_occurred_event", "occurred_on", "event_name"),
        Index("ix_analytics_product", "product_id", "occurred_at"),
    )

    event_name: Mapped[str] = mapped_column(String(80), nullable=False)
    anonymous_session_id: Mapped[str | None] = mapped_column(String(120))
    product_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("products.id", ondelete="SET NULL")
    )
    category_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("categories.id", ondelete="SET NULL")
    )
    branch_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("branches.id", ondelete="SET NULL")
    )
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    occurred_on: Mapped[date] = mapped_column(Date, nullable=False)
    properties: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)


class AuditLog(UuidPrimaryKeyMixin, Base):
    __tablename__ = "audit_logs"
    __table_args__ = (Index("ix_audit_entity", "entity_type", "entity_id", "created_at"),)

    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    action: Mapped[str] = mapped_column(String(80), nullable=False)
    entity_type: Mapped[str] = mapped_column(String(80), nullable=False)
    entity_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    before_data: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    after_data: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    request_id: Mapped[str | None] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
