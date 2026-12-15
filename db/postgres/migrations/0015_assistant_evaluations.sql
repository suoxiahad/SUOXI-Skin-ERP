-- Migration 0015: Doctor-to-Assistant Post-Treatment Evaluation & Incident Reporting

CREATE TABLE IF NOT EXISTS assistant_evaluations (
  id TEXT PRIMARY KEY,
  evaluation_code VARCHAR(64) NOT NULL UNIQUE,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  branch_name VARCHAR(160) NOT NULL DEFAULT '',
  doctor_id TEXT NOT NULL,
  doctor_name VARCHAR(200) NOT NULL,
  doctor_name_bn VARCHAR(200),
  assistant_id TEXT NOT NULL,
  assistant_name VARCHAR(200) NOT NULL,
  assistant_name_bn VARCHAR(200),
  assistant_designation VARCHAR(200),
  patient_id TEXT NOT NULL,
  patient_code VARCHAR(64),
  patient_name VARCHAR(200) NOT NULL,
  consultation_id TEXT,
  package_deduction_id TEXT,
  treatment_name VARCHAR(255),
  evaluation_date DATE NOT NULL,
  scores JSONB NOT NULL DEFAULT '{}'::jsonb,
  total_obtained NUMERIC(6,2) NOT NULL DEFAULT 0,
  applicable_max INT NOT NULL DEFAULT 100,
  percentage_score NUMERIC(5,1) NOT NULL DEFAULT 0,
  comments TEXT,
  has_critical_incident BOOLEAN NOT NULL DEFAULT FALSE,
  incident_category VARCHAR(64),
  incident_severity VARCHAR(32),
  critical_incident_report TEXT,
  incident_escalated_to_admin BOOLEAN NOT NULL DEFAULT FALSE,
  incident_status VARCHAR(32) DEFAULT 'open',
  incident_resolution_note TEXT,
  incident_resolved_by_name VARCHAR(200),
  incident_resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_asst_eval_branch_date
  ON assistant_evaluations (branch_id, evaluation_date DESC);

CREATE INDEX IF NOT EXISTS idx_asst_eval_assistant_date
  ON assistant_evaluations (assistant_id, evaluation_date DESC);

CREATE INDEX IF NOT EXISTS idx_asst_eval_doctor_date
  ON assistant_evaluations (doctor_id, evaluation_date DESC);

CREATE INDEX IF NOT EXISTS idx_asst_eval_patient
  ON assistant_evaluations (patient_id);

CREATE INDEX IF NOT EXISTS idx_asst_eval_critical
  ON assistant_evaluations (has_critical_incident, incident_status);
