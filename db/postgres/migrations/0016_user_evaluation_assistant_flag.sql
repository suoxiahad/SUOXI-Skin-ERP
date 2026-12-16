-- =============================================================================
-- 0016_user_evaluation_assistant_flag.sql
-- Adds explicit opt-in designation flag (`is_evaluation_assistant`) so only
-- designated staff selected in User Management -> Staff Directory appear in
-- the doctor's post-treatment Assistant Evaluation picker.
-- =============================================================================

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS is_evaluation_assistant BOOLEAN NOT NULL DEFAULT FALSE;

-- Pre-enable existing therapists by default so legacy therapist accounts remain selectable
UPDATE users
SET is_evaluation_assistant = TRUE
WHERE role = 'therapist' AND is_evaluation_assistant = FALSE;
