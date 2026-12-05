/**
 * SUOXI Skin Care & Aesthetic Center CRM
 * Standalone PostgreSQL SMS Gateway Service (msg.mram.com.bd)
 *
 * Designed with zero dependency on productionAuth.ts so both HTTP routes,
 * 2FA login verification, and the background notification worker can share
 * real-time SMS gateway dispatch without circular imports.
 */

import crypto from 'node:crypto';
import type { SmsGatewayConfig, SmsLogRecord, SmsTemplate, User } from '../../src/types/index.ts';
import { decryptSecret, encryptSecret, maskSecret } from '../config/securityConfig.ts';
import { pgQuery } from '../db/pgPool.ts';
import { pgLogAuditEvent, toIsoString, toNumber } from '../repositories/pgHelpers.ts';

export const DEFAULT_MRAM_SMS_API_URL = 'https://msg.mram.com.bd/smsapi';

export const DEFAULT_SMS_CONFIG: SmsGatewayConfig = {
  provider: 'msg_mram',
  apiUrl: DEFAULT_MRAM_SMS_API_URL,
  apiKey: process.env.SMS_GATEWAY_API_KEY || '',
  senderId: process.env.SMS_SENDER_ID || 'SUOXI',
  defaultType: 'text',
  defaultLabel: 'transactional',
  isActive: Boolean(process.env.SMS_GATEWAY_API_KEY),
  balanceBDT: 0,
  balanceCredits: 0,
  lastCheckedAt: new Date().toISOString(),
  autoSendOnBooking: true,
  autoSendOnPayment: true,
  autoSendOnPrescription: true,
  autoSendReminder24h: true,
};

export const MRAM_ERROR_CODES: Record<string, { title: string; desc: string; fix: string }> = {
  '1002': {
    title: 'Sender Id / Masking Not Found',
    desc: 'The approved Sender ID/Masking was not found in your msg.mram.com.bd account.',
    fix: 'Enter an approved Masking/Sender ID (e.g. 88096...) in SMS Gateway settings.',
  },
  '1003': {
    title: 'API Not Found / Invalid Key',
    desc: 'The API Key provided was missing, invalid, or deactivated by msg.mram.com.bd.',
    fix: 'Verify and update your live API key from your msg.mram.com.bd Developer portal.',
  },
  '1004': {
    title: 'SPAM Detected',
    desc: 'Message content was flagged by the telecommunication spam filter.',
    fix: 'Modify the message text to avoid spam-sensitive keywords.',
  },
  '1007': {
    title: 'Balance Insufficient',
    desc: 'Your msg.mram.com.bd SMS wallet does not have enough credits.',
    fix: 'Recharge your SMS credits at msg.mram.com.bd and retry.',
  },
  '1008': {
    title: 'Message is empty',
    desc: 'The message body was empty.',
    fix: 'Ensure message content is provided before dispatching.',
  },
  '1009': {
    title: 'Message Type Not Set',
    desc: 'Message type must be text or unicode.',
    fix: 'Set type to "text" for English or "unicode" for Bangla.',
  },
  '1010': {
    title: 'Invalid User & Password',
    desc: 'Authentication credentials rejected by SMS gateway.',
    fix: 'Verify your msg.mram.com.bd account credentials.',
  },
  '1012': {
    title: 'Invalid Mobile Number',
    desc: 'Recipient must be a valid Bangladesh mobile number (8801XXXXXXXXX).',
    fix: 'Update the recipient mobile number to 01XXXXXXXXX or +8801XXXXXXXXX format.',
  },
  '1014': {
    title: 'No matching template',
    desc: 'Strict DLT/BTRC template matching failed.',
    fix: 'Ensure template variables are replaced with real content.',
  },
  '1015': {
    title: 'SMS Content Validation Fails',
    desc: 'Content validation failed on carrier gateway.',
    fix: 'Avoid unsupported special characters or ensure proper encoding.',
  },
  '1016': {
    title: 'IP Address Not Whitelisted',
    desc: 'Your VPS outgoing IP address is blocked by msg.mram.com.bd security policy.',
    fix: 'Whitelist this VPS IP address inside msg.mram.com.bd API Settings: ',
  },
  '1019': {
    title: 'SMS Purpose Missing',
    desc: 'SMS label (transactional/promotional) was omitted.',
    fix: 'Select label=transactional or label=promotional.',
  },
};

