-- =============================================================================
-- Migration 0006: Follow-up Continuity, Therapist Next Session Dates & Dynamic CRM Sync
-- =============================================================================

ALTER TABLE consultations
  ADD COLUMN IF NOT EXISTS visit_type VARCHAR(30) DEFAULT 'New',
  ADD COLUMN IF NOT EXISTS previous_prescription_id TEXT;

ALTER TABLE prescriptions
  ADD COLUMN IF NOT EXISTS visit_type VARCHAR(30) DEFAULT 'New',
  ADD COLUMN IF NOT EXISTS previous_prescription_id TEXT;

ALTER TABLE package_deductions
  ADD COLUMN IF NOT EXISTS next_session_date DATE,
  ADD COLUMN IF NOT EXISTS next_session_notes TEXT;

ALTER TABLE call_center_tasks
  ADD COLUMN IF NOT EXISTS branch_id TEXT,
  ADD COLUMN IF NOT EXISTS source_type VARCHAR(40) DEFAULT 'appointment',
  ADD COLUMN IF NOT EXISTS source_id TEXT,
  ADD COLUMN IF NOT EXISTS is_auto_generated BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_call_tasks_source
  ON call_center_tasks(source_type, source_id);

CREATE INDEX IF NOT EXISTS idx_call_tasks_next_followup
  ON call_center_tasks(next_followup_date, call_status);
