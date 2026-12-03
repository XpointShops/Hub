"""Read-only migration preflight. Never connects to a DB, downloads media, or changes a source."""

import argparse
import hashlib
import json
import re
import uuid
from collections import Counter
from datetime import date, datetime
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from zoneinfo import ZoneInfo

from app.services.imports.normalization import (
    ImportValueError,
    normalize_availability,
    normalize_header,
    normalize_sku,
    normalize_text,
    parse_integer,
    parse_money_to_rial,
)
from app.services.imports.preview import category_key
from app.services.imports.reader import MAX_UPLOAD_BYTES, read_table

NAMESPACE = uuid.UUID("dc6bf788-b44e-5fcb-88d1-c7419a5bbf2e")
HEADERS = (
    "نام محصول",
    "برند",
    "کد محصول",
    "قیمت نقد",
    "وضعیت موجودی",
    "گروه اصلی",
    "دسته‌بندی",
    "زیرمجموعه",
    "توضیحات",
    "عکس",
    "تصاویر بیشتر",
    "ویدیو",
    "برچسب‌ها",
    "موجودی کل",
)
SOURCE_PRICE_ERRORS = {"#N/A", "#REF!", "#VALUE!", "#DIV/0!", "#NAME?", "#NUM!", "#NULL!"}


def stable_id(kind, key):
    return str(uuid.uuid5(NAMESPACE, kind + ":" + json.dumps(key, ensure_ascii=False)))