export const SYSTEM_SMS_WORKER_ACTOR: User = {
  id: 'usr-system-worker',
  name: 'System Notification Worker',
  email: 'system@suoxiclinic.com',
  role: 'super_admin',
  phone: '+8801700000000',
  branchId: '',
  branchName: 'System',
  status: 'active',
};

export function encryptSmsFieldValue(raw: string): string {
  if (!raw) return '';
  if (raw.startsWith('enc:v1:')) return raw;
  return `enc:v1:${encryptSecret(raw)}`;
}

export function decryptSmsFieldValue(stored: string): string {
  if (!stored) return '';
  if (!stored.startsWith('enc:v1:')) return stored;
  try {
    return decryptSecret(stored.slice('enc:v1:'.length));
  } catch {
    return '';
  }
}

export function isSmsMaskedPlaceholder(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  return value.includes('••••') || value.includes('****');
}

export function hasLiveMramApiKey(apiKey?: string | null): boolean {
  const trimmed = String(apiKey || '').trim();
  return Boolean(trimmed.length > 0 && !trimmed.startsWith('mram_live_sec_'));
}

export function resolveSafeMramApiUrl(rawUrl?: string | null): string {
  const candidate = String(rawUrl || '').trim();
  if (!candidate) return DEFAULT_MRAM_SMS_API_URL;
  try {
    const parsed = new URL(candidate);
    if (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'msg.mram.com.bd' || parsed.hostname.endsWith('.mram.com.bd'))
    ) {
      return `${parsed.origin}${parsed.pathname}`;
    }
  } catch {
    // Fall back to canonical HTTPS endpoint
  }
  return DEFAULT_MRAM_SMS_API_URL;
}

export function normalizeBdSmsPhone(rawPhone: string): {
  valid: boolean;
  cleanPhone: string;
  bdContacts: string;
  normalizedPhone: string;
} {
  const cleanPhone = String(rawPhone || '').replace(/[\s-]/g, '').trim();
  const valid = /^(\+?8801[3-9]\d{8}|01[3-9]\d{8})$/.test(cleanPhone);
  if (!valid) {
    return { valid: false, cleanPhone, bdContacts: '', normalizedPhone: cleanPhone };
  }
  const bdContacts = cleanPhone.replace(/^\+/, '').replace(/^01/, '8801');
  const normalizedPhone = cleanPhone.startsWith('+')
    ? cleanPhone
    : `+88${cleanPhone.replace(/^88/, '')}`;
  return { valid: true, cleanPhone, bdContacts, normalizedPhone };
}

export function calculateSmsDetails(message: string, type: 'text' | 'unicode') {
  const charsCount = message.length;
  const singleLimit = type === 'unicode' ? 70 : 160;
  const multiLimit = type === 'unicode' ? 67 : 153;
  const smsCount = charsCount <= singleLimit ? 1 : Math.ceil(charsCount / multiLimit);
  const costBDT = Number((smsCount * 0.35).toFixed(2));
  return { charsCount, smsCount, costBDT };
}

