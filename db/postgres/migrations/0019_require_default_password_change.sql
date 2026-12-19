-- =============================================================================
-- 0019_require_default_password_change.sql
-- Enforces first-login password rotation (must_change_password = TRUE) for
-- accounts that still hold the migration-0018 default '123456' password hash.
-- =============================================================================

UPDATE users
SET must_change_password = TRUE,
    updated_at = NOW()
WHERE password_hash = '$argon2id$v=19$m=65536,t=3,p=4$e3uqT8bNF3Iy2bJYzDGKmg$x6mQ3UNEppq5APyoqZfJ1NsO959p2X+v7jQLreUiCDQ'
  AND must_change_password = FALSE;
