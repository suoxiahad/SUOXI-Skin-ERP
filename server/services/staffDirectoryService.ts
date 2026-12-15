/**
 * SUOXI Skin Care & Aesthetic Center CRM
 * 300+ Staff Employee Directory & Staff Discount (Own / Refer) Verification Service
 */

import crypto from 'node:crypto';
import type {
  StaffDirectoryEmployee,
  StaffDiscountVerifyResult,
  User,
} from '../../src/types/index.ts';
import { pgQuery, withPgTransaction } from '../db/pgPool.ts';
import { pgLogAuditEvent, toIsoString } from '../repositories/pgHelpers.ts';
import { pgOpsSettingsRepo } from '../repositories/pgOpsSettingsRepo.ts';
import { getDhakaTodayIso } from '../utils/policyHelpers.ts';

let schemaEnsuredPromise: Promise<void> | null = null;

export async function ensureStaffDirectorySchema(): Promise<void> {
  if (!schemaEnsuredPromise) {
    schemaEnsuredPromise = (async () => {
      await pgQuery(`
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
      `);
      await pgQuery(
        `CREATE INDEX IF NOT EXISTS idx_staff_dir_emp_upper ON staff_employee_directory (UPPER(employee_id));`
      );
      await pgQuery(
        `CREATE INDEX IF NOT EXISTS idx_staff_dir_status ON staff_employee_directory (status);`
      );
      await pgQuery(
        `ALTER TABLE invoices ADD COLUMN IF NOT EXISTS discount_category VARCHAR(32) NOT NULL DEFAULT 'general';`
      );
      await pgQuery(
        `ALTER TABLE invoices ADD COLUMN IF NOT EXISTS staff_employee_id VARCHAR(64);`
      );
      await pgQuery(
        `ALTER TABLE invoices ADD COLUMN IF NOT EXISTS staff_employee_name VARCHAR(255);`
      );
      await pgQuery(
        `ALTER TABLE invoices ADD COLUMN IF NOT EXISTS staff_department VARCHAR(160);`
      );
      await pgQuery(
        `ALTER TABLE invoices ADD COLUMN IF NOT EXISTS discount_authorized_by VARCHAR(255);`
      );
      await pgQuery(
        `CREATE INDEX IF NOT EXISTS idx_invoices_staff_discount_month ON invoices (discount_category, UPPER(staff_employee_id), created_at);`
      );
    })().catch((err) => {
      schemaEnsuredPromise = null;
      throw err;
    });
  }
  return schemaEnsuredPromise;
}

export function normalizeEmployeeCode(raw: string | undefined | null): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

function getDhakaMonthBounds(todayIso = getDhakaTodayIso()): {
  monthLabel: string;
  startUtcIso: string;
  endUtcIso: string;
} {
  const monthLabel = todayIso.slice(0, 7); // YYYY-MM
  const [yStr, mStr] = monthLabel.split('-');
  const year = Number(yStr);
  const monthIdx = Number(mStr) - 1; // 0-based
  // Asia/Dhaka is fixed UTC+6 (no DST)
  const startUtcMs = Date.UTC(year, monthIdx, 1, 0, 0, 0) - 6 * 3600_000;
  const endUtcMs = Date.UTC(year, monthIdx + 1, 1, 0, 0, 0) - 6 * 3600_000;
  return {
    monthLabel,
    startUtcIso: new Date(startUtcMs).toISOString(),
    endUtcIso: new Date(endUtcMs).toISOString(),
  };
}

