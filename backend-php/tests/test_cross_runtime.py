"""Creates real Python snapshots; executes native PHP. Never imports production data or config."""

import base64
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
from app.schemas.publishing import PublicationPointer
from app.services.imports.normalization import normalize_text
from app.services.imports.preview import category_key, suggest_categories
from app.services.snapshot_store import SnapshotStore, canonical, digest


@pytest.fixture(scope="module")
def php():
    value = os.environ.get("XPOINT_PHP_EXECUTABLE")
    if not value:
        pytest.skip("Native PHP not configured; run the dedicated PHP foundation gate.")
    executable = Path(value).resolve(strict=True)
    assert executable.is_file()
    return executable


@pytest.mark.parametrize(
    "name",
    [
        "یخچال فریزر سفید",
        "يخچال آشپزخانه",
        "تلفن هوشمند",
        "سایر محصولات",
        "نام نامرتبط",
    ],
)
def test_category_suggestions_match_existing_python_without_applying(php, name):
    paths = [
        ("خانه", "آشپزخانه", "یخچال"),
        ("خانه", "آشپزخانه"),
        ("دیجیتال", "تلفن هوشمند"),
        ("خانه", "سایر محصولات"),
    ]
    command = [str(php), "-n"]
    if os.environ.get("XPOINT_PHP_EXTENSION_DIR"):
        command += ["-d", "extension_dir=" + os.environ["XPOINT_PHP_EXTENSION_DIR"]]
    command += [
        "-d",
        "extension=mbstring",
        "-d",
        "extension=intl",
        str(ROOT / "backend-php/tests/suggestions-bridge.php"),
    ]
    result = subprocess.run(
        command,
        input=json.dumps({"name": name, "paths": paths}),
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
        timeout=20,
    )
    assert not result.stderr
    assert json.loads(result.stdout) == [
        list(path) for path in suggest_categories(name, tuple(paths))
    ]


def identifier(number):
    return f"00000000-0000-0000-0000-{number:012d}"


@pytest.mark.parametrize(
    "value",
    [
        "يخچال-فريزر",
        "یخچال_فریزر",
        "ایکس\u200cویژن",
        "  A  B  ",
        "Straße",
        "Ｆｕｌｌｗｉｄｔｈ",
        "دسته ۱۲٣",
        "\u200fخانه\u202e",
    ],
)
def test_category_and_brand_identity_match_existing_python(php, value):
    command = [str(php), "-n"]
    extensions = os.environ.get("XPOINT_PHP_EXTENSION_DIR")
    if extensions:
        command += ["-d", "extension_dir=" + extensions]
    command += [
        "-d",
        "extension=mbstring",
        "-d",
        "extension=intl",
        str(ROOT / "backend-php/tests/normalization.php"),
    ]
    result = subprocess.run(
        command,
        input=json.dumps({"value": value}),
        text=True,
        encoding="utf-8",
        capture_output=True,
        check=True,
        timeout=20,
    )
    actual = json.loads(result.stdout)
    brand = normalize_text(value).replace("ي", "ی").replace("ك", "ک").casefold()
    assert actual == {
        "category": hashlib.sha256(category_key((value,))[0].encode()).hexdigest(),
        "brand": hashlib.sha256(brand.encode()).hexdigest(),
    }


@pytest.fixture
def published(tmp_path):
    private = tmp_path / "private"
    web = tmp_path / "public_html"
    private.mkdir(mode=0o700)
    web.mkdir(mode=0o700)
    store = SnapshotStore(private)
    product = {
        "id": identifier(1),
        "sku": "0001",
        "name": "کالای ساختگی",
        "brand_id": None,
        "brand_name": None,
        "category_id": identifier(3),
        "category_path": ["خانه", "یخچال"],
        "availability_status": "موجود",
        "price_rial": "9000000000000000011",
        "price_business_date": None,
        "description": None,
        "specifications": {},
        "tags": [],
        "images": [],
        "video": None,
    }
    categories = [
        {
            "id": identifier(2),
            "parent_id": None,
            "name": "خانه",
            "slug": "home",
            "level": 1,
            "sort_order": 0,
            "path": ["خانه"],
            "product_count": 1,
            "thumbnail": None,
        },
        {
            "id": identifier(3),
            "parent_id": identifier(2),
            "name": "یخچال",
            "slug": "fridge",
            "level": 2,
            "sort_order": 0,
            "path": ["خانه", "یخچال"],
            "product_count": 1,
            "thumbnail": None,
        },
    ]
    data = {
        "schema_version": 4,
        "brands": [],
        "categories": categories,
        "products": [product],
        "campaigns": [],
        "credit_partners": [
            {
                "id": identifier(4),
                "name": "همکار تست",
                "description": None,
                "image": None,
            }
        ],
    }
    body = canonical(data)
    version = "v1-" + digest(body)
    image = f"media/{identifier(5)}/main.webp"
    video = f"media/{identifier(6)}/main.mp4"
    store.create_version(
        version,
        {"data.json": body, image: b"synthetic-image", video: b"0123456789"},
        "a" * 64,
        1,
    )
    pointer = PublicationPointer(
        format_version=1,
        version=version,
        data_sha256=digest(body),
        product_count=1,
        activated_at="2026-12-02T00:00:00Z",
        revision="b" * 64,
    )
    store.activate(pointer)
    return {
        "root": private,
        "web": web,
        "store": store,
        "pointer": pointer,
        "body": body,
        "version": version,
        "image": image,
        "video": video,
    }


