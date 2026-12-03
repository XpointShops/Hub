import logging
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app.api.router import router
from app.core.body_limit import ImportBodyLimitMiddleware
from app.core.config import get_settings
from app.core.public_video_queue import PublicVideoQueue
from app.db.session import engine

settings = get_settings()
logging.basicConfig(
    level=getattr(logging, settings.log_level.upper(), logging.INFO),
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)


@asynccontextmanager
async def lifespan(application: FastAPI):
    yield
    await engine.dispose()


async def request_id_middleware(request: Request, call_next) -> Response:
    try:
        request_id = str(uuid.UUID(request.headers.get("X-Request-ID", "")))
    except ValueError:
        request_id = str(uuid.uuid4())
    response = await call_next(request)
    response.headers["X-Request-ID"] = request_id
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    if request.url.path.startswith(
        (
            settings.api_prefix + "/auth/",
            settings.api_prefix + "/admin/",
            settings.api_prefix + "/analytics/",
            settings.api_prefix + "/contact-",
        )
    ):
        response.headers["Cache-Control"] = "no-store"
    return response


def create_app() -> FastAPI:
    application = FastAPI(
        title="X.Point Catalog API",
        version="0.1.0",
        lifespan=lifespan,
        docs_url=None if settings.is_production else "/docs",
        openapi_url=None if settings.is_production else "/openapi.json",
        redoc_url=None,
        default_response_class=JSONResponse,
    )
    application.state.public_video_queue = PublicVideoQueue()
    application.add_middleware(TrustedHostMiddleware, allowed_hosts=settings.trusted_host_list)
    application.add_middleware(
        ImportBodyLimitMiddleware,
        prefix=settings.api_prefix + "/analytics/events",
        max_body=32 * 1024,
    )
    application.add_middleware(
        ImportBodyLimitMiddleware, prefix=settings.api_prefix + "/admin/imports"
    )
    application.add_middleware(
        ImportBodyLimitMiddleware, prefix=settings.api_prefix + "/admin/media"
    )
    application.add_middleware(
        ImportBodyLimitMiddleware,
        prefix=settings.api_prefix + "/admin/videos",
        max_body=64 * 1024 * 1024 + 128 * 1024,
    )
    application.add_middleware(
        ImportBodyLimitMiddleware,
        prefix=settings.api_prefix + "/admin/users",
        max_body=64 * 1024,
        methods=("POST", "PATCH"),
    )
    application.add_middleware(
        ImportBodyLimitMiddleware,
        prefix=settings.api_prefix + "/admin/video-uploads",
        max_body=4 * 1024 * 1024,
        methods=("POST", "PATCH"),
    )
    application.add_middleware(
        ImportBodyLimitMiddleware,
        prefix=settings.api_prefix + "/auth/login",
        max_body=8192,
    )
    for resource in (
        "contact-requests",
        "products",
        "brands",
        "categories",
        "tags",
        "import-templates",
        "snapshots",
        "campaigns",
    ):
        application.add_middleware(
            ImportBodyLimitMiddleware,
            prefix=settings.api_prefix + "/admin/" + resource,
            max_body=128 * 1024,
            methods=("POST", "PATCH"),
        )
    application.add_middleware(
        ImportBodyLimitMiddleware,
        prefix=settings.api_prefix + "/admin/branches",
        max_body=2 * 1024 * 1024,
        methods=("POST", "PUT"),
    )
    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type", "X-Request-ID", "X-CSRF-Token"],
    )
    application.add_middleware(
        ImportBodyLimitMiddleware,
        prefix=settings.api_prefix + "/contact-requests",
        max_body=4096,
        methods=("POST",),
    )
    application.middleware("http")(request_id_middleware)

    @application.exception_handler(RequestValidationError)
    async def validation_error(request: Request, exc: RequestValidationError) -> JSONResponse:
        # FastAPI's default validation response includes submitted input. Never reflect passwords.
        errors = [{key: item[key] for key in ("loc", "msg", "type")} for item in exc.errors()]
        return JSONResponse(status_code=422, content={"detail": errors})

    application.include_router(router, prefix=settings.api_prefix)
    return application


app = create_app()
