"""Local PHP foundation gate. No host upload, service start, Docker, credentials or database writes."""

import argparse
import json
import os
import re
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path

from php_port_fingerprint import source_fingerprint

ROOT = Path(__file__).resolve().parents[1]


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--php", type=Path, required=True)
    parser.add_argument("--extension-dir", type=Path)
    args = parser.parse_args()
    fingerprint = source_fingerprint()
    php = args.php.resolve(strict=True)
    if not php.is_file():
        parser.error("--php must identify the native PHP executable")
    base = [str(php), "-n"]
    if args.extension_dir:
        base += ["-d", "extension_dir=" + str(args.extension_dir.resolve(strict=True))]
    base += [
        "-d",
        "extension=pdo_sqlite",
        "-d",
        "extension=mbstring",
        "-d",
        "extension=intl",
        "-d",
        "extension=gd",
        "-d",
        "extension=zip",
    ]
    evidence = (
        ROOT
        / ".artifacts/php-port"
        / datetime.now(UTC).strftime("gate-%Y%m%dT%H%M%S%fZ")
    )
    evidence.mkdir(parents=True, exist_ok=False)
    stages = {}
    environment = os.environ | {"XPOINT_PHP_EXECUTABLE": str(php), "PYTHONUTF8": "1"}
    if args.extension_dir:
        environment["XPOINT_PHP_EXTENSION_DIR"] = str(
            args.extension_dir.resolve(strict=True)
        )

    def run(name, command):
        completed = subprocess.run(
            command,
            check=False,
            cwd=ROOT,
            env=environment,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=180,
        )
        output = completed.stdout + completed.stderr
        (evidence / (name + ".log")).write_text(output, encoding="utf-8")
        if completed.returncode:
            print(output[-6000:])
            raise RuntimeError(name + " failed")
        stages[name] = {"exit_code": 0}
        return output

    run("contract", [sys.executable, "scripts/export-php-port-contract.py", "--check"])
    run(
        "migrations-manifest",
        [sys.executable, "scripts/export-php-migrations.py", "--check"],
    )
    for index, file in enumerate(sorted((ROOT / "backend-php").rglob("*.php"))):
        run(f"syntax-{index}", base + ["-l", str(file)])
    output = run("native-php", base + ["backend-php/tests/run.php"])
    match = re.search(r"PHP FOUNDATION: (\d+) passed;", output)
    if not match or int(match.group(1)) < 25:
        raise RuntimeError("Native PHP test evidence is incomplete")
    native_count = int(match.group(1))
    output = run("catalog-sqlite", base + ["backend-php/tests/operations.php"])
    match = re.search(r"PHP CATALOG: (\d+) passed; engine=sqlite;", output)
    if not match or int(match.group(1)) < 51:
        raise RuntimeError("Catalog test-double evidence is incomplete")
    catalog_count = int(match.group(1))
    match = re.search(r"PHP TAGS: (\d+) passed; engine=sqlite;", output)
    if not match or int(match.group(1)) < 16:
        raise RuntimeError("Tag test-double evidence is incomplete")
    tags_count = int(match.group(1))
    match = re.search(r"PHP MEDIA: (\d+) passed; engine=sqlite;", output)
    if not match or int(match.group(1)) < 19:
        raise RuntimeError("Media test-double evidence is incomplete")
    media_count = int(match.group(1))
    match = re.search(r"PHP IMPORTS: (\d+) passed; engine=sqlite;", output)
    if not match or int(match.group(1)) < 27:
        raise RuntimeError("Import test-double evidence is incomplete")
    imports_count = int(match.group(1))
    match = re.search(r"PHP TEMPLATES: (\d+) passed; engine=sqlite;", output)
    if not match or int(match.group(1)) < 12:
        raise RuntimeError("Template test-double evidence is incomplete")
    templates_count = int(match.group(1))
    match = re.search(r"PHP USERS: (\d+) passed; engine=sqlite;", output)
    if not match or int(match.group(1)) < 14:
        raise RuntimeError("Owner-management test-double evidence is incomplete")
    users_count = int(match.group(1))
    match = re.search(r"PHP MARKETING: (\d+) passed; engine=sqlite;", output)
    if not match or int(match.group(1)) < 14:
        raise RuntimeError("Marketing test-double evidence is incomplete")
    marketing_count = int(match.group(1))
    match = re.search(r"PHP BRANCHES: (\d+) passed; engine=sqlite;", output)
    if not match or int(match.group(1)) < 12:
        raise RuntimeError("Branch-directory test-double evidence is incomplete")
    branches_count = int(match.group(1))
    match = re.search(r"PHP PUBLISHER: (\d+) passed; engine=sqlite;", output)
    if not match or int(match.group(1)) < 18:
        raise RuntimeError("Publisher test-double evidence is incomplete")
    publisher_count = int(match.group(1))
    match = re.search(r"PHP CONTACTS: (\d+) passed; engine=sqlite;", output)
    if not match or int(match.group(1)) < 20:
        raise RuntimeError("Contact/registry test-double evidence is incomplete")
    contacts_count = int(match.group(1))
    match = re.search(r"PHP ANALYTICS: (\d+) passed; engine=sqlite;", output)
    if not match or int(match.group(1)) < 17:
        raise RuntimeError("Analytics test-double evidence is incomplete")
    analytics_count = int(match.group(1))
    match = re.search(r"PHP APPLICATION: (\d+) passed; engine=sqlite;", output)
    if not match or int(match.group(1)) < 13:
        raise RuntimeError("Application dispatch evidence is incomplete")
    application_count = int(match.group(1))
    match = re.search(r"PHP CONFIGURATION: (\d+) passed; engine=sqlite;", output)
    if not match or int(match.group(1)) < 8:
        raise RuntimeError("Private configuration evidence is incomplete")
    configuration_count = int(match.group(1))
    match = re.search(r"PHP OPERATIONS: (\d+) passed; engine=sqlite;", output)
    if not match or int(match.group(1)) < 7:
        raise RuntimeError("Private operations status evidence is incomplete")
    operations_count = int(match.group(1))
    host = json.loads(
        run("host-cli", base + ["backend-php/bin/operations.php", "--action=host"])
    )
    if not host.get("php_83_or_newer") or host.get("public_release_ready") is not False:
        raise RuntimeError("Private CLI host probe evidence is incomplete")
    output = run(
        "cross-runtime",
        [
            sys.executable,
            "-m",
            "pytest",
            "backend-php/tests/test_cross_runtime.py",
            "backend-php/tests/test_spreadsheets.py",
            "backend-php/tests/test_exports.py",
            "-q",
            "-p",
            "no:cacheprovider",
        ],
    )
    match = re.search(r"(\d+) passed", output)
    if not match or int(match.group(1)) < 30 or re.search(r"\d+ skipped", output):
        raise RuntimeError("Cross-runtime test evidence is incomplete or skipped")
    cross_count = int(match.group(1))
    report = {
        "state": "local-php-foundation-passed",
        "native_php_tests": native_count,
        "catalog_sqlite_tests": catalog_count,
        "tags_sqlite_tests": tags_count,
        "media_sqlite_tests": media_count,
        "imports_sqlite_tests": imports_count,
        "templates_sqlite_tests": templates_count,
        "users_sqlite_tests": users_count,
        "marketing_sqlite_tests": marketing_count,
        "branches_sqlite_tests": branches_count,
        "publisher_sqlite_tests": publisher_count,
        "contacts_sqlite_tests": contacts_count,
        "analytics_sqlite_tests": analytics_count,
        "application_sqlite_tests": application_count,
        "configuration_sqlite_tests": configuration_count,
        "operations_sqlite_tests": operations_count,
        "cross_runtime_tests": cross_count,
        "auth_database": "isolated SQLite test double, NOT MySQL integration",
        "mysql_tested": False,
        "production_ready": False,
        "host_changed": False,
        "source_fingerprint": fingerprint,
        "stages": stages,
    }
    if source_fingerprint() != fingerprint:
        raise RuntimeError("Executable PHP source changed during the gate")
    (evidence / "report.json").write_text(
        json.dumps(report, indent=2) + "\n", encoding="utf-8"
    )
    print(
        json.dumps(
            {key: value for key, value in report.items() if key != "stages"},
            ensure_ascii=False,
        )
    )
    print("Evidence: " + str(evidence))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        print(
            "LOCAL PHP FOUNDATION EXIT: 1 (" + type(error).__name__ + ")",
            file=sys.stderr,
        )
        sys.exit(1)