function mapDirectoryRow(
  row: Record<string, unknown>,
  usageMap?: Map<string, { own: number; refer: number }>
): StaffDirectoryEmployee {
  const empId = String(row.employee_id || '');
  const usage = usageMap?.get(empId.toUpperCase()) || { own: 0, refer: 0 };
  return {
    id: String(row.id),
    employeeId: empId,
    fullName: String(row.full_name || ''),
    department: row.department ? String(row.department) : '',
    designation: row.designation ? String(row.designation) : '',
    phone: row.phone ? String(row.phone) : '',
    branchName: row.branch_name ? String(row.branch_name) : '',
    status: String(row.status || 'active').toLowerCase() === 'inactive' ? 'inactive' : 'active',
    notes: row.notes ? String(row.notes) : '',
    ownUsedThisMonth: usage.own,
    referUsedThisMonth: usage.refer,
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

async function getMonthlyStaffDiscountUsageMap(
  employeeIdFilter?: string
): Promise<{ monthLabel: string; usageMap: Map<string, { own: number; refer: number }> }> {
  await ensureStaffDirectorySchema();
  const { monthLabel, startUtcIso, endUtcIso } = getDhakaMonthBounds();

  const res = employeeIdFilter
    ? await pgQuery<{ emp_id: string; discount_category: string; cnt: number }>(
        `
        SELECT UPPER(staff_employee_id) AS emp_id, discount_category, COUNT(*)::int AS cnt
        FROM invoices
        WHERE status <> 'void'
          AND discount_category IN ('staff_own', 'staff_refer')
          AND staff_employee_id IS NOT NULL
          AND UPPER(staff_employee_id) = $1
          AND created_at >= $2::timestamptz
          AND created_at < $3::timestamptz
        GROUP BY UPPER(staff_employee_id), discount_category
        `,
        [normalizeEmployeeCode(employeeIdFilter), startUtcIso, endUtcIso]
      )
    : await pgQuery<{ emp_id: string; discount_category: string; cnt: number }>(
        `
        SELECT UPPER(staff_employee_id) AS emp_id, discount_category, COUNT(*)::int AS cnt
        FROM invoices
        WHERE status <> 'void'
          AND discount_category IN ('staff_own', 'staff_refer')
          AND staff_employee_id IS NOT NULL
          AND created_at >= $1::timestamptz
          AND created_at < $2::timestamptz
        GROUP BY UPPER(staff_employee_id), discount_category
        `,
        [startUtcIso, endUtcIso]
      );

  const usageMap = new Map<string, { own: number; refer: number }>();
  for (const row of res.rows) {
    const key = String(row.emp_id || '').toUpperCase();
    if (!key) continue;
    const prev = usageMap.get(key) || { own: 0, refer: 0 };
    if (row.discount_category === 'staff_own') {
      prev.own = Number(row.cnt || 0);
    } else if (row.discount_category === 'staff_refer') {
      prev.refer = Number(row.cnt || 0);
    }
    usageMap.set(key, prev);
  }
  return { monthLabel, usageMap };
}

export async function listStaffDirectory(params?: {
  search?: string;
  status?: string;
}): Promise<StaffDirectoryEmployee[]> {
  await ensureStaffDirectorySchema();
  const conditions: string[] = [];
  const values: unknown[] = [];

  if (params?.status && params.status !== 'all') {
    values.push(params.status.toLowerCase());
    conditions.push(`status = $${values.length}`);
  }
  if (params?.search && params.search.trim()) {
    values.push(`%${params.search.trim()}%`);
    const p = `$${values.length}`;
    conditions.push(
      `(employee_id ILIKE ${p} OR full_name ILIKE ${p} OR department ILIKE ${p} OR designation ILIKE ${p} OR phone ILIKE ${p})`
    );
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const [dirRes, { usageMap }] = await Promise.all([
    pgQuery(`SELECT * FROM staff_employee_directory ${whereClause} ORDER BY employee_id ASC`, values),
    getMonthlyStaffDiscountUsageMap(),
  ]);

  return dirRes.rows.map((r) => mapDirectoryRow(r, usageMap));
}

export async function upsertStaffDirectoryEmployee(
  input: {
    id?: string;
    employeeId: string;
    fullName: string;
    department?: string;
    designation?: string;
    phone?: string;
    branchName?: string;
    status?: 'active' | 'inactive';
    notes?: string;
  },
  actor: User,
  ipAddress: string
): Promise<StaffDirectoryEmployee> {
  await ensureStaffDirectorySchema();
  const employeeId = normalizeEmployeeCode(input.employeeId);
  const fullName = String(input.fullName || '').trim();
  if (!employeeId || !fullName) {
    const err = new Error('Employee ID and Full Name are required.') as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }

  const id = input.id || `sdir-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const status = input.status === 'inactive' ? 'inactive' : 'active';

  const res = await pgQuery(
    `
    INSERT INTO staff_employee_directory (
      id, employee_id, full_name, department, designation, phone, branch_name, status, notes, created_at, updated_at
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW(), NOW())
    ON CONFLICT (employee_id)
    DO UPDATE SET
      full_name = EXCLUDED.full_name,
      department = EXCLUDED.department,
      designation = EXCLUDED.designation,
      phone = EXCLUDED.phone,
      branch_name = EXCLUDED.branch_name,
      status = EXCLUDED.status,
      notes = EXCLUDED.notes,
      updated_at = NOW()
    RETURNING *
    `,
    [
      id,
      employeeId,
      fullName,
      String(input.department || '').trim(),
      String(input.designation || '').trim(),
      String(input.phone || '').trim(),
      String(input.branchName || '').trim(),
      status,
      String(input.notes || '').trim(),
    ]
  );

  await pgLogAuditEvent(
    actor,
    'STAFF_DIRECTORY_SAVED',
    'staff_directory',
    String(res.rows[0].id),
    `Saved Employee ID ${employeeId} (${fullName}) [${status}]`,
    ipAddress
  );

  const { usageMap } = await getMonthlyStaffDiscountUsageMap(employeeId);
  return mapDirectoryRow(res.rows[0], usageMap);
}

export async function bulkImportStaffDirectory(
  rows: Array<{
    employeeId: string;
    fullName: string;
    department?: string;
    designation?: string;
    phone?: string;
    branchName?: string;
    status?: 'active' | 'inactive';
  }>,
  actor: User,
  ipAddress: string
): Promise<{ totalProcessed: number; inserted: number; updated: number; skipped: number }> {
  await ensureStaffDirectorySchema();

  const deduped = new Map<
    string,
    {
      employeeId: string;
      fullName: string;
      department: string;
      designation: string;
      phone: string;
      branchName: string;
      status: 'active' | 'inactive';
    }
  >();

  let skipped = 0;
  for (const row of rows) {
    const employeeId = normalizeEmployeeCode(row.employeeId);
    const fullName = String(row.fullName || '').trim();
    if (!employeeId || !fullName) {
      skipped += 1;
      continue;
    }
    const rawStatus = String(row.status || 'active').trim().toLowerCase();
    deduped.set(employeeId, {
      employeeId,
      fullName,
      department: String(row.department || '').trim(),
      designation: String(row.designation || '').trim(),
      phone: String(row.phone || '').trim(),
      branchName: String(row.branchName || '').trim(),
      status: rawStatus === 'inactive' || rawStatus === 'disabled' ? 'inactive' : 'active',
    });
  }

  const entries = Array.from(deduped.values());
  if (entries.length === 0) {
    const err = new Error('No valid employee rows (Employee ID and Full Name) found to import.') as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }

  let inserted = 0;
  let updated = 0;

  await withPgTransaction(async (client) => {
    const existingRes = await client.query<{ employee_id: string }>(
      `SELECT employee_id FROM staff_employee_directory WHERE employee_id = ANY($1::varchar[])`,
      [entries.map((e) => e.employeeId)]
    );
    const existingSet = new Set(existingRes.rows.map((r) => String(r.employee_id).toUpperCase()));

    for (const item of entries) {
      if (existingSet.has(item.employeeId)) {
        updated += 1;
      } else {
        inserted += 1;
      }
      const id = `sdir-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
      await client.query(
        `
        INSERT INTO staff_employee_directory (
          id, employee_id, full_name, department, designation, phone, branch_name, status, created_at, updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW())
        ON CONFLICT (employee_id)
        DO UPDATE SET
          full_name = EXCLUDED.full_name,
          department = EXCLUDED.department,
          designation = EXCLUDED.designation,
          phone = EXCLUDED.phone,
          branch_name = EXCLUDED.branch_name,
          status = EXCLUDED.status,
          updated_at = NOW()
        `,
        [
          id,
          item.employeeId,
          item.fullName,
          item.department,
          item.designation,
          item.phone,
          item.branchName,
          item.status,
        ]
      );
    }
  });

  await pgLogAuditEvent(
    actor,
    'STAFF_DIRECTORY_BULK_IMPORT',
    'staff_directory',
    'bulk-import',
    `Bulk imported ${entries.length} employee IDs (${inserted} new, ${updated} updated, ${skipped} skipped)`,
    ipAddress
  );

  return {
    totalProcessed: entries.length,
    inserted,
    updated,
    skipped,
  };
}