export function mapSmsLogRow(row: Record<string, unknown>): SmsLogRecord {
  return {
    id: String(row.id),
    recipientPhone: String(row.recipient_phone),
    recipientName: row.recipient_name ? String(row.recipient_name) : undefined,
    messageContent: String(row.message_content),
    messageType: (row.message_type as 'text' | 'unicode') || 'unicode',
    label: (row.label as 'transactional' | 'promotional') || 'transactional',
    senderId: String(row.sender_id || 'SUOXI'),
    shootId: row.shoot_id ? String(row.shoot_id) : undefined,
    status: (row.status as SmsLogRecord['status']) || 'sent',
    errorCode: row.error_code ? String(row.error_code) : undefined,
    errorMessage: row.error_message ? String(row.error_message) : undefined,
    charsCount: toNumber(row.chars_count),
    smsCount: toNumber(row.sms_count, 1),
    costBDT: toNumber(row.cost_bdt),
    sentAt: toIsoString(row.sent_at),
    triggerEvent: row.trigger_event ? String(row.trigger_event) : undefined,
  };
}

let cachedServerIp: string | null = null;
async function resolveOutgoingIpBestEffort(): Promise<string> {
  if (cachedServerIp) return cachedServerIp;
  try {
    const res = await fetch('https://api.ipify.org?format=json', {
      signal: AbortSignal.timeout(2500),
    });
    if (res.ok) {
      const data = (await res.json()) as { ip?: string };
      if (data?.ip) {
        cachedServerIp = data.ip;
        return cachedServerIp;
      }
    }
  } catch {
    // ignore
  }
  return 'VPS Server IP';
}

async function getSettingValue<T extends object>(key: string, defaults: T): Promise<T> {
  const res = await pgQuery<{ value: unknown }>(
    'SELECT value FROM clinic_settings WHERE setting_key = $1',
    [key]
  );
  if (res.rowCount === 0 || !res.rows[0]?.value || typeof res.rows[0].value !== 'object') {
    return { ...defaults };
  }
  return { ...defaults, ...(res.rows[0].value as Partial<T>) };
}

async function upsertSettingValue<T extends object>(
  key: string,
  defaults: T,
  patch: Partial<T>,
  actor: User
): Promise<T> {
  const current = await getSettingValue<T>(key, defaults);
  const merged = { ...current, ...patch };
  await pgQuery(
    `
    INSERT INTO clinic_settings (setting_key, value, updated_by, updated_at)
    VALUES ($1, $2::jsonb, $3, NOW())
    ON CONFLICT (setting_key)
    DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()
    `,
    [key, JSON.stringify(merged), actor.name]
  );
  return merged;
}

export async function getPgSmsGatewayConfig(options?: { revealSecrets?: boolean }): Promise<SmsGatewayConfig> {
  const raw = await getSettingValue('sms_gateway', DEFAULT_SMS_CONFIG);
  const decrypted = decryptSmsFieldValue(raw.apiKey || '');
  return {
    ...raw,
    apiUrl: resolveSafeMramApiUrl(raw.apiUrl),
    apiKey: options?.revealSecrets ? decrypted : maskSecret(decrypted),
  };
}

export const DEFAULT_LOGIN_OTP_TEMPLATE_CONTENT =
  '{{clinic_name}} Login OTP: {{otp_code}}. Valid for {{expires_in_minutes}} minutes. Do not share.';

const OTP_PLACEHOLDER_REGEX = /\{\{\s*(?:otp_code|otp|otpCode|code)\s*\}\}/i;

export function hasOtpPlaceholder(content: string): boolean {
  return OTP_PLACEHOLDER_REGEX.test(String(content || ''));
}

function interpolateOtpTemplate(
  rawTemplate: string,
  values: { otpValue: string; expiresInMinutes: number; staffName: string; clinicName: string }
): string {
  const replaceMap: Record<string, string> = {
    otp_code: values.otpValue,
    otp: values.otpValue,
    otpcode: values.otpValue,
    code: values.otpValue,
    expires_in_minutes: String(values.expiresInMinutes),
    expiry_minutes: String(values.expiresInMinutes),
    valid_minutes: String(values.expiresInMinutes),
    expiresinminutes: String(values.expiresInMinutes),
    expiry: String(values.expiresInMinutes),
    staff_name: values.staffName,
    staffname: values.staffName,
    user_name: values.staffName,
    username: values.staffName,
    name: values.staffName,
    clinic_name: values.clinicName,
    clinicname: values.clinicName,
  };

  return rawTemplate.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key: string) => {
    const normalized = key.toLowerCase();
    return Object.prototype.hasOwnProperty.call(replaceMap, normalized)
      ? replaceMap[normalized]
      : match;
  });
}