def migration_plan(
    content: bytes, filename: str, taxonomy: dict, *, currency: str, price_date: date | None = None
) -> dict:
    if currency not in {"rial", "toman"}:
        raise ValueError("واحد قیمت باید صریح باشد.")
    source_sha = hashlib.sha256(content).hexdigest()
    if (
        not isinstance(taxonomy, dict)
        or type(taxonomy.get("format_version")) is not int
        or taxonomy.get("format_version") != 1
        or taxonomy.get("source_sha256") != source_sha
    ):
        raise ValueError("فایل طبقه‌بندی با همین نسخه فایل محصولات هماهنگ نیست.")
    if not all(
        re.fullmatch(r"[a-f0-9]{64}", str(taxonomy.get(key, "")))
        for key in ("ui_sha256", "rules_sha256")
    ):
        raise ValueError("منشأ قواعد طبقه‌بندی معتبر نیست.")
    table = read_table(content, filename)
    if any(normalize_header(header) not in table.headers for header in HEADERS):
        raise ValueError("ستون‌های لازم فایل منبع کامل نیستند.")
    issues, categories, path_ids, brands, products, media = [], [], {}, {}, [], []

    def issue(code, severity="error", *, row=None, sku=None):
        issues.append({"code": code, "severity": severity, "source_row": row, "sku": sku})

    if not isinstance(taxonomy.get("paths"), list) or not 1 <= len(taxonomy["paths"]) <= 5000:
        raise ValueError("فهرست مسیرهای طبقه‌بندی معتبر نیست.")
    for path in taxonomy["paths"]:
        if (
            not isinstance(path, list)
            or not 1 <= len(path) <= 3
            or any(
                not isinstance(label, str) or not normalize_text(label) or len(label) > 160
                for label in path
            )
        ):
            raise ValueError("مسیر دسته‌بندی منبع معتبر نیست.")
        key = category_key(tuple(path))
        if key in path_ids:
            raise ValueError("مسیرهای دسته‌بندی تکراری یا مبهم‌اند.")
        path_ids[key] = stable_id("category", key)
    for path in taxonomy.get("paths", []):
        key = category_key(tuple(path))
        if len(key) > 1 and key[:-1] not in path_ids:
            raise ValueError("والد یک مسیر منبع وجود ندارد.")
        categories.append(
            {
                "id": path_ids[key],
                "path": path,
                "name": path[-1],
                "parent_id": path_ids.get(key[:-1]),
                "level": len(path),
            }
        )
    if not isinstance(taxonomy.get("assignments"), list):
        raise ValueError("فهرست تخصیص دسته‌بندی معتبر نیست.")
    assignments = {}
    for item in taxonomy.get("assignments", []):
        if not isinstance(item, dict) or not isinstance(item.get("candidates"), list):
            raise ValueError("تخصیص دسته‌بندی معتبر نیست.")
        if any(
            not isinstance(path, list)
            or not 1 <= len(path) <= 3
            or any(not isinstance(label, str) for label in path)
            for path in item["candidates"]
        ):
            raise ValueError("مسیر تخصیص دسته‌بندی معتبر نیست.")
        sku = normalize_sku(item.get("sku"))
        if sku in assignments:
            raise ValueError("کد کالا در فایل طبقه‌بندی تکراری است.")
        assignments[sku] = item.get("candidates", [])
    seen = set()
    desired_visible, source_quotes, has_price_values = 0, 0, False
    for row in table.rows:

        def value(name, values=row.values):
            return values.get(normalize_header(name))

        sku = None
        try:
            sku = normalize_sku(value("کد محصول"))
            if sku in seen:
                raise ImportValueError("duplicate_sku", "کد تکراری است.")
            seen.add(sku)
            name, brand = normalize_text(value("نام محصول")), normalize_text(value("برند"))
            if not name or len(name) > 500 or not brand or len(brand) > 160:
                raise ImportValueError("incomplete_identity", "نام و برند معتبر لازم است.")
            stock = normalize_availability(value("وضعیت موجودی"))
            desired_visible += stock != "عدم نمایش"
            candidates = assignments.get(sku, [])
            if len(candidates) != 1:
                raise ImportValueError("ambiguous_category", "مسیر کالا نیاز به بررسی دارد.")
            key = category_key(tuple(candidates[0]))
            if key not in path_ids:
                raise ImportValueError("unknown_category", "مسیر کالا در درخت موجود نیست.")
            brand_key = category_key((brand,))[0]
            if brand_key in brands and brands[brand_key]["name"] != brand:
                issue("ambiguous_brand_label", row=row.number, sku=sku)
            brands.setdefault(brand_key, {"id": stable_id("brand", brand_key), "name": brand})
            raw_price, amount = normalize_text(value("قیمت نقد")), None
            if raw_price in SOURCE_PRICE_ERRORS:
                issue("source_price_error_preserved_as_missing", "warning", row=row.number, sku=sku)
            elif raw_price:
                amount = parse_money_to_rial(value("قیمت نقد"), currency)
                has_price_values = True
                if amount > 0:
                    source_quotes += 1
            quantity = parse_integer(value("موجودی کل"), field_name="quantity", allow_empty=True)
            if quantity is not None and not 0 <= quantity <= 2147483647:
                raise ImportValueError("invalid_quantity", "موجودی کل معتبر نیست.")
            product = {
                "id": stable_id("product", sku),
                "sku": sku,
                "name": name,
                "brand_id": brands[brand_key]["id"],
                "category_id": path_ids[key],
                "category_path": candidates[0],
                "availability_status": stock,
                "desired_public_visible": stock != "عدم نمایش",
                "hq_quantity": quantity,
                "description": str(value("توضیحات") or ""),
                "price_rial": str(amount) if amount is not None else None,
                "price_business_date": price_date.isoformat() if price_date else None,
                "tags": [
                    tag.strip()
                    for tag in re.split(r"[|،,\n]+", str(value("برچسب‌ها") or ""))
                    if tag.strip()
                ],
                "source_row": row.number,
                "requires_publication_review": True,
            }
            if len(product["tags"]) > 32 or any(len(tag) > 120 for tag in product["tags"]):
                raise ImportValueError("invalid_tags", "برچسب‌های منبع نیاز به بررسی دارند.")
            products.append(product)
            image_order, video_order, seen_media = 0, 0, set()
            for column, kind in (("عکس", "image"), ("تصاویر بیشتر", "image"), ("ویدیو", "video")):
                for reference in re.split(r"[|\n]+", str(value(column) or "")):
                    reference = reference.strip()
                    if not reference:
                        continue
                    if (kind, reference) in seen_media:
                        continue
                    seen_media.add((kind, reference))
                    url = urlsplit(reference)
                    if (
                        url.scheme not in {"http", "https"}
                        or not url.hostname
                        or url.username
                        or url.password
                    ):
                        issue("invalid_media_reference", row=row.number, sku=sku)
                    source_file_id = None
                    if url.hostname in {"drive.google.com", "www.drive.google.com"}:
                        match = re.fullmatch(
                            r"/file/d/([A-Za-z0-9_-]{10,160})/(?:view|preview)?", url.path
                        )
                        candidate = match[1] if match else parse_qs(url.query).get("id", [None])[0]
                        if candidate and re.fullmatch(r"[A-Za-z0-9_-]{10,160}", candidate):
                            source_file_id = candidate
                    media.append(
                        {
                            "sku": sku,
                            "kind": kind,
                            "source_column": column,
                            "source_file_id": source_file_id,
                            "role": ("primary" if image_order == 0 else "gallery")
                            if kind == "image"
                            else "video",
                            "sort_order": image_order if kind == "image" else video_order,
                            "source_reference": reference,
                            "source_host": url.hostname,
                            "status": "needs_local_export_and_processing",
                            "required_for_public_product": stock != "عدم نمایش",
                        }
                    )
                    if kind == "image":
                        image_order += 1
                    else:
                        video_order += 1
            if image_order > 32 or video_order > 1:
                issue("media_gallery_limit_exceeded", row=row.number, sku=sku)
        except ImportValueError as exc:
            issue(exc.code, row=row.number, sku=sku)
    if set(assignments) != seen:
        issue("taxonomy_product_set_mismatch")
    if has_price_values and price_date is None:
        issue("price_business_date_required")
    if price_date is not None and price_date > datetime.now(ZoneInfo("Asia/Tehran")).date():
        issue("future_price_business_date")
    counts = Counter(item["severity"] for item in issues)
    plan = {
        "format_version": 1,
        "kind": "legacy-catalog-migration-preflight",
        "source_sha256": source_sha,
        "ui_sha256": taxonomy["ui_sha256"],
        "rules_sha256": taxonomy["rules_sha256"],
        "currency": currency,
        "price_business_date": price_date.isoformat() if price_date else None,
        "summary": {
            "source_rows": len(table.rows),
            "planned_products": len(products),
            "desired_public_products": desired_visible,
            "source_price_quotes": source_quotes,
            "brands": len(brands),
            "categories": len(categories),
            "media_references": len(media),
            "unresolved_public_media": sum(item["required_for_public_product"] for item in media),
            "errors": counts["error"],
            "warnings": counts["warning"],
        },
        "preflight_valid": counts["error"] == 0,
        "publish_ready": False,
        "products": products,
        "brands": list(brands.values()),
        "categories": categories,
        "media_tasks": media,
        "issues": issues,
    }
    plan["plan_sha256"] = hashlib.sha256(
        json.dumps(plan, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()
    return plan


def main():
    parser = argparse.ArgumentParser(
        description="Read-only local migration preflight; never applies data"
    )
    parser.add_argument("source", type=Path)
    parser.add_argument("--taxonomy", type=Path, required=True)
    parser.add_argument("--currency", choices=("rial", "toman"), required=True)
    parser.add_argument("--price-date", type=date.fromisoformat)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if (
        args.source.stat().st_size > MAX_UPLOAD_BYTES
        or args.taxonomy.stat().st_size > MAX_UPLOAD_BYTES
    ):
        parser.error("Migration input exceeds the bounded input size")
    result = migration_plan(
        args.source.read_bytes(),
        args.source.name,
        json.loads(args.taxonomy.read_text(encoding="utf-8")),
        currency=args.currency,
        price_date=args.price_date,
    )
    # Exclusive creation: an existing source, plan or symlink is never overwritten.
    with args.output.open("x", encoding="utf-8") as stream:
        json.dump(result, stream, ensure_ascii=False, indent=2)
    print(
        json.dumps(
            {
                "summary": result["summary"],
                "preflight_valid": result["preflight_valid"],
                "publish_ready": False,
                "source_sha256": result["source_sha256"],
                "plan_sha256": result["plan_sha256"],
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
