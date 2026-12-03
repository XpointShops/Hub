"""Versioned reusable mappings, not stored approvals or a second import implementation."""

import uuid
from datetime import UTC, datetime

from pydantic import ValidationError
from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import (
    Permission,
    effective_permissions,
    require_any_import,
    require_import,
    require_owner,
)
from app.models import AuditLog, ImportTemplate
from app.schemas.import_templates import TemplateConfiguration, TemplateView
from app.schemas.imports import PreviewInput
from app.services.catalog import CatalogConflict, CatalogInvalid, CatalogMissing, CatalogService
from app.services.imports.preview import ImportMode, InventoryPolicy, category_key
from app.services.imports.service import ImportService, pack
from app.services.imports.state import fingerprint

TEMPLATE_FIELDS = (
    "id",
    "name",
    "normalized_name",
    "mode",
    "configuration",
    "is_shared",
    "is_archived",
    "version",
    "created_by_id",
    "updated_by_id",
    "updated_at",
)
MODE_PERMISSION = {
    ImportMode.ADD: Permission.IMPORT_ADD,
    ImportMode.PRICES: Permission.IMPORT_PRICES,
    ImportMode.INVENTORY: Permission.IMPORT_INVENTORY,
    ImportMode.COMBINED: Permission.IMPORT_PRICES,
    ImportMode.CATEGORIES: Permission.IMPORT_CATEGORIES,
}


def template_config(template):
    try:
        config = TemplateConfiguration.model_validate(template.configuration)
    except ValidationError as exc:
        raise CatalogConflict("تنظیمات قالب قبلی معتبر نیست و نیاز به بررسی دارد.") from exc
    if config.mode != template.mode:
        raise CatalogConflict("نوع قالب با تنظیمات ذخیره‌شده هماهنگ نیست.")
    return config


def can_edit(actor, template):
    return actor.is_owner is True or (template.created_by_id == actor.id and not template.is_shared)


def template_view(actor, template):
    return TemplateView(
        id=template.id,
        name=template.name,
        configuration=template_config(template),
        is_shared=template.is_shared,
        is_archived=template.is_archived,
        created_by_id=template.created_by_id,
        updated_by_id=template.updated_by_id,
        created_at=template.created_at,
        updated_at=template.updated_at,
        revision=fingerprint(pack(template, TEMPLATE_FIELDS)),
        can_edit=can_edit(actor, template),
    )


