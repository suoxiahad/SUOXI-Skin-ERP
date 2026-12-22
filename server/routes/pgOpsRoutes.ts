/**
 * SUOXI Skin Care & Aesthetic Center CRM
 * Phase 3 PostgreSQL Operational Modules Express Router
 *
 * Covers:
 *  - Inventory, Non-Destructive Stock Adjustments, Suppliers, Purchase Orders & GRN (ACID)
 *  - Call Center "Tomorrow's Sessions" Workbench (Independent Call/SMS Status + Safe Appointment Sync)
 *  - Referrals & Commission Management (AES-256-GCM Payout Details, Rules, Ledger & Payouts)
 *  - Audit Events
 *  - SMS (msg.mram.com.bd) & Email (cPanel SMTP) Gateways
 *  - Clinic Settings (General, Scheduling, Security), Backup Snapshots & Active Sessions
 *
 * Automatically activates when `DATABASE_URL` (postgresql://...) is configured.
 * Falls through transparently via `next('router')` when running in prototype preview mode.
 */

import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { User } from '../../src/types/index.ts';
import {
  actorHasAnyPermission,
  canUserAccessBranch,
  requireAnyPermission,
  resolveAuthorizedBranchScope,
} from '../auth/rbacMiddleware.ts';
import { isPostgresConfigured, pgQuery } from '../db/pgPool.ts';
import { pgCallCenterReferralsRepo } from '../repositories/pgCallCenterReferralsRepo.ts';
import {
  extractClientIp,
  pgRequireBranch,
  sendPgError,
  sendPgSuccess,
} from '../repositories/pgHelpers.ts';
import { pgInventoryRepo } from '../repositories/pgInventoryRepo.ts';
import { pgOpsSettingsRepo } from '../repositories/pgOpsSettingsRepo.ts';
import { isMaskedPhone, maskPhoneNumber } from '../utils/policyHelpers.ts';

export interface PgOpsRouterDeps {
  getCurrentUser: () => User;
  checkIdempotency: (req: Request, res: Response, next: NextFunction) => void;
  saveIdempotency: (key: string | undefined, statusCode: number, body: unknown) => void;
  getServerOutgoingIp?: () => Promise<string>;
}

function handlePgRouteError(res: Response, err: unknown, fallbackMessage: string) {
  const e = err as Error & { statusCode?: number; code?: string; details?: unknown };
  const status = e.statusCode || (e.code === '23505' ? 409 : 500);
  const code =
    e.code && !/^\d+$/.test(e.code)
      ? e.code
      : status === 404
      ? 'NOT_FOUND'
      : status === 409
      ? 'CONFLICT'
      : status === 422
      ? 'UNPROCESSABLE_ENTITY'
      : status === 402
      ? 'PAYMENT_REQUIRED'
      : status === 400
      ? 'BAD_REQUEST'
      : 'INTERNAL_ERROR';
  return sendPgError(res, status, code, e.message || fallbackMessage, e.details);
}

const dbIdSchema = z.union([z.number().int().positive(), z.string().trim().min(1)]).transform(String);

const createReferrerSchema = z.object({
  referrerType: z.enum(['doctor', 'patient', 'staff', 'agent', 'organization']),
  fullName: z.string().min(2).max(150),
  fullNameBn: z.string().max(150).optional().nullable(),
  mobile: z.string().min(11).max(20),
  email: z.string().email().optional().nullable().or(z.literal('')),
  organizationName: z.string().max(150).optional().nullable(),
  payoutMethod: z.enum(['bank_transfer', 'bKash', 'Nagad', 'cash', 'cheque']).default('bank_transfer'),
  payoutAccountDetails: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
});

const updateReferrerSchema = createReferrerSchema.partial().extend({
  status: z.enum(['active', 'inactive', 'suspended']).optional(),
});

const assignPatientReferrerSchema = z.object({
  referrerId: dbIdSchema,
  attributionReason: z.string().min(3).max(255),
});

const createCommissionRuleSchema = z.object({
  ruleName: z.string().min(2).max(150),
  description: z.string().optional().nullable(),
  referrerType: z.enum(['doctor', 'patient', 'staff', 'agent', 'organization', 'all']).default('all'),
  calculationType: z.enum(['percentage', 'fixed']).default('percentage'),
  rateValue: z.number().positive(),
  basis: z.enum(['paid_amount', 'invoice_total', 'service_price', 'package_price']).default('paid_amount'),
  appliesTo: z.enum(['all', 'service', 'package']).default('all'),
  serviceId: dbIdSchema.optional().nullable(),
  packageId: dbIdSchema.optional().nullable(),
  firstPurchaseOnly: z.boolean().default(false),
  minBaseAmount: z.number().min(0).default(0),
  maxCommissionAmount: z.number().positive().optional().nullable(),
  refundPolicy: z.enum(['none', 'full_reversal', 'proportional']).default('proportional'),
  withholdingTaxPercent: z.number().min(0).max(100).default(0),
  validFrom: z.string().min(10),
  validTo: z.string().min(10).optional().nullable(),
  isActive: z.boolean().default(true),
});

const approveCommissionsSchema = z.object({
  commissionIds: z.array(dbIdSchema).min(1),
});

const createPayoutSchema = z.object({
  referrerId: dbIdSchema,
  commissionIds: z.array(dbIdSchema).min(1),
  payoutMethod: z.enum(['bank_transfer', 'bKash', 'Nagad', 'cash', 'cheque']),
  paymentReference: z.string().min(2).max(100),
  paidDate: z.string().optional(),
  notes: z.string().optional().nullable(),
});

