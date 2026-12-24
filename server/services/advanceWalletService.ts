/**
 * SUOXI Skin Care & Aesthetic Center CRM
 * PostgreSQL Service: Patient Prepaid Advance Wallet & Multi-Treatment Bundle Allocation
 *
 * Ensures strict atomicity (`SELECT ... FOR UPDATE`), immutable advance ledger rows,
 * automatic wallet reversal on invoice void, and proportional bundle-to-session allocation.
 */

import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import type {
  AdvanceWalletTransaction,
  PatientAdvanceWalletSummary,
  PaymentMethod,
  User,
} from '../../src/types/index.ts';
import { pgQuery, withPgTransaction } from '../db/pgPool.ts';
import { generateCode, pgLogAuditEvent, pgRequireBranch, toIsoString, toNumber } from '../repositories/pgHelpers.ts';

let schemaEnsurePromise: Promise<void> | null = null;

export async function ensureAdvanceWalletSchema(): Promise<void> {
  if (!schemaEnsurePromise) {
    schemaEnsurePromise = (async () => {
      await pgQuery(`
        ALTER TABLE patients
          ADD COLUMN IF NOT EXISTS advance_balance_bdt NUMERIC(12,2) NOT NULL DEFAULT 0;

        CREATE TABLE IF NOT EXISTS patient_advance_transactions (
          id TEXT PRIMARY KEY,
          patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
          patient_name VARCHAR(255) DEFAULT '',
          patient_phone VARCHAR(40) DEFAULT '',
          branch_id TEXT NOT NULL,
          branch_name VARCHAR(120) DEFAULT '',
          tx_type VARCHAR(24) NOT NULL,
          amount_bdt NUMERIC(12,2) NOT NULL CHECK (amount_bdt >= 0),
          balance_after_bdt NUMERIC(12,2) NOT NULL DEFAULT 0,
          method VARCHAR(32) NOT NULL DEFAULT 'cash',
          receipt_number VARCHAR(64) NOT NULL,
          transaction_ref VARCHAR(120),
          invoice_id TEXT,
          invoice_number VARCHAR(64),
          notes TEXT DEFAULT '',
          created_by VARCHAR(160) NOT NULL DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE INDEX IF NOT EXISTS idx_pat_adv_tx_patient_date
          ON patient_advance_transactions (patient_id, created_at DESC);

        CREATE INDEX IF NOT EXISTS idx_pat_adv_tx_branch_date
          ON patient_advance_transactions (branch_id, created_at DESC);

        CREATE INDEX IF NOT EXISTS idx_pat_adv_tx_invoice
          ON patient_advance_transactions (invoice_id);
      `);
    })().catch((err) => {
      schemaEnsurePromise = null;
      throw err;
    });
  }
  return schemaEnsurePromise;
}

function mapAdvanceTxRow(row: Record<string, unknown>): AdvanceWalletTransaction {
  return {
    id: String(row.id),
    patientId: String(row.patient_id),
    patientName: row.patient_name ? String(row.patient_name) : undefined,
    patientPhone: row.patient_phone ? String(row.patient_phone) : undefined,
    branchId: String(row.branch_id || ''),
    branchName: row.branch_name ? String(row.branch_name) : undefined,
    type: (row.tx_type as AdvanceWalletTransaction['type']) || 'deposit',
    amountBDT: toNumber(row.amount_bdt, 0),
    balanceAfterBDT: toNumber(row.balance_after_bdt, 0),
    method: (row.method as PaymentMethod) || 'cash',
    receiptNumber: String(row.receipt_number || ''),
    transactionRef: row.transaction_ref ? String(row.transaction_ref) : undefined,
    invoiceId: row.invoice_id ? String(row.invoice_id) : undefined,
    invoiceNumber: row.invoice_number ? String(row.invoice_number) : undefined,
    notes: row.notes ? String(row.notes) : undefined,
    createdAt: toIsoString(row.created_at),
    createdBy: String(row.created_by || ''),
  };
}

