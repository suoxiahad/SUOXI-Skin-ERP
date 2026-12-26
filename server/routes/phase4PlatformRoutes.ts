/**
 * SUOXI Skin Care & Aesthetic Center CRM
 * Phase 4 Platform Express Router:
 *  - Production Argon2 Auth & Redis Session Endpoints + Demo Switcher Lock
 *  - Private VPS Local File Upload & Authenticated Download/Streaming
 *  - Redis-Cached Executive Dashboard & Sales Analytics Summaries
 *  - BullMQ Queue & Platform Status Endpoints
 */

import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { User } from '../../src/types/index.ts';
import {
  type AuthedRequest,
  changeOwnPassword,
  hydratePgSessionUserProfile,
  isDemoRoleSwitcherAllowed,
  isProductionAuthEnabled,
  issueDailyTwoFactorCookie,
  loginWithPassword,
  logoutSession,
  resolveSessionFromRequest,
  verifyTwoFactorLogin,
} from '../auth/productionAuth.ts';
import { runWithAuthContext } from '../auth/requestContext.ts';
import {
  actorHasAnyPermission,
  canUserAccessBranch,
  hasPermissionCode,
  ROLE_DEFAULT_PERMISSIONS,
  resolveEffectivePermissions,
} from '../auth/rbacMiddleware.ts';
import { getOrSetCache, invalidateCachePrefixes } from '../cache/dashboardCache.ts';
import { checkRedisHealth, isRedisConfigured } from '../cache/redisClient.ts';
import { isHostedFallbackWithoutDb } from '../config/securityConfig.ts';
import { checkPgHealth, isPostgresConfigured, pgQuery } from '../db/pgPool.ts';
import { enqueueClinicJob, getQueueStats } from '../queue/jobQueue.ts';
import { pgGetFileAssetByPath, pgRecordFileAsset } from '../repositories/pgClinicalSessionsRepo.ts';
import { extractClientIp, sendPgError, sendPgSuccess, toNumber } from '../repositories/pgHelpers.ts';
import {
  getPrivateStorageHealth,
  MAX_UPLOAD_BYTES,
  resolveSafePrivateFilePath,
  savePrivateDataUrl,
  savePrivateFileBuffer,
} from '../storage/localFileStorage.ts';

export const PREVIEW_SESSION_COOKIE_NAME = 'suoxi_preview_sid';

export type PreviewAuthResult =
  | { user: User; mustChangePassword?: boolean; requires2FA?: false }
  | {
      requires2FA: true;
      challengeId: string;
      maskedPhone: string;
      expiresInMinutes: number;
      previewOtp?: string;
    }
  | { errorCode: string; statusCode: number; message: string };

export interface PreviewAuthAdapter {
  authenticate: (
    identifier: string,
    password: string,
    ipAddress?: string,
    deviceInfo?: string,
    req?: Request
  ) => PreviewAuthResult | Promise<PreviewAuthResult>;
  verifyTwoFactor?: (
    challengeId: string,
    otpCode: string,
    ipAddress: string,
    deviceInfo: string
  ) =>
    | { user: User; mustChangePassword?: boolean; sessionId: string; expiresAt: string }
    | { errorCode: string; statusCode: number; message: string };
  changePassword?: (
    userId: string,
    currentPassword: string,
    newPassword: string,
    ipAddress: string
  ) => { ok: true } | { errorCode: string; statusCode: number; message: string };
  getSessionTtlSeconds?: () => number;
  getMustChangePassword?: (userId: string) => boolean;
  getSessionUser: (sessionId: string) => User | undefined;
  createSession: (user: User, ipAddress: string, deviceInfo: string) => string;
  revokeSession: (sessionId: string) => void;
}

export interface PreviewMedicalDocFileLookup {
  storagePath?: string | null;
  beforeStoragePath?: string | null;
  signatureStoragePath?: string | null;
  title: string;
  branchId?: string | null;
  isConfidential: boolean;
}

export interface Phase4RouterDeps {
  getFallbackUser: () => User;
  previewAuth?: PreviewAuthAdapter;
  findPreviewMedicalDocument?: (docId: string) => PreviewMedicalDocFileLookup | undefined;
}

const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

const PUBLIC_API_PREFIXES = [
  '/api/v1/health',
  '/api/v1/ready',
  '/api/v1/csrf-token',
  '/api/v1/auth/status',
  '/api/v1/auth/login',
  '/api/v1/auth/verify-2fa',
  '/api/v1/auth/logout',
  '/api/v1/portal/',
  '/api/v1/webhooks/',
];

function parseSimpleCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function getPreviewSessionId(req: Request): string | null {
  const cookies = parseSimpleCookies(req.headers.cookie);
  const sid = cookies[PREVIEW_SESSION_COOKIE_NAME];
  if (sid && /^[a-f0-9]{16,128}$/i.test(sid)) {
    return sid;
  }
  return null;
}

function isPreviewAuthAllowed(): boolean {
  return (process.env.NODE_ENV !== 'production' || isHostedFallbackWithoutDb()) && !isPostgresConfigured();
}