def request(php, published, path, method="GET", headers=None):
    value = {
        "root": str(published["root"]),
        "web_root": str(published["web"]),
        "path": path,
        "method": method,
        "headers": headers or {},
    }
    result = subprocess.run(
        [str(php), "-n", str(ROOT / "backend-php/tests/bridge.php")],
        input=json.dumps(value),
        text=True,
        capture_output=True,
        check=True,
        timeout=20,
    )
    response = json.loads(result.stdout)
    response["body"] = base64.b64decode(response["body64"])
    return response


def file_path(published, name="data.json", version=None):
    return f"/api/v1/catalog/versions/{version or published['version']}/{name}"


def test_python_published_current_matches_php_without_private_fields(php, published):
    value = request(php, published, "/api/v1/catalog/current")
    assert value["status"] == 200
    decoded = json.loads(value["body"])
    assert decoded == published["pointer"].model_dump(mode="json") | {
        "data_url": file_path(published)
    }
    assert value["headers"]["Cache-Control"] == "no-cache"
    assert "Set-Cookie" not in value["headers"]


def test_native_php_is_accepted_by_the_unchanged_public_js_client(php, published):
    result = subprocess.run(
        [
            "node",
            str(ROOT / "backend-php/tests/client-contract.mjs"),
            str(php),
            str(published["root"]),
            str(published["web"]),
        ],
        capture_output=True,
        text=True,
        timeout=30,
        check=True,
    )
    assert "Unchanged JS client accepted native PHP" in result.stdout


def test_data_bytes_and_checksum_remain_identical(php, published):
    value = request(php, published, file_path(published))
    assert value["body"] == published["body"]
    assert value["headers"]["ETag"] == '"' + digest(published["body"]) + '"'
    assert "immutable" in value["headers"]["Cache-Control"]


@pytest.mark.parametrize(
    "validator", ['W/"' + "b" * 64 + '"', '"other", "' + "b" * 64 + '"', "*"]
)
def test_current_etag_304(php, published, validator):
    value = request(
        php, published, "/api/v1/catalog/current", headers={"if-none-match": validator}
    )
    assert value["status"] == 304 and value["body"] == b""


def test_prepared_version_is_not_public(php, published):
    version = "v1-" + "f" * 64
    published["store"].create_version(
        version, {"data.json": canonical({"private": "never-public"})}, "e" * 64, 0
    )
    value = request(php, published, file_path(published, version=version))
    assert value["status"] == 404
    assert b"never-public" not in value["body"]


def test_last_previously_published_version_remains_public_after_rollback(
    php, published
):
    version = "v1-" + "c" * 64
    body = canonical(
        {
            "schema_version": 1,
            "products": [],
            "brands": [],
            "categories": [],
            "campaigns": [],
        }
    )
    published["store"].create_version(version, {"data.json": body}, "d" * 64, 0)
    published["store"].activate(
        PublicationPointer(
            version=version,
            data_sha256=digest(body),
            product_count=0,
            activated_at="2026-12-02T01:00:00Z",
            revision="e" * 64,
        )
    )
    published["store"].activate(published["pointer"])
    value = request(php, published, file_path(published, version=version))
    assert value["status"] == 200 and value["body"] == body


@pytest.mark.parametrize("variant", ["data", "image", "video"])
def test_tampered_payload_is_never_served(php, published, variant):
    name = {
        "data": "data.json",
        "image": published["image"],
        "video": published["video"],
    }[variant]
    target = published["root"] / "versions" / published["version"] / name
    target.write_bytes(b"tampered")
    value = request(php, published, file_path(published, name))
    assert value["status"] == 503 and b"tampered" not in value["body"]


@pytest.mark.parametrize(
    "path",
    [
        "../current.json",
        "%2e%2e/current.json",
        "data.json/../../secret",
        "media/no-id/main.webp",
        "manifest.json",
        "activated.json",
    ],
)
def test_path_and_private_metadata_access_are_rejected(php, published, path):
    assert request(php, published, file_path(published, path))["status"] == 404


def test_private_root_cannot_be_under_public_html(php, published):
    published["web"] = published["root"]
    assert request(php, published, "/api/v1/catalog/current")["status"] == 503


def test_absent_and_malformed_publication_are_distinct_safe_failures(php, published):
    current = published["root"] / "current.json"
    current.unlink()
    assert request(php, published, "/api/v1/catalog/current")["status"] == 404
    current.write_bytes(b"not-json")
    current.chmod(0o600)
    assert request(php, published, "/api/v1/catalog/current")["status"] == 503


def test_pointer_cannot_supply_an_external_data_url(php, published):
    pointer = published["pointer"].model_dump(mode="json") | {
        "data_url": "https://external.invalid/data.json"
    }
    (published["root"] / "current.json").write_bytes(canonical(pointer))
    assert request(php, published, "/api/v1/catalog/current")["status"] == 503


def test_video_range_and_head_use_the_existing_published_media(php, published):
    value = request(
        php,
        published,
        file_path(published, published["video"]),
        headers={"range": "bytes=2-4"},
    )
    assert value["status"] == 206 and value["body"] == b"234"
    assert value["headers"]["Content-Range"] == "bytes 2-4/10"
    head = request(
        php, published, file_path(published, published["video"]), method="HEAD"
    )
    assert (
        head["status"] == 200
        and head["body"] == b""
        and head["headers"]["Content-Length"] == "10"
    )


def test_methods_and_nonexistent_subsystems_are_not_faked(php, published):
    assert (
        request(php, published, "/api/v1/catalog/current", method="POST")["status"]
        == 405
    )
    for path in [
        "/api/v1/auth/login",
        "/api/v1/admin/products",
        "/api/v1/analytics/events",
    ]:
        assert request(php, published, path)["status"] == 404
