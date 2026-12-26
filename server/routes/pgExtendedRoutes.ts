/**
 * SUOXI Skin Care & Aesthetic Center ERP
 * Extended PostgreSQL API Router (Phases 2, 3 & 4):
 *  - Treatment Catalog, Follow-up Rules & Guidance Templates
 *  - Calendar Range View, Provider Schedules, Sources, Resources & Slot Availability
 *  - Treatment Sessions, Atomic Consumables Deduction, Plans, Consents & Patient Medical Records
 *  - Refunds, Payment Gateway Webhooks & Commission Outbox Processing
 *  - Isolated Patient Portal Realm (`/portal/*` & `/api/v1/portal/*`)
 *  - Notifications, Webhook Events, Staff Alerts, Call Contact Logs & Real Reports Hub + CSV Export
 */

import express, { type Request, type Response } from 'express';
import { z } from 'zod';
import type { User } from '../../src/types/index.ts';
import {
  actorHasAnyPermission,
  canUserAccessBranch,
  requireAnyPermission,
  resolveAuthorizedBranchScope,
  resolveRequestActor,
} from '../auth/rbacMiddleware.ts';
import { verifyHmacSignature } from '../config/securityConfig.ts';
import { isPostgresConfigured } from '../db/pgPool.ts';
import { pgBillingPackageRepo } from '../repositories/pgBillingPackageRepo.ts';
import { pgCallCenterReferralsRepo } from '../repositories/pgCallCenterReferralsRepo.ts';
import {
  pgCheckInReceptionQueue,
  pgCreateCatalogCategory,
  pgCreateGuidanceTemplate,
  pgCreateTreatmentFollowUpRule,
  pgCreateTreatmentService,
  pgDeleteCatalogCategory,
  pgDeleteTreatmentFollowUpRule,
  pgDeleteTreatmentService,
  pgGetCalendarEvents,
  pgGetSlotAvailability,
  pgListAppointmentSources,
  pgListCatalogCategories,
  pgListClinicResources,
  pgListGuidanceTemplates,
  pgListProviderSchedules,
  pgListReceptionQueue,
  pgListTreatmentFollowUpRules,
  pgListTreatmentServices,
  pgTransitionGuidanceTemplateStatus,
  pgUpdateCatalogCategory,
  pgUpdateReceptionQueueStatus,
  pgUpdateTreatmentService,
  pgUpsertProviderSchedule,
} from '../repositories/pgCatalogCalendarRepo.ts';
import {
  pgAddSessionConsumable,
  pgAddTreatmentPhoto,
  pgCompleteTreatmentSession,
  pgCreateConsentRecord,
  pgCreatePatientNote,
  pgCreateTreatmentPlan,
  pgGetPatientMedicalHistory,
  pgListPatientNotes,
  pgListTreatmentPlans,
  pgListTreatmentSessions,
  pgStartTreatmentSession,
  pgUpsertPatientMedicalHistory,
} from '../repositories/pgClinicalSessionsRepo.ts';
import { extractClientIp, pgResolveBranch, sendPgError, sendPgSuccess } from '../repositories/pgHelpers.ts';
import {
  pgCreateStaffAlert,
  pgEnqueueNotification,
  pgExportReportCsv,
  pgGenerateReport,
  pgListNotifications,
  pgListStaffAlerts,
  pgLogCallContact,
  pgMarkStaffAlertRead,
  pgRecordWebhookEvent,
} from '../repositories/pgNotificationsReportsRepo.ts';
import { pgOpsSettingsRepo } from '../repositories/pgOpsSettingsRepo.ts';
import {
  pgCompletePortalSetup,
  pgGetPortalPatientBundle,
  pgPortalLogin,
  pgPortalLogout,
  pgProvisionPortalAccount,
  pgRequestPortalContactOtp,
  pgVerifyPortalContactOtp,
  resolvePortalSession,
} from '../repositories/pgPortalRepo.ts';

export interface PgExtendedRouterDeps {
  getFallbackUser: () => User;
}