export function renderLoginOtpSms(
  template: Partial<SmsTemplate> | null | undefined,
  vars: {
    otpCode: string;
    expiresInMinutes: number;
    staffName?: string;
    clinicName?: string;
  }
): {
  messageContent: string;
  logMessageContent: string;
  messageType: 'text' | 'unicode';
  label: 'transactional' | 'promotional';
  templateId: string;
  templateName: string;
} {
  const rawContent =
    typeof template?.content === 'string' && template.content.trim()
      ? template.content.trim()
      : DEFAULT_LOGIN_OTP_TEMPLATE_CONTENT;

  const staffName = (vars.staffName || 'Staff Member').trim();
  const clinicName = (vars.clinicName || 'SUOXI Clinic').trim();
  const containsOtpToken = hasOtpPlaceholder(rawContent);

  let messageContent = interpolateOtpTemplate(rawContent, {
    otpValue: vars.otpCode,
    expiresInMinutes: vars.expiresInMinutes,
    staffName,
    clinicName,
  });
  let logMessageContent = interpolateOtpTemplate(rawContent, {
    otpValue: '******',
    expiresInMinutes: vars.expiresInMinutes,
    staffName,
    clinicName,
  });

  if (!containsOtpToken) {
    messageContent = `${messageContent} OTP: ${vars.otpCode}`.trim();
    logMessageContent = `${logMessageContent} OTP: ******`.trim();
  }

  const hasNonAscii = /[^\x00-\x7F]/.test(messageContent);
  const messageType: 'text' | 'unicode' =
    template?.type === 'unicode' || hasNonAscii ? 'unicode' : 'text';
  const label: 'transactional' | 'promotional' =
    template?.label === 'promotional' ? 'promotional' : 'transactional';

  return {
    messageContent,
    logMessageContent,
    messageType,
    label,
    templateId: template?.id || 'tmpl-sms-login-otp',
    templateName: template?.name || 'Staff 2FA Login OTP',
  };
}

export async function getActivePgLoginOtpSmsTemplate(): Promise<SmsTemplate | null> {
  try {
    const res = await pgQuery<Record<string, unknown>>(
      `
      SELECT id, name, category, msg_type, label, content, variables, is_default, updated_at
      FROM sms_templates
      WHERE category = 'security'
      ORDER BY updated_at DESC
      LIMIT 1
      `
    );
    if (res.rowCount === 0) return null;
    const row = res.rows[0];
    return {
      id: String(row.id),
      name: String(row.name),
      category: 'security',
      type: (row.msg_type as 'text' | 'unicode') || 'text',
      label: (row.label as 'transactional' | 'promotional') || 'transactional',
      content: String(row.content),
      variables: Array.isArray(row.variables) ? (row.variables as string[]) : [],
      isDefault: Boolean(row.is_default),
      updatedAt: toIsoString(row.updated_at),
    };
  } catch {
    return null;
  }
}

export async function getPgClinicNameForSms(): Promise<string> {
  try {
    const res = await pgQuery<{ value: { clinicName?: string } }>(
      "SELECT value FROM clinic_settings WHERE setting_key = 'general' LIMIT 1"
    );
    const name = res.rows[0]?.value?.clinicName;
    if (typeof name === 'string' && name.trim()) {
      return name.trim();
    }
  } catch {
    // ignore and use safe default
  }
  return 'SUOXI Clinic';
}

