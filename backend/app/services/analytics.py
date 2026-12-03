"""First-party, bounded usage collection and permission-gated aggregate reports."""

import csv
import hmac
import io
import time
import uuid
from collections import OrderedDict
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from datetime import time as day_time
from threading import Lock
from zoneinfo import ZoneInfo

from sqlalchemy import Integer, String, case, cast, delete, distinct, func, or_, select
from sqlalchemy.dialects.postgresql import insert
from starlette.concurrency import run_in_threadpool

from app.core.permissions import Permission, require_permission
from app.models import (
    AnalyticsEvent,
    AnalyticsRateBucket,
    Branch,
    Campaign,
    Category,
    ContactRequest,
    Product,
)
from app.schemas.analytics import (
    PurchaseProductMetric,
    PurchaseUsageReport,
    UsageMetric,
    UsageReceipt,
    UsageReport,
    safe_term,
)
from app.schemas.publishing import SNAPSHOT_ADAPTER
from app.services.snapshot_store import PublicationMissing, SnapshotStore

TEHRAN = ZoneInfo("Asia/Tehran")
PURCHASE_ACTIONS = {
    "journey_start": "ادامه مسیر محصول",
    "purchase_physical": "انتخاب مراجعه حضوری",
    "purchase_phone": "انتخاب تماس تلفنی",
    "branch_locator_click": "بازکردن شعب و آدرس‌ها",
    "customer_service_click": "کلیک تماس امور مشتریان",
}
CONTACT_STATUSES = {
    "new": "جدید",
    "following": "در حال پیگیری",
    "contacted": "تماس گرفته شد",
    "closed": "بسته‌شده",
    "erased": "شماره پاک شده",
    "expired": "مهلت نگهداری گذشته",
}
INTERACTIONS = ("product_view", "category_select", "search", "festival_click", *PURCHASE_ACTIONS)
RATE_LIMITS = {"global": 20000, "peer": 5000, "visit": 120}


class UsageRateLimited(ValueError):
    pass


def opaque(secret, value):
    return hmac.digest(secret.encode(), value.encode(), "sha256").hex()


@dataclass(frozen=True)
class CatalogUsageIndex:
    products: dict[uuid.UUID, uuid.UUID | None]
    categories: frozenset[uuid.UUID]
    campaigns: frozenset[uuid.UUID]
    search_corpus: str


class UsageIndexCache:
    def __init__(self):
        self.lock = Lock()
        self.cache = OrderedDict()

    def get(self, root, version):
        # Authorize the version every time; only the bounded, immutable data projection is cached.
        store = SnapshotStore(root, read_only=True)
        manifest = store.public_manifest(version)
        key = (str(store.root), version, manifest["files"]["data.json"]["sha256"])
        with self.lock:
            cached = self.cache.get(key)
            now = time.monotonic()
            if cached is not None and now < cached[0]:
                self.cache.move_to_end(key)
                return cached[1]
            data = SNAPSHOT_ADAPTER.validate_json(
                store.verified_file(version, "data.json", manifest)
            )
            terms = (
                safe_term(value, 500)
                for item in data.products
                for value in (item.sku, item.name, item.brand_name, *item.category_path)
            )
            corpus = "\n".join(term.casefold() for term in terms if term)
            index = CatalogUsageIndex(
                {item.id: item.category_id for item in data.products},
                frozenset(item.id for item in data.categories),
                frozenset(item.id for item in data.campaigns),
                corpus,
            )
            self.cache[key] = (now + 60, index)
            self.cache.move_to_end(key)
            while len(self.cache) > 4:
                self.cache.popitem(last=False)
            return index


_index_cache = UsageIndexCache()


def event_rows(batch, catalog, now, anonymous_visit, branch_id):
    common = batch.context.model_dump(exclude={"branch_code"}, exclude_none=True)
    common["snapshot_version"] = batch.snapshot_version
    rows = []
    for event in batch.events:
        if event.product_id is not None and event.product_id not in catalog.products:
            continue
        if event.category_id is not None and event.category_id not in catalog.categories:
            continue
        if event.campaign_id is not None and event.campaign_id not in catalog.campaigns:
            continue
        product_id = event.product_id if event.name in {"product_view", *PURCHASE_ACTIONS} else None
        category_id = catalog.products[product_id] if product_id is not None else event.category_id
        props = {**common, "section": event.section}
        if event.name == "search":
            # Store only catalog-related search text; unmatched arbitrary input is never retained.
            query = event.query.casefold() if event.query else ""
            props["query"] = (
                query if len(query) >= 2 and query in catalog.search_corpus else "بدون تطبیق"
            )
        if event.name == "festival_click":
            props["campaign_id"] = str(event.campaign_id)
        if event.name == "section_time":
            props["duration_ms"] = event.duration_ms
        if event.name == "theme_change":
            props["theme_preference"] = event.theme_preference
        rows.append(
            dict(
                id=event.id,
                event_name=event.name,
                anonymous_session_id=anonymous_visit,
                product_id=product_id,
                category_id=category_id,
                branch_id=branch_id,
                occurred_at=now,
                occurred_on=now.astimezone(TEHRAN).date(),
                properties=props,
            )
        )
    return rows