function buildPreviewCookieAttributes(req: Request, maxAgeSeconds: number): string {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    process.env.COOKIE_SECURE === 'true';
  if (isHttps) {
    return `Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${maxAgeSeconds}`;
  }
  return `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

/**
 * Middleware mounted before API routes:
 *  - Resolves Redis/PG session if cookie is present and attaches `req.authUser` & `req.sessionId`.
 *  - In non-production preview mode or Cloud Run fallback (without DATABASE_URL), also resolves preview session cookie if present.
 *  - When production auth is enabled (`DATABASE_URL` set & demo switcher disabled),
 *    blocks unauthenticated requests to protected `/api/v1/*` routes with `401 AUTH_REQUIRED`.
 *  - Automatically invalidates Redis dashboard caches on mutating requests.
 */
export function createPhase4AuthMiddleware(options?: {
  resolvePreviewUser?: (req: Request, previewSessionId: string) => User | undefined;
}) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const authedReq = req as AuthedRequest;

    // Auto-invalidate dashboard caches after successful state-changing API mutations
    if (
      req.path.startsWith('/api/v1/') &&
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
      !req.path.startsWith('/api/v1/auth/')
    ) {
      res.on('finish', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          invalidateCachePrefixes(['dashboard:', 'analytics:']).catch(() => {});
        }
      });
    }

    // Attempt session resolution if cookie exists
    try {
      const session = await resolveSessionFromRequest(req);
      if (session) {
        authedReq.authUser = session.user;
        authedReq.sessionId = session.sessionId;
        authedReq.mustChangePassword = session.mustChangePassword;
      } else if (
        !isProductionAuthEnabled() &&
        isPreviewAuthAllowed() &&
        options?.resolvePreviewUser
      ) {
        const previewSid = getPreviewSessionId(req);
        if (previewSid) {
          const previewUser = options.resolvePreviewUser(req, previewSid);
          if (previewUser) {
            authedReq.authUser = previewUser;
            authedReq.sessionId = previewSid;
          }
        }
      }
    } catch (err) {
      console.warn('[SUOXI Auth] Session resolution notice:', err instanceof Error ? err.message : err);
    }

    const proceed = () =>
      runWithAuthContext({ user: authedReq.authUser, sessionId: authedReq.sessionId }, () => next());

    // Only enforce login barrier on /api/v1/* when production auth is active
    if (!req.path.startsWith('/api/v1/') || !isProductionAuthEnabled()) {
      return proceed();
    }

    const isPublic = PUBLIC_API_PREFIXES.some(
      (prefix) => req.path === prefix || req.path.startsWith(prefix)
    );
    if (isPublic) {
      return proceed();
    }

    if (!authedReq.authUser) {
      return sendPgError(res, 401, 'AUTH_REQUIRED', 'Authentication required. Please sign in.');
    }

    return proceed();
  };
}

async function attachEffectivePermissions(user: User): Promise<User> {
  try {
    const perms = await resolveEffectivePermissions(user);
    return { ...user, permissions: Array.from(perms) };
  } catch {
    const merged = new Set<string>([
      ...(ROLE_DEFAULT_PERMISSIONS[user.role] || []),
      ...(user.permissions || []),
    ]);
    return { ...user, permissions: Array.from(merged) };
  }
}

