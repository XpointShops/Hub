"""Independent read-only ASGI service; remains available when management/DB is stopped."""

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app.api.routes.public_catalog import public_router
from app.core.public_config import get_public_settings
from app.core.public_video_queue import PublicVideoQueue
from app.services.snapshot_store import PublicationUnavailable, SnapshotStore


def create_public_app():
    settings = get_public_settings()
    app = FastAPI(
        title="X.Point Published Catalog", docs_url=None, openapi_url=None, redoc_url=None
    )
    app.state.public_video_queue = PublicVideoQueue()
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=settings.hosts)

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        return response

    @app.get(settings.api_prefix + "/health/ready")
    async def ready():
        try:
            SnapshotStore(settings.publication_root, read_only=True)
        except PublicationUnavailable:
            return JSONResponse({"status": "unavailable"}, status_code=503)
        return {"status": "ok", "service": "published-catalog"}

    app.include_router(public_router, prefix=settings.api_prefix + "/catalog")
    return app


app = create_public_app()