export async function deriveWalletBalancePg(patientId: string, client?: PoolClient): Promise<{
  balanceBDT: number;
  totalDepositedBDT: number;
  totalDeductedBDT: number;
}> {
  await ensureAdvanceWalletSchema();
  const sql = `
    SELECT
      COALESCE(SUM(CASE WHEN tx_type IN ('deposit', 'reversal') THEN amount_bdt ELSE 0 END), 0)::numeric AS credits,
      COALESCE(SUM(CASE WHEN tx_type IN ('deduction', 'refund') THEN amount_bdt ELSE 0 END), 0)::numeric AS debits
    FROM patient_advance_transactions
    WHERE patient_id = $1
  `;
  const res = client ? await client.query(sql, [patientId]) : await pgQuery(sql, [patientId]);
  const credits = toNumber(res.rows[0]?.credits, 0);
  const debits = toNumber(res.rows[0]?.debits, 0);
  return {
    balanceBDT: Math.max(0, Number((credits - debits).toFixed(2))),
    totalDepositedBDT: Number(credits.toFixed(2)),
    totalDeductedBDT: Number(debits.toFixed(2)),
  };
}

export async function getPatientAdvanceWalletPg(patientId: string): Promise<PatientAdvanceWalletSummary> {
  await ensureAdvanceWalletSchema();
  const [summary, txRes] = await Promise.all([
    deriveWalletBalancePg(patientId),
    pgQuery(
      'SELECT * FROM patient_advance_transactions WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 100',
      [patientId]
    ),
  ]);
  return {
    patientId,
    balanceBDT: summary.balanceBDT,
    totalDepositedBDT: summary.totalDepositedBDT,
    totalDeductedBDT: summary.totalDeductedBDT,
    transactions: txRes.rows.map(mapAdvanceTxRow),
  };
}

