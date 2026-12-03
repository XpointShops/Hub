import csv
from io import StringIO

from app.services.imports.preview import ImportPreview
from app.services.imports.reader import csv_safe_cell


def error_report_csv(preview: ImportPreview) -> bytes:
    """UTF-8 BOM for Persian Excel, with formula-safe values in every cell."""
    stream = StringIO(newline="")
    writer = csv.writer(stream)
    writer.writerow(["ردیف", "کد محصول", "سطح", "کد خطا", "شرح"])
    for row in preview.rows:
        for level, issues in [("خطا", row.errors), ("هشدار", row.warnings)]:
            for issue in issues:
                writer.writerow(
                    [
                        csv_safe_cell(value)
                        for value in (
                            row.row_number,
                            row.sku,
                            level,
                            issue["code"],
                            issue["message"],
                        )
                    ]
                )
    return stream.getvalue().encode("utf-8-sig")
