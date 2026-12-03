ALTER TABLE xp_users ADD updated_at VARCHAR(32) CHARACTER SET ascii NULL;
ALTER TABLE xp_users ADD last_login_at VARCHAR(32) CHARACTER SET ascii NULL;
ALTER TABLE xp_users ADD revision_no BIGINT NOT NULL DEFAULT 1;
UPDATE xp_users SET updated_at=DATE_FORMAT(UTC_TIMESTAMP(6),'%Y-%m-%dT%H:%i:%s.%fZ') WHERE updated_at IS NULL;
