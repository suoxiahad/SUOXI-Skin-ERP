/**
 * SUOXI Skin Care & Aesthetic Center CRM
 * PostgreSQL Express Router: Doctor-to-Assistant Evaluation & Performance Reports
 */

import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { AssistantEvaluation, User } from '../../src/types/index.ts';
import {
  canUserAccessBranch,
  hasPermissionCode,
  resolveAuthorizedBranchScope,
  resolveEffectivePermissions,
} from '../auth/rbacMiddleware.ts';
import { isPostgresConfigured } from '../db/pgPool.ts';
import {
  buildAssistantSummaryList,
  pgAssistantEvaluationsRepo,
} from '../repositories/pgAssistantEvaluationsRepo.ts';
import { extractClientIp, sendPgError, sendPgSuccess } from '../repositories/pgHelpers.ts';

export interface PgAssistantEvaluationRouterDeps {
  getCurrentUser: () => User;
  checkIdempotency: (req: Request, res: Response, next: NextFunction) => void;
  saveIdempotency: (key: string | undefined, statusCode: number, body: unknown) => void;
}

const scoresSchema = z.record(z.string(), z.number().min(0).max(10).nullable());

const createEvaluationSchema = z.object({
  branchId: z.string().optional(),
  assistantId: z.string().min(1),
  assistantName: z.string().min(1),
  assistantNameBn: z.string().optional(),
  assistantDesignation: z.string().optional(),
  patientId: z.string().min(1),
  patientCode: z.string().optional(),
  patientName: z.string().min(1),
  consultationId: z.string().optional(),
  packageDeductionId: z.string().optional(),
  treatmentName: z.string().optional(),
  evaluationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  scores: scoresSchema,
  comments: z.string().max(2000).optional(),
  hasCriticalIncident: z.boolean().default(false),
  incidentCategory: z
    .enum(['hygiene_breach', 'patient_safety', 'equipment_error', 'professional_conduct', 'other'])
    .optional(),
  incidentSeverity: z.enum(['moderate', 'high', 'critical']).optional(),
  criticalIncidentReport: z.string().max(3000).optional(),
  incidentEscalatedToAdmin: z.boolean().optional().default(true),
});

function sanitizeForTherapistView(ev: AssistantEvaluation, canSeeDoctorIdentity: boolean): AssistantEvaluation {
  if (canSeeDoctorIdentity) return ev;
  return {
    ...ev,
    doctorId: 'confidential',
    doctorName: 'মূল্যায়নকারী চিকিৎসক (Confidential)',
    doctorNameBn: 'মূল্যায়নকারী চিকিৎসক',
  };
}

