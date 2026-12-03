"""Read actual native PHP XLSX with openpyxl, never a CSV renamed to XLSX."""

import base64
import io
import json
import os
import subprocess
from pathlib import Path

import pytest
from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[2]


@pytest.mark.parametrize("name", ['=HYPERLINK("bad")', "+CMD()", "نام مشتری آزمایشی"])
def test_native_xlsx_preserves_phone_and_never_promotes_name_to_formula(tmp_path, name):
    php = os.environ.get("XPOINT_PHP_EXECUTABLE")
    if not php:
        pytest.skip("Native PHP required; use foundation gate")
    private = tmp_path / "private"
    public = tmp_path / "public"
    private.mkdir(mode=0o700)
    public.mkdir(mode=0o700)
    command = [php, "-n"]
    if os.environ.get("XPOINT_PHP_EXTENSION_DIR"):
        command += ["-d", "extension_dir=" + os.environ["XPOINT_PHP_EXTENSION_DIR"]]
    command += [
        "-d",
        "extension=zip",
        str(ROOT / "backend-php/tests/spreadsheet-export-bridge.php"),
    ]
    result = subprocess.run(
        command,
        input=json.dumps(
            {
                "private": str(private.resolve()),
                "public": str(public.resolve()),
                "rows": [["نام", "شماره", "تعداد"], [name, "09120000000", 2]],
            }
        ),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
        timeout=20,
    )
    assert not result.stderr
    book = load_workbook(io.BytesIO(base64.b64decode(result.stdout)), data_only=False)
    sheet = book.active
    assert sheet.title == "مشتریان"
    assert sheet.sheet_view.rightToLeft
    assert sheet.freeze_panes == "A2"
    assert sheet["A2"].value == name
    assert sheet["A2"].data_type == "s"
    assert sheet["B2"].value == "09120000000"
    assert sheet["B2"].data_type == "s"
    assert sheet["C2"].value == 2
    assert list(private.iterdir()) == []
