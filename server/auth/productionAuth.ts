/**
 * SUOXI Skin Care & Aesthetic Center CRM
 * Production Authentication & Redis + PostgreSQL Session Manager
 *
 * Security Policy:
 *  - Activates full login enforcement when PostgreSQL is configured AND
 *    `ENABLE_DEMO_ROLE_SWITCHER !== 'true'` (or when `REQUIRE_AUTH === 'true'`).
 *  - Passwords hashed & verified strictly with Argon2id.
 *  - Sessions stored in Redis (fast sub-ms lookup & instant revocation) +
 *    mirrored in PostgreSQL `active_sessions` (audit trail & Security Settings view).
 *  - HttpOnly, SameSite=Lax cookie (`suoxi_sid`), Secure when behind HTTPS in production.
 *  - Redis-backed brute-force login rate limiting (10 failed attempts / 15 min).
 */

import crypto from 'node:crypto';
import argon2 from 'argon2';
import type { Request, Response } from 'express';
import type { User, UserRole } from '../../src/types/index.ts';
import { getRedisClient } from '../cache/redisClient.ts';
import { getEncryptionMasterKey, isHostedFallbackWithoutDb } from '../config/securityConfig.ts';
import { isPostgresConfigured, pgQuery, withPgTransaction } from '../db/pgPool.ts';
import { extractClientIp, pgLogAuditEvent, pgLogSecurityEvent, toNumber } from '../repositories/pgHelpers.ts';
import {
  checkPersistentLoginLockout,
  clearPersistentLoginFailures,
  recordPersistentLoginFailure,
} from '../repositories/pgSecurityStoreRepo.ts';

import {
  dispatchPgSms,
  getActivePgLoginOtpSmsTemplate,
  getPgClinicNameForSms,
  getPgSmsGatewayConfig,
  hasLiveMramApiKey,
  normalizeBdSmsPhone,
  renderLoginOtpSms,
} from '../services/smsDispatchService.ts';
import { maskPhoneNumber } from '../utils/policyHelpers.ts';

export const SESSION_COOKIE_NAME = 'suoxi_sid';
const REDIS_SESSION_PREFIX = 'suoxi:sess:';
const REDIS_2FA_PREFIX = 'suoxi:2fa:';

let passwordChangedColEnsured = false;

export async function ensureUsersPasswordChangedAtColumn(): Promise<void> {
  if (passwordChangedColEnsured || !isPostgresConfigured()) return;
  try {
    await pgQuery(`ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ DEFAULT NOW()`);
    passwordChangedColEnsured = true;
  } catch (err) {
    console.warn('[SUOXI Auth] ensureUsersPasswordChangedAtColumn notice:', err instanceof Error ? err.message : err);
  }
}

const LEGACY_STAFF_DEFAULT_PWD_MARKER = 'staff_default_pwd_123456_backfill';
const REQUIRE_DEFAULT_PWD_CHANGE_MARKER = 'staff_require_default_pwd_change_v1';
let legacyStaffPwdBackfillDone = false;
let legacyStaffPwdBackfillPromise: Promise<void> | null = null;

export async function ensureLegacyStaffDefaultPasswords(): Promise<void> {
  if (legacyStaffPwdBackfillDone || !isPostgresConfigured()) return;
  if (legacyStaffPwdBackfillPromise) return legacyStaffPwdBackfillPromise;

  legacyStaffPwdBackfillPromise = (async () => {
    try {
      const markerRes = await pgQuery<{ setting_key: string }>(
        `SELECT setting_key FROM clinic_settings WHERE setting_key IN ($1, $2)`,
        [LEGACY_STAFF_DEFAULT_PWD_MARKER, REQUIRE_DEFAULT_PWD_CHANGE_MARKER]
      );
      const existingMarkers = new Set(markerRes.rows.map((r) => String(r.setting_key)));

      if (!existingMarkers.has(LEGACY_STAFF_DEFAULT_PWD_MARKER)) {
        await ensureUsersPasswordChangedAtColumn();
        const defaultHash = await argon2.hash('123456', { type: argon2.argon2id });

        await withPgTransaction(async (client) => {
          const claim = await client.query(
            `
            INSERT INTO clinic_settings (setting_key, value, updated_at)
            VALUES ($1, $2::jsonb, NOW())
            ON CONFLICT (setting_key) DO NOTHING
            RETURNING setting_key
            `,
            [
              LEGACY_STAFF_DEFAULT_PWD_MARKER,
              JSON.stringify({ applied: true, source: 'runtime_backfill' }),
            ]
          );

          if ((claim.rowCount || 0) > 0) {
            await client.query(
              `
              UPDATE users
              SET password_hash = $1,
                  must_change_password = TRUE,
                  password_changed_at = NOW(),
                  updated_at = NOW()
              WHERE role <> 'super_admin'
                 OR password_hash IS NULL
                 OR TRIM(password_hash) = ''
              `,
              [defaultHash]
            );
          }
        });
      }

      if (!existingMarkers.has(REQUIRE_DEFAULT_PWD_CHANGE_MARKER)) {
        await ensureUsersPasswordChangedAtColumn();
        await withPgTransaction(async (client) => {
          const claimChangeFlag = await client.query(
            `
            INSERT INTO clinic_settings (setting_key, value, updated_at)
            VALUES ($1, $2::jsonb, NOW())
            ON CONFLICT (setting_key) DO NOTHING
            RETURNING setting_key
            `,
            [
              REQUIRE_DEFAULT_PWD_CHANGE_MARKER,
              JSON.stringify({ applied: true, source: 'runtime_backfill' }),
            ]
          );

          if ((claimChangeFlag.rowCount || 0) > 0) {
            const candidateUsers = await client.query<{ id: string; password_hash: string | null }>(
              `
              SELECT id, password_hash
              FROM users
              WHERE must_change_password = FALSE
                AND password_hash IS NOT NULL
                AND TRIM(password_hash) <> ''
              `
            );
            const idsRequiringChange: string[] = [];
            for (const candidate of candidateUsers.rows) {
              if (!candidate.password_hash) continue;
              try {
                if (await argon2.verify(candidate.password_hash, '123456')) {
                  idsRequiringChange.push(String(candidate.id));
                }
              } catch {
                // Skip non-Argon2 or malformed hashes safely
              }
            }
            if (idsRequiringChange.length > 0) {
              await client.query(
                `
                UPDATE users
                SET must_change_password = TRUE,
                    updated_at = NOW()
                WHERE id = ANY($1::text[])
                `,
                [idsRequiringChange]
              );
            }
          }
        });
      }

      legacyStaffPwdBackfillDone = true;
    } catch (err) {
      console.warn(
        '[SUOXI Auth] ensureLegacyStaffDefaultPasswords notice:',
        err instanceof Error ? err.message : err
      );
    } finally {
      legacyStaffPwdBackfillPromise = null;
    }
  })();

  return legacyStaffPwdBackfillPromise;
}