export function createPgAssistantEvaluationRouter(
  deps: PgAssistantEvaluationRouterDeps
): express.Router {
  const router = express.Router();

  router.use((_req, _res, next) => {
    if (!isPostgresConfigured()) return next('router');
    return next();
  });

  const requireAnyEvalPerm = (codes: string[]) => {
    return async (_req: Request, res: Response, next: NextFunction) => {
      const actor = deps.getCurrentUser();
      if (!actor) return sendPgError(res, 401, 'AUTH_REQUIRED', 'Authentication required');
      const granted = Array.from(await resolveEffectivePermissions(actor));
      if (!codes.some((c) => hasPermissionCode(granted, c))) {
        return sendPgError(
          res,
          403,
          'FORBIDDEN',
          `Missing required evaluation permission (${codes.join(' or ')})`
        );
      }
      return next();
    };
  };

  router.get(
    '/api/v1/assistant-evaluations',
    requireAnyEvalPerm(['evaluations:read', 'evaluations:create', 'evaluations:manage', 'evaluations:own', 'evaluations:*']),
    async (req, res) => {
      try {
        const actor = deps.getCurrentUser();
        const granted = Array.from(await resolveEffectivePermissions(actor));
        const hasFullRead =
          hasPermissionCode(granted, 'evaluations:read') ||
          hasPermissionCode(granted, 'evaluations:manage') ||
          hasPermissionCode(granted, 'evaluations:*');
        const hasCreateOnly = hasPermissionCode(granted, 'evaluations:create');

        const scope = await resolveAuthorizedBranchScope(actor, req.query.branchId as string | undefined);
        if (!scope.allowed) {
          return sendPgError(res, 403, 'FORBIDDEN', 'Branch access denied');
        }

        const list = await pgAssistantEvaluationsRepo.list({
          branchId: scope.branchId,
          assistantId: hasFullRead || hasCreateOnly ? (req.query.assistantId as string | undefined) : actor.id,
          doctorId: req.query.doctorId as string | undefined,
          patientId: req.query.patientId as string | undefined,
          fromDate: req.query.fromDate as string | undefined,
          toDate: req.query.toDate as string | undefined,
          onlyCritical: req.query.onlyCritical === 'true',
          search: req.query.search as string | undefined,
        });

        const canSeeDoctorIdentity = hasFullRead || hasCreateOnly;
        const sanitized = list.map((item) => sanitizeForTherapistView(item, canSeeDoctorIdentity));
        return sendPgSuccess(res, sanitized, { total: sanitized.length });
      } catch (err) {
        const e = err as Error & { statusCode?: number; code?: string };
        return sendPgError(res, e.statusCode || 500, e.code || 'INTERNAL_ERROR', e.message || 'Failed to load evaluations');
      }
    }
  );

  router.get(
    '/api/v1/assistant-evaluations/summary',
    requireAnyEvalPerm(['evaluations:read', 'evaluations:manage', 'evaluations:own', 'evaluations:*']),
    async (req, res) => {
      try {
        const actor = deps.getCurrentUser();
        const granted = Array.from(await resolveEffectivePermissions(actor));
        const hasFullRead =
          hasPermissionCode(granted, 'evaluations:read') ||
          hasPermissionCode(granted, 'evaluations:manage') ||
          hasPermissionCode(granted, 'evaluations:*');

        const scope = await resolveAuthorizedBranchScope(actor, req.query.branchId as string | undefined);
        if (!scope.allowed) {
          return sendPgError(res, 403, 'FORBIDDEN', 'Branch access denied');
        }

        const list = await pgAssistantEvaluationsRepo.list({
          branchId: scope.branchId,
          assistantId: hasFullRead ? (req.query.assistantId as string | undefined) : actor.id,
          fromDate: req.query.fromDate as string | undefined,
          toDate: req.query.toDate as string | undefined,
        });

        const summaries = buildAssistantSummaryList(list);
        return sendPgSuccess(res, summaries, { total: summaries.length });
      } catch (err) {
        const e = err as Error & { statusCode?: number; code?: string };
        return sendPgError(res, e.statusCode || 500, e.code || 'INTERNAL_ERROR', e.message || 'Failed to compute evaluation summaries');
      }
    }
  );

  router.post(
    '/api/v1/assistant-evaluations',
    requireAnyEvalPerm(['evaluations:create', 'evaluations:manage', 'evaluations:*']),
    deps.checkIdempotency,
    async (req, res) => {
      const parsed = createEvaluationSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid assistant evaluation payload', parsed.error.format());
      }

      const actor = deps.getCurrentUser();
      const targetBranchId = parsed.data.branchId || actor.branchId;
      if (targetBranchId && !canUserAccessBranch(actor, targetBranchId)) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Branch access denied');
      }

      if (parsed.data.hasCriticalIncident && !(parsed.data.criticalIncidentReport || '').trim()) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'গুরুতর ঘটনা রিপোর্টের বিবরণ লিখুন');
      }

      try {
        const created = await pgAssistantEvaluationsRepo.create(
          parsed.data,
          actor,
          extractClientIp(req.headers)
        );
        const body = {
          data: created,
          meta: { requestId: 'ok', timestamp: new Date().toISOString() },
        };
        deps.saveIdempotency(req.headers['idempotency-key'] as string | undefined, 201, body);
        return sendPgSuccess(res, created, {}, 201);
      } catch (err) {
        const e = err as Error & { statusCode?: number; code?: string };
        return sendPgError(res, e.statusCode || 500, e.code || 'INTERNAL_ERROR', e.message || 'Failed to save assistant evaluation');
      }
    }
  );

  router.post(
    '/api/v1/assistant-evaluations/:id/resolve-incident',
    requireAnyEvalPerm(['evaluations:manage', 'evaluations:*']),
    async (req, res) => {
      const schema = z.object({
        status: z.enum(['acknowledged', 'resolved']),
        resolutionNote: z.string().max(2000).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid resolution payload', parsed.error.format());
      }

      try {
        const actor = deps.getCurrentUser();
        const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
        const existing = await pgAssistantEvaluationsRepo.getById(id);
        if (!existing) return sendPgError(res, 404, 'NOT_FOUND', 'Evaluation not found');
        if (!canUserAccessBranch(actor, existing.branchId)) {
          return sendPgError(res, 403, 'FORBIDDEN', 'Branch access denied');
        }

        const updated = await pgAssistantEvaluationsRepo.resolveIncident(
          id,
          parsed.data,
          actor,
          extractClientIp(req.headers)
        );
        return sendPgSuccess(res, updated);
      } catch (err) {
        const e = err as Error & { statusCode?: number; code?: string };
        return sendPgError(res, e.statusCode || 500, e.code || 'INTERNAL_ERROR', e.message || 'Failed to update incident status');
      }
    }
  );

  return router;
}