class AnalyticsService:
    def __init__(self, db, settings):
        self.db, self.settings = db, settings

    async def _reserve(self, key, now, count, maximum):
        minute = now.replace(second=0, microsecond=0)
        table = AnalyticsRateBucket
        expired = table.window_started_at < minute
        command = insert(table).values(
            bucket_key=key, window_started_at=minute, received_count=count
        )
        query = command.on_conflict_do_update(
            index_elements=[table.bucket_key],
            set_={
                "window_started_at": case((expired, minute), else_=table.window_started_at),
                "received_count": case((expired, count), else_=table.received_count + count),
            },
            where=or_(expired, table.received_count + count <= maximum),
        ).returning(table.received_count)
        if await self.db.scalar(query) is None:
            raise UsageRateLimited("دریافت آمار موقتاً محدود شده است.")
        if key == opaque(self.settings.secret_key, "usage.rate:global:catalog"):
            # Bounded cleanup of expired counters only, under the global rate lock.
            expired_keys = (
                select(table.bucket_key)
                .where(table.window_started_at < minute - timedelta(minutes=10))
                .order_by(table.window_started_at)
                .limit(100)
            )
            await self.db.execute(delete(table).where(table.bucket_key.in_(expired_keys)))

    async def ingest(self, batch, peer, *, now=None):
        now = now or datetime.now(UTC)
        day = now.astimezone(TEHRAN).date().isoformat()
        secret = self.settings.secret_key
        visit = opaque(secret, f"usage.visit:{day}:{batch.visit_id}")
        received = len(batch.events)
        try:
            # Fixed lock order. Raw peer/session values are never persisted or returned.
            for scope, value in (("global", "catalog"), ("peer", peer), ("visit", visit)):
                await self._reserve(
                    opaque(secret, f"usage.rate:{scope}:{value}"), now, received, RATE_LIMITS[scope]
                )
            try:
                catalog = await run_in_threadpool(
                    _index_cache.get, self.settings.publication_root, batch.snapshot_version
                )
            except PublicationMissing:
                await self.db.commit()
                return UsageReceipt(received=received, stored=0, duplicates=0, ignored=received)
            branch_id = None
            if batch.context.branch_code is not None:
                branch_id = await self.db.scalar(
                    select(Branch.id).where(
                        Branch.code == batch.context.branch_code, Branch.is_enabled.is_(True)
                    )
                )
            rows = event_rows(batch, catalog, now, visit, branch_id)
            stored = 0
            if rows:
                query = (
                    insert(AnalyticsEvent)
                    .values(rows)
                    .on_conflict_do_nothing(index_elements=[AnalyticsEvent.id])
                    .returning(AnalyticsEvent.id)
                )
                stored = len((await self.db.scalars(query)).all())
            await self.db.commit()
            return UsageReceipt(
                received=received,
                stored=stored,
                duplicates=len(rows) - stored,
                ignored=received - len(rows),
            )
        except Exception:
            await self.db.rollback()
            raise

    async def _metrics(self, label, *conditions, identity=None, join=None, seconds=None, limit=12):
        count = func.count().label("count")
        columns = [label.label("label"), count]
        grouping = [label]
        if identity is not None:
            columns.append(identity.label("key"))
            grouping.append(identity)
        if seconds is not None:
            columns.append(seconds.label("seconds"))
        query = select(*columns).select_from(AnalyticsEvent)
        if join is not None:
            query = query.join(*join)
        order = seconds.desc() if seconds is not None else count.desc()
        rows = (
            (
                await self.db.execute(
                    query.where(*conditions, label.is_not(None))
                    .group_by(*grouping)
                    .order_by(order, label)
                    .limit(limit)
                )
            )
            .mappings()
            .all()
        )
        return [
            UsageMetric(
                id=str(row["key"]) if row.get("key") is not None else None,
                label=str(row["label"]),
                count=row["count"],
                seconds=int(row.get("seconds") or 0),
            )
            for row in rows
        ]

    async def _purchase_report(self, scope, period, now):
        """Aggregate clicks separately from committed requests without personal contact fields."""
        event, contact = AnalyticsEvent, ContactRequest
        today = now.astimezone(TEHRAN).date()
        contact_scope = [
            contact.created_at < datetime.combine(today + timedelta(days=1), day_time(), TEHRAN)
        ]
        if period != "all":
            start = today - timedelta(days={"today": 0, "7d": 6, "30d": 29}[period])
            contact_scope.append(contact.created_at >= datetime.combine(start, day_time(), TEHRAN))
        action_rows = await self._metrics(
            event.event_name,
            *scope,
            event.event_name.in_(PURCHASE_ACTIONS),
            limit=len(PURCHASE_ACTIONS),
        )
        action_counts = {row.label: row.count for row in action_rows}
        status = case(
            ((contact.expires_at <= now) & (contact.status != "erased"), "expired"),
            else_=contact.status,
        )
        statuses = (
            (
                await self.db.execute(
                    select(status.label("status"), func.count().label("count"))
                    .where(*contact_scope)
                    .group_by(status)
                )
            )
            .mappings()
            .all()
        )
        states = {row["status"]: row["count"] for row in statuses}
        actions = (
            select(
                event.product_id.label("product_id"),
                *(
                    func.count().filter(event.event_name == name).label(name)
                    for name in PURCHASE_ACTIONS
                ),
            )
            .where(*scope, event.event_name.in_(PURCHASE_ACTIONS), event.product_id.is_not(None))
            .group_by(event.product_id)
            .subquery()
        )
        callbacks = (
            select(
                contact.product_id,
                func.min(contact.product_name).label("name"),
                func.min(contact.product_sku).label("sku"),
                func.count().label("callback_requests"),
            )
            .where(*contact_scope)
            .group_by(contact.product_id)
            .subquery()
        )
        keys = select(actions.c.product_id).union(select(callbacks.c.product_id)).subquery()
        counts = {name: func.coalesce(actions.c[name], 0) for name in PURCHASE_ACTIONS}
        callback_count = func.coalesce(callbacks.c.callback_requests, 0)
        title = case(
            (keys.c.product_id.is_(None), "محصول حذف‌شده"),
            else_=func.coalesce(Product.name, callbacks.c.name, "محصول"),
        )
        query = (
            select(
                keys.c.product_id.label("id"),
                title.label("label"),
                func.coalesce(Product.sku, callbacks.c.sku, "").label("sku"),
                *(value.label(name) for name, value in counts.items()),
                callback_count.label("callback_requests"),
            )
            .select_from(keys)
            .outerjoin(actions, actions.c.product_id == keys.c.product_id)
            .outerjoin(callbacks, callbacks.c.product_id.is_not_distinct_from(keys.c.product_id))
            .outerjoin(Product, Product.id == keys.c.product_id)
            .order_by((sum(counts.values()) + callback_count).desc(), title, keys.c.product_id)
            .limit(50)
        )
        products = (await self.db.execute(query)).mappings().all()
        return PurchaseUsageReport(
            actions=[
                UsageMetric(id=name, label=label, count=action_counts.get(name, 0))
                for name, label in PURCHASE_ACTIONS.items()
            ],
            callback_requests=sum(states.values()),
            open_callbacks=sum(states.get(name, 0) for name in ("new", "following")),
            callback_statuses=[
                UsageMetric(id=name, label=label, count=states.get(name, 0))
                for name, label in CONTACT_STATUSES.items()
            ],
            products=[PurchaseProductMetric(**row) for row in products],
        )

    async def report(self, actor, period, *, now=None):
        require_permission(actor, Permission.REPORTS)
        now = now or datetime.now(UTC)
        today = now.astimezone(TEHRAN).date()
        event = AnalyticsEvent
        scope = [event.occurred_on <= today]
        if period != "all":
            scope.append(
                event.occurred_on
                >= today - timedelta(days={"today": 0, "7d": 6, "30d": 29}[period])
            )
        kinds = event.event_name
        page = (*scope, kinds == "page_view")
        count = func.count()
        visits = func.count(distinct(event.anonymous_session_id))
        totals = (
            await self.db.execute(
                select(
                    count.label("events"),
                    count.filter(kinds == "page_view").label("page_views"),
                    count.filter(kinds == "product_view").label("product_views"),
                    count.filter(kinds == "search").label("searches"),
                    visits.label("visits"),
                    visits.filter(kinds.in_(INTERACTIONS)).label("engaged"),
                ).where(*scope)
            )
        ).one()
        prop = event.properties
        products = await self._metrics(
            Product.name,
            *scope,
            kinds == "product_view",
            identity=Product.id,
            join=(Product, event.product_id == Product.id),
        )
        categories = await self._metrics(
            Category.name,
            *scope,
            kinds.in_(("category_select", "product_view")),
            identity=Category.id,
            join=(Category, event.category_id == Category.id),
        )
        searches_top = await self._metrics(prop["query"].astext, *scope, kinds == "search")
        sources = await self._metrics(prop["source_host"].astext, *page)
        devices = await self._metrics(prop["device"].astext, *page)
        campaigns = await self._metrics(
            Campaign.title,
            *scope,
            kinds == "festival_click",
            identity=Campaign.id,
            join=(Campaign, cast(Campaign.id, String) == prop["campaign_id"].astext),
        )
        utm_campaigns = await self._metrics(prop["utm_campaign"].astext, *page)
        branches = await self._metrics(
            Branch.name, *page, identity=Branch.id, join=(Branch, event.branch_id == Branch.id)
        )
        duration = prop["duration_ms"].astext
        safe_duration = case((duration.op("~")(r"^[0-9]{1,5}$"), cast(duration, Integer)), else_=0)
        section_times = await self._metrics(
            prop["section"].astext,
            *scope,
            kinds == "section_time",
            seconds=func.sum(safe_duration) / 1000,
        )
        days = (
            await self.db.execute(
                select(event.occurred_on, count.label("count"))
                .where(*page)
                .group_by(event.occurred_on)
                .order_by(event.occurred_on.desc())
                .limit(90)
            )
        ).all()
        return UsageReport(
            period=period,
            page_views=totals.page_views,
            product_views=totals.product_views,
            searches=totals.searches,
            events=totals.events,
            engagement_percent=round(100 * totals.engaged / totals.visits, 1)
            if totals.visits
            else 0,
            products=products,
            categories=categories,
            searches_top=searches_top,
            sources=sources,
            devices=devices,
            campaigns=campaigns,
            utm_campaigns=utm_campaigns,
            branches=branches,
            section_times=section_times,
            daily=[
                UsageMetric(label=row.occurred_on.isoformat(), count=row.count)
                for row in reversed(days)
            ],
            purchase=await self._purchase_report(scope, period, now),
            theme_preferences=await self._metrics(
                prop["theme_preference"].astext, *scope, kinds == "theme_change", limit=3
            ),
        )