interface SecurityPolicySnapshot {
  sessionTimeoutMinutes: number;
  twoFactorEnforced: boolean;
  passwordExpiryDays: number;
  minPasswordLength: number;
  requireSpecialCharacter: boolean;
}

async function getSecurityPolicySnapshot(): Promise<SecurityPolicySnapshot> {
  try {
    const res = await pgQuery<{ value: Partial<SecurityPolicySnapshot> }>(
      `SELECT value FROM clinic_settings WHERE setting_key = 'security'`
    );
    const val = res.rows[0]?.value || {};
    return {
      sessionTimeoutMinutes: Math.min(Math.max(Number(val.sessionTimeoutMinutes || 60), 15), 24 * 60),
      twoFactorEnforced: Boolean(val.twoFactorEnforced),
      passwordExpiryDays: Math.max(0, Number(val.passwordExpiryDays ?? 90)),
      minPasswordLength: Math.max(6, Number(val.minPasswordLength ?? 8)),
      requireSpecialCharacter: val.requireSpecialCharacter !== undefined ? Boolean(val.requireSpecialCharacter) : true,
    };
  } catch {
    return {
      sessionTimeoutMinutes: 60,
      twoFactorEnforced: false,
      passwordExpiryDays: 90,
      minPasswordLength: 8,
      requireSpecialCharacter: true,
    };
  }
}

interface StoredTwoFactorChallenge {
  challengeId: string;
  userId: string;
  otpHash: string;
  mustChangePassword: boolean;
  attempts: number;
  expiresAt: number;
  ipAddress: string;
  deviceInfo: string;
}

const inMemory2FAChallenges = new Map<string, StoredTwoFactorChallenge>();

