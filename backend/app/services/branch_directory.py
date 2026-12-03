"""Separate branch directory, never modifies inventory branches or external D1."""

from copy import deepcopy
from datetime import datetime
from zoneinfo import ZoneInfo

from sqlalchemy import select

from app.core.permissions import Permission, effective_permissions
from app.models import AuditLog, BranchDirectory
from app.schemas.branch_directory import BranchDirectoryView, BranchDocument
from app.services.branch_geo import in_province, province_map
from app.services.catalog import CatalogConflict, CatalogInvalid, CatalogMissing, CatalogService
from app.services.imports.state import fingerprint


def view(row):
    draft = row.draft if row else None
    published = row.published if row else None
    return BranchDirectoryView(
        document=BranchDocument.model_validate(draft) if draft else None,
        revision=fingerprint({"draft": draft, "published": published}),
        published_revision=fingerprint(published) if published else None,
        has_unpublished_changes=draft is not None and draft != published,
    )


class BranchDirectoryService:
    def __init__(self, db):
        self.db = db
        self.catalog = CatalogService(db)

    async def _row(self, lock=False):
        query = select(BranchDirectory).where(BranchDirectory.id == 1)
        query = query.execution_options(populate_existing=True)
        return await self.db.scalar(query.with_for_update() if lock else query)

    async def get(self, actor):
        if not {Permission.BRANCHES, Permission.PUBLISH}.intersection(effective_permissions(actor)):
            raise PermissionError("دسترسی شعب برای این حساب فعال نیست.")
        return view(await self._row())

    async def public(self):
        row = await self._row()
        if row is None or row.published is None:
            raise CatalogMissing("فهرست شعب هنوز منتشر نشده است.")
        return BranchDocument.model_validate(row.published)

    def audit(self, actor, action, before, after):
        self.db.add(
            AuditLog(
                actor_user_id=actor.id,
                action=action,
                entity_type="branch_directory",
                before_data=before,
                after_data=after,
            )
        )

    @staticmethod
    def unchanged(row, expected):
        if view(row).revision != expected:
            raise CatalogConflict("اطلاعات شعب تغییر کرده؛ ابتدا نسخه تازه را دریافت کنید.")

    async def save(self, actor, payload):
        async with self.catalog._write(actor, Permission.BRANCHES):
            self.catalog._confirmed(payload.confirmed)
            row = await self._row(lock=True)
            self.unchanged(row, payload.expected_revision)
            before = deepcopy(row.draft) if row else None
            document = payload.document.model_dump(mode="json", exclude_none=True)
            originals = {b["id"]: b for b in before["branches"]} if before else {}
            for branch in document["branches"]:
                old = originals.get(branch["id"])
                position = ("province", "latitude", "longitude")
                changed = old is None or any(old.get(k) != branch.get(k) for k in position)
                if (
                    changed
                    and branch.get("latitude") is not None
                    and not in_province(
                        branch["latitude"], branch["longitude"], province_map()[branch["province"]]
                    )
                ):
                    raise CatalogInvalid(f"پین شعبه {branch['name']} داخل استان انتخاب‌شده نیست.")
            if before:
                floor = before["nextBranchNumber"]
                known = {branch["id"] for branch in before["branches"]}
                if any(
                    b["id"] not in known and int(b["id"][7:]) < floor for b in document["branches"]
                ):
                    raise CatalogInvalid("شناسه حذف‌شده دوباره استفاده نمی‌شود.")
                document["nextBranchNumber"] = max(floor, document["nextBranchNumber"])
            if document == before:
                return view(row)
            document["updatedAt"] = datetime.now(ZoneInfo("Asia/Tehran")).date().isoformat()
            if row is None:
                row = BranchDirectory(id=1, draft=document, published=None)
                self.db.add(row)
            else:
                row.draft = document
            self.audit(actor, "branches.saved", before, deepcopy(document))
            await self.db.flush()
            result = view(row)
        return result

    async def publish(self, actor, payload):
        async with self.catalog._write(actor, Permission.PUBLISH):
            self.catalog._confirmed(payload.confirmed)
            row = await self._row(lock=True)
            self.unchanged(row, payload.expected_revision)
            if row is None or row.draft is None:
                raise CatalogInvalid("ابتدا اطلاعات شعب را آماده کنید.")
            # Validation, permission, revision, publication and audit share one DB transaction.
            BranchDocument.model_validate(row.draft)
            before = deepcopy(row.published)
            row.published = deepcopy(row.draft)
            self.audit(actor, "branches.published", before, deepcopy(row.published))
            await self.db.flush()
            result = view(row)
        return result
