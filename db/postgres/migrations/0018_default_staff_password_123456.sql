-- =============================================================================
-- 0018_default_staff_password_123456.sql
-- Sets the initial default password ('123456', Argon2id-hashed) on all
-- previously created staff accounts (non-super_admin and any account missing a
-- password hash) and clears forced password-rotation flags once via a marker in
-- clinic_settings so subsequent user password changes are preserved.
-- =============================================================================

UPDATE users
SET password_hash = '$argon2id$v=19$m=65536,t=3,p=4$e3uqT8bNF3Iy2bJYzDGKmg$x6mQ3UNEppq5APyoqZfJ1NsO959p2X+v7jQLreUiCDQ',
    must_change_password = FALSE,
    password_changed_at = NOW(),
    updated_at = NOW()
WHERE role <> 'super_admin'
   OR password_hash IS NULL
   OR TRIM(password_hash) = '';

INSERT INTO clinic_settings (setting_key, value, updated_at)
VALUES (
  'staff_default_pwd_123456_backfill',
  '{"applied":true,"source":"migration_0018"}'::jsonb,
  NOW()
)
ON CONFLICT (setting_key) DO NOTHING;
