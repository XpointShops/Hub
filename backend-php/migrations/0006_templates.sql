CREATE TABLE xp_import_templates (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  name_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  configuration JSON NOT NULL,
  is_shared TINYINT NOT NULL DEFAULT 0 CHECK (is_shared IN (0,1)),
  is_archived TINYINT NOT NULL DEFAULT 0 CHECK (is_archived IN (0,1)),
  created_by_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  updated_by_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at VARCHAR(32) CHARACTER SET ascii NOT NULL,
  updated_at VARCHAR(32) CHARACTER SET ascii NOT NULL,
  revision_no BIGINT NOT NULL DEFAULT 1,
  UNIQUE KEY xp_template_creator_name (created_by_id,name_key),
  CONSTRAINT xp_template_creator_fk FOREIGN KEY (created_by_id) REFERENCES xp_users(id) ON DELETE RESTRICT,
  CONSTRAINT xp_template_updater_fk FOREIGN KEY (updated_by_id) REFERENCES xp_users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
