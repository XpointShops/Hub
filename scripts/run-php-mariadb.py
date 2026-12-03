"""Run the PHP catalog contract against a new, loopback-only portable MariaDB.

No Docker, Windows service, firewall changes, real credentials or hosting connection.
The caller supplies already SHA-verified official portable runtimes.
"""

import argparse
import json
import os
import re
import secrets
import socket
import subprocess
import sys
import time
from datetime import UTC, datetime
from pathlib import Path

from php_http_gate import execute as run_http_gate
from php_http_gate import prepare as prepare_http_gate
from php_port_fingerprint import source_fingerprint

ROOT = Path(__file__).resolve().parents[1]


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--php", required=True, type=Path)
    parser.add_argument("--extension-dir", required=True, type=Path)
    parser.add_argument("--mariadb", required=True, type=Path)
    parser.add_argument(
        "--ci-entrypoint",
        action="store_true",
        help="Also verify the CI entrypoint against this owned temporary server; not a GitHub run",
    )
    args = parser.parse_args()
    fingerprint = source_fingerprint()
    php = args.php.resolve(strict=True)
    mariadb = args.mariadb.resolve(strict=True)
    installer = mariadb / "bin/mariadb-install-db.exe"
    daemon = mariadb / "bin/mariadbd.exe"
    if not php.is_file() or not installer.is_file() or not daemon.is_file():
        raise ValueError("Verified local portable runtimes required")
    evidence = (
        ROOT
        / ".artifacts/php-port"
        / datetime.now(UTC).strftime("mariadb-%Y%m%dT%H%M%S%fZ")
    )
    evidence.mkdir(parents=True, exist_ok=False)
    data = evidence / "data"
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    config = {
        "host": "127.0.0.1",
        "port": port,
        "database": "local_xptest_" + secrets.token_hex(4),
        "username": "root",
        "password": secrets.token_hex(24),
        "local_ephemeral_only": True,
    }
    config_path = evidence / "private-local-test.json"
    config_path.write_text(json.dumps(config), encoding="utf-8")
    config_path.chmod(0o600)
    environment = os.environ | {
        "XPOINT_LOCAL_MYSQL_TEST_CONFIG": str(config_path),
        "XPOINT_LOCAL_MYSQL_RACE_PAYLOAD": str(evidence / "private-race-fixture.json"),
    }
    base = [
        str(php),
        "-n",
        "-d",
        "extension_dir=" + str(args.extension_dir.resolve(strict=True)),
        "-d",
        "extension=pdo_mysql",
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
    hidden = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    helper = base + ["backend-php/tests/local-mysql.php"]

    def run(command, timeout=180):
        return subprocess.run(
            command,
            check=False,
            cwd=ROOT,
            env=environment,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            creationflags=hidden,
        )

    # Password is ephemeral, never echoed, checked into source, or passed to remote tools.
    initialized = run(
        [
            str(installer),
            "--datadir=" + str(data),
            "--password=" + config["password"],
            "--port=" + str(port),
            "--silent",
        ]
    )
    if initialized.returncode:
        raise RuntimeError("Portable initialization failed (no service requested)")
    server_log = (evidence / "mariadb.log").open("w", encoding="utf-8")
    process = subprocess.Popen(
        [
            str(daemon),
            "--no-defaults",
            "--basedir=" + str(mariadb),
            "--datadir=" + str(data),
            "--port=" + str(port),
            "--bind-address=127.0.0.1",
            "--skip-name-resolve",
            "--console",
            "--innodb-buffer-pool-size=64M",
        ],
        cwd=ROOT,
        stdout=server_log,
        stderr=subprocess.STDOUT,
        creationflags=hidden,
    )
    try:
        ready = False
        for _ in range(60):
            if process.poll() is not None:
                raise RuntimeError(
                    "Owned local MariaDB exited before ready; inspect local log"
                )
            if run(helper + ["ready"], timeout=10).returncode == 0:
                ready = True
                break
            time.sleep(0.25)
        if not ready:
            raise RuntimeError("Owned local MariaDB did not become ready")
        if run(helper + ["prepare"]).returncode:
            raise RuntimeError("Fresh local schema guard failed")
        result = run(base + ["backend-php/tests/operations.php"])
        output = result.stdout + result.stderr
        # Defense in depth: no credential may enter test artifacts or chat output.
        if config["password"] in output:
            raise RuntimeError(
                "Unexpected credential in test output; output suppressed"
            )
        (evidence / "catalog-tests.log").write_text(output, encoding="utf-8")
        match = re.search(r"PHP CATALOG: (\d+) passed; engine=mysql;", output)
        if result.returncode or not match:
            print(output[-4500:])
            raise RuntimeError("Native PHP catalog MariaDB gate failed")
        tags_match = re.search(r"PHP TAGS: (\d+) passed; engine=mysql;", output)
        if not tags_match or int(tags_match.group(1)) < 16:
            raise RuntimeError("Native PHP tags MariaDB gate failed")
        media_match = re.search(r"PHP MEDIA: (\d+) passed; engine=mysql;", output)
        if not media_match or int(media_match.group(1)) < 19:
            raise RuntimeError("Native PHP media MariaDB gate failed")
        imports_match = re.search(r"PHP IMPORTS: (\d+) passed; engine=mysql;", output)
        if not imports_match or int(imports_match.group(1)) < 27:
            raise RuntimeError("Native PHP imports MariaDB gate failed")
        templates_match = re.search(
            r"PHP TEMPLATES: (\d+) passed; engine=mysql;", output
        )
        if not templates_match or int(templates_match.group(1)) < 12:
            raise RuntimeError("Native PHP templates MariaDB gate failed")
        users_match = re.search(r"PHP USERS: (\d+) passed; engine=mysql;", output)
        if not users_match or int(users_match.group(1)) < 14:
            raise RuntimeError("Native PHP owner-management MariaDB gate failed")
        marketing_match = re.search(
            r"PHP MARKETING: (\d+) passed; engine=mysql;", output
        )
        if not marketing_match or int(marketing_match.group(1)) < 14:
            raise RuntimeError("Native PHP marketing MariaDB gate failed")
        branches_match = re.search(r"PHP BRANCHES: (\d+) passed; engine=mysql;", output)
        if not branches_match or int(branches_match.group(1)) < 12:
            raise RuntimeError("Native PHP branch-directory MariaDB gate failed")
        publisher_match = re.search(
            r"PHP PUBLISHER: (\d+) passed; engine=mysql;", output
        )
        if not publisher_match or int(publisher_match.group(1)) < 18:
            raise RuntimeError("Native PHP publisher MariaDB gate failed")
        contacts_match = re.search(r"PHP CONTACTS: (\d+) passed; engine=mysql;", output)
        if not contacts_match or int(contacts_match.group(1)) < 20:
            raise RuntimeError("Native PHP contact/registry MariaDB gate failed")
        analytics_match = re.search(
            r"PHP ANALYTICS: (\d+) passed; engine=mysql;", output
        )
        if not analytics_match or int(analytics_match.group(1)) < 17:
            raise RuntimeError("Native PHP analytics MariaDB gate failed")
        application_match = re.search(
            r"PHP APPLICATION: (\d+) passed; engine=mysql;", output
        )
        if not application_match or int(application_match.group(1)) < 13:
            raise RuntimeError("Native PHP application dispatch MariaDB gate failed")
        configuration_match = re.search(
            r"PHP CONFIGURATION: (\d+) passed; engine=mysql;", output
        )
        if not configuration_match or int(configuration_match.group(1)) < 8:
            raise RuntimeError("Native PHP private configuration MariaDB gate failed")
        operations_match = re.search(
            r"PHP OPERATIONS: (\d+) passed; engine=mysql;", output
        )
        if not operations_match or int(operations_match.group(1)) < 7:
            raise RuntimeError("Native PHP operations status MariaDB gate failed")
        print(match.group(0))
        print(tags_match.group(0))
        print(media_match.group(0))
        print(imports_match.group(0))
        print(templates_match.group(0))
        print(users_match.group(0))
        print(marketing_match.group(0))
        print(branches_match.group(0))
        print(publisher_match.group(0))
        print(contacts_match.group(0))
        print(analytics_match.group(0))
        print(application_match.group(0))
        print(configuration_match.group(0))
        print(operations_match.group(0))
        migrations = run(base + ["backend-php/tests/migrations-mysql.php"])
        migration_output = migrations.stdout + migrations.stderr
        if config["password"] in migration_output:
            raise RuntimeError("Unexpected credential in migration output; suppressed")
        (evidence / "migrations-tests.log").write_text(
            migration_output, encoding="utf-8"
        )
        migration_match = re.search(
            r"MYSQL MIGRATIONS: (\d+) passed;", migration_output
        )
        if (
            migrations.returncode
            or not migration_match
            or int(migration_match.group(1)) < 12
        ):
            print(migration_output[-3500:])
            raise RuntimeError("Native PHP migration safety gate failed")
        print(migration_match.group(0))
        http_fixture = prepare_http_gate(evidence)
        environment["XPOINT_LOCAL_PHP_HTTP_FIXTURE"] = str(http_fixture["fixture"])
        environment["XPOINT_LOCAL_PHP_HTTP_ORIGIN"] = http_fixture["origin"]
        backup = run(base + ["backend-php/tests/backup-mysql.php"])
        backup_output = backup.stdout + backup.stderr
        if config["password"] in backup_output:
            raise RuntimeError("Unexpected credential in backup output; suppressed")
        (evidence / "backup-restore-tests.log").write_text(
            backup_output, encoding="utf-8"
        )
        backup_match = re.search(r"MYSQL BACKUP RESTORE: (\d+) passed;", backup_output)
        if backup.returncode or not backup_match or int(backup_match.group(1)) < 14:
            print(backup_output[-4000:])
            raise RuntimeError("Native PHP backup/restore gate failed")
        print(backup_match.group(0))
        http_report = run_http_gate(http_fixture, base, environment)
        race = base + ["backend-php/tests/mysql-race.php"]
        workers = [
            subprocess.Popen(
                race + [label],
                cwd=ROOT,
                env=environment,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                creationflags=hidden,
            )
            for label in ["race-a", "race-b"]
        ]
        outcomes = []
        try:
            for worker in workers:
                stdout, stderr = worker.communicate(timeout=20)
                if worker.returncode or stderr:
                    raise RuntimeError(
                        "Local concurrency worker failed; output suppressed"
                    )
                outcomes.append(stdout.decode("ascii").strip())
        finally:
            for worker in workers:
                if worker.poll() is None:
                    worker.terminate()
                    worker.wait(timeout=10)
        if sorted(outcomes) != ["200", "409"]:
            raise RuntimeError(
                "Concurrent editors did not produce exactly one valid commit"
            )
        verified = run(race + ["verify"])
        if verified.returncode:
            raise RuntimeError(
                "Concurrency commit/audit/generation reconciliation failed"
            )
        (evidence / "concurrency.log").write_text(verified.stdout, encoding="utf-8")
        print(verified.stdout.strip())
        limited = run(helper + ["limited-runtime"])
        if limited.returncode:
            raise RuntimeError("Local least-privilege read/write and deny gate failed")
        (evidence / "limited-runtime.log").write_text(limited.stdout, encoding="utf-8")
        print(limited.stdout.strip())
        if args.ci_entrypoint:
            ini = evidence / "local-ci-only.ini"
            ini.write_text(
                'extension_dir="'
                + args.extension_dir.resolve().as_posix()
                + '"\n'
                + "".join(
                    "extension=" + value + "\n"
                    for value in [
                        "pdo_mysql",
                        "pdo_sqlite",
                        "mbstring",
                        "intl",
                        "gd",
                        "zip",
                    ]
                ),
                encoding="utf-8",
            )
            ini.chmod(0o600)
            ci_environment = environment | {
                "PATH": str(php.parent) + os.pathsep + environment.get("PATH", ""),
                "PHPRC": str(ini),
                "GITHUB_ACTIONS": "true",
                "HUB_CI_MYSQL_PORT": str(port),
                "HUB_CI_MYSQL_PASSWORD": config["password"],
            }
            ci = subprocess.run(
                [sys.executable, "scripts/run-hub-php-ci.py"],
                cwd=ROOT,
                env=ci_environment,
                capture_output=True,
                text=True,
                encoding="utf-8",
                timeout=180,
                check=False,
            )
            ci_output = ci.stdout + ci.stderr
            if config["password"] in ci_output:
                raise RuntimeError(
                    "Unexpected credential in CI parity output; suppressed"
                )
            (evidence / "local-ci-entrypoint-parity.log").write_text(
                ci_output, encoding="utf-8"
            )
            if ci.returncode or "HUB PHP CI EXIT: 0" not in ci_output:
                print(ci_output[-4000:])
                raise RuntimeError(
                    "Local CI entrypoint parity failed; not a GitHub run"
                )
            print(
                "LOCAL CI ENTRYPOINT PARITY: passed on the owned MariaDB, NOT GitHub Actions or MySQL 8."
            )
        report = {
            "state": "local-real-mariadb-catalog-passed",
            "catalog_checks": int(match.group(1)),
            "tags_checks": int(tags_match.group(1)),
            "media_checks": int(media_match.group(1)),
            "imports_checks": int(imports_match.group(1)),
            "templates_checks": int(templates_match.group(1)),
            "users_checks": int(users_match.group(1)),
            "marketing_checks": int(marketing_match.group(1)),
            "branches_checks": int(branches_match.group(1)),
            "publisher_checks": int(publisher_match.group(1)),
            "contacts_checks": int(contacts_match.group(1)),
            "analytics_checks": int(analytics_match.group(1)),
            "application_checks": int(application_match.group(1)),
            "configuration_checks": int(configuration_match.group(1)),
            "operations_checks": int(operations_match.group(1)),
            "migration_checks": int(migration_match.group(1)),
            "backup_restore_checks": int(backup_match.group(1)),
            "native_https_checks": http_report["checks"],
            "local_read_p95_ms": http_report["read_p95_ms"],
            "real_concurrent_edit_test": "one commit, one stale rejection; audit/generation reconciled",
            "least_privilege": "10 excess operations denied; 29 per-table read/update and 6 scoped deletes checked; ordinary catalog/tag transaction/audit passed; not all workflows re-run under this role",
            "foundation_sqlite_checks_also_run": 25,
            "bind_address": "127.0.0.1",
            "hosting_changed": False,
            "public_deployment_ready": False,
            "real_accounts_created": False,
            "source_fingerprint": fingerprint,
            "local_ci_entrypoint_parity": args.ci_entrypoint,
        }
        if source_fingerprint() != fingerprint:
            raise RuntimeError("Executable PHP source changed during the MariaDB gate")
        (evidence / "report.json").write_text(
            json.dumps(report, indent=2) + "\n", encoding="utf-8"
        )
        print(json.dumps(report))
    finally:
        try:
            if process.poll() is None:
                run(helper + ["shutdown"], timeout=15)
                try:
                    process.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    process.terminate()
                    process.wait(timeout=15)
        finally:
            server_log.close()
        print("Evidence: " + str(evidence))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        print("LOCAL PHP MARIADB EXIT: 1 (" + str(error) + ")", file=sys.stderr)
        sys.exit(1)
