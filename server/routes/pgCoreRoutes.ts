/**
 * SUOXI Skin Care & Aesthetic Center CRM
 * Phase 2 PostgreSQL Core Clinical & Financial Express Router
 *
 * Covers:
 *  - Branches & Staff Users / Roles / Duty Rosters / Security Logs
 *  - Patients & Medical Documents
 *  - Appointments (List, Detail, Create, Update, Status, Cancel, Reschedule)
 *  - Doctor Consultations, Prescriptions (Frozen Lifestyle Snapshot) & Rx Protocols
 *  - Treatment Packages, Package Installments & Non-Duplicate Session Deductions (ACID)
 *  - Billing Invoices, Derived Payments, Voiding & Daily Closing Reports (ACID)
 *
 * Automatically activates when `DATABASE_URL` (postgresql://...) is configured.
 * Falls through transparently via `next()` when running in prototype preview mode.
 */

import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { User } from '../../src/types/index.ts';
import {
  actorHasAnyPermission,
  canUserAccessBranch,
  hasPermissionCode,
  requireAnyPermission,
  requirePermission,
  resolveAuthorizedBranchScope,
  resolveEffectivePermissions,
  resolveRequestActor,
} from '../auth/rbacMiddleware.ts';
import { isPostgresConfigured } from '../db/pgPool.ts';
import { pgBillingPackageRepo } from '../repositories/pgBillingPackageRepo.ts';
import {
  extractClientIp,
  pgLogAuditEvent,
  sendPgError,
  sendPgSuccess,
} from '../repositories/pgHelpers.ts';
import { pgOrgRepo } from '../repositories/pgOrgRepo.ts';
import { pgOpsSettingsRepo } from '../repositories/pgOpsSettingsRepo.ts';
import { validateDiscountPolicy } from '../utils/policyHelpers.ts';
import {
  consumeDiscountApprovalToken,
  listPgDiscountApprovers,
  requestDiscountOtpChallenge,
  verifyDiscountOtpChallenge,
} from '../services/discountOtpService.ts';
import {
  depositAdvanceWalletPg,
  getPatientAdvanceWalletPg,
  listAdvanceTransactionsPg,
} from '../services/advanceWalletService.ts';
import {
  bulkImportStaffDirectory,
  deleteStaffDirectoryEmployee,
  listStaffDirectory,
  toggleStaffDirectoryStatus,
  upsertStaffDirectoryEmployee,
  verifyStaffEmployeeForDiscount,
} from '../services/staffDirectoryService.ts';
import { pgPatientClinicalRepo } from '../repositories/pgPatientClinicalRepo.ts';
import { pgCallCenterReferralsRepo } from '../repositories/pgCallCenterReferralsRepo.ts';

export interface PgCoreRouterDeps {
  getCurrentUser: () => User;
  checkIdempotency: (req: Request, res: Response, next: NextFunction) => void;
  saveIdempotency: (key: string | undefined, statusCode: number, body: unknown) => void;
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

const rxProtocolMedicineSchema = z.object({
  name: z.string().min(1),
  genericName: z.string().optional(),
  form: z.enum(['Tablet', 'Capsule', 'Cream', 'Gel', 'Serum', 'Sunscreen', 'Facewash', 'Lotion']),
  routinePeriod: z.enum(['day', 'night', 'both']).optional(),
  dosage: z.string(),
  duration: z.string(),
  instructions: z.string(),
  instructionsBn: z.string().optional(),
});

const rxProtocolSchema = z.object({
  name: z.string().min(2),
  subtitle: z.string().default(''),
  category: z
    .enum([
      'Pigmentation & Melasma',
      'Acne & Sebum',
      'Laser & Scar Recovery',
      'Hair & PRP',
      'Anti-Aging & Glow',
      'General Dermatology',
    ])
    .default('General Dermatology'),
  isActive: z.boolean().default(true),
  isDefaultBaseline: z.boolean().optional().default(false),
  diagnosis: z.string().default(''),
  chiefComplaints: z.string().default(''),
  investigations: z.string().default(''),
  examinationNotes: z.string().default(''),
  skinType: z.enum(['normal', 'dry', 'oily', 'combination', 'sensitive']).default('combination'),
  targetZones: z.array(z.string()).default([]),
  procedures: z.array(z.string()).default([]),
  medicines: z.array(rxProtocolMedicineSchema).default([]),
  adviceList: z.array(z.string()).default([]),
  sunInstructions: z.string().default(''),
  sunInstructionsBn: z.string().default(''),
  waterLiters: z.number().min(0.5).max(8).default(2.5),
  followUpDays: z.number().int().min(0).max(365).default(14),
  morningRoutine: z.array(z.string()).default([]),
  eveningRoutine: z.array(z.string()).default([]),
  recommendedFoods: z.array(z.string()).default([]),
  prohibitedFoods: z.array(z.string()).default([]),
});

export function createPgCoreRouter(deps: PgCoreRouterDeps): express.Router {
  const router = express.Router();

  // Only intercept when PostgreSQL is configured
  router.use((_req, _res, next) => {
    if (!isPostgresConfigured()) {
      return next('router');
    }
    return next();
  });

  // ---------------------------------------------------------------------------
  // 1. Branches
  // ---------------------------------------------------------------------------
  router.get('/api/v1/branches', async (req, res) => {
    try {
      const activeOnly = req.query.activeOnly === 'true' || req.query.status === 'active';
      const list = await pgOrgRepo.listBranches({ activeOnly });
      return sendPgSuccess(res, list, { total: list.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load branches');
    }
  });

  router.get('/api/v1/branches/:id', async (req, res) => {
    try {
      const branch = await pgOrgRepo.getBranchById(String(req.params.id));
      if (!branch) return sendPgError(res, 404, 'NOT_FOUND', 'Branch not found');
      return sendPgSuccess(res, branch);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load branch');
    }
  });

  const branchManageGuard = requireAnyPermission(['settings:update', 'settings:*'], deps.getCurrentUser);
  const usersCreateGuard = requireAnyPermission(['users:create', 'users:*'], deps.getCurrentUser);
  const usersUpdateGuard = requireAnyPermission(['users:update', 'users:*'], deps.getCurrentUser);
  const rolesReadGuard = requireAnyPermission(
    ['users:read', 'users:create', 'users:update', 'users:roles', 'users:*'],
    deps.getCurrentUser
  );
  const rolesManageGuard = requireAnyPermission(['users:roles', 'users:*'], deps.getCurrentUser);
  const securityLogsGuard = requireAnyPermission(['users:security', 'users:roles', 'users:*'], deps.getCurrentUser);
  const packagesMasterCreateGuard = requireAnyPermission(['packages:create', 'packages:*'], deps.getCurrentUser);
  const packageSellGuard = requireAnyPermission(
    ['packages:create', 'billing:create', 'billing:*', 'packages:*'],
    deps.getCurrentUser
  );
  const packagePaymentGuard = requireAnyPermission(
    ['packages:payment', 'payments:create', 'billing:create', 'billing:*', 'packages:*'],
    deps.getCurrentUser
  );
  const sessionDeductGuard = requireAnyPermission(
    ['packages:deduct', 'sessions:create', 'sessions:update', 'sessions:*'],
    deps.getCurrentUser
  );
  const billingWriteGuard = requireAnyPermission(
    ['billing:create', 'payments:create', 'billing:*', 'invoices:*'],
    deps.getCurrentUser
  );
  const invoiceVoidGuard = requireAnyPermission(['invoices:void', 'invoices:*', 'billing:*'], deps.getCurrentUser);
  const dailyClosingGuard = requireAnyPermission(
    ['daily_closing:manage', 'daily_closing:*', 'billing:read', 'billing:create', 'billing:*'],
    deps.getCurrentUser
  );
  const rostersReadGuard = requireAnyPermission(
    ['users:read', 'users:create', 'users:update', 'users:*', 'appointments:read', 'sessions:create', 'sessions:update', 'sessions:*', 'reports:read'],
    deps.getCurrentUser
  );
  const patientsReadGuard = requireAnyPermission(['patients:read', 'patients:*'], deps.getCurrentUser);
  const patientsCreateGuard = requireAnyPermission(['patients:create', 'patients:*'], deps.getCurrentUser);
  const patientsUpdateGuard = requireAnyPermission(['patients:update', 'patients:*'], deps.getCurrentUser);
  const appointmentsReadGuard = requireAnyPermission(
    [
      'appointments:read',
      'appointments:create',
      'appointments:update',
      'appointments:*',
      'consultations:read',
      'consultations:create',
      'consultations:*',
      'sessions:create',
      'sessions:update',
      'sessions:*',
      'billing:read',
      'billing:create',
      'billing:*',
      'call_center:read',
      'call_center:update',
    ],
    deps.getCurrentUser
  );
  const appointmentsCreateGuard = requireAnyPermission(['appointments:create', 'appointments:*'], deps.getCurrentUser);
  const appointmentsEditGuard = requireAnyPermission(
    ['appointments:create', 'appointments:update', 'appointments:*', 'patients:create'],
    deps.getCurrentUser
  );
  const appointmentsUpdateGuard = requireAnyPermission(['appointments:update', 'appointments:*'], deps.getCurrentUser);
  const appointmentsCancelGuard = requireAnyPermission(
    ['appointments:cancel', 'appointments:update', 'appointments:*'],
    deps.getCurrentUser
  );
  const consultationsReadGuard = requireAnyPermission(
    ['consultations:read', 'consultations:create', 'consultations:update', 'consultations:*', 'patients:read', 'reports:read'],
    deps.getCurrentUser
  );
  const prescriptionsReadGuard = requireAnyPermission(
    ['prescriptions:read', 'prescriptions:create', 'prescriptions:*', 'patients:read'],
    deps.getCurrentUser
  );
  const rxProtocolsReadGuard = requireAnyPermission(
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
    ],
    deps.getCurrentUser
  );
  const packagesReadGuard = requireAnyPermission(
    [
      'packages:read',
      'packages:create',
      'packages:payment',
      'packages:deduct',
      'packages:*',
      'sessions:create',
      'sessions:update',
      'sessions:*',
      'billing:read',
      'billing:create',
      'billing:*',
      'reports:read',
    ],
    deps.getCurrentUser
  );
  const packagesMasterReadGuard = requireAnyPermission(
    [
      'packages:read',
      'packages:create',
      'packages:payment',
      'packages:deduct',
      'packages:*',
      'sessions:create',
      'sessions:update',
      'sessions:*',
      'billing:read',
      'billing:create',
      'billing:*',
      'catalog:read',
      'reports:read',
    ],
    deps.getCurrentUser
  );
  const invoicesReadGuard = requireAnyPermission(
    ['invoices:read', 'invoices:void', 'invoices:*', 'billing:read', 'billing:create', 'billing:*', 'payments:create', 'reports:read'],
    deps.getCurrentUser
  );

  const createBranchSchema = z.object({
    id: z.string().trim().min(2).max(80).optional(),
    organizationId: z.string().trim().optional(),
    name: z.string().trim().min(2, 'Branch name is required'),
    nameBn: z.string().trim().optional(),
    code: z.string().trim().min(2, 'Branch code is required').max(20),
    address: z.string().trim().optional(),
    city: z.string().trim().optional(),
    phone: z.string().trim().optional(),
    email: z.string().trim().email('Invalid branch email').optional().or(z.literal('')).nullable(),
    managerName: z.string().trim().optional().nullable(),
    managerPhone: z.string().trim().optional().nullable(),
    operatingHours: z.string().trim().optional().nullable(),
    isActive: z.boolean().optional(),
  });

  router.post('/api/v1/branches', branchManageGuard, async (req, res) => {
    try {
      const parsed = createBranchSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return sendPgError(
          res,
          400,
          'BAD_REQUEST',
          parsed.error.issues[0]?.message || 'Branch name and code are required',
          parsed.error.format()
        );
      }
      const created = await pgOrgRepo.createBranch(
        parsed.data,
        deps.getCurrentUser(),
        extractClientIp(req.headers)
      );
      return sendPgSuccess(res, created, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to create branch');
    }
  });

  const handleUpdateBranch = async (req: Request, res: Response) => {
    try {
      const updated = await pgOrgRepo.updateBranch(
        String(req.params.id),
        req.body || {},
        deps.getCurrentUser(),
        extractClientIp(req.headers)
      );
      if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'Branch not found');
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update branch');
    }
  };

  router.put('/api/v1/branches/:id', branchManageGuard, handleUpdateBranch);
  router.patch('/api/v1/branches/:id', branchManageGuard, handleUpdateBranch);

  router.post('/api/v1/branches/:id/toggle-status', branchManageGuard, async (req, res) => {
    try {
      const updated = await pgOrgRepo.toggleBranchStatus(
        String(req.params.id),
        deps.getCurrentUser(),
        extractClientIp(req.headers)
      );
      if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'Branch not found');
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to toggle branch status');
    }
  });

