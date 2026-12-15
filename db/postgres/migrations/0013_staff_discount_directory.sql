-- Migration 0013: 300+ Staff Employee Directory & Invoice Staff Discount Audit Columns

CREATE TABLE IF NOT EXISTS staff_employee_directory (
  id TEXT PRIMARY KEY,
  employee_id VARCHAR(64) NOT NULL UNIQUE,
  full_name VARCHAR(255) NOT NULL,
  department VARCHAR(160) DEFAULT '',
  designation VARCHAR(160) DEFAULT '',
  phone VARCHAR(40) DEFAULT '',
  branch_name VARCHAR(120) DEFAULT '',
  status VARCHAR(24) NOT NULL DEFAULT 'active',
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_staff_dir_emp_upper ON staff_employee_directory (UPPER(employee_id));
CREATE INDEX IF NOT EXISTS idx_staff_dir_status ON staff_employee_directory (status);

ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS discount_category VARCHAR(32) NOT NULL DEFAULT 'general';

ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS staff_employee_id VARCHAR(64);

ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS staff_employee_name VARCHAR(255);

ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS staff_department VARCHAR(160);

ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS discount_authorized_by VARCHAR(255);

CREATE INDEX IF NOT EXISTS idx_invoices_staff_discount_month
  ON invoices (discount_category, UPPER(staff_employee_id), created_at);