class ImportTemplateService:
    def __init__(self, db: AsyncSession):
        self.db = db
        self.catalog = CatalogService(db)
        self.imports = ImportService(db)

    @staticmethod
    def _permission_query(actor):
        if actor.is_owner is True:
            return True
        grants = effective_permissions(actor)
        allowed = [
            ImportTemplate.mode == mode
            for mode, permission in MODE_PERMISSION.items()
            if mode != ImportMode.COMBINED and permission in grants
        ]
        if Permission.IMPORT_PRICES in grants:
            condition = ImportTemplate.mode == ImportMode.COMBINED
            if Permission.IMPORT_INVENTORY not in grants:
                condition = and_(
                    condition, ImportTemplate.configuration["inventory_policy"].astext.is_(None)
                )
            allowed.append(condition)
        policy = ImportTemplate.configuration["inventory_policy"].astext
        return and_(or_(*allowed), or_(policy.is_(None), policy != "complete_snapshot"))

    @staticmethod
    def _visible(actor, template):
        if (
            actor.is_owner is not True
            and template.created_by_id != actor.id
            and not template.is_shared
        ):
            raise CatalogMissing("قالب پیدا نشد.")
        config = template_config(template)
        require_import(actor, config.mode, config.inventory_policy)
        return config

    async def _get(self, actor, template_id, lock=False):
        require_any_import(actor)
        query = (
            select(ImportTemplate)
            .where(ImportTemplate.id == template_id)
            .execution_options(populate_existing=True)
        )
        if lock:
            query = query.with_for_update()
        template = await self.db.scalar(query)
        if template is None:
            raise CatalogMissing("قالب پیدا نشد.")
        self._visible(actor, template)
        return template

    async def list_templates(self, actor, offset=0, limit=25, q="", archived="active"):
        require_any_import(actor)
        filters = [self._permission_query(actor)]
        if actor.is_owner is not True:
            filters.append(
                or_(ImportTemplate.created_by_id == actor.id, ImportTemplate.is_shared.is_(True))
            )
        if archived != "all":
            filters.append(ImportTemplate.is_archived.is_(archived == "archived"))
        if q:
            filters.append(
                ImportTemplate.normalized_name.icontains(category_key((q,))[0], autoescape=True)
            )
        query = select(ImportTemplate).where(*filters)
        total = await self.db.scalar(select(func.count()).select_from(query.subquery()))
        rows = (
            await self.db.scalars(
                query.order_by(ImportTemplate.name, ImportTemplate.id).offset(offset).limit(limit)
            )
        ).all()
        return [template_view(actor, row) for row in rows], total

    async def get(self, actor, template_id):
        return template_view(actor, await self._get(actor, template_id))

    def _audit(self, actor, action, template_id, before, after):
        self.db.add(
            AuditLog(
                actor_user_id=actor.id,
                action=action,
                entity_type="import_template",
                entity_id=template_id,
                before_data=before,
                after_data=after,
            )
        )

    async def _unique_name(self, creator_id, name, exclude=None):
        query = select(ImportTemplate.id).where(
            ImportTemplate.created_by_id == creator_id,
            ImportTemplate.normalized_name == category_key((name,))[0],
        )
        if exclude is not None:
            query = query.where(ImportTemplate.id != exclude)
        if await self.db.scalar(query) is not None:
            raise CatalogConflict(
                "قالبی با این نام برای این سازنده وجود دارد؛ قالب آرشیوشده را هم بررسی کنید."
            )

    async def create(self, actor, payload):
        config = payload.configuration
        async with self.catalog._write(actor, MODE_PERMISSION[config.mode]):
            require_import(actor, config.mode, config.inventory_policy)
            if payload.is_shared:
                require_owner(actor)
            await self._unique_name(actor.id, payload.name)
            count = await self.db.scalar(
                select(func.count())
                .select_from(ImportTemplate)
                .where(ImportTemplate.created_by_id == actor.id)
            )
            if count >= 200:
                raise CatalogConflict("حداکثر ۲۰۰ قالب برای هر سازنده مجاز است.")
            template = ImportTemplate(
                id=uuid.uuid4(),
                name=payload.name,
                normalized_name=category_key((payload.name,))[0],
                mode=config.mode,
                configuration=config.model_dump(mode="json"),
                is_shared=payload.is_shared,
                is_archived=False,
                version=1,
                created_by_id=actor.id,
                updated_by_id=actor.id,
            )
            self.db.add(template)
            await self.db.flush()
            await self.db.refresh(template)
            after = template_view(actor, template)
            self._audit(
                actor, "import_templates.created", template.id, None, after.model_dump(mode="json")
            )
        return after

    async def update(self, actor, template_id, payload):
        # Initial read only selects the needed capability; refresh/recheck happens under the lock.
        initial = await self._get(actor, template_id)
        async with self.catalog._write(actor, MODE_PERMISSION[template_config(initial).mode]):
            template = await self._get(actor, template_id, lock=True)
            if not can_edit(actor, template):
                raise PermissionError("قالب مشترک یا قالب شخص دیگر فقط توسط مدیرکل ویرایش می‌شود.")
            self.catalog._confirmed(payload.confirmed)
            before = template_view(actor, template)
            if payload.expected_revision != before.revision:
                raise CatalogConflict("قالب تغییر کرده است؛ نسخه تازه را بازخوانی کنید.")
            if template.is_archived:
                raise CatalogConflict("قالب آرشیوشده ابتدا باید بازیابی شود.")
            require_import(
                actor, payload.configuration.mode, payload.configuration.inventory_policy
            )
            if payload.is_shared != template.is_shared:
                require_owner(actor)
            await self._unique_name(template.created_by_id, payload.name, template.id)
            template.name, template.normalized_name = payload.name, category_key((payload.name,))[0]
            template.mode = payload.configuration.mode
            template.configuration = payload.configuration.model_dump(mode="json")
            template.is_shared = payload.is_shared
            template.version += 1
            template.updated_by_id, template.updated_at = actor.id, datetime.now(UTC)
            await self.db.flush()
            after = template_view(actor, template)
            self._audit(
                actor,
                "import_templates.updated",
                template.id,
                before.model_dump(mode="json"),
                after.model_dump(mode="json"),
            )
        return after

    async def archive(self, actor, template_id, payload):
        initial = await self._get(actor, template_id)
        async with self.catalog._write(actor, MODE_PERMISSION[template_config(initial).mode]):
            template = await self._get(actor, template_id, lock=True)
            if not can_edit(actor, template):
                raise PermissionError("قالب مشترک یا قالب شخص دیگر فقط توسط مدیرکل آرشیو می‌شود.")
            self.catalog._confirmed(payload.confirmed)
            before = template_view(actor, template)
            if payload.expected_revision != before.revision:
                raise CatalogConflict("قالب تغییر کرده است؛ نسخه تازه را بازخوانی کنید.")
            template.is_archived = payload.archived
            template.version += 1
            template.updated_by_id, template.updated_at = actor.id, datetime.now(UTC)
            await self.db.flush()
            after = template_view(actor, template)
            self._audit(
                actor,
                "import_templates.archived" if payload.archived else "import_templates.restored",
                template.id,
                before.model_dump(mode="json"),
                after.model_dump(mode="json"),
            )
        return after

    async def preview(self, actor, template_id, content, filename, runtime):
        template = await self._get(actor, template_id)
        view = template_view(actor, template)
        if template.is_archived:
            raise CatalogConflict("قالب آرشیوشده برای ورود فایل قابل استفاده نیست.")
        if runtime.expected_revision != view.revision:
            raise CatalogConflict("قالب تغییر کرده است؛ ابتدا تنظیمات تازه را بررسی کنید.")
        payload = PreviewInput.model_validate(
            {
                **view.configuration.model_dump(mode="json"),
                **runtime.model_dump(mode="json", exclude={"expected_revision"}),
            }
        )
        if (
            payload.mode not in {ImportMode.PRICES, ImportMode.COMBINED}
            and runtime.price_date is not None
        ):
            raise CatalogInvalid("قالب بدون قیمت نباید تاریخ قیمت بگیرد.")
        if payload.inventory_policy != InventoryPolicy.COMPLETE_SNAPSHOT and (
            runtime.snapshot_scope_skus or runtime.snapshot_confirmed
        ):
            raise CatalogInvalid("محدوده و تأیید کامل موجودی فقط برای همان سیاست مجاز است.")
        if payload.inventory_policy is None and runtime.branch_id is not None:
            raise CatalogInvalid("انتخاب شعبه فقط هنگام تغییر موجودی مجاز است.")
        return await self.imports.stage(
            content,
            filename,
            payload.options(),
            actor,
            sheet_name=payload.sheet_name,
            price_date=payload.price_date,
            branch_id=payload.branch_id,
            template_reference={"id": str(template.id), "revision": view.revision},
        )
