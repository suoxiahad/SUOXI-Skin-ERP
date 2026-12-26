/**
 * SUOXI Skin Care & Aesthetic Center CRM
 * PostgreSQL Repository: Treatment Packages, Non-Duplicate Session Deductions,
 * Billing Invoices, Derived Payments, Voiding & Daily Closing Reports
 *
 * All money and session-count mutations run inside ACID transactions with
 * `SELECT ... FOR UPDATE` row locks and DB-level UNIQUE constraints.
 */

import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import type {
  ClinicExpense,
  ClinicExpenseCategory,
  DailyClosingReport,
  Invoice,
  MasterPackage,
  PackageDeduction,
  PaymentMethod,
  PaymentRecord,
  StaffDiscountCategory,
  TreatmentPackage,
  User,
} from '../../src/types/index.ts';
import { pgQuery, withPgTransaction } from '../db/pgPool.ts';
import { verifyHmacSignature } from '../config/securityConfig.ts';
import {
  applyPackageFinancials,
  generateCode,
  pgLogAuditEvent,
  pgRequireBranch,
  toDateOnly,
  toIsoString,
  toNumber,
} from './pgHelpers.ts';
import { ensureStaffDirectorySchema } from '../services/staffDirectoryService.ts';
import {
  computeBundleSessionAllocations,
  deductAdvanceWalletInTx,
  deriveWalletBalancePg,
  ensureAdvanceWalletSchema,
  reverseAdvanceWalletForInvoiceInTx,
} from '../services/advanceWalletService.ts';
import { upsertAutoFollowupTaskPg } from './pgCallCenterReferralsRepo.ts';

let refundSchemaEnsured = false;
async function ensureRefundEnhancementsSchema(): Promise<void> {
  if (refundSchemaEnsured) return;
  await pgQuery(`
    ALTER TABLE payment_refunds
      ADD COLUMN IF NOT EXISTS refund_type VARCHAR(32) NOT NULL DEFAULT 'payment_refund',
      ADD COLUMN IF NOT EXISTS package_id TEXT,
      ADD COLUMN IF NOT EXISTS returned_items JSONB,
      ADD COLUMN IF NOT EXISTS packaging_intact BOOLEAN,
      ADD COLUMN IF NOT EXISTS policy_override BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS policy_override_note TEXT,
      ADD COLUMN IF NOT EXISTS invoice_number TEXT,
      ADD COLUMN IF NOT EXISTS patient_id TEXT,
      ADD COLUMN IF NOT EXISTS patient_name TEXT;
  `);
  await pgQuery(`
    ALTER TABLE treatment_packages
      ADD COLUMN IF NOT EXISTS refunded_amount_bdt NUMERIC(12,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS closed_reason TEXT;
  `);
  await pgQuery(`
    DO $$
    DECLARE
      c RECORD;
    BEGIN
      FOR c IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'stock_adjustments'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) ILIKE '%adjustment_type%'
      LOOP
        EXECUTE format('ALTER TABLE stock_adjustments DROP CONSTRAINT %I', c.conname);
      END LOOP;
    END $$;
  `);
  await pgQuery(`
    DO $$
    DECLARE
      c RECORD;
    BEGIN
      FOR c IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'treatment_packages'::regclass
          AND contype = 'c'
          AND conname = 'chk_package_session_math'
      LOOP
        EXECUTE format('ALTER TABLE treatment_packages DROP CONSTRAINT %I', c.conname);
      END LOOP;
      ALTER TABLE treatment_packages
        ADD CONSTRAINT chk_package_session_math
        CHECK (completed_sessions + remaining_sessions = total_sessions OR closed_reason IS NOT NULL);
    END $$;
  `);
  refundSchemaEnsured = true;
}

function mapMasterPackageRow(row: Record<string, unknown>): MasterPackage {
  return {
    id: String(row.id),
    code: String(row.code),
    name: String(row.name),
    nameBn: row.name_bn ? String(row.name_bn) : undefined,
    serviceCategory: String(row.service_category),
    totalSessions: toNumber(row.total_sessions, 1),
    regularPriceBDT: toNumber(row.regular_price_bdt, 0),
    packagePriceBDT: toNumber(row.package_price_bdt, 0),
    savingsBDT: toNumber(row.savings_bdt, 0),
    validityMonths: toNumber(row.validity_months, 6),
    minIntervalDays: toNumber(row.min_interval_days, 14),
    description: String(row.description || ''),
    descriptionBn: row.description_bn ? String(row.description_bn) : undefined,
    includedServices: Array.isArray(row.included_services) ? (row.included_services as string[]) : [],
    isActive: row.is_active !== false,
    createdAt: toIsoString(row.created_at),
  };
}

function mapRawPackageRow(row: Record<string, unknown>): TreatmentPackage {
  return {
    id: String(row.id),
    patientId: String(row.patient_id),
    patientName: String(row.patient_name),
    patientPhone: row.patient_phone ? String(row.patient_phone) : undefined,
    patientCode: row.patient_code ? String(row.patient_code) : undefined,
    packageName: String(row.package_name),
    serviceCategory: String(row.service_category),
    totalSessions: toNumber(row.total_sessions, 1),
    completedSessions: toNumber(row.completed_sessions, 0),
    remainingSessions: toNumber(row.remaining_sessions, 0),
    priceBDT: toNumber(row.price_bdt, 0),
    paidAmountBDT: toNumber(row.paid_amount_bdt, 0),
    dueAmountBDT: toNumber(row.due_amount_bdt, 0),
    purchaseDate: toDateOnly(row.purchase_date),
    expiryDate: toDateOnly(row.expiry_date),
    invoiceId: String(row.invoice_id || ''),
    invoiceNumber: row.invoice_number ? String(row.invoice_number) : undefined,
    refundedAmountBDT: toNumber(row.refunded_amount_bdt, 0),
    closedReason: row.closed_reason ? String(row.closed_reason) : undefined,
    status: (row.status as TreatmentPackage['status']) || 'active',
  };
}

function mapPaymentRow(row: Record<string, unknown>): PaymentRecord {
  return {
    id: String(row.id),
    invoiceId: String(row.invoice_id),
    receiptNumber: String(row.receipt_number),
    amountBDT: toNumber(row.amount_bdt, 0),
    method: row.method as PaymentMethod,
    transactionRef: row.transaction_ref ? String(row.transaction_ref) : undefined,
    paidAt: toIsoString(row.paid_at),
    receivedBy: String(row.received_by),
    status: (row.status as PaymentRecord['status']) || 'valid',
    reversalReason: row.reversal_reason ? String(row.reversal_reason) : undefined,
  };
}

function mapInvoiceRow(row: Record<string, unknown>, payments: PaymentRecord[] = []): Invoice {
  return {
    id: String(row.id),
    invoiceNumber: String(row.invoice_number),
    patientId: String(row.patient_id),
    patientName: String(row.patient_name),
    patientPhone: row.patient_phone ? String(row.patient_phone) : undefined,
    patientAge: row.patient_age !== null && row.patient_age !== undefined ? toNumber(row.patient_age) : undefined,
    patientGender: row.patient_gender ? String(row.patient_gender) : undefined,
    patientCode: row.patient_code ? String(row.patient_code) : undefined,
    branchId: String(row.branch_id),
    branchName: String(row.branch_name || ''),
    items: Array.isArray(row.items) ? (row.items as Invoice['items']) : [],
    subtotalBDT: toNumber(row.subtotal_bdt, 0),
    vatPercent: toNumber(row.vat_percent, 0),
    vatAmountBDT: toNumber(row.vat_amount_bdt, 0),
    discountBDT: toNumber(row.discount_bdt, 0),
    totalAmountBDT: toNumber(row.total_amount_bdt, 0),
    paidAmountBDT: toNumber(row.paid_amount_bdt, 0),
    dueAmountBDT: toNumber(row.due_amount_bdt, 0),
    status: (row.status as Invoice['status']) || 'unpaid',
    voidReason: row.void_reason ? String(row.void_reason) : undefined,
    voidedAt: row.voided_at ? toIsoString(row.voided_at) : undefined,
    voidedBy: row.voided_by ? String(row.voided_by) : undefined,
    payments,
    createdAt: toIsoString(row.created_at),
    createdBy: String(row.created_by || ''),
    paymentMethod: row.payment_method ? String(row.payment_method) : undefined,
    bankName: row.bank_name ? String(row.bank_name) : undefined,
    accountNumber: row.account_number ? String(row.account_number) : undefined,
    discountCategory:
      row.discount_category === 'staff_own' || row.discount_category === 'staff_refer'
        ? (row.discount_category as StaffDiscountCategory)
        : 'general',
    staffEmployeeId: row.staff_employee_id ? String(row.staff_employee_id) : undefined,
    staffEmployeeName: row.staff_employee_name ? String(row.staff_employee_name) : undefined,
    staffDepartment: row.staff_department ? String(row.staff_department) : undefined,
    discountAuthorizedBy: row.discount_authorized_by ? String(row.discount_authorized_by) : undefined,
    walletUsedBDT: Number(
      payments
        .filter((p) => p.status === 'valid' && p.method === 'wallet')
        .reduce((s, p) => s + Number(p.amountBDT || 0), 0)
        .toFixed(2)
    ),
  };
}

function mapDeductionRow(row: Record<string, unknown>): PackageDeduction {
  return {
    id: String(row.id),
    packageId: String(row.package_id),
    patientId: String(row.patient_id),
    sessionNumber: toNumber(row.session_number, 1),
    deductedAt: toIsoString(row.deducted_at),
    therapistId: String(row.therapist_id),
    therapistName: String(row.therapist_name),
    treatmentNotes: String(row.treatment_notes || ''),
    machineSettings: row.machine_settings ? String(row.machine_settings) : undefined,
    nextSessionDate: row.next_session_date ? toDateOnly(row.next_session_date) : undefined,
    nextSessionNotes: row.next_session_notes ? String(row.next_session_notes) : undefined,
  };
}

async function getValidPaidForInvoice(invoiceId: string, client?: PoolClient): Promise<number> {
  const sql = `
    SELECT COALESCE(SUM(amount_bdt), 0)::numeric AS paid
    FROM payment_records
    WHERE invoice_id = $1 AND status = 'valid'
  `;
  const res = client ? await client.query(sql, [invoiceId]) : await pgQuery(sql, [invoiceId]);
  return toNumber(res.rows[0]?.paid, 0);
}

async function enrichPackageWithDerivedFinancials(
  pkg: TreatmentPackage,
  client?: PoolClient
): Promise<TreatmentPackage> {
  let derivedPaid = 0;
  if (pkg.invoiceId) {
    const invoicePaid = await getValidPaidForInvoice(pkg.invoiceId, client);
    const sibSql = `
      SELECT id, price_bdt FROM treatment_packages
      WHERE invoice_id = $1 AND status <> 'cancelled' AND status <> 'expired'
    `;
    const sibRes = client ? await client.query(sibSql, [pkg.invoiceId]) : await pgQuery(sibSql, [pkg.invoiceId]);
    if (sibRes.rows.length > 1) {
      const siblingSum = sibRes.rows.reduce((s, r) => s + Math.max(0, toNumber(r.price_bdt, 0)), 0);
      derivedPaid =
        siblingSum > 0
          ? Math.min(pkg.priceBDT, Number(((invoicePaid * pkg.priceBDT) / siblingSum).toFixed(2)))
          : invoicePaid;
    } else {
      derivedPaid = invoicePaid;
    }
  } else {
    derivedPaid = pkg.paidAmountBDT || 0;
  }
  return applyPackageFinancials(pkg, derivedPaid);
}

