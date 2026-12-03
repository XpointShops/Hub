from copy import deepcopy

from sqlalchemy import select

from app.core.permissions import Permission, require_permission
from app.models import AuditLog, CreditDirectory
from app.schemas.credit_partners import CreditDocument
from app.services.catalog import CatalogConflict, CatalogService
from app.services.imports.state import fingerprint
from app.services.media import MediaService


def credit_view(row):
    document = CreditDocument.model_validate(row.document if row else {"partners": []})
    values = document.model_dump(mode="json")
    return {"document": values, "revision": fingerprint(values)}


class CreditPartnerService:
    def __init__(self, db, media_root):
        self.db = db
        self.catalog = CatalogService(db)
        self.media = MediaService(db, media_root)

    async def _row(self, lock=False):
        query = select(CreditDirectory).where(CreditDirectory.id == 1)
        query = query.execution_options(populate_existing=True)
        return await self.db.scalar(query.with_for_update() if lock else query)

    async def get(self, actor):
        require_permission(actor, Permission.CAMPAIGNS)
        return credit_view(await self._row())

    async def save(self, actor, payload):
        async with self.catalog._write(actor, Permission.CAMPAIGNS):
            self.catalog._confirmed(payload.confirmed)
            row = await self._row(lock=True)
            before = credit_view(row)
            if before["revision"] != payload.expected_revision:
                raise CatalogConflict("فهرست تغییر کرده؛ نسخه تازه را دریافت کنید.")
            document = payload.document.model_dump(mode="json")
            if document == before["document"]:
                return before
            for item in payload.document.partners:
                if item.logo_media_id:
                    asset = await self.media._asset(item.logo_media_id, lock=True)
                    if asset.metadata_json["archived"]:
                        raise CatalogConflict("لوگوی انتخاب‌شده آرشیو شده است.")
                    for variant in ("main", "thumb"):
                        await self.media._read_variant(asset, variant, self.media._store())
            if row is None:
                row = CreditDirectory(id=1, document=document)
                self.db.add(row)
            else:
                row.document = document
            self.db.add(
                AuditLog(
                    actor_user_id=actor.id,
                    action="credit_partners.saved",
                    entity_type="credit_directory",
                    before_data=before["document"],
                    after_data=deepcopy(document),
                )
            )
            await self.db.flush()
            return credit_view(row)
