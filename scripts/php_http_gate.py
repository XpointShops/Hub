"""Real loopback HTTPS -> native PHP SAPI -> ephemeral MariaDB. No hosting connection."""

import http.client
import io
import json
import shutil
import socket
import ssl
import subprocess
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import httpx
from openpyxl import load_workbook
from php_port_fingerprint import ROOT
from PIL import Image


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def prepare(evidence: Path):
    folder = evidence / "https-http-gate"
    public = folder / "host/public_html"
    private = folder / "host/xpoint-private"
    public.mkdir(parents=True, mode=0o700)
    private.mkdir(mode=0o700)
    for source in ("catalog-v2/dist", "admin-v2/dist"):
        if not (ROOT / source / "index.html").is_file():
            raise RuntimeError("Build catalog/admin before the real HTTP gate")
    shutil.copytree(ROOT / "catalog-v2/dist", public, dirs_exist_ok=True)
    shutil.copytree(ROOT / "admin-v2/dist", public / "admin")
    shutil.copytree(
        ROOT / "backend-php/hosting/public_html", public, dirs_exist_ok=True
    )
    (private / "app").mkdir(mode=0o700)
    for name in ("src", "bin", "migrations", "resources"):
        shutil.copytree(ROOT / "backend-php" / name, private / "app" / name)
    shutil.copyfile(ROOT / "backend-php/bootstrap.php", private / "app/bootstrap.php")
    for file in private.rglob("*"):
        file.chmod(0o700 if file.is_dir() else 0o600)
    port = free_port()
    return {
        "folder": folder,
        # Match the IPv4-only listener: do not benchmark Windows' ::1 fallback delay.
        # The isolated certificate includes the exact IP SAN; verification stays enabled.
        "origin": f"https://127.0.0.1:{port}",
        "port": port,
        "fixture": folder / "private-http-fixture.json",
        "public": public,
    }


