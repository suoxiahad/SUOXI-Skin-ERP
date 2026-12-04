-- Migration 0011: Medical Documents & Clinical Attachments Enhancements
-- Adds patient_code, branch_id, paired before/after photo support, digital signature storage, and soft-delete audit fields.

ALTER TABLE medical_attachments
  ADD COLUMN IF NOT EXISTS patient_code VARCHAR(80),
  ADD COLUMN IF NOT EXISTS branch_id TEXT,
  ADD COLUMN IF NOT EXISTS before_storage_path TEXT,
  ADD COLUMN IF NOT EXISTS before_file_url TEXT,
  ADD COLUMN IF NOT EXISTS signature_storage_path TEXT,
  ADD COLUMN IF NOT EXISTS signature_url TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_attachments_branch_active
  ON medical_attachments(branch_id, created_at DESC)
  WHERE deleted_at IS NULL;
