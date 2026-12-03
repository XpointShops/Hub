CREATE TABLE xp_media_assets (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  kind VARCHAR(10) CHARACTER SET ascii NOT NULL CHECK (kind IN ('image','video')),
  original_name VARCHAR(255) NOT NULL,
  content_type VARCHAR(40) CHARACTER SET ascii NOT NULL,
  size_bytes INT NOT NULL CHECK (size_bytes>0),
  width INT NOT NULL CHECK (width>0),
  height INT NOT NULL CHECK (height>0),
  checksum_sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  metadata_json JSON NOT NULL,
  archived TINYINT NOT NULL DEFAULT 0 CHECK (archived IN (0,1)),
  created_at VARCHAR(32) CHARACTER SET ascii NOT NULL,
  updated_at VARCHAR(32) CHARACTER SET ascii NOT NULL,
  revision_no BIGINT NOT NULL DEFAULT 1,
  CHECK ((kind='image' AND content_type='image/webp') OR (kind='video' AND content_type='video/mp4'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE xp_product_media (
  product_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  media_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  role VARCHAR(10) CHARACTER SET ascii NOT NULL CHECK (role IN ('primary','gallery','video')),
  sort_order INT NOT NULL CHECK (sort_order>=0),
  alt_text VARCHAR(500) NULL,
  PRIMARY KEY (product_id,media_id),
  UNIQUE KEY xp_product_media_order (product_id,sort_order),
  CONSTRAINT xp_product_media_product_fk FOREIGN KEY (product_id) REFERENCES xp_products(id) ON DELETE RESTRICT,
  CONSTRAINT xp_product_media_asset_fk FOREIGN KEY (media_id) REFERENCES xp_media_assets(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE xp_media_uses (
  media_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  owner_type VARCHAR(30) CHARACTER SET ascii NOT NULL,
  owner_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  PRIMARY KEY (media_id,owner_type,owner_id),
  CONSTRAINT xp_media_use_asset_fk FOREIGN KEY (media_id) REFERENCES xp_media_assets(id) ON DELETE RESTRICT
) ENGINE=InnoDB;
ALTER TABLE xp_categories ADD CONSTRAINT xp_category_thumbnail_fk FOREIGN KEY (thumbnail_media_id) REFERENCES xp_media_assets(id) ON DELETE RESTRICT;