export function createPgExtendedRouter(deps: PgExtendedRouterDeps): express.Router {
  const router = express.Router();

  // Only intercept when PostgreSQL is configured
  router.use((_req, _res, next) => {
    if (!isPostgresConfigured()) return next('router');
    return next();
  });

  const actorOf = (req: Request): User =>
    resolveRequestActor(req, deps.getFallbackUser) || deps.getFallbackUser();

  const param = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] || '' : v || '');

  const handleErr = (res: Response, err: unknown, fallbackCode = 'INTERNAL_ERROR') => {
    const e = err as Error & { statusCode?: number; code?: string; details?: unknown };
    return sendPgError(res, e.statusCode || 500, e.code || fallbackCode, e.message || 'Operation failed', e.details);
  };

  const catalogReadGuard = requireAnyPermission(
    [
      'catalog:read',
      'catalog:create',
      'catalog:*',
      'appointments:read',
      'appointments:create',
      'appointments:update',
      'consultations:read',
      'consultations:create',
      'prescriptions:read',
      'prescriptions:create',
      'billing:read',
      'billing:create',
      'packages:read',
      'sessions:create',
      'sessions:update',
      'sessions:*',
    ],
    deps.getFallbackUser
  );
  const catalogManageGuard = requireAnyPermission(['catalog:create', 'catalog:*'], deps.getFallbackUser);
  const followupRuleManageGuard = requireAnyPermission(
    ['catalog:create', 'catalog:*', 'consultations:create', 'consultations:update', 'consultations:*', 'rx_protocols:create', 'settings:update'],
    deps.getFallbackUser
  );
  const guidanceManageGuard = requireAnyPermission(
    ['consultations:create', 'consultations:update', 'consultations:*', 'rx_protocols:create', 'catalog:create', 'catalog:*'],
    deps.getFallbackUser
  );
  const guidanceApproveGuard = requireAnyPermission(
    ['consultations:create', 'consultations:*', 'rx_protocols:create', 'catalog:create', 'catalog:*'],
    deps.getFallbackUser
  );
  const appointmentsReadGuard = requireAnyPermission(
    [
      'appointments:read',
      'appointments:create',
      'appointments:update',
      'appointments:*',
      'consultations:read',
      'consultations:create',
      'sessions:create',
      'sessions:update',
      'sessions:*',
      'call_center:read',
      'call_center:update',
      'billing:read',
      'billing:create',
    ],
    deps.getFallbackUser
  );
  const scheduleManageGuard = requireAnyPermission(
    ['users:update', 'users:*', 'settings:update', 'settings:*', 'appointments:update'],
    deps.getFallbackUser
  );
  const medicalRecordReadGuard = requireAnyPermission(
    ['patients:read', 'patients:update', 'patients:*', 'consultations:read', 'consultations:create', 'consultations:*', 'sessions:create', 'sessions:update', 'sessions:*'],
    deps.getFallbackUser
  );
  const medicalHistoryWriteGuard = requireAnyPermission(
    ['patients:update', 'patients:*', 'consultations:create', 'consultations:update', 'consultations:*', 'sessions:create', 'sessions:update', 'sessions:*'],
    deps.getFallbackUser
  );
  const patientNoteWriteGuard = requireAnyPermission(
    ['patients:update', 'patients:*', 'consultations:create', 'consultations:update', 'consultations:*', 'sessions:create', 'sessions:update', 'sessions:*'],
    deps.getFallbackUser
  );
  const treatmentPlanCreateGuard = requireAnyPermission(
    ['consultations:create', 'consultations:update', 'consultations:*', 'prescriptions:create', 'prescriptions:*'],
    deps.getFallbackUser
  );
  const consentCreateGuard = requireAnyPermission(
    ['files:upload', 'files:*', 'patients:update', 'consultations:create', 'consultations:*', 'sessions:create', 'sessions:*'],
    deps.getFallbackUser
  );
  const sessionsReadGuard = requireAnyPermission(
    ['sessions:create', 'sessions:update', 'sessions:*', 'packages:read', 'patients:read', 'consultations:read', 'consultations:create'],
    deps.getFallbackUser
  );
  const sessionsWriteGuard = requireAnyPermission(['sessions:create', 'sessions:update', 'sessions:*'], deps.getFallbackUser);
  const sessionPhotoWriteGuard = requireAnyPermission(
    ['files:upload', 'files:*', 'sessions:create', 'sessions:update', 'sessions:*'],
    deps.getFallbackUser
  );
  const refundsReadGuard = requireAnyPermission(
    [
      'refunds:request',
      'refunds:approve',
      'refunds:*',
      'billing:read',
      'billing:create',
      'billing:*',
      'invoices:read',
      'invoices:*',
      'packages:read',
      'packages:*',
      'sessions:*',
    ],
    deps.getFallbackUser
  );
  const refundsApproveGuard = requireAnyPermission(
    [
      'refunds:request',
      'refunds:approve',
      'refunds:*',
      'invoices:read',
      'invoices:create',
      'invoices:void',
      'invoices:*',
      'payments:*',
      'billing:read',
      'billing:create',
      'billing:*',
      'packages:read',
      'packages:create',
      'packages:payment',
      'packages:deduct',
      'packages:*',
      'sessions:create',
      'sessions:update',
      'sessions:*',
    ],
    deps.getFallbackUser
  );
  const commissionOutboxGuard = requireAnyPermission(
    ['referrals:update', 'referrals:payout', 'referrals:*', 'billing:create', 'billing:*'],
    deps.getFallbackUser
  );
  const portalProvisionGuard = requireAnyPermission(['portal_accounts:create', 'portal_accounts:*'], deps.getFallbackUser);
  const portalPreviewGuard = requireAnyPermission(
    ['portal_accounts:read', 'portal_accounts:create', 'portal_accounts:*', 'patients:read'],
    deps.getFallbackUser
  );
  const notificationsReadGuard = requireAnyPermission(
    ['notifications:read', 'notifications:send', 'notifications:manage', 'notifications:*', 'call_center:read'],
    deps.getFallbackUser
  );
  const notificationsEnqueueGuard = requireAnyPermission(
    ['notifications:send', 'notifications:manage', 'notifications:*', 'appointments:create', 'call_center:update'],
    deps.getFallbackUser
  );
  const staffAlertsCreateGuard = requireAnyPermission(
    ['settings:update', 'settings:*', 'notifications:manage', 'notifications:*', 'users:update'],
    deps.getFallbackUser
  );
  const callCenterUpdateGuard = requireAnyPermission(['call_center:update', 'call_center:*'], deps.getFallbackUser);
  const reportsReadGuard = requireAnyPermission(
    ['reports:read', 'reports:*', 'billing:read', 'inventory:read', 'call_center:read', 'referrals:read'],
    deps.getFallbackUser
  );
  const reportsExportGuard = requireAnyPermission(['patients:export', 'reports:read', 'reports:*'], deps.getFallbackUser);
  const receptionReadGuard = requireAnyPermission(
    ['appointments:read', 'appointments:create', 'appointments:update', 'appointments:*', 'consultations:read', 'consultations:create', 'billing:read', 'billing:create'],
    deps.getFallbackUser
  );
  const receptionCreateGuard = requireAnyPermission(
    ['appointments:create', 'appointments:update', 'appointments:*'],
    deps.getFallbackUser
  );
  const receptionUpdateGuard = requireAnyPermission(
    ['appointments:update', 'appointments:*', 'consultations:create', 'consultations:update', 'billing:create', 'sessions:create', 'sessions:update'],
    deps.getFallbackUser
  );

  // ===========================================================================
  // 1. TREATMENT CATALOG & GUIDANCE LIBRARY
  // ===========================================================================

  router.get('/api/v1/catalog/categories', catalogReadGuard, async (_req, res) => {
    try {
      return sendPgSuccess(res, await pgListCatalogCategories());
    } catch (err) {
      return handleErr(res, err);
    }
  });

  router.post(
    '/api/v1/catalog/categories',
    catalogManageGuard,
    async (req, res) => {
      const body = req.body || {};
      const rawName = String(body.name || '').trim();
      const rawCode = String(body.code || '').trim();
      const generatedCode =
        rawCode ||
        rawName
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '') ||
        `CAT_${Date.now().toString(36).toUpperCase()}`;

      const normalized = {
        code: generatedCode,
        name: rawName,
        nameBn: body.nameBn ?? body.name_bn,
        description: body.description,
        sortOrder: body.sortOrder ?? body.sort_order,
      };
      const schema = z.object({
        code: z.string().min(2),
        name: z.string().min(2),
        nameBn: z.string().optional(),
        description: z.string().optional(),
        sortOrder: z.number().int().optional(),
      });
      const parsed = schema.safeParse(normalized);
      if (!parsed.success) return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid category payload', parsed.error.format());
      try {
        const created = await pgCreateCatalogCategory(parsed.data, actorOf(req), extractClientIp(req.headers, req.ip));
        return sendPgSuccess(res, created, {}, 201);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  router.patch(
    '/api/v1/catalog/categories/:id',
    catalogManageGuard,
    async (req, res) => {
      try {
        const body = req.body || {};
        const updated = await pgUpdateCatalogCategory(
          param(req.params.id),
          {
            name: body.name,
            nameBn: body.nameBn ?? body.name_bn,
            description: body.description,
            isActive: body.isActive ?? body.is_active,
          },
          actorOf(req),
          extractClientIp(req.headers, req.ip)
        );
        if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'Catalog category not found');
        return sendPgSuccess(res, updated);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  router.delete(
    '/api/v1/catalog/categories/:id',
    catalogManageGuard,
    async (req, res) => {
      try {
        const removed = await pgDeleteCatalogCategory(
          param(req.params.id),
          actorOf(req),
          extractClientIp(req.headers, req.ip)
        );
        if (!removed) return sendPgError(res, 404, 'NOT_FOUND', 'Catalog category not found');
        return sendPgSuccess(res, removed);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  router.get('/api/v1/catalog/treatments', catalogReadGuard, async (req, res) => {
    try {
      const items = await pgListTreatmentServices({
        categoryId: req.query.categoryId ? String(req.query.categoryId) : undefined,
        activeOnly: req.query.activeOnly === 'true',
        search: req.query.search ? String(req.query.search) : undefined,
      });
      return sendPgSuccess(res, items);
    } catch (err) {
      return handleErr(res, err);
    }
  });

  router.post(
    '/api/v1/catalog/treatments',
    catalogManageGuard,
    async (req, res) => {
      const body = req.body || {};
      const normalized = {
        categoryId: body.categoryId ?? body.category_id,
        code: body.code ?? body.service_code,
        name: body.name,
        nameBn: body.nameBn ?? body.name_bn,
        description: body.description,
        defaultDurationMinutes: body.defaultDurationMinutes ?? body.default_duration_minutes,
        defaultFollowupDays: body.defaultFollowupDays ?? body.default_followup_days,
        basePriceBDT: body.basePriceBDT ?? (body.base_price !== undefined ? Number(body.base_price) : undefined),
        requiresDoctor: body.requiresDoctor ?? body.requires_clinical_approval,
        requiresConsent: body.requiresConsent,
        allowedResourceIds: body.allowedResourceIds ?? body.allowed_resource_ids,
        isActive: body.isActive ?? body.is_active,
      };
      const schema = z.object({
        categoryId: z.string().min(1),
        code: z.string().min(2),
        name: z.string().min(2),
        nameBn: z.string().optional(),
        description: z.string().optional(),
        defaultDurationMinutes: z.number().int().positive().optional(),
        defaultFollowupDays: z.number().int().min(0).optional(),
        basePriceBDT: z.number().min(0),
        requiresDoctor: z.boolean().optional(),
        requiresConsent: z.boolean().optional(),
        allowedResourceIds: z.array(z.string()).optional(),
        isActive: z.boolean().optional(),
      });
      const parsed = schema.safeParse(normalized);
      if (!parsed.success) return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid treatment payload', parsed.error.format());
      try {
        const created = await pgCreateTreatmentService(parsed.data, actorOf(req), extractClientIp(req.headers, req.ip));
        return sendPgSuccess(res, created, {}, 201);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  router.patch(
    '/api/v1/catalog/treatments/:id',
    catalogManageGuard,
    async (req, res) => {
      try {
        const body = req.body || {};
        const patch = {
          categoryId: body.categoryId ?? body.category_id,
          code: body.code ?? body.service_code,
          name: body.name,
          nameBn: body.nameBn ?? body.name_bn,
          description: body.description,
          defaultDurationMinutes: body.defaultDurationMinutes ?? body.default_duration_minutes,
          defaultFollowupDays: body.defaultFollowupDays ?? body.default_followup_days,
          basePriceBDT: body.basePriceBDT ?? (body.base_price !== undefined ? Number(body.base_price) : undefined),
          requiresDoctor: body.requiresDoctor ?? body.requires_clinical_approval,
          requiresConsent: body.requiresConsent,
          allowedResourceIds: body.allowedResourceIds ?? body.allowed_resource_ids,
          isActive: body.isActive ?? body.is_active,
        };
        const updated = await pgUpdateTreatmentService(param(req.params.id), patch, actorOf(req), extractClientIp(req.headers, req.ip));
        if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'Treatment service not found');
        return sendPgSuccess(res, updated);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  router.delete(
    '/api/v1/catalog/treatments/:id',
    catalogManageGuard,
    async (req, res) => {
      try {
        const removed = await pgDeleteTreatmentService(param(req.params.id), actorOf(req), extractClientIp(req.headers, req.ip));
        if (!removed) return sendPgError(res, 404, 'NOT_FOUND', 'Treatment service not found');
        return sendPgSuccess(res, removed);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  router.get(
    ['/api/v1/catalog/treatments/:id/follow-up-rules', '/api/v1/catalog/treatments/:id/followup-rules'],
    catalogReadGuard,
    async (req, res) => {
      try {
        return sendPgSuccess(res, await pgListTreatmentFollowUpRules(param(req.params.id)));
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  router.post(
    ['/api/v1/catalog/treatments/:id/follow-up-rules', '/api/v1/catalog/treatments/:id/followup-rules'],
    followupRuleManageGuard,
    async (req, res) => {
      try {
        const body = req.body || {};
        const created = await pgCreateTreatmentFollowUpRule(
          param(req.params.id),
          {
            triggerEvent: body.triggerEvent,
            delayDays: Number(body.delayDays ?? body.interval_days ?? 14),
            channel: body.channel || 'call',
            instructions: body.instructions || '',
          },
          actorOf(req),
          extractClientIp(req.headers, req.ip)
        );
        return sendPgSuccess(res, created, {}, 201);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  router.delete(
    [
      '/api/v1/catalog/treatments/:id/follow-up-rules/:ruleId',
      '/api/v1/catalog/treatments/:id/followup-rules/:ruleId',
    ],
    followupRuleManageGuard,
    async (req, res) => {
      try {
        const removed = await pgDeleteTreatmentFollowUpRule(
          param(req.params.ruleId),
          actorOf(req),
          extractClientIp(req.headers, req.ip)
        );
        if (!removed) return sendPgError(res, 404, 'NOT_FOUND', 'Follow-up rule not found');
        return sendPgSuccess(res, removed);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  router.get('/api/v1/catalog/guidance-templates', catalogReadGuard, async (req, res) => {
    try {
      const status = req.query.status ? String(req.query.status) : undefined;
      return sendPgSuccess(res, await pgListGuidanceTemplates(status));
    } catch (err) {
      return handleErr(res, err);
    }
  });

  router.post(
    '/api/v1/catalog/guidance-templates',
    guidanceManageGuard,
    async (req, res) => {
      try {
        const created = await pgCreateGuidanceTemplate(req.body || {}, actorOf(req), extractClientIp(req.headers, req.ip));
        return sendPgSuccess(res, created, {}, 201);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  router.post(
    '/api/v1/catalog/guidance-templates/:id/submit',
    guidanceManageGuard,
    async (req, res) => {
      try {
        const updated = await pgTransitionGuidanceTemplateStatus(param(req.params.id), 'pending_approval', actorOf(req), extractClientIp(req.headers, req.ip));
        if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'Guidance template not found');
        return sendPgSuccess(res, updated);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  router.post(
    '/api/v1/catalog/guidance-templates/:id/approve',
    guidanceApproveGuard,
    async (req, res) => {
      try {
        const updated = await pgTransitionGuidanceTemplateStatus(param(req.params.id), 'approved', actorOf(req), extractClientIp(req.headers, req.ip));
        if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'Guidance template not found');
        return sendPgSuccess(res, updated);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  // ===========================================================================
  // 2. CALENDAR, PROVIDER SCHEDULES, SOURCES, RESOURCES & AVAILABILITY
  // ===========================================================================

  router.get('/api/v1/appointment-sources', appointmentsReadGuard, async (_req, res) => {
    try {
      return sendPgSuccess(res, await pgListAppointmentSources());
    } catch (err) {
      return handleErr(res, err);
    }
  });

  router.get('/api/v1/resources', appointmentsReadGuard, async (req, res) => {
    try {
      const scope = await resolveAuthorizedBranchScope(actorOf(req), req.query.branchId ? String(req.query.branchId) : undefined);
      if (!scope.allowed) return sendPgError(res, 403, 'FORBIDDEN', 'Cross-branch resource access denied');
      return sendPgSuccess(res, await pgListClinicResources(scope.branchId));
    } catch (err) {
      return handleErr(res, err);
    }
  });

  router.get('/api/v1/provider-schedules', appointmentsReadGuard, async (req, res) => {
    try {
      const scope = await resolveAuthorizedBranchScope(actorOf(req), req.query.branchId ? String(req.query.branchId) : undefined);
      if (!scope.allowed) return sendPgError(res, 403, 'FORBIDDEN', 'Cross-branch schedule access denied');
      return sendPgSuccess(
        res,
        await pgListProviderSchedules({
          branchId: scope.branchId,
          providerId: req.query.providerId ? String(req.query.providerId) : undefined,
        })
      );
    } catch (err) {
      return handleErr(res, err);
    }
  });

  router.post(
    '/api/v1/provider-schedules',
    scheduleManageGuard,
    async (req, res) => {
      try {
        const created = await pgUpsertProviderSchedule(req.body, actorOf(req), extractClientIp(req.headers, req.ip));
        return sendPgSuccess(res, created, {}, 201);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  router.get('/api/v1/calendar', appointmentsReadGuard, async (req, res) => {
    try {
      const startDate = String(req.query.startDate || new Date().toISOString().slice(0, 10));
      const endDate = String(req.query.endDate || startDate);
      const scope = await resolveAuthorizedBranchScope(actorOf(req), req.query.branchId ? String(req.query.branchId) : undefined);
      if (!scope.allowed) return sendPgError(res, 403, 'FORBIDDEN', 'Cross-branch calendar access denied');
      const events = await pgGetCalendarEvents({
        startDate,
        endDate,
        branchId: scope.branchId,
        doctorId: req.query.doctorId ? String(req.query.doctorId) : undefined,
      });
      return sendPgSuccess(res, events);
    } catch (err) {
      return handleErr(res, err);
    }
  });

  router.get('/api/v1/appointments/availability', appointmentsReadGuard, async (req, res) => {
    try {
      const requestedBranchId = req.query.branchId ? String(req.query.branchId) : actorOf(req).branchId;
      const resolvedBranch = await pgResolveBranch(requestedBranchId);
      const branchId = resolvedBranch?.id || '';
      if (!branchId) {
        return sendPgSuccess(res, []);
      }
      const allowed = await canUserAccessBranch(actorOf(req), branchId);
      if (!allowed) return sendPgError(res, 403, 'FORBIDDEN', 'Cross-branch availability access denied');
      const doctorId = String(req.query.date ? req.query.doctorId || '' : req.query.doctorId || '');
      const date = String(req.query.date || new Date().toISOString().slice(0, 10));
      const durationMinutes = req.query.duration ? Number.parseInt(String(req.query.duration), 10) : undefined;
      if (!doctorId) return sendPgError(res, 400, 'VALIDATION_ERROR', 'doctorId query param is required');
      return sendPgSuccess(
        res,
        await pgGetSlotAvailability({
          branchId,
          doctorId,
          date,
          durationMinutes: Number.isFinite(durationMinutes) ? durationMinutes : undefined,
        })
      );
    } catch (err) {
      return handleErr(res, err);
    }
  });

  // ===========================================================================
  // 3. PATIENT MEDICAL RECORDS, TREATMENT PLANS, CONSENTS & SESSIONS
  // ===========================================================================

  router.get('/api/v1/patients/:id/medical-history', medicalRecordReadGuard, async (req, res) => {
    try {
      return sendPgSuccess(res, await pgGetPatientMedicalHistory(param(req.params.id)));
    } catch (err) {
      return handleErr(res, err);
    }
  });

  router.put(
    '/api/v1/patients/:id/medical-history',
    medicalHistoryWriteGuard,
    async (req, res) => {
      try {
        const updated = await pgUpsertPatientMedicalHistory(
          param(req.params.id),
          req.body || {},
          actorOf(req),
          extractClientIp(req.headers, req.ip)
        );
        return sendPgSuccess(res, updated);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  router.get('/api/v1/patients/:id/notes', medicalRecordReadGuard, async (req, res) => {
    try {
      const actor = actorOf(req);
      const includeClinical = await actorHasAnyPermission(actor, [
        'consultations:read',
        'consultations:create',
        'consultations:update',
        'consultations:*',
        'sessions:create',
        'sessions:update',
        'sessions:*',
        'rx_protocols:read',
      ]);
      return sendPgSuccess(res, await pgListPatientNotes(param(req.params.id), includeClinical));
    } catch (err) {
      return handleErr(res, err);
    }
  });

  router.post('/api/v1/patients/:id/notes', patientNoteWriteGuard, async (req, res) => {
    try {
      const actor = actorOf(req);
      const isClinical = Boolean(req.body?.isClinical);
      if (
        isClinical &&
        !(await actorHasAnyPermission(actor, [
          'consultations:create',
          'consultations:update',
          'consultations:*',
          'sessions:create',
          'sessions:update',
          'sessions:*',
        ]))
      ) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Missing clinical authorization to record clinical notes');
      }
      const created = await pgCreatePatientNote(param(req.params.id), req.body, actor, extractClientIp(req.headers, req.ip));
      return sendPgSuccess(res, created, {}, 201);
    } catch (err) {
      return handleErr(res, err);
    }
  });

  router.get('/api/v1/patients/:id/treatment-plans', medicalRecordReadGuard, async (req, res) => {
    try {
      return sendPgSuccess(res, await pgListTreatmentPlans(param(req.params.id)));
    } catch (err) {
      return handleErr(res, err);
    }
  });

  router.post(
    '/api/v1/treatment-plans',
    treatmentPlanCreateGuard,
    async (req, res) => {
      try {
        const created = await pgCreateTreatmentPlan(req.body, actorOf(req), extractClientIp(req.headers, req.ip));
        return sendPgSuccess(res, created, {}, 201);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  router.post(
    '/api/v1/consents',
    consentCreateGuard,
    async (req, res) => {
      try {
        const created = await pgCreateConsentRecord(req.body, actorOf(req), extractClientIp(req.headers, req.ip));
        return sendPgSuccess(res, created, {}, 201);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  router.get('/api/v1/sessions', sessionsReadGuard, async (req, res) => {
    try {
      const scope = await resolveAuthorizedBranchScope(actorOf(req), req.query.branchId ? String(req.query.branchId) : undefined);
      if (!scope.allowed) return sendPgError(res, 403, 'FORBIDDEN', 'Cross-branch session access denied');
      const items = await pgListTreatmentSessions({
        patientId: req.query.patientId ? String(req.query.patientId) : undefined,
        branchId: scope.branchId,
        status: req.query.status ? String(req.query.status) : undefined,
      });
      return sendPgSuccess(res, items);
    } catch (err) {
      return handleErr(res, err);
    }
  });

  router.post(
    '/api/v1/sessions',
    sessionsWriteGuard,
    async (req, res) => {
      try {
        const created = await pgStartTreatmentSession(req.body, actorOf(req), extractClientIp(req.headers, req.ip));
        return sendPgSuccess(res, created, {}, 201);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  router.post(
    '/api/v1/sessions/:id/consumables',
    sessionsWriteGuard,
    async (req, res) => {
      try {
        const result = await pgAddSessionConsumable(
          param(req.params.id),
          {
            inventoryItemId: String(req.body?.inventoryItemId || ''),
            quantity: Number(req.body?.quantity || 0),
            batchNumber: req.body?.batchNumber ? String(req.body.batchNumber) : undefined,
          },
          actorOf(req),
          extractClientIp(req.headers, req.ip)
        );
        return sendPgSuccess(res, result, {}, 201);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  router.post(
    '/api/v1/sessions/:id/complete',
    sessionsWriteGuard,
    async (req, res) => {
      try {
        const updated = await pgCompleteTreatmentSession(
          param(req.params.id),
          req.body || {},
          actorOf(req),
          extractClientIp(req.headers, req.ip)
        );
        if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'Session not found');
        return sendPgSuccess(res, updated);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  router.post(
    '/api/v1/sessions/:id/photos',
    sessionPhotoWriteGuard,
    async (req, res) => {
      try {
        const created = await pgAddTreatmentPhoto(param(req.params.id), req.body, actorOf(req), extractClientIp(req.headers, req.ip));
        return sendPgSuccess(res, created, {}, 201);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  // ===========================================================================
  // 4. REFUNDS, PAYMENT WEBHOOKS & COMMISSION OUTBOX
  // ===========================================================================

  router.get(
    '/api/v1/refunds',
    refundsReadGuard,
    async (req, res) => {
      try {
        const invoiceId = req.query.invoiceId ? String(req.query.invoiceId) : undefined;
        return sendPgSuccess(res, await pgBillingPackageRepo.listRefunds(invoiceId));
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  router.post(
    '/api/v1/refunds',
    refundsApproveGuard,
    async (req, res) => {
      const schema = z.object({
        invoiceId: z.string().min(1),
        paymentId: z.string().min(1).optional(),
        amountBDT: z.number().positive(),
        method: z.string().optional(),
        transactionRef: z.string().optional(),
        reason: z.string().min(3),
        refundType: z.enum(['payment_refund', 'treatment_session', 'product_return']).optional(),
        packageId: z.string().optional(),
        closeUnusedSessions: z.boolean().optional(),
        returnedItems: z
          .array(
            z.object({
              inventoryItemId: z.string().optional(),
              description: z.string().min(1),
              quantity: z.number().positive(),
              unitPriceBDT: z.number().nonnegative(),
              condition: z.enum(['sellable', 'damaged']),
            })
          )
          .optional(),
        packagingIntact: z.boolean().optional(),
        policyOverride: z.boolean().optional(),
        policyOverrideNote: z.string().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid refund payload', parsed.error.format());
      try {
        const created = await pgBillingPackageRepo.createRefund(parsed.data, actorOf(req), extractClientIp(req.headers, req.ip));
        return sendPgSuccess(res, created, {}, 201);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  router.post('/api/v1/webhooks/payments/:provider', async (req, res) => {
    try {
      const provider = param(req.params.provider);
      const body = req.body || {};
      const result = await pgBillingPackageRepo.processPaymentWebhook({
        provider,
        providerEventId: String(body.eventId || body.providerEventId || body.transactionId || ''),
        invoiceId: String(body.invoiceId || ''),
        amountBDT: Number(body.amountBDT ?? body.amount ?? 0),
        currency: String(body.currency || 'BDT'),
        eventStatus: String(body.status || body.eventStatus || 'succeeded'),
        rawPayload: (req as Request & { rawBody?: string }).rawBody ?? JSON.stringify(body),
        signatureHeader: String(req.headers['x-webhook-signature'] || req.headers['x-signature'] || ''),
        webhookSecret: process.env.PAYMENT_WEBHOOK_SECRET || undefined,
        payload: body,
      });
      return sendPgSuccess(res, result);
    } catch (err) {
      return handleErr(res, err);
    }
  });

  router.post(
    '/api/v1/commissions/process-outbox',
    commissionOutboxGuard,
    async (_req, res) => {
      try {
        return sendPgSuccess(res, await pgCallCenterReferralsRepo.processCommissionOutbox());
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  // ===========================================================================
  // 5. ISOLATED PATIENT PORTAL REALM (/api/v1/portal/* & /portal/*)
  // ===========================================================================

  router.post(
    '/api/v1/patients/:id/portal-account',
    portalProvisionGuard,
    async (req, res) => {
      try {
        const provisioned = await pgProvisionPortalAccount(
          param(req.params.id),
          req.body?.loginIdentifier,
          actorOf(req),
          extractClientIp(req.headers, req.ip)
        );
        return sendPgSuccess(res, provisioned, {}, 201);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  const handlePortalSetup = async (req: Request, res: Response) => {
    try {
      const result = await pgCompletePortalSetup(String(req.body?.token || ''), String(req.body?.password || ''));
      return sendPgSuccess(res, result);
    } catch (err) {
      return handleErr(res, err);
    }
  };
  router.post('/api/v1/portal/auth/setup', handlePortalSetup);
  router.post('/portal/auth/setup', handlePortalSetup);

  const handlePortalLogin = async (req: Request, res: Response) => {
    try {
      const data = await pgPortalLogin({
        identifier: String(req.body?.identifier || req.body?.mobile || req.body?.email || ''),
        password: String(req.body?.password || ''),
        req,
        res,
        ipAddress: extractClientIp(req.headers, req.ip),
      });
      return sendPgSuccess(res, data);
    } catch (err) {
      return handleErr(res, err);
    }
  };
  router.post('/api/v1/portal/auth/login', handlePortalLogin);
  router.post('/portal/auth/login', handlePortalLogin);

  const handlePortalLogout = async (req: Request, res: Response) => {
    await pgPortalLogout(req, res);
    return sendPgSuccess(res, { loggedOut: true });
  };
  router.post('/api/v1/portal/auth/logout', handlePortalLogout);
  router.post('/portal/auth/logout', handlePortalLogout);

  const handlePortalMe = async (req: Request, res: Response) => {
    try {
      const portalSession = await resolvePortalSession(req);
      if (!portalSession) return sendPgError(res, 401, 'PORTAL_AUTH_REQUIRED', 'Patient portal sign-in required');
      const bundle = await pgGetPortalPatientBundle(portalSession.patientId);
      if (!bundle) return sendPgError(res, 404, 'NOT_FOUND', 'Patient record not found');
      return sendPgSuccess(res, bundle);
    } catch (err) {
      return handleErr(res, err);
    }
  };
  router.get('/api/v1/portal/me', handlePortalMe);
  router.get('/portal/me', handlePortalMe);
  router.get('/api/v1/portal/summary', handlePortalMe);
  router.get('/portal/summary', handlePortalMe);

  // Staff preview of a patient's portal data (protected by staff auth + branch check)
  router.get('/api/v1/patient-portal/:patientId', portalPreviewGuard, async (req, res) => {
    try {
      const bundle = await pgGetPortalPatientBundle(param(req.params.patientId));
      if (!bundle) return sendPgError(res, 404, 'NOT_FOUND', 'Patient not found');
      const allowed = await canUserAccessBranch(actorOf(req), bundle.profile.branchId);
      if (!allowed) return sendPgError(res, 403, 'FORBIDDEN', 'Cross-branch patient access denied');
      return sendPgSuccess(res, bundle);
    } catch (err) {
      return handleErr(res, err);
    }
  });

  router.post('/api/v1/portal/contact-otp/request', async (req, res) => {
    try {
      const portalSession = await resolvePortalSession(req);
      if (!portalSession) return sendPgError(res, 401, 'PORTAL_AUTH_REQUIRED', 'Patient portal sign-in required');
      const changeType = req.body?.changeType === 'email' ? 'email' : 'mobile';
      const targetValue = String(req.body?.targetValue || '');
      if (!targetValue) return sendPgError(res, 400, 'VALIDATION_ERROR', 'targetValue is required');
      return sendPgSuccess(res, await pgRequestPortalContactOtp(portalSession, changeType, targetValue), {}, 201);
    } catch (err) {
      return handleErr(res, err);
    }
  });

  router.post('/api/v1/portal/contact-otp/verify', async (req, res) => {
    try {
      const portalSession = await resolvePortalSession(req);
      if (!portalSession) return sendPgError(res, 401, 'PORTAL_AUTH_REQUIRED', 'Patient portal sign-in required');
      return sendPgSuccess(
        res,
        await pgVerifyPortalContactOtp(portalSession, String(req.body?.otpId || ''), String(req.body?.otpCode || ''))
      );
    } catch (err) {
      return handleErr(res, err);
    }
  });

  // ===========================================================================
  // 6. NOTIFICATIONS, WEBHOOKS, STAFF ALERTS, CALL LOGS & REPORTS HUB
  // ===========================================================================

  router.get('/api/v1/notifications', notificationsReadGuard, async (req, res) => {
    try {
      const scope = await resolveAuthorizedBranchScope(actorOf(req), req.query.branchId ? String(req.query.branchId) : undefined);
      if (!scope.allowed) return sendPgError(res, 403, 'FORBIDDEN', 'Cross-branch notification access denied');
      return sendPgSuccess(
        res,
        await pgListNotifications({
          branchId: scope.branchId,
          channel: req.query.channel ? String(req.query.channel) : undefined,
          status: req.query.status ? String(req.query.status) : undefined,
        })
      );
    } catch (err) {
      return handleErr(res, err);
    }
  });

  router.post('/api/v1/notifications/enqueue', notificationsEnqueueGuard, async (req, res) => {
    try {
      const created = await pgEnqueueNotification({
        idempotencyKey: req.body?.idempotencyKey,
        branchId: req.body?.branchId || actorOf(req).branchId,
        patientId: req.body?.patientId || null,
        channel: req.body?.channel || 'sms',
        recipient: String(req.body?.recipient || ''),
        subject: req.body?.subject,
        body: String(req.body?.body || ''),
        scheduledFor: req.body?.scheduledFor,
      });
      return sendPgSuccess(res, created, {}, 202);
    } catch (err) {
      return handleErr(res, err);
    }
  });

  router.post('/api/v1/webhooks/notifications/:provider', async (req, res) => {
    try {
      const body = req.body || {};
      const webhookSecret = process.env.NOTIFICATION_WEBHOOK_SECRET?.trim();
      const rawPayload = (req as Request & { rawBody?: string }).rawBody ?? JSON.stringify(body);
      const signatureHeader = String(req.headers['x-webhook-signature'] || req.headers['x-signature'] || '');
      let signatureVerified = false;

      if (!webhookSecret) {
        if (process.env.NODE_ENV === 'production') {
          return sendPgError(res, 503, 'WEBHOOK_SECRET_NOT_CONFIGURED', 'Notification webhook secret is not configured');
        }
      } else {
        signatureVerified = verifyHmacSignature(rawPayload, signatureHeader, webhookSecret);
        if (!signatureVerified) {
          return sendPgError(res, 401, 'INVALID_WEBHOOK_SIGNATURE', 'Invalid notification webhook HMAC signature');
        }
      }

      const result = await pgRecordWebhookEvent({
        provider: param(req.params.provider),
        providerEventId: String(body.eventId || body.id || `${Date.now()}`),
        eventType: String(body.eventType || 'delivery_receipt'),
        signatureVerified,
        payload: body,
        providerMessageId: body.providerMessageId ? String(body.providerMessageId) : undefined,
        deliveryStatus: body.status === 'delivered' ? 'delivered' : body.status === 'failed' ? 'failed' : undefined,
      });
      return sendPgSuccess(res, result);
    } catch (err) {
      return handleErr(res, err);
    }
  });

  router.get('/api/v1/staff-alerts', async (req, res) => {
    try {
      return sendPgSuccess(res, await pgListStaffAlerts(actorOf(req)));
    } catch (err) {
      return handleErr(res, err);
    }
  });

  router.post('/api/v1/staff-alerts', staffAlertsCreateGuard, async (req, res) => {
    try {
      return sendPgSuccess(res, await pgCreateStaffAlert(req.body), {}, 201);
    } catch (err) {
      return handleErr(res, err);
    }
  });

  router.post('/api/v1/staff-alerts/:id/read', async (req, res) => {
    try {
      const updated = await pgMarkStaffAlertRead(param(req.params.id), actorOf(req));
      if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'Alert not found');
      return sendPgSuccess(res, updated);
    } catch (err) {
      return handleErr(res, err);
    }
  });

  router.post('/api/v1/call-center/contact-logs', callCenterUpdateGuard, async (req, res) => {
    try {
      const created = await pgLogCallContact(req.body, actorOf(req), extractClientIp(req.headers, req.ip));
      return sendPgSuccess(res, created, {}, 201);
    } catch (err) {
      return handleErr(res, err);
    }
  });

  router.get(
    '/api/v1/reports/:type',
    reportsReadGuard,
    async (req, res) => {
      const allowedTypes = new Set(['revenue', 'collections', 'appointments', 'inventory', 'commissions', 'call_center']);
      const reportType = String(req.params.type);
      if (!allowedTypes.has(reportType)) {
        return sendPgError(res, 400, 'INVALID_REPORT_TYPE', `Unsupported report type '${reportType}'`);
      }
      try {
        const scope = await resolveAuthorizedBranchScope(actorOf(req), req.query.branchId ? String(req.query.branchId) : undefined);
        if (!scope.allowed) return sendPgError(res, 403, 'FORBIDDEN', 'Cross-branch report access denied');
        const data = await pgGenerateReport({
          reportType: reportType as 'revenue' | 'collections' | 'appointments' | 'inventory' | 'commissions' | 'call_center',
          branchId: scope.branchId,
          startDate: req.query.startDate ? String(req.query.startDate) : undefined,
          endDate: req.query.endDate ? String(req.query.endDate) : undefined,
        });
        return sendPgSuccess(res, data);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  router.get(
    '/api/v1/reports/:type/export.csv',
    reportsExportGuard,
    async (req, res) => {
      const allowedTypes = new Set(['revenue', 'collections', 'appointments', 'inventory', 'commissions', 'call_center']);
      const reportType = String(req.params.type);
      if (!allowedTypes.has(reportType)) {
        return sendPgError(res, 400, 'INVALID_REPORT_TYPE', `Unsupported report type '${reportType}'`);
      }
      try {
        const secSettings = await pgOpsSettingsRepo.getSecuritySettings();
        if (!secSettings.allowDataExport) {
          return sendPgError(
            res,
            403,
            'EXPORT_DISABLED',
            'Data export (CSV/Excel) is currently disabled by clinic security policy.'
          );
        }
        const scope = await resolveAuthorizedBranchScope(actorOf(req), req.query.branchId ? String(req.query.branchId) : undefined);
        if (!scope.allowed) return sendPgError(res, 403, 'FORBIDDEN', 'Cross-branch export denied');
        const exported = await pgExportReportCsv({
          reportType: reportType as 'revenue' | 'collections' | 'appointments' | 'inventory' | 'commissions' | 'call_center',
          branchId: scope.branchId,
          startDate: req.query.startDate ? String(req.query.startDate) : undefined,
          endDate: req.query.endDate ? String(req.query.endDate) : undefined,
          actor: actorOf(req),
          ipAddress: extractClientIp(req.headers, req.ip),
        });
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        return res.status(200).send(exported.csv);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  // ===========================================================================
  // 8. LIVE RECEPTION CHECK-IN QUEUE
  // ===========================================================================

  router.get('/api/v1/reception/queue', receptionReadGuard, async (req, res) => {
    try {
      const scope = await resolveAuthorizedBranchScope(
        actorOf(req),
        req.query.branchId ? String(req.query.branchId) : undefined
      );
      if (!scope.allowed) return sendPgError(res, 403, 'FORBIDDEN', 'Cross-branch reception queue access denied');
      const items = await pgListReceptionQueue({
        branchId: scope.branchId,
        date: req.query.date ? String(req.query.date) : undefined,
      });
      return sendPgSuccess(res, items, { total: items.length });
    } catch (err) {
      return handleErr(res, err);
    }
  });

  router.post(
    '/api/v1/reception/queue',
    receptionCreateGuard,
    async (req, res) => {
      const schema = z.object({
        branchId: z.string().min(1).optional(),
        patientId: z.string().min(1),
        patientName: z.string().min(1),
        patientPhone: z.string().optional(),
        appointmentId: z.string().optional(),
        doctorId: z.string().optional(),
        doctorName: z.string().min(1),
        roomName: z.string().min(1),
        serviceCategory: z.string().optional(),
        fitzpatrickScale: z.string().optional(),
        allergies: z.array(z.string()).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid check-in payload', parsed.error.format());
      }
      try {
        const actor = actorOf(req);
        const requestedBranch = parsed.data.branchId || actor.branchId;
        const resolved = await pgResolveBranch(requestedBranch);
        const branchId = resolved?.id || requestedBranch;
        if (branchId && !(await canUserAccessBranch(actor, branchId))) {
          return sendPgError(res, 403, 'FORBIDDEN', 'Cross-branch check-in denied');
        }
        const created = await pgCheckInReceptionQueue(
          { ...parsed.data, branchId },
          actor,
          extractClientIp(req.headers, req.ip)
        );
        return sendPgSuccess(res, created, {}, 201);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  router.patch(
    '/api/v1/reception/queue/:id/status',
    receptionUpdateGuard,
    async (req, res) => {
      const schema = z.object({
        status: z.enum([
          'Waiting in Lounge',
          'In Consultation',
          'At Billing Desk',
          'Completed',
          'Cancelled',
        ]),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid queue status', parsed.error.format());
      }
      try {
        const updated = await pgUpdateReceptionQueueStatus(
          param(req.params.id),
          parsed.data.status,
          actorOf(req),
          extractClientIp(req.headers, req.ip)
        );
        if (!updated) return sendPgError(res, 404, 'NOT_FOUND', 'Reception queue token not found');
        return sendPgSuccess(res, updated);
      } catch (err) {
        return handleErr(res, err);
      }
    }
  );

  return router;
}
