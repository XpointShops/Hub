"""Run Hub's PHP checks against a disposable loopback CI database, never a hosting DB."""

import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main():
    if os.environ.get("GITHUB_ACTIONS") != "true":
        raise RuntimeError("Disposable CI or explicitly owned local harness required")
    port = os.environ.get("HUB_CI_MYSQL_PORT", "")
    password = os.environ.get("HUB_CI_MYSQL_PASSWORD", "")
    if not port.isdecimal() or not 1024 <= int(port) <= 65535 or not password:
        raise RuntimeError("Isolated CI database settings missing")
    php = shutil.which("php")
    if not php:
        raise RuntimeError("Native PHP CLI required")
    directory = Path(tempfile.mkdtemp(prefix="hub-php-ci-"))
    directory.chmod(0o700)
    config = directory / "database.json"
    config.write_text(
        json.dumps(
            {
                "host": "127.0.0.1",
                "port": int(port),
                "database": "local_xptest_" + secrets.token_hex(4),
                "username": "root",
                "password": password,
                "local_ephemeral_only": True,
            }
        ),
        encoding="utf-8",
    )
    config.chmod(0o600)
    environment = os.environ | {
        "XPOINT_LOCAL_MYSQL_TEST_CONFIG": str(config),
        "XPOINT_LOCAL_MYSQL_RACE_PAYLOAD": str(directory / "race.json"),
        "XPOINT_PHP_EXECUTABLE": php,
        "PYTHONUTF8": "1",
    }
    environment.pop("XPOINT_LOCAL_PHP_HTTP_FIXTURE", None)
    results = {}

    def run(label, script, arguments=(), marker=None):
        completed = subprocess.run(
            [php, str(ROOT / "backend-php/tests" / script), *arguments],
            cwd=ROOT,
            env=environment,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=180,
            check=False,
        )
        output = completed.stdout + completed.stderr
        if password in output:
            raise RuntimeError("Unexpected credential output suppressed")
        if completed.returncode:
            print(output[-5000:])
            raise RuntimeError(label + " failed")
        if marker and marker not in output:
            raise RuntimeError(label + " evidence missing")
        results[label] = "passed"
        print(label + ": passed")
        return output

    run(
        "fresh-test-schema",
        "local-mysql.php",
        ["prepare"],
        "Empty local test schema created",
    )
    output = run(
        "native-php-domain", "operations.php", marker="PHP OPERATIONS: 7 passed;"
    )
    if "PHP APPLICATION: 18 passed; engine=mysql;" not in output:
        raise RuntimeError("Split-origin authorization tests did not run")
    run(
        "real-migrations", "migrations-mysql.php", marker="MYSQL MIGRATIONS: 12 passed;"
    )
    run(
        "real-backup-restore",
        "backup-mysql.php",
        marker="MYSQL BACKUP RESTORE: 18 passed;",
    )
    run(
        "least-privilege",
        "local-mysql.php",
        ["limited-runtime"],
        "MYSQL LEAST PRIVILEGE: 10 excess operations denied;",
    )
    destination = ROOT / ".artifacts/hub-ci"
    destination.mkdir(parents=True, exist_ok=True)
    report = {
        "state": "hub-php-ci-passed",
        "stages": results,
        "synthetic_only": True,
        "host_changed": False,
        "native_checks": sum(
            int(x) for x in re.findall(r"PHP [A-Z ]+: (\d+) passed;", output)
        ),
    }
    (destination / "summary.json").write_text(
        json.dumps(report, indent=2) + "\n", encoding="utf-8"
    )
    print("HUB PHP CI EXIT: 0")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        print("HUB PHP CI EXIT: 1 (" + str(error) + ")", file=sys.stderr)
        sys.exit(1)
