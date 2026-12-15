/**
 * SUOXI Skin Care & Aesthetic Center CRM
 * Manager OTP Clearance Service for POS Discounts Exceeding Cashier Threshold
 */

import crypto from 'node:crypto';
import type { User } from '../../src/types/index.ts';
import { getRedisClient } from '../cache/redisClient.ts';
import { pgQuery } from '../db/pgPool.ts';
import { pgLogAuditEvent } from '../repositories/pgHelpers.ts';
import {
  dispatchPgSms,
  getPgClinicNameForSms,
  getPgSmsGatewayConfig,
  hasLiveMramApiKey,
  normalizeBdSmsPhone,
} from './smsDispatchService.ts';
import { maskPhoneNumber } from '../utils/policyHelpers.ts';

const REDIS_DISCOUNT_OTP_PREFIX = 'suoxi:disc_otp:';
const REDIS_DISCOUNT_AUTH_PREFIX = 'suoxi:disc_auth:';
const OTP_TTL_MINUTES = 5;
const AUTH_TOKEN_TTL_MINUTES = 10;
const MAX_OTP_ATTEMPTS = 5;

export interface DiscountApproverSummary {
  id: string;
  name: string;
  role: string;
  branchId: string;
  branchName: string;
  maskedPhone: string;
  hasPhone: boolean;
}

interface StoredDiscountOtpChallenge {
  challengeId: string;
  requestedByUserId: string;
  requestedByName: string;
  approverUserId: string;
  approverName: string;
  approverRole: string;
  authorizedDiscountPercent: number;
  authorizedDiscountBDT: number;
  otpHash: string;
  attempts: number;
  expiresAt: number;
}

interface StoredDiscountApprovalToken {
  approvalToken: string;
  requestedByUserId: string;
  approverUserId: string;
  approverName: string;
  approverRole: string;
  authorizedDiscountPercent: number;
  authorizedDiscountBDT: number;
  expiresAt: number;
}

const memoryOtpChallenges = new Map<string, StoredDiscountOtpChallenge>();
const memoryApprovalTokens = new Map<string, StoredDiscountApprovalToken>();

function pruneExpiredMemoryEntries(): void {
  const now = Date.now();
  for (const [k, v] of memoryOtpChallenges.entries()) {
    if (v.expiresAt <= now) memoryOtpChallenges.delete(k);
  }
  for (const [k, v] of memoryApprovalTokens.entries()) {
    if (v.expiresAt <= now) memoryApprovalTokens.delete(k);
  }
}