function hashOtp(otp: string): string {
  return crypto.createHash('sha256').update(otp).digest('hex');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function saveTwoFactorChallenge(challenge: StoredTwoFactorChallenge): Promise<void> {
  const ttlSeconds = Math.max(30, Math.ceil((challenge.expiresAt - Date.now()) / 1000));
  const redis = getRedisClient();
  if (redis) {
    try {
      await redis.set(`${REDIS_2FA_PREFIX}${challenge.challengeId}`, JSON.stringify(challenge), 'EX', ttlSeconds);
      return;
    } catch {
      // Fallback to in-memory store
    }
  }
  inMemory2FAChallenges.set(challenge.challengeId, challenge);
}

async function loadTwoFactorChallenge(challengeId: string): Promise<StoredTwoFactorChallenge | null> {
  const redis = getRedisClient();
  if (redis) {
    try {
      const raw = await redis.get(`${REDIS_2FA_PREFIX}${challengeId}`);
      if (raw) {
        return JSON.parse(raw) as StoredTwoFactorChallenge;
      }
    } catch {
      // Fallback
    }
  }
  return inMemory2FAChallenges.get(challengeId) || null;
}

async function deleteTwoFactorChallenge(challengeId: string): Promise<void> {
  inMemory2FAChallenges.delete(challengeId);
  const redis = getRedisClient();
  if (redis) {
    try {
      await redis.del(`${REDIS_2FA_PREFIX}${challengeId}`);
    } catch {
      // ignore
    }
  }
}

export interface AuthenticatedSession {
  sessionId: string;
  user: User;
  mustChangePassword: boolean;
  expiresAt: string;
}

export interface TwoFactorChallengeResponse {
  requires2FA: true;
  challengeId: string;
  maskedPhone: string;
  expiresInMinutes: number;
  previewOtp?: string;
}

export type LoginFlowResult =
  | ({ requires2FA: false } & AuthenticatedSession)
  | TwoFactorChallengeResponse;

export interface AuthedRequest extends Request {
  authUser?: User;
  sessionId?: string;
  mustChangePassword?: boolean;
}

export function isProductionAuthEnabled(): boolean {
  if (isHostedFallbackWithoutDb() && !isPostgresConfigured()) return false;
  if (process.env.NODE_ENV === 'production') return true;
  if (process.env.REQUIRE_AUTH === 'true') return true;
  if (process.env.ENABLE_DEMO_ROLE_SWITCHER === 'true') return false;
  return isPostgresConfigured();
}

export function isDemoRoleSwitcherAllowed(): boolean {
  if (process.env.NODE_ENV === 'production') {
    return false;
  }
  return !isProductionAuthEnabled();
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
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

export function getSessionIdFromRequest(req: Request): string | null {
  const cookies = parseCookieHeader(req.headers.cookie);
  const sid = cookies[SESSION_COOKIE_NAME];
  if (sid && /^[a-f0-9]{32,128}$/i.test(sid)) {
    return sid;
  }
  return null;
}

export const DAILY_2FA_COOKIE_NAME = 'suoxi_2fa_daily';

export function getDhakaDateKey(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
}

function getDailyTwoFactorCookieSecret(): Buffer {
  const raw = (process.env.SESSION_SECRET || process.env.JWT_SECRET || '').trim();
  if (raw.length >= 16) {
    return crypto.createHash('sha256').update(`suoxi-daily-2fa:${raw}`).digest();
  }
  return crypto
    .createHash('sha256')
    .update(Buffer.concat([Buffer.from('suoxi-daily-2fa:', 'utf8'), getEncryptionMasterKey()]))
    .digest();
}

function signDailyTwoFactorPayload(payloadB64: string): string {
  return crypto.createHmac('sha256', getDailyTwoFactorCookieSecret()).update(payloadB64, 'utf8').digest('hex');
}

function parseDailyTwoFactorEntries(req: Request): Record<string, string> {
  try {
    const cookies = parseCookieHeader(req.headers.cookie);
    const rawCookie = cookies[DAILY_2FA_COOKIE_NAME];
    if (!rawCookie) return {};
    const dotIdx = rawCookie.indexOf('.');
    if (dotIdx <= 0) return {};
    const payloadB64 = rawCookie.slice(0, dotIdx);
    const sigHex = rawCookie.slice(dotIdx + 1);
    if (!/^[a-f0-9]{64}$/i.test(sigHex)) return {};
    const expectedHex = signDailyTwoFactorPayload(payloadB64);
    const sigBuf = Buffer.from(sigHex, 'hex');
    const expBuf = Buffer.from(expectedHex, 'hex');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return {};
    }
    const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      u?: Record<string, string>;
    };
    const entries = decoded?.u;
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)) return {};
    const today = getDhakaDateKey();
    const cleaned: Record<string, string> = {};
    for (const [uid, dateVal] of Object.entries(entries)) {
      if (typeof uid === 'string' && dateVal === today) {
        cleaned[uid] = dateVal;
      }
    }
    return cleaned;
  } catch {
    return {};
  }
}

export function hasValidDailyTwoFactorCookie(req: Request | undefined, userId: string): boolean {
  if (!req || !userId) return false;
  const today = getDhakaDateKey();
  const entries = parseDailyTwoFactorEntries(req);
  return entries[userId] === today;
}

export function issueDailyTwoFactorCookie(
  req: Request,
  res: Response,
  userId: string,
  options?: { previewIframeCompatible?: boolean }
): void {
  if (!userId) return;
  const today = getDhakaDateKey();
  const existing = parseDailyTwoFactorEntries(req);
  existing[userId] = today;
  const limited = Object.fromEntries(Object.entries(existing).slice(-12));
  const payloadB64 = Buffer.from(JSON.stringify({ u: limited }), 'utf8').toString('base64url');
  const sigHex = signDailyTwoFactorPayload(payloadB64);
  const value = `${payloadB64}.${sigHex}`;

  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    process.env.COOKIE_SECURE === 'true';

  if (options?.previewIframeCompatible && isHttps) {
    res.append(
      'Set-Cookie',
      `${DAILY_2FA_COOKIE_NAME}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=86400`
    );
    return;
  }

  const parts = [
    `${DAILY_2FA_COOKIE_NAME}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=86400',
  ];
  if (process.env.NODE_ENV === 'production' && isHttps) {
    parts.push('Secure');
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function setSessionCookie(res: Response, sessionId: string, ttlSeconds: number, req: Request): void {
  const isSecure =
    process.env.NODE_ENV === 'production' &&
    (req.secure || req.headers['x-forwarded-proto'] === 'https' || process.env.COOKIE_SECURE === 'true');

  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionId)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(60, ttlSeconds)}`,
  ];
  if (isSecure) {
    parts.push('Secure');
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res: Response, req?: Request): void {
  const isSecure =
    process.env.NODE_ENV === 'production' &&
    Boolean(
      req?.secure || req?.headers['x-forwarded-proto'] === 'https' || process.env.COOKIE_SECURE === 'true'
    );
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isSecure) {
    parts.push('Secure');
  }
  res.append('Set-Cookie', parts.join('; '));
}