export function createPhase4PlatformRouter(deps: Phase4RouterDeps): express.Router {
  const router = express.Router();

  const resolveActor = (req: Request): User => {
    const authed = req as AuthedRequest;
    return authed.authUser || deps.getFallbackUser();
  };

  // ===========================================================================
  // 1. PRODUCTION AUTHENTICATION & DEMO ROLE-SWITCHER LOCK
  // ===========================================================================

  router.get('/api/v1/auth/status', async (_req, res) => {
    return sendPgSuccess(res, {
      authMode: isProductionAuthEnabled() ? 'production_session' : 'preview_demo',
      allowRoleSwitcher: isDemoRoleSwitcherAllowed(),
      postgresConfigured: isPostgresConfigured(),
      redisConfigured: isRedisConfigured(),
    });
  });

  const handleReadiness = async (_req: Request, res: Response) => {
    const [pgHealth, redisHealth, storageHealth] = await Promise.all([
      checkPgHealth(),
      checkRedisHealth(),
      Promise.resolve(getPrivateStorageHealth()),
    ]);
    const ready = isPreviewAuthAllowed() || pgHealth.ok;
    const status = ready ? 200 : 503;
    return res.status(status).json({
      status: ready ? 'ready' : 'not_ready',
      postgres: pgHealth,
      redis: redisHealth,
      storage: storageHealth,
      timestamp: new Date().toISOString(),
    });
  };
  router.get('/api/v1/ready', handleReadiness);
  router.get('/readyz', handleReadiness);

  router.get('/api/v1/auth/me', async (req, res) => {
    const authed = req as AuthedRequest;
    if (isProductionAuthEnabled()) {
      if (!authed.authUser) {
        return sendPgError(res, 401, 'AUTH_REQUIRED', 'Not authenticated');
      }
      const freshUser = await hydratePgSessionUserProfile(authed.authUser);
      const hydratedUser = await attachEffectivePermissions(freshUser);
      return sendPgSuccess(res, {
        user: hydratedUser,
        mustChangePassword: Boolean(authed.mustChangePassword),
        authMode: 'production_session',
        allowRoleSwitcher: isDemoRoleSwitcherAllowed(),
      });
    }

    if (deps.previewAuth && isPreviewAuthAllowed()) {
      const previewSid = getPreviewSessionId(req);
      const previewUser = previewSid ? deps.previewAuth.getSessionUser(previewSid) : undefined;
      if (!previewUser) {
        return sendPgError(res, 401, 'AUTH_REQUIRED', 'Not authenticated');
      }
      const hydratedUser = await attachEffectivePermissions(previewUser);
      return sendPgSuccess(res, {
        user: hydratedUser,
        mustChangePassword: Boolean(deps.previewAuth.getMustChangePassword?.(previewUser.id)),
        authMode: 'preview_demo',
        allowRoleSwitcher: isDemoRoleSwitcherAllowed(),
      });
    }

    // Fallback when no preview session manager is wired
    const hydratedUser = await attachEffectivePermissions(authed.authUser || deps.getFallbackUser());
    return sendPgSuccess(res, {
      user: hydratedUser,
      authMode: 'preview_demo',
      allowRoleSwitcher: true,
    });
  });

  router.post('/api/v1/auth/login', async (req, res) => {
    const schema = z
      .object({
        identifier: z.string().trim().min(1).optional(),
        employeeId: z.string().trim().min(1).optional(),
        email: z.string().trim().min(1).optional(),
        password: z.string().min(1, 'Password is required'),
      })
      .refine((v) => Boolean(v.identifier || v.employeeId || v.email), {
        message: 'Employee ID or staff email is required',
      });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return sendPgError(res, 400, 'VALIDATION_ERROR', 'Employee ID and password are required', parsed.error.format());
    }

    const loginIdentifier = parsed.data.identifier || parsed.data.employeeId || parsed.data.email || '';

    if (!isPostgresConfigured()) {
      if (isPreviewAuthAllowed() && deps.previewAuth) {
        const ipAddress = extractClientIp(req.headers, req.ip || '127.0.0.1');
        const deviceInfo = String(req.headers['user-agent'] || 'Web Browser').slice(0, 180);
        const result = await deps.previewAuth.authenticate(
          loginIdentifier,
          parsed.data.password,
          ipAddress,
          deviceInfo,
          req
        );
        if ('errorCode' in result) {
          return sendPgError(res, result.statusCode, result.errorCode, result.message);
        }
        if ('requires2FA' in result && result.requires2FA) {
          return sendPgSuccess(res, {
            requires2FA: true,
            challengeId: result.challengeId,
            maskedPhone: result.maskedPhone,
            expiresInMinutes: result.expiresInMinutes,
            ...(result.previewOtp ? { previewOtp: result.previewOtp } : {}),
            authMode: 'preview_demo',
          });
        }
        if (!('user' in result)) {
          return sendPgError(res, 500, 'AUTH_STATE_ERROR', 'Unexpected authentication result');
        }

        const ttlSeconds = deps.previewAuth.getSessionTtlSeconds ? deps.previewAuth.getSessionTtlSeconds() : 8 * 60 * 60;
        const previewSid = deps.previewAuth.createSession(result.user, ipAddress, deviceInfo);
        const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();

        res.append(
          'Set-Cookie',
          `${PREVIEW_SESSION_COOKIE_NAME}=${encodeURIComponent(previewSid)}; ${buildPreviewCookieAttributes(req, ttlSeconds)}`
        );

        const hydratedUser = await attachEffectivePermissions(result.user);
        return sendPgSuccess(res, {
          requires2FA: false,
          user: hydratedUser,
          mustChangePassword: Boolean(result.mustChangePassword),
          expiresAt,
          authMode: 'preview_demo',
          allowRoleSwitcher: isDemoRoleSwitcherAllowed(),
        });
      }

      return sendPgError(
        res,
        400,
        'AUTH_NOT_ENABLED_IN_PREVIEW',
        'Password login activates automatically on VPS with PostgreSQL configured.'
      );
    }

    try {
      const result = await loginWithPassword({
        identifier: loginIdentifier,
        password: parsed.data.password,
        req,
        res,
      });
      if (result.requires2FA) {
        return sendPgSuccess(res, {
          requires2FA: true,
          challengeId: result.challengeId,
          maskedPhone: result.maskedPhone,
          expiresInMinutes: result.expiresInMinutes,
          ...(result.previewOtp ? { previewOtp: result.previewOtp } : {}),
          authMode: 'production_session',
        });
      }
      const hydratedUser = await attachEffectivePermissions(result.user);
      return sendPgSuccess(res, {
        requires2FA: false,
        user: hydratedUser,
        mustChangePassword: result.mustChangePassword,
        expiresAt: result.expiresAt,
        authMode: 'production_session',
        allowRoleSwitcher: isDemoRoleSwitcherAllowed(),
      });
    } catch (err) {
      const e = err as Error & { statusCode?: number; code?: string };
      return sendPgError(res, e.statusCode || 401, e.code || 'LOGIN_FAILED', e.message || 'Login failed');
    }
  });

  router.post('/api/v1/auth/verify-2fa', async (req, res) => {
    const schema = z.object({
      challengeId: z.string().trim().min(6),
      otpCode: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit verification code'),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendPgError(res, 400, 'VALIDATION_ERROR', 'Valid challenge ID and 6-digit OTP are required', parsed.error.format());
    }

    if (!isPostgresConfigured()) {
      if (isPreviewAuthAllowed() && deps.previewAuth?.verifyTwoFactor) {
        const ipAddress = extractClientIp(req.headers, req.ip || '127.0.0.1');
        const deviceInfo = String(req.headers['user-agent'] || 'Web Browser').slice(0, 180);
        const verified = deps.previewAuth.verifyTwoFactor(
          parsed.data.challengeId,
          parsed.data.otpCode,
          ipAddress,
          deviceInfo
        );
        if ('errorCode' in verified) {
          return sendPgError(res, verified.statusCode, verified.errorCode, verified.message);
        }
        const ttlSeconds = deps.previewAuth.getSessionTtlSeconds ? deps.previewAuth.getSessionTtlSeconds() : 8 * 60 * 60;
        res.append(
          'Set-Cookie',
          `${PREVIEW_SESSION_COOKIE_NAME}=${encodeURIComponent(verified.sessionId)}; ${buildPreviewCookieAttributes(req, ttlSeconds)}`
        );
        issueDailyTwoFactorCookie(req, res, verified.user.id, { previewIframeCompatible: true });
        const hydratedUser = await attachEffectivePermissions(verified.user);
        return sendPgSuccess(res, {
          user: hydratedUser,
          mustChangePassword: Boolean(verified.mustChangePassword),
          expiresAt: verified.expiresAt,
          authMode: 'preview_demo',
          allowRoleSwitcher: isDemoRoleSwitcherAllowed(),
        });
      }
      return sendPgError(res, 400, 'AUTH_NOT_ENABLED_IN_PREVIEW', '2FA verification unavailable in current mode.');
    }

    try {
      const session = await verifyTwoFactorLogin({
        challengeId: parsed.data.challengeId,
        otpCode: parsed.data.otpCode,
        req,
        res,
      });
      const hydratedUser = await attachEffectivePermissions(session.user);
      return sendPgSuccess(res, {
        user: hydratedUser,
        mustChangePassword: session.mustChangePassword,
        expiresAt: session.expiresAt,
        authMode: 'production_session',
        allowRoleSwitcher: isDemoRoleSwitcherAllowed(),
      });
    } catch (err) {
      const e = err as Error & { statusCode?: number; code?: string };
      return sendPgError(res, e.statusCode || 401, e.code || '2FA_VERIFICATION_FAILED', e.message || '2FA verification failed');
    }
  });

  router.post('/api/v1/auth/logout', async (req, res) => {
    try {
      const authed = req as AuthedRequest;
      await logoutSession(req, res, authed.authUser);

      if (deps.previewAuth && isPreviewAuthAllowed()) {
        const previewSid = getPreviewSessionId(req);
        if (previewSid) {
          deps.previewAuth.revokeSession(previewSid);
        }
        res.append(
          'Set-Cookie',
          `${PREVIEW_SESSION_COOKIE_NAME}=; ${buildPreviewCookieAttributes(req, 0)}`
        );
      }

      return sendPgSuccess(res, { loggedOut: true });
    } catch (err) {
      console.error('[SUOXI Auth] Logout error:', err);
      return sendPgError(res, 500, 'LOGOUT_FAILED', 'Logout failed');
    }
  });

  router.post('/api/v1/auth/change-password', async (req, res) => {
    const schema = z.object({
      currentPassword: z.string().min(1),
      newPassword: z.string().min(6),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return sendPgError(res, 400, 'VALIDATION_ERROR', 'Valid current and new password are required', parsed.error.format());
    }

    if (!isPostgresConfigured()) {
      if (isPreviewAuthAllowed() && deps.previewAuth?.changePassword) {
        const previewSid = getPreviewSessionId(req);
        const previewUser = previewSid ? deps.previewAuth.getSessionUser(previewSid) : undefined;
        if (!previewUser) {
          return sendPgError(res, 401, 'AUTH_REQUIRED', 'Authentication required');
        }
        const changed = deps.previewAuth.changePassword(
          previewUser.id,
          parsed.data.currentPassword,
          parsed.data.newPassword,
          extractClientIp(req.headers, req.ip || '127.0.0.1')
        );
        if ('errorCode' in changed) {
          return sendPgError(res, changed.statusCode, changed.errorCode, changed.message);
        }
        return sendPgSuccess(res, { updated: true });
      }
      return sendPgError(res, 400, 'NOT_AVAILABLE', 'Password management requires PostgreSQL.');
    }

    const authed = req as AuthedRequest;
    if (!authed.authUser) {
      return sendPgError(res, 401, 'AUTH_REQUIRED', 'Authentication required');
    }

    try {
      await changeOwnPassword({
        user: authed.authUser,
        sessionId: authed.sessionId,
        currentPassword: parsed.data.currentPassword,
        newPassword: parsed.data.newPassword,
        ipAddress: extractClientIp(req.headers, req.ip || '127.0.0.1'),
        deviceInfo: String(req.headers['user-agent'] || 'Web Browser').slice(0, 180),
      });
      return sendPgSuccess(res, { updated: true });
    } catch (err) {
      const e = err as Error & { statusCode?: number; code?: string };
      return sendPgError(res, e.statusCode || 400, e.code || 'PASSWORD_CHANGE_FAILED', e.message);
    }
  });

  // Role switching permanently removed — reject any calls to /api/v1/auth/switch-role
  router.post('/api/v1/auth/switch-role', (_req, res) => {
    return sendPgError(
      res,
      403,
      'DEMO_DISABLED_IN_PRODUCTION',
      'Demo role switching is disabled. Please sign in with your Employee ID and password.'
    );
  });

  // ===========================================================================
  // 2. PRIVATE VPS LOCAL FILE STORAGE (UPLOAD + AUTHENTICATED STREAMING)
  // ===========================================================================

  router.post('/api/v1/files/upload', async (req, res) => {
    const contentType = req.headers['content-type'] || '';
    const actor = resolveActor(req);
    const granted = Array.from(await resolveEffectivePermissions(actor));
    if (!hasPermissionCode(granted, 'files:upload')) {
      return sendPgError(res, 403, 'FORBIDDEN', 'Missing files:upload permission');
    }

    // Mode A: JSON base64 upload ({ dataUrl, category, patientId, originalFilename })
    if (contentType.includes('application/json')) {
      const { dataUrl, category, docType, patientId, originalFilename } = req.body || {};
      if (!dataUrl || typeof dataUrl !== 'string') {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'dataUrl (base64 data URI) is required');
      }
      savePrivateDataUrl(dataUrl, category || docType)
        .then(async (stored) => {
          let assetId: string | undefined;
          if (isPostgresConfigured()) {
            const asset = await pgRecordFileAsset({
              branchId: actor.branchId,
              patientId: patientId ? String(patientId) : null,
              category: String(category || docType || 'general'),
              originalFilename: String(originalFilename || path.basename(stored.storagePath)),
              storagePath: stored.storagePath,
              mimeType: stored.mimeType,
              fileExt: path.extname(stored.storagePath).replace('.', ''),
              sizeBytes: stored.sizeBytes,
              sha256Hash: stored.sha256,
              uploadedBy: actor.id,
            });
            assetId = String(asset.id);
          }
          return sendPgSuccess(
            res,
            {
              fileAssetId: assetId,
              storagePath: stored.storagePath,
              fileUrl: `/api/v1/files/view?path=${encodeURIComponent(stored.storagePath)}`,
              fileFormat: stored.fileFormat,
              fileSize: stored.fileSizeLabel,
              sizeBytes: stored.sizeBytes,
              sha256: stored.sha256,
            },
            {},
            201
          );
        })
        .catch((err) => {
          const e = err as Error & { statusCode?: number; code?: string };
          return sendPgError(res, e.statusCode || 400, e.code || 'UPLOAD_FAILED', e.message);
        });
      return;
    }

    // Mode B: multipart/form-data upload (field: "file")
    const runSingleUpload = uploadMiddleware.single('file') as unknown as (
      request: Request,
      response: Response,
      callback: (err?: unknown) => void
    ) => void;
    runSingleUpload(req, res, async (multerErr) => {
      if (multerErr) {
        return sendPgError(
          res,
          400,
          'UPLOAD_ERROR',
          multerErr instanceof Error ? multerErr.message : 'File upload failed'
        );
      }
      const file = (req as Request & { file?: Express.Multer.File }).file;
      if (!file) {
        return sendPgError(res, 400, 'VALIDATION_ERROR', 'No file uploaded (expected form field "file")');
      }

      try {
        const category = String(req.body?.category || req.body?.docType || 'general');
        const stored = await savePrivateFileBuffer({
          buffer: file.buffer,
          mimeType: file.mimetype,
          categoryOrType: category,
        });
        let assetId: string | undefined;
        if (isPostgresConfigured()) {
          const asset = await pgRecordFileAsset({
            branchId: actor.branchId,
            patientId: req.body?.patientId ? String(req.body.patientId) : null,
            category,
            originalFilename: file.originalname || path.basename(stored.storagePath),
            storagePath: stored.storagePath,
            mimeType: stored.mimeType,
            fileExt: path.extname(stored.storagePath).replace('.', ''),
            sizeBytes: stored.sizeBytes,
            sha256Hash: stored.sha256,
            uploadedBy: actor.id,
          });
          assetId = String(asset.id);
        }
        return sendPgSuccess(
          res,
          {
            fileAssetId: assetId,
            storagePath: stored.storagePath,
            fileUrl: `/api/v1/files/view?path=${encodeURIComponent(stored.storagePath)}`,
            fileFormat: stored.fileFormat,
            fileSize: stored.fileSizeLabel,
            sizeBytes: stored.sizeBytes,
            sha256: stored.sha256,
            originalName: file.originalname,
          },
          {},
          201
        );
      } catch (err) {
        const e = err as Error & { statusCode?: number; code?: string };
        return sendPgError(res, e.statusCode || 400, e.code || 'UPLOAD_FAILED', e.message);
      }
    });
  });

  // Stream private file safely by relative storagePath (authenticated + branch-authorized + traversal-proof)
  router.get('/api/v1/files/view', async (req, res) => {
    const actor = resolveActor(req);
    const granted = Array.from(await resolveEffectivePermissions(actor));
    if (!hasPermissionCode(granted, 'files:read')) {
      return sendPgError(res, 403, 'FORBIDDEN', 'Missing files:read permission');
    }

    const relPath = String(req.query.path || '');
    const resolved = resolveSafePrivateFilePath(relPath);
    if (!resolved) {
      return sendPgError(res, 404, 'FILE_NOT_FOUND', 'Requested file was not found');
    }

    if (isPostgresConfigured()) {
      const asset = await pgGetFileAssetByPath(relPath);
      if (asset?.branch_id) {
        const allowed = await canUserAccessBranch(actor, String(asset.branch_id));
        if (!allowed) {
          return sendPgError(res, 403, 'FORBIDDEN', 'Cross-branch private medical file access denied');
        }
      }
    }

    const download = req.query.download === '1' || req.query.download === 'true';
    res.setHeader('Content-Type', resolved.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    if (download) {
      res.setHeader('Content-Disposition', `attachment; filename="${path.basename(resolved.absolutePath)}"`);
    } else {
      res.setHeader('Content-Disposition', `inline; filename="${path.basename(resolved.absolutePath)}"`);
    }

    return fs.createReadStream(resolved.absolutePath).pipe(res);
  });

  // Stream private file by medical_attachments.id (verifies PostgreSQL or preview record & branch ownership)
  router.get('/api/v1/files/by-doc/:docId', async (req, res) => {
    try {
      const actor = resolveActor(req);
      const granted = Array.from(await resolveEffectivePermissions(actor));
      if (!hasPermissionCode(granted, 'files:read')) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Missing files:read permission');
      }

      const variant = String(req.query.variant || 'main');
      let storagePath: string | null = null;
      let docTitle = 'clinical-document';
      let branchId: string | null = null;
      let isConfidential = true;

      if (isPostgresConfigured()) {
        const result = await pgQuery<{
          storage_path: string | null;
          before_storage_path: string | null;
          signature_storage_path: string | null;
          title: string;
          branch_id: string | null;
          is_confidential: boolean;
        }>(
          `
          SELECT m.storage_path, m.before_storage_path, m.signature_storage_path, m.title,
                 COALESCE(m.branch_id, p.branch_id) AS branch_id, m.is_confidential
          FROM medical_attachments m
          LEFT JOIN patients p ON p.id = m.patient_id
          WHERE m.id = $1 AND m.deleted_at IS NULL
          LIMIT 1
          `,
          [req.params.docId]
        );
        if (result.rowCount === 0) {
          return sendPgError(res, 404, 'FILE_NOT_FOUND', 'Document file not found');
        }
        const row = result.rows[0];
        storagePath =
          variant === 'before'
            ? row.before_storage_path
            : variant === 'signature'
            ? row.signature_storage_path
            : row.storage_path;
        docTitle = row.title;
        branchId = row.branch_id;
        isConfidential = row.is_confidential;
      } else if (deps.findPreviewMedicalDocument) {
        const doc = deps.findPreviewMedicalDocument(String(req.params.docId));
        if (!doc) {
          return sendPgError(res, 404, 'FILE_NOT_FOUND', 'Document file not found');
        }
        storagePath =
          variant === 'before'
            ? doc.beforeStoragePath || null
            : variant === 'signature'
            ? doc.signatureStoragePath || null
            : doc.storagePath || null;
        docTitle = doc.title;
        branchId = doc.branchId || null;
        isConfidential = doc.isConfidential;
      }

      if (!storagePath) {
        return sendPgError(res, 404, 'FILE_NOT_FOUND', 'Document file not found');
      }

      if (branchId) {
        const allowed = await canUserAccessBranch(actor, branchId);
        if (!allowed) {
          return sendPgError(res, 403, 'FORBIDDEN', 'Cross-branch medical attachment access denied');
        }
      }
      if (
        isConfidential &&
        !(await actorHasAnyPermission(actor, [
          'files:*',
          'consultations:read',
          'consultations:create',
          'consultations:update',
          'consultations:*',
          'sessions:create',
          'sessions:update',
          'sessions:*',
          'settings:update',
        ]))
      ) {
        return sendPgError(res, 403, 'FORBIDDEN', 'Confidential medical attachment requires clinical authorization');
      }

      const resolved = resolveSafePrivateFilePath(storagePath);
      if (!resolved) {
        return sendPgError(res, 404, 'FILE_NOT_FOUND', 'File missing on storage disk');
      }

      const download = req.query.download === '1' || req.query.download === 'true';
      const suffix = variant === 'before' ? '_before' : variant === 'signature' ? '_signature' : '';
      const safeName = `${docTitle.replace(/[^a-zA-Z0-9._-]/g, '_')}${suffix}${path.extname(resolved.absolutePath)}`;
      res.setHeader('Content-Type', resolved.mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${safeName}"`);

      return fs.createReadStream(resolved.absolutePath).pipe(res);
    } catch (err) {
      console.error('[SUOXI Storage] File stream error:', err);
      return sendPgError(res, 500, 'FILE_STREAM_ERROR', 'Failed to stream file');
    }
  });

  // ===========================================================================
  // 3. REDIS-CACHED DASHBOARD & SALES ANALYTICS SUMMARIES
  // ===========================================================================

  router.get('/api/v1/dashboard/summary', async (req, res) => {
    const actor = resolveActor(req);
    if (!(await actorHasAnyPermission(actor, ['reports:read', 'reports:*', 'billing:read', 'billing:*']))) {
      return sendPgError(res, 403, 'FORBIDDEN', 'Missing reports:read or billing:read permission');
    }
    const branchId = (req.query.branchId as string) || 'all';
    if (branchId !== 'all' && !(await canUserAccessBranch(actor, branchId))) {
      return sendPgError(res, 403, 'FORBIDDEN', 'Cross-branch dashboard access denied');
    }
    const cacheKey = `dashboard:summary:${branchId}`;

    try {
      const { data, cacheHit } = await getOrSetCache(cacheKey, 45, async () => {
        if (!isPostgresConfigured()) {
          return {
            mode: 'preview_fallback',
            branchId,
            generatedAt: new Date().toISOString(),
          };
        }

        const branchFilter = branchId !== 'all' ? 'AND branch_id = $1' : '';
        const params = branchId !== 'all' ? [branchId] : [];

        const [patRes, aptRes, invRes, pkgRes, stockRes, callRes] = await Promise.all([
          pgQuery<{ total: string }>(`SELECT COUNT(*)::text AS total FROM patients WHERE 1=1 ${branchFilter}`, params),
          pgQuery<{ today_total: string; confirmed: string; visited: string }>(
            `
            SELECT
              COUNT(*) FILTER (WHERE appointment_date = CURRENT_DATE)::text AS today_total,
              COUNT(*) FILTER (WHERE appointment_date = CURRENT_DATE AND status = 'confirmed')::text AS confirmed,
              COUNT(*) FILTER (WHERE appointment_date = CURRENT_DATE AND status = 'visited')::text AS visited
            FROM appointments
            WHERE 1=1 ${branchFilter}
            `,
            params
          ),
          pgQuery<{
            total_billed: string;
            total_paid: string;
            total_due: string;
            today_collected: string;
          }>(
            `
            SELECT
              COALESCE(SUM(total_amount_bdt) FILTER (WHERE status <> 'void'), 0)::text AS total_billed,
              COALESCE(SUM(paid_amount_bdt) FILTER (WHERE status <> 'void'), 0)::text AS total_paid,
              COALESCE(SUM(due_amount_bdt) FILTER (WHERE status <> 'void'), 0)::text AS total_due,
              COALESCE(SUM(paid_amount_bdt) FILTER (WHERE status <> 'void' AND created_at::date = CURRENT_DATE), 0)::text AS today_collected
            FROM invoices
            WHERE 1=1 ${branchFilter}
            `,
            params
          ),
          pgQuery<{ active_packages: string; remaining_sessions: string }>(
            `
            SELECT
              COUNT(*) FILTER (WHERE status = 'active')::text AS active_packages,
              COALESCE(SUM(remaining_sessions) FILTER (WHERE status = 'active'), 0)::text AS remaining_sessions
            FROM treatment_packages
            `
          ),
          pgQuery<{ low_stock: string; expired: string }>(
            `
            SELECT
              COUNT(*) FILTER (WHERE status = 'low_stock')::text AS low_stock,
              COUNT(*) FILTER (WHERE status = 'expired')::text AS expired
            FROM inventory_items
            WHERE is_active = TRUE ${branchFilter}
            `,
            params
          ),
          pgQuery<{ pending_calls: string }>(
            `
            SELECT COUNT(*) FILTER (WHERE call_status = 'pending')::text AS pending_calls
            FROM call_center_tasks
            WHERE appointment_date >= CURRENT_DATE
            `
          ),
        ]);

        return {
          mode: 'postgresql',
          branchId,
          totalPatients: toNumber(patRes.rows[0]?.total),
          appointmentsToday: toNumber(aptRes.rows[0]?.today_total),
          confirmedToday: toNumber(aptRes.rows[0]?.confirmed),
          visitedToday: toNumber(aptRes.rows[0]?.visited),
          totalBilledBDT: toNumber(invRes.rows[0]?.total_billed),
          totalCollectedBDT: toNumber(invRes.rows[0]?.total_paid),
          totalDueBDT: toNumber(invRes.rows[0]?.total_due),
          todayCollectedBDT: toNumber(invRes.rows[0]?.today_collected),
          activePackages: toNumber(pkgRes.rows[0]?.active_packages),
          remainingSessionsTotal: toNumber(pkgRes.rows[0]?.remaining_sessions),
          lowStockItems: toNumber(stockRes.rows[0]?.low_stock),
          expiredItems: toNumber(stockRes.rows[0]?.expired),
          pendingFollowupCalls: toNumber(callRes.rows[0]?.pending_calls),
          generatedAt: new Date().toISOString(),
        };
      });

      return sendPgSuccess(res, data, { cacheHit, cacheEngine: isRedisConfigured() ? 'redis' : 'memory' });
    } catch (err) {
      console.error('[SUOXI Dashboard] Summary error:', err);
      return sendPgError(res, 500, 'DASHBOARD_SUMMARY_FAILED', 'Failed to load dashboard summary');
    }
  });

  router.get('/api/v1/analytics/sales-summary', async (req, res) => {
    const actor = resolveActor(req);
    if (!(await actorHasAnyPermission(actor, ['reports:read', 'reports:*', 'billing:read', 'billing:*']))) {
      return sendPgError(res, 403, 'FORBIDDEN', 'Missing reports:read or billing:read permission');
    }
    const days = Math.min(Math.max(parseInt(String(req.query.days || '30'), 10) || 30, 1), 365);
    const cacheKey = `analytics:sales:${days}d`;

    try {
      const { data, cacheHit } = await getOrSetCache(cacheKey, 60, async () => {
        if (!isPostgresConfigured()) {
          return { mode: 'preview_fallback', days, byMethod: [], dailyTotals: [] };
        }

        const [byMethodRes, dailyRes] = await Promise.all([
          pgQuery<{ method: string; total_bdt: string; tx_count: string }>(
            `
            SELECT
              method,
              COALESCE(SUM(amount_bdt), 0)::text AS total_bdt,
              COUNT(*)::text AS tx_count
            FROM payment_records
            WHERE status = 'valid'
              AND paid_at >= NOW() - ($1::int || ' days')::interval
            GROUP BY method
            ORDER BY SUM(amount_bdt) DESC
            `,
            [days]
          ),
          pgQuery<{ day: string; total_bdt: string }>(
            `
            SELECT
              paid_at::date::text AS day,
              COALESCE(SUM(amount_bdt), 0)::text AS total_bdt
            FROM payment_records
            WHERE status = 'valid'
              AND paid_at >= NOW() - ($1::int || ' days')::interval
            GROUP BY paid_at::date
            ORDER BY paid_at::date ASC
            `,
            [days]
          ),
        ]);

        return {
          mode: 'postgresql',
          days,
          byMethod: byMethodRes.rows.map((r) => ({
            method: r.method,
            totalBDT: toNumber(r.total_bdt),
            count: toNumber(r.tx_count),
          })),
          dailyTotals: dailyRes.rows.map((r) => ({
            date: r.day,
            totalBDT: toNumber(r.total_bdt),
          })),
          generatedAt: new Date().toISOString(),
        };
      });

      return sendPgSuccess(res, data, { cacheHit, cacheEngine: isRedisConfigured() ? 'redis' : 'memory' });
    } catch (err) {
      console.error('[SUOXI Analytics] Sales summary error:', err);
      return sendPgError(res, 500, 'ANALYTICS_FAILED', 'Failed to load sales analytics');
    }
  });

  // ===========================================================================
  // 4. BACKGROUND QUEUE & INFRASTRUCTURE STATUS
  // ===========================================================================

  router.get('/api/v1/system/queue-stats', async (req, res) => {
    const actor = resolveActor(req);
    if (
      !(await actorHasAnyPermission(actor, [
        'settings:read',
        'settings:update',
        'settings:*',
        'notifications:manage',
        'notifications:*',
      ]))
    ) {
      return sendPgError(res, 403, 'FORBIDDEN', 'Missing settings:read or notifications:manage permission');
    }
    try {
      const [queue, redis, storage] = await Promise.all([
        getQueueStats(),
        checkRedisHealth(),
        Promise.resolve(getPrivateStorageHealth()),
      ]);
      return sendPgSuccess(res, {
        queue,
        redis,
        storage,
        authMode: isProductionAuthEnabled() ? 'production_session' : 'preview_demo',
      });
    } catch (err) {
      console.error('[SUOXI System] Queue stats error:', err);
      return sendPgError(res, 500, 'QUEUE_STATS_FAILED', 'Failed to load queue statistics');
    }
  });

  router.post('/api/v1/system/jobs/enqueue', async (req, res) => {
    const actor = resolveActor(req);
    if (
      !(await actorHasAnyPermission(actor, [
        'settings:update',
        'settings:*',
        'notifications:manage',
        'notifications:*',
      ]))
    ) {
      return sendPgError(res, 403, 'FORBIDDEN', 'Missing settings:update or notifications:manage permission');
    }

    const schema = z.object({
      jobName: z.enum([
        'send_sms_reminder',
        'send_email_notification',
        'invalidate_dashboard_cache',
        'backup_audit_log',
      ]),
      payload: z.record(z.string(), z.unknown()).default({}),
      delayMs: z.number().int().min(0).max(86400000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return sendPgError(res, 400, 'VALIDATION_ERROR', 'Invalid job request', parsed.error.format());
    }

    const queued = await enqueueClinicJob(parsed.data.jobName, parsed.data.payload, {
      delayMs: parsed.data.delayMs,
    });
    return sendPgSuccess(res, queued, {}, 202);
  });

  return router;
}
