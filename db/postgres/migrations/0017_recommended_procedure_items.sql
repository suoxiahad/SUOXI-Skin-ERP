-- =============================================================================
-- 0017_recommended_procedure_items.sql
-- Stores structured procedure selections (treatmentId, category, unitPriceBDT,
-- sessions) alongside recommended_procedures text labels so multi-category
-- treatments with identical names remain uniquely identifiable and carry exact
-- session counts to Cashier billing.
-- =============================================================================

ALTER TABLE consultations
  ADD COLUMN IF NOT EXISTS recommended_procedure_items JSONB DEFAULT '[]'::jsonb;

ALTER TABLE prescriptions
  ADD COLUMN IF NOT EXISTS recommended_procedure_items JSONB DEFAULT '[]'::jsonb;
