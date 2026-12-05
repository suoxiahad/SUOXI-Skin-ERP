-- 0012_login_otp_sms_template.sql
-- Seed default editable Staff 2FA Login OTP SMS template so Login OTP messages are never hardcoded.

INSERT INTO sms_templates (id, name, category, msg_type, label, content, variables, is_default, updated_at)
VALUES (
  'tmpl-sms-login-otp',
  'Staff 2FA Login OTP',
  'security',
  'text',
  'transactional',
  '{{clinic_name}} Login OTP: {{otp_code}}. Valid for {{expires_in_minutes}} minutes. Do not share.',
  '["{{clinic_name}}","{{otp_code}}","{{expires_in_minutes}}","{{staff_name}}"]'::jsonb,
  TRUE,
  NOW()
)
ON CONFLICT (id) DO NOTHING;
