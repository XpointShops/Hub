"""Bounded, read-only spreadsheet decoding. No formulas or macros are executed."""

import csv
from dataclasses import dataclass
from io import BytesIO, StringIO
from pathlib import Path
from typing import Any
from zipfile import BadZipFile, ZipFile

from openpyxl import load_workbook

from app.services.imports.normalization import ImportValueError, normalize_header

MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_EXPANDED_BYTES = 80 * 1024 * 1024
MAX_ROWS = 20_000
MAX_COLUMNS = 80
MAX_CELL_LENGTH = 10_000


@dataclass(frozen=True)
class SourceRow:
    number: int
    values: dict[str, Any]


@dataclass(frozen=True)
class SourceTable:
    headers: tuple[str, ...]
    rows: tuple[SourceRow, ...]
    sheet_name: str | None = None
    sheet_names: tuple[str, ...] = ()


def _build_table(raw_rows, sheet_name: str | None = None) -> SourceTable:
    iterator = iter(raw_rows)
    first_row = next(iterator, None)
    if first_row is None:
        raise ImportValueError("empty_file", "فایل خالی است.")
    header_values = list(first_row)
    while header_values and header_values[-1] in (None, ""):
        header_values.pop()
    if not header_values or len(header_values) > MAX_COLUMNS:
        raise ImportValueError("invalid_headers", "تعداد ستون‌ها معتبر نیست.")
    headers = tuple(normalize_header(value) for value in header_values)
    if any(not header for header in headers) or len(set(headers)) != len(headers):
        raise ImportValueError("duplicate_headers", "عنوان ستون‌ها نباید خالی یا تکراری باشد.")
    rows = []
    for number, row in enumerate(iterator, start=2):
        if number > MAX_ROWS + 1:
            raise ImportValueError("too_many_rows", "حداکثر ۲۰ هزار ردیف در هر فایل مجاز است.")
        values = list(row)
        if not any(value not in (None, "") for value in values):
            continue
        if any(value not in (None, "") for value in values[len(headers) :]):
            raise ImportValueError("extra_columns", f"ردیف {number} ستون بدون عنوان دارد.")
        if any(len(str(value)) > MAX_CELL_LENGTH for value in values if value is not None):
            raise ImportValueError("cell_too_large", f"محتوای ردیف {number} بیش از حد مجاز است.")
        mapped = dict(zip(headers, values[: len(headers)], strict=False))
        mapped.update({header: None for header in headers if header not in mapped})
        rows.append(SourceRow(number, mapped))
    if not rows:
        raise ImportValueError("empty_file", "فایل ردیف داده ندارد.")
    return SourceTable(headers, tuple(rows), sheet_name)


def read_table(content: bytes, filename: str, sheet_name: str | None = None) -> SourceTable:
    if len(content) > MAX_UPLOAD_BYTES:
        raise ImportValueError("file_too_large", "حداکثر حجم فایل ۱۰ مگابایت است.")
    extension = Path(filename).suffix.lower()
    if extension == ".csv":
        try:
            decoded = content.decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise ImportValueError("invalid_encoding", "فایل CSV را با UTF-8 ذخیره کنید.") from exc
        try:
            dialect = csv.Sniffer().sniff(decoded[:8192], delimiters=",;\t")
        except csv.Error:
            dialect = csv.excel
        try:
            return _build_table(csv.reader(StringIO(decoded, newline=""), dialect, strict=True))
        except csv.Error as exc:
            raise ImportValueError("invalid_csv", "ساختار CSV معتبر نیست.") from exc
    if extension != ".xlsx":
        raise ImportValueError("unsupported_file", "فقط فایل‌های CSV و XLSX مجاز هستند.")
    try:
        with ZipFile(BytesIO(content)) as archive:
            entries = archive.infolist()
            if len(entries) > 3000 or sum(item.file_size for item in entries) > MAX_EXPANDED_BYTES:
                raise ImportValueError(
                    "unsafe_archive", "حجم بازشده فایل Excel بیش از حد مجاز است."
                )
            if any("vbaproject" in item.filename.casefold() for item in entries):
                raise ImportValueError("macros_forbidden", "فایل دارای ماکرو مجاز نیست.")
        workbook = load_workbook(
            BytesIO(content), read_only=True, data_only=False, keep_links=False
        )
        try:
            if sheet_name is not None and sheet_name not in workbook.sheetnames:
                raise ImportValueError("missing_sheet", "برگه انتخاب‌شده در فایل وجود ندارد.")
            sheet = workbook[sheet_name] if sheet_name else workbook.active
            if (
                sheet is None
                or (sheet.max_column or 0) > MAX_COLUMNS
                or (sheet.max_row or 0) > MAX_ROWS + 1
            ):
                raise ImportValueError("sheet_too_large", "ابعاد برگه بیش از حد مجاز است.")
            table = _build_table(sheet.iter_rows(values_only=True), sheet.title)
            return SourceTable(
                table.headers, table.rows, table.sheet_name, tuple(workbook.sheetnames)
            )
        finally:
            workbook.close()
    except ImportValueError:
        raise
    except (BadZipFile, KeyError, ValueError, OSError, SyntaxError) as exc:
        raise ImportValueError("invalid_xlsx", "ساختار فایل Excel معتبر نیست.") from exc


def csv_safe_cell(value: Any) -> str:
    """Prevent spreadsheet formula injection in generated error reports."""
    text = "" if value is None else str(value)
    if text.lstrip().startswith(("=", "+", "-", "@")) or text.startswith(("\t", "\r", "\n")):
        return "'" + text
    return text