async function getSessionTimeoutSeconds(): Promise<number> {
  const policy = await getSecurityPolicySnapshot();
  return policy.sessionTimeoutMinutes * 60;
}

function mapPgUserToSessionUser(row: Record<string, unknown>): User {
  return {
    id: String(row.id),
    employeeId: row.employee_id ? String(row.employee_id) : undefined,
    name: String(row.name),
    nameBn: row.name_bn ? String(row.name_bn) : undefined,
    email: String(row.email),
    role: row.role as UserRole,
    phone: String(row.phone || ''),
    branchId: String(row.branch_id || ''),
    branchName: String(row.branch_name || ''),
    specialization: row.specialization ? String(row.specialization) : undefined,
    bmdcRegNo: row.bmdc_reg_no ? String(row.bmdc_reg_no) : undefined,
    avatarUrl: row.avatar_url ? String(row.avatar_url) : undefined,
    consultationFeeBDT:
      row.consultation_fee_bdt !== null && row.consultation_fee_bdt !== undefined
        ? toNumber(row.consultation_fee_bdt)
        : undefined,
    followUpFeeBDT:
      row.follow_up_fee_bdt !== null && row.follow_up_fee_bdt !== undefined
        ? toNumber(row.follow_up_fee_bdt)
        : undefined,
    roomNumber: row.room_number ? String(row.room_number) : undefined,
    status: (row.status as User['status']) || 'active',
    permissions: Array.isArray(row.permissions) ? (row.permissions as string[]) : [],
    designation: row.designation ? String(row.designation) : undefined,
    isEvaluationAssistant: Boolean(row.is_evaluation_assistant),
  };
}

export async function hydratePgSessionUserProfile(user: User): Promise<User> {
  if (!isPostgresConfigured()) return user;
  try {
    const res = await pgQuery<Record<string, unknown>>(
      `SELECT * FROM users WHERE id = $1 LIMIT 1`,
      [user.id]
    );
    if (res.rowCount === 0) return user;
    const fresh = mapPgUserToSessionUser(res.rows[0]);
    return {
      ...user,
      ...fresh,
      permissions: user.permissions ?? fresh.permissions,
    };
  } catch {
    return user;
  }
}

async function checkLoginRateLimit(key: string): Promise<{ blocked: boolean; attempts: number }> {
  const res = await checkPersistentLoginLockout(key);
  return { blocked: res.blocked, attempts: res.failedCount };
}

async function recordLoginFailure(key: string): Promise<void> {
  await recordPersistentLoginFailure(key, 'combined');
}

async function clearLoginFailures(key: string): Promise<void> {
  await clearPersistentLoginFailures(key);
}

async function establishAuthenticatedSession(params: {
  user: User;
  mustChangePassword: boolean;
  ipAddress: string;
  deviceInfo: string;
  req: Request;
  res: Response;
}): Promise<AuthenticatedSession> {
  const ttlSeconds = await getSessionTimeoutSeconds();
  const sessionId = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();

  const sessionPayload: AuthenticatedSession = {
    sessionId,
    user: params.user,
    mustChangePassword: params.mustChangePassword,
    expiresAt,
  };

  await pgQuery(
    `
    INSERT INTO active_sessions (
      id, user_id, user_name, role, ip_address, device_info,
      login_time, last_active_time, expires_at, revoked_at
    )
    VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW(), $7::timestamptz, NULL)
    `,
    [sessionId, params.user.id, params.user.name, params.user.role, params.ipAddress, params.deviceInfo, expiresAt]
  );

  await pgQuery('UPDATE users SET last_login_at = NOW(), updated_at = NOW() WHERE id = $1', [params.user.id]);

  const redis = getRedisClient();
  if (redis) {
    try {
      await redis.set(
        `${REDIS_SESSION_PREFIX}${sessionId}`,
        JSON.stringify(sessionPayload),
        'EX',
        ttlSeconds
      );
    } catch (err) {
      console.warn('[SUOXI Auth] Redis session write fallback:', err instanceof Error ? err.message : err);
    }
  }

  setSessionCookie(params.res, sessionId, ttlSeconds, params.req);

  await pgLogSecurityEvent(
    params.user,
    'LOGIN',
    `Authenticated session established for ${params.user.email} (${params.user.role})`,
    'success',
    params.ipAddress,
    params.deviceInfo
  );

  return sessionPayload;
}

