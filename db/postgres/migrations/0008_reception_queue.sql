-- =============================================================================
-- SUOXI Skin Care & Aesthetic Center ERP (Dhaka, Bangladesh)
-- PostgreSQL Migration 0008: Live Reception Check-In & Lounge Queue Board
-- =============================================================================

CREATE TABLE IF NOT EXISTS reception_queue (
  id TEXT PRIMARY KEY,
  token_number VARCHAR(24) NOT NULL,
  queue_date DATE NOT NULL DEFAULT CURRENT_DATE,
  branch_id TEXT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  patient_name VARCHAR(255) NOT NULL,
  patient_phone VARCHAR(50) NOT NULL DEFAULT '',
  appointment_id TEXT REFERENCES appointments(id) ON DELETE SET NULL,
  doctor_id TEXT,
  doctor_name VARCHAR(255) NOT NULL DEFAULT '',
  room_name VARCHAR(150) NOT NULL DEFAULT '',
  service_category VARCHAR(150) NOT NULL DEFAULT 'Aesthetic Consultation',
  status VARCHAR(40) NOT NULL DEFAULT 'Waiting in Lounge'
    CHECK (status IN ('Waiting in Lounge', 'In Consultation', 'At Billing Desk', 'Completed', 'Cancelled')),
  check_in_time VARCHAR(40) NOT NULL DEFAULT '',
  fitzpatrick_scale VARCHAR(80),
  allergies JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reception_queue_branch_date
  ON reception_queue(branch_id, queue_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_reception_queue_patient
  ON reception_queue(patient_id);
