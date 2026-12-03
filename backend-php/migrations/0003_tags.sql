CREATE TABLE xp_tags (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  name_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  revision_no BIGINT NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE xp_product_tags (
  product_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  tag_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  PRIMARY KEY (product_id,tag_id),
  CONSTRAINT xp_product_tags_product_fk FOREIGN KEY (product_id) REFERENCES xp_products(id) ON DELETE RESTRICT,
  CONSTRAINT xp_product_tags_tag_fk FOREIGN KEY (tag_id) REFERENCES xp_tags(id) ON DELETE RESTRICT
) ENGINE=InnoDB;
