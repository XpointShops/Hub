"""Private ZIP safety with synthetic files/reports; not host/deployment evidence."""

import hashlib
import importlib.util
import json
import sys
import zipfile
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts"))
spec = importlib.util.spec_from_file_location(
    "cpanel_private_package", REPO / "scripts/package-cpanel-private.py"
)
packager = importlib.util.module_from_spec(spec)
spec.loader.exec_module(packager)


@pytest.fixture
def package_fixture(tmp_path, monkeypatch):
    monkeypatch.setattr(packager, "ROOT", tmp_path)
    monkeypatch.setattr(packager, "source_fingerprint", lambda: "synthetic-fingerprint")
    files = {
        "catalog-v2/dist/index.html": "<html>synthetic catalog</html>",
        "catalog-v2/dist/runtime-config.mjs": '{"allowInsecureLocalhost":false,"apiBaseUrl":"/api/v1"}',
        "admin-v2/dist/index.html": "<html>synthetic admin</html>",
        "backend-php/hosting/public_html/.htaccess": "# PRIVATE PREVIEW PACKAGE\nRequire all denied\n",
        "backend-php/hosting/public_html/api/index.php": "<?php // synthetic front controller",
        "backend-php/bootstrap.php": "<?php // synthetic bootstrap",
        "backend-php/.htaccess": "Require all denied\n",
        "backend-php/src/Test.php": "<?php // synthetic runtime",
        "backend-php/migrations/test.sql": "-- synthetic migration",
        "backend-php/resources/protocol.json": "{}",
        "backend-php/bin/operations.php": "<?php // synthetic CLI",
        "docs/CPANEL_PRIVATE_INSTALL.md": "synthetic private instructions",
    }
    for name, value in files.items():
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(value, encoding="utf-8")
    reports = []
    for name, state in (
        ("foundation", "local-php-foundation-passed"),
        ("mariadb", "local-real-mariadb-catalog-passed"),
    ):
        report = tmp_path / f".artifacts/php-port/{name}/report.json"
        report.parent.mkdir(parents=True)
        report.write_text(
            json.dumps(
                {
                    "state": state,
                    "source_fingerprint": "synthetic-fingerprint",
                    "host_changed": False,
                    "backup_restore_checks": 18,
                    "migration_checks": 12,
                    "native_https_checks": 35,
                }
            ),
            encoding="utf-8",
        )
        reports.append(report)
    return tmp_path, reports


def test_private_zip_is_denied_contains_no_config_and_verifies_all_paths_modes(
    package_fixture,
):
    _root, reports = package_fixture
    receipt = packager.package(*reports)
    archive = Path(receipt["archive"])
    assert receipt["public_release_ready"] is False
    assert hashlib.sha256(archive.read_bytes()).hexdigest() == receipt["sha256"]
    with zipfile.ZipFile(archive) as zip:
        assert zip.testzip() is None
        assert b"Require all denied" in zip.read("public_html/.htaccess")
        assert "xpoint-private/recovery/" in zip.namelist()
        assert not any("application.json" in name for name in zip.namelist())
        manifest = json.loads(zip.read("PACKAGE-MANIFEST.json"))
        assert manifest["contains_real_data"] is False
        assert manifest["video_management"] == "on-hold-owner-request"
        for item in manifest["files"]:
            assert hashlib.sha256(zip.read(item["path"])).hexdigest() == item["sha256"]
        for item in zip.infolist():
            assert not item.filename.startswith(
                "/"
            ) and ".." not in item.filename.split("/")
            if item.filename.startswith("xpoint-private/"):
                assert (item.external_attr >> 16) & 0o777 == (
                    0o700 if item.is_dir() else 0o600
                )


@pytest.mark.parametrize(
    "field,value",
    [
        ("state", "failed"),
        ("source_fingerprint", "old"),
        ("host_changed", True),
        ("backup_restore_checks", 0),
        ("native_https_checks", 0),
    ],
)
def test_private_package_rejects_failed_stale_or_incomplete_gate(
    package_fixture, field, value
):
    _, reports = package_fixture
    report = json.loads(reports[1].read_text())
    report[field] = value
    reports[1].write_text(json.dumps(report), encoding="utf-8")
    with pytest.raises(ValueError):
        packager.package(*reports)


@pytest.mark.parametrize(
    "name,content",
    [
        ("public_html/api/application.json", "{}"),
        ("public_html/bad.js", 'fetch("https://script.google.com/macros/test")'),
    ],
)
def test_private_package_rejects_config_or_legacy_google_runtime(
    package_fixture, name, content
):
    root, reports = package_fixture
    path = root / "backend-php/hosting" / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")
    with pytest.raises(ValueError):
        packager.package(*reports)