def report_csv(report):
    stream = io.StringIO(newline="")
    writer = csv.writer(stream)
    writer.writerow(["نوع گزارش", "عنوان", "تعداد", "ثانیه"])
    sections = {
        "products": "محصول",
        "categories": "دسته",
        "searches_top": "جست‌وجو",
        "sources": "منبع ورودی",
        "devices": "دستگاه",
        "campaigns": "جشنواره",
        "utm_campaigns": "کمپین ورودی",
        "branches": "شعبه",
        "section_times": "زمان بخش",
        "daily": "روز",
        "theme_preferences": "انتخاب پوسته",
    }
    for key, title in sections.items():
        for row in getattr(report, key):
            dangerous = row.label.lstrip().startswith(("=", "+", "-", "@"))
            label = (
                "'" + row.label
                if dangerous or row.label.startswith(("\t", "\r", "\n"))
                else row.label
            )
            writer.writerow([title, label, row.count, row.seconds])
    purchase = getattr(report, "purchase", None)
    if purchase:

        def safe_label(value):
            return (
                "'" + value
                if value.lstrip().startswith(("=", "+", "-", "@"))
                or value.startswith(("\t", "\r", "\n"))
                else value
            )

        for row in purchase.actions:
            writer.writerow(["مسیر محصول", safe_label(row.label), row.count, 0])
        writer.writerow(
            ["درخواست تماس ثبت‌شده", "همه درخواست‌های این بازه", purchase.callback_requests, 0]
        )
        for row in purchase.callback_statuses:
            writer.writerow(["وضعیت درخواست تماس", safe_label(row.label), row.count, 0])
        for row in purchase.products:
            for key, label in {
                **PURCHASE_ACTIONS,
                "callback_requests": "درخواست تماس ثبت‌شده",
            }.items():
                writer.writerow(
                    [label, safe_label(f"{row.sku} · {row.label}"), getattr(row, key), 0]
                )
    return "\ufeff" + stream.getvalue()