export async function updatePgSmsGatewayConfig(
  patch: Partial<SmsGatewayConfig>,
  actor: User,
  ipAddress: string
): Promise<SmsGatewayConfig> {
  const existingRaw = await getSettingValue('sms_gateway', DEFAULT_SMS_CONFIG);
  const nextPatch: Partial<SmsGatewayConfig> = {
    ...patch,
    lastCheckedAt: new Date().toISOString(),
  };
  if (patch.apiUrl !== undefined) {
    nextPatch.apiUrl = resolveSafeMramApiUrl(patch.apiUrl);
  }
  if (patch.apiKey === undefined || patch.apiKey === '' || isSmsMaskedPlaceholder(patch.apiKey)) {
    nextPatch.apiKey = existingRaw.apiKey;
  } else {
    nextPatch.apiKey = encryptSmsFieldValue(patch.apiKey.trim());
  }
  const saved = await upsertSettingValue(
    'sms_gateway',
    DEFAULT_SMS_CONFIG,
    nextPatch,
    actor
  );
  await pgLogAuditEvent(
    actor,
    'INTEGRATION_SMS_UPDATED',
    'integration',
    'sms-config',
    `Updated SMS Gateway configuration (Sender ID: ${saved.senderId})`,
    ipAddress
  );
  const decrypted = decryptSmsFieldValue(saved.apiKey || '');
  return {
    ...saved,
    apiUrl: resolveSafeMramApiUrl(saved.apiUrl),
    apiKey: maskSecret(decrypted),
  };
}

export async function checkPgSmsBalance(actor: User) {
  let cfg = await getPgSmsGatewayConfig({ revealSecrets: true });
  try {
    if (hasLiveMramApiKey(cfg.apiKey)) {
      const response = await fetch(
        `https://msg.mram.com.bd/miscapi/${encodeURIComponent(cfg.apiKey.trim())}/getBalance`,
        { signal: AbortSignal.timeout(10000) }
      );
      if (response.ok) {
        const text = (await response.text()).trim();
        if (!MRAM_ERROR_CODES[text] && !/^10\d{2}$/.test(text)) {
          const numeric = parseFloat(text.replace(/[^0-9.]/g, ''));
          if (!Number.isNaN(numeric)) {
            cfg = await upsertSettingValue(
              'sms_gateway',
              DEFAULT_SMS_CONFIG,
              {
                balanceCredits: Math.round(numeric),
                balanceBDT: Number((numeric * 0.35).toFixed(2)),
                lastCheckedAt: new Date().toISOString(),
              },
              actor
            );
          }
        }
      }
    }
  } catch (err) {
    console.warn('[PG SMS Gateway] Live balance check warning:', err instanceof Error ? err.message : err);
  }

  return {
    balanceBDT: cfg.balanceBDT,
    balanceCredits: cfg.balanceCredits,
    lastCheckedAt: cfg.lastCheckedAt,
    provider: cfg.provider,
    senderId: cfg.senderId,
  };
}

