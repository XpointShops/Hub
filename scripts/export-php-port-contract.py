"""Read-only AST inventory; no backend imports, credentials, server or database access."""

import argparse
import ast
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ROUTER = ROOT / "backend/app/api/router.py"
READER = {
    ("GET", "/api/v1/catalog/current"),
    ("GET", "/api/v1/catalog/versions/{version}/data.json"),
    ("GET", "/api/v1/catalog/versions/{version}/media/{media_id}/{variant}.webp"),
    ("GET", "/api/v1/catalog/versions/{version}/media/{media_id}/main.mp4"),
    ("HEAD", "/api/v1/catalog/versions/{version}/media/{media_id}/main.mp4"),
}
AUTH = {
    ("POST", "/api/v1/auth/login"),
    ("GET", "/api/v1/auth/me"),
    ("POST", "/api/v1/auth/logout"),
}
CATALOG = {
    ("GET", "/api/v1/admin/products"),
    ("POST", "/api/v1/admin/products"),
    ("PATCH", "/api/v1/admin/products/bulk"),
    ("GET", "/api/v1/admin/products/{product_id}"),
    ("PATCH", "/api/v1/admin/products/{product_id}"),
    ("POST", "/api/v1/admin/products/{product_id}/archive"),
    ("POST", "/api/v1/admin/products/{product_id}/inventory"),
    ("GET", "/api/v1/admin/products/{product_id}/inventory-history"),
    ("POST", "/api/v1/admin/products/{product_id}/price"),
    ("GET", "/api/v1/admin/products/{product_id}/prices"),
    ("GET", "/api/v1/admin/brands"),
    ("POST", "/api/v1/admin/brands"),
    ("PATCH", "/api/v1/admin/brands/{brand_id}"),
    ("GET", "/api/v1/admin/categories"),
    ("POST", "/api/v1/admin/categories"),
    ("PATCH", "/api/v1/admin/categories/{category_id}"),
}
TAGS = {
    ("GET", "/api/v1/admin/tags"),
    ("POST", "/api/v1/admin/tags"),
    ("PATCH", "/api/v1/admin/tags/{tag_id}"),
    ("GET", "/api/v1/admin/products/{product_id}/tags"),
    ("PATCH", "/api/v1/admin/products/{product_id}/tags"),
    ("POST", "/api/v1/admin/products/tags/selection"),
    ("PATCH", "/api/v1/admin/products/tags/bulk"),
}
MODULE_STATES = {
    "media": "image-adapter-mariadb-tested",
    "imports": "imports-adapter-partial-mariadb-tested",
    "import_templates": "templates-adapter-mariadb-tested",
    "users": "owner-access-adapter-mariadb-tested",
    "campaigns": "campaigns-adapter-mariadb-tested",
    "credit_partners": "credit-adapter-mariadb-tested",
    "branch_directory": "branches-adapter-mariadb-tested",
    "contact_requests": "contacts-registry-adapter-mariadb-tested",
    "analytics": "analytics-adapter-mariadb-tested",
    "publishing": "publisher-image-adapter-mariadb-tested",
    "health": "health-adapter-partial-mariadb-tested",
    "operations": "owner-system-status-adapter-mariadb-tested",
}


