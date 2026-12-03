CREATE TABLE xp_import_batches (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  mode VARCHAR(20) CHARACTER SET ascii NOT NULL,
  status VARCHAR(20) CHARACTER SET ascii NOT NULL CHECK (status IN ('previewed','applied','rolled_back')),
  original_filename VARCHAR(255) NOT NULL,
  source_key VARCHAR(200) CHARACTER SET ascii NOT NULL,
  file_checksum CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  currency_unit VARCHAR(10) CHARACTER SET ascii NULL,
  mapping_json JSON NOT NULL,
  scope_json JSON NOT NULL,
  summary_json JSON NOT NULL,
  created_by_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at VARCHAR(32) CHARACTER SET ascii NOT NULL,
  applied_at VARCHAR(32) CHARACTER SET ascii NULL,
  rolled_back_at VARCHAR(32) CHARACTER SET ascii NULL,
  INDEX xp_import_created (created_at,id),
  CONSTRAINT xp_import_actor_fk FOREIGN KEY (created_by_id) REFERENCES xp_users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE xp_import_rows (
  batch_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `row_number` INT NOT NULL CHECK (`row_number`>0),
  sku VARCHAR(80) COLLATE utf8mb4_bin NULL,
  action VARCHAR(20) CHARACTER SET ascii NOT NULL CHECK (action IN ('add','update','unchanged','skipped','error')),
  raw_data JSON NOT NULL,
  normalized_data JSON NOT NULL,
  errors JSON NOT NULL,
  before_data JSON NULL,
  after_data JSON NULL,
  applied_at VARCHAR(32) CHARACTER SET ascii NULL,
  PRIMARY KEY (batch_id,`row_number`),
  CONSTRAINT xp_import_row_batch_fk FOREIGN KEY (batch_id) REFERENCES xp_import_batches(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
ALTER TABLE xp_products ADD CONSTRAINT xp_product_import_fk FOREIGN KEY (last_import_batch_id) REFERENCES xp_import_batches(id) ON DELETE RESTRICT;
ALTER TABLE xp_product_prices MODIFY source VARCHAR(80) CHARACTER SET ascii NOT NULL;
ALTER TABLE xp_product_prices ADD import_batch_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL;
ALTER TABLE xp_product_prices ADD CONSTRAINT xp_price_import_fk FOREIGN KEY (import_batch_id) REFERENCES xp_import_batches(id) ON DELETE RESTRICT;
ALTER TABLE xp_hq_inventory ADD import_batch_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL;
ALTER TABLE xp_hq_inventory ADD CONSTRAINT xp_inventory_import_fk FOREIGN KEY (import_batch_id) REFERENCES xp_import_batches(id) ON DELETE RESTRICT;
