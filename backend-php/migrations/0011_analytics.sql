CREATE TABLE xp_usage_mutex(id INT PRIMARY KEY CHECK(id=1)) ENGINE=InnoDB;
INSERT INTO xp_usage_mutex(id) VALUES(1);
CREATE TABLE xp_usage_buckets(
 bucket_key CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 window_started BIGINT NOT NULL,
 received_count INT NOT NULL CHECK(received_count>0)
) ENGINE=InnoDB;
CREATE TABLE xp_usage_events(
 id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 event_name VARCHAR(40) CHARACTER SET ascii NOT NULL,
 anonymous_visit CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 product_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
 category_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
 branch_code VARCHAR(40) CHARACTER SET ascii NULL,
 occurred_at VARCHAR(32) CHARACTER SET ascii NOT NULL,
 occurred_on CHAR(10) CHARACTER SET ascii NOT NULL,
 properties JSON NOT NULL,
 INDEX xp_usage_day(occurred_on,event_name),
 INDEX xp_usage_product(product_id,occurred_on),
 INDEX xp_usage_category(category_id,occurred_on)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
