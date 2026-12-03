"""Native PHP reader and real openpyxl fixtures; no user file, account or host mutation."""

import base64
import io
import json
import os
import subprocess
import zipfile
from pathlib import Path

import pytest
from openpyxl import Workbook

ROOT = Path(__file__).resolve().parents[2]


def request(content, filename="fixture.xlsx", sheet=None):
    executable = os.environ.get("XPOINT_PHP_EXECUTABLE")
    if not executable:
        pytest.skip("Native PHP required; use dedicated gate")
    command = [executable, "-n"]
    if os.environ.get("XPOINT_PHP_EXTENSION_DIR"):
        command += ["-d", "extension_dir=" + os.environ["XPOINT_PHP_EXTENSION_DIR"]]
    command += [
        "-d",
        "extension=zip",
        "-d",
        "extension=mbstring",
        "-d",
        "extension=intl",
        str(ROOT / "backend-php/tests/spreadsheet-bridge.php"),
    ]
    result = subprocess.run(
        command,
        input=json.dumps(
            {
                "content64": base64.b64encode(content).decode(),
                "filename": filename,
                "sheet": sheet,
            }
        ),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
        timeout=25,
    )
    assert not result.stderr, "PHP emitted parser/runtime warnings"
    return json.loads(result.stdout)


def workbook(rows, extra=None):
    book = Workbook()
    book.active.title = "محصولات"
    for row in rows:
        book.active.append(row)
    if extra:
        second = book.create_sheet("قیمت روز")
        for row in extra:
            second.append(row)
    output = io.BytesIO()
    book.save(output)
    return output.getvalue()


def rewrite(content, entry, value):
    output = io.BytesIO()
    with (
        zipfile.ZipFile(io.BytesIO(content)) as source,
        zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as target,
    ):
        for info in source.infolist():
            target.writestr(
                info.filename, value if info.filename == entry else source.read(info)
            )
    return output.getvalue()


def test_excel_preserves_string_sku_and_exact_price():
    result = request(
        workbook([["کد", "نام", "قیمت"], ["0000123", "یخچال", "9000000000000000000"]])
    )
    assert result["status"] == 200
    assert result["table"]["rows"][0]["values"] == {
        "کد": "0000123",
        "نام": "یخچال",
        "قیمت": "9000000000000000000",
    }
    assert result["table"]["rows"][0]["numeric_headers"] == []


def test_excel_numeric_sku_is_marked_for_preview_warning():
    result = request(workbook([["sku", "name"], [123, "fixture"]]))
    assert result["status"] == 200
    assert result["table"]["rows"][0]["values"]["sku"] == "123"
    assert result["table"]["rows"][0]["numeric_headers"] == ["sku"]


def test_formula_is_retained_never_evaluated():
    result = request(workbook([["sku", "name"], ["001", "=1+1"]]))
    assert result["status"] == 200
    assert result["table"]["rows"][0]["values"]["name"] == "=1+1"


def test_excel_sheet_selection_and_names():
    data = workbook(
        [["sku", "name"], ["001", "first"]], [["sku", "price"], ["002", "150"]]
    )
    result = request(data, sheet="قیمت روز")
    assert result["table"]["sheet_names"] == ["محصولات", "قیمت روز"]
    assert result["table"]["rows"][0]["values"]["sku"] == "002"
    assert request(data, sheet="missing")["status"] == 422


@pytest.mark.parametrize("delimiter", [",", ";", "\t"])
def test_csv_bom_utf8_and_delimiter(delimiter):
    result = request(
        ("\ufeffsku" + delimiter + "name\n000001" + delimiter + "آزمون\n").encode(),
        "fixture.csv",
    )
    assert result["status"] == 200
    assert result["table"]["rows"][0]["values"]["sku"] == "000001"


def test_csv_quoted_multiline_and_escaped_quotes():
    result = request(b'sku,name\n001,"a,""b""\nc"\n', "fixture.csv")
    assert result["status"] == 200
    assert result["table"]["rows"][0]["values"]["name"] == 'a,"b"\nc'


@pytest.mark.parametrize(
    "content",
    [
        b'sku,name\n001,"unclosed',
        b'sku,name\n001,"closed"junk',
        b"sku,sku\n001,a",
        b"sku,,name\n001,a,b",
        b"sku,name\n001,a,extra",
        b"sku,name\n",
        b"\xffsku,name\n001,a",
        b"sku,name\n001,\x00bad",
    ],
)
def test_invalid_csv_cannot_stage_partial_data(content):
    assert request(content, "fixture.csv")["status"] == 422


@pytest.mark.parametrize(
    "entry,value",
    [
        (
            "xl/worksheets/sheet1.xml",
            b'<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><x>&e;</x>',
        ),
        (
            "xl/worksheets/sheet1.xml",
            b'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><v>sku</v></c>',
        ),
        ("xl/workbook.xml", b"<workbook><broken"),
    ],
)
def test_xxe_and_truncated_xml_are_rejected_without_warnings(entry, value):
    assert (
        request(rewrite(workbook([["sku", "name"], ["001", "safe"]]), entry, value))[
            "status"
        ]
        == 422
    )


def test_macros_and_traversal_entries_are_rejected():
    source = workbook([["sku", "name"], ["001", "safe"]])
    for name in ["xl/vbaProject.bin", "../../outside.xml"]:
        buffer = io.BytesIO(source)
        with zipfile.ZipFile(buffer, "a") as archive:
            archive.writestr(name, b"synthetic")
        assert request(buffer.getvalue())["status"] == 422


def test_external_worksheet_target_is_rejected():
    source = workbook([["sku", "name"], ["001", "safe"]])
    rel = b'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="https://example.invalid/a.xml" TargetMode="External"/></Relationships>'
    assert request(rewrite(source, "xl/_rels/workbook.xml.rels", rel))["status"] == 422


def test_unsupported_and_corrupt_archives_are_rejected():
    assert request(b"not zip")["status"] == 422
    assert request(b"not csv", "fixture.xlsm")["status"] == 422


def test_dimension_limits_are_enforced_before_database_work():
    assert request(workbook([["sku", "name"], ["001", "x" * 10001]]))["status"] == 422
    assert (
        request(workbook([["c" + str(i) for i in range(81)], ["v"] * 81]))["status"]
        == 422
    )
