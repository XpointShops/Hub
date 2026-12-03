CREATE TABLE xp_campaigns (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  title VARCHAR(250) NOT NULL,
  description TEXT NULL,
  cta_text VARCHAR(120) NULL,
  cta_url VARCHAR(1000) NULL,
  placement VARCHAR(20) CHARACTER SET ascii NOT NULL CHECK (placement IN ('banner','festival')),
  starts_at VARCHAR(32) CHARACTER SET ascii NULL,
  ends_at VARCHAR(32) CHARACTER SET ascii NULL,
  is_enabled TINYINT NOT NULL DEFAULT 0 CHECK (is_enabled IN (0,1)),
  media_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  product_ids JSON NOT NULL,
  created_at VARCHAR(32) CHARACTER SET ascii NOT NULL,
  updated_at VARCHAR(32) CHARACTER SET ascii NOT NULL,
  revision_no BIGINT NOT NULL DEFAULT 1,
  CONSTRAINT xp_campaign_media_fk FOREIGN KEY (media_id) REFERENCES xp_media_assets(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE xp_documents (
  kind VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  draft JSON NULL,
  published JSON NULL,
  revision_no BIGINT NOT NULL DEFAULT 1,
  updated_at VARCHAR(32) CHARACTER SET ascii NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