export async function dispatchPgSms(
  input: {
    recipientPhone: string;
    messageContent: string;
    logMessageContent?: string;
    messageType?: 'text' | 'unicode';
    label?: 'transactional' | 'promotional';
    senderId?: string;
    recipientName?: string;
    triggerEvent?: string;
    requireLiveGateway?: boolean;
  },
  actor: User,
  ipAddress: string,
  serverIp?: string
) {
  const cfg = await getPgSmsGatewayConfig({ revealSecrets: true });
  const messageType = input.messageType || cfg.defaultType || 'text';
  const label = input.label || cfg.defaultLabel || 'transactional';
  const senderId = (input.senderId || cfg.senderId || 'SUOXI').trim();

  const phoneNorm = normalizeBdSmsPhone(input.recipientPhone);
  if (!phoneNorm.valid) {
    const err = new Error(
      'Invalid Number (Code 1012: Recipient must be a valid Bangladesh mobile number: 01XXXXXXXXX or +8801XXXXXXXXX)'
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = 400;
    err.code = '1012';
    throw err;
  }

  const { bdContacts, normalizedPhone } = phoneNorm;
  const { charsCount, smsCount, costBDT } = calculateSmsDetails(input.messageContent, messageType);
  const storedLogMessage = input.logMessageContent ?? input.messageContent;

  const hasRealKey = hasLiveMramApiKey(cfg.apiKey);
  if (!hasRealKey && input.requireLiveGateway) {
    const err = new Error(
      'SMS Gateway API key is not configured. Configure msg.mram.com.bd in Integration > SMS Gateway before enabling 2FA OTP.'
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = 400;
    err.code = 'SMS_GATEWAY_NOT_CONFIGURED';
    throw err;
  }

  if (hasRealKey && cfg.balanceCredits > 0 && cfg.balanceCredits < smsCount) {
    const err = new Error(
      'Balance Insufficient (Code 1007: Please recharge your msg.mram.com.bd account)'
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = 402;
    err.code = '1007';
    throw err;
  }

  const shootId = `MRAM-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 8)}-${crypto.randomInt(10000, 99999)}`;
  let gatewayResponse = 'SMS Submitted Successfully';
  let liveHttpOk = true;
  let liveHttpStatus = 200;

  if (hasRealKey) {
    try {
      const apiBaseUrl = resolveSafeMramApiUrl(cfg.apiUrl);
      const url = `${apiBaseUrl}?api_key=${encodeURIComponent(cfg.apiKey.trim())}&type=${encodeURIComponent(messageType)}&contacts=${encodeURIComponent(bdContacts)}&senderid=${encodeURIComponent(senderId)}&msg=${encodeURIComponent(input.messageContent)}&label=${encodeURIComponent(label)}`;
      const liveRes = await fetch(url, { signal: AbortSignal.timeout(15000) });
      liveHttpOk = liveRes.ok;
      liveHttpStatus = liveRes.status;
      gatewayResponse = (await liveRes.text()).trim();
    } catch (apiErr) {
      liveHttpOk = false;
      liveHttpStatus = 0;
      gatewayResponse = `Connection Error: ${apiErr instanceof Error ? apiErr.message : String(apiErr)}`;
    }
  }

  const matchedError = MRAM_ERROR_CODES[gatewayResponse];
  const isConnectionError = gatewayResponse.startsWith('Connection Error:');
  const isGenericMramCode = /^10\d{2}$/.test(gatewayResponse);
  const isUnexpectedFailure = hasRealKey && (!liveHttpOk || gatewayResponse.length === 0);
  const hasFailed = Boolean(matchedError || isConnectionError || isGenericMramCode || isUnexpectedFailure);

  const resolvedServerIp =
    serverIp && serverIp !== 'VPS Server IP'
      ? serverIp
      : gatewayResponse === '1016'
        ? await resolveOutgoingIpBestEffort()
        : serverIp || 'VPS Server IP';

  const logId = `sms-log-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;

  if (hasFailed) {
    const errorCode = matchedError
      ? gatewayResponse
      : isConnectionError
        ? 'GATEWAY_CONNECTION_ERROR'
        : isGenericMramCode
          ? gatewayResponse
          : `HTTP_${liveHttpStatus || 'ERR'}`;
    const errorTitle = matchedError
      ? matchedError.title
      : isConnectionError
        ? 'SMS Gateway Connection Error'
        : isGenericMramCode
          ? `Gateway Error ${gatewayResponse}`
          : 'SMS Gateway Rejected Request';
    const errorDesc = matchedError
      ? matchedError.desc
      : gatewayResponse || `HTTP ${liveHttpStatus} empty response from msg.mram.com.bd`;
    const fixInstruction = matchedError
      ? matchedError.fix + (gatewayResponse === '1016' ? resolvedServerIp : '')
      : isConnectionError
        ? 'Verify outbound HTTPS access to msg.mram.com.bd from your VPS.'
        : 'Check your msg.mram.com.bd API key, Sender ID, and IP whitelist settings.';

    const insErr = await pgQuery(
      `
      INSERT INTO sms_logs (
        id, recipient_phone, recipient_name, message_content, message_type, label,
        sender_id, shoot_id, status, error_code, error_message, chars_count, sms_count,
        cost_bdt, trigger_event, sent_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'failed', $9, $10, $11, $12, 0, $13, NOW())
      RETURNING *
      `,
      [
        logId,
        normalizedPhone,
        input.recipientName || 'Direct Recipient',
        storedLogMessage,
        messageType,
        label,
        senderId,
        shootId,
        errorCode,
        `${errorTitle}: ${errorDesc}`,
        charsCount,
        smsCount,
        input.triggerEvent || 'manual_test_dispatch',
      ]
    );
    const errorLog = mapSmsLogRow(insErr.rows[0] as Record<string, unknown>);

    await pgLogAuditEvent(
      actor,
      'INTEGRATION_SMS_FAILED',
      'integration',
      shootId,
      `Failed to dispatch SMS (${input.triggerEvent || 'manual'}) via msg.mram.com.bd. Error ${errorCode} (${errorTitle})`,
      ipAddress
    ).catch(() => {});

    return {
      statusCode: 200,
      body: {
        success: false,
        simulated: false,
        errorCode,
        errorTitle,
        errorMessage: errorDesc,
        fixInstruction,
        serverIp: resolvedServerIp,
        shootId,
        smsCount,
        charsCount,
        costBDT: 0,
        remainingCredits: cfg.balanceCredits,
        remainingBDT: cfg.balanceBDT,
        gatewayResponse,
        log: errorLog,
      },
    };
  }

  const remainingCredits = hasRealKey && cfg.balanceCredits > 0 ? Math.max(0, cfg.balanceCredits - smsCount) : cfg.balanceCredits;
  const remainingBDT = hasRealKey && cfg.balanceCredits > 0 ? Number((remainingCredits * 0.35).toFixed(2)) : cfg.balanceBDT;
  if (hasRealKey && cfg.balanceCredits > 0) {
    await upsertSettingValue(
      'sms_gateway',
      DEFAULT_SMS_CONFIG,
      { balanceCredits: remainingCredits, balanceBDT: remainingBDT },
      actor
    );
  }

  const insOk = await pgQuery(
    `
    INSERT INTO sms_logs (
      id, recipient_phone, recipient_name, message_content, message_type, label,
      sender_id, shoot_id, status, chars_count, sms_count, cost_bdt, trigger_event, sent_at
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'delivered', $9, $10, $11, $12, NOW())
    RETURNING *
    `,
    [
      logId,
      normalizedPhone,
      input.recipientName || 'Direct Recipient',
      storedLogMessage,
      messageType,
      label,
      senderId,
      shootId,
      charsCount,
      smsCount,
      costBDT,
      input.triggerEvent || 'manual_test_dispatch',
    ]
  );
  const log = mapSmsLogRow(insOk.rows[0] as Record<string, unknown>);

  await pgLogAuditEvent(
    actor,
    'INTEGRATION_SMS_SENT',
    'integration',
    shootId,
    `Dispatched SMS (${input.triggerEvent || 'manual'}) to ${bdContacts} via msg.mram.com.bd (Shoot ID: ${shootId}, Parts: ${smsCount})`,
    ipAddress
  ).catch(() => {});

  return {
    statusCode: 201,
    body: {
      success: true,
      simulated: !hasRealKey,
      shootId,
      smsCount,
      charsCount,
      costBDT,
      remainingCredits,
      remainingBDT,
      gatewayResponse,
      serverIp: resolvedServerIp,
      log,
    },
  };
}