export function createPgOpsRouter(deps: PgOpsRouterDeps): express.Router {
  const router = express.Router();

  // Only intercept when PostgreSQL is configured
  router.use((_req, _res, next) => {
    if (!isPostgresConfigured()) {
      return next('router');
    }
    return next();
  });

  const param = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] || '' : v || '');

  const inventoryCreateGuard = requireAnyPermission(['inventory:create', 'inventory:*'], deps.getCurrentUser);
  const catalogOptionsUpdateGuard = requireAnyPermission(
    ['inventory:create', 'inventory:*', 'settings:update', 'settings:*'],
    deps.getCurrentUser
  );
  const inventoryAdjustGuard = requireAnyPermission(['inventory:adjust', 'inventory:*'], deps.getCurrentUser);
  const suppliersManageGuard = requireAnyPermission(['suppliers:manage', 'suppliers:*', 'inventory:*'], deps.getCurrentUser);
  const purchaseOrdersManageGuard = requireAnyPermission(
    ['purchase_orders:manage', 'purchase_orders:*', 'inventory:*'],
    deps.getCurrentUser
  );
  const referralsManageGuard = requireAnyPermission(['referrals:update', 'referrals:*'], deps.getCurrentUser);
  const referralsPayoutGuard = requireAnyPermission(['referrals:payout', 'referrals:*'], deps.getCurrentUser);
  const auditReadGuard = requireAnyPermission(['audit:read', 'audit:*'], deps.getCurrentUser);
  const notificationsManageGuard = requireAnyPermission(['notifications:manage', 'notifications:*'], deps.getCurrentUser);
  const settingsReadGuard = requireAnyPermission(['settings:read', 'settings:update', 'settings:*'], deps.getCurrentUser);
  const settingsUpdateGuard = requireAnyPermission(['settings:update', 'settings:*'], deps.getCurrentUser);
  const clinicalPresetsUpdateGuard = requireAnyPermission(
    ['rx_protocols:create', 'rx_protocols:*', 'consultations:create', 'consultations:*', 'settings:update', 'settings:*'],
    deps.getCurrentUser
  );
  const inventoryReadGuard = requireAnyPermission(
    [
      'inventory:read',
      'inventory:create',
      'inventory:adjust',
      'inventory:*',
      'suppliers:manage',
      'purchase_orders:manage',
      'billing:read',
      'billing:create',
      'billing:*',
      'consultations:read',
      'consultations:create',
      'consultations:*',
      'prescriptions:read',
      'prescriptions:create',
      'prescriptions:*',
      'rx_protocols:read',
      'rx_protocols:create',
      'rx_protocols:*',
      'sessions:create',
      'sessions:update',
      'sessions:*',
      'reports:read',
    ],
    deps.getCurrentUser
  );
  const inventoryAuditReadGuard = requireAnyPermission(
    ['inventory:read', 'inventory:create', 'inventory:adjust', 'inventory:*', 'reports:read'],
    deps.getCurrentUser
  );
  const suppliersReadGuard = requireAnyPermission(
    ['suppliers:manage', 'suppliers:*', 'purchase_orders:manage', 'inventory:read', 'inventory:create', 'inventory:*'],
    deps.getCurrentUser
  );
  const purchaseOrdersReadGuard = requireAnyPermission(
    ['purchase_orders:manage', 'purchase_orders:*', 'inventory:read', 'inventory:create', 'inventory:*'],
    deps.getCurrentUser
  );
  const callCenterReadGuard = requireAnyPermission(
    ['call_center:read', 'call_center:update', 'call_center:*', 'appointments:read', 'appointments:create'],
    deps.getCurrentUser
  );
  const callCenterWriteGuard = requireAnyPermission(['call_center:update', 'call_center:*'], deps.getCurrentUser);
  const callCenterBookGuard = requireAnyPermission(
    ['call_center:update', 'call_center:*', 'appointments:create', 'appointments:*'],
    deps.getCurrentUser
  );
  const referralsReadGuard = requireAnyPermission(
    ['referrals:read', 'referrals:create', 'referrals:update', 'referrals:payout', 'referrals:*', 'billing:read', 'billing:create', 'billing:*'],
    deps.getCurrentUser
  );
  const referralsCreateGuard = requireAnyPermission(['referrals:create', 'referrals:update', 'referrals:*'], deps.getCurrentUser);
  const referralsAssignGuard = requireAnyPermission(
    ['referrals:create', 'referrals:update', 'referrals:*', 'billing:create', 'billing:*'],
    deps.getCurrentUser
  );
  const referralsHistoryReadGuard = requireAnyPermission(
    ['referrals:read', 'referrals:create', 'referrals:update', 'referrals:*', 'patients:read', 'patients:*'],
    deps.getCurrentUser
  );
  const referralsOutboxGuard = requireAnyPermission(
    ['referrals:update', 'referrals:payout', 'referrals:*', 'billing:create', 'billing:*'],
    deps.getCurrentUser
  );
  const smsReadGuard = requireAnyPermission(
    ['notifications:read', 'notifications:send', 'notifications:manage', 'notifications:*', 'call_center:read', 'call_center:update', 'call_center:*'],
    deps.getCurrentUser
  );
  const smsSendGuard = requireAnyPermission(
    ['notifications:send', 'notifications:manage', 'notifications:*', 'call_center:update', 'call_center:*'],
    deps.getCurrentUser
  );
  const clinicalPresetsReadGuard = requireAnyPermission(
    [
      'rx_protocols:read',
      'rx_protocols:create',
      'rx_protocols:*',
      'consultations:read',
      'consultations:create',
      'consultations:update',
      'consultations:*',
      'prescriptions:read',
      'prescriptions:create',
      'prescriptions:*',
      'settings:read',
      'settings:update',
      'settings:*',
    ],
    deps.getCurrentUser
  );

  // ===========================================================================
  // 1. INVENTORY, STOCK ADJUSTMENTS, SUPPLIERS, PURCHASE ORDERS & GRN
  // ===========================================================================

  router.get('/api/v1/inventory', inventoryReadGuard, async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const scope = await resolveAuthorizedBranchScope(actor, req.query.branchId as string | undefined);
      if (!scope.allowed) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Branch access denied');
      }
      const list = await pgInventoryRepo.listInventory({
        branchId: scope.branchId,
        category: req.query.category as string | undefined,
        productType: req.query.productType as string | undefined,
        status: req.query.status as string | undefined,
        search: req.query.search as string | undefined,
      });
      return sendPgSuccess(res, list, { total: list.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load inventory');
    }
  });

  router.post('/api/v1/inventory', inventoryCreateGuard, async (req, res) => {
    const actor = deps.getCurrentUser();
    const schema = z.object({
      name: z.string().trim().min(2),
      category: z.string().trim().min(1).max(100),
      brand: z.string().trim().min(1),
      productType: z.string().trim().min(1).max(40).default('retail'),
      currentStock: z.number().int().min(0).default(0),
      unit: z.string().trim().min(1).max(40),
      reorderLevel: z.number().int().min(1).default(5),
      unitCostBDT: z.number().min(0),
      sellingPriceBDT: z.number().min(0),
      batchNumber: z.string().min(1),
      expiryDate: z.string().min(4),
      barcode: z.string().optional(),
      sku: z.string().optional(),
      description: z.string().optional(),
      usageProtocol: z.string().optional(),
      branchId: z.string().optional(),
      branchName: z.string().optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid product data', parsed.error.format());
    }

    try {
      const branch = await pgRequireBranch(parsed.data.branchId || actor.branchId);
      if (!(await canUserAccessBranch(actor, branch.id))) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Cannot create inventory item in unauthorized branch');
      }
      const created = await pgInventoryRepo.createInventoryItem(
        {
          ...parsed.data,
          branchId: branch.id,
          branchName: branch.name,
        },
        actor,
        extractClientIp(req.headers, req.ip)
      );
      return sendPgSuccess(res, created, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to create inventory product');
    }
  });

  router.get('/api/v1/inventory/adjustments', inventoryAuditReadGuard, async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const scope = await resolveAuthorizedBranchScope(actor, req.query.branchId as string | undefined);
      if (!scope.allowed) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Branch access denied');
      }
      const list = await pgInventoryRepo.listAdjustments(200, scope.branchId);
      return sendPgSuccess(res, list, { total: list.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load stock adjustments');
    }
  });

  router.post('/api/v1/inventory/adjust', inventoryAdjustGuard, deps.checkIdempotency, async (req, res) => {
    const schema = z.object({
      itemId: z.string(),
      adjustmentType: z.enum(['damaged', 'expired', 'clinic_use', 'restock', 'tester', 'audit_correction']),
      quantityDelta: z.number().int().refine((val) => val !== 0, 'Delta cannot be zero'),
      reason: z.string().min(5, 'A clinical or audit reason is required'),
      batchNumber: z.string().optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid stock adjustment', parsed.error.format());
    }

    try {
      const result = await pgInventoryRepo.adjustStock(
        parsed.data,
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      const idempotencyKey = req.headers['idempotency-key'] as string | undefined;
      deps.saveIdempotency(idempotencyKey, 201, { data: result });
      return sendPgSuccess(res, result, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to adjust stock');
    }
  });

  router.get('/api/v1/inventory/suppliers', suppliersReadGuard, async (_req, res) => {
    try {
      const list = await pgInventoryRepo.listSuppliers();
      return sendPgSuccess(res, list, { total: list.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load suppliers');
    }
  });

  router.post('/api/v1/inventory/suppliers', suppliersManageGuard, async (req, res) => {
    const schema = z.object({
      name: z.string().min(2),
      contactPerson: z.string().min(2),
      phone: z.string().min(6),
      email: z.string().email(),
      address: z.string().min(5),
      brandsSupplied: z.array(z.string()).default([]),
      paymentTerms: z.enum(['Net 15', 'Net 30', 'Cash on Delivery', 'Advance']).default('Net 30'),
      balanceDueBDT: z.number().min(0).default(0),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid supplier data', parsed.error.format());
    }

    try {
      const created = await pgInventoryRepo.createSupplier(
        parsed.data,
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      return sendPgSuccess(res, created, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to create supplier');
    }
  });

  router.patch('/api/v1/inventory/suppliers/:id', suppliersManageGuard, async (req, res) => {
    const schema = z.object({
      name: z.string().min(2).optional(),
      contactPerson: z.string().min(2).optional(),
      phone: z.string().min(6).optional(),
      email: z.string().email().optional(),
      address: z.string().min(3).optional(),
      brandsSupplied: z.array(z.string()).optional(),
      paymentTerms: z.enum(['Net 15', 'Net 30', 'Cash on Delivery', 'Advance']).optional(),
      isActive: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid supplier update payload', parsed.error.format());
    }
    try {
      const updated = await pgInventoryRepo.updateSupplier(
        param(req.params.id),
        parsed.data,
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'Supplier not found');
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update supplier');
    }
  });

  router.delete('/api/v1/inventory/suppliers/:id', suppliersManageGuard, async (req, res) => {
    try {
      const removed = await pgInventoryRepo.deleteSupplier(
        param(req.params.id),
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      if (!removed) return sendPgError(res, 404, 'NOT_FOUND', 'Supplier not found');
      return sendPgSuccess(res, removed);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to delete supplier');
    }
  });

  router.get('/api/v1/inventory/supplier-payments', suppliersReadGuard, async (req, res) => {
    try {
      const supplierId = req.query.supplierId ? String(req.query.supplierId) : undefined;
      const list = await pgInventoryRepo.listSupplierPayments(supplierId);
      return sendPgSuccess(res, list, { total: list.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load supplier payments');
    }
  });

  router.post(
    '/api/v1/inventory/suppliers/:id/payments',
    suppliersManageGuard,
    deps.checkIdempotency,
    async (req, res) => {
      const schema = z.object({
        amountBDT: z.number().positive(),
        method: z.enum(['cash', 'card', 'bkash', 'nagad', 'bank_transfer']).default('bank_transfer'),
        transactionRef: z.string().optional(),
        paidDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        notes: z.string().optional(),
        branchId: z.string().optional(),
        recordExpense: z.boolean().default(true),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid supplier payment payload', parsed.error.format());
      }
      try {
        const actor = deps.getCurrentUser();
        const targetBranchId = parsed.data.branchId || actor.branchId;
        if (targetBranchId && !(await canUserAccessBranch(actor, targetBranchId))) {
          return sendPgError(res, 403, 'FORBIDDEN', 'Unauthorized branch for supplier payment');
        }
        const result = await pgInventoryRepo.recordSupplierPayment(
          param(req.params.id),
          { ...parsed.data, branchId: targetBranchId },
          actor,
          extractClientIp(req.headers, req.ip)
        );
        deps.saveIdempotency(req.headers['idempotency-key'] as string | undefined, 201, { data: result });
        return sendPgSuccess(res, result, {}, 201);
      } catch (err) {
        return handlePgRouteError(res, err, 'Failed to record supplier payment');
      }
    }
  );

  router.get('/api/v1/inventory/purchases', purchaseOrdersReadGuard, async (_req, res) => {
    try {
      const list = await pgInventoryRepo.listPurchaseOrders();
      return sendPgSuccess(res, list, { total: list.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load purchase orders');
    }
  });

  router.post('/api/v1/inventory/purchases', purchaseOrdersManageGuard, async (req, res) => {
    const schema = z.object({
      supplierId: z.string(),
      expectedDeliveryDate: z.string(),
      invoiceNo: z.string().optional(),
      items: z
        .array(
          z.object({
            itemId: z.string(),
            orderedQty: z.number().int().positive(),
            unitCostBDT: z.number().min(0),
          })
        )
        .min(1),
      notes: z.string().optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid PO payload', parsed.error.format());
    }

    try {
      const created = await pgInventoryRepo.createPurchaseOrder(
        parsed.data,
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      return sendPgSuccess(res, created, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to create purchase order');
    }
  });

  router.post(
    '/api/v1/inventory/purchases/:id/payments',
    purchaseOrdersManageGuard,
    deps.checkIdempotency,
    async (req, res) => {
      const schema = z.object({
        amountBDT: z.number().positive(),
        method: z.enum(['cash', 'card', 'bkash', 'nagad', 'bank_transfer']).default('bank_transfer'),
        transactionRef: z.string().optional(),
        paidDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        notes: z.string().optional(),
        branchId: z.string().optional(),
        recordExpense: z.boolean().default(true),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid PO payment payload', parsed.error.format());
      }
      try {
        const actor = deps.getCurrentUser();
        const targetBranchId = parsed.data.branchId || actor.branchId;
        if (targetBranchId && !(await canUserAccessBranch(actor, targetBranchId))) {
          return sendPgError(res, 403, 'FORBIDDEN', 'Unauthorized branch for PO payment');
        }
        const poList = await pgInventoryRepo.listPurchaseOrders();
        const foundPo = poList.find((p) => p.id === param(req.params.id));
        if (!foundPo) {
          return sendPgError(res, 404, 'NOT_FOUND', 'Purchase order not found');
        }
        const result = await pgInventoryRepo.recordSupplierPayment(
          foundPo.supplierId,
          { ...parsed.data, branchId: targetBranchId, purchaseOrderId: foundPo.id },
          actor,
          extractClientIp(req.headers, req.ip)
        );
        deps.saveIdempotency(req.headers['idempotency-key'] as string | undefined, 201, { data: result });
        return sendPgSuccess(res, result, {}, 201);
      } catch (err) {
        return handlePgRouteError(res, err, 'Failed to record PO payment');
      }
    }
  );

  router.post(
    '/api/v1/inventory/purchases/:id/return',
    purchaseOrdersManageGuard,
    deps.checkIdempotency,
    async (req, res) => {
      const schema = z.object({
        reason: z.string().min(3),
        items: z
          .array(
            z.object({
              itemId: z.string().min(1),
              returnQty: z.number().int().positive(),
            })
          )
          .min(1),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid purchase return payload', parsed.error.format());
      }
      try {
        const result = await pgInventoryRepo.recordPurchaseReturn(
          param(req.params.id),
          parsed.data,
          deps.getCurrentUser(),
          extractClientIp(req.headers, req.ip)
        );
        deps.saveIdempotency(req.headers['idempotency-key'] as string | undefined, 201, { data: result });
        return sendPgSuccess(res, result, {}, 201);
      } catch (err) {
        return handlePgRouteError(res, err, 'Failed to record purchase return');
      }
    }
  );

  router.post('/api/v1/inventory/purchases/:id/receive', purchaseOrdersManageGuard, async (req, res) => {
    const schema = z.object({
      invoiceRefNumber: z.string().optional(),
      notes: z.string().optional(),
      items: z
        .array(
          z.object({
            itemId: z.string(),
            batchNumber: z.string().min(1),
            expiryDate: z.string().min(4),
            receivedQty: z.number().int().min(0),
            condition: z.enum(['good', 'damaged']).default('good'),
          })
        )
        .min(1),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid GRN payload', parsed.error.format());
    }

    try {
      const result = await pgInventoryRepo.receiveGRN(
        param(req.params.id),
        parsed.data,
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      return sendPgSuccess(res, result, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to receive GRN');
    }
  });

  router.get('/api/v1/inventory/grns', purchaseOrdersReadGuard, async (_req, res) => {
    try {
      const list = await pgInventoryRepo.listGoodsReceivedNotes();
      return sendPgSuccess(res, list, { total: list.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load GRNs');
    }
  });

  router.get('/api/v1/inventory/catalog-options', inventoryReadGuard, async (_req, res) => {
    try {
      const options = await pgOpsSettingsRepo.getProductCatalogOptions();
      return sendPgSuccess(res, options);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load product catalog options');
    }
  });

  router.put('/api/v1/inventory/catalog-options', catalogOptionsUpdateGuard, async (req, res) => {
    const optionItemSchema = z.object({
      value: z.string().trim().min(1).max(50),
      label: z.string().trim().min(1).max(100),
    });
    const schema = z.object({
      categories: z.array(z.string().trim().min(1).max(100)).min(1).max(100).optional(),
      classifications: z.array(optionItemSchema).min(1).max(50).optional(),
      units: z.array(optionItemSchema).min(1).max(50).optional(),
      renamedCategories: z
        .array(
          z.object({
            from: z.string().trim().min(1).max(100),
            to: z.string().trim().min(1).max(100),
          })
        )
        .optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid catalog options payload', parsed.error.format());
    }
    try {
      const updated = await pgOpsSettingsRepo.updateProductCatalogOptions(
        parsed.data,
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update product catalog options');
    }
  });

  router.patch('/api/v1/inventory/:id', inventoryCreateGuard, async (req, res) => {
    const patchSchema = z.object({
      name: z.string().trim().min(2).optional(),
      category: z.string().trim().min(1).max(100).optional(),
      brand: z.string().trim().min(1).optional(),
      productType: z.string().trim().min(1).max(40).optional(),
      unit: z.string().trim().min(1).max(40).optional(),
      sellingPriceBDT: z.number().min(0).optional(),
      unitCostBDT: z.number().min(0).optional(),
      reorderLevel: z.number().int().min(1).optional(),
      usageProtocol: z.string().optional(),
      description: z.string().optional(),
      barcode: z.string().trim().optional(),
      sku: z.string().trim().optional(),
      isActive: z.boolean().optional(),
    });
    const parsed = patchSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid product update payload', parsed.error.format());
    }
    try {
      const updated = await pgInventoryRepo.updateInventoryItem(
        param(req.params.id),
        parsed.data,
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      if (!updated) {
        return sendPgError(res, 404, 'NOT_FOUND', 'Product not found');
      }
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update inventory item');
    }
  });

  // ===========================================================================
  // 2. CALL CENTER "TOMORROW'S SESSIONS" WORKBENCH
  // ===========================================================================

  router.get('/api/v1/call-center/tomorrow-calls', callCenterReadGuard, async (_req, res) => {
    try {
      const [list, sec] = await Promise.all([
        pgCallCenterReferralsRepo.listTomorrowCalls(),
        pgOpsSettingsRepo.getSecuritySettings(),
      ]);
      const data = sec.maskPatientMobileInCallCenter
        ? list.map((item) => ({ ...item, patientPhone: maskPhoneNumber(item.patientPhone) }))
        : list;
      return sendPgSuccess(res, data, { total: data.length, masked: Boolean(sec.maskPatientMobileInCallCenter) });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load call center queue');
    }
  });

  router.patch('/api/v1/call-center/calls/:id', callCenterWriteGuard, async (req, res) => {
    const schema = z.object({
      callStatus: z
        .enum([
          'pending',
          'call_attempted',
          'confirmed',
          'rescheduled',
          'no_answer',
          'left_voicemail',
          'cancelled',
        ])
        .optional(),
      smsStatus: z.enum(['pending', 'gateway_accepted', 'sent', 'failed']).optional(),
      callNotes: z.string().optional(),
      callOutcome: z.string().optional(),
      patientIntent: z.string().optional(),
      followupPurpose: z.string().optional(),
      nextFollowupDate: z.string().optional(),
      nextFollowupTime: z.string().optional(),
      incrementAttempts: z.boolean().optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid call log data', parsed.error.format());
    }

    try {
      const [updated, sec] = await Promise.all([
        pgCallCenterReferralsRepo.updateCallTask(
          param(req.params.id),
          parsed.data,
          deps.getCurrentUser(),
          extractClientIp(req.headers, req.ip)
        ),
        pgOpsSettingsRepo.getSecuritySettings(),
      ]);
      if (!updated) {
        return sendPgError(res, 404, 'NOT_FOUND', 'Call task not found');
      }
      const data = sec.maskPatientMobileInCallCenter
        ? { ...updated, patientPhone: maskPhoneNumber(updated.patientPhone) }
        : updated;
      return sendPgSuccess(res, data);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update call task');
    }
  });

  router.post(
    '/api/v1/call-center/calls/:id/book-appointment',
    callCenterBookGuard,
    async (req, res) => {
      const schema = z.object({
        appointmentDate: z.string().min(8).optional(),
        appointmentTime: z.string().min(3).optional(),
        doctorId: z.string().optional(),
        serviceName: z.string().optional(),
        notes: z.string().optional(),
      });
      const parsed = schema.safeParse(req.body || {});
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid booking payload', parsed.error.format());
      }
      try {
        const [result, sec] = await Promise.all([
          pgCallCenterReferralsRepo.bookAppointmentFromCallTask(
            param(req.params.id),
            parsed.data,
            deps.getCurrentUser(),
            extractClientIp(req.headers, req.ip)
          ),
          pgOpsSettingsRepo.getSecuritySettings(),
        ]);
        if (!result) {
          return sendPgError(res, 404, 'NOT_FOUND', 'Call task not found');
        }
        const safeResult =
          sec.maskPatientMobileInCallCenter && result.task
            ? { ...result, task: { ...result.task, patientPhone: maskPhoneNumber(result.task.patientPhone) } }
            : result;
        return sendPgSuccess(res, safeResult, {}, 201);
      } catch (err) {
        return handlePgRouteError(res, err, 'Failed to book appointment from call task');
      }
    }
  );

  // ===========================================================================
  // 3. REFERRALS & COMMISSION MANAGEMENT
  // ===========================================================================

  router.get('/api/v1/referrals', referralsReadGuard, async (req, res) => {
    try {
      const page = req.query.page ? parseInt(req.query.page as string, 10) : 1;
      const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : 20;
      const result = await pgCallCenterReferralsRepo.listReferrers({
        search: req.query.search as string | undefined,
        type: req.query.type as string | undefined,
        status: req.query.status as string | undefined,
        page,
        limit,
      });
      return sendPgSuccess(res, result.data, {
        total: result.total,
        page: result.page,
        limit: result.limit,
      });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load referrers');
    }
  });

  router.post('/api/v1/referrals', referralsCreateGuard, async (req, res) => {
    const parsed = createReferrerSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid referrer payload', parsed.error.format());
    }

    try {
      const created = await pgCallCenterReferralsRepo.createReferrer(
        parsed.data,
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      return sendPgSuccess(res, created, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to create referrer');
    }
  });

  router.post('/api/v1/referrals/patients/:patientId/assign', referralsAssignGuard, async (req, res) => {
    const parsed = assignPatientReferrerSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid referral attribution payload', parsed.error.format());
    }

    try {
      const created = await pgCallCenterReferralsRepo.assignPatientReferrer(
        param(req.params.patientId),
        parsed.data,
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      return sendPgSuccess(res, created, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to assign patient referrer');
    }
  });

  router.get('/api/v1/referrals/patients/:patientId/history', referralsHistoryReadGuard, async (req, res) => {
    try {
      const data = await pgCallCenterReferralsRepo.getPatientReferralHistory(param(req.params.patientId));
      return sendPgSuccess(res, data);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load patient referral history');
    }
  });

  router.get('/api/v1/referrals/:id/detail', referralsReadGuard, async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const revealSecrets =
        actor.role === 'super_admin' ||
        (await actorHasAnyPermission(actor, ['referrals:payout', 'referrals:*']));
      const detail = await pgCallCenterReferralsRepo.getReferrerDetail(param(req.params.id), revealSecrets);
      if (!detail) {
        return sendPgError(res, 404, 'NOT_FOUND', `Referrer '${param(req.params.id)}' not found`);
      }
      return sendPgSuccess(res, detail);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load referrer details');
    }
  });

  router.get('/api/v1/referrals/:id', referralsReadGuard, async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const revealSecrets =
        actor.role === 'super_admin' ||
        (await actorHasAnyPermission(actor, ['referrals:payout', 'referrals:*']));
      const ref = await pgCallCenterReferralsRepo.getReferrerById(param(req.params.id), revealSecrets);
      if (!ref) {
        return sendPgError(res, 404, 'NOT_FOUND', `Referrer '${param(req.params.id)}' not found`);
      }
      return sendPgSuccess(res, ref);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load referrer');
    }
  });

  router.patch('/api/v1/referrals/:id', referralsManageGuard, async (req, res) => {
    const parsed = updateReferrerSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid referrer update payload', parsed.error.format());
    }

    try {
      const updated = await pgCallCenterReferralsRepo.updateReferrer(
        param(req.params.id),
        parsed.data,
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      if (!updated) {
        return sendPgError(res, 404, 'NOT_FOUND', `Referrer '${param(req.params.id)}' not found`);
      }
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update referrer');
    }
  });

  router.get('/api/v1/commissions', referralsReadGuard, async (req, res) => {
    try {
      const list = await pgCallCenterReferralsRepo.listCommissions({
        referrerId: req.query.referrerId as string | undefined,
        patientId: req.query.patientId as string | undefined,
        status: req.query.status as string | undefined,
        kind: req.query.kind as string | undefined,
      });
      return sendPgSuccess(res, list, { total: list.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load commissions');
    }
  });

  router.post('/api/v1/commissions/approve', referralsManageGuard, async (req, res) => {
    const parsed = approveCommissionsSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid approval payload', parsed.error.format());
    }

    try {
      const approved = await pgCallCenterReferralsRepo.approveCommissions(
        parsed.data.commissionIds,
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      return sendPgSuccess(res, approved, { count: approved.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to approve commissions');
    }
  });

  router.get('/api/v1/commissions/rules', referralsReadGuard, async (req, res) => {
    try {
      const isActive = req.query.isActive !== undefined ? req.query.isActive === 'true' : undefined;
      const rules = await pgCallCenterReferralsRepo.listCommissionRules({
        isActive,
        referrerType: req.query.referrerType as string | undefined,
      });
      return sendPgSuccess(res, rules, { total: rules.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load commission rules');
    }
  });

  router.post('/api/v1/commissions/rules', referralsManageGuard, async (req, res) => {
    const parsed = createCommissionRuleSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid commission rule payload', parsed.error.format());
    }

    try {
      const created = await pgCallCenterReferralsRepo.createCommissionRule(
        parsed.data,
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      return sendPgSuccess(res, created, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to create commission rule');
    }
  });

  router.patch('/api/v1/commissions/rules/:id', referralsManageGuard, async (req, res) => {
    const parsed = createCommissionRuleSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid commission rule update payload', parsed.error.format());
    }

    try {
      const updated = await pgCallCenterReferralsRepo.updateCommissionRule(
        param(req.params.id),
        parsed.data,
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      if (!updated) {
        return sendPgError(res, 404, 'NOT_FOUND', `Commission rule '${param(req.params.id)}' not found`);
      }
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update commission rule');
    }
  });

  router.get('/api/v1/commissions/payouts', referralsPayoutGuard, async (req, res) => {
    try {
      const list = await pgCallCenterReferralsRepo.listPayouts({
        referrerId: req.query.referrerId as string | undefined,
      });
      return sendPgSuccess(res, list, { total: list.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load commission payouts');
    }
  });

  router.post('/api/v1/commissions/payouts', referralsPayoutGuard, async (req, res) => {
    const parsed = createPayoutSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid payout payload', parsed.error.format());
    }

    try {
      const payout = await pgCallCenterReferralsRepo.createPayout(
        {
          ...parsed.data,
          notes: parsed.data.notes || undefined,
        },
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      return sendPgSuccess(res, payout, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to create payout');
    }
  });

  router.post('/api/v1/commissions/process-outbox', referralsOutboxGuard, async (_req, res) => {
    try {
      const result = await pgCallCenterReferralsRepo.processCommissionOutbox();
      return sendPgSuccess(res, { ...result, mode: 'postgresql_outbox' });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to process commission outbox');
    }
  });

  // ===========================================================================
  // 4. AUDIT EVENTS
  // ===========================================================================

  router.get('/api/v1/audit-events', auditReadGuard, async (req, res) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : 250;
      const list = await pgOpsSettingsRepo.listAuditEvents(limit);
      return sendPgSuccess(res, list, { total: list.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load audit events');
    }
  });

  // ===========================================================================
  // 5. INTEGRATIONS: SMS (msg.mram.com.bd) & EMAIL (cPanel SMTP)
  // ===========================================================================

  router.get('/api/v1/integration/sms/config', notificationsManageGuard, async (_req, res) => {
    try {
      const cfg = await pgOpsSettingsRepo.getSmsConfig();
      return sendPgSuccess(res, cfg);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load SMS configuration');
    }
  });

  router.put('/api/v1/integration/sms/config', notificationsManageGuard, async (req, res) => {
    try {
      const saved = await pgOpsSettingsRepo.updateSmsConfig(
        req.body || {},
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      return sendPgSuccess(res, saved);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update SMS configuration');
    }
  });

  router.get('/api/v1/integration/sms/balance', smsReadGuard, async (_req, res) => {
    try {
      const bal = await pgOpsSettingsRepo.checkSmsBalance(deps.getCurrentUser());
      return sendPgSuccess(res, bal);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to check SMS balance');
    }
  });

  router.post('/api/v1/integration/sms/send', smsSendGuard, async (req, res) => {
    const { recipientPhone, messageContent, messageType, label, senderId, recipientName, triggerEvent, callTaskId } = req.body || {};
    if (!messageContent || (!recipientPhone && !callTaskId)) {
      return sendPgError(res, 400, 'SMS_VALIDATION_FAILED', 'Recipient phone and message content are required');
    }

    try {
      let resolvedPhone = String(recipientPhone || '').trim();
      if (callTaskId && (!resolvedPhone || isMaskedPhone(resolvedPhone))) {
        const taskRes = await pgQuery<{ patient_phone: string | null }>(
          `SELECT patient_phone FROM call_center_tasks WHERE id = $1 LIMIT 1`,
          [String(callTaskId)]
        );
        if (taskRes.rows[0]?.patient_phone) {
          resolvedPhone = String(taskRes.rows[0].patient_phone);
        }
      }
      if (!resolvedPhone || isMaskedPhone(resolvedPhone)) {
        return sendPgError(res, 400, 'SMS_VALIDATION_FAILED', 'Valid unmasked recipient phone could not be resolved');
      }
      const serverIp = deps.getServerOutgoingIp ? await deps.getServerOutgoingIp() : 'VPS Server IP';
      const result = await pgOpsSettingsRepo.sendSms(
        { recipientPhone: resolvedPhone, messageContent, messageType, label, senderId, recipientName, triggerEvent },
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip),
        serverIp
      );
      return sendPgSuccess(res, result.body, {}, result.statusCode);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to send SMS');
    }
  });

  router.get('/api/v1/integration/sms/logs', smsReadGuard, async (_req, res) => {
    try {
      const list = await pgOpsSettingsRepo.listSmsLogs();
      return sendPgSuccess(res, list, { total: list.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load SMS logs');
    }
  });

  router.get('/api/v1/integration/sms/templates', smsReadGuard, async (_req, res) => {
    try {
      const list = await pgOpsSettingsRepo.listSmsTemplates();
      return sendPgSuccess(res, list, { total: list.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load SMS templates');
    }
  });

  const smsTemplateCreateSchema = z.object({
    name: z.string().trim().min(2, 'Template name is required').max(120),
    category: z.enum(['appointment', 'billing', 'clinical', 'security', 'promotional', 'general']).default('general'),
    type: z.enum(['text', 'unicode']).default('text'),
    label: z.enum(['transactional', 'promotional']).default('transactional'),
    content: z.string().trim().min(3, 'Message content is required').max(1500),
    variables: z.array(z.string()).optional(),
  });

  const smsTemplateUpdateSchema = smsTemplateCreateSchema.partial();

  router.post('/api/v1/integration/sms/templates', notificationsManageGuard, async (req, res) => {
    const parsed = smsTemplateCreateSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendPgError(res, 400, 'SMS_TEMPLATE_VALIDATION_FAILED', 'Invalid SMS template payload', parsed.error.format());
    }
    try {
      const created = await pgOpsSettingsRepo.createSmsTemplate(parsed.data);
      return sendPgSuccess(res, created, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to create SMS template');
    }
  });

  router.put('/api/v1/integration/sms/templates/:id', notificationsManageGuard, async (req, res) => {
    const parsed = smsTemplateUpdateSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendPgError(res, 400, 'SMS_TEMPLATE_VALIDATION_FAILED', 'Invalid SMS template payload', parsed.error.format());
    }
    try {
      const updated = await pgOpsSettingsRepo.updateSmsTemplate(param(req.params.id), parsed.data);
      if (!updated) {
        return sendPgError(res, 404, 'NOT_FOUND', 'SMS template not found');
      }
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update SMS template');
    }
  });

  router.delete('/api/v1/integration/sms/templates/:id', notificationsManageGuard, async (req, res) => {
    try {
      const id = param(req.params.id);
      const deleted = await pgOpsSettingsRepo.deleteSmsTemplate(id);
      if (!deleted) {
        return sendPgError(res, 404, 'NOT_FOUND', 'SMS template not found');
      }
      return sendPgSuccess(res, { deleted: true, id });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to delete SMS template');
    }
  });

  router.get('/api/v1/integration/email/config', notificationsManageGuard, async (_req, res) => {
    try {
      const cfg = await pgOpsSettingsRepo.getEmailConfig();
      return sendPgSuccess(res, cfg);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load Email configuration');
    }
  });

  router.put('/api/v1/integration/email/config', notificationsManageGuard, async (req, res) => {
    try {
      const saved = await pgOpsSettingsRepo.updateEmailConfig(
        req.body || {},
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      return sendPgSuccess(res, saved);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update Email configuration');
    }
  });

  router.post('/api/v1/integration/email/send-test', notificationsManageGuard, async (req, res) => {
    const { recipientEmail, subject } = req.body || {};
    if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
      return sendPgError(res, 400, 'INVALID_EMAIL', 'A valid recipient email address is required');
    }

    try {
      const result = await pgOpsSettingsRepo.sendTestEmail(
        { recipientEmail, subject },
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      return sendPgSuccess(res, result);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to send test email');
    }
  });

  router.get('/api/v1/integration/email/logs', notificationsManageGuard, async (_req, res) => {
    try {
      const list = await pgOpsSettingsRepo.listEmailLogs();
      return sendPgSuccess(res, list, { total: list.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load Email logs');
    }
  });

  router.get('/api/v1/integration/email/templates', notificationsManageGuard, async (_req, res) => {
    try {
      const list = await pgOpsSettingsRepo.listEmailTemplates();
      return sendPgSuccess(res, list, { total: list.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load Email templates');
    }
  });

  router.put('/api/v1/integration/email/templates/:id', notificationsManageGuard, async (req, res) => {
    try {
      const updated = await pgOpsSettingsRepo.updateEmailTemplate(param(req.params.id), req.body || {});
      if (!updated) {
        return sendPgError(res, 404, 'NOT_FOUND', 'Email template not found');
      }
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update Email template');
    }
  });

  // ===========================================================================
  // 6. SYSTEM SETTINGS, BACKUP RECORDS & ACTIVE SESSIONS
  // ===========================================================================

  router.get('/api/v1/settings/general', async (_req, res) => {
    try {
      const data = await pgOpsSettingsRepo.getGeneralSettings();
      return sendPgSuccess(res, data);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load general settings');
    }
  });

  router.put('/api/v1/settings/general', settingsUpdateGuard, async (req, res) => {
    try {
      const saved = await pgOpsSettingsRepo.updateGeneralSettings(
        req.body || {},
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      return sendPgSuccess(res, saved);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update general settings');
    }
  });

  router.get('/api/v1/settings/scheduling', async (_req, res) => {
    try {
      const data = await pgOpsSettingsRepo.getSchedulingSettings();
      return sendPgSuccess(res, data);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load scheduling settings');
    }
  });

  router.put('/api/v1/settings/scheduling', settingsUpdateGuard, async (req, res) => {
    try {
      const saved = await pgOpsSettingsRepo.updateSchedulingSettings(
        req.body || {},
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      return sendPgSuccess(res, saved);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update scheduling settings');
    }
  });

  router.get('/api/v1/settings/policy-summary', async (_req, res) => {
    try {
      const sec = await pgOpsSettingsRepo.getSecuritySettings();
      return sendPgSuccess(res, {
        allowDataExport: Boolean(sec.allowDataExport),
        maxDiscountPercentWithoutApproval: Number(sec.maxDiscountPercentWithoutApproval ?? 5),
        staffOwnMaxDiscountPercent: Number(sec.staffOwnMaxDiscountPercent ?? 25),
        staffReferMaxDiscountPercent: Number(sec.staffReferMaxDiscountPercent ?? 10),
        staffOwnMonthlyUsageLimit: Number(sec.staffOwnMonthlyUsageLimit ?? 2),
        staffReferMonthlyUsageLimit: Number(sec.staffReferMonthlyUsageLimit ?? 5),
        maskPatientMobileInCallCenter: Boolean(sec.maskPatientMobileInCallCenter),
        sessionTimeoutMinutes: Number(sec.sessionTimeoutMinutes ?? 60),
      });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load policy summary');
    }
  });

  router.get('/api/v1/settings/system-health', settingsReadGuard, async (_req, res) => {
    try {
      const health = await pgOpsSettingsRepo.getSystemHealth(deps.getServerOutgoingIp);
      return sendPgSuccess(res, health);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to inspect system health');
    }
  });

  router.get('/api/v1/settings/security', settingsReadGuard, async (_req, res) => {
    try {
      const data = await pgOpsSettingsRepo.getSecuritySettings();
      return sendPgSuccess(res, data);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load security settings');
    }
  });

  router.put('/api/v1/settings/security', settingsUpdateGuard, async (req, res) => {
    try {
      const saved = await pgOpsSettingsRepo.updateSecuritySettings(
        req.body || {},
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      return sendPgSuccess(res, saved);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update security settings');
    }
  });

  const clinicalPresetsSchema = z.object({
    complaintChips: z.array(z.string().trim().min(1).max(300)).optional(),
    pastHistoryChips: z
      .array(
        z.object({
          label: z.string().trim().min(1).max(300),
          critical: z.boolean().default(false),
        })
      )
      .optional(),
    operationHistoryChips: z.array(z.string().trim().min(1).max(300)).optional(),
    investigationChips: z.array(z.string().trim().min(1).max(300)).optional(),
    investigationItems: z
      .array(
        z.object({
          label: z.string().trim().min(1).max(300),
          category: z.string().trim().min(1).max(120),
        })
      )
      .optional(),
    diagnosisPresets: z.array(z.string().trim().min(1).max(300)).optional(),
    targetZones: z.array(z.string().trim().min(1).max(200)).optional(),
    examFindingChips: z.array(z.string().trim().min(1).max(300)).optional(),
    adviceChips: z.array(z.string().trim().min(1).max(600)).optional(),
  });

  router.get('/api/v1/clinical-presets', clinicalPresetsReadGuard, async (_req, res) => {
    try {
      const data = await pgOpsSettingsRepo.getClinicalPresets();
      return sendPgSuccess(res, data);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load clinical presets');
    }
  });

  router.put('/api/v1/clinical-presets', clinicalPresetsUpdateGuard, async (req, res) => {
    const parsed = clinicalPresetsSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendPgError(
        res,
        400,
        'VALIDATION_ERROR',
        'Invalid clinical presets payload',
        parsed.error.format()
      );
    }
    try {
      const saved = await pgOpsSettingsRepo.updateClinicalPresets(
        parsed.data,
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      return sendPgSuccess(res, saved);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update clinical presets');
    }
  });

  router.get('/api/v1/settings/backups', settingsReadGuard, async (_req, res) => {
    try {
      const list = await pgOpsSettingsRepo.listBackups();
      return sendPgSuccess(res, list, { total: list.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load backup snapshots');
    }
  });

  router.post('/api/v1/settings/backups/create', settingsUpdateGuard, async (req, res) => {
    try {
      const backupType = (req.body?.backupType || 'manual') as 'auto_daily' | 'manual' | 'pre_update';
      const created = await pgOpsSettingsRepo.createBackupRecord(
        backupType,
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      return sendPgSuccess(res, created, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to create backup record');
    }
  });

  router.get('/api/v1/settings/backups/download/:id', settingsReadGuard, async (req, res) => {
    try {
      const dump = await pgOpsSettingsRepo.generateBackupSqlDump(param(req.params.id));
      if (!dump) {
        return sendPgError(res, 404, 'NOT_FOUND', 'Backup snapshot not found');
      }
      res.setHeader('Content-Type', 'application/sql; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${dump.filename}"`);
      return res.send(dump.sql);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to download SQL backup dump');
    }
  });

  router.post('/api/v1/settings/backups/restore/:id', settingsUpdateGuard, async (req, res) => {
    try {
      const result = await pgOpsSettingsRepo.recordBackupRestore(
        param(req.params.id),
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      if (!result) {
        return sendPgError(res, 404, 'NOT_FOUND', 'Backup snapshot not found');
      }
      return sendPgSuccess(res, result);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to process restore request');
    }
  });

  router.get('/api/v1/settings/sessions', settingsReadGuard, async (req, res) => {
    try {
      const currentSessionId = (req as Request & { sessionId?: string }).sessionId;
      const list = await pgOpsSettingsRepo.listActiveSessions(currentSessionId);
      return sendPgSuccess(res, list, { total: list.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load active sessions');
    }
  });

  router.post('/api/v1/settings/sessions/revoke/:id', settingsUpdateGuard, async (req, res) => {
    try {
      const revoked = await pgOpsSettingsRepo.revokeSession(
        param(req.params.id),
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      if (!revoked) {
        return sendPgError(res, 404, 'NOT_FOUND', 'Session not found');
      }
      return sendPgSuccess(res, {
        success: true,
        message: `Session revoked for ${revoked.userName}`,
      });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to revoke session');
    }
  });

  router.post('/api/v1/settings/sessions/revoke-all', settingsUpdateGuard, async (req, res) => {
    try {
      const currentSessionId = (req as Request & { sessionId?: string }).sessionId;
      const count = await pgOpsSettingsRepo.revokeAllOtherSessions(
        currentSessionId,
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      return sendPgSuccess(res, {
        success: true,
        message: `Terminated ${count} concurrent sessions across all terminals`,
      });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to revoke concurrent sessions');
    }
  });

  return router;
}