  router.post('/api/v1/branches/:id/activate', branchManageGuard, async (req, res) => {
    try {
      const updated = await pgOrgRepo.setBranchStatus(
        String(req.params.id),
        true,
        deps.getCurrentUser(),
        extractClientIp(req.headers)
      );
      if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'Branch not found');
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to activate branch');
    }
  });

  router.post('/api/v1/branches/:id/deactivate', branchManageGuard, async (req, res) => {
    try {
      const updated = await pgOrgRepo.setBranchStatus(
        String(req.params.id),
        false,
        deps.getCurrentUser(),
        extractClientIp(req.headers)
      );
      if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'Branch not found');
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to deactivate branch');
    }
  });

  router.patch('/api/v1/branches/:id/status', branchManageGuard, async (req, res) => {
    try {
      if (typeof req.body?.isActive !== 'boolean') {
        return sendPgError(res, 400, 'BAD_REQUEST', 'isActive boolean is required');
      }
      const updated = await pgOrgRepo.setBranchStatus(
        String(req.params.id),
        req.body.isActive,
        deps.getCurrentUser(),
        extractClientIp(req.headers)
      );
      if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'Branch not found');
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update branch status');
    }
  });

  // ---------------------------------------------------------------------------
  // 2. Users, Roles, Duty Rosters & Security Logs
  // ---------------------------------------------------------------------------
  router.get('/api/v1/users', async (req, res) => {
    try {
      const actor = resolveRequestActor(req, deps.getCurrentUser);
      if (!actor) {
        return sendPgError(res, 401, 'AUTH_REQUIRED', 'Authentication required');
      }
      const { branchId, role, status, search, evaluationAssistant } = req.query as Record<string, string>;
      const normalizedRole = typeof role === 'string' ? role.trim().toLowerCase() : '';
      const isClinicianDropdownLookup =
        actor.role !== 'patient' && (normalizedRole === 'doctor' || normalizedRole === 'therapist');

      const canViewFullUsers = await actorHasAnyPermission(actor, [
        'users:read',
        'users:create',
        'users:update',
        'users:roles',
        'users:*',
      ]);
      const canLookupStaffDropdown =
        canViewFullUsers ||
        isClinicianDropdownLookup ||
        (await actorHasAnyPermission(actor, [
          'appointments:read',
          'appointments:create',
          'appointments:update',
          'appointments:*',
          'patients:read',
          'patients:create',
          'patients:update',
          'patients:*',
          'packages:read',
          'packages:create',
          'sessions:create',
          'sessions:update',
          'sessions:*',
          'store:read',
          'store:request',
          'store:manage',
          'reports:read',
          'settings:read',
          'consultations:read',
          'consultations:create',
          'call_center:read',
          'call_center:update',
          'call_center:*',
          'evaluations:read',
          'evaluations:create',
          'evaluations:manage',
          'menu:reception-checkin',
          'menu:appointments',
          'menu:call-center',
          'menu:patients',
        ]));
      if (!canLookupStaffDropdown) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Missing permission to list staff directory');
      }
      const evalAssistantFilter =
        evaluationAssistant === 'true' ? true : evaluationAssistant === 'false' ? false : undefined;
      const list = await pgOrgRepo.listUsers({
        branchId,
        role: normalizedRole || undefined,
        status,
        search,
        evaluationAssistant: evalAssistantFilter,
      });
      const payload = canViewFullUsers
        ? list
        : list.map((u) => ({
            ...u,
            email: '',
            phone: '',
            permissions: undefined,
          }));
      return sendPgSuccess(res, payload, { total: payload.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load users');
    }
  });

  router.get('/api/v1/users/:id', async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const targetId = String(req.params.id);
      const canReadUser =
        actor.id === targetId ||
        (await actorHasAnyPermission(actor, [
          'users:read',
          'users:create',
          'users:update',
          'users:roles',
          'users:*',
        ]));
      if (!canReadUser) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Missing users:read permission');
      }
      const user = await pgOrgRepo.getUserById(targetId);
      if (!user) return sendPgError(res, 404, 'NOT_FOUND', 'User not found');
      return sendPgSuccess(res, user);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to fetch user');
    }
  });

  router.post('/api/v1/users', usersCreateGuard, async (req, res) => {
    try {
      const body = req.body || {};
      const employeeId = typeof body.employeeId === 'string' ? body.employeeId.trim().toUpperCase() : '';
      if (!employeeId || !body.name || !body.email || !body.role || !body.phone) {
        return sendPgError(res, 400, 'BAD_REQUEST', 'Employee ID, name, email, role, and phone are required');
      }
      const rawPassword = typeof body.password === 'string' ? body.password.trim() : '';
      if (rawPassword.length > 0 && (rawPassword.length < 6 || rawPassword.length > 128)) {
        return sendPgError(res, 400, 'BAD_REQUEST', 'Password must be between 6 and 128 characters');
      }
      const created = await pgOrgRepo.createUser(
        {
          ...body,
          employeeId,
          password: rawPassword || '123456',
          isEvaluationAssistant: Boolean(body.isEvaluationAssistant),
        },
        deps.getCurrentUser(),
        extractClientIp(req.headers)
      );
      return sendPgSuccess(res, created, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to create user');
    }
  });

  router.put('/api/v1/users/:id', usersUpdateGuard, async (req, res) => {
    try {
      const body = req.body || {};
      const patch: Record<string, unknown> = {};
      if (body.employeeId !== undefined) patch.employeeId = String(body.employeeId);
      if (body.name !== undefined) patch.name = String(body.name);
      if (body.nameBn !== undefined) patch.nameBn = body.nameBn ? String(body.nameBn) : undefined;
      if (body.email !== undefined) patch.email = String(body.email);
      if (body.role !== undefined) patch.role = body.role;
      if (body.phone !== undefined) patch.phone = String(body.phone);
      if (body.branchId !== undefined) patch.branchId = String(body.branchId);
      if (body.designation !== undefined) patch.designation = body.designation ? String(body.designation) : undefined;
      if (body.specialization !== undefined)
        patch.specialization = body.specialization ? String(body.specialization) : undefined;
      if (body.bmdcRegNo !== undefined) patch.bmdcRegNo = body.bmdcRegNo ? String(body.bmdcRegNo) : undefined;
      if (body.consultationFeeBDT !== undefined) patch.consultationFeeBDT = body.consultationFeeBDT;
      if (body.followUpFeeBDT !== undefined) patch.followUpFeeBDT = body.followUpFeeBDT;
      if (body.roomNumber !== undefined) patch.roomNumber = body.roomNumber ? String(body.roomNumber) : undefined;
      if (body.certifications !== undefined && Array.isArray(body.certifications))
        patch.certifications = body.certifications;
      if (body.shift !== undefined) patch.shift = body.shift;
      if (body.status !== undefined) patch.status = body.status;
      if (body.isEvaluationAssistant !== undefined)
        patch.isEvaluationAssistant = Boolean(body.isEvaluationAssistant);

      const updated = await pgOrgRepo.updateUser(
        String(req.params.id),
        patch,
        deps.getCurrentUser(),
        extractClientIp(req.headers)
      );
      if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'User not found');
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update user');
    }
  });

  router.post('/api/v1/users/:id/toggle-status', usersUpdateGuard, async (req, res) => {
    try {
      const { status, reason } = req.body || {};
      if (!['active', 'inactive', 'suspended'].includes(status)) {
        return sendPgError(res, 400, 'BAD_REQUEST', 'Invalid status. Must be active, inactive, or suspended');
      }
      const updated = await pgOrgRepo.toggleUserStatus(
        String(req.params.id),
        status,
        reason,
        deps.getCurrentUser(),
        extractClientIp(req.headers)
      );
      if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'User not found');
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update user status');
    }
  });

  router.post('/api/v1/users/:id/reset-password', usersUpdateGuard, async (req, res) => {
    try {
      const result = await pgOrgRepo.resetUserPassword(
        String(req.params.id),
        req.body?.tempPassword,
        deps.getCurrentUser(),
        extractClientIp(req.headers)
      );
      if (!result) return sendPgError(res, 404, 'NOT_FOUND', 'User not found');
      return sendPgSuccess(res, {
        success: true,
        message: `Temporary password generated for ${result.user.name}`,
        tempPassword: result.tempPassword,
        expiresInHours: 24,
      });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to reset user password');
    }
  });

  router.get('/api/v1/users/:id/permissions', rolesManageGuard, async (req, res) => {
    try {
      const data = await pgOrgRepo.getUserPermissionOverrides(String(req.params.id));
      if (!data) return sendPgError(res, 404, 'NOT_FOUND', 'User not found');
      return sendPgSuccess(res, data);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load user permissions');
    }
  });

  router.put('/api/v1/users/:id/permissions', rolesManageGuard, async (req, res) => {
    try {
      const schema = z.object({
        allow: z.array(z.string()).default([]),
        deny: z.array(z.string()).default([]),
        reason: z.string().optional(),
      });
      const parsed = schema.safeParse(req.body || {});
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid permission overrides payload', parsed.error.format());
      }
      const updated = await pgOrgRepo.setUserPermissionOverrides(
        String(req.params.id),
        parsed.data,
        deps.getCurrentUser(),
        extractClientIp(req.headers)
      );
      if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'User not found');
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to save user permissions');
    }
  });

  router.get('/api/v1/users-roles', rolesReadGuard, async (_req, res) => {
    try {
      const roles = await pgOrgRepo.listRoles();
      return sendPgSuccess(res, roles);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load clinic roles');
    }
  });

  router.post('/api/v1/users-roles', rolesManageGuard, async (req, res) => {
    try {
      const schema = z.object({
        id: z.string().trim().min(2).max(44).optional(),
        name: z.string().trim().min(2, 'Role name is required').max(80),
        nameBn: z.string().trim().optional(),
        description: z.string().trim().optional().default(''),
        permissions: z.array(z.string()).default([]),
      });
      const parsed = schema.safeParse(req.body || {});
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid role payload', parsed.error.format());
      }
      const created = await pgOrgRepo.createRole(
        parsed.data,
        deps.getCurrentUser(),
        extractClientIp(req.headers)
      );
      return sendPgSuccess(res, created, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to create role');
    }
  });

  router.put('/api/v1/users-roles/:id', rolesManageGuard, async (req, res) => {
    try {
      const schema = z.object({
        name: z.string().trim().min(2, 'Role name must be at least 2 characters').max(80).optional(),
        nameBn: z.string().trim().max(120).optional(),
        description: z.string().trim().max(400).optional(),
        permissions: z.array(z.string().trim().min(1).max(100)).max(300).optional(),
      });
      const parsed = schema.safeParse(req.body || {});
      if (!parsed.success) {
        return sendPgError(
          res,
          400,
          'VALIDATION_ERROR',
          parsed.error.issues[0]?.message || 'Invalid role update payload',
          parsed.error.format()
        );
      }
      const updated = await pgOrgRepo.updateRole(
        String(req.params.id),
        parsed.data,
        deps.getCurrentUser(),
        extractClientIp(req.headers)
      );
      if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'Role not found');
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update role');
    }
  });

  router.delete('/api/v1/users-roles/:id', rolesManageGuard, async (req, res) => {
    try {
      const deleted = await pgOrgRepo.deleteRole(
        String(req.params.id),
        deps.getCurrentUser(),
        extractClientIp(req.headers)
      );
      if (!deleted) return sendPgError(res, 404, 'NOT_FOUND', 'Role not found');
      return sendPgSuccess(res, deleted);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to delete role');
    }
  });

  router.get('/api/v1/users-rosters', rostersReadGuard, async (req, res) => {
    try {
      const { branchId, date, role } = req.query as Record<string, string>;
      const list = await pgOrgRepo.listRosters({ branchId, date, role });
      return sendPgSuccess(res, list, { total: list.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load staff rosters');
    }
  });

  router.post('/api/v1/users-rosters', usersUpdateGuard, async (req, res) => {
    try {
      const { staffId, branchId, date, shift, roomNumber, notes, assignedDoctorName } = req.body || {};
      if (!staffId || !date || !shift) {
        return sendPgError(res, 400, 'BAD_REQUEST', 'Staff ID, date, and shift are required');
      }
      const { roster, created } = await pgOrgRepo.upsertRoster({
        staffId,
        branchId,
        date,
        shift,
        roomNumber,
        notes,
        assignedDoctorName,
      });
      return sendPgSuccess(res, roster, {}, created ? 201 : 200);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to save duty roster');
    }
  });

  router.get('/api/v1/users-security-logs', securityLogsGuard, async (req, res) => {
    try {
      const { action, status, search } = req.query as Record<string, string>;
      const list = await pgOrgRepo.listSecurityLogs({ action, status, search });
      return sendPgSuccess(res, list, { total: list.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load security logs');
    }
  });

  // ---------------------------------------------------------------------------
  // 3. Patients & Clinical History
  // ---------------------------------------------------------------------------
  router.get('/api/v1/patients', patientsReadGuard, async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const scope = await resolveAuthorizedBranchScope(actor, (req.query.branchId as string) || (req.headers['x-branch-id'] as string));
      if (!scope.allowed) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Branch access denied');
      }
      let list = await pgPatientClinicalRepo.listPatients(req.query.q as string);
      if (scope.branchId) {
        list = list.filter((p) => p.branchId === scope.branchId);
      }
      return sendPgSuccess(res, list, { total: list.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to list patients');
    }
  });

  router.get('/api/v1/patients/:id', patientsReadGuard, async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const patient = await pgPatientClinicalRepo.findPatientByIdentifier(String(req.params.id));
      if (!patient) return sendPgError(res, 404, 'NOT_FOUND', 'Patient not found');
      if (patient.branchId && !(await canUserAccessBranch(actor, patient.branchId))) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Cross-branch patient access denied');
      }

      const granted = Array.from(await resolveEffectivePermissions(actor));
      const canReadFiles = hasPermissionCode(granted, 'files:read') || hasPermissionCode(granted, 'files:*');
      const canViewConfidentialDocs = [
        'files:*',
        'consultations:read',
        'consultations:create',
        'consultations:update',
        'consultations:*',
        'sessions:create',
        'sessions:update',
        'sessions:*',
        'settings:update',
      ].some((code) => hasPermissionCode(granted, code));

      const [aptsRes, consultations, prescriptions, packages, packageDeductions, invoices, followUpTasks, documents] = await Promise.all([
        pgPatientClinicalRepo.listAppointments({ patientId: patient.id, limit: 200 }),
        pgPatientClinicalRepo.listConsultations(patient.id),
        pgPatientClinicalRepo.listPrescriptions(patient.id),
        pgBillingPackageRepo.listPackages(patient.id),
        pgBillingPackageRepo.listPackageDeductionsByPatient(patient.id),
        pgBillingPackageRepo.listInvoices({ patientId: patient.id }),
        pgCallCenterReferralsRepo.listCallTasksByPatient(patient.id),
        canReadFiles
          ? pgPatientClinicalRepo.listMedicalDocuments({
              patientId: patient.id,
              includeConfidential: canViewConfidentialDocs,
            })
          : Promise.resolve([]),
      ]);

      return sendPgSuccess(res, {
        patient,
        appointments: aptsRes.items,
        consultations,
        prescriptions,
        packages,
        packageDeductions,
        invoices,
        followUpTasks,
        documents,
      });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load patient details');
    }
  });

  router.post('/api/v1/patients', patientsCreateGuard, async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const schema = z.object({
        name: z.string().min(2, 'Name must be at least 2 characters'),
        nameBn: z.string().optional(),
        phone: z.string().regex(/^\+?8801[3-9]\d{8}$/, 'Must be a valid Bangladesh phone number (+8801XXXXXXXXX)'),
        email: z.string().email().optional().or(z.literal('')),
        gender: z.enum(['female', 'male', 'other']),
        dateOfBirth: z.string().optional(),
        age: z.number().min(1).max(120).optional(),
        bloodGroup: z.string().optional(),
        address: z.string().optional(),
        city: z.string().default('Dhaka'),
        branchId: z.string().optional(),
        allergies: z.array(z.string()).optional(),
        medicalHistory: z.string().optional(),
        skinType: z.enum(['normal', 'dry', 'oily', 'combination', 'sensitive']).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid patient data', parsed.error.format());
      }
      const targetBranchId = parsed.data.branchId || actor.branchId;
      if (targetBranchId && !(await canUserAccessBranch(actor, targetBranchId))) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Cannot create patient in unauthorized branch');
      }
      const created = await pgPatientClinicalRepo.createPatient(
        { ...parsed.data, branchId: targetBranchId },
        actor,
        extractClientIp(req.headers)
      );
      return sendPgSuccess(res, created, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to create patient');
    }
  });

  const handlePatientUpdate = async (req: Request, res: Response) => {
    try {
      const actor = deps.getCurrentUser();
      const existing = await pgPatientClinicalRepo.findPatientByIdentifier(String(req.params.id));
      if (!existing) return sendPgError(res, 404, 'NOT_FOUND', 'Patient not found');
      if (existing.branchId && !(await canUserAccessBranch(actor, existing.branchId))) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Cross-branch patient update denied');
      }
      const updated = await pgPatientClinicalRepo.updatePatient(
        String(req.params.id),
        req.body || {},
        actor,
        extractClientIp(req.headers)
      );
      if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'Patient not found');
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update patient');
    }
  };

  router.put(['/api/v1/patients/:id', '/patients/:id'], patientsUpdateGuard, handlePatientUpdate);
  router.patch(['/api/v1/patients/:id', '/patients/:id'], patientsUpdateGuard, handlePatientUpdate);

  // ---------------------------------------------------------------------------
  // 4. Appointments
  // ---------------------------------------------------------------------------
  router.get('/api/v1/appointments', appointmentsReadGuard, async (req, res) => {
    try {
      const { branchId, patientId, providerId, status, startDate, endDate, search, page, limit, date } =
        req.query as Record<string, string>;
      const result = await pgPatientClinicalRepo.listAppointments({
        branchId,
        patientId,
        providerId,
        status,
        startDate: date || startDate,
        endDate: date || endDate,
        search,
        page: page ? Number.parseInt(page, 10) : 1,
        limit: limit ? Number.parseInt(limit, 10) : 100,
      });
      return sendPgSuccess(res, result.items, {
        total: result.total,
        page: page ? Number.parseInt(page, 10) : 1,
        limit: limit ? Number.parseInt(limit, 10) : 100,
      });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to list appointments');
    }
  });

  router.get('/api/v1/appointments/:id', async (req, res, next) => {
    // Let `/api/v1/appointments/availability` pass through
    if (req.params.id === 'availability') return next();
    const actor = deps.getCurrentUser();
    if (
      !(await actorHasAnyPermission(actor, [
        'appointments:read',
        'appointments:create',
        'appointments:update',
        'appointments:*',
        'consultations:read',
        'consultations:create',
        'consultations:*',
        'sessions:create',
        'sessions:update',
        'sessions:*',
        'billing:read',
        'billing:create',
        'billing:*',
        'call_center:read',
        'call_center:update',
      ]))
    ) {
      return sendPgError(res, 403, 'FORBIDDEN', 'Missing appointments:read permission');
    }
    try {
      const detail = await pgPatientClinicalRepo.getAppointmentById(String(req.params.id));
      if (!detail) return sendPgError(res, 404, 'NOT_FOUND', 'Appointment not found');
      return sendPgSuccess(res, detail);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to get appointment');
    }
  });

  router.post('/api/v1/appointments', appointmentsCreateGuard, deps.checkIdempotency, async (req, res) => {
    try {
      const raw = req.body || {};
      const patientId = raw.patient_id || raw.patientId;
      const appointmentDate = raw.appointment_date || raw.appointmentDate;
      const startTime = raw.start_time || raw.appointmentTime;
      if (!patientId || !appointmentDate || !startTime) {
        return sendPgError(
          res,
          400,
          'VALIDATION_ERROR',
          'Missing required fields: patient_id, appointment_date, start_time'
        );
      }
      const created = await pgPatientClinicalRepo.createAppointment(
        raw,
        deps.getCurrentUser(),
        extractClientIp(req.headers)
      );
      deps.saveIdempotency(req.headers['idempotency-key'] as string, 201, { data: created });
      return sendPgSuccess(res, created, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to create appointment');
    }
  });

  router.patch('/api/v1/appointments/:id', appointmentsEditGuard, async (req, res) => {
    try {
      const updated = await pgPatientClinicalRepo.updateAppointment(
        String(req.params.id),
        req.body || {},
        deps.getCurrentUser(),
        extractClientIp(req.headers)
      );
      if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'Appointment not found');
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update appointment');
    }
  });

  router.post('/api/v1/appointments/:id/status', appointmentsUpdateGuard, async (req, res) => {
    try {
      const { status, reason } = req.body || {};
      const updated = await pgPatientClinicalRepo.changeAppointmentStatus(
        String(req.params.id),
        status,
        reason,
        deps.getCurrentUser(),
        extractClientIp(req.headers)
      );
      if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'Appointment not found');
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update appointment status');
    }
  });

  router.post('/api/v1/appointments/:id/cancel', appointmentsCancelGuard, async (req, res) => {
    try {
      const { reason } = req.body || {};
      if (!reason || !String(reason).trim()) {
        return sendPgError(res, 400, 'BAD_REQUEST', 'Cancellation reason is mandatory');
      }
      const updated = await pgPatientClinicalRepo.changeAppointmentStatus(
        String(req.params.id),
        'cancelled',
        String(reason).trim(),
        deps.getCurrentUser(),
        extractClientIp(req.headers)
      );
      if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'Appointment not found');
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to cancel appointment');
    }
  });

  router.post('/api/v1/appointments/:id/reschedule', appointmentsEditGuard, deps.checkIdempotency, async (req, res) => {
    try {
      const body = req.body || {};
      const updated = await pgPatientClinicalRepo.updateAppointment(
        String(req.params.id),
        {
          appointmentDate: body.new_date || body.appointment_date || body.appointmentDate,
          appointmentTime: body.new_start_time || body.start_time || body.appointmentTime,
          status: 'rescheduled',
          statusReason: body.reason,
        },
        deps.getCurrentUser(),
        extractClientIp(req.headers)
      );
      if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'Appointment not found');
      deps.saveIdempotency(req.headers['idempotency-key'] as string, 200, { data: updated });
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to reschedule appointment');
    }
  });

  // ---------------------------------------------------------------------------
  // 5. Consultations, Prescriptions, Rx Protocols & Medical Documents
  // ---------------------------------------------------------------------------
  router.get('/api/v1/consultations', consultationsReadGuard, async (req, res) => {
    try {
      const list = await pgPatientClinicalRepo.listConsultations(req.query.patientId as string);
      return sendPgSuccess(res, list);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load consultations');
    }
  });

  router.post('/api/v1/consultations', async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const granted = Array.from(await resolveEffectivePermissions(actor));
      if (!hasPermissionCode(granted, 'consultations:create')) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Missing consultations:create permission');
      }
      const schema = z.object({
        patientId: z.string(),
        appointmentId: z.string().optional(),
        visitType: z.enum(['New', 'Follow-up', 'Procedure Review']).optional(),
        previousPrescriptionId: z.string().optional(),
        chiefComplaints: z.string().min(3),
        examinationNotes: z.string().min(3),
        clinicalDiagnosis: z.string().min(2),
        skinAnalysis: z
          .object({
            performed: z.boolean().optional(),
            hydration: z.string(),
            pigmentation: z.string(),
            elasticity: z.string(),
            sebum: z.string(),
          })
          .optional(),
        recommendedProcedures: z.array(z.string()).default([]),
        recommendedProcedureItems: z
          .array(
            z.object({
              treatmentId: z.string().optional(),
              name: z.string().min(1),
              category: z.string().optional(),
              unitPriceBDT: z.number().min(0).optional(),
              sessions: z.number().int().min(1).max(99).default(1),
            })
          )
          .optional(),
        nextSessionDate: z.string().optional(),
        nextSessionNotes: z.string().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid consultation data', parsed.error.format());
      }
      const created = await pgPatientClinicalRepo.createConsultation(
        parsed.data,
        actor,
        extractClientIp(req.headers)
      );
      return sendPgSuccess(res, created, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to create consultation');
    }
  });

  router.get('/api/v1/prescriptions', prescriptionsReadGuard, async (req, res) => {
    try {
      const list = await pgPatientClinicalRepo.listPrescriptions(req.query.patientId as string);
      return sendPgSuccess(res, list);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load prescriptions');
    }
  });

  router.post('/api/v1/prescriptions', async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const granted = Array.from(await resolveEffectivePermissions(actor));
      if (!hasPermissionCode(granted, 'prescriptions:create')) {
        return sendPgError(
          res,
          403,
          'FORBIDDEN',
          'Missing prescriptions:create permission'
        );
      }
      const schema = z.object({
        patientId: z.string(),
        consultationId: z.string(),
        visitType: z.enum(['New', 'Follow-up', 'Procedure Review']).optional(),
        previousPrescriptionId: z.string().optional(),
        diagnosis: z.string(),
        chiefComplaints: z.string().optional(),
        pastHistory: z.string().optional(),
        operationHistory: z.string().optional(),
        investigations: z.string().optional(),
        recommendedProcedures: z.array(z.string()).optional(),
        recommendedProcedureItems: z
          .array(
            z.object({
              treatmentId: z.string().optional(),
              name: z.string().min(1),
              category: z.string().optional(),
              unitPriceBDT: z.number().min(0).optional(),
              sessions: z.number().int().min(1).max(99).default(1),
            })
          )
          .optional(),
        adviceList: z.array(z.string()).optional(),
        planNotes: z.string().optional(),
        skinAnalysis: z
          .object({
            performed: z.boolean().optional(),
            hydration: z.string().optional(),
            pigmentation: z.string().optional(),
            elasticity: z.string().optional(),
            sebum: z.string().optional(),
            skinType: z.string().optional(),
          })
          .optional(),
        language: z.enum(['en', 'bn', 'both']).default('both'),
        nextSessionDate: z.string().optional(),
        medicines: z.array(
          z.object({
            name: z.string(),
            genericName: z.string().optional(),
            form: z.enum(['Tablet', 'Capsule', 'Cream', 'Gel', 'Serum', 'Sunscreen', 'Facewash', 'Lotion']),
            routinePeriod: z.enum(['day', 'night', 'both']).optional(),
            dosage: z.string(),
            duration: z.string(),
            instructions: z.string(),
            instructionsBn: z.string().optional(),
          })
        ),
        lifestyleGuidance: z.object({
          waterIntakeLiters: z.number().default(2.5),
          sunProtectionInstructions: z.string(),
          sunProtectionInstructionsBn: z.string(),
          recommendedFoods: z.array(z.string()),
          recommendedFoodsBn: z.array(z.string()),
          prohibitedFoods: z.array(z.string()),
          prohibitedFoodsBn: z.array(z.string()),
          lifestylePrecautions: z.array(z.string()),
          lifestylePrecautionsBn: z.array(z.string()),
          skincareRoutineMorning: z.array(z.string()),
          skincareRoutineEvening: z.array(z.string()),
        }),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid prescription payload', parsed.error.format());
      }
      const created = await pgPatientClinicalRepo.createPrescription(
        parsed.data,
        actor,
        extractClientIp(req.headers)
      );
      return sendPgSuccess(res, created, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to create prescription');
    }
  });

  router.get('/api/v1/rx-protocols', rxProtocolsReadGuard, async (req, res) => {
    try {
      const list = await pgPatientClinicalRepo.listRxProtocols(req.query.activeOnly === 'true');
      return sendPgSuccess(res, list, { total: list.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load Rx protocols');
    }
  });

  router.post('/api/v1/rx-protocols', async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const granted = Array.from(await resolveEffectivePermissions(actor));
      if (!hasPermissionCode(granted, 'rx_protocols:create')) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Missing rx_protocols:create permission');
      }
      const parsed = rxProtocolSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid Rx protocol payload', parsed.error.format());
      }
      const created = await pgPatientClinicalRepo.createRxProtocol(
        parsed.data,
        actor,
        extractClientIp(req.headers)
      );
      return sendPgSuccess(res, created, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to create Rx protocol');
    }
  });

  router.put('/api/v1/rx-protocols/:id', async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const granted = Array.from(await resolveEffectivePermissions(actor));
      if (!hasPermissionCode(granted, 'rx_protocols:create')) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Missing rx_protocols:create permission');
      }
      const parsed = rxProtocolSchema.partial().safeParse(req.body);
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid Rx protocol update payload', parsed.error.format());
      }
      const updated = await pgPatientClinicalRepo.updateRxProtocol(
        String(req.params.id),
        parsed.data,
        actor,
        extractClientIp(req.headers)
      );
      if (!updated) return sendPgError(res, 404, 'NOT_FOUND', `Rx protocol "${req.params.id}" not found`);
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update Rx protocol');
    }
  });

  router.delete('/api/v1/rx-protocols/:id', async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const granted = Array.from(await resolveEffectivePermissions(actor));
      if (!hasPermissionCode(granted, 'rx_protocols:create')) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Missing rx_protocols:create permission');
      }
      const deleted = await pgPatientClinicalRepo.deleteRxProtocol(
        String(req.params.id),
        actor,
        extractClientIp(req.headers)
      );
      if (!deleted) return sendPgError(res, 404, 'NOT_FOUND', `Rx protocol "${req.params.id}" not found`);
      return sendPgSuccess(res, { deleted: true, id: req.params.id });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to delete Rx protocol');
    }
  });

  const medicalDocCreateSchema = z.object({
    patientId: z.string().min(1),
    title: z.string().min(1).max(255),
    titleBn: z.string().max(255).optional(),
    type: z.enum(['clinical_photo', 'consent_form', 'lab_biopsy_report', 'patch_test', 'allergy_card']).optional(),
    category: z.enum(['Before-After Photos', 'Informed Consent', 'Lab & Biopsy', 'Patch Test']).optional(),
    procedureName: z.string().max(255).optional(),
    sessionNumber: z.number().int().positive().max(100).optional(),
    photoType: z.enum(['before', 'after', 'during']).optional(),
    fileUrl: z.string().optional(),
    storagePath: z.string().optional(),
    beforeFileUrl: z.string().optional(),
    beforeStoragePath: z.string().optional(),
    signatureDataUrl: z.string().optional(),
    signatureStoragePath: z.string().optional(),
    fileSize: z.string().max(40).optional(),
    fileFormat: z.enum(['PNG', 'JPG', 'PDF']).optional(),
    clinicalNotes: z.string().max(2000).optional(),
    signedByPatient: z.boolean().optional(),
    isConfidential: z.boolean().optional(),
  });

  const medicalDocUpdateSchema = z.object({
    title: z.string().min(1).max(255).optional(),
    category: z.enum(['Before-After Photos', 'Informed Consent', 'Lab & Biopsy', 'Patch Test']).optional(),
    procedureName: z.string().max(255).optional(),
    sessionNumber: z.number().int().positive().max(100).nullable().optional(),
    photoType: z.enum(['before', 'after', 'during']).nullable().optional(),
    clinicalNotes: z.string().max(2000).nullable().optional(),
    signedByPatient: z.boolean().optional(),
    isConfidential: z.boolean().optional(),
    storagePath: z.string().optional(),
    fileSize: z.string().max(40).optional(),
    fileFormat: z.enum(['PNG', 'JPG', 'PDF']).optional(),
    beforeStoragePath: z.string().optional(),
    signatureDataUrl: z.string().optional(),
  });

  router.get(
    '/api/v1/medical-documents',
    requirePermission('files:read', deps.getCurrentUser),
    async (req, res) => {
      try {
        const actor = deps.getCurrentUser();
        const scope = await resolveAuthorizedBranchScope(
          actor,
          req.query.branchId as string | undefined
        );
        if (!scope.allowed) {
          return sendPgError(res, 403, 'FORBIDDEN', 'Cross-branch clinical documents access denied');
        }
        const canViewConfidential = await actorHasAnyPermission(actor, [
          'files:*',
          'consultations:read',
          'consultations:create',
          'consultations:update',
          'consultations:*',
          'sessions:create',
          'sessions:update',
          'sessions:*',
          'settings:update',
        ]);
        const list = await pgPatientClinicalRepo.listMedicalDocuments({
          patientId: req.query.patientId as string,
          type: req.query.type as string,
          category: req.query.category as string,
          branchId: scope.branchId,
          includeConfidential: canViewConfidential,
        });
        return sendPgSuccess(res, list, { total: list.length });
      } catch (err) {
        return handlePgRouteError(res, err, 'Failed to load medical documents');
      }
    }
  );

  router.post(
    '/api/v1/medical-documents',
    requirePermission('files:upload', deps.getCurrentUser),
    async (req, res) => {
      try {
        const parsed = medicalDocCreateSchema.safeParse(req.body || {});
        if (!parsed.success) {
          return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid medical document payload', parsed.error.format());
        }
        const created = await pgPatientClinicalRepo.createMedicalDocument(
          parsed.data,
          deps.getCurrentUser(),
          extractClientIp(req.headers)
        );
        return sendPgSuccess(res, created, {}, 201);
      } catch (err) {
        return handlePgRouteError(res, err, 'Failed to create medical document');
      }
    }
  );

  router.patch(
    '/api/v1/medical-documents/:id',
    requirePermission('files:upload', deps.getCurrentUser),
    async (req, res) => {
      try {
        const parsed = medicalDocUpdateSchema.safeParse(req.body || {});
        if (!parsed.success) {
          return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid medical document update payload', parsed.error.format());
        }
        const updated = await pgPatientClinicalRepo.updateMedicalDocument(
          String(req.params.id),
          parsed.data,
          deps.getCurrentUser(),
          extractClientIp(req.headers)
        );
        if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'Medical document not found');
        return sendPgSuccess(res, updated);
      } catch (err) {
        return handlePgRouteError(res, err, 'Failed to update medical document');
      }
    }
  );

  router.delete(
    '/api/v1/medical-documents/:id',
    requirePermission('files:delete', deps.getCurrentUser),
    async (req, res) => {
      try {
        const deleted = await pgPatientClinicalRepo.deleteMedicalDocument(
          String(req.params.id),
          deps.getCurrentUser(),
          extractClientIp(req.headers)
        );
        if (!deleted) return sendPgError(res, 404, 'NOT_FOUND', 'Medical document not found');
        return sendPgSuccess(res, { deleted: true, id: req.params.id });
      } catch (err) {
        return handlePgRouteError(res, err, 'Failed to delete medical document');
      }
    }
  );

  // ---------------------------------------------------------------------------
  // 6. Packages & Non-Duplicate Session Deductions (ACID)
  // ---------------------------------------------------------------------------
  router.get('/api/v1/packages', packagesReadGuard, async (req, res) => {
    try {
      const list = await pgBillingPackageRepo.listPackages(req.query.patientId as string);
      return sendPgSuccess(res, list);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load packages');
    }
  });

  router.get('/api/v1/packages/master', packagesMasterReadGuard, async (_req, res) => {
    try {
      const list = await pgBillingPackageRepo.listMasterPackages();
      return sendPgSuccess(res, list);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load master packages');
    }
  });

  router.post('/api/v1/packages/master', packagesMasterCreateGuard, async (req, res) => {
    try {
      const body = req.body || {};
      if (!body.name || !body.totalSessions || !body.packagePriceBDT) {
        return sendPgError(res, 400, 'BAD_REQUEST', 'Name, totalSessions, and packagePriceBDT are required');
      }
      const created = await pgBillingPackageRepo.createMasterPackage(body);
      return sendPgSuccess(res, created, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to create master package');
    }
  });

  router.patch('/api/v1/packages/master/:id', packagesMasterCreateGuard, async (req, res) => {
    try {
      const updated = await pgBillingPackageRepo.updateMasterPackage(String(req.params.id), req.body || {});
      if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'Master package not found');
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update master package');
    }
  });

  router.delete('/api/v1/packages/master/:id', packagesMasterCreateGuard, async (req, res) => {
    try {
      const removed = await pgBillingPackageRepo.deleteMasterPackage(String(req.params.id));
      if (!removed) return sendPgError(res, 404, 'NOT_FOUND', 'Master package not found');
      return sendPgSuccess(res, removed);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to delete master package');
    }
  });

  router.get('/api/v1/packages/deductions', packagesReadGuard, async (req, res) => {
    try {
      const list = await pgBillingPackageRepo.listPackageDeductions(req.query.packageId as string);
      return sendPgSuccess(res, list);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load package deductions');
    }
  });

  router.post('/api/v1/packages', packageSellGuard, async (req, res) => {
    try {
      const body = req.body || {};
      if (!body.patientId || !body.patientName || !body.packageName || !body.totalSessions) {
        return sendPgError(res, 400, 'BAD_REQUEST', 'Missing required package fields');
      }
      const created = await pgBillingPackageRepo.createPackage(
        body,
        deps.getCurrentUser(),
        extractClientIp(req.headers)
      );
      return sendPgSuccess(res, created, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to create treatment package');
    }
  });

  router.post('/api/v1/packages/:id/payments', packagePaymentGuard, deps.checkIdempotency, async (req, res) => {
    try {
      const schema = z.object({
        amountBDT: z.number().positive('Payment amount must be greater than zero'),
        method: z.enum(['cash', 'bangla_qr', 'card', 'bkash', 'nagad', 'bank_transfer', 'wallet']),
        transactionRef: z.string().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid payment payload', parsed.error.format());
      }
      const result = await pgBillingPackageRepo.recordPackagePayment(
        String(req.params.id),
        parsed.data,
        deps.getCurrentUser(),
        extractClientIp(req.headers)
      );
      deps.saveIdempotency(req.headers['idempotency-key'] as string, 201, { data: result });
      return sendPgSuccess(res, result, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to record package payment');
    }
  });

  router.post('/api/v1/packages/deduct-session', sessionDeductGuard, deps.checkIdempotency, async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const schema = z.object({
        packageId: z.string(),
        treatmentNotes: z.string().min(3),
        machineSettings: z.string().optional(),
        therapistName: z.string().default(actor.name),
        nextSessionDate: z.string().optional(),
        nextSessionNotes: z.string().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid session deduction', parsed.error.format());
      }
      const result = await pgBillingPackageRepo.deductSession(
        parsed.data,
        actor,
        extractClientIp(req.headers)
      );
      deps.saveIdempotency(req.headers['idempotency-key'] as string, 200, { data: result });
      return sendPgSuccess(res, result);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to deduct package session');
    }
  });

  // ---------------------------------------------------------------------------
  // 7. Invoices, Derived Payments, Voiding & Daily Closing Reports (ACID)
  // ---------------------------------------------------------------------------
  router.get('/api/v1/invoices', invoicesReadGuard, async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const scope = await resolveAuthorizedBranchScope(actor, req.query.branchId as string);
      if (!scope.allowed) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Branch access denied');
      }
      let list = await pgBillingPackageRepo.listInvoices({
        patientId: req.query.patientId as string,
        status: req.query.status as string,
      });
      if (scope.branchId) {
        list = list.filter((inv) => inv.branchId === scope.branchId);
      }
      return sendPgSuccess(res, list);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to list invoices');
    }
  });

  // ---------------------------------------------------------------------------
  // 300+ Staff Employee Directory & Staff Discount Verification
  // ---------------------------------------------------------------------------
  router.get('/api/v1/staff-directory', rolesReadGuard, async (req, res) => {
    try {
      const list = await listStaffDirectory({
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
      });
      return sendPgSuccess(res, list, { total: list.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load staff employee directory');
    }
  });

  router.post('/api/v1/staff-directory', usersUpdateGuard, async (req, res) => {
    try {
      const schema = z.object({
        id: z.string().optional(),
        employeeId: z.string().trim().min(1, 'Employee ID is required').max(64),
        fullName: z.string().trim().min(2, 'Full name is required').max(255),
        department: z.string().max(160).optional(),
        designation: z.string().max(160).optional(),
        phone: z.string().max(40).optional(),
        branchName: z.string().max(120).optional(),
        status: z.enum(['active', 'inactive']).default('active'),
        notes: z.string().max(500).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid employee entry', parsed.error.format());
      }
      const saved = await upsertStaffDirectoryEmployee(
        parsed.data,
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      return sendPgSuccess(res, saved, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to save staff employee');
    }
  });

  router.post('/api/v1/staff-directory/bulk-import', usersUpdateGuard, async (req, res) => {
    try {
      const schema = z.object({
        rows: z
          .array(
            z.object({
              employeeId: z.string().trim().min(1).max(64),
              fullName: z.string().trim().min(1).max(255),
              department: z.string().max(160).optional(),
              designation: z.string().max(160).optional(),
              phone: z.string().max(40).optional(),
              branchName: z.string().max(120).optional(),
              status: z.enum(['active', 'inactive']).optional(),
            })
          )
          .min(1, 'Provide at least one employee row')
          .max(2000, 'Maximum 2,000 employees can be imported per batch'),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid bulk employee payload', parsed.error.format());
      }
      const summary = await bulkImportStaffDirectory(
        parsed.data.rows,
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      return sendPgSuccess(res, summary, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to bulk import employee IDs');
    }
  });

  router.patch('/api/v1/staff-directory/:id/status', usersUpdateGuard, async (req, res) => {
    try {
      const schema = z.object({
        status: z.enum(['active', 'inactive']),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Status must be active or inactive');
      }
      const updated = await toggleStaffDirectoryStatus(
        String(req.params.id),
        parsed.data.status,
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'Employee directory record not found');
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to update employee status');
    }
  });

  router.delete('/api/v1/staff-directory/:id', usersUpdateGuard, async (req, res) => {
    try {
      const deleted = await deleteStaffDirectoryEmployee(
        String(req.params.id),
        deps.getCurrentUser(),
        extractClientIp(req.headers, req.ip)
      );
      if (!deleted) return sendPgError(res, 404, 'NOT_FOUND', 'Employee directory record not found');
      return sendPgSuccess(res, deleted);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to delete employee record');
    }
  });

  router.get('/api/v1/staff-directory/verify', billingWriteGuard, async (req, res) => {
    try {
      const employeeId = typeof req.query.employeeId === 'string' ? req.query.employeeId : '';
      const rawType = typeof req.query.discountType === 'string' ? req.query.discountType : 'staff_own';
      const discountCategory = rawType === 'staff_refer' ? 'staff_refer' : 'staff_own';
      const verification = await verifyStaffEmployeeForDiscount({ employeeId, discountCategory });
      return sendPgSuccess(res, verification);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to verify Staff Employee ID');
    }
  });

  // ---------------------------------------------------------------------------
  // Manager Discount OTP Clearance (POS Threshold Override)
  // ---------------------------------------------------------------------------
  router.get('/api/v1/billing/discount-approvers', billingWriteGuard, async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const preferredBranchId =
        typeof req.query.branchId === 'string' && req.query.branchId.trim()
          ? req.query.branchId.trim()
          : actor.branchId;
      const list = await listPgDiscountApprovers(preferredBranchId);
      return sendPgSuccess(res, list);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load discount approvers');
    }
  });

  router.post('/api/v1/billing/discount-otp/request', billingWriteGuard, async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const schema = z.object({
        approverUserId: z.string().min(1, 'Select a Manager / Approver'),
        discountPercent: z.number().min(0).max(100),
        discountBDT: z.number().min(0),
        patientName: z.string().max(120).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid discount OTP request', parsed.error.format());
      }
      const result = await requestDiscountOtpChallenge({
        actor,
        approverUserId: parsed.data.approverUserId,
        discountPercent: parsed.data.discountPercent,
        discountBDT: parsed.data.discountBDT,
        patientName: parsed.data.patientName,
        ipAddress: extractClientIp(req.headers, req.ip),
      });
      return sendPgSuccess(res, result, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to send Manager Discount OTP');
    }
  });

  router.post('/api/v1/billing/discount-otp/verify', billingWriteGuard, async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const schema = z.object({
        challengeId: z.string().min(1, 'Missing OTP challenge ID'),
        otpCode: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit Manager OTP'),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Valid 6-digit Manager OTP is required', parsed.error.format());
      }
      const result = await verifyDiscountOtpChallenge({
        actor,
        challengeId: parsed.data.challengeId,
        otpCode: parsed.data.otpCode,
        ipAddress: extractClientIp(req.headers, req.ip),
      });
      return sendPgSuccess(res, result);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to verify Manager Discount OTP');
    }
  });

  // ---------------------------------------------------------------------------
  // Patient Prepaid Advance Wallet
  // ---------------------------------------------------------------------------
  router.get('/api/v1/patients/:id/advance-wallet', invoicesReadGuard, async (req, res) => {
    try {
      const wallet = await getPatientAdvanceWalletPg(String(req.params.id));
      return sendPgSuccess(res, wallet);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load patient advance wallet');
    }
  });

  router.post('/api/v1/patients/:id/advance-wallet/deposit', billingWriteGuard, deps.checkIdempotency, async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const schema = z.object({
        amountBDT: z.number().positive('Advance deposit amount must be greater than zero'),
        method: z.enum(['cash', 'bangla_qr', 'card', 'bkash', 'nagad', 'bank_transfer']),
        branchId: z.string().optional(),
        transactionRef: z.string().optional(),
        notes: z.string().max(400).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid advance deposit payload', parsed.error.format());
      }
      const targetBranchId = parsed.data.branchId || actor.branchId;
      if (targetBranchId && !(await canUserAccessBranch(actor, targetBranchId))) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Cannot collect advance deposit in unauthorized branch');
      }
      const result = await depositAdvanceWalletPg(
        {
          patientId: String(req.params.id),
          branchId: targetBranchId,
          amountBDT: parsed.data.amountBDT,
          method: parsed.data.method,
          transactionRef: parsed.data.transactionRef,
          notes: parsed.data.notes,
        },
        actor,
        extractClientIp(req.headers, req.ip)
      );
      deps.saveIdempotency(req.headers['idempotency-key'] as string, 201, { data: result });
      return sendPgSuccess(res, result, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to collect patient advance deposit');
    }
  });

  router.get('/api/v1/advance-wallet/transactions', invoicesReadGuard, async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const scope = await resolveAuthorizedBranchScope(actor, req.query.branchId as string);
      if (!scope.allowed) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Branch access denied');
      }
      const list = await listAdvanceTransactionsPg({
        branchId: scope.branchId || undefined,
        patientId: typeof req.query.patientId === 'string' ? req.query.patientId : undefined,
      });
      return sendPgSuccess(res, list);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load advance wallet transactions');
    }
  });

  router.post('/api/v1/invoices', billingWriteGuard, deps.checkIdempotency, async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const schema = z.object({
        patientId: z.string(),
        branchId: z.string().optional(),
        items: z
          .array(
            z.object({
              description: z.string().min(1),
              quantity: z.number().min(1),
              unitPriceBDT: z.number().min(0),
              discountBDT: z.number().min(0).default(0),
              itemType: z.enum(['procedure', 'package', 'product']).optional(),
              inventoryItemId: z.string().optional(),
              totalSessions: z.number().int().min(1).optional(),
              category: z.string().max(120).optional(),
            })
          )
          .min(1, 'Invoice must contain at least one item'),
        discountBDT: z.number().min(0).default(0),
        vatPercent: z.number().min(0).max(100).default(0),
        discountCategory: z.enum(['general', 'staff_own', 'staff_refer']).default('general'),
        staffEmployeeId: z.string().trim().max(64).optional(),
        discountApprovalToken: z.string().max(120).optional(),
        initialPayments: z
          .array(
            z.object({
              amountBDT: z.number().positive(),
              method: z.enum(['cash', 'bangla_qr', 'card', 'bkash', 'nagad', 'bank_transfer', 'wallet']),
              transactionRef: z.string().optional(),
            })
          )
          .optional(),
        enforceZeroDue: z.boolean().optional(),
        createBundleSessions: z.boolean().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid invoice items', parsed.error.format());
      }
      const targetBranchId = parsed.data.branchId || actor.branchId;
      if (targetBranchId && !(await canUserAccessBranch(actor, targetBranchId))) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Cannot issue invoice in unauthorized branch');
      }

      const secSettings = await pgOpsSettingsRepo.getSecuritySettings();
      const grossSubtotal = parsed.data.items.reduce(
        (sum, it) => sum + Math.max(0, Number(it.quantity || 1)) * Math.max(0, Number(it.unitPriceBDT || 0)),
        0
      );
      const totalLineDiscount = parsed.data.items.reduce(
        (sum, it) =>
          sum +
          Math.min(
            Math.max(0, Number(it.quantity || 1)) * Math.max(0, Number(it.unitPriceBDT || 0)),
            Math.max(0, Number(it.discountBDT || 0))
          ),
        0
      );
      const totalDiscountBDT = totalLineDiscount + Math.max(0, Number(parsed.data.discountBDT || 0));
      const discountCategory = parsed.data.discountCategory || 'general';

      let verifiedStaff: {
        employeeId: string;
        fullName: string;
        department: string;
        designation: string;
        maxAllowedPercent: number;
        monthlyLimit: number;
        usedThisMonth: number;
        monthlyLimitExceeded: boolean;
      } | null = null;

      if (discountCategory === 'staff_own' || discountCategory === 'staff_refer') {
        if (!parsed.data.staffEmployeeId) {
          return sendPgError(
            res,
            400,
            'VALIDATION_ERROR',
            'Staff Employee ID is required when applying a Staff Own or Staff Refer discount.'
          );
        }
        const v = await verifyStaffEmployeeForDiscount({
          employeeId: parsed.data.staffEmployeeId,
          discountCategory,
        });
        verifiedStaff = {
          employeeId: v.employeeId,
          fullName: v.fullName,
          department: v.department || v.designation || '',
          designation: v.designation || '',
          maxAllowedPercent: v.maxAllowedPercent,
          monthlyLimit: v.monthlyLimit,
          usedThisMonth: v.usedThisMonth,
          monthlyLimitExceeded: v.monthlyLimitExceeded,
        };
      }

      const granted = Array.from(await resolveEffectivePermissions(actor));
      const canApproveUnlimitedDiscount =
        granted.includes('*') ||
        granted.includes('billing:discount_unlimited') ||
        hasPermissionCode(granted, 'refunds:approve') ||
        hasPermissionCode(granted, 'settings:update');

      const applicableMaxPct = verifiedStaff
        ? verifiedStaff.maxAllowedPercent
        : Number(secSettings.maxDiscountPercentWithoutApproval ?? 5);

      const discountCheck = validateDiscountPolicy({
        grossSubtotal,
        totalLineDiscount,
        invoiceDiscount: parsed.data.discountBDT,
        maxDiscountPercentWithoutApproval: applicableMaxPct,
        actorRole: actor.role,
        canApproveUnlimitedDiscount,
      });

      const needsMonthlyLimitOverride = Boolean(
        verifiedStaff && verifiedStaff.monthlyLimitExceeded && !canApproveUnlimitedDiscount
      );

      let otpApprover: { approverId: string; approverName: string; approverRole: string } | null = null;
      if (!discountCheck.allowed || needsMonthlyLimitOverride) {
        const tokenRes = await consumeDiscountApprovalToken({
          approvalToken: parsed.data.discountApprovalToken,
          actor,
          requestedDiscountPercent: discountCheck.discountPercent,
          requestedDiscountBDT: totalDiscountBDT,
        });
        if (!tokenRes.valid) {
          const defaultMsg = needsMonthlyLimitOverride
            ? `Monthly ${discountCategory === 'staff_own' ? 'Staff Own' : 'Staff Refer'} discount limit (${verifiedStaff?.usedThisMonth}/${verifiedStaff?.monthlyLimit}) reached for ${verifiedStaff?.employeeId}. Manager OTP clearance is required.`
            : discountCheck.allowed
            ? 'Manager OTP clearance is required.'
            : discountCheck.message;
          return sendPgError(
            res,
            403,
            'DISCOUNT_APPROVAL_REQUIRED',
            parsed.data.discountApprovalToken ? tokenRes.reason : defaultMsg
          );
        }
        otpApprover = {
          approverId: tokenRes.approverId,
          approverName: tokenRes.approverName,
          approverRole: tokenRes.approverRole,
        };
      }

      const discountAuthorizedBy = otpApprover
        ? otpApprover.approverName
        : (!discountCheck.allowed || verifiedStaff?.monthlyLimitExceeded) && canApproveUnlimitedDiscount
        ? actor.name
        : undefined;

      const created = await pgBillingPackageRepo.createInvoice(
        {
          ...parsed.data,
          branchId: targetBranchId,
          discountCategory,
          staffEmployeeId: verifiedStaff?.employeeId,
          staffEmployeeName: verifiedStaff?.fullName,
          staffDepartment: verifiedStaff?.department,
          discountAuthorizedBy,
        },
        actor,
        extractClientIp(req.headers)
      );

      if (verifiedStaff) {
        await pgLogAuditEvent(
          actor,
          'INVOICE_STAFF_DISCOUNT_APPLIED',
          'invoice',
          created.id,
          `Applied ${discountCategory === 'staff_own' ? 'Staff Own' : 'Staff Refer'} discount (${discountCheck.discountPercent}% / BDT ${totalDiscountBDT}) on ${created.invoiceNumber} for Employee ID ${verifiedStaff.employeeId} (${verifiedStaff.fullName})${discountAuthorizedBy ? ` [Authorized by ${discountAuthorizedBy}]` : ''}`,
          extractClientIp(req.headers, req.ip)
        ).catch(() => undefined);
      } else if (otpApprover) {
        await pgLogAuditEvent(
          actor,
          'DISCOUNT_OTP_APPROVED_INVOICE',
          'invoice',
          created.id,
          `Invoice ${created.invoiceNumber} (${discountCheck.discountPercent}% discount) authorized via Manager OTP by ${otpApprover.approverName}`,
          extractClientIp(req.headers, req.ip)
        ).catch(() => undefined);
      }
      deps.saveIdempotency(req.headers['idempotency-key'] as string, 201, { data: created });
      return sendPgSuccess(res, created, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to create invoice');
    }
  });

  router.post('/api/v1/invoices/:id/payments', billingWriteGuard, deps.checkIdempotency, async (req, res) => {
    try {
      const schema = z.object({
        amountBDT: z.number().positive('Payment amount must be greater than zero'),
        method: z.enum(['cash', 'bangla_qr', 'card', 'bkash', 'nagad', 'bank_transfer', 'wallet']),
        transactionRef: z.string().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid payment payload', parsed.error.format());
      }
      const result = await pgBillingPackageRepo.recordInvoicePayment(
        String(req.params.id),
        parsed.data,
        deps.getCurrentUser(),
        extractClientIp(req.headers)
      );
      deps.saveIdempotency(req.headers['idempotency-key'] as string, 201, { data: result });
      return sendPgSuccess(res, result, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to record invoice payment');
    }
  });

  router.post('/api/v1/invoices/:id/void', invoiceVoidGuard, async (req, res) => {
    try {
      const schema = z.object({
        reason: z.string().min(5, 'Reason for voiding must be at least 5 characters'),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return sendPgError(
          res,
          400,
          'VALIDATION_ERROR',
          'A mandatory reason is required to void an invoice',
          parsed.error.format()
        );
      }
      const voided = await pgBillingPackageRepo.voidInvoice(
        String(req.params.id),
        parsed.data.reason,
        deps.getCurrentUser(),
        extractClientIp(req.headers)
      );
      return sendPgSuccess(res, voided);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to void invoice');
    }
  });

  router.get('/api/v1/daily-closings', dailyClosingGuard, async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const scope = await resolveAuthorizedBranchScope(actor, req.query.branchId as string);
      if (!scope.allowed) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Branch access denied');
      }
      const list = await pgBillingPackageRepo.listDailyClosings(scope.branchId);
      return sendPgSuccess(res, list, { total: list.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load daily closing reports');
    }
  });

  router.post('/api/v1/daily-closings', dailyClosingGuard, async (req, res) => {
    try {
      const body = req.body || {};
      if (!body.closingDate) {
        return sendPgError(res, 400, 'BAD_REQUEST', 'closingDate is required');
      }
      const created = await pgBillingPackageRepo.createDailyClosing(
        body,
        deps.getCurrentUser(),
        extractClientIp(req.headers)
      );
      return sendPgSuccess(res, created, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to submit daily closing report');
    }
  });

  // ---------------------------------------------------------------------------
  // 8. Clinic Operational Expenses Ledger
  // ---------------------------------------------------------------------------
  const expenseReadGuard = requireAnyPermission(
    ['billing:read', 'billing:*', 'invoices:read', 'reports:read', 'daily_closing:*'],
    deps.getCurrentUser
  );
  const expenseWriteGuard = requireAnyPermission(
    ['billing:create', 'billing:*', 'daily_closing:*', 'reports:*'],
    deps.getCurrentUser
  );

  router.get('/api/v1/expenses', expenseReadGuard, async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const scope = await resolveAuthorizedBranchScope(actor, req.query.branchId as string);
      if (!scope.allowed) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Branch access denied');
      }
      const list = await pgBillingPackageRepo.listExpenses({
        branchId: scope.branchId,
        category: req.query.category as string | undefined,
        fromDate: req.query.fromDate as string | undefined,
        toDate: req.query.toDate as string | undefined,
      });
      return sendPgSuccess(res, list, { total: list.length });
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to load clinic expenses');
    }
  });

  router.post('/api/v1/expenses', expenseWriteGuard, async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const schema = z.object({
        branchId: z.string().optional(),
        category: z.enum([
          'Rent & Utilities',
          'Staff Salary & Allowance',
          'Clinical Supplies & Consumables',
          'Equipment & Maintenance',
          'Marketing & Ads',
          'Petty Cash & Misc',
        ]),
        title: z.string().trim().min(2, 'Expense title is required').max(255),
        amountBDT: z.number().positive('Expense amount must be greater than zero'),
        paymentMethod: z.enum(['cash', 'card', 'bkash', 'nagad', 'bank_transfer']).default('cash'),
        expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Valid YYYY-MM-DD expense date required'),
        referenceNo: z.string().max(120).optional(),
        notes: z.string().max(1000).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid expense payload', parsed.error.format());
      }
      const targetBranchId = parsed.data.branchId || actor.branchId;
      if (targetBranchId && !(await canUserAccessBranch(actor, targetBranchId))) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Cannot record expense in unauthorized branch');
      }
      const created = await pgBillingPackageRepo.createExpense(
        { ...parsed.data, branchId: targetBranchId },
        actor,
        extractClientIp(req.headers)
      );
      return sendPgSuccess(res, created, {}, 201);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to record expense');
    }
  });

  router.delete('/api/v1/expenses/:id', expenseWriteGuard, async (req, res) => {
    try {
      const actor = deps.getCurrentUser();
      const existing = await pgBillingPackageRepo.listExpenses({});
      const found = existing.find((e) => e.id === String(req.params.id));
      if (found && !(await canUserAccessBranch(actor, found.branchId))) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Cannot delete expense in unauthorized branch');
      }
      const result = await pgBillingPackageRepo.deleteExpense(
        String(req.params.id),
        actor,
        extractClientIp(req.headers)
      );
      return sendPgSuccess(res, result);
    } catch (err) {
      return handlePgRouteError(res, err, 'Failed to delete expense');
    }
  });

  return router;
}
