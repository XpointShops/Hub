CREATE TABLE xp_contact_mutex (id INT PRIMARY KEY CHECK(id=1)) ENGINE=InnoDB;
INSERT INTO xp_contact_mutex(id) VALUES(1);
CREATE TABLE xp_contact_buckets (
 bucket_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 window_started BIGINT NOT NULL,
 received_count INT NOT NULL CHECK(received_count>0)
) ENGINE=InnoDB;
CREATE TABLE xp_contact_requests (
 id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 request_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
 payload_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 product_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
 product_sku VARCHAR(80) NOT NULL,
 product_name VARCHAR(500) NOT NULL,
 snapshot_version VARCHAR(67) CHARACTER SET ascii NOT NULL,
 phone VARCHAR(11) CHARACTER SET ascii NULL,
 status VARCHAR(16) CHARACTER SET ascii NOT NULL CHECK(status IN('new','following','contacted','closed','erased','expired')),
 note VARCHAR(1000) NULL,
 consent_version VARCHAR(40) CHARACTER SET ascii NOT NULL,
 consent_at VARCHAR(32) CHARACTER SET ascii NOT NULL,
 expires_at VARCHAR(32) CHARACTER SET ascii NOT NULL,
 created_at VARCHAR(32) CHARACTER SET ascii NOT NULL,
 updated_at VARCHAR(32) CHARACTER SET ascii NOT NULL,
 revision_no BIGINT NOT NULL DEFAULT 1,
 INDEX xp_contact_created(created_at,id),
 INDEX xp_contact_expiry(expires_at),
 INDEX xp_contact_phone(phone),
 CONSTRAINT xp_contact_product_fk FOREIGN KEY(product_id) REFERENCES xp_products(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
CREATE TABLE xp_customers (
 id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 phone VARCHAR(11) CHARACTER SET ascii NULL UNIQUE,
 full_name VARCHAR(120) NULL,
 request_count INT NOT NULL CHECK(request_count>0),
 consent_version VARCHAR(40) CHARACTER SET ascii NOT NULL,
 consent_at VARCHAR(32) CHARACTER SET ascii NOT NULL,
 first_requested_at VARCHAR(32) CHARACTER SET ascii NOT NULL,
 last_requested_at VARCHAR(32) CHARACTER SET ascii NOT NULL,
 updated_at VARCHAR(32) CHARACTER SET ascii NOT NULL,
 erased_at VARCHAR(32) CHARACTER SET ascii NULL,
 revision_no BIGINT NOT NULL DEFAULT 1,
 INDEX xp_customer_last(last_requested_at,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
