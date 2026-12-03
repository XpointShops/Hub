CREATE TABLE xp_snapshots (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  version VARCHAR(67) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  state VARCHAR(30) CHARACTER SET ascii NOT NULL CHECK (state IN ('prepared','activation_pending','published','activation_failed')),
  source_revision CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  checksum_sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  product_count INT NOT NULL CHECK (product_count BETWEEN 0 AND 20000),
  created_at VARCHAR(32) CHARACTER SET ascii NOT NULL,
  published_at VARCHAR(32) CHARACTER SET ascii NULL,
  requested_token CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
  requested_by_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  CONSTRAINT xp_snapshot_actor_fk FOREIGN KEY (requested_by_id) REFERENCES xp_users(id) ON DELETE RESTRICT
) ENGINE=InnoDB;
