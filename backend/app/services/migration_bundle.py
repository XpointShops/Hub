"""Validate an explicitly approved offline migration bundle before any DB/file write."""

import json
import re
import uuid
from datetime import date
from types import SimpleNamespace
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, StrictStr

from app.legacy_migration import stable_id
from app.services.catalog import Taxonomy, normalized_brand
from app.services.imports.normalization import normalize_sku
from app.services.imports.preview import category_key
from app.services.media_store import KEY, VIDEO_KEY
from app.services.snapshot_store import canonical, digest
from app.video_worker import MAX_DURATION_MS
from app.video_worker import PROCESSING_VERSION as VIDEO_PROCESSING_VERSION

Hash = Annotated[StrictStr, Field(pattern=r"^[a-f0-9]{64}$")]
Name = Annotated[StrictStr, Field(min_length=1, max_length=160)]


def processed_variants(file):
    if file["kind"] == "image":
        return ("main", "thumb")
    return ("main", "poster") if file.get("status") == "video_processed_private" else ()


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class PlannedBrand(StrictModel):
    id: uuid.UUID
    name: Name


class PlannedCategory(StrictModel):
    id: uuid.UUID
    path: list[Name] = Field(min_length=1, max_length=3)
    name: Name
    parent_id: uuid.UUID | None
    level: Annotated[StrictInt, Field(ge=1, le=3)]


class PlannedProduct(StrictModel):
    id: uuid.UUID
    sku: Annotated[StrictStr, Field(min_length=1, max_length=80)]
    name: Annotated[StrictStr, Field(min_length=1, max_length=500)]
    brand_id: uuid.UUID
    category_id: uuid.UUID
    category_path: list[Name] = Field(min_length=1, max_length=3)
    availability_status: Literal["موجود", "ناموجود", "عدم نمایش"]
    desired_public_visible: StrictBool
    hq_quantity: Annotated[StrictInt, Field(ge=0, le=2147483647)] | None
    description: StrictStr = Field(max_length=100000)
    price_rial: Annotated[StrictStr, Field(pattern=r"^(0|[1-9][0-9]{0,18})$")] | None
    price_business_date: date | None
    tags: list[Annotated[StrictStr, Field(min_length=1, max_length=120)]] = Field(max_length=32)
    source_row: Annotated[StrictInt, Field(ge=2)]
    requires_publication_review: StrictBool


class PlannedMedia(StrictModel):
    sku: StrictStr
    kind: Literal["image", "video"]
    source_column: StrictStr
    source_file_id: Annotated[StrictStr, Field(pattern=r"^[A-Za-z0-9_-]{10,160}$")] | None
    role: Literal["primary", "gallery", "video"]
    sort_order: Annotated[StrictInt, Field(ge=0, le=32)]
    source_reference: Annotated[StrictStr, Field(max_length=2000)]
    source_host: StrictStr | None
    status: Literal["needs_local_export_and_processing"]
    required_for_public_product: StrictBool


class MigrationPlan(StrictModel):
    format_version: Literal[1]
    kind: Literal["legacy-catalog-migration-preflight"]
    source_sha256: Hash
    ui_sha256: Hash
    rules_sha256: Hash
    currency: Literal["rial", "toman"]
    price_business_date: date | None
    summary: dict[StrictStr, StrictInt]
    preflight_valid: StrictBool
    publish_ready: StrictBool
    products: list[PlannedProduct] = Field(min_length=1, max_length=10000)
    brands: list[PlannedBrand] = Field(max_length=10000)
    categories: list[PlannedCategory] = Field(min_length=1, max_length=5000)
    media_tasks: list[PlannedMedia] = Field(max_length=100000)
    issues: list[dict] = Field(max_length=100000)
    plan_sha256: Hash


def approved_document(value, hash_field, expected):
    if (
        not isinstance(value, dict)
        or not isinstance(expected, str)
        or not re.fullmatch(r"[a-f0-9]{64}", expected)
    ):
        raise ValueError("An independent approved SHA-256 is required")
    unsigned = {key: item for key, item in value.items() if key != hash_field}
    if value.get(hash_field) != expected or digest(canonical(unsigned)) != expected:
        raise ValueError("Migration artifact differs from its approved checksum")
    return value


