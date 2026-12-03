"""Read-only local tools; never connects to a database or modifies a source file."""

import argparse
import hashlib
import json
import sys
from pathlib import Path

from app.services.imports.normalization import ImportValueError
from app.services.imports.preview import (
    ImportMode,
    ImportOptions,
    InventoryPolicy,
    ProductState,
    build_preview,
)
from app.services.imports.reader import read_table


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="ابزار غیرمخرب X.Point Catalog")
    subcommands = parser.add_subparsers(dest="command", required=True)
    inspect = subcommands.add_parser("inspect", help="نمایش ستون‌ها و تعداد ردیف‌های فایل")
    inspect.add_argument("file", type=Path)
    inspect.add_argument("--sheet")
    preview = subcommands.add_parser("preview", help="پیش‌نمایش Import بدون نوشتن اطلاعات")
    preview.add_argument("file", type=Path)
    preview.add_argument("--sheet")
    preview.add_argument("--mode", choices=[item.value for item in ImportMode], required=True)
    preview.add_argument("--mapping", type=Path, required=True, help="JSON object: field -> column")
    preview.add_argument(
        "--baseline", type=Path, help="JSON array of normalized ProductState values"
    )
    preview.add_argument("--taxonomy", type=Path, help="JSON array of known category paths")
    preview.add_argument("--currency", choices=["rial", "toman"])
    preview.add_argument("--inventory-policy", choices=["match_only", "mark_available"])
    preview.add_argument("--summary-only", action="store_true")
    args = parser.parse_args(argv)
    try:
        content = args.file.read_bytes()
        table = read_table(content, args.file.name, args.sheet)
        if args.command == "inspect":
            output = {
                "filename": args.file.name,
                "sha256": hashlib.sha256(content).hexdigest(),
                "sheet": table.sheet_name,
                "headers": table.headers,
                "rows": len(table.rows),
                "read_only": True,
            }
        else:
            mapping = json.loads(args.mapping.read_text(encoding="utf-8-sig"))
            if not isinstance(mapping, dict) or not all(
                isinstance(k, str) and isinstance(v, str) for k, v in mapping.items()
            ):
                raise ImportValueError(
                    "invalid_mapping", "نگاشت باید یک شیء JSON از نام فیلد به عنوان ستون باشد."
                )
            raw_baseline = (
                json.loads(args.baseline.read_text(encoding="utf-8-sig")) if args.baseline else []
            )
            existing = {}
            for value in raw_baseline:
                value["category_path"] = tuple(value.get("category_path", ()))
                product = ProductState(**value)
                if product.sku in existing:
                    raise ImportValueError(
                        "duplicate_baseline", "کد محصول در منبع مبنا تکراری است."
                    )
                existing[product.sku] = product
            paths = (
                json.loads(args.taxonomy.read_text(encoding="utf-8-sig")) if args.taxonomy else []
            )
            policy = InventoryPolicy(args.inventory_policy) if args.inventory_policy else None
            options = ImportOptions(ImportMode(args.mode), mapping, args.currency, policy)
            plan = build_preview(table, options, existing, tuple(tuple(path) for path in paths))
            output = (
                {"mode": plan.mode, "summary": plan.summary}
                if args.summary_only
                else plan.to_dict()
            )
            output["read_only"] = True
        print(json.dumps(output, ensure_ascii=False, indent=2))
        return 0
    except (ImportValueError, OSError, ValueError, TypeError) as exc:
        print(
            json.dumps(
                {"error": getattr(exc, "code", "invalid_input"), "message": str(exc)},
                ensure_ascii=False,
            )
        )
        return 2


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    raise SystemExit(main())
