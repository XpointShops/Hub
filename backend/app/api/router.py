from fastapi import APIRouter

from app.api.routes.analytics import router as analytics_router
from app.api.routes.auth import router as auth_router
from app.api.routes.branch_directory import router as branch_directory_router
from app.api.routes.campaigns import router as campaigns_router
from app.api.routes.catalog import router as catalog_router
from app.api.routes.contact_requests import router as contact_router
from app.api.routes.credit_partners import router as credit_router
from app.api.routes.health import router as health_router
from app.api.routes.import_templates import router as import_templates_router
from app.api.routes.imports import router as imports_router
from app.api.routes.media import router as media_router
from app.api.routes.operations import router as operations_router
from app.api.routes.public_catalog import public_router as publication_public_router
from app.api.routes.publishing import admin_router as publication_admin_router
from app.api.routes.tags import router as tags_router
from app.api.routes.users import router as users_router
from app.api.routes.video_uploads import router as video_uploads_router
from app.api.routes.videos import router as videos_router

router = APIRouter()
router.include_router(branch_directory_router, tags=["branch directory"])
router.include_router(analytics_router, tags=["catalog usage"])
router.include_router(contact_router, tags=["customer contact requests"])
router.include_router(credit_router, prefix="/admin", tags=["credit partners"])
router.include_router(health_router, prefix="/health", tags=["health"])
router.include_router(auth_router, prefix="/auth", tags=["authentication"])
router.include_router(imports_router, prefix="/admin/imports", tags=["smart imports"])
router.include_router(users_router, prefix="/admin", tags=["owner administration"])
router.include_router(catalog_router, prefix="/admin", tags=["private catalog management"])
router.include_router(campaigns_router, prefix="/admin", tags=["campaign management"])
router.include_router(media_router, prefix="/admin", tags=["private image management"])
router.include_router(operations_router, prefix="/admin", tags=["owner system status"])
router.include_router(videos_router, prefix="/admin", tags=["private video management"])
router.include_router(
    video_uploads_router, prefix="/admin/video-uploads", tags=["private resumable uploads"]
)
router.include_router(tags_router, prefix="/admin", tags=["private product tags"])
router.include_router(import_templates_router, prefix="/admin", tags=["saved import templates"])
router.include_router(
    publication_admin_router, prefix="/admin", tags=["private snapshot publishing"]
)
router.include_router(
    publication_public_router, prefix="/catalog", tags=["public catalog snapshots"]
)