export async function toggleStaffDirectoryStatus(
  id: string,
  status: 'active' | 'inactive',
  actor: User,
  ipAddress: string
): Promise<StaffDirectoryEmployee | null> {
  await ensureStaffDirectorySchema();
  const res = await pgQuery(
    `UPDATE staff_employee_directory SET status = $2, updated_at = NOW() WHERE id = $1 RETURNING *`,
    [id, status]
  );
  if (res.rowCount === 0) return null;
  const row = res.rows[0];
  await pgLogAuditEvent(
    actor,
    'STAFF_DIRECTORY_STATUS_CHANGED',
    'staff_directory',
    id,
    `Changed Employee ID ${row.employee_id} (${row.full_name}) status to ${status}`,
    ipAddress
  );
  const { usageMap } = await getMonthlyStaffDiscountUsageMap(String(row.employee_id));
  return mapDirectoryRow(row, usageMap);
}

export async function deleteStaffDirectoryEmployee(
  id: string,
  actor: User,
  ipAddress: string
): Promise<{ deleted: boolean; id: string } | null> {
  await ensureStaffDirectorySchema();
  const res = await pgQuery(
    `DELETE FROM staff_employee_directory WHERE id = $1 RETURNING id, employee_id, full_name`,
    [id]
  );
  if (res.rowCount === 0) return null;
  const row = res.rows[0];
  await pgLogAuditEvent(
    actor,
    'STAFF_DIRECTORY_DELETED',
    'staff_directory',
    id,
    `Removed Employee ID ${row.employee_id} (${row.full_name}) from Staff Directory`,
    ipAddress
  );
  return { deleted: true, id };
}

