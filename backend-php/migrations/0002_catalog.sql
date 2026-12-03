-- Catalog port. Run only through the private migration runner after a verified backup.
-- IDs/SKUs remain stable; no inferred categories, data seeds or publication side effects.
CREATE TABLE xp_catalog_mutex (
  id TINYINT PRIMARY KEY CHECK (id = 1),
  generation BIGINT NOT NULL DEFAULT 0 CHECK (generation >= 0)
) ENGINE=InnoDB;
INSERT INTO xp_catalog_mutex (id,generation) VALUES (1,0);
CREATE TABLE xp_brands (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  name VARCHAR(160) NOT NULL,
  name_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  is_enabled TINYINT NOT NULL DEFAULT 1 CHECK (is_enabled IN (0,1)),
  updated_at VARCHAR(32) CHARACTER SET ascii NOT NULL,
  revision_no BIGINT NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE xp_categories (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  parent_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  parent_key VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin GENERATED ALWAYS AS (IFNULL(RTRIM(parent_id),'ROOT')) STORED,
  name VARCHAR(160) NOT NULL,
  name_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  slug VARCHAR(200) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  level TINYINT NOT NULL CHECK (level BETWEEN 1 AND 3),
  sort_order INT NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  is_enabled TINYINT NOT NULL DEFAULT 1 CHECK (is_enabled IN (0,1)),
  thumbnail_media_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  updated_at VARCHAR(32) CHARACTER SET ascii NOT NULL,
  revision_no BIGINT NOT NULL DEFAULT 1,
  UNIQUE KEY xp_categories_sibling (parent_key,name_key),
  CONSTRAINT xp_categories_parent_fk FOREIGN KEY (parent_id) REFERENCES xp_categories(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE xp_products (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  sku VARCHAR(80) COLLATE utf8mb4_bin NOT NULL UNIQUE,
  name VARCHAR(500) NOT NULL,
  brand_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  category_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  description TEXT NULL,
  specifications JSON NOT NULL,
  availability_status VARCHAR(30) NOT NULL DEFAULT 'عدم نمایش' CHECK (availability_status IN ('موجود','ناموجود','عدم نمایش')),
  visibility_override VARCHAR(10) CHARACTER SET ascii NOT NULL DEFAULT 'hidden' CHECK (visibility_override IN ('inherit','visible','hidden')),
  is_draft TINYINT NOT NULL DEFAULT 1 CHECK (is_draft IN (0,1)),
  archived_at VARCHAR(32) CHARACTER SET ascii NULL,
  updated_at VARCHAR(32) CHARACTER SET ascii NOT NULL,
  revision_no BIGINT NOT NULL DEFAULT 1,
  last_import_batch_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  source_data JSON NOT NULL,
  INDEX xp_products_updated (updated_at,id),
  CONSTRAINT xp_products_brand_fk FOREIGN KEY (brand_id) REFERENCES xp_brands(id) ON DELETE RESTRICT,
  CONSTRAINT xp_products_category_fk FOREIGN KEY (category_id) REFERENCES xp_categories(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE xp_product_prices (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  product_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  amount_rial BIGINT NOT NULL CHECK (amount_rial BETWEEN 0 AND 9000000000000000000),
  source VARCHAR(30) CHARACTER SET ascii NOT NULL,
  source_amount BIGINT NULL CHECK (source_amount >= 0),
  source_currency VARCHAR(10) CHARACTER SET ascii NULL,
  business_date DATE NOT NULL,
  valid_from VARCHAR(32) CHARACTER SET ascii NOT NULL,
  valid_to VARCHAR(32) CHARACTER SET ascii NULL,
  active_product_id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin GENERATED ALWAYS AS (CASE WHEN valid_to IS NULL THEN RTRIM(product_id) ELSE NULL END) STORED,
  UNIQUE KEY xp_prices_one_active (active_product_id),
  INDEX xp_prices_product (product_id,valid_from),
  CONSTRAINT xp_prices_product_fk FOREIGN KEY (product_id) REFERENCES xp_products(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE xp_hq_inventory (
  product_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  quantity INT NULL CHECK (quantity >= 0),
  availability_status VARCHAR(30) NOT NULL CHECK (availability_status IN ('موجود','ناموجود','عدم نمایش')),
  manual_override TINYINT NOT NULL DEFAULT 0 CHECK (manual_override IN (0,1)),
  CONSTRAINT xp_hq_product_fk FOREIGN KEY (product_id) REFERENCES xp_products(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE xp_catalog_audit (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  actor_user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  action VARCHAR(80) CHARACTER SET ascii NOT NULL,
  entity_type VARCHAR(30) CHARACTER SET ascii NOT NULL,
  entity_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  before_data JSON NULL,
  after_data JSON NULL,
  created_at VARCHAR(32) CHARACTER SET ascii NOT NULL,
  INDEX xp_catalog_audit_entity (entity_type,entity_id,created_at),
  CONSTRAINT xp_catalog_audit_actor_fk FOREIGN KEY (actor_user_id) REFERENCES xp_users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