export async function loginWithPassword(params: {
  identifier?: string;
  email?: string;
  password: string;
  req: Request;
  res: Response;
}): Promise<LoginFlowResult> {
  await ensureUsersPasswordChangedAtColumn();
  await ensureLegacyStaffDefaultPasswords();

  const rawIdentifier = (params.identifier ?? params.email ?? '').trim();
  const normalizedUpper = rawIdentifier.toUpperCase();
  const normalizedLower = rawIdentifier.toLowerCase();
  const ipAddress = extractClientIp(params.req.headers, params.req.ip || '127.0.0.1');
  const deviceInfo = String(params.req.headers['user-agent'] || 'Web Browser').slice(0, 180);
  const rateKey = `${ipAddress}:${normalizedUpper}`;

  const rate = await checkLoginRateLimit(rateKey);
  if (rate.blocked) {
    const err = new Error('Too many failed login attempts. Please wait 15 minutes before retrying.') as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = 429;
    err.code = 'TOO_MANY_REQUESTS';
    throw err;
  }

  const userRes = await pgQuery(
    `
    SELECT * FROM users
    WHERE (employee_id IS NOT NULL AND UPPER(employee_id) = $1)
       OR LOWER(email) = $2
    LIMIT 1
    `,
    [normalizedUpper, normalizedLower]
  );
  if (userRes.rowCount === 0) {
    await recordLoginFailure(rateKey);
    const err = new Error('Invalid Employee ID or password') as Error & { statusCode?: number; code?: string };
    err.statusCode = 401;
    err.code = 'INVALID_CREDENTIALS';
    throw err;
  }

  const row = userRes.rows[0] as Record<string, unknown>;
  const user = mapPgUserToSessionUser(row);

  if (row.status !== 'active') {
    const err = new Error('Your staff account is inactive or suspended. Contact the clinic administrator.') as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = 403;
    err.code = 'ACCOUNT_INACTIVE';
    throw err;
  }

  const storedHash = row.password_hash ? String(row.password_hash) : '';
  let verified = false;
  if (storedHash) {
    try {
      verified = await argon2.verify(storedHash, params.password);
    } catch {
      verified = false;
    }
  }

  if (!verified) {
    await recordLoginFailure(rateKey);
    await pgLogSecurityEvent(
      user,
      'LOGIN',
      `Failed password verification attempt for ${user.employeeId || user.email}`,
      'failed',
      ipAddress,
      deviceInfo
    );
    const err = new Error('Invalid Employee ID or password') as Error & { statusCode?: number; code?: string };
    err.statusCode = 401;
    err.code = 'INVALID_CREDENTIALS';
    throw err;
  }

  await clearLoginFailures(rateKey);

  const securityPolicy = await getSecurityPolicySnapshot();
  const pwdDays = Number(securityPolicy.passwordExpiryDays || 0);
  const changedAtRaw = row.password_changed_at || row.created_at;
  const changedAtMs = changedAtRaw ? new Date(String(changedAtRaw)).getTime() : Date.now();
  const isExpired = pwdDays > 0 && Number.isFinite(changedAtMs) && Date.now() - changedAtMs > pwdDays * 86_400_000;
  const mustChangePassword =
    Boolean(row.must_change_password) || params.password === '123456' || isExpired;
  const alreadyVerifiedToday = hasValidDailyTwoFactorCookie(params.req, user.id);

  if (securityPolicy.twoFactorEnforced && !alreadyVerifiedToday) {
    const phoneCheck = normalizeBdSmsPhone(user.phone || '');
    if (!phoneCheck.valid) {
      await pgLogSecurityEvent(
        user,
        'LOGIN',
        `2FA blocked for ${user.employeeId || user.email}: missing or invalid Bangladesh mobile number`,
        'failed',
        ipAddress,
        deviceInfo
      );
      const err = new Error(
        'Two-factor authentication requires a valid Bangladesh mobile number (01XXXXXXXXX or +8801XXXXXXXXX) on your staff profile. Contact your clinic administrator.'
      ) as Error & { statusCode?: number; code?: string };
      err.statusCode = 400;
      err.code = 'TWO_FACTOR_PHONE_REQUIRED';
      throw err;
    }

    const otpCode = String(crypto.randomInt(100000, 999999));
    const challengeId = `2fa-${Date.now()}-${crypto.randomBytes(12).toString('hex')}`;
    const expiresInMinutes = 5;
    await saveTwoFactorChallenge({
      challengeId,
      userId: user.id,
      otpHash: hashOtp(otpCode),
      mustChangePassword,
      attempts: 0,
      expiresAt: Date.now() + expiresInMinutes * 60_000,
      ipAddress,
      deviceInfo,
    });

    const [smsCfg, otpTemplate, clinicName] = await Promise.all([
      getPgSmsGatewayConfig({ revealSecrets: true }),
      getActivePgLoginOtpSmsTemplate(),
      getPgClinicNameForSms(),
    ]);
    const hasRealGatewayKey = hasLiveMramApiKey(smsCfg.apiKey);
    const isProduction = process.env.NODE_ENV === 'production';
    const renderedOtp = renderLoginOtpSms(otpTemplate, {
      otpCode,
      expiresInMinutes,
      staffName: user.name,
      clinicName,
    });

    let dispatchShootId = `2fa-preview-${challengeId.slice(-8)}`;
    if (hasRealGatewayKey || isProduction) {
      try {
        const smsRes = await dispatchPgSms(
          {
            recipientPhone: phoneCheck.normalizedPhone,
            recipientName: user.name,
            messageContent: renderedOtp.messageContent,
            logMessageContent: renderedOtp.logMessageContent,
            messageType: renderedOtp.messageType,
            label: renderedOtp.label,
            triggerEvent: 'staff_2fa_otp',
            requireLiveGateway: isProduction,
          },
          user,
          ipAddress
        );
        if (!smsRes.body.success) {
          await deleteTwoFactorChallenge(challengeId);
          await pgLogSecurityEvent(
            user,
            'LOGIN',
            `2FA OTP SMS dispatch failed for ${user.email}: ${smsRes.body.errorCode || 'GATEWAY_ERROR'}`,
            'failed',
            ipAddress,
            deviceInfo
          );
          const detail = [
            smsRes.body.errorTitle || 'SMS Gateway Error',
            smsRes.body.errorMessage,
            smsRes.body.fixInstruction,
          ]
            .filter(Boolean)
            .join(' — ');
          const err = new Error(
            `Could not send 2FA OTP SMS (${smsRes.body.errorCode || 'GATEWAY_ERROR'}): ${detail}`
          ) as Error & { statusCode?: number; code?: string };
          err.statusCode = 502;
          err.code = 'OTP_DELIVERY_FAILED';
          throw err;
        }
        if (smsRes.body.shootId) {
          dispatchShootId = smsRes.body.shootId;
        }
      } catch (smsErr: any) {
        await deleteTwoFactorChallenge(challengeId);
        if (smsErr?.code === 'OTP_DELIVERY_FAILED') {
          throw smsErr;
        }
        await pgLogSecurityEvent(
          user,
          'LOGIN',
          `2FA OTP SMS blocked for ${user.email}: ${smsErr instanceof Error ? smsErr.message : String(smsErr)}`,
          'failed',
          ipAddress,
          deviceInfo
        );
        const err = new Error(
          smsErr instanceof Error
            ? `Could not send 2FA OTP SMS: ${smsErr.message}`
            : 'Could not send 2FA OTP SMS via configured gateway.'
        ) as Error & { statusCode?: number; code?: string };
        err.statusCode =
          typeof smsErr?.statusCode === 'number' && smsErr.statusCode >= 400
            ? smsErr.statusCode
            : 502;
        err.code = typeof smsErr?.code === 'string' ? smsErr.code : 'OTP_DELIVERY_FAILED';
        throw err;
      }
    }

    const notifId = `notif-2fa-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    await pgQuery(
      `
      INSERT INTO notifications (
        id, branch_id, channel, recipient, subject, body, status, provider_message_id, sent_at, scheduled_for
      )
      VALUES ($1, $2, 'sms', $3, $4, $5, 'sent', $6, NOW(), NOW())
      `,
      [
        notifId,
        user.branchId || null,
        phoneCheck.normalizedPhone,
        renderedOtp.templateName,
        renderedOtp.logMessageContent,
        dispatchShootId,
      ]
    ).catch((notifErr) => {
      console.error(
        '[SUOXI Auth] Failed to record 2FA notification audit:',
        notifErr instanceof Error ? notifErr.message : notifErr
      );
    });

    await pgLogSecurityEvent(
      user,
      'LOGIN',
      `Issued 2FA OTP challenge for ${user.email}`,
      'success',
      ipAddress,
      deviceInfo
    );

    return {
      requires2FA: true,
      challengeId,
      maskedPhone: maskPhoneNumber(phoneCheck.normalizedPhone) || 'registered mobile',
      expiresInMinutes,
      ...(!hasRealGatewayKey && !isProduction ? { previewOtp: otpCode } : {}),
    };
  }

  const session = await establishAuthenticatedSession({
    user,
    mustChangePassword,
    ipAddress,
    deviceInfo,
    req: params.req,
    res: params.res,
  });

  return {
    requires2FA: false,
    ...session,
  };
}

export async function verifyTwoFactorLogin(params: {
  challengeId: string;
  otpCode: string;
  req: Request;
  res: Response;
}): Promise<AuthenticatedSession> {
  const challenge = await loadTwoFactorChallenge(params.challengeId);
  if (!challenge || challenge.expiresAt <= Date.now()) {
    if (challenge) await deleteTwoFactorChallenge(params.challengeId);
    const err = new Error('Verification code expired or invalid. Please sign in again.') as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = 401;
    err.code = '2FA_EXPIRED';
    throw err;
  }

  if (challenge.attempts >= 5) {
    await deleteTwoFactorChallenge(params.challengeId);
    const err = new Error('Too many invalid verification attempts. Please sign in again.') as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = 429;
    err.code = 'TOO_MANY_REQUESTS';
    throw err;
  }

  const suppliedHash = hashOtp(params.otpCode.trim());
  if (!timingSafeHexEqual(suppliedHash, challenge.otpHash)) {
    challenge.attempts += 1;
    await saveTwoFactorChallenge(challenge);
    const err = new Error('Invalid 6-digit verification code.') as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = 401;
    err.code = 'INVALID_2FA_CODE';
    throw err;
  }

  await deleteTwoFactorChallenge(params.challengeId);

  const userRes = await pgQuery('SELECT * FROM users WHERE id = $1 LIMIT 1', [challenge.userId]);
  if (userRes.rowCount === 0 || userRes.rows[0].status !== 'active') {
    const err = new Error('Staff account is unavailable or inactive.') as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = 403;
    err.code = 'ACCOUNT_INACTIVE';
    throw err;
  }

  const user = mapPgUserToSessionUser(userRes.rows[0] as Record<string, unknown>);
  const session = await establishAuthenticatedSession({
    user,
    mustChangePassword: challenge.mustChangePassword,
    ipAddress: challenge.ipAddress,
    deviceInfo: challenge.deviceInfo,
    req: params.req,
    res: params.res,
  });
  issueDailyTwoFactorCookie(params.req, params.res, user.id);
  return session;
}

export async function resolveSessionFromRequest(req: Request): Promise<AuthenticatedSession | null> {
  const sessionId = getSessionIdFromRequest(req);
  if (!sessionId) return null;

  // 1. Fast path: Redis lookup
  const redis = getRedisClient();
  if (redis) {
    try {
      const raw = await redis.get(`${REDIS_SESSION_PREFIX}${sessionId}`);
      if (raw) {
        const parsed = JSON.parse(raw) as AuthenticatedSession;
        const expiresAtMs = new Date(parsed.expiresAt).getTime();
        if (expiresAtMs > Date.now()) {
          let hydratedParsed = parsed;
          const missingDoctorFees =
            parsed.user.role === 'doctor' &&
            (parsed.user.consultationFeeBDT === undefined || parsed.user.followUpFeeBDT === undefined);
          if (missingDoctorFees && isPostgresConfigured()) {
            const freshUser = await hydratePgSessionUserProfile(parsed.user);
            hydratedParsed = { ...parsed, user: freshUser };
          }
          const ttlSeconds = await getSessionTimeoutSeconds();
          const targetExpiresMs = Date.now() + ttlSeconds * 1000;
          const shouldSlide = targetExpiresMs - expiresAtMs >= 60_000;
          if (shouldSlide || missingDoctorFees) {
            const nextExpiresAt = shouldSlide ? new Date(targetExpiresMs).toISOString() : parsed.expiresAt;
            const refreshed: AuthenticatedSession = { ...hydratedParsed, expiresAt: nextExpiresAt };
            redis
              .set(`${REDIS_SESSION_PREFIX}${sessionId}`, JSON.stringify(refreshed), 'EX', ttlSeconds)
              .catch(() => {});
            if (shouldSlide && isPostgresConfigured()) {
              pgQuery(
                'UPDATE active_sessions SET expires_at = $2::timestamptz, last_active_time = NOW() WHERE id = $1 AND revoked_at IS NULL',
                [sessionId, nextExpiresAt]
              ).catch(() => {});
            }
            return refreshed;
          }
          return hydratedParsed;
        }
        await redis.del(`${REDIS_SESSION_PREFIX}${sessionId}`);
        return null;
      }
    } catch (err) {
      console.warn('[SUOXI Auth] Redis session lookup warning:', err instanceof Error ? err.message : err);
    }
  }

  // 2. Fallback / Cold-start path: PostgreSQL active_sessions + users
  if (!isPostgresConfigured()) return null;

  const res = await pgQuery(
    `
    SELECT
      s.id AS session_id,
      s.expires_at,
      u.*
    FROM active_sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.id = $1
      AND s.revoked_at IS NULL
      AND (s.expires_at IS NULL OR s.expires_at > NOW())
      AND u.status = 'active'
    LIMIT 1
    `,
    [sessionId]
  );

  if (res.rowCount === 0) return null;

  const row = res.rows[0] as Record<string, unknown>;
  const user = mapPgUserToSessionUser(row);
  const securityPolicy = await getSecurityPolicySnapshot();
  const ttlSeconds = Math.max(60, securityPolicy.sessionTimeoutMinutes * 60);
  const currentExpMs = row.expires_at
    ? new Date(String(row.expires_at)).getTime()
    : Date.now() + ttlSeconds * 1000;
  const targetExpMs = Date.now() + ttlSeconds * 1000;
  const shouldSlide = targetExpMs - currentExpMs >= 60_000;
  const expiresAt = new Date(shouldSlide ? targetExpMs : currentExpMs).toISOString();

  const pwdDays = Number(securityPolicy.passwordExpiryDays || 0);
  const changedAtRaw = row.password_changed_at || row.created_at;
  const changedAtMs = changedAtRaw ? new Date(String(changedAtRaw)).getTime() : Date.now();
  const isExpired = pwdDays > 0 && Number.isFinite(changedAtMs) && Date.now() - changedAtMs > pwdDays * 86_400_000;

  const payload: AuthenticatedSession = {
    sessionId,
    user,
    mustChangePassword: Boolean(row.must_change_password) || isExpired,
    expiresAt,
  };

  // Re-warm Redis cache & touch last_active_time / sliding expiration
  const remainingSec = Math.max(60, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));
  if (redis) {
    redis.set(`${REDIS_SESSION_PREFIX}${sessionId}`, JSON.stringify(payload), 'EX', remainingSec).catch(() => {});
  }
  if (shouldSlide) {
    pgQuery(
      'UPDATE active_sessions SET expires_at = $2::timestamptz, last_active_time = NOW() WHERE id = $1',
      [sessionId, expiresAt]
    ).catch(() => {});
  } else {
    pgQuery('UPDATE active_sessions SET last_active_time = NOW() WHERE id = $1', [sessionId]).catch(() => {});
  }

  return payload;
}

export async function revokeRedisSession(sessionId: string): Promise<void> {
  const redis = getRedisClient();
  if (!redis) return;
  try {
    await redis.del(`${REDIS_SESSION_PREFIX}${sessionId}`);
  } catch (err) {
    console.warn('[SUOXI Auth] Redis revoke warning:', err instanceof Error ? err.message : err);
  }
}

export async function revokeAllRedisSessionsExcept(keepSessionId?: string): Promise<number> {
  const redis = getRedisClient();
  if (!redis) return 0;
  let deleted = 0;
  try {
    let cursor = '0';
    const keepKey = keepSessionId ? `${REDIS_SESSION_PREFIX}${keepSessionId}` : '';
    do {
      const [nextCursor, keys] = await redis.scan(cursor, 'MATCH', `${REDIS_SESSION_PREFIX}*`, 'COUNT', 100);
      cursor = nextCursor;
      const toDelete = keepKey ? keys.filter((k) => k !== keepKey) : keys;
      if (toDelete.length > 0) {
        deleted += await redis.del(...toDelete);
      }
    } while (cursor !== '0');
  } catch (err) {
    console.warn('[SUOXI Auth] Redis bulk revoke warning:', err instanceof Error ? err.message : err);
  }
  return deleted;
}

export async function logoutSession(req: Request, res: Response, actor?: User): Promise<void> {
  const sessionId = getSessionIdFromRequest(req);
  const ipAddress = extractClientIp(req.headers, req.ip || '127.0.0.1');
  const deviceInfo = String(req.headers['user-agent'] || 'Web Browser').slice(0, 180);

  if (sessionId) {
    await revokeRedisSession(sessionId);
    if (isPostgresConfigured()) {
      await pgQuery('UPDATE active_sessions SET revoked_at = NOW() WHERE id = $1', [sessionId]);
    }
  }

  clearSessionCookie(res, req);

  if (actor && isPostgresConfigured()) {
    await pgLogSecurityEvent(actor, 'LOGOUT', `User ${actor.email} signed out cleanly`, 'success', ipAddress, deviceInfo);
  }
}

export async function changeOwnPassword(params: {
  user: User;
  sessionId?: string;
  currentPassword: string;
  newPassword: string;
  ipAddress: string;
  deviceInfo: string;
}): Promise<void> {
  await ensureUsersPasswordChangedAtColumn();
  if (params.newPassword === params.currentPassword) {
    const err = new Error('New password must be different from your current or default password') as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = 400;
    err.code = 'WEAK_PASSWORD';
    throw err;
  }

  const securityPolicy = await getSecurityPolicySnapshot();
  const minLen = Math.max(6, Number(securityPolicy.minPasswordLength || 8));

  if (params.newPassword.length < minLen) {
    const err = new Error(`New password must be at least ${minLen} characters long`) as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = 400;
    err.code = 'WEAK_PASSWORD';
    throw err;
  }

  if (securityPolicy.requireSpecialCharacter && !/[^A-Za-z0-9]/.test(params.newPassword)) {
    const err = new Error('New password must contain at least one special character (e.g., !@#$%^&*)') as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = 400;
    err.code = 'WEAK_PASSWORD';
    throw err;
  }

  const userRes = await pgQuery<{ password_hash: string | null }>(
    'SELECT password_hash FROM users WHERE id = $1',
    [params.user.id]
  );
  if (userRes.rowCount === 0) {
    const err = new Error('User not found') as Error & { statusCode?: number; code?: string };
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  const storedHash = userRes.rows[0].password_hash || '';
  const ok = storedHash ? await argon2.verify(storedHash, params.currentPassword) : false;
  if (!ok) {
    const err = new Error('Current password is incorrect') as Error & { statusCode?: number; code?: string };
    err.statusCode = 401;
    err.code = 'INVALID_CREDENTIALS';
    throw err;
  }

  const newHash = await argon2.hash(params.newPassword, { type: argon2.argon2id });
  await pgQuery(
    'UPDATE users SET password_hash = $2, must_change_password = FALSE, password_changed_at = NOW(), updated_at = NOW() WHERE id = $1',
    [params.user.id, newHash]
  );

  if (params.sessionId) {
    const redis = getRedisClient();
    if (redis) {
      try {
        const raw = await redis.get(`${REDIS_SESSION_PREFIX}${params.sessionId}`);
        if (raw) {
          const parsed = JSON.parse(raw) as AuthenticatedSession;
          const remainingSec = Math.max(
            60,
            Math.floor((new Date(parsed.expiresAt).getTime() - Date.now()) / 1000)
          );
          await redis.set(
            `${REDIS_SESSION_PREFIX}${params.sessionId}`,
            JSON.stringify({ ...parsed, mustChangePassword: false }),
            'EX',
            remainingSec
          );
        }
      } catch {
        // Non-fatal: PG fallback also resolves must_change_password = FALSE
      }
    }
  }

  await pgLogSecurityEvent(
    params.user,
    'PASSWORD_RESET',
    `User ${params.user.email} updated their own password`,
    'success',
    params.ipAddress,
    params.deviceInfo
  );
  await pgLogAuditEvent(
    params.user,
    'PASSWORD_CHANGED',
    'user',
    params.user.id,
    `Staff password updated by ${params.user.name}`,
    params.ipAddress
  );
}