def execute(prepared, php_base, environment):
    folder, origin = prepared["folder"], prepared["origin"]
    fixture = json.loads(prepared["fixture"].read_text(encoding="utf-8"))
    if fixture["origin"] != origin or not origin.startswith("https://127.0.0.1:"):
        raise RuntimeError("HTTP fixture origin is not isolated localhost")
    pages_origin = "https://jitxpoint-hub.github.io"
    app_config_path = Path(fixture["private_root"]) / "application.json"
    split_config = json.loads(app_config_path.read_text(encoding="utf-8"))
    split_config["application"]["public_origins"] = [pages_origin]
    app_config_path.write_text(json.dumps(split_config), encoding="utf-8")
    powershell = shutil.which("pwsh")
    if not powershell:
        raise RuntimeError(
            "Local .NET certificate generator required; no SSL verification bypass"
        )
    tls = folder / "tls"
    tls.mkdir(mode=0o700)
    certificate = subprocess.run(
        [
            powershell,
            "-NoProfile",
            "-File",
            str(ROOT / "scripts/create-php-test-tls.ps1"),
            "-OutputDirectory",
            str(tls),
        ],
        capture_output=True,
        timeout=30,
        check=False,
    )
    if certificate.returncode:
        raise RuntimeError("Isolated local certificate creation failed")
    for file in tls.iterdir():
        file.chmod(0o600)
    trusted = ssl.create_default_context(cafile=str(tls / "localhost.crt"))
    server_tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    server_tls.load_cert_chain(tls / "localhost.crt", tls / "localhost.key")
    backend_port = free_port()
    log = (folder / "native-php-http.log").open("wb")
    command = php_base + [
        "-d",
        "upload_max_filesize=10M",
        "-d",
        "post_max_size=12M",
        "-S",
        f"127.0.0.1:{backend_port}",
        "-t",
        str(prepared["public"]),
        str(ROOT / "backend-php/tests/http-router.php"),
    ]
    process = subprocess.Popen(
        command,
        cwd=ROOT,
        env=environment,
        stdout=log,
        stderr=log,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )

    class Gateway(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def forward(self):
            length = int(self.headers.get("Content-Length", "0"))
            if length > 12582912:
                self.send_error(413)
                return
            data = self.rfile.read(length) if length else None
            headers = {
                k: v
                for k, v in self.headers.items()
                if k.lower()
                not in {"connection", "transfer-encoding", "proxy-authorization"}
            }
            upstream = http.client.HTTPConnection("127.0.0.1", backend_port, timeout=20)
            try:
                upstream.request(self.command, self.path, body=data, headers=headers)
                response = upstream.getresponse()
                content = response.read()
                self.send_response(response.status)
                for key, value in response.getheaders():
                    if key.lower() not in {
                        "connection",
                        "transfer-encoding",
                        "server",
                        "date",
                    }:
                        self.send_header(key, value)
                self.send_header("Connection", "close")
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(content)
            finally:
                upstream.close()

        do_GET = do_POST = do_PATCH = do_PUT = do_HEAD = do_OPTIONS = forward

    gateway = None
    thread = None
    checks = []

    def check(condition, label):
        if not condition:
            raise RuntimeError("Real PHP HTTP gate: " + label)
        checks.append(label)

    try:
        ready = False
        for _ in range(60):
            if process.poll() is not None:
                raise RuntimeError(
                    "Owned PHP HTTP process stopped; inspect private log"
                )
            try:
                with socket.create_connection(("127.0.0.1", backend_port), timeout=0.1):
                    ready = True
                    break
            except OSError:
                time.sleep(0.1)
        if not ready:
            raise RuntimeError("Owned loopback PHP did not become ready")

        class GatewayServer(ThreadingHTTPServer):
            request_queue_size = 64

        gateway = GatewayServer(("127.0.0.1", prepared["port"]), Gateway)
        gateway.socket = server_tls.wrap_socket(gateway.socket, server_side=True)
        thread = threading.Thread(target=gateway.serve_forever, daemon=True)
        thread.start()
        with httpx.Client(
            base_url=origin, verify=trusted, trust_env=False, timeout=20
        ) as client:
            check(
                client.get("/api/v1/health/ready").status_code == 200,
                "verified-local-TLS-and-real-database-readiness",
            )
            check(
                client.get("/api/v1/admin/products").status_code == 401,
                "anonymous-private-products-denied",
            )
            check(
                client.get("/xpoint-private/application.json").status_code == 404
                and client.get("/xpoint-private/operations.json").status_code == 404,
                "private-runtime-and-operation-configs-not-served",
            )
            check(
                client.get(
                    "/api/v1/health/live", headers={"Host": "evil.invalid"}
                ).status_code
                == 421,
                "host-header-poisoning-denied",
            )
            login = {"username": fixture["username"], "password": fixture["password"]}
            check(
                client.post("/api/v1/auth/login", json=login).status_code == 403,
                "login-requires-exact-origin",
            )
            headers = {"Origin": origin}
            response = client.post("/api/v1/auth/login", json=login, headers=headers)
            check(
                response.status_code == 200
                and all(
                    word in response.headers.get("set-cookie", "").lower()
                    for word in (
                        "secure",
                        "httponly",
                        "samesite=strict",
                        "path=/api/v1",
                    )
                ),
                "real-login-secure-cookie-contract",
            )
            session = client.get("/api/v1/auth/me").json()
            check(
                session["is_owner"] is True and isinstance(session["csrf_token"], str),
                "owner-session-json-contract",
            )
            headers["X-CSRF-Token"] = session["csrf_token"]
            public_response = client.get(
                "/api/v1/catalog/current", headers={"Origin": pages_origin}
            )
            check(
                public_response.status_code == 200
                and public_response.headers.get("access-control-allow-origin")
                == pages_origin,
                "split-pages-exact-origin-reads-public-snapshot",
            )
            private_response = client.get(
                "/api/v1/admin/products", headers={"Origin": pages_origin}
            )
            check(
                private_response.status_code == 403
                and "access-control-allow-origin" not in private_response.headers,
                "split-pages-origin-cannot-use-owner-cookie-on-admin",
            )
            preflight = {
                "Origin": pages_origin,
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "Content-Type",
            }
            check(
                client.options(
                    "/api/v1/contact-requests", headers=preflight
                ).status_code
                == 204
                and client.options("/api/v1/auth/login", headers=preflight).status_code
                == 403,
                "split-public-post-preflight-does-not-open-login",
            )
            check(
                client.get("/api/v1/admin/products").status_code == 200,
                "authenticated-product-list",
            )
            check(
                client.post(
                    "/api/v1/admin/products",
                    json={"sku": "http-denied", "name": "test"},
                    headers={"Origin": origin},
                ).status_code
                == 403,
                "missing-csrf-cannot-create-product",
            )
            product = client.post(
                "/api/v1/admin/products",
                json={
                    "sku": "http-hidden-001",
                    "name": "محصول ساختگی HTTP",
                    "category_id": fixture["category_id"],
                },
                headers=headers,
            )
            check(
                product.status_code == 201
                and product.json()["is_draft"] is True
                and product.json()["public_visible"] is False,
                "real-product-create-is-hidden-and-preserves-category",
            )
            pid = product.json()["id"]
            # A real multipart upload passes PHP's is_uploaded_file boundary, not a forged descriptor.
            image_stream = io.BytesIO()
            with Image.new("RGB", (24, 16), (90, 60, 120)) as pixels:
                pixels.save(image_stream, "PNG")
            png = image_stream.getvalue()
            image = client.post(
                "/api/v1/admin/media/images",
                files={"file": ("synthetic.png", png, "image/png")},
                headers=headers,
            )
            check(
                image.status_code == 200
                and image.json()["content_type"] == "image/webp",
                "real-sapi-multipart-image-reencoded-to-webp",
            )
            gallery = client.get(f"/api/v1/admin/products/{pid}/images").json()
            linked = client.patch(
                f"/api/v1/admin/products/{pid}/images",
                json={
                    "confirmed": True,
                    "expected_revision": gallery["revision"],
                    "items": [{"media_id": image.json()["id"], "role": "primary"}],
                },
                headers=headers,
            )
            check(
                linked.status_code == 200
                and linked.json()["items"][0]["id"] == image.json()["id"],
                "real-image-gallery-cas",
            )
            files = {
                "file": (
                    "synthetic.csv",
                    b"sku,name\nhttp-import-001,HTTP import fixture\n",
                    "text/csv",
                )
            }
            inspect = client.post(
                "/api/v1/admin/imports/inspect", files=files, headers=headers
            )
            check(inspect.status_code == 200, "real-excel-inspection-upload")
            preview = client.post(
                "/api/v1/admin/imports/preview",
                files=files,
                data={
                    "options": json.dumps(
                        {"mode": "add", "mapping": {"sku": "sku", "name": "name"}}
                    )
                },
                headers=headers,
            )
            check(
                preview.status_code == 201 and preview.json()["can_apply"] is True,
                "real-import-frozen-preview",
            )
            batch = preview.json()["batch"]
            applied = client.post(
                f"/api/v1/admin/imports/{batch['id']}/apply",
                json={
                    "confirmed": True,
                    "preview_digest": batch["summary_json"]["preview_digest"],
                },
                headers=headers,
            )
            check(applied.status_code == 200, "real-import-transaction-applied")
            source = client.get(f"/api/v1/admin/imports/{batch['id']}/source")
            check(
                source.status_code == 200
                and '.csv"' in source.headers.get("content-disposition", ""),
                "original-import-download-extension",
            )
            check(
                client.post(
                    f"/api/v1/admin/imports/{batch['id']}/rollback",
                    json={"confirmed": True},
                    headers=headers,
                ).status_code
                == 200,
                "real-import-archival-rollback",
            )
            current = client.get("/api/v1/catalog/current").json()
            request = {
                "request_id": str(uuid.uuid4()),
                "product_id": fixture["product_id"],
                "snapshot_version": current["version"],
                "phone": "09120000001",
                "full_name": "مشتری ساختگی HTTP",
                "consent": True,
                "save_customer": True,
            }
            callback = client.post(
                "/api/v1/contact-requests",
                json=request,
                headers={"Origin": pages_origin},
            )
            check(
                callback.status_code == 202
                and set(callback.json()) == {"received", "reference"},
                "real-consented-callback-no-pii-receipt",
            )
            check(
                client.post(
                    "/api/v1/contact-requests",
                    json=request,
                    headers={"Origin": pages_origin},
                ).json()
                == callback.json(),
                "callback-idempotency-over-http",
            )
            customers = client.get("/api/v1/admin/customers")
            check(
                customers.status_code == 200 and customers.json()["total"] == 2,
                "private-customer-registry-includes-consented-contact",
            )
            workbook = client.post(
                "/api/v1/admin/customers/export.xlsx",
                json={"confirmed": True},
                headers=headers,
            )
            check(
                workbook.status_code == 200
                and "09120000001"
                in {
                    cell.value
                    for row in load_workbook(io.BytesIO(workbook.content)).active
                    for cell in row
                },
                "real-http-xlsx-opens-with-phone-as-text",
            )
            events = {
                "visit_id": str(uuid.uuid4()),
                "snapshot_version": current["version"],
                "context": {"device": "mobile"},
                "events": [
                    {"id": str(uuid.uuid4()), "name": "page_view"},
                    {
                        "id": str(uuid.uuid4()),
                        "name": "product_view",
                        "product_id": fixture["product_id"],
                    },
                ],
            }
            check(
                client.post(
                    "/api/v1/analytics/events",
                    json=events,
                    headers={"Origin": pages_origin},
                ).status_code
                == 202
                and client.get("/api/v1/admin/analytics").json()["product_views"] >= 1,
                "real-event-to-aggregate-report",
            )
            held = client.get("/api/v1/admin/video-uploads/config")
            check(
                held.status_code == 200 and held.json()["on_hold"] is True,
                "owner-video-hold-is-explicit-over-http",
            )
            prepared_snapshot = client.post(
                "/api/v1/admin/snapshots/prepare",
                json={"confirmed": True},
                headers=headers,
            )
            check(prepared_snapshot.status_code == 201, "real-snapshot-preparation")
            version = prepared_snapshot.json()["version"]
            check(
                client.get(f"/api/v1/catalog/versions/{version}/data.json").status_code
                == 404
                and client.get(f"/api/v1/admin/snapshots/{version}/preview").status_code
                == 200,
                "prepared-snapshot-private-preview-only",
            )
            activated = client.post(
                f"/api/v1/admin/snapshots/{version}/activate",
                json={
                    "expected_current_revision": current["revision"],
                    "confirmed": True,
                },
                headers=headers,
            )
            check(
                activated.status_code == 200
                and client.get("/api/v1/catalog/current").json()["version"] == version,
                "authorized-atomic-public-pointer-over-http",
            )
            config_path = Path(fixture["private_root"]) / "application.json"
            original_config = config_path.read_bytes()
            try:
                bad = json.loads(original_config)
                bad["application"]["database"]["password"] = (
                    "synthetic-deliberately-wrong-password"
                )
                config_path.write_text(json.dumps(bad), encoding="utf-8")
                check(
                    client.get("/api/v1/catalog/current").status_code == 200
                    and client.get("/api/v1/admin/products").status_code == 503,
                    "published-catalog-survives-management-db-outage",
                )
            finally:
                config_path.write_bytes(original_config)
            active = client.get("/api/v1/catalog/current").json()
            rollback = client.post(
                "/api/v1/admin/snapshots/rollback",
                json={
                    "confirmed": True,
                    "expected_current_revision": active["revision"],
                },
                headers=headers,
            )
            check(
                rollback.status_code == 200
                and client.get("/api/v1/catalog/current").json()["version"]
                == current["version"],
                "real-last-healthy-pointer-rollback",
            )
            private_root = Path(fixture["private_root"])
            backup = subprocess.run(
                php_base
                + [
                    str(private_root / "app/bin/operations.php"),
                    "--action=backup",
                    "--config=" + str(private_root / "operations.json"),
                    "--public-root=" + str(prepared["public"].resolve()),
                    "--confirm=CREATE-PRIVATE-BACKUP",
                ],
                capture_output=True,
                timeout=60,
                env=environment,
                check=False,
            )
            (folder / "private-cli-backup.log").write_bytes(
                backup.stdout + backup.stderr
            )
            check(
                backup.returncode == 0
                and json.loads(backup.stdout)["verified"] is True,
                "real-cli-backup-of-http-written-data",
            )
            operations = client.get("/api/v1/admin/system/status")
            check(
                operations.status_code == 200
                and operations.json()["schema_revision"] == "0011"
                and operations.json()["recovery"]["state"] == "reported"
                and operations.json()["recovery"]["backup"]["operation"] == "backup",
                "owner-dashboard-reads-cli-backup-receipt-and-real-schema",
            )
            check(
                client.post("/api/v1/auth/logout", headers=headers).status_code == 204
                and client.get("/api/v1/auth/me").status_code == 401,
                "real-session-logout-revocation",
            )
        with httpx.Client(verify=True, trust_env=False, timeout=5) as untrusted:
            rejected_tls = False
            try:
                untrusted.get(origin + "/api/v1/health/live")
            except httpx.ConnectError:
                rejected_tls = True
            check(rejected_tls, "untrusted-test-certificate-is-not-implicitly-trusted")

        def read_sample(_):
            started = time.monotonic()
            with httpx.Client(verify=trusted, trust_env=False, timeout=8) as client:
                response = client.get(origin + "/api/v1/catalog/current")
                if response.status_code != 200:
                    raise RuntimeError("Private local read benchmark returned an error")
            return (time.monotonic() - started) * 1000

        with ThreadPoolExecutor(max_workers=8) as pool:
            latency = sorted(pool.map(read_sample, range(60)))
        p95 = latency[int(len(latency) * 0.95) - 1]
        (folder / "read-load.json").write_text(
            json.dumps(
                {
                    "samples": 60,
                    "concurrency": 8,
                    "p95_ms": round(p95, 2),
                    "min_ms": round(latency[0], 2),
                    "max_ms": round(latency[-1], 2),
                    "errors": 0,
                    "gateway_backlog": 64,
                },
                indent=2,
            )
            + "\n",
            encoding="utf-8",
        )
        check(p95 < 2000, f"bounded-local-read-load-zero-errors-p95-{p95:.2f}ms")
        report = {
            "state": "local-native-php-https-passed",
            "checks": len(checks),
            "checked": checks,
            "requests_in_read_sample": 60,
            "concurrency": 8,
            "read_p95_ms": round(p95, 2),
            "client_tls_verified": True,
            "system_trust_changed": False,
            "server": "native PHP SAPI behind loopback test TLS gateway, NOT Apache/cPanel",
            "synthetic_accounts_and_data_only": True,
            "host_changed": False,
        }
        (folder / "report.json").write_text(
            json.dumps(report, indent=2) + "\n", encoding="utf-8"
        )
        print(
            f"REAL PHP HTTPS: {len(checks)} passed; 60 reads / concurrency 8; p95={p95:.2f}ms; synthetic only."
        )
        return report
    finally:
        if gateway is not None:
            gateway.shutdown()
            gateway.server_close()
        if thread is not None:
            thread.join(timeout=5)
        if process.poll() is None:
            process.terminate()
            process.wait(timeout=10)
        log.close()