function hashOtp(otp: string): string {
  return crypto.createHash('sha256').update(otp).digest('hex');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function canUserApproveDiscount(role: string, permissions?: unknown): boolean {
  const r = String(role || '').toLowerCase();
  if (r === 'super_admin' || r === 'admin_manager') return true;
  if (!Array.isArray(permissions)) return false;
  const perms = permissions.map((p) => String(p));
  return (
    perms.includes('*') ||
    perms.includes('billing:discount_unlimited') ||
    perms.includes('refunds:approve') ||
    perms.includes('refunds:*') ||
    perms.includes('settings:update') ||
    perms.includes('settings:*')
  );
}

async function saveOtpChallenge(challenge: StoredDiscountOtpChallenge): Promise<void> {
  pruneExpiredMemoryEntries();
  const ttlSeconds = Math.max(30, Math.ceil((challenge.expiresAt - Date.now()) / 1000));
  const redis = getRedisClient();
  if (redis) {
    try {
      await redis.set(`${REDIS_DISCOUNT_OTP_PREFIX}${challenge.challengeId}`, JSON.stringify(challenge), 'EX', ttlSeconds);
      return;
    } catch {
      // Fallback to in-memory map
    }
  }
  memoryOtpChallenges.set(challenge.challengeId, challenge);
}

async function loadOtpChallenge(challengeId: string): Promise<StoredDiscountOtpChallenge | null> {
  const redis = getRedisClient();
  if (redis) {
    try {
      const raw = await redis.get(`${REDIS_DISCOUNT_OTP_PREFIX}${challengeId}`);
      if (raw) return JSON.parse(raw) as StoredDiscountOtpChallenge;
    } catch {
      // Fallback
    }
  }
  return memoryOtpChallenges.get(challengeId) || null;
}

async function deleteOtpChallenge(challengeId: string): Promise<void> {
  memoryOtpChallenges.delete(challengeId);
  const redis = getRedisClient();
  if (redis) {
    try {
      await redis.del(`${REDIS_DISCOUNT_OTP_PREFIX}${challengeId}`);
    } catch {
      // ignore
    }
  }
}

async function saveApprovalToken(record: StoredDiscountApprovalToken): Promise<void> {
  pruneExpiredMemoryEntries();
  const ttlSeconds = Math.max(30, Math.ceil((record.expiresAt - Date.now()) / 1000));
  const redis = getRedisClient();
  if (redis) {
    try {
      await redis.set(`${REDIS_DISCOUNT_AUTH_PREFIX}${record.approvalToken}`, JSON.stringify(record), 'EX', ttlSeconds);
      return;
    } catch {
      // Fallback
    }
  }
  memoryApprovalTokens.set(record.approvalToken, record);
}

async function loadApprovalToken(approvalToken: string): Promise<StoredDiscountApprovalToken | null> {
  const redis = getRedisClient();
  if (redis) {
    try {
      const raw = await redis.get(`${REDIS_DISCOUNT_AUTH_PREFIX}${approvalToken}`);
      if (raw) return JSON.parse(raw) as StoredDiscountApprovalToken;
    } catch {
      // Fallback
    }
  }
  return memoryApprovalTokens.get(approvalToken) || null;
}

async function deleteApprovalToken(approvalToken: string): Promise<void> {
  memoryApprovalTokens.delete(approvalToken);
  const redis = getRedisClient();
  if (redis) {
    try {
      await redis.del(`${REDIS_DISCOUNT_AUTH_PREFIX}${approvalToken}`);
    } catch {
      // ignore
    }
  }
}

export async function listPgDiscountApprovers(preferredBranchId?: string): Promise<DiscountApproverSummary[]> {
  const res = await pgQuery<{
    id: string;
    name: string;
    role: string;
    phone: string | null;
    branch_id: string | null;
    branch_name: string | null;
    permissions: unknown;
  }>(
    `
    SELECT id, name, role, phone, branch_id, branch_name, permissions
    FROM users
    WHERE status = 'active'
    ORDER BY
      CASE WHEN role = 'admin_manager' THEN 1 WHEN role = 'super_admin' THEN 2 ELSE 3 END,
      name ASC
    `
  );

  const list = res.rows
    .filter((row) => canUserApproveDiscount(row.role, row.permissions))
    .map((row) => {
      const phoneCheck = normalizeBdSmsPhone(row.phone || '');
      return {
        id: String(row.id),
        name: String(row.name),
        role: String(row.role),
        branchId: String(row.branch_id || ''),
        branchName: String(row.branch_name || ''),
        maskedPhone: phoneCheck.valid ? maskPhoneNumber(phoneCheck.normalizedPhone) : 'No phone configured',
        hasPhone: phoneCheck.valid,
      };
    });

  if (preferredBranchId) {
    list.sort((a, b) => {
      const aMatch = a.branchId === preferredBranchId ? 0 : 1;
      const bMatch = b.branchId === preferredBranchId ? 0 : 1;
      return aMatch - bMatch;
    });
  }

  return list;
}

export async function requestDiscountOtpChallenge(params: {
  actor: User;
  approverUserId: string;
  discountPercent: number;
  discountBDT: number;
  patientName?: string;
  ipAddress: string;
}): Promise<{
  challengeId: string;
  approverId: string;
  approverName: string;
  maskedPhone: string;
  expiresInMinutes: number;
  smsDispatched: boolean;
  previewOtp?: string;
}> {
  const { actor, approverUserId, discountPercent, discountBDT, patientName, ipAddress } = params;

  const userRes = await pgQuery<{
    id: string;
    name: string;
    role: string;
    phone: string | null;
    branch_id: string | null;
    permissions: unknown;
    status: string;
  }>(
    `SELECT id, name, role, phone, branch_id, permissions, status FROM users WHERE id = $1 LIMIT 1`,
    [approverUserId]
  );

  if (userRes.rowCount === 0 || userRes.rows[0].status !== 'active') {
    const err = new Error('Selected Manager / Approver account was not found or is inactive.') as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = 404;
    err.code = 'APPROVER_NOT_FOUND';
    throw err;
  }

  const approver = userRes.rows[0];
  if (!canUserApproveDiscount(approver.role, approver.permissions)) {
    const err = new Error('Selected staff member does not have Manager Discount Approval authority.') as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = 403;
    err.code = 'FORBIDDEN';
    throw err;
  }

  const phoneCheck = normalizeBdSmsPhone(approver.phone || '');
  if (!phoneCheck.valid) {
    const err = new Error(
      `Approver ${approver.name} does not have a valid Bangladesh mobile number on their profile.`
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = 400;
    err.code = 'APPROVER_PHONE_REQUIRED';
    throw err;
  }

  const otpCode = String(crypto.randomInt(100000, 999999));
  const challengeId = `dotp-${Date.now()}-${crypto.randomBytes(10).toString('hex')}`;
  const expiresAt = Date.now() + OTP_TTL_MINUTES * 60_000;

  await saveOtpChallenge({
    challengeId,
    requestedByUserId: actor.id,
    requestedByName: actor.name,
    approverUserId: approver.id,
    approverName: approver.name,
    approverRole: approver.role,
    authorizedDiscountPercent: Number(discountPercent.toFixed(2)),
    authorizedDiscountBDT: Number(discountBDT.toFixed(2)),
    otpHash: hashOtp(otpCode),
    attempts: 0,
    expiresAt,
  });

  const [smsCfg, clinicName] = await Promise.all([
    getPgSmsGatewayConfig({ revealSecrets: true }),
    getPgClinicNameForSms(),
  ]);
  const hasRealGatewayKey = hasLiveMramApiKey(smsCfg.apiKey);
  const isProduction = process.env.NODE_ENV === 'production';

  const patientSuffix = patientName ? ` for ${patientName.trim().slice(0, 40)}` : '';
  const messageContent = `${clinicName} Discount Approval OTP: ${otpCode}. ${actor.name} requested ${discountPercent.toFixed(
    1
  )}% (BDT ${Math.round(discountBDT)})${patientSuffix}. Valid ${OTP_TTL_MINUTES} mins.`;
  const logMessageContent = `${clinicName} Discount Approval OTP: ******. ${actor.name} requested ${discountPercent.toFixed(
    1
  )}% (BDT ${Math.round(discountBDT)})${patientSuffix}. Valid ${OTP_TTL_MINUTES} mins.`;

  let smsDispatched = false;
  let dispatchShootId = `disc-preview-${challengeId.slice(-8)}`;

  if (hasRealGatewayKey || isProduction) {
    const smsRes = await dispatchPgSms(
      {
        recipientPhone: phoneCheck.normalizedPhone,
        recipientName: approver.name,
        messageContent,
        logMessageContent,
        messageType: /[^\x00-\x7F]/.test(messageContent) ? 'unicode' : 'text',
        label: 'transactional',
        triggerEvent: 'discount_approval_otp',
        requireLiveGateway: isProduction,
      },
      actor,
      ipAddress
    );

    if (!smsRes.body.success) {
      await deleteOtpChallenge(challengeId);
      const detail = [smsRes.body.errorTitle, smsRes.body.errorMessage, smsRes.body.fixInstruction]
        .filter(Boolean)
        .join(' — ');
      const err = new Error(
        `Could not send Manager OTP SMS (${smsRes.body.errorCode || 'GATEWAY_ERROR'}): ${detail}`
      ) as Error & { statusCode?: number; code?: string };
      err.statusCode = 502;
      err.code = 'OTP_DELIVERY_FAILED';
      throw err;
    }

    smsDispatched = true;
    if (smsRes.body.shootId) dispatchShootId = smsRes.body.shootId;
  }

  const notifId = `notif-disc-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  await pgQuery(
    `
    INSERT INTO notifications (
      id, branch_id, channel, recipient, subject, body, status, provider_message_id, sent_at, scheduled_for
    )
    VALUES ($1, $2, 'sms', $3, $4, $5, 'sent', $6, NOW(), NOW())
    `,
    [
      notifId,
      approver.branch_id || actor.branchId || null,
      phoneCheck.normalizedPhone,
      'Manager Discount Approval OTP',
      logMessageContent,
      dispatchShootId,
    ]
  ).catch(() => undefined);

  await pgLogAuditEvent(
    actor,
    'DISCOUNT_OTP_REQUESTED',
    'billing',
    challengeId,
    `Requested ${discountPercent.toFixed(1)}% (BDT ${Math.round(discountBDT)}) discount OTP from ${approver.name}`,
    ipAddress
  );

  return {
    challengeId,
    approverId: approver.id,
    approverName: approver.name,
    maskedPhone: maskPhoneNumber(phoneCheck.normalizedPhone),
    expiresInMinutes: OTP_TTL_MINUTES,
    smsDispatched,
    ...(!hasRealGatewayKey && !isProduction ? { previewOtp: otpCode } : {}),
  };
}

export async function verifyDiscountOtpChallenge(params: {
  actor: User;
  challengeId: string;
  otpCode: string;
  ipAddress: string;
}): Promise<{
  approved: true;
  approvalToken: string;
  approverId: string;
  approverName: string;
  authorizedDiscountPercent: number;
  authorizedDiscountBDT: number;
  expiresAt: string;
}> {
  const challenge = await loadOtpChallenge(params.challengeId);
  if (!challenge || challenge.expiresAt <= Date.now()) {
    if (challenge) await deleteOtpChallenge(params.challengeId);
    const err = new Error('Discount OTP expired or invalid. Please request a new OTP.') as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = 401;
    err.code = 'OTP_EXPIRED';
    throw err;
  }

  if (challenge.requestedByUserId !== params.actor.id) {
    const err = new Error('This discount OTP challenge belongs to a different cashier session.') as Error & {
      statusCode?: number;
      code?: string;
    };
    err.statusCode = 403;
    err.code = 'FORBIDDEN';
    throw err;
  }

  if (challenge.attempts >= MAX_OTP_ATTEMPTS) {
    await deleteOtpChallenge(params.challengeId);
    const err = new Error('Too many incorrect OTP attempts. Please request a fresh Manager OTP.') as Error & {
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
    await saveOtpChallenge(challenge);
    const remaining = Math.max(0, MAX_OTP_ATTEMPTS - challenge.attempts);
    const err = new Error(
      remaining > 0
        ? `Incorrect 6-digit Manager OTP (${remaining} attempt${remaining === 1 ? '' : 's'} remaining).`
        : 'Too many incorrect OTP attempts. Please request a fresh Manager OTP.'
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = remaining > 0 ? 401 : 429;
    err.code = remaining > 0 ? 'INVALID_OTP' : 'TOO_MANY_REQUESTS';
    if (remaining === 0) await deleteOtpChallenge(params.challengeId);
    throw err;
  }

  await deleteOtpChallenge(params.challengeId);

  const approvalToken = `dauth-${crypto.randomBytes(16).toString('hex')}`;
  const expiresAtMs = Date.now() + AUTH_TOKEN_TTL_MINUTES * 60_000;
  await saveApprovalToken({
    approvalToken,
    requestedByUserId: params.actor.id,
    approverUserId: challenge.approverUserId,
    approverName: challenge.approverName,
    approverRole: challenge.approverRole,
    authorizedDiscountPercent: challenge.authorizedDiscountPercent,
    authorizedDiscountBDT: challenge.authorizedDiscountBDT,
    expiresAt: expiresAtMs,
  });

  await pgLogAuditEvent(
    params.actor,
    'DISCOUNT_OTP_VERIFIED',
    'billing',
    approvalToken,
    `Manager OTP verified by ${challenge.approverName} for up to ${challenge.authorizedDiscountPercent}% (BDT ${challenge.authorizedDiscountBDT})`,
    params.ipAddress
  );

  return {
    approved: true,
    approvalToken,
    approverId: challenge.approverUserId,
    approverName: challenge.approverName,
    authorizedDiscountPercent: challenge.authorizedDiscountPercent,
    authorizedDiscountBDT: challenge.authorizedDiscountBDT,
    expiresAt: new Date(expiresAtMs).toISOString(),
  };
}

export async function consumeDiscountApprovalToken(params: {
  approvalToken?: string;
  actor: User;
  requestedDiscountPercent: number;
  requestedDiscountBDT: number;
}): Promise<
  | { valid: true; approverId: string; approverName: string; approverRole: string }
  | { valid: false; reason: string }
> {
  const token = String(params.approvalToken || '').trim();
  if (!token) {
    return { valid: false, reason: 'Manager OTP clearance is required for this discount.' };
  }

  const record = await loadApprovalToken(token);
  if (!record || record.expiresAt <= Date.now()) {
    if (record) await deleteApprovalToken(token);
    return { valid: false, reason: 'Manager OTP approval expired. Please verify a fresh OTP.' };
  }

  if (record.requestedByUserId !== params.actor.id) {
    return { valid: false, reason: 'Discount approval token does not match the current cashier session.' };
  }

  if (
    params.requestedDiscountPercent > record.authorizedDiscountPercent + 0.05 ||
    params.requestedDiscountBDT > record.authorizedDiscountBDT + 1
  ) {
    return {
      valid: false,
      reason: `Discount exceeds the OTP-authorized limit (${record.authorizedDiscountPercent}% / BDT ${record.authorizedDiscountBDT}). Please request a new OTP.`,
    };
  }

  await deleteApprovalToken(token);
  return {
    valid: true,
    approverId: record.approverUserId,
    approverName: record.approverName,
    approverRole: record.approverRole,
  };
}