export const pgBillingPackageRepo = {
  // ---------------------------------------------------------------------------
  // Master Packages
  // ---------------------------------------------------------------------------
  async listMasterPackages(): Promise<MasterPackage[]> {
    const res = await pgQuery('SELECT * FROM master_packages ORDER BY created_at DESC');
    return res.rows.map(mapMasterPackageRow);
  },

  async createMasterPackage(input: {
    name: string;
    nameBn?: string;
    serviceCategory?: string;
    totalSessions: number;
    regularPriceBDT?: number;
    packagePriceBDT: number;
    validityMonths?: number;
    minIntervalDays?: number;
    description?: string;
    descriptionBn?: string;
    includedServices?: string[];
  }): Promise<MasterPackage> {
    const reg = Number(input.regularPriceBDT) || Number(input.packagePriceBDT);
    const pkgPr = Number(input.packagePriceBDT);
    const id = `mpkg-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const code = `PKG-${crypto.randomInt(1000, 9999)}`;
    const res = await pgQuery(
      `
      INSERT INTO master_packages (
        id, code, name, name_bn, service_category, total_sessions,
        regular_price_bdt, package_price_bdt, savings_bdt, validity_months,
        min_interval_days, description, description_bn, included_services, is_active, created_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, TRUE, NOW())
      RETURNING *
      `,
      [
        id,
        code,
        input.name,
        input.nameBn || null,
        input.serviceCategory || 'Skin Care',
        Number(input.totalSessions),
        reg,
        pkgPr,
        Math.max(0, reg - pkgPr),
        Number(input.validityMonths) || 6,
        Number(input.minIntervalDays) || 14,
        input.description || '',
        input.descriptionBn || null,
        JSON.stringify(Array.isArray(input.includedServices) ? input.includedServices : [input.name]),
      ]
    );
    return mapMasterPackageRow(res.rows[0]);
  },

  async updateMasterPackage(
    id: string,
    patch: Partial<{
      name: string;
      nameBn: string;
      serviceCategory: string;
      totalSessions: number;
      regularPriceBDT: number;
      packagePriceBDT: number;
      validityMonths: number;
      minIntervalDays: number;
      description: string;
      descriptionBn: string;
      includedServices: string[];
      isActive: boolean;
    }>
  ): Promise<MasterPackage | null> {
    const existing = await pgQuery('SELECT * FROM master_packages WHERE id = $1', [id]);
    if (existing.rows.length === 0) return null;
    const prev = existing.rows[0];
    const nextReg = patch.regularPriceBDT !== undefined ? Number(patch.regularPriceBDT) : toNumber(prev.regular_price_bdt);
    const nextPkg = patch.packagePriceBDT !== undefined ? Number(patch.packagePriceBDT) : toNumber(prev.package_price_bdt);
    const nextSavings = Math.max(0, nextReg - nextPkg);

    const res = await pgQuery(
      `
      UPDATE master_packages
      SET name = COALESCE($2, name),
          name_bn = COALESCE($3, name_bn),
          service_category = COALESCE($4, service_category),
          total_sessions = COALESCE($5, total_sessions),
          regular_price_bdt = $6,
          package_price_bdt = $7,
          savings_bdt = $8,
          validity_months = COALESCE($9, validity_months),
          min_interval_days = COALESCE($10, min_interval_days),
          description = COALESCE($11, description),
          description_bn = COALESCE($12, description_bn),
          included_services = COALESCE($13::jsonb, included_services),
          is_active = COALESCE($14, is_active)
      WHERE id = $1
      RETURNING *
      `,
      [
        id,
        patch.name ?? null,
        patch.nameBn ?? null,
        patch.serviceCategory ?? null,
        patch.totalSessions !== undefined ? Number(patch.totalSessions) : null,
        nextReg,
        nextPkg,
        nextSavings,
        patch.validityMonths !== undefined ? Number(patch.validityMonths) : null,
        patch.minIntervalDays !== undefined ? Number(patch.minIntervalDays) : null,
        patch.description ?? null,
        patch.descriptionBn ?? null,
        patch.includedServices ? JSON.stringify(patch.includedServices) : null,
        patch.isActive ?? null,
      ]
    );
    return mapMasterPackageRow(res.rows[0]);
  },

  async deleteMasterPackage(id: string): Promise<{ deleted: boolean; id: string } | null> {
    const res = await pgQuery('DELETE FROM master_packages WHERE id = $1 RETURNING id', [id]);
    if ((res.rowCount || 0) === 0) return null;
    return { deleted: true, id };
  },

  // ---------------------------------------------------------------------------
  // Patient Treatment Packages & Session Ledger (ACID)
  // ---------------------------------------------------------------------------
  async listPackages(patientId?: string): Promise<TreatmentPackage[]> {
    await ensureRefundEnhancementsSchema();
    const baseSelect = `
      SELECT
        tp.*,
        p.phone AS patient_phone,
        p.patient_id_code AS patient_code,
        i.invoice_number AS invoice_number
      FROM treatment_packages tp
      LEFT JOIN patients p ON p.id = tp.patient_id
      LEFT JOIN invoices i ON i.id = tp.invoice_id
    `;
    const res = patientId
      ? await pgQuery(`${baseSelect} WHERE tp.patient_id = $1 ORDER BY tp.created_at DESC`, [
          patientId,
        ])
      : await pgQuery(`${baseSelect} ORDER BY tp.created_at DESC`);

    const rawList = res.rows.map(mapRawPackageRow);
    const invIds = Array.from(new Set(rawList.map((p) => p.invoiceId).filter(Boolean)));
    const paidByInvoice = new Map<string, number>();

    if (invIds.length > 0) {
      const payRes = await pgQuery(
        `
        SELECT invoice_id, COALESCE(SUM(amount_bdt), 0)::numeric AS paid
        FROM payment_records
        WHERE invoice_id = ANY($1::text[]) AND status = 'valid'
        GROUP BY invoice_id
        `,
        [invIds]
      );
      for (const r of payRes.rows) {
        paidByInvoice.set(String(r.invoice_id), toNumber(r.paid, 0));
      }
    }

    const pkgIds = rawList.map((p) => p.id).filter(Boolean);
    const nextSessionByPkg = new Map<string, { date: string; notes?: string }>();
    if (pkgIds.length > 0) {
      const nextRes = await pgQuery(
        `
        SELECT DISTINCT ON (package_id)
          package_id,
          next_session_date,
          next_session_notes
        FROM package_deductions
        WHERE package_id = ANY($1::text[])
          AND next_session_date IS NOT NULL
        ORDER BY package_id, session_number DESC, deducted_at DESC
        `,
        [pkgIds]
      );
      for (const r of nextRes.rows) {
        if (r.next_session_date) {
          nextSessionByPkg.set(String(r.package_id), {
            date: toDateOnly(r.next_session_date),
            notes: r.next_session_notes ? String(r.next_session_notes) : undefined,
          });
        }
      }
    }

    const siblingSumByInvoice = new Map<string, number>();
    const siblingCountByInvoice = new Map<string, number>();
    for (const pkg of rawList) {
      if (pkg.invoiceId && pkg.status !== 'expired') {
        siblingSumByInvoice.set(
          pkg.invoiceId,
          (siblingSumByInvoice.get(pkg.invoiceId) || 0) + Math.max(0, pkg.priceBDT)
        );
        siblingCountByInvoice.set(pkg.invoiceId, (siblingCountByInvoice.get(pkg.invoiceId) || 0) + 1);
      }
    }

    return rawList.map((pkg) => {
      let paid = pkg.paidAmountBDT ?? 0;
      if (pkg.invoiceId) {
        const invoicePaid = paidByInvoice.get(pkg.invoiceId) ?? 0;
        const sibCount = siblingCountByInvoice.get(pkg.invoiceId) || 1;
        const sibSum = siblingSumByInvoice.get(pkg.invoiceId) || 0;
        paid =
          sibCount > 1 && sibSum > 0
            ? Math.min(pkg.priceBDT, Number(((invoicePaid * pkg.priceBDT) / sibSum).toFixed(2)))
            : invoicePaid;
      }
      const enriched = applyPackageFinancials(pkg, paid);
      if (pkg.refundedAmountBDT && pkg.refundedAmountBDT > 0) {
        enriched.refundedAmountBDT = pkg.refundedAmountBDT;
        enriched.paidAmountBDT = Math.max(0, Number(((enriched.paidAmountBDT || 0) - pkg.refundedAmountBDT).toFixed(2)));
      }
      if (pkg.closedReason) {
        enriched.closedReason = pkg.closedReason;
        if (pkg.remainingSessions === 0) {
          enriched.dueAmountBDT = 0;
        }
      }
      const nextInfo = nextSessionByPkg.get(pkg.id);
      if (nextInfo && enriched.remainingSessions > 0) {
        enriched.nextSessionDate = nextInfo.date;
        enriched.nextSessionNotes = nextInfo.notes;
      }
      return enriched;
    });
  },

  async listPackageDeductions(packageId?: string): Promise<PackageDeduction[]> {
    const res = packageId
      ? await pgQuery(
          'SELECT * FROM package_deductions WHERE package_id = $1 ORDER BY deducted_at DESC',
          [packageId]
        )
      : await pgQuery('SELECT * FROM package_deductions ORDER BY deducted_at DESC');
    return res.rows.map(mapDeductionRow);
  },

  async listPackageDeductionsByPatient(patientId: string): Promise<PackageDeduction[]> {
    const res = await pgQuery(
      'SELECT * FROM package_deductions WHERE patient_id = $1 ORDER BY deducted_at DESC',
      [patientId]
    );
    return res.rows.map(mapDeductionRow);
  },

  async createPackage(
    input: {
      patientId: string;
      patientName: string;
      packageName: string;
      serviceCategory?: string;
      totalSessions: number;
      priceBDT?: number;
      validityMonths?: number;
      invoiceId?: string;
      initialPayment?: { amountBDT: number; method?: PaymentMethod; transactionRef?: string };
    },
    actor: User,
    ipAddress: string
  ): Promise<TreatmentPackage> {
    return withPgTransaction(async (client) => {
      const months = Number(input.validityMonths) || 6;
      const expiry = new Date();
      expiry.setMonth(expiry.getMonth() + months);
      const total = Number(input.priceBDT) || 0;
      const totalSessions = Number(input.totalSessions);

      let invId = input.invoiceId || `inv-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      const existingInv = await client.query('SELECT * FROM invoices WHERE id = $1', [invId]);

      if (existingInv.rows.length === 0) {
        const ptRes = await client.query('SELECT * FROM patients WHERE id = $1', [input.patientId]);
        const pt = ptRes.rows[0];
        const branch = await pgRequireBranch(pt?.branch_id || actor.branchId, client);
        const branchId = branch.id;
        const branchName = branch.name;

        const invItems = [
          {
            id: `it-${Date.now()}`,
            description: `${input.packageName} (${totalSessions} Sessions)`,
            quantity: 1,
            unitPriceBDT: total,
            discountBDT: 0,
            totalBDT: total,
          },
        ];

        await client.query(
          `
          INSERT INTO invoices (
            id, invoice_number, patient_id, patient_name, patient_phone, patient_age,
            patient_gender, patient_code, branch_id, branch_name, items,
            subtotal_bdt, vat_percent, vat_amount_bdt, discount_bdt, total_amount_bdt,
            paid_amount_bdt, due_amount_bdt, status, created_by, created_at, updated_at
          )
          VALUES (
            $1, $2, $3, $4, $5, $6,
            $7, $8, $9, $10, $11::jsonb,
            $12, 0, 0, 0, $12,
            0, $12, 'unpaid', $13, NOW(), NOW()
          )
          `,
          [
            invId,
            generateCode('INV'),
            input.patientId,
            input.patientName,
            pt?.phone || null,
            pt?.age ?? null,
            pt?.gender || null,
            pt?.patient_id_code || null,
            branchId,
            branchName,
            JSON.stringify(invItems),
            total,
            actor.name,
          ]
        );
      }

      let paidAmount = 0;
      if (input.initialPayment && Number(input.initialPayment.amountBDT) > 0) {
        const payAmt = Math.min(Number(input.initialPayment.amountBDT), total);
        const payId = `pay-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
        await client.query(
          `
          INSERT INTO payment_records (
            id, invoice_id, receipt_number, amount_bdt, method, transaction_ref, paid_at, received_by, status
          )
          VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7, 'valid')
          `,
          [
            payId,
            invId,
            generateCode('RCP'),
            payAmt,
            input.initialPayment.method || 'cash',
            input.initialPayment.transactionRef || `ADV-${crypto.randomInt(1000, 9999)}`,
            actor.name,
          ]
        );

        paidAmount = await getValidPaidForInvoice(invId, client);
        const dueAmount = Math.max(0, total - paidAmount);
        const invStatus = dueAmount <= 0.01 ? 'paid' : 'partially_paid';
        await client.query(
          'UPDATE invoices SET paid_amount_bdt = $2, due_amount_bdt = $3, status = $4, updated_at = NOW() WHERE id = $1',
          [invId, paidAmount, dueAmount, invStatus]
        );
      } else {
        paidAmount = await getValidPaidForInvoice(invId, client);
      }

      const pkgId = `pkg-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      const pkgRes = await client.query(
        `
        INSERT INTO treatment_packages (
          id, patient_id, patient_name, package_name, service_category,
          total_sessions, completed_sessions, remaining_sessions, price_bdt,
          paid_amount_bdt, due_amount_bdt, purchase_date, expiry_date, invoice_id,
          status, created_at, updated_at
        )
        VALUES (
          $1, $2, $3, $4, $5,
          $6, 0, $6, $7,
          $8, $9, CURRENT_DATE, $10::date, $11,
          'active', NOW(), NOW()
        )
        RETURNING *
        `,
        [
          pkgId,
          input.patientId,
          input.patientName,
          input.packageName,
          input.serviceCategory || 'Skin Care',
          totalSessions,
          total,
          paidAmount,
          Math.max(0, total - paidAmount),
          expiry.toISOString().slice(0, 10),
          invId,
        ]
      );

      const pkg = applyPackageFinancials(mapRawPackageRow(pkgRes.rows[0]), paidAmount);
      await pgLogAuditEvent(
        actor,
        'PACKAGE_CREATED',
        'package',
        pkg.id,
        `Enrolled ${pkg.patientName} in ${pkg.packageName} (${pkg.totalSessions} sessions, ৳ ${pkg.priceBDT})`,
        ipAddress,
        client
      );
      return pkg;
    });
  },

  async recordPackagePayment(
    packageId: string,
    input: { amountBDT: number; method: PaymentMethod; transactionRef?: string },
    actor: User,
    ipAddress: string
  ): Promise<{ package: TreatmentPackage; invoice: Invoice; payment: PaymentRecord }> {
    return withPgTransaction(async (client) => {
      const pkgRes = await client.query('SELECT * FROM treatment_packages WHERE id = $1 FOR UPDATE', [
        packageId,
      ]);
      if (pkgRes.rows.length === 0) {
        const err = new Error('Package not found') as Error & { statusCode?: number; code?: string };
        err.statusCode = 404;
        err.code = 'NOT_FOUND';
        throw err;
      }
      const rawPkg = mapRawPackageRow(pkgRes.rows[0]);

      // Lock or create linked invoice
      let invRes = rawPkg.invoiceId
        ? await client.query('SELECT * FROM invoices WHERE id = $1 OR invoice_number = $1 FOR UPDATE', [
            rawPkg.invoiceId,
          ])
        : { rows: [] };

      let invRow = invRes.rows[0];
      if (!invRow) {
        const newInvId = rawPkg.invoiceId || `inv-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
        const branch = await pgRequireBranch(actor.branchId, client);
        const createdInv = await client.query(
          `
          INSERT INTO invoices (
            id, invoice_number, patient_id, patient_name, branch_id, branch_name, items,
            subtotal_bdt, vat_percent, vat_amount_bdt, discount_bdt, total_amount_bdt,
            paid_amount_bdt, due_amount_bdt, status, created_by, created_at, updated_at
          )
          VALUES (
            $1, $2, $3, $4, $5, $6, $7::jsonb,
            $8, 0, 0, 0, $8, 0, $8, 'unpaid', $9, NOW(), NOW()
          )
          RETURNING *
          `,
          [
            newInvId,
            generateCode('INV'),
            rawPkg.patientId,
            rawPkg.patientName,
            branch.id,
            branch.name,
            JSON.stringify([
              {
                id: `it-${Date.now()}`,
                description: `${rawPkg.packageName} (${rawPkg.totalSessions} Sessions)`,
                quantity: 1,
                unitPriceBDT: rawPkg.priceBDT,
                discountBDT: 0,
                totalBDT: rawPkg.priceBDT,
              },
            ]),
            rawPkg.priceBDT,
            actor.name,
          ]
        );
        invRow = createdInv.rows[0];
        await client.query('UPDATE treatment_packages SET invoice_id = $2 WHERE id = $1', [
          packageId,
          invRow.id,
        ]);
        rawPkg.invoiceId = String(invRow.id);
      }

      const invoiceId = String(invRow.id);
      const totalAmount = toNumber(invRow.total_amount_bdt, rawPkg.priceBDT);
      const currentPaid = await getValidPaidForInvoice(invoiceId, client);
      const currentDue = Math.max(0, totalAmount - currentPaid);

      if (input.amountBDT > currentDue + 0.01) {
        const err = new Error(
          `Payment amount ৳ ${input.amountBDT} exceeds remaining due amount ৳ ${currentDue.toFixed(2)}`
        ) as Error & { statusCode?: number; code?: string };
        err.statusCode = 422;
        err.code = 'EXCEEDS_DUE_AMOUNT';
        throw err;
      }

      if (input.method === 'wallet') {
        await deductAdvanceWalletInTx(client, {
          patientId: rawPkg.patientId,
          branchId: String(invRow.branch_id || actor.branchId),
          branchName: String(invRow.branch_name || ''),
          amountBDT: input.amountBDT,
          invoiceId,
          invoiceNumber: String(invRow.invoice_number),
          notes: `Package Installment (${rawPkg.packageName})`,
          actorName: actor.name,
        });
      }

      const payId = `pay-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      const payRes = await client.query(
        `
        INSERT INTO payment_records (
          id, invoice_id, receipt_number, amount_bdt, method, transaction_ref, paid_at, received_by, status
        )
        VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7, 'valid')
        RETURNING *
        `,
        [
          payId,
          invoiceId,
          generateCode('RCP'),
          input.amountBDT,
          input.method,
          input.transactionRef || `${input.method.toUpperCase()}-${crypto.randomInt(1000, 9999)}`,
          actor.name,
        ]
      );
      const payment = mapPaymentRow(payRes.rows[0]);

      const newPaidAmount = await getValidPaidForInvoice(invoiceId, client);
      const newDueAmount = Math.max(0, totalAmount - newPaidAmount);
      const invStatus = newDueAmount <= 0.01 ? 'paid' : 'partially_paid';

      const updatedInvRes = await client.query(
        `
        UPDATE invoices
        SET paid_amount_bdt = $2, due_amount_bdt = $3, status = $4, updated_at = NOW()
        WHERE id = $1
        RETURNING *
        `,
        [invoiceId, newPaidAmount, newDueAmount, invStatus]
      );

      const sibRes = await client.query(
        `SELECT * FROM treatment_packages WHERE invoice_id = $1 AND status <> 'cancelled' AND status <> 'expired'`,
        [invoiceId]
      );
      const sibSum = sibRes.rows.reduce((s, r) => s + Math.max(0, toNumber(r.price_bdt, 0)), 0);
      for (const sRow of sibRes.rows) {
        const sPrice = toNumber(sRow.price_bdt, 0);
        const sPaid =
          sibRes.rows.length > 1 && sibSum > 0
            ? Math.min(sPrice, Number(((newPaidAmount * sPrice) / sibSum).toFixed(2)))
            : newPaidAmount;
        await client.query(
          `UPDATE treatment_packages SET paid_amount_bdt = $2, due_amount_bdt = $3, updated_at = NOW() WHERE id = $1`,
          [sRow.id, sPaid, Math.max(0, sPrice - sPaid)]
        );
      }

      const allPays = await client.query(
        'SELECT * FROM payment_records WHERE invoice_id = $1 ORDER BY paid_at ASC',
        [invoiceId]
      );
      const invoice = mapInvoiceRow(updatedInvRes.rows[0], allPays.rows.map(mapPaymentRow));
      const updatedPkg = await enrichPackageWithDerivedFinancials(rawPkg, client);

      await client.query(
        `
        INSERT INTO payment_allocations (id, payment_id, invoice_id, allocated_amount_bdt)
        VALUES ($1, $2, $3, $4)
        `,
        [`pal-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`, payment.id, invoiceId, payment.amountBDT]
      );

      await client.query(
        `
        INSERT INTO domain_outbox_events (id, event_type, aggregate_type, aggregate_id, dedupe_key, payload, status)
        VALUES ($1, 'payment.recorded', 'payment', $2, $3, $4::jsonb, 'pending')
        ON CONFLICT (dedupe_key) DO NOTHING
        `,
        [
          `obx-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          payment.id,
          `payment.recorded:${payment.id}`,
          JSON.stringify({
            paymentId: payment.id,
            invoiceId,
            invoiceNumber: invoice.invoiceNumber,
            patientId: rawPkg.patientId,
            amountBDT: payment.amountBDT,
          }),
        ]
      );

      await pgLogAuditEvent(
        actor,
        'PACKAGE_PAYMENT_RECORDED',
        'package',
        rawPkg.id,
        `Recorded package installment of ৳ ${payment.amountBDT.toLocaleString()} via ${payment.method} (${payment.receiptNumber}). Linked Invoice: ${invoice.invoiceNumber}. Remaining due: ৳ ${newDueAmount.toFixed(2)}`,
        ipAddress,
        client
      );

      return { package: updatedPkg, invoice, payment };
    });
  },

  async deductSession(
    input: {
      packageId: string;
      treatmentNotes: string;
      machineSettings?: string;
      therapistName: string;
      nextSessionDate?: string;
      nextSessionNotes?: string;
    },
    actor: User,
    ipAddress: string
  ): Promise<{ package: TreatmentPackage; deduction: PackageDeduction }> {
    return withPgTransaction(async (client) => {
      // Lock package row to guarantee concurrency-safe non-duplicate deduction
      const pkgRes = await client.query('SELECT * FROM treatment_packages WHERE id = $1 FOR UPDATE', [
        input.packageId,
      ]);
      if (pkgRes.rows.length === 0) {
        const err = new Error('Package not found') as Error & { statusCode?: number; code?: string };
        err.statusCode = 404;
        err.code = 'NOT_FOUND';
        throw err;
      }

      const rawPkg = mapRawPackageRow(pkgRes.rows[0]);
      if (rawPkg.remainingSessions <= 0 || rawPkg.completedSessions >= rawPkg.totalSessions) {
        const err = new Error(
          `Cannot deduct session: All ${rawPkg.totalSessions} sessions of package "${rawPkg.packageName}" have already been completed.`
        ) as Error & { statusCode?: number; code?: string };
        err.statusCode = 409;
        err.code = 'PACKAGE_EXHAUSTED';
        throw err;
      }

      const nextSessionNumber = rawPkg.completedSessions + 1;
      const financial = await enrichPackageWithDerivedFinancials(rawPkg, client);
      const unlockedSessions = financial.unlockedSessions ?? 0;

      if (rawPkg.completedSessions >= unlockedSessions) {
        const perSession = financial.perSessionPriceBDT || rawPkg.priceBDT / rawPkg.totalSessions;
        const neededCumulative = nextSessionNumber * perSession;
        const currentPaid = financial.paidAmountBDT || 0;
        const neededNow = Math.max(0, Math.round(neededCumulative - currentPaid));
        const err = new Error(
          `সেশন #${nextSessionNumber} এর ফি অপরিশোধিত। সেশনের বিল বাকি (Due) রেখে ট্রিটমেন্ট গ্রহণ অনুমোদিত নয়। এই সেশনটি আনলক করতে সর্বনিম্ন ৳ ${neededNow.toLocaleString('en-BD')} অগ্রিম/কিস্তি পরিশোধ করুন।`
        ) as Error & { statusCode?: number; code?: string; details?: unknown };
        err.statusCode = 402;
        err.code = 'SESSION_PAYMENT_REQUIRED';
        err.details = {
          packageId: rawPkg.id,
          packageName: rawPkg.packageName,
          patientName: rawPkg.patientName,
          nextSessionNumber,
          perSessionPriceBDT: perSession,
          currentPaidBDT: currentPaid,
          neededPaymentBDT: neededNow,
          totalDueBDT: financial.dueAmountBDT,
          invoiceId: rawPkg.invoiceId,
          unlockedSessions,
        };
        throw err;
      }

      const dupCheck = await client.query(
        'SELECT deducted_at FROM package_deductions WHERE package_id = $1 AND session_number = $2',
        [rawPkg.id, nextSessionNumber]
      );
      if (dupCheck.rows.length > 0) {
        const err = new Error(
          `Session #${nextSessionNumber} has already been logged on ${toIsoString(dupCheck.rows[0].deducted_at)}. Cannot deduct twice.`
        ) as Error & { statusCode?: number; code?: string };
        err.statusCode = 409;
        err.code = 'DUPLICATE_SESSION_DEDUCTION';
        throw err;
      }

      const newCompleted = rawPkg.completedSessions + 1;
      const newRemaining = rawPkg.remainingSessions - 1;
      const newStatus = newRemaining === 0 ? 'completed' : rawPkg.status;

      const updatedPkgRes = await client.query(
        `
        UPDATE treatment_packages
        SET completed_sessions = $2, remaining_sessions = $3, status = $4, updated_at = NOW()
        WHERE id = $1
        RETURNING *
        `,
        [rawPkg.id, newCompleted, newRemaining, newStatus]
      );

      const cleanNextDate =
        input.nextSessionDate && /^\d{4}-\d{2}-\d{2}$/.test(input.nextSessionDate.trim())
          ? input.nextSessionDate.trim()
          : null;

      const dedId = `ded-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      const dedRes = await client.query(
        `
        INSERT INTO package_deductions (
          id, package_id, patient_id, session_number, deducted_at,
          therapist_id, therapist_name, treatment_notes, machine_settings,
          next_session_date, next_session_notes
        )
        VALUES ($1, $2, $3, $4, NOW(), $5, $6, $7, $8, $9::date, $10)
        RETURNING *
        `,
        [
          dedId,
          rawPkg.id,
          rawPkg.patientId,
          nextSessionNumber,
          actor.id,
          input.therapistName || actor.name,
          input.treatmentNotes,
          input.machineSettings || null,
          cleanNextDate,
          input.nextSessionNotes || null,
        ]
      );

      const deduction = mapDeductionRow(dedRes.rows[0]);
      const updatedFinancial = applyPackageFinancials(
        mapRawPackageRow(updatedPkgRes.rows[0]),
        financial.paidAmountBDT || 0
      );

      if (cleanNextDate) {
        const ptRes = await client.query('SELECT phone, branch_id FROM patients WHERE id = $1 LIMIT 1', [
          rawPkg.patientId,
        ]);
        const patientPhone = String(ptRes.rows[0]?.phone || '');
        const branchId = ptRes.rows[0]?.branch_id ? String(ptRes.rows[0].branch_id) : actor.branchId;
        await upsertAutoFollowupTaskPg(client, {
          patientId: rawPkg.patientId,
          patientName: rawPkg.patientName,
          patientPhone,
          branchId,
          doctorName: input.therapistName || actor.name,
          serviceName: `${rawPkg.packageName} (Session #${nextSessionNumber + 1})`,
          targetDate: cleanNextDate,
          followupPurpose: newRemaining > 0 ? 'Package Session Reminder' : 'Treatment Post-Care Follow-up',
          notes:
            input.nextSessionNotes ||
            `Session #${nextSessionNumber} completed (${input.treatmentNotes.slice(0, 80)})`,
          sourceType: 'package_session',
          sourceId: deduction.id,
        });
      }

      await pgLogAuditEvent(
        actor,
        'PACKAGE_SESSION_DEDUCTED',
        'package',
        rawPkg.id,
        `Deducted session ${nextSessionNumber}/${rawPkg.totalSessions} for patient ${rawPkg.patientName}. Remaining: ${newRemaining}`,
        ipAddress,
        client
      );

      return { package: updatedFinancial, deduction };
    });
  },

  // ---------------------------------------------------------------------------
  // Invoices & Derived Payment Receipts (ACID)
  // ---------------------------------------------------------------------------
  async listInvoices(filters: { patientId?: string; status?: string }): Promise<Invoice[]> {
    await ensureStaffDirectorySchema();
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filters.patientId) {
      params.push(filters.patientId);
      conditions.push(`patient_id = $${params.length}`);
    }
    if (filters.status) {
      params.push(filters.status);
      conditions.push(`status = $${params.length}`);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const invRes = await pgQuery(`SELECT * FROM invoices ${where} ORDER BY created_at DESC`, params);
    const invIds = invRes.rows.map((r) => String(r.id));

    const payMap = new Map<string, PaymentRecord[]>();
    if (invIds.length > 0) {
      const payRes = await pgQuery(
        'SELECT * FROM payment_records WHERE invoice_id = ANY($1::text[]) ORDER BY paid_at ASC',
        [invIds]
      );
      for (const row of payRes.rows) {
        const rec = mapPaymentRow(row);
        const arr = payMap.get(rec.invoiceId) || [];
        arr.push(rec);
        payMap.set(rec.invoiceId, arr);
      }
    }

    return invRes.rows.map((r) => mapInvoiceRow(r, payMap.get(String(r.id)) || []));
  },

  async createInvoice(
    data: {
      patientId: string;
      branchId: string;
      items: Array<{
        description: string;
        quantity: number;
        unitPriceBDT: number;
        discountBDT?: number;
        itemType?: 'procedure' | 'package' | 'product';
        inventoryItemId?: string;
        totalSessions?: number;
        category?: string;
      }>;
      discountBDT?: number;
      vatPercent?: number;
      discountCategory?: StaffDiscountCategory;
      staffEmployeeId?: string;
      staffEmployeeName?: string;
      staffDepartment?: string;
      discountAuthorizedBy?: string;
      initialPayments?: Array<{
        amountBDT: number;
        method: PaymentMethod;
        transactionRef?: string;
      }>;
      enforceZeroDue?: boolean;
      createBundleSessions?: boolean;
    },
    actor: User,
    ipAddress: string
  ): Promise<Invoice> {
    await Promise.all([ensureStaffDirectorySchema(), ensureAdvanceWalletSchema()]);
    return withPgTransaction(async (client) => {
      const ptRes = await client.query('SELECT * FROM patients WHERE id = $1', [data.patientId]);
      if (ptRes.rows.length === 0) {
        const err = new Error('Patient not found') as Error & { statusCode?: number; code?: string };
        err.statusCode = 404;
        err.code = 'NOT_FOUND';
        throw err;
      }
      const pt = ptRes.rows[0];

      const branch = await pgRequireBranch(data.branchId || pt.branch_id || actor.branchId, client);

      const vatPercent = Math.max(0, Number(data.vatPercent ?? 0));
      const discountBDT = Math.max(0, Number(data.discountBDT ?? 0));

      let subtotal = 0;
      const computedItems = data.items.map((it, idx) => {
        const qty = Math.max(0.01, Number(it.quantity || 1));
        const unitPrice = Math.max(0, Number(it.unitPriceBDT || 0));
        const lineDiscount = Math.min(qty * unitPrice, Math.max(0, Number(it.discountBDT ?? 0)));
        const itemTotal = Number((qty * unitPrice - lineDiscount).toFixed(2));
        subtotal = Number((subtotal + itemTotal).toFixed(2));
        return {
          id: `it-${Date.now()}-${idx}-${crypto.randomBytes(2).toString('hex')}`,
          description: it.description,
          quantity: qty,
          unitPriceBDT: unitPrice,
          discountBDT: lineDiscount,
          totalBDT: itemTotal,
          itemType: it.itemType || 'procedure',
          inventoryItemId: it.inventoryItemId,
        };
      });

      const vatAmount = Number(((subtotal * vatPercent) / 100).toFixed(2));
      const totalAmount = Number(Math.max(0, subtotal + vatAmount - discountBDT).toFixed(2));
      const id = `inv-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      const invoiceNumber = generateCode('INV');

      const discountCategory: StaffDiscountCategory =
        data.discountCategory === 'staff_own' || data.discountCategory === 'staff_refer'
          ? data.discountCategory
          : 'general';

      const res = await client.query(
        `
        INSERT INTO invoices (
          id, invoice_number, patient_id, patient_name, patient_phone, patient_age,
          patient_gender, patient_code, branch_id, branch_name, items,
          subtotal_bdt, vat_percent, vat_amount_bdt, discount_bdt, total_amount_bdt,
          paid_amount_bdt, due_amount_bdt, status, created_by,
          discount_category, staff_employee_id, staff_employee_name, staff_department, discount_authorized_by,
          created_at, updated_at
        )
        VALUES (
          $1, $2, $3, $4, $5, $6,
          $7, $8, $9, $10, $11::jsonb,
          $12, $13, $14, $15, $16,
          0, $16, 'unpaid', $17,
          $18, $19, $20, $21, $22,
          NOW(), NOW()
        )
        RETURNING *
        `,
        [
          id,
          invoiceNumber,
          pt.id,
          pt.name,
          pt.phone,
          pt.age ?? 31,
          pt.gender || 'female',
          pt.patient_id_code || pt.id,
          branch.id,
          branch.name,
          JSON.stringify(computedItems),
          subtotal,
          vatPercent,
          vatAmount,
          discountBDT,
          totalAmount,
          actor.name,
          discountCategory,
          data.staffEmployeeId || null,
          data.staffEmployeeName || null,
          data.staffDepartment || null,
          data.discountAuthorizedBy || null,
        ]
      );

      for (const line of computedItems) {
        await client.query(
          `
          INSERT INTO invoice_items (
            id, invoice_id, item_type, description, quantity, unit_price_bdt, discount_bdt, line_total_bdt
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
          `,
          [
            line.id,
            id,
            line.itemType === 'product' ? 'product' : line.itemType === 'package' ? 'package' : 'service',
            line.description,
            line.quantity,
            line.unitPriceBDT,
            line.discountBDT,
            line.totalBDT,
          ]
        );

        // Atomic Retail Stock Deduction when selling inventory products from POS
        if (line.inventoryItemId) {
          const invItemRes = await client.query('SELECT * FROM inventory_items WHERE id = $1 FOR UPDATE', [
            line.inventoryItemId,
          ]);
          if ((invItemRes.rowCount || 0) > 0) {
            const invRow = invItemRes.rows[0];
            const todayDhaka = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
            const itemExpiry = toDateOnly(invRow.expiry_date);
            if (invRow.status === 'expired' || (itemExpiry && itemExpiry < todayDhaka)) {
              const err = new Error(
                `Cannot sell "${invRow.name}": batch is expired (${itemExpiry || 'expired'}).`
              ) as Error & { statusCode?: number; code?: string };
              err.statusCode = 422;
              err.code = 'EXPIRED_ITEM';
              throw err;
            }

            const currentStock = toNumber(invRow.current_stock, 0);
            const qty = Math.ceil(line.quantity);
            const nextStock = currentStock - qty;
            if (nextStock < 0) {
              const err = new Error(
                `Insufficient stock for "${invRow.name}". Available: ${currentStock}, Requested: ${qty}.`
              ) as Error & { statusCode?: number; code?: string };
              err.statusCode = 422;
              err.code = 'INSUFFICIENT_STOCK';
              throw err;
            }

            // FEFO deduction across non-expired product_batches
            let remainingToDeduct = qty;
            const batchRows = await client.query(
              `
              SELECT id, batch_number, expiry_date, quantity_on_hand
              FROM product_batches
              WHERE inventory_item_id = $1 AND quantity_on_hand > 0
                AND (expiry_date IS NULL OR expiry_date >= $2::date)
              ORDER BY expiry_date ASC NULLS LAST, created_at ASC
              FOR UPDATE
              `,
              [line.inventoryItemId, todayDhaka]
            );
            let deductedBatchNumber = String(invRow.batch_number || '');
            for (const bRow of batchRows.rows) {
              if (remainingToDeduct <= 0) break;
              const onHand = toNumber(bRow.quantity_on_hand, 0);
              const take = Math.min(onHand, remainingToDeduct);
              if (take > 0) {
                if (!deductedBatchNumber) deductedBatchNumber = String(bRow.batch_number || '');
                await client.query(
                  'UPDATE product_batches SET quantity_on_hand = quantity_on_hand - $2, updated_at = NOW() WHERE id = $1',
                  [bRow.id, take]
                );
                remainingToDeduct -= take;
              }
            }

            // Keep JSONB batches synchronized by FEFO order when present
            const jsonBatches = Array.isArray(invRow.batches) ? [...(invRow.batches as Array<Record<string, unknown>>)] : [];
            if (jsonBatches.length > 0) {
              let remJson = qty;
              jsonBatches.sort((a, b) => String(a.expiryDate || '9999-12-31').localeCompare(String(b.expiryDate || '9999-12-31')));
              for (const jb of jsonBatches) {
                if (remJson <= 0) break;
                const jbExp = jb.expiryDate ? String(jb.expiryDate) : '';
                if (jbExp && jbExp < todayDhaka) continue;
                const q = toNumber(jb.quantity, 0);
                const take = Math.min(q, remJson);
                jb.quantity = Math.max(0, q - take);
                remJson -= take;
              }
            }

            const reorderLevel = toNumber(invRow.reorder_level, 5);
            const nextStatus = nextStock <= reorderLevel ? 'low_stock' : 'in_stock';
            await client.query(
              'UPDATE inventory_items SET current_stock = $2, status = $3, batches = $4::jsonb, updated_at = NOW() WHERE id = $1',
              [line.inventoryItemId, nextStock, nextStatus, JSON.stringify(jsonBatches)]
            );
            const adjId = `stk-adj-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
            await client.query(
              `
              INSERT INTO stock_adjustments (
                id, item_id, item_name, branch_id, batch_number, adjustment_type,
                quantity_delta, balance_after, unit_cost_bdt, reason, adjusted_by, adjusted_at
              )
              VALUES ($1, $2, $3, $4, $5, 'sale', $6, $7, $8, $9, $10, NOW())
              `,
              [
                adjId,
                line.inventoryItemId,
                invRow.name,
                invRow.branch_id,
                deductedBatchNumber,
                -qty,
                nextStock,
                toNumber(invRow.unit_cost_bdt, 0),
                `POS Sale (${invoiceNumber})`,
                actor.name,
              ]
            );
            await client.query(
              `
              INSERT INTO stock_movements (
                id, branch_id, inventory_item_id, batch_number, movement_type,
                quantity_delta, balance_after, unit_cost_bdt, reference_type, reference_id, reason, performed_by
              )
              VALUES ($1, $2, $3, $4, 'sale', $5, $6, $7, 'invoice', $8, $9, $10)
              `,
              [
                `smv-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
                invRow.branch_id,
                line.inventoryItemId,
                deductedBatchNumber || null,
                -qty,
                nextStock,
                toNumber(invRow.unit_cost_bdt, 0),
                id,
                `POS Sale (${invoiceNumber})`,
                actor.id,
              ]
            );
          }
        }
      }

      // Process initial atomic payments (including Advance Wallet deductions) & Strict No-Due Enforcement
      const initialPaysInput = Array.isArray(data.initialPayments)
        ? data.initialPayments.filter((p) => Number(p.amountBDT || 0) > 0)
        : [];
      const totalInitialPlanned = initialPaysInput.reduce((s, p) => s + Number(p.amountBDT || 0), 0);

      if (data.enforceZeroDue && totalInitialPlanned + 0.01 < totalAmount) {
        const dueGap = Math.max(0, Number((totalAmount - totalInitialPlanned).toFixed(2)));
        const err = new Error(
          `Due রেখে ট্রিটমেন্ট বিল অনুমোদিত নয়। সম্পূর্ণ বিল পরিশোধের জন্য আরও ৳ ${dueGap.toLocaleString()} পেমেন্ট অথবা Advance Wallet ব্যালেন্স প্রয়োজন।`
        ) as Error & { statusCode?: number; code?: string };
        err.statusCode = 422;
        err.code = 'DUE_NOT_ALLOWED_FOR_TREATMENT';
        throw err;
      }

      const recordedPays: PaymentRecord[] = [];
      let remainingDueForInitial = totalAmount;
      for (const initPay of initialPaysInput) {
        if (remainingDueForInitial <= 0.01) break;
        const payAmt = Number(Math.min(Number(initPay.amountBDT || 0), remainingDueForInitial).toFixed(2));
        if (payAmt <= 0) continue;

        if (initPay.method === 'wallet') {
          await deductAdvanceWalletInTx(client, {
            patientId: pt.id,
            branchId: branch.id,
            branchName: branch.name,
            amountBDT: payAmt,
            invoiceId: id,
            invoiceNumber,
            notes: `Applied from Advance Wallet toward ${invoiceNumber}`,
            actorName: actor.name,
          });
        }

        const payId = `pay-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
        const payRes = await client.query(
          `
          INSERT INTO payment_records (
            id, invoice_id, receipt_number, amount_bdt, method, transaction_ref, paid_at, received_by, status
          )
          VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7, 'valid')
          RETURNING *
          `,
          [
            payId,
            id,
            generateCode(initPay.method === 'wallet' ? 'WLT' : 'RCP'),
            payAmt,
            initPay.method,
            initPay.transactionRef ||
              (initPay.method === 'wallet'
                ? `ADV-WALLET-${invoiceNumber}`
                : `${initPay.method.toUpperCase()}-${crypto.randomInt(1000, 9999)}`),
            actor.name,
          ]
        );
        const mappedPay = mapPaymentRow(payRes.rows[0]);
        recordedPays.push(mappedPay);
        remainingDueForInitial = Math.max(0, Number((remainingDueForInitial - payAmt).toFixed(2)));

        await client.query(
          `INSERT INTO payment_allocations (id, payment_id, invoice_id, allocated_amount_bdt) VALUES ($1, $2, $3, $4)`,
          [`pal-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`, payId, id, payAmt]
        );
      }

      const paidAmount = recordedPays.reduce((s, p) => s + p.amountBDT, 0);
      const dueAmount = Math.max(0, Number((totalAmount - paidAmount).toFixed(2)));
      const invStatus: Invoice['status'] =
        dueAmount <= 0.01 && (totalAmount === 0 || paidAmount > 0)
          ? 'paid'
          : paidAmount > 0
          ? 'partially_paid'
          : 'unpaid';

      let invRowToMap = res.rows[0];
      if (recordedPays.length > 0 || totalAmount === 0) {
        const lastMethod = recordedPays[recordedPays.length - 1]?.method || null;
        const updInv = await client.query(
          `
          UPDATE invoices
          SET paid_amount_bdt = $2, due_amount_bdt = $3, status = $4, payment_method = $5, updated_at = NOW()
          WHERE id = $1
          RETURNING *
          `,
          [id, paidAmount, dueAmount, invStatus, lastMethod]
        );
        invRowToMap = updInv.rows[0];
      }

      // Auto-create Session Wallets for Master Packages & Multi-Treatment Bundle Procedures
      const bundleSpecs = computeBundleSessionAllocations(
        data.items.map((rawIt, idx) => ({
          ...computedItems[idx],
          totalSessions: rawIt.totalSessions,
          category: rawIt.category,
        })),
        discountBDT,
        Boolean(data.createBundleSessions)
      );

      const bundlePackageIds: string[] = [];
      if (bundleSpecs.length > 0) {
        const bundleTotalPrice = bundleSpecs.reduce((s, b) => s + b.priceBDT, 0);
        const expiry = new Date();
        expiry.setMonth(expiry.getMonth() + 12);
        const expiryStr = expiry.toISOString().slice(0, 10);

        for (const spec of bundleSpecs) {
          const pkgId = `pkg-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
          const allocPaid =
            bundleTotalPrice > 0
              ? Math.min(spec.priceBDT, Number(((paidAmount * spec.priceBDT) / bundleTotalPrice).toFixed(2)))
              : 0;
          await client.query(
            `
            INSERT INTO treatment_packages (
              id, patient_id, patient_name, package_name, service_category,
              total_sessions, completed_sessions, remaining_sessions, price_bdt,
              paid_amount_bdt, due_amount_bdt, purchase_date, expiry_date, invoice_id,
              status, created_at, updated_at
            )
            VALUES (
              $1, $2, $3, $4, $5,
              $6, 0, $6, $7,
              $8, $9, CURRENT_DATE, $10::date, $11,
              'active', NOW(), NOW()
            )
            `,
            [
              pkgId,
              pt.id,
              pt.name,
              spec.packageName,
              spec.serviceCategory,
              spec.totalSessions,
              spec.priceBDT,
              allocPaid,
              Math.max(0, Number((spec.priceBDT - allocPaid).toFixed(2))),
              expiryStr,
              id,
            ]
          );
          bundlePackageIds.push(pkgId);
        }
      }

      const invoice = mapInvoiceRow(invRowToMap, recordedPays);
      if (bundlePackageIds.length > 0) {
        invoice.bundlePackageIds = bundlePackageIds;
      }

      await pgLogAuditEvent(
        actor,
        'INVOICE_CREATED',
        'invoice',
        invoice.id,
        `Generated invoice ${invoice.invoiceNumber} for ${pt.name} totaling ৳ ${totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })}${
          bundlePackageIds.length > 0 ? ` (${bundlePackageIds.length} session wallet(s) created)` : ''
        }`,
        ipAddress,
        client
      );
      return invoice;
    });
  },

  async recordInvoicePayment(
    invoiceId: string,
    input: { amountBDT: number; method: PaymentMethod; transactionRef?: string },
    actor: User,
    ipAddress: string
  ): Promise<{ invoice: Invoice; payment: PaymentRecord }> {
    return withPgTransaction(async (client) => {
      const invRes = await client.query('SELECT * FROM invoices WHERE id = $1 FOR UPDATE', [invoiceId]);
      if (invRes.rows.length === 0) {
        const err = new Error('Invoice not found') as Error & { statusCode?: number; code?: string };
        err.statusCode = 404;
        err.code = 'NOT_FOUND';
        throw err;
      }
      const invRow = invRes.rows[0];
      if (invRow.status === 'void') {
        const err = new Error('Cannot accept payment for a voided invoice') as Error & {
          statusCode?: number;
          code?: string;
        };
        err.statusCode = 409;
        err.code = 'INVOICE_VOIDED';
        throw err;
      }

      const totalAmount = toNumber(invRow.total_amount_bdt, 0);
      const currentPaid = await getValidPaidForInvoice(invoiceId, client);
      const currentDue = Math.max(0, totalAmount - currentPaid);

      if (input.amountBDT > currentDue + 0.01) {
        const err = new Error(
          `Payment amount ৳ ${input.amountBDT} exceeds remaining due amount ৳ ${currentDue.toFixed(2)}`
        ) as Error & { statusCode?: number; code?: string };
        err.statusCode = 422;
        err.code = 'EXCEEDS_DUE_AMOUNT';
        throw err;
      }

      if (input.method === 'wallet') {
        await deductAdvanceWalletInTx(client, {
          patientId: String(invRow.patient_id),
          branchId: String(invRow.branch_id || actor.branchId),
          branchName: String(invRow.branch_name || ''),
          amountBDT: input.amountBDT,
          invoiceId,
          invoiceNumber: String(invRow.invoice_number),
          notes: `Applied from Advance Wallet toward Invoice ${String(invRow.invoice_number)}`,
          actorName: actor.name,
        });
      }

      const payId = `pay-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      const payRes = await client.query(
        `
        INSERT INTO payment_records (
          id, invoice_id, receipt_number, amount_bdt, method, transaction_ref, paid_at, received_by, status
        )
        VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7, 'valid')
        RETURNING *
        `,
        [
          payId,
          invoiceId,
          generateCode(input.method === 'wallet' ? 'WLT' : 'RCP'),
          input.amountBDT,
          input.method,
          input.transactionRef || `${input.method.toUpperCase()}-${crypto.randomInt(1000, 9999)}`,
          actor.name,
        ]
      );
      const payment = mapPaymentRow(payRes.rows[0]);

      const newPaidAmount = await getValidPaidForInvoice(invoiceId, client);
      const newDueAmount = Math.max(0, totalAmount - newPaidAmount);
      const nextStatus = newDueAmount <= 0.01 ? 'paid' : 'partially_paid';

      const updInvRes = await client.query(
        `
        UPDATE invoices
        SET paid_amount_bdt = $2, due_amount_bdt = $3, status = $4, payment_method = $5, updated_at = NOW()
        WHERE id = $1
        RETURNING *
        `,
        [invoiceId, newPaidAmount, newDueAmount, nextStatus, input.method]
      );

      // Sync linked treatment package financials proportionally across sibling bundle packages
      const sibRes = await client.query(
        `SELECT * FROM treatment_packages WHERE invoice_id = $1 AND status <> 'cancelled' AND status <> 'expired'`,
        [invoiceId]
      );
      const sibSum = sibRes.rows.reduce((s, r) => s + Math.max(0, toNumber(r.price_bdt, 0)), 0);
      for (const sRow of sibRes.rows) {
        const sPrice = toNumber(sRow.price_bdt, 0);
        const sPaid =
          sibRes.rows.length > 1 && sibSum > 0
            ? Math.min(sPrice, Number(((newPaidAmount * sPrice) / sibSum).toFixed(2)))
            : newPaidAmount;
        await client.query(
          `UPDATE treatment_packages SET paid_amount_bdt = $2, due_amount_bdt = $3, updated_at = NOW() WHERE id = $1`,
          [sRow.id, sPaid, Math.max(0, sPrice - sPaid)]
        );
      }

      const allPays = await client.query(
        'SELECT * FROM payment_records WHERE invoice_id = $1 ORDER BY paid_at ASC',
        [invoiceId]
      );
      const invoice = mapInvoiceRow(updInvRes.rows[0], allPays.rows.map(mapPaymentRow));

      await client.query(
        `
        INSERT INTO payment_allocations (id, payment_id, invoice_id, allocated_amount_bdt)
        VALUES ($1, $2, $3, $4)
        `,
        [`pal-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`, payment.id, invoiceId, payment.amountBDT]
      );

      await client.query(
        `
        INSERT INTO domain_outbox_events (id, event_type, aggregate_type, aggregate_id, dedupe_key, payload, status)
        VALUES ($1, 'payment.recorded', 'payment', $2, $3, $4::jsonb, 'pending')
        ON CONFLICT (dedupe_key) DO NOTHING
        `,
        [
          `obx-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          payment.id,
          `payment.recorded:${payment.id}`,
          JSON.stringify({
            paymentId: payment.id,
            invoiceId,
            invoiceNumber: invoice.invoiceNumber,
            patientId: invoice.patientId,
            amountBDT: payment.amountBDT,
          }),
        ]
      );

      await pgLogAuditEvent(
        actor,
        'PAYMENT_RECORDED',
        'invoice',
        invoice.id,
        `Recorded payment of ৳ ${payment.amountBDT.toLocaleString('en-US', { minimumFractionDigits: 2 })} via ${payment.method} (${payment.receiptNumber}). Derived due: ৳ ${newDueAmount.toFixed(2)}`,
        ipAddress,
        client
      );

      return { invoice, payment };
    });
  },

  async voidInvoice(
    invoiceId: string,
    reason: string,
    actor: User,
    ipAddress: string
  ): Promise<Invoice> {
    return withPgTransaction(async (client) => {
      const invRes = await client.query('SELECT * FROM invoices WHERE id = $1 FOR UPDATE', [invoiceId]);
      if (invRes.rows.length === 0) {
        const err = new Error('Invoice not found') as Error & { statusCode?: number; code?: string };
        err.statusCode = 404;
        err.code = 'NOT_FOUND';
        throw err;
      }
      if (invRes.rows[0].status === 'void') {
        const err = new Error('Invoice is already voided') as Error & { statusCode?: number; code?: string };
        err.statusCode = 409;
        err.code = 'ALREADY_VOID';
        throw err;
      }

      const invoiceNumber = String(invRes.rows[0].invoice_number);
      const rawItems = Array.isArray(invRes.rows[0].items)
        ? (invRes.rows[0].items as Array<{ inventoryItemId?: string; quantity?: number }>)
        : [];

      await client.query(
        `
        UPDATE payment_records
        SET status = 'reversed', reversal_reason = $2
        WHERE invoice_id = $1 AND status = 'valid'
        `,
        [invoiceId, `Invoice ${invoiceNumber} voided: ${reason}`]
      );

      await reverseAdvanceWalletForInvoiceInTx(client, {
        patientId: String(invRes.rows[0].patient_id),
        branchId: String(invRes.rows[0].branch_id || actor.branchId),
        branchName: String(invRes.rows[0].branch_name || ''),
        invoiceId,
        invoiceNumber,
        reason,
        actorName: actor.name,
      });

      // Restore retail stock for any inventory products sold on this invoice
      for (const line of rawItems) {
        if (!line.inventoryItemId) continue;
        const qty = Math.max(0, Math.ceil(Number(line.quantity || 0)));
        if (qty <= 0) continue;

        const invItemRes = await client.query('SELECT * FROM inventory_items WHERE id = $1 FOR UPDATE', [
          line.inventoryItemId,
        ]);
        if ((invItemRes.rowCount || 0) === 0) continue;

        const invRow = invItemRes.rows[0];
        const nextStock = toNumber(invRow.current_stock, 0) + qty;
        const reorderLevel = toNumber(invRow.reorder_level, 5);
        const itemExpiry = toDateOnly(invRow.expiry_date);
        const todayDhaka = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
        const nextStatus =
          itemExpiry && itemExpiry < todayDhaka
            ? 'expired'
            : nextStock <= 0
            ? 'out_of_stock'
            : nextStock <= reorderLevel
            ? 'low_stock'
            : 'in_stock';

        await client.query(
          'UPDATE inventory_items SET current_stock = $2, status = $3, updated_at = NOW() WHERE id = $1',
          [line.inventoryItemId, nextStock, nextStatus]
        );

        await client.query(
          `
          UPDATE product_batches
          SET quantity_on_hand = quantity_on_hand + $2, updated_at = NOW()
          WHERE id = (
            SELECT id FROM product_batches
            WHERE inventory_item_id = $1
            ORDER BY expiry_date DESC NULLS LAST, created_at DESC
            LIMIT 1
          )
          `,
          [line.inventoryItemId, qty]
        );

        await client.query(
          `
          INSERT INTO stock_adjustments (
            id, item_id, item_name, branch_id, batch_number, adjustment_type,
            quantity_delta, balance_after, unit_cost_bdt, reason, adjusted_by, adjusted_at
          )
          VALUES ($1, $2, $3, $4, $5, 'restock', $6, $7, $8, $9, $10, NOW())
          `,
          [
            `stk-void-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
            line.inventoryItemId,
            invRow.name,
            invRow.branch_id,
            invRow.batch_number || '',
            qty,
            nextStock,
            toNumber(invRow.unit_cost_bdt, 0),
            `Void Reversal (${invoiceNumber}): ${reason}`,
            actor.name,
          ]
        );

        await client.query(
          `
          INSERT INTO stock_movements (
            id, branch_id, inventory_item_id, batch_number, movement_type,
            quantity_delta, balance_after, unit_cost_bdt, reference_type, reference_id, reason, performed_by
          )
          VALUES ($1, $2, $3, $4, 'void_reversal', $5, $6, $7, 'invoice', $8, $9, $10)
          `,
          [
            `smv-void-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
            invRow.branch_id,
            line.inventoryItemId,
            invRow.batch_number || null,
            qty,
            nextStock,
            toNumber(invRow.unit_cost_bdt, 0),
            invoiceId,
            `Void Reversal (${invoiceNumber}): ${reason}`,
            actor.id,
          ]
        );
      }

      // Void/cancel any linked treatment packages & reverse pending/approved commissions
      await client.query(
        `
        UPDATE treatment_packages
        SET status = 'cancelled', paid_amount_bdt = 0, due_amount_bdt = 0, updated_at = NOW()
        WHERE invoice_id = $1 AND status <> 'cancelled'
        `,
        [invoiceId]
      );

      await client.query(
        `
        UPDATE referral_commissions
        SET status = 'reversed', updated_at = NOW()
        WHERE invoice_id = $1 AND status IN ('pending', 'approved')
        `,
        [invoiceId]
      );

      const updInvRes = await client.query(
        `
        UPDATE invoices
        SET status = 'void', void_reason = $2, voided_at = NOW(), voided_by = $3,
            paid_amount_bdt = 0, due_amount_bdt = 0, updated_at = NOW()
        WHERE id = $1
        RETURNING *
        `,
        [invoiceId, reason, actor.name]
      );

      const allPays = await client.query(
        'SELECT * FROM payment_records WHERE invoice_id = $1 ORDER BY paid_at ASC',
        [invoiceId]
      );
      const invoice = mapInvoiceRow(updInvRes.rows[0], allPays.rows.map(mapPaymentRow));

      await pgLogAuditEvent(
        actor,
        'INVOICE_VOIDED',
        'invoice',
        invoice.id,
        `Voided invoice ${invoice.invoiceNumber}. Reason: ${reason}. Reversed payments, restored retail stock, cancelled linked packages, and reversed pending commissions.`,
        ipAddress,
        client
      );
      return invoice;
    });
  },

  // ---------------------------------------------------------------------------
  // Daily Closing Reports
  // ---------------------------------------------------------------------------
  async listDailyClosings(branchId?: string): Promise<DailyClosingReport[]> {
    const res =
      branchId && branchId !== 'all'
        ? await pgQuery(
            'SELECT * FROM daily_closing_reports WHERE branch_id = $1 ORDER BY closing_date DESC, created_at DESC',
            [branchId]
          )
        : await pgQuery('SELECT * FROM daily_closing_reports ORDER BY closing_date DESC, created_at DESC');

    return res.rows.map((r) => ({
      id: String(r.id),
      closingDate: toDateOnly(r.closing_date),
      cashierId: String(r.cashier_id),
      cashierName: String(r.cashier_name),
      branchId: String(r.branch_id),
      branchName: String(r.branch_name || ''),
      openingCashBDT: toNumber(r.opening_cash_bdt, 0),
      expectedCashBDT: toNumber(r.expected_cash_bdt, 0),
      actualCashCountedBDT: toNumber(r.actual_cash_counted_bdt, 0),
      cashDifferenceBDT: toNumber(r.cash_difference_bdt, 0),
      cardSettlementBDT: toNumber(r.card_settlement_bdt, 0),
      mfsBkashSettlementBDT: toNumber(r.mfs_bkash_settlement_bdt, 0),
      mfsNagadSettlementBDT: toNumber(r.mfs_nagad_settlement_bdt, 0),
      bankTransferBDT: toNumber(r.bank_transfer_bdt, 0),
      totalCollectedBDT: toNumber(r.total_collected_bdt, 0),
      totalInvoicesCount: toNumber(r.total_invoices_count, 0),
      notes: r.notes ? String(r.notes) : undefined,
      status: (r.status as DailyClosingReport['status']) || 'submitted',
      createdAt: toIsoString(r.created_at),
    }));
  },

  async createDailyClosing(
    input: Omit<DailyClosingReport, 'id' | 'cashierId' | 'cashierName' | 'createdAt'>,
    actor: User,
    ipAddress: string
  ): Promise<DailyClosingReport> {
    return withPgTransaction(async (client) => {
      const id = `cls-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      const branch = await pgRequireBranch(input.branchId || actor.branchId, client);
      const res = await client.query(
        `
        INSERT INTO daily_closing_reports (
          id, closing_date, cashier_id, cashier_name, branch_id, branch_name,
          opening_cash_bdt, expected_cash_bdt, actual_cash_counted_bdt, cash_difference_bdt,
          card_settlement_bdt, mfs_bkash_settlement_bdt, mfs_nagad_settlement_bdt,
          bank_transfer_bdt, total_collected_bdt, total_invoices_count, notes, status, created_at
        )
        VALUES (
          $1, $2::date, $3, $4, $5, $6,
          $7, $8, $9, $10,
          $11, $12, $13,
          $14, $15, $16, $17, $18, NOW()
        )
        RETURNING *
        `,
        [
          id,
          input.closingDate,
          actor.id,
          actor.name,
          branch.id,
          input.branchName || branch.name,
          input.openingCashBDT || 0,
          input.expectedCashBDT || 0,
          input.actualCashCountedBDT || 0,
          input.cashDifferenceBDT || 0,
          input.cardSettlementBDT || 0,
          input.mfsBkashSettlementBDT || 0,
          input.mfsNagadSettlementBDT || 0,
          input.bankTransferBDT || 0,
          input.totalCollectedBDT || 0,
          input.totalInvoicesCount || 0,
          input.notes || null,
          input.status || 'submitted',
        ]
      );
      await pgLogAuditEvent(
        actor,
        'DAILY_CLOSING_SUBMITTED',
        'daily_closing',
        id,
        `Submitted daily cash closing for ${input.closingDate} — Total collected: ৳ ${input.totalCollectedBDT}`,
        ipAddress,
        client
      );
      const r = res.rows[0];
      return {
        id: String(r.id),
        closingDate: toDateOnly(r.closing_date),
        cashierId: String(r.cashier_id),
        cashierName: String(r.cashier_name),
        branchId: String(r.branch_id),
        branchName: String(r.branch_name || ''),
        openingCashBDT: toNumber(r.opening_cash_bdt, 0),
        expectedCashBDT: toNumber(r.expected_cash_bdt, 0),
        actualCashCountedBDT: toNumber(r.actual_cash_counted_bdt, 0),
        cashDifferenceBDT: toNumber(r.cash_difference_bdt, 0),
        cardSettlementBDT: toNumber(r.card_settlement_bdt, 0),
        mfsBkashSettlementBDT: toNumber(r.mfs_bkash_settlement_bdt, 0),
        mfsNagadSettlementBDT: toNumber(r.mfs_nagad_settlement_bdt, 0),
        bankTransferBDT: toNumber(r.bank_transfer_bdt, 0),
        totalCollectedBDT: toNumber(r.total_collected_bdt, 0),
        totalInvoicesCount: toNumber(r.total_invoices_count, 0),
        notes: r.notes ? String(r.notes) : undefined,
        status: (r.status as DailyClosingReport['status']) || 'submitted',
        createdAt: toIsoString(r.created_at),
      };
    });
  },

  // ---------------------------------------------------------------------------
  // Refunds (Strict Refund Cap <= Valid Paid Amount, Immutable Ledger)
  // ---------------------------------------------------------------------------
  async listRefunds(invoiceId?: string) {
    await ensureRefundEnhancementsSchema();
    const baseSql = `
      SELECT
        r.*,
        COALESCE(r.invoice_number, i.invoice_number) AS resolved_invoice_number,
        COALESCE(r.patient_id, i.patient_id) AS resolved_patient_id,
        COALESCE(r.patient_name, i.patient_name) AS resolved_patient_name
      FROM payment_refunds r
      LEFT JOIN invoices i ON i.id = r.invoice_id
    `;
    const res = invoiceId
      ? await pgQuery(`${baseSql} WHERE r.invoice_id = $1 ORDER BY r.created_at DESC`, [invoiceId])
      : await pgQuery(`${baseSql} ORDER BY r.created_at DESC LIMIT 5000`);
    return res.rows.map((r) => ({
      id: String(r.id),
      refundNumber: String(r.refund_number),
      invoiceId: String(r.invoice_id),
      invoiceNumber: r.resolved_invoice_number ? String(r.resolved_invoice_number) : undefined,
      patientId: r.resolved_patient_id ? String(r.resolved_patient_id) : undefined,
      patientName: r.resolved_patient_name ? String(r.resolved_patient_name) : undefined,
      paymentId: String(r.payment_id),
      amountBDT: toNumber(r.amount_bdt),
      currency: String(r.currency || 'BDT'),
      method: String(r.method || 'cash'),
      transactionRef: r.transaction_ref ? String(r.transaction_ref) : undefined,
      reason: String(r.reason),
      refundType: (r.refund_type as 'payment_refund' | 'treatment_session' | 'product_return') || 'payment_refund',
      packageId: r.package_id ? String(r.package_id) : undefined,
      returnedItems: Array.isArray(r.returned_items) ? r.returned_items : undefined,
      packagingIntact: r.packaging_intact === null || r.packaging_intact === undefined ? undefined : Boolean(r.packaging_intact),
      policyOverride: Boolean(r.policy_override),
      policyOverrideNote: r.policy_override_note ? String(r.policy_override_note) : undefined,
      status: String(r.status),
      requestedBy: String(r.requested_by),
      approvedBy: r.approved_by ? String(r.approved_by) : undefined,
      paidAt: r.paid_at ? toIsoString(r.paid_at) : undefined,
      createdAt: toIsoString(r.created_at),
    }));
  },

  async createRefund(
    input: {
      invoiceId: string;
      paymentId?: string;
      amountBDT: number;
      method?: string;
      transactionRef?: string;
      reason: string;
      refundType?: 'payment_refund' | 'treatment_session' | 'product_return';
      packageId?: string;
      closeUnusedSessions?: boolean;
      returnedItems?: Array<{
        inventoryItemId?: string;
        description: string;
        quantity: number;
        unitPriceBDT: number;
        condition: 'sellable' | 'damaged';
      }>;
      packagingIntact?: boolean;
      policyOverride?: boolean;
      policyOverrideNote?: string;
    },
    actor: User,
    ipAddress: string
  ) {
    if (!Number.isFinite(input.amountBDT) || input.amountBDT <= 0) {
      const err = new Error('Refund amount must be positive') as Error & { statusCode?: number; code?: string };
      err.statusCode = 400;
      err.code = 'VALIDATION_ERROR';
      throw err;
    }

    await ensureRefundEnhancementsSchema();
    const refundType = input.refundType || 'payment_refund';
    const payoutMethod = String(input.method || 'cash').toLowerCase();
    if (payoutMethod === 'wallet') {
      await ensureAdvanceWalletSchema();
    }

    return withPgTransaction(async (client) => {
      const invRes = await client.query('SELECT * FROM invoices WHERE id = $1 FOR UPDATE', [input.invoiceId]);
      if (invRes.rows.length === 0) {
        const err = new Error('Invoice not found') as Error & { statusCode?: number; code?: string };
        err.statusCode = 404;
        err.code = 'NOT_FOUND';
        throw err;
      }
      const inv = invRes.rows[0];
      if (inv.status === 'void') {
        const err = new Error('Cannot refund a voided invoice') as Error & { statusCode?: number; code?: string };
        err.statusCode = 409;
        err.code = 'INVOICE_VOIDED';
        throw err;
      }

      let resolvedPaymentId = input.paymentId;

      if (input.paymentId) {
        const payRes = await client.query(
          'SELECT * FROM payment_records WHERE id = $1 AND invoice_id = $2 FOR UPDATE',
          [input.paymentId, input.invoiceId]
        );
        if (payRes.rows.length === 0 || payRes.rows[0].status !== 'valid') {
          const err = new Error('Valid payment record not found for this invoice') as Error & {
            statusCode?: number;
            code?: string;
          };
          err.statusCode = 404;
          err.code = 'PAYMENT_NOT_FOUND';
          throw err;
        }

        const paymentAmount = toNumber(payRes.rows[0].amount_bdt, 0);
        const refSumRes = await client.query<{ refunded: string }>(
          `
          SELECT COALESCE(SUM(amount_bdt), 0)::text AS refunded
          FROM payment_refunds
          WHERE payment_id = $1 AND status IN ('approved', 'completed')
          `,
          [input.paymentId]
        );
        const alreadyRefunded = toNumber(refSumRes.rows[0]?.refunded, 0);

        if (alreadyRefunded + input.amountBDT > paymentAmount + 0.01) {
          const err = new Error(
            `Refund ৳ ${input.amountBDT} exceeds refundable balance ৳ ${(paymentAmount - alreadyRefunded).toFixed(2)}`
          ) as Error & { statusCode?: number; code?: string };
          err.statusCode = 422;
          err.code = 'REFUND_EXCEEDS_PAID';
          throw err;
        }
      } else {
        // Invoice-level refund across all valid payment receipts (no manual receipt selection required)
        const allPayRes = await client.query(
          `SELECT * FROM payment_records WHERE invoice_id = $1 AND status = 'valid' ORDER BY paid_at DESC, id DESC FOR UPDATE`,
          [input.invoiceId]
        );
        if (allPayRes.rows.length === 0) {
          const err = new Error('No valid payment record found for this invoice') as Error & {
            statusCode?: number;
            code?: string;
          };
          err.statusCode = 404;
          err.code = 'PAYMENT_NOT_FOUND';
          throw err;
        }

        const totalPaidOnInvoice = allPayRes.rows.reduce((sum, row) => sum + toNumber(row.amount_bdt, 0), 0);
        const invRefSumRes = await client.query<{ refunded: string }>(
          `
          SELECT COALESCE(SUM(amount_bdt), 0)::text AS refunded
          FROM payment_refunds
          WHERE invoice_id = $1 AND status IN ('approved', 'completed')
          `,
          [input.invoiceId]
        );
        const alreadyRefundedOnInvoice = toNumber(invRefSumRes.rows[0]?.refunded, 0);
        const remainingRefundable = Math.max(0, totalPaidOnInvoice - alreadyRefundedOnInvoice);

        if (input.amountBDT > remainingRefundable + 0.01) {
          const err = new Error(
            `Refund ৳ ${input.amountBDT} exceeds remaining refundable balance ৳ ${remainingRefundable.toFixed(2)}`
          ) as Error & { statusCode?: number; code?: string };
          err.statusCode = 422;
          err.code = 'REFUND_EXCEEDS_PAID';
          throw err;
        }

        resolvedPaymentId = String(allPayRes.rows[0].id);
      }

      // 3-day return policy enforcement for product returns
      if (refundType === 'product_return') {
        const toDhakaDay = (d: Date) =>
          new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
        const invDayStr = toDhakaDay(new Date(inv.created_at || Date.now()));
        const todayStr = toDhakaDay(new Date());
        const diffDays = Math.floor(
          (new Date(`${todayStr}T00:00:00Z`).getTime() - new Date(`${invDayStr}T00:00:00Z`).getTime()) /
            (24 * 60 * 60 * 1000)
        );
        if (diffDays > 3 && !input.policyOverride) {
          const err = new Error(
            `Return policy window (3 days) expired (${diffDays} days since purchase). Enable override with reason note to proceed.`
          ) as Error & { statusCode?: number; code?: string };
          err.statusCode = 422;
          err.code = 'RETURN_WINDOW_EXPIRED';
          throw err;
        }
        const items = input.returnedItems || [];
        if (items.length === 0) {
          const err = new Error('Please select at least one product item to return.') as Error & {
            statusCode?: number;
            code?: string;
          };
          err.statusCode = 400;
          err.code = 'RETURN_ITEMS_REQUIRED';
          throw err;
        }
        const hasSellable = items.some((it) => it.condition === 'sellable');
        if (hasSellable && input.packagingIntact !== true && !input.policyOverride) {
          const err = new Error(
            'Packaging must be confirmed intact/sealed to restock returned products as sellable.'
          ) as Error & { statusCode?: number; code?: string };
          err.statusCode = 422;
          err.code = 'PACKAGING_NOT_INTACT';
          throw err;
        }

        // Prevent returning more than originally invoiced minus previously returned
        const invItems = Array.isArray(inv.items) ? (inv.items as Array<Record<string, unknown>>) : [];
        const prevRefRes = await client.query<{ returned_items: unknown }>(
          `SELECT returned_items FROM payment_refunds WHERE invoice_id = $1 AND refund_type = 'product_return' AND status IN ('approved', 'completed')`,
          [input.invoiceId]
        );
        const alreadyReturnedByKey = new Map<string, number>();
        for (const row of prevRefRes.rows) {
          const list = Array.isArray(row.returned_items) ? (row.returned_items as Array<Record<string, unknown>>) : [];
          for (const prev of list) {
            const key = String(prev.inventoryItemId || prev.description || '').toLowerCase();
            alreadyReturnedByKey.set(key, (alreadyReturnedByKey.get(key) || 0) + toNumber(prev.quantity, 0));
          }
        }
        for (const ret of items) {
          const key = String(ret.inventoryItemId || ret.description || '').toLowerCase();
          const soldLine = invItems.find(
            (li) => String(li.inventoryItemId || li.description || '').toLowerCase() === key
          );
          if (soldLine) {
            const soldQty = toNumber(soldLine.quantity, 0);
            const prevQty = alreadyReturnedByKey.get(key) || 0;
            if (prevQty + ret.quantity > soldQty + 0.001) {
              const err = new Error(
                `Cannot return ${ret.quantity}x "${ret.description}". Remaining returnable quantity is ${Math.max(0, soldQty - prevQty)}.`
              ) as Error & { statusCode?: number; code?: string };
              err.statusCode = 422;
              err.code = 'RETURN_QTY_EXCEEDS_SOLD';
              throw err;
            }
          }
        }
      }

      const refundId = `refd-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
      const refundNumber = generateCode('REF');
      const ins = await client.query(
        `
        INSERT INTO payment_refunds (
          id, refund_number, invoice_id, invoice_number, patient_id, patient_name,
          payment_id, amount_bdt, currency, method, transaction_ref, reason,
          refund_type, package_id, returned_items, packaging_intact, policy_override, policy_override_note,
          status, requested_by, approved_by, approved_at, paid_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'BDT', $9, $10, $11, $12, $13, $14::jsonb, $15, $16, $17, 'completed', $18, $18, NOW(), NOW())
        RETURNING *
        `,
        [
          refundId,
          refundNumber,
          input.invoiceId,
          String(inv.invoice_number || ''),
          String(inv.patient_id || ''),
          String(inv.patient_name || ''),
          resolvedPaymentId,
          input.amountBDT,
          payoutMethod,
          input.transactionRef || null,
          input.reason,
          refundType,
          input.packageId || null,
          input.returnedItems ? JSON.stringify(input.returnedItems) : null,
          input.packagingIntact ?? null,
          Boolean(input.policyOverride),
          input.policyOverrideNote?.trim() || null,
          actor.id,
        ]
      );

      // Treatment Session Refund: close remaining unused sessions & track refunded amount on package
      if (refundType === 'treatment_session' && input.packageId) {
        const pkgRes = await client.query('SELECT * FROM treatment_packages WHERE id = $1 FOR UPDATE', [
          input.packageId,
        ]);
        if (pkgRes.rows.length > 0) {
          const pkgRow = pkgRes.rows[0];
          const nextRefunded = Number(
            (toNumber(pkgRow.refunded_amount_bdt, 0) + input.amountBDT).toFixed(2)
          );
          const closeUnused = input.closeUnusedSessions !== false;
          if (closeUnused) {
            const completedSessions = Math.max(0, toNumber(pkgRow.completed_sessions, 0));
            if (completedSessions > 0) {
              await client.query(
                `
                UPDATE treatment_packages
                SET total_sessions = $4,
                    remaining_sessions = 0,
                    unlocked_sessions = LEAST(COALESCE(unlocked_sessions, $4), $4),
                    status = 'completed',
                    refunded_amount_bdt = $2,
                    closed_reason = $3,
                    updated_at = NOW()
                WHERE id = $1
                `,
                [
                  input.packageId,
                  nextRefunded,
                  `Refunded (${refundNumber}): ${input.reason}`,
                  completedSessions,
                ]
              );
            } else {
              await client.query(
                `
                UPDATE treatment_packages
                SET remaining_sessions = 0,
                    unlocked_sessions = 0,
                    status = 'cancelled',
                    refunded_amount_bdt = $2,
                    closed_reason = $3,
                    updated_at = NOW()
                WHERE id = $1
                `,
                [input.packageId, nextRefunded, `Refunded (${refundNumber}): ${input.reason}`]
              );
            }
          } else {
            await client.query(
              `
              UPDATE treatment_packages
              SET refunded_amount_bdt = $2,
                  updated_at = NOW()
              WHERE id = $1
              `,
              [input.packageId, nextRefunded]
            );
          }
        }
      }

      // Product Return: auto-restock sellable items or log damaged items (without inflating sellable stock)
      if (refundType === 'product_return' && Array.isArray(input.returnedItems)) {
        for (const ret of input.returnedItems) {
          if (!ret.inventoryItemId) continue;
          const itemRes = await client.query('SELECT * FROM inventory_items WHERE id = $1 FOR UPDATE', [
            ret.inventoryItemId,
          ]);
          if (itemRes.rows.length === 0) continue;
          const invItem = itemRes.rows[0];
          const currentStock = toNumber(invItem.current_stock, 0);
          const reorderLevel = toNumber(invItem.reorder_level, 5);
          const qty = Math.max(0, Number(ret.quantity || 0));
          if (qty <= 0) continue;

          if (ret.condition === 'sellable') {
            const nextStock = currentStock + qty;
            const nextStatus =
              nextStock <= 0 ? 'out_of_stock' : nextStock <= reorderLevel ? 'low_stock' : 'in_stock';
            await client.query(
              'UPDATE inventory_items SET current_stock = $2, status = $3, updated_at = NOW() WHERE id = $1',
              [ret.inventoryItemId, nextStock, nextStatus]
            );
            await client.query(
              `
              UPDATE product_batches
              SET quantity_on_hand = quantity_on_hand + $2, updated_at = NOW()
              WHERE id = (
                SELECT id FROM product_batches
                WHERE inventory_item_id = $1
                ORDER BY expiry_date DESC NULLS LAST, created_at DESC
                LIMIT 1
              )
              `,
              [ret.inventoryItemId, qty]
            );
            await client.query(
              `
              INSERT INTO stock_adjustments (
                id, item_id, item_name, branch_id, batch_number, adjustment_type,
                quantity_delta, balance_after, unit_cost_bdt, reason, adjusted_by, adjusted_at
              )
              VALUES ($1, $2, $3, $4, $5, 'sale_return', $6, $7, $8, $9, $10, NOW())
              `,
              [
                `stk-ret-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
                ret.inventoryItemId,
                String(invItem.name || ret.description),
                invItem.branch_id || inv.branch_id || null,
                String(invItem.batch_number || ''),
                qty,
                nextStock,
                toNumber(invItem.unit_cost_bdt, 0),
                `Customer Return (${refundNumber} / ${String(inv.invoice_number || '')}): ${input.reason}`,
                actor.name,
              ]
            );
            await client.query(
              `
              INSERT INTO stock_movements (
                id, branch_id, inventory_item_id, batch_number, movement_type,
                quantity_delta, balance_after, unit_cost_bdt, reference_type, reference_id, reason, performed_by
              )
              VALUES ($1, $2, $3, $4, 'customer_return', $5, $6, $7, 'refund', $8, $9, $10)
              `,
              [
                `smv-ret-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
                invItem.branch_id || inv.branch_id || null,
                ret.inventoryItemId,
                String(invItem.batch_number || ''),
                qty,
                nextStock,
                toNumber(invItem.unit_cost_bdt, 0),
                refundId,
                `Customer Return (${refundNumber}): ${input.reason}`,
                actor.name,
              ]
            );
          } else {
            // Damaged return: do NOT add to sellable stock, log for audit visibility
            await client.query(
              `
              INSERT INTO stock_adjustments (
                id, item_id, item_name, branch_id, batch_number, adjustment_type,
                quantity_delta, balance_after, unit_cost_bdt, reason, adjusted_by, adjusted_at
              )
              VALUES ($1, $2, $3, $4, $5, 'damaged', 0, $6, $7, $8, $9, NOW())
              `,
              [
                `stk-dmgr-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
                ret.inventoryItemId,
                String(invItem.name || ret.description),
                invItem.branch_id || inv.branch_id || null,
                String(invItem.batch_number || ''),
                currentStock,
                toNumber(invItem.unit_cost_bdt, 0),
                `Damaged Customer Return (${qty}x, not restocked) [${refundNumber}]: ${input.reason}`,
                actor.name,
              ]
            );
            await client.query(
              `
              INSERT INTO stock_movements (
                id, branch_id, inventory_item_id, batch_number, movement_type,
                quantity_delta, balance_after, unit_cost_bdt, reference_type, reference_id, reason, performed_by
              )
              VALUES ($1, $2, $3, $4, 'customer_return_damaged', 0, $5, $6, 'refund', $7, $8, $9)
              `,
              [
                `smv-dmgr-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
                invItem.branch_id || inv.branch_id || null,
                ret.inventoryItemId,
                String(invItem.batch_number || ''),
                currentStock,
                toNumber(invItem.unit_cost_bdt, 0),
                refundId,
                `Damaged Return (${qty}x, excluded from stock) [${refundNumber}]: ${input.reason}`,
                actor.name,
              ]
            );
          }
        }
      }

      // If payout method is Advance Wallet, credit the patient's wallet atomically
      if (payoutMethod === 'wallet' && inv.patient_id) {
        const ptRes = await client.query('SELECT * FROM patients WHERE id = $1 FOR UPDATE', [inv.patient_id]);
        if (ptRes.rows.length > 0) {
          const pt = ptRes.rows[0];
          const currentWallet = await deriveWalletBalancePg(String(pt.id), client);
          const nextBalance = Number((currentWallet.balanceBDT + input.amountBDT).toFixed(2));
          await client.query(
            `
            INSERT INTO patient_advance_transactions (
              id, patient_id, patient_name, patient_phone, branch_id, branch_name,
              tx_type, amount_bdt, balance_after_bdt, method, receipt_number,
              transaction_ref, invoice_id, invoice_number, notes, created_by, created_at
            )
            VALUES ($1, $2, $3, $4, $5, $6, 'reversal', $7, $8, 'wallet', $9, $10, $11, $12, $13, $14, NOW())
            `,
            [
              `adv-ref-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
              pt.id,
              pt.name || inv.patient_name || '',
              pt.phone || inv.patient_phone || '',
              inv.branch_id || pt.branch_id || actor.branchId || 'br-1',
              inv.branch_name || '',
              input.amountBDT,
              nextBalance,
              refundNumber,
              input.transactionRef || String(inv.invoice_number || ''),
              input.invoiceId,
              String(inv.invoice_number || ''),
              `Refund Credit (${refundNumber} • ${refundType.replace('_', ' ')}): ${input.reason}`,
              actor.name,
            ]
          );
          await client.query('UPDATE patients SET advance_balance_bdt = $2, updated_at = NOW() WHERE id = $1', [
            pt.id,
            nextBalance,
          ]);
        }
      }

      // Recompute net invoice paid vs refunds without mutating historical payment_records
      const totalPaid = await getValidPaidForInvoice(input.invoiceId, client);
      const totalInvRefundRes = await client.query<{ refunded: string }>(
        `SELECT COALESCE(SUM(amount_bdt), 0)::text AS refunded FROM payment_refunds WHERE invoice_id = $1 AND status IN ('approved', 'completed')`,
        [input.invoiceId]
      );
      const totalRefunded = toNumber(totalInvRefundRes.rows[0]?.refunded, 0);
      const netPaid = Math.max(0, Number((totalPaid - totalRefunded).toFixed(2)));
      const totalAmount = toNumber(inv.total_amount_bdt, 0);
      // Refunded amounts must NOT turn back into collectible patient Due
      const realDue = Math.max(0, Number((totalAmount - totalPaid).toFixed(2)));
      const nextStatus =
        netPaid <= 0.01 && totalRefunded > 0
          ? 'refunded'
          : realDue <= 0.01
          ? 'paid'
          : 'partially_paid';

      await client.query(
        `
        UPDATE invoices
        SET paid_amount_bdt = $2,
            due_amount_bdt = $3,
            status = $4,
            updated_at = NOW()
        WHERE id = $1
        `,
        [input.invoiceId, netPaid, realDue, nextStatus]
      );

      await client.query(
        `
        INSERT INTO domain_outbox_events (id, event_type, aggregate_type, aggregate_id, dedupe_key, payload, status)
        VALUES ($1, 'payment.refunded', 'refund', $2, $3, $4::jsonb, 'pending')
        ON CONFLICT (dedupe_key) DO NOTHING
        `,
        [
          `obx-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          refundId,
          `payment.refunded:${refundId}`,
          JSON.stringify({
            refundId,
            refundType,
            method: payoutMethod,
            paymentId: resolvedPaymentId,
            invoiceId: input.invoiceId,
            invoiceNumber: String(inv.invoice_number),
            patientId: String(inv.patient_id),
            amountBDT: input.amountBDT,
          }),
        ]
      );

      await pgLogAuditEvent(
        actor,
        refundType === 'product_return'
          ? 'PRODUCT_RETURN_REFUNDED'
          : refundType === 'treatment_session'
          ? 'TREATMENT_SESSION_REFUNDED'
          : 'PAYMENT_REFUNDED',
        'invoice',
        input.invoiceId,
        `Issued ${refundType} refund ${refundNumber} of ৳ ${input.amountBDT.toFixed(2)} via ${payoutMethod}. Reason: ${input.reason}`,
        ipAddress,
        client
      );

      const r = ins.rows[0];
      return {
        id: String(r.id),
        refundNumber: String(r.refund_number),
        invoiceId: String(r.invoice_id),
        invoiceNumber: String(inv.invoice_number || ''),
        patientId: String(inv.patient_id || ''),
        patientName: String(inv.patient_name || ''),
        paymentId: String(r.payment_id),
        amountBDT: toNumber(r.amount_bdt),
        currency: String(r.currency || 'BDT'),
        method: String(r.method || payoutMethod),
        transactionRef: r.transaction_ref ? String(r.transaction_ref) : undefined,
        reason: String(r.reason),
        refundType,
        packageId: r.package_id ? String(r.package_id) : undefined,
        returnedItems: Array.isArray(r.returned_items) ? r.returned_items : undefined,
        packagingIntact: r.packaging_intact === null || r.packaging_intact === undefined ? undefined : Boolean(r.packaging_intact),
        policyOverride: Boolean(r.policy_override),
        policyOverrideNote: r.policy_override_note ? String(r.policy_override_note) : undefined,
        status: String(r.status),
        requestedBy: String(r.requested_by),
        approvedBy: r.approved_by ? String(r.approved_by) : undefined,
        paidAt: r.paid_at ? toIsoString(r.paid_at) : undefined,
        createdAt: toIsoString(r.created_at),
      };
    });
  },

  // ---------------------------------------------------------------------------
  // Idempotent Payment Gateway Webhook Processor (Signature + Terminal-State Guard)
  // ---------------------------------------------------------------------------
  async processPaymentWebhook(params: {
    provider: string;
    providerEventId: string;
    invoiceId: string;
    amountBDT: number;
    currency: string;
    eventStatus: string;
    rawPayload: string;
    signatureHeader?: string;
    webhookSecret?: string;
    payload: Record<string, unknown>;
  }): Promise<{ deduplicated: boolean; ignored?: boolean; reason?: string; paymentId?: string }> {
    if (!params.webhookSecret || !params.webhookSecret.trim()) {
      const err = new Error('Payment webhook secret is not configured') as Error & {
        statusCode?: number;
        code?: string;
      };
      err.statusCode = 503;
      err.code = 'WEBHOOK_SECRET_NOT_CONFIGURED';
      throw err;
    }

    const validSig = verifyHmacSignature(params.rawPayload, params.signatureHeader, params.webhookSecret);
    if (!validSig) {
      const err = new Error('Invalid payment webhook HMAC signature') as Error & {
        statusCode?: number;
        code?: string;
      };
      err.statusCode = 401;
      err.code = 'INVALID_WEBHOOK_SIGNATURE';
      throw err;
    }

    if (params.currency.toUpperCase() !== 'BDT') {
      const err = new Error(`Unsupported payment currency '${params.currency}'; expected BDT`) as Error & {
        statusCode?: number;
        code?: string;
      };
      err.statusCode = 422;
      err.code = 'CURRENCY_MISMATCH';
      throw err;
    }

    if (!Number.isFinite(params.amountBDT) || params.amountBDT <= 0) {
      const err = new Error('Invalid payment webhook amount') as Error & { statusCode?: number; code?: string };
      err.statusCode = 400;
      err.code = 'INVALID_AMOUNT';
      throw err;
    }

    return withPgTransaction(async (client) => {
      // 1. Atomic idempotency check via UNIQUE(provider, provider_event_id)
      const whId = `pwh-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
      const whIns = await client.query(
        `
        INSERT INTO payment_webhook_events (
          id, provider, provider_event_id, invoice_id, amount_bdt, currency, event_status, payload
        )
        VALUES ($1, $2, $3, $4, $5, 'BDT', $6, $7::jsonb)
        ON CONFLICT (provider, provider_event_id) DO NOTHING
        RETURNING id
        `,
        [
          whId,
          params.provider,
          params.providerEventId,
          params.invoiceId,
          params.amountBDT,
          params.eventStatus,
          JSON.stringify(params.payload),
        ]
      );

      if ((whIns.rowCount || 0) === 0) {
        return { deduplicated: true, reason: 'Duplicate payment webhook event already processed' };
      }

      // 2. Lock invoice and guard against terminal states (void / refunded / cancelled)
      const invRes = await client.query('SELECT * FROM invoices WHERE id = $1 FOR UPDATE', [params.invoiceId]);
      if (invRes.rows.length === 0) {
        const err = new Error('Invoice referenced by payment webhook not found') as Error & {
          statusCode?: number;
          code?: string;
        };
        err.statusCode = 404;
        err.code = 'INVOICE_NOT_FOUND';
        throw err;
      }

      const inv = invRes.rows[0];
      if (['void', 'refunded', 'cancelled'].includes(String(inv.status))) {
        return {
          deduplicated: false,
          ignored: true,
          reason: `Late webhook ignored: invoice is already in terminal state '${inv.status}'`,
        };
      }

      if (params.eventStatus.toLowerCase() !== 'succeeded' && params.eventStatus.toLowerCase() !== 'paid') {
        return { deduplicated: false, ignored: true, reason: `Non-settlement status '${params.eventStatus}' logged` };
      }

      const totalAmount = toNumber(inv.total_amount_bdt, 0);
      const currentPaid = await getValidPaidForInvoice(params.invoiceId, client);
      const currentDue = Math.max(0, totalAmount - currentPaid);
      if (params.amountBDT > currentDue + 0.01) {
        const err = new Error(
          `Webhook payment ৳ ${params.amountBDT} exceeds remaining due ৳ ${currentDue.toFixed(2)}`
        ) as Error & { statusCode?: number; code?: string };
        err.statusCode = 422;
        err.code = 'AMOUNT_EXCEEDS_DUE';
        throw err;
      }

      const payId = `pay-wh-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      await client.query(
        `
        INSERT INTO payment_records (
          id, invoice_id, receipt_number, amount_bdt, currency, method,
          transaction_ref, provider_name, provider_reference, paid_at, received_by, status
        )
        VALUES ($1, $2, $3, $4, 'BDT', $5, $6, $7, $8, NOW(), 'payment_gateway', 'valid')
        `,
        [
          payId,
          params.invoiceId,
          generateCode('RCP'),
          params.amountBDT,
          params.provider.toLowerCase().includes('bkash') ? 'bkash' : 'card',
          params.providerEventId,
          params.provider,
          params.providerEventId,
        ]
      );

      await client.query(
        `INSERT INTO payment_allocations (id, payment_id, invoice_id, allocated_amount_bdt) VALUES ($1, $2, $3, $4)`,
        [`pal-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`, payId, params.invoiceId, params.amountBDT]
      );

      await client.query('UPDATE payment_webhook_events SET payment_id = $2 WHERE id = $1', [whId, payId]);

      const newPaid = await getValidPaidForInvoice(params.invoiceId, client);
      const newDue = Math.max(0, totalAmount - newPaid);
      const nextStatus = newDue <= 0.01 ? 'paid' : 'partially_paid';

      await client.query(
        'UPDATE invoices SET paid_amount_bdt = $2, due_amount_bdt = $3, status = $4, updated_at = NOW() WHERE id = $1',
        [params.invoiceId, newPaid, newDue, nextStatus]
      );

      await client.query(
        `
        INSERT INTO domain_outbox_events (id, event_type, aggregate_type, aggregate_id, dedupe_key, payload, status)
        VALUES ($1, 'payment.recorded', 'payment', $2, $3, $4::jsonb, 'pending')
        ON CONFLICT (dedupe_key) DO NOTHING
        `,
        [
          `obx-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          payId,
          `payment.recorded:${payId}`,
          JSON.stringify({
            paymentId: payId,
            invoiceId: params.invoiceId,
            invoiceNumber: String(inv.invoice_number),
            patientId: String(inv.patient_id),
            amountBDT: params.amountBDT,
          }),
        ]
      );

      return { deduplicated: false, paymentId: payId };
    });
  },

  // ---------------------------------------------------------------------------
  // Clinic Operational Expenses Ledger
  // ---------------------------------------------------------------------------
  async listExpenses(filters: {
    branchId?: string;
    category?: string;
    fromDate?: string;
    toDate?: string;
  }): Promise<ClinicExpense[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filters.branchId && filters.branchId !== 'all') {
      params.push(filters.branchId);
      conditions.push(`branch_id = $${params.length}`);
    }
    if (filters.category && filters.category !== 'all') {
      params.push(filters.category);
      conditions.push(`category = $${params.length}`);
    }
    if (filters.fromDate) {
      params.push(filters.fromDate);
      conditions.push(`expense_date >= $${params.length}::date`);
    }
    if (filters.toDate) {
      params.push(filters.toDate);
      conditions.push(`expense_date <= $${params.length}::date`);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const res = await pgQuery(
      `SELECT * FROM clinic_expenses ${where} ORDER BY expense_date DESC, created_at DESC`,
      params
    );

    return res.rows.map((r) => ({
      id: String(r.id),
      branchId: String(r.branch_id),
      branchName: String(r.branch_name || ''),
      category: r.category as ClinicExpenseCategory,
      title: String(r.title),
      amountBDT: toNumber(r.amount_bdt, 0),
      paymentMethod: (r.payment_method as PaymentMethod) || 'cash',
      expenseDate: toDateOnly(r.expense_date),
      referenceNo: r.reference_no ? String(r.reference_no) : undefined,
      notes: r.notes ? String(r.notes) : undefined,
      recordedById: r.recorded_by_id ? String(r.recorded_by_id) : undefined,
      recordedByName: String(r.recorded_by_name || ''),
      createdAt: toIsoString(r.created_at),
    }));
  },

  async createExpense(
    data: {
      branchId?: string;
      category: ClinicExpenseCategory;
      title: string;
      amountBDT: number;
      paymentMethod: PaymentMethod;
      expenseDate: string;
      referenceNo?: string;
      notes?: string;
    },
    actor: User,
    ipAddress: string
  ): Promise<ClinicExpense> {
    return withPgTransaction(async (client) => {
      const branch = await pgRequireBranch(data.branchId || actor.branchId, client);
      const id = `exp-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      const amount = Number(Number(data.amountBDT).toFixed(2));
      const res = await client.query(
        `
        INSERT INTO clinic_expenses (
          id, branch_id, branch_name, category, title, amount_bdt,
          payment_method, expense_date, reference_no, notes,
          recorded_by_id, recorded_by_name
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9, $10, $11, $12)
        RETURNING *
        `,
        [
          id,
          branch.id,
          branch.name,
          data.category,
          data.title.trim(),
          amount,
          data.paymentMethod,
          data.expenseDate,
          data.referenceNo?.trim() || null,
          data.notes?.trim() || null,
          actor.id,
          actor.name,
        ]
      );
      const r = res.rows[0];
      await pgLogAuditEvent(
        actor,
        'EXPENSE_RECORDED',
        'clinic_expense',
        id,
        `Recorded ৳${amount} (${data.category}: ${data.title.trim()}) at ${branch.name}`,
        ipAddress,
        client
      );
      return {
        id: String(r.id),
        branchId: String(r.branch_id),
        branchName: String(r.branch_name || branch.name),
        category: r.category as ClinicExpenseCategory,
        title: String(r.title),
        amountBDT: toNumber(r.amount_bdt, 0),
        paymentMethod: (r.payment_method as PaymentMethod) || 'cash',
        expenseDate: toDateOnly(r.expense_date),
        referenceNo: r.reference_no ? String(r.reference_no) : undefined,
        notes: r.notes ? String(r.notes) : undefined,
        recordedById: r.recorded_by_id ? String(r.recorded_by_id) : undefined,
        recordedByName: String(r.recorded_by_name || actor.name),
        createdAt: toIsoString(r.created_at),
      };
    });
  },

  async deleteExpense(
    id: string,
    actor: User,
    ipAddress: string
  ): Promise<{ deleted: boolean; id: string }> {
    return withPgTransaction(async (client) => {
      const existing = await client.query('SELECT * FROM clinic_expenses WHERE id = $1 FOR UPDATE', [id]);
      if (existing.rows.length === 0) {
        const err = new Error('Expense record not found') as Error & { statusCode?: number; code?: string };
        err.statusCode = 404;
        err.code = 'NOT_FOUND';
        throw err;
      }
      const row = existing.rows[0];
      await client.query('DELETE FROM clinic_expenses WHERE id = $1', [id]);
      await pgLogAuditEvent(
        actor,
        'EXPENSE_DELETED',
        'clinic_expense',
        id,
        `Deleted expense ${String(row.title)} (৳${toNumber(row.amount_bdt, 0)})`,
        ipAddress,
        client
      );
      return { deleted: true, id };
    });
  },
};
