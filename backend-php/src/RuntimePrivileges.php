<?php
declare(strict_types=1);
namespace XPoint;

/** Reviewable per-table policy. No DDL, grants, migration ledger or unrestricted DELETE. */
final class RuntimePrivileges
{
    public const READ_TABLES=['xp_schema_migrations'];
    public const WRITE_TABLES=['xp_users','xp_user_sessions','xp_login_buckets','xp_auth_audit','xp_catalog_mutex','xp_brands','xp_categories','xp_products','xp_product_prices','xp_hq_inventory','xp_catalog_audit','xp_tags','xp_product_tags','xp_media_assets','xp_product_media','xp_media_uses','xp_import_batches','xp_import_rows','xp_import_templates','xp_campaigns','xp_documents','xp_snapshots','xp_contact_mutex','xp_contact_buckets','xp_contact_requests','xp_customers','xp_usage_mutex','xp_usage_buckets','xp_usage_events'];
    // Historical rollback only removes an HQ record that did not exist before import.
    public const DELETE_TABLES=['xp_product_tags','xp_product_media','xp_media_uses','xp_hq_inventory','xp_contact_buckets','xp_usage_buckets'];
}