class MigrationBundle:
    def __init__(self, plan, manifest, *, expected_plan_sha256, expected_media_sha256):
        approved_document(plan, "plan_sha256", expected_plan_sha256)
        approved_document(manifest, "manifest_sha256", expected_media_sha256)
        self.plan = MigrationPlan.model_validate_json(json.dumps(plan, ensure_ascii=False))
        p = self.plan
        if (
            not p.preflight_valid
            or p.publish_ready
            or p.summary.get("errors") != 0
            or any(i.get("severity") == "error" for i in p.issues)
        ):
            raise ValueError("Only an error-free, unpublished review plan may be applied")
        self.brands = {row.id: row for row in p.brands}
        self.categories = {row.id: row for row in p.categories}
        self.products = {row.sku: row for row in p.products}
        if (
            len(self.brands) != len(p.brands)
            or len(self.categories) != len(p.categories)
            or len(self.products) != len(p.products)
        ):
            raise ValueError("Duplicate migration identities")
        if len({row.id for row in p.products}) != len(p.products) or len(
            {normalized_brand(row.name) for row in p.brands}
        ) != len(p.brands):
            raise ValueError("Duplicate normalized identity")
        for row in p.brands:
            if str(row.id) != stable_id("brand", category_key((row.name,))[0]):
                raise ValueError("Brand identity differs from preflight")
        tree = []
        for order, row in enumerate(p.categories):
            if (
                str(row.id) != stable_id("category", category_key(tuple(row.path)))
                or row.name != row.path[-1]
            ):
                raise ValueError("Category identity differs from preflight")
            tree.append(
                SimpleNamespace(
                    **row.model_dump(exclude={"path"}),
                    slug="legacy-" + row.id.hex,
                    normalized_name=category_key((row.name,))[0],
                    sort_order=order,
                    is_enabled=True,
                    thumbnail_media_id=None,
                    updated_at=None,
                )
            )
        taxonomy = Taxonomy(tree)
        for row in p.categories:
            if [n.name for n in taxonomy.paths[row.id]] != row.path:
                raise ValueError("Category path is not the approved parent chain")
        for row in p.products:
            if (
                normalize_sku(row.sku) != row.sku
                or str(row.id) != stable_id("product", row.sku)
                or row.brand_id not in self.brands
                or row.category_id not in self.categories
                or row.category_path != self.categories[row.category_id].path
                or row.desired_public_visible != (row.availability_status != "عدم نمایش")
                or not row.requires_publication_review
                or len(set(row.tags)) != len(row.tags)
            ):
                raise ValueError("Product does not match its approved identity/category/visibility")
            if row.price_rial is not None and (
                int(row.price_rial) > 9223372036854775807
                or row.price_business_date is None
                or row.price_business_date != p.price_business_date
            ):
                raise ValueError("A bounded price with an explicit approved date is required")
            if p.currency == "toman" and row.price_rial is not None and int(row.price_rial) % 10:
                raise ValueError("Toman source amount is not exact")
        expected_counts = {
            "planned_products": len(p.products),
            "source_rows": len(p.products),
            "brands": len(p.brands),
            "categories": len(p.categories),
            "desired_public_products": sum(r.desired_public_visible for r in p.products),
            "source_price_quotes": sum(
                r.price_rial is not None and int(r.price_rial) > 0 for r in p.products
            ),
            "media_references": len(p.media_tasks),
        }
        if any(p.summary.get(key) != value for key, value in expected_counts.items()):
            raise ValueError("Preflight totals do not match the full artifact")
        if (
            manifest.get("kind") != "offline-private-media-reconciliation"
            or type(manifest.get("format_version")) is not int
            or manifest["format_version"] not in {1, 2}
            or not isinstance(manifest.get("files"), list)
            or len(manifest["files"]) > 2000
        ):
            raise ValueError("Invalid private media manifest")
        self.files = {}
        for row in manifest["files"]:
            identity = row.get("id")
            if (
                not isinstance(identity, str)
                or not re.fullmatch(r"[A-Za-z0-9_-]{10,160}", identity)
                or identity in self.files
            ):
                raise ValueError("Invalid or duplicate source media identity")
            if row.get("kind") == "image":
                if row.get("status") != "image_processed_private":
                    raise ValueError("Every planned image must already be processed privately")
                if not isinstance(row.get("storage_keys"), dict) or set(row["storage_keys"]) != {
                    "main",
                    "thumb",
                }:
                    raise ValueError("Unexpected image variants")
                for kind in ("main", "thumb"):
                    key = row.get("storage_keys", {}).get(kind, "")
                    match = KEY.fullmatch(key) if isinstance(key, str) else None
                    if (
                        match is None
                        or match[1] != kind
                        or key.split("/")[2] != row.get("source_sha256")
                        or match[2] != row.get(kind + "_sha256")
                    ):
                        raise ValueError("Image keys/checksums do not match the approved manifest")
                for key in ("width", "height", "thumb_width", "thumb_height"):
                    if type(row.get(key)) is not int or not 0 < row[key] <= (
                        360 if key.startswith("thumb") else 2400
                    ):
                        raise ValueError("Invalid processed image dimensions")
            elif row.get("kind") == "video" and row.get("status") == "video_processed_private":
                if not isinstance(row.get("storage_keys"), dict) or set(row["storage_keys"]) != {
                    "main",
                    "poster",
                }:
                    raise ValueError("Unexpected video variants")
                if (
                    manifest["format_version"] != 2
                    or row.get("processing_version") != VIDEO_PROCESSING_VERSION
                ):
                    raise ValueError("Unverified video processing version")
                for variant, extension in (("main", "mp4"), ("poster", "webp")):
                    key = row.get("storage_keys", {}).get(variant)
                    match = VIDEO_KEY.fullmatch(key) if isinstance(key, str) else None
                    if (
                        match is None
                        or match[1] != variant
                        or match[3] != extension
                        or key.split("/")[2] != row.get("source_sha256")
                        or match[2] != row.get(variant + "_sha256")
                    ):
                        raise ValueError("Video keys/checksums do not match the approved manifest")
                for field in ("width", "height", "poster_width", "poster_height"):
                    maximum = 360 if field.startswith("poster") else 1280
                    if type(row.get(field)) is not int or not 0 < row[field] <= maximum:
                        raise ValueError("Invalid processed video dimensions")
                if (
                    row["width"] % 2
                    or row["height"] % 2
                    or min(row["width"], row["height"]) > 720
                    or type(row.get("duration_ms")) is not int
                    or not 0 < row["duration_ms"] <= MAX_DURATION_MS
                    or type(row.get("has_audio")) is not bool
                    or row.get("source_content_type") not in {"video/mp4", "video/webm"}
                ):
                    raise ValueError("Invalid processed video duration/audio/type")
            elif (
                row.get("kind") != "video"
                or row.get("status") != "needs_first_party_video_pipeline"
            ):
                raise ValueError("Unknown media type/state cannot be migrated implicitly")
            self.files[identity] = row
        self.links, self.pending = [], []
        seen_links, source_ids, orders, image_counts, video_products = set(), set(), {}, {}, set()
        for task in p.media_tasks:
            product = self.products.get(task.sku)
            file = self.files.get(task.source_file_id)
            if (
                product is None
                or file is None
                or file["kind"] != task.kind
                or task.required_for_public_product != product.desired_public_visible
            ):
                raise ValueError("Media reference has no exact product/provider match")
            source_ids.add(task.source_file_id)
            if task.kind == "video" and not processed_variants(file):
                self.pending.append(task.model_dump(mode="json", exclude={"source_reference"}))
                continue
            identity = (product.id, file["source_sha256"])
            if identity in seen_links:
                continue  # Multiple Drive aliases to identical bytes bind only one immutable asset.
            seen_links.add(identity)
            index = orders.get(product.id, 0)
            if task.kind == "video":
                if product.id in video_products:
                    raise ValueError("A product has more than one distinct video")
                video_products.add(product.id)
                role = "video"
            else:
                role = "primary" if image_counts.get(product.id, 0) == 0 else "gallery"
                image_counts[product.id] = image_counts.get(product.id, 0) + 1
            self.links.append((product, file, role, index))
            orders[product.id] = index + 1
        if source_ids != set(self.files):
            raise ValueError("Media bundle contains missing or unreferenced files")
        self.media_sha256 = expected_media_sha256
        self.batch_id = uuid.UUID(stable_id("migration", p.plan_sha256))

    def expected_counts(self):
        counts = {
            "products": len(self.products),
            "brands": len(self.brands),
            "categories": len(self.categories),
            "prices": sum(p.price_rial is not None for p in self.plan.products),
            "inventory": len(self.products),
            "images": len(
                {f["source_sha256"] for f in self.files.values() if f["kind"] == "image"}
            ),
            "image_links": sum(role in {"primary", "gallery"} for _, _, role, _ in self.links),
            "tags": len({t for p in self.plan.products for t in p.tags}),
            "tag_links": sum(len(p.tags) for p in self.plan.products),
            "pending_media": len(self.pending),
        }
        videos = {
            f["source_sha256"]
            for f in self.files.values()
            if f["kind"] == "video" and processed_variants(f)
        }
        if videos:
            counts.update(
                videos=len(videos), video_links=sum(role == "video" for _, _, role, _ in self.links)
            )
        return counts