export async function verifyStaffEmployeeForDiscount(params: {
  employeeId: string;
  discountCategory: 'staff_own' | 'staff_refer';
}): Promise<StaffDiscountVerifyResult> {
  await ensureStaffDirectorySchema();
  const normalized = normalizeEmployeeCode(params.employeeId);
  if (!normalized) {
    const err = new Error('Please enter a valid Staff Employee ID.') as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }

  let matched: {
    employeeId: string;
    fullName: string;
    department: string;
    designation: string;
    phone: string;
    branchName: string;
    status: 'active' | 'inactive';
    source: 'directory' | 'staff_user';
  } | null = null;

  const dirRes = await pgQuery(
    `SELECT employee_id, full_name, department, designation, phone, branch_name, status FROM staff_employee_directory WHERE UPPER(employee_id) = $1 LIMIT 1`,
    [normalized]
  );
  if (dirRes.rows.length > 0) {
    const r = dirRes.rows[0];
    matched = {
      employeeId: String(r.employee_id),
      fullName: String(r.full_name),
      department: String(r.department || ''),
      designation: String(r.designation || ''),
      phone: String(r.phone || ''),
      branchName: String(r.branch_name || ''),
      status: String(r.status || 'active').toLowerCase() === 'inactive' ? 'inactive' : 'active',
      source: 'directory',
    };
  } else {
    // Fallback to active/inactive CRM staff accounts with employee_id
    const usrRes = await pgQuery(
      `SELECT employee_id, name, role, designation, phone, branch_name, status FROM users WHERE employee_id IS NOT NULL AND UPPER(employee_id) = $1 LIMIT 1`,
      [normalized]
    );
    if (usrRes.rows.length > 0) {
      const u = usrRes.rows[0];
      matched = {
        employeeId: String(u.employee_id),
        fullName: String(u.name),
        department: String(u.role || '').replace('_', ' '),
        designation: String(u.designation || u.role || ''),
        phone: String(u.phone || ''),
        branchName: String(u.branch_name || ''),
        status: String(u.status || 'active').toLowerCase() === 'active' ? 'active' : 'inactive',
        source: 'staff_user',
      };
    }
  }

  if (!matched) {
    const err = new Error(
      `Employee ID '${normalized}' was not found in the 300+ Staff Directory or CRM Users.`
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = 404;
    err.code = 'STAFF_ID_NOT_FOUND';
    throw err;
  }

  if (matched.status !== 'active') {
    const err = new Error(
      `Employee ID '${matched.employeeId}' (${matched.fullName}) is currently inactive and ineligible for staff discounts.`
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = 403;
    err.code = 'STAFF_INACTIVE';
    throw err;
  }

  const [{ monthLabel, usageMap }, secSettings] = await Promise.all([
    getMonthlyStaffDiscountUsageMap(matched.employeeId),
    pgOpsSettingsRepo.getSecuritySettings(),
  ]);

  const usage = usageMap.get(matched.employeeId.toUpperCase()) || { own: 0, refer: 0 };
  const isOwn = params.discountCategory === 'staff_own';

  const maxAllowedPercent = isOwn
    ? Number(secSettings.staffOwnMaxDiscountPercent ?? 25)
    : Number(secSettings.staffReferMaxDiscountPercent ?? 10);

  const monthlyLimit = isOwn
    ? Number(secSettings.staffOwnMonthlyUsageLimit ?? 2)
    : Number(secSettings.staffReferMonthlyUsageLimit ?? 5);

  const usedThisMonth = isOwn ? usage.own : usage.refer;
  const remainingThisMonth = monthlyLimit > 0 ? Math.max(0, monthlyLimit - usedThisMonth) : null;
  const monthlyLimitExceeded = monthlyLimit > 0 && usedThisMonth >= monthlyLimit;

  return {
    employeeId: matched.employeeId,
    fullName: matched.fullName,
    department: matched.department,
    designation: matched.designation,
    phone: matched.phone,
    branchName: matched.branchName,
    status: matched.status,
    source: matched.source,
    discountCategory: params.discountCategory,
    maxAllowedPercent,
    monthlyLimit,
    usedThisMonth,
    remainingThisMonth,
    monthlyLimitExceeded,
    ownUsedThisMonth: usage.own,
    referUsedThisMonth: usage.refer,
    currentMonthLabel: monthLabel,
  };
}