def inventory():
    router = ast.parse(ROUTER.read_text(encoding="utf-8"))
    imported = {}
    for node in router.body:
        if isinstance(node, ast.ImportFrom) and node.module.startswith(
            "app.api.routes."
        ):
            for item in node.names:
                imported[item.asname or item.name] = (
                    node.module.rsplit(".", 1)[1],
                    item.name,
                )
    operations, sources = (
        [],
        {
            str(ROUTER.relative_to(ROOT)): hashlib.sha256(
                ROUTER.read_bytes()
            ).hexdigest()
        },
    )
    for node in router.body:
        if (
            not isinstance(node, ast.Expr)
            or not isinstance(node.value, ast.Call)
            or not isinstance(node.value.func, ast.Attribute)
            or node.value.func.attr != "include_router"
        ):
            continue
        module, route_name = imported[node.value.args[0].id]
        prefix = next(
            (
                ast.literal_eval(keyword.value)
                for keyword in node.value.keywords
                if keyword.arg == "prefix"
            ),
            "",
        )
        source = ROOT / f"backend/app/api/routes/{module}.py"
        sources[str(source.relative_to(ROOT)).replace("\\", "/")] = hashlib.sha256(
            source.read_bytes()
        ).hexdigest()
        tree = ast.parse(source.read_text(encoding="utf-8"))
        local_prefix = ""
        for assignment in tree.body:
            if (
                isinstance(assignment, ast.Assign)
                and any(
                    isinstance(target, ast.Name) and target.id == route_name
                    for target in assignment.targets
                )
                and isinstance(assignment.value, ast.Call)
            ):
                local_prefix = next(
                    (
                        ast.literal_eval(keyword.value)
                        for keyword in assignment.value.keywords
                        if keyword.arg == "prefix"
                    ),
                    "",
                )
        for endpoint in tree.body:
            if not isinstance(endpoint, (ast.FunctionDef, ast.AsyncFunctionDef)):
                continue
            for decorator in endpoint.decorator_list:
                if (
                    not isinstance(decorator, ast.Call)
                    or not isinstance(decorator.func, ast.Attribute)
                    or not isinstance(decorator.func.value, ast.Name)
                    or decorator.func.value.id != route_name
                ):
                    continue
                action = decorator.func.attr
                if action not in {
                    "get",
                    "post",
                    "put",
                    "patch",
                    "delete",
                    "head",
                    "options",
                    "api_route",
                }:
                    raise ValueError("Unhandled route decorator")
                methods = next(
                    (
                        ast.literal_eval(keyword.value)
                        for keyword in decorator.keywords
                        if keyword.arg == "methods"
                    ),
                    [action.upper()],
                )
                path = (
                    "/api/v1"
                    + prefix
                    + local_prefix
                    + ast.literal_eval(decorator.args[0])
                )
                for method in methods:
                    state = (
                        "reader-library-tested"
                        if (method, path) in READER
                        else "auth-adapter-sqlite-tested"
                        if (method, path) in AUTH
                        else "catalog-adapter-partial-mariadb-tested"
                        if (method, path) in CATALOG
                        else "tags-adapter-mariadb-tested"
                        if (method, path) in TAGS
                        else "not-ported"
                        if module == "publishing" and path.endswith("/main.mp4")
                        else MODULE_STATES.get(module, "not-ported")
                    )
                    operations.append(
                        {
                            "method": method,
                            "path": path,
                            "source": source.name,
                            "function": endpoint.name,
                            "php_state": state,
                        }
                    )
    if len({(row["method"], row["path"]) for row in operations}) != len(operations):
        raise ValueError("Duplicate operation")
    return {
        "format_version": 1,
        "production_ready": False,
        "mysql_integration_tested": True,
        "mysql_evidence_scope": "Portable MariaDB 11.4.14 Windows loopback, synthetic catalog/tags/media/imports/templates/users/marketing/branches/publisher/contacts/analytics and application adapters; NOT purchased cPanel or independent MySQL server parity",
        "coverage_limitations": [
            "Optional branch-inventory import remains incomplete; HQ stock, reviewed category suggestions and missing_images/latest_import filters are implemented.",
            "Video upload/transcoding/resumable upload and operations-backup API are not ported. Publisher fails closed on a linked video rather than dropping it.",
            "No public PHP front controller or hosting installation. Local API dispatch and strict HTTPS/Host/SAPI input boundaries are tested, not Apache/PHP-FPM or host TLS.",
            "Migration runner passes fresh install, idempotency, checksum, lock and ambiguous-DDL tests; backup-gated hosting upgrade/restore and account/data transfer are pending.",
            "API operation counts do not imply a project completion percentage or full feature parity.",
        ],
        "source_files": [
            {"path": path.replace("\\", "/"), "sha256": checksum}
            for path, checksum in sources.items()
        ],
        "operations": sorted(
            operations, key=lambda item: (item["path"], item["method"])
        ),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    target = ROOT / "backend-php/contracts/api-inventory.json"
    value = inventory()
    if args.check:
        if json.loads(target.read_text(encoding="utf-8")) != value:
            raise SystemExit(
                "PHP port contract is stale; review the API changes before regenerating."
            )
    else:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(
            json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    total = len(value["operations"])
    pending = sum(row["php_state"] == "not-ported" for row in value["operations"])
    print(
        f"{total} existing operations inventoried; {pending} not ported; public deployment remains blocked."
    )


if __name__ == "__main__":
    main()