export async function listAdvanceTransactionsPg(filters?: {
  branchId?: string;
  patientId?: string;
}): Promise<AdvanceWalletTransaction[]> {
  await ensureAdvanceWalletSchema();
  const conds: string[] = [];
  const params: unknown[] = [];
  if (filters?.branchId && filters.branchId !== 'all') {
    params.push(filters.branchId);
    conds.push(`branch_id = $${params.length}`);
  }
  if (filters?.patientId) {
    params.push(filters.patientId);
    conds.push(`patient_id = $${params.length}`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await pgQuery(
    `SELECT * FROM patient_advance_transactions ${where} ORDER BY created_at DESC LIMIT 1000`,
    params
  );
  return res.rows.map(mapAdvanceTxRow);
}

export async function depositAdvanceWalletPg(
  input: {
    patientId: string;
    branchId?: string;
    amountBDT: number;
    method: 'cash' | 'bangla_qr' | 'card' | 'bkash' | 'nagad' | 'bank_transfer';
    transactionRef?: string;
    notes?: string;
  },
  actor: User,
  ipAddress: string
): Promise<{ wallet: PatientAdvanceWalletSummary; transaction: AdvanceWalletTransaction }> {
  await ensureAdvanceWalletSchema();
  return withPgTransaction(async (client) => {
    const ptRes = await client.query('SELECT * FROM patients WHERE id = $1 FOR UPDATE', [input.patientId]);
    if (ptRes.rows.length === 0) {
      const err = new Error('Patient not found') as Error & { statusCode?: number; code?: string };
      err.statusCode = 404;
      err.code = 'NOT_FOUND';
      throw err;
    }
    const pt = ptRes.rows[0];
    const branch = await pgRequireBranch(input.branchId || pt.branch_id || actor.branchId, client);

    const amt = Number(Number(input.amountBDT).toFixed(2));
    if (!Number.isFinite(amt) || amt <= 0) {
      const err = new Error('Advance deposit amount must be greater than zero') as Error & {
        statusCode?: number;
        code?: string;
      };
      err.statusCode = 400;
      err.code = 'VALIDATION_ERROR';
      throw err;
    }

    const current = await deriveWalletBalancePg(input.patientId, client);
    const nextBalance = Number((current.balanceBDT + amt).toFixed(2));
    const txId = `adv-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const receiptNumber = generateCode('ADV');

    const txRes = await client.query(
      `
      INSERT INTO patient_advance_transactions (
        id, patient_id, patient_name, patient_phone, branch_id, branch_name,
        tx_type, amount_bdt, balance_after_bdt, method, receipt_number,
        transaction_ref, notes, created_by, created_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, 'deposit', $7, $8, $9, $10, $11, $12, $13, NOW())
      RETURNING *
      `,
      [
        txId,
        pt.id,
        pt.name || '',
        pt.phone || '',
        branch.id,
        branch.name,
        amt,
        nextBalance,
        input.method,
        receiptNumber,
        input.transactionRef || `${input.method.toUpperCase()}-${crypto.randomInt(1000, 9999)}`,
        input.notes?.trim() || 'Patient Prepaid Advance Deposit',
        actor.name,
      ]
    );

    await client.query('UPDATE patients SET advance_balance_bdt = $2, updated_at = NOW() WHERE id = $1', [
      pt.id,
      nextBalance,
    ]);

    await pgLogAuditEvent(
      actor,
      'ADVANCE_WALLET_DEPOSIT',
      'patient_advance_wallet',
      pt.id,
      `Collected ৳ ${amt.toLocaleString()} advance deposit via ${input.method} (${receiptNumber}) for ${pt.name}. New Advance Balance: ৳ ${nextBalance.toLocaleString()}`,
      ipAddress,
      client
    );

    const allTx = await client.query(
      'SELECT * FROM patient_advance_transactions WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 100',
      [pt.id]
    );
    const summaryAfter = await deriveWalletBalancePg(pt.id, client);

    return {
      transaction: mapAdvanceTxRow(txRes.rows[0]),
      wallet: {
        patientId: String(pt.id),
        balanceBDT: summaryAfter.balanceBDT,
        totalDepositedBDT: summaryAfter.totalDepositedBDT,
        totalDeductedBDT: summaryAfter.totalDeductedBDT,
        transactions: allTx.rows.map(mapAdvanceTxRow),
      },
    };
  });
}

export async function deductAdvanceWalletInTx(
  client: PoolClient,
  params: {
    patientId: string;
    branchId: string;
    branchName: string;
    amountBDT: number;
    invoiceId: string;
    invoiceNumber: string;
    notes?: string;
    actorName: string;
  }
): Promise<AdvanceWalletTransaction> {
  await ensureAdvanceWalletSchema();
  const ptRes = await client.query('SELECT * FROM patients WHERE id = $1 FOR UPDATE', [params.patientId]);
  if (ptRes.rows.length === 0) {
    const err = new Error('Patient not found') as Error & { statusCode?: number; code?: string };
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }
  const pt = ptRes.rows[0];
  const current = await deriveWalletBalancePg(params.patientId, client);
  const amt = Number(Number(params.amountBDT).toFixed(2));

  if (amt <= 0) {
    const err = new Error('Wallet deduction must be greater than zero') as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }

  if (amt > current.balanceBDT + 0.01) {
    const err = new Error(
      `Insufficient Patient Advance Balance. Available: ৳ ${current.balanceBDT.toLocaleString()}, Requested: ৳ ${amt.toLocaleString()}.`
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = 422;
    err.code = 'INSUFFICIENT_ADVANCE_BALANCE';
    throw err;
  }

  const nextBalance = Math.max(0, Number((current.balanceBDT - amt).toFixed(2)));
  const txId = `adv-ded-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const receiptNumber = generateCode('WDR');

  const res = await client.query(
    `
    INSERT INTO patient_advance_transactions (
      id, patient_id, patient_name, patient_phone, branch_id, branch_name,
      tx_type, amount_bdt, balance_after_bdt, method, receipt_number,
      transaction_ref, invoice_id, invoice_number, notes, created_by, created_at
    )
    VALUES ($1, $2, $3, $4, $5, $6, 'deduction', $7, $8, 'wallet', $9, $10, $11, $12, $13, $14, NOW())
    RETURNING *
    `,
    [
      txId,
      pt.id,
      pt.name || '',
      pt.phone || '',
      params.branchId,
      params.branchName,
      amt,
      nextBalance,
      receiptNumber,
      params.invoiceNumber,
      params.invoiceId,
      params.invoiceNumber,
      params.notes || `Applied from Advance Wallet toward ${params.invoiceNumber}`,
      params.actorName,
    ]
  );

  await client.query('UPDATE patients SET advance_balance_bdt = $2, updated_at = NOW() WHERE id = $1', [
    pt.id,
    nextBalance,
  ]);

  return mapAdvanceTxRow(res.rows[0]);
}

export async function reverseAdvanceWalletForInvoiceInTx(
  client: PoolClient,
  params: {
    patientId: string;
    branchId: string;
    branchName: string;
    invoiceId: string;
    invoiceNumber: string;
    reason: string;
    actorName: string;
  }
): Promise<number> {
  await ensureAdvanceWalletSchema();
  const dedRes = await client.query(
    `
    SELECT COALESCE(SUM(amount_bdt), 0)::numeric AS total_deducted
    FROM patient_advance_transactions
    WHERE invoice_id = $1 AND tx_type = 'deduction'
    `,
    [params.invoiceId]
  );
  const revRes = await client.query(
    `
    SELECT COALESCE(SUM(amount_bdt), 0)::numeric AS total_reversed
    FROM patient_advance_transactions
    WHERE invoice_id = $1 AND tx_type = 'reversal'
    `,
    [params.invoiceId]
  );
  const alreadyReversed = toNumber(revRes.rows[0]?.total_reversed, 0);
  const totalDeducted = toNumber(dedRes.rows[0]?.total_deducted, 0);
  const toRestore = Math.max(0, Number((totalDeducted - alreadyReversed).toFixed(2)));
  if (toRestore <= 0) return 0;

  const ptRes = await client.query('SELECT * FROM patients WHERE id = $1 FOR UPDATE', [params.patientId]);
  const pt = ptRes.rows[0];
  const current = await deriveWalletBalancePg(params.patientId, client);
  const nextBalance = Number((current.balanceBDT + toRestore).toFixed(2));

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
      `adv-rev-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      params.patientId,
      pt?.name || '',
      pt?.phone || '',
      params.branchId,
      params.branchName,
      toRestore,
      nextBalance,
      generateCode('WRV'),
      params.invoiceNumber,
      params.invoiceId,
      params.invoiceNumber,
      `Restored to Advance Wallet (Voided ${params.invoiceNumber}): ${params.reason}`,
      params.actorName,
    ]
  );

  await client.query('UPDATE patients SET advance_balance_bdt = $2, updated_at = NOW() WHERE id = $1', [
    params.patientId,
    nextBalance,
  ]);

  return toRestore;
}

export interface BundleSessionSpec {
  packageName: string;
  serviceCategory: string;
  totalSessions: number;
  priceBDT: number;
}

/**
 * Computes proportional net prices across multi-treatment bundle items after overall invoice discount.
 * Ensures sum of allocated Session Wallet `priceBDT` values aligns accurately with the discounted treatment portion.
 */
export function computeBundleSessionAllocations(
  items: Array<{
    description: string;
    quantity: number;
    unitPriceBDT: number;
    discountBDT?: number;
    totalBDT: number;
    itemType?: 'procedure' | 'package' | 'product';
    totalSessions?: number;
    category?: string;
  }>,
  invoiceDiscountBDT: number,
  includeProceduresAsBundles: boolean
): BundleSessionSpec[] {
  const lineSubtotal = items.reduce((s, it) => s + Math.max(0, Number(it.totalBDT || 0)), 0);
  const discountRatio =
    lineSubtotal > 0 ? Math.max(0, (lineSubtotal - Math.max(0, invoiceDiscountBDT)) / lineSubtotal) : 1;

  const specs: BundleSessionSpec[] = [];
  for (const it of items) {
    const isPackage = it.itemType === 'package';
    const isProcedureBundle = includeProceduresAsBundles && it.itemType !== 'product';
    if (!isPackage && !isProcedureBundle) continue;

    let sessionsPerUnit = Number(it.totalSessions || 0);
    if (!sessionsPerUnit && isPackage) {
      const m = String(it.description || '').match(/(\d+)\s*Session/i);
      sessionsPerUnit = m ? parseInt(m[1], 10) : 4;
    }
    const totalSessions = isPackage
      ? Math.max(1, Math.round(sessionsPerUnit * Math.max(1, Number(it.quantity || 1))))
      : Math.max(1, Math.round(Number(it.quantity || 1)));

    const allocatedPrice = Number(Math.max(0, Number(it.totalBDT || 0) * discountRatio).toFixed(2));
    specs.push({
      packageName: it.description,
      serviceCategory: it.category || (isPackage ? 'Packages' : 'Multi-Treatment Plan'),
      totalSessions,
      priceBDT: allocatedPrice,
    });
  }
  return specs;
}
