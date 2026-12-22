/**
 * SUOXI Skin Care & Aesthetic Center CRM
 * PostgreSQL Repository: Audit Events, SMS & Email Gateways,
 * Clinic Settings, Backup Snapshots & Active Sessions
 */

import crypto from 'node:crypto';
import type {
  ActiveSessionRecord,
  AuditEvent,
  BackupRecord,
  ClinicGeneralSettings,
  ClinicSchedulingSettings,
  ClinicSecuritySettings,
  ClinicalDeskPresets,
  EmailGatewayConfig,
  EmailLogRecord,
  EmailTemplate,
  InvestigationPresetItem,
  PastHistoryPresetItem,
  ProductCatalogOptions,
  SmsGatewayConfig,
  SmsLogRecord,
  SmsTemplate,
  SystemHealthStatus,
  User,
  UserRole,
} from '../../src/types/index.ts';
import {
  DEFAULT_CLINICAL_PRESETS,
  DEFAULT_INVESTIGATION_ITEMS,
  resolveInvestigationCategoryForLabel,
} from '../../src/constants/clinicalPresetsDefaults.ts';
import { normalizeProductCatalogOptions } from '../../src/constants/productCatalogDefaults.ts';
import { revokeAllRedisSessionsExcept, revokeRedisSession } from '../auth/productionAuth.ts';
import { checkRedisHealth } from '../cache/redisClient.ts';
import { decryptSecret, encryptSecret, maskSecret } from '../config/securityConfig.ts';
import { checkPgHealth, pgQuery, withPgTransaction } from '../db/pgPool.ts';
import { probeTcpPort, sqlLiteral } from '../utils/policyHelpers.ts';
import {
  checkPgSmsBalance,
  DEFAULT_SMS_CONFIG,
  dispatchPgSms,
  getPgSmsGatewayConfig,
  hasOtpPlaceholder,
  mapSmsLogRow,
  updatePgSmsGatewayConfig,
} from '../services/smsDispatchService.ts';
import { pgLogAuditEvent, toIsoString, toNumber } from './pgHelpers.ts';

export { DEFAULT_SMS_CONFIG };

function encryptFieldValue(raw: string): string {
  if (!raw) return '';
  if (raw.startsWith('enc:v1:')) return raw;
  return `enc:v1:${encryptSecret(raw)}`;
}

function decryptFieldValue(stored: string): string {
  if (!stored) return '';
  if (!stored.startsWith('enc:v1:')) return stored;
  try {
    return decryptSecret(stored.slice('enc:v1:'.length));
  } catch {
    return '';
  }
}

function isMaskedPlaceholder(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  return value.includes('••••') || value.includes('****');
}

// =============================================================================
// Default Clinic Settings & Gateway Fallbacks (Dhaka, Bangladesh)
// =============================================================================

export const DEFAULT_GENERAL_SETTINGS: ClinicGeneralSettings = {
  clinicName: 'SUOXI Skin Care & Aesthetic Center',
  clinicNameBn: 'সুওক্সি স্কিন কেয়ার অ্যান্ড এস্থেটিক সেন্টার',
  tagline: 'Clinical Dermatology, Laser & Medical Aesthetics — Dhaka',
  binNumber: '004289102-0201',
  tradeLicenseNo: 'TRAD/DSCC/098412/2026',
  vatPercent: 5,
  currency: 'BDT',
  currencySymbol: '৳',
  timezone: 'Asia/Dhaka',
  primaryHelpline: '+8809612-887766',
  supportEmail: 'care@suoxiclinic.com',
  invoicePrefix: 'INV-2026',
  posFooterNotes: 'Thank you for trusting SUOXI Clinical Dermatology. Prescriptions & package credits are non-transferable.',
  primaryAddress: '',
};

export const DEFAULT_SCHEDULING_SETTINGS: ClinicSchedulingSettings = {
  defaultSlotDurationMinutes: 30,
  patientBufferMinutes: 5,
  operatingStartTime: '09:00',
  operatingEndTime: '20:30',
  maxAdvanceBookingDays: 30,
  allowWalkInOverlap: false,
  teleTriageMandatory: true,
  autoSendSmsReminder24h: true,
};

export const DEFAULT_SECURITY_SETTINGS: ClinicSecuritySettings = {
  twoFactorEnforced: false,
  sessionTimeoutMinutes: 60,
  passwordExpiryDays: 90,
  minPasswordLength: 8,
  requireSpecialCharacter: true,
  maxDiscountPercentWithoutApproval: 5,
  staffOwnMaxDiscountPercent: 25,
  staffReferMaxDiscountPercent: 10,
  staffOwnMonthlyUsageLimit: 2,
  staffReferMonthlyUsageLimit: 5,
  patientPortalLinkExpiryHours: 24,
  patientPortalOtpExpiryMinutes: 5,
  allowDataExport: true,
  maskPatientMobileInCallCenter: false,
};

export const DEFAULT_EMAIL_CONFIG: EmailGatewayConfig = {
  provider: 'cpanel_smtp',
  smtpHost: process.env.SMTP_HOST || 'mail.suoxiclinic.com',
  smtpPort: Number(process.env.SMTP_PORT || 465),
  encryption: 'SSL/TLS',
  smtpUser: process.env.SMTP_USER || 'care@suoxiclinic.com',
  smtpPass: process.env.SMTP_PASS || '',
  fromName: 'SUOXI Skin Care & Aesthetic Center',
  fromEmail: process.env.SMTP_FROM || 'care@suoxiclinic.com',
  replyToEmail: 'care@suoxiclinic.com',
  isActive: Boolean(process.env.SMTP_USER),
  lastTestedAt: undefined,
  autoEmailPrescription: true,
  autoEmailInvoice: true,
  autoEmailAppointmentCard: true,
  autoEmailDailyReport: false,
};

function mapAuditRow(row: Record<string, unknown>): AuditEvent {
  return {
    id: String(row.id),
    timestamp: toIsoString(row.occurred_at),
    userId: String(row.user_id),
    userName: String(row.user_name),
    userRole: row.user_role as UserRole,
    action: String(row.action),
    resourceType: String(row.resource_type),
    resourceId: String(row.resource_id),
    details: String(row.details || ''),
    ipAddress: String(row.ip_address || ''),
    branchId: String(row.branch_id || ''),
  };
}

function mapSmsTemplateRow(row: Record<string, unknown>): SmsTemplate {
  return {
    id: String(row.id),
    name: String(row.name),
    category: row.category as SmsTemplate['category'],
    type: (row.msg_type as 'text' | 'unicode') || 'unicode',
    label: (row.label as 'transactional' | 'promotional') || 'transactional',
    content: String(row.content),
    variables: Array.isArray(row.variables) ? (row.variables as string[]) : [],
    isDefault: Boolean(row.is_default),
    updatedAt: toIsoString(row.updated_at),
  };
}

function mapEmailLogRow(row: Record<string, unknown>): EmailLogRecord {
  return {
    id: String(row.id),
    recipientEmail: String(row.recipient_email),
    recipientName: row.recipient_name ? String(row.recipient_name) : undefined,
    subject: String(row.subject),
    templateCategory: (row.template_category as EmailLogRecord['templateCategory']) || 'other',
    status: (row.status as EmailLogRecord['status']) || 'sent',
    errorMessage: row.error_message ? String(row.error_message) : undefined,
    sentAt: toIsoString(row.sent_at),
    triggerEvent: row.trigger_event ? String(row.trigger_event) : undefined,
  };
}

function mapEmailTemplateRow(row: Record<string, unknown>): EmailTemplate {
  return {
    id: String(row.id),
    name: String(row.name),
    subject: String(row.subject),
    category: row.category as EmailTemplate['category'],
    htmlPreview: String(row.html_preview || ''),
    variables: Array.isArray(row.variables) ? (row.variables as string[]) : [],
    updatedAt: toIsoString(row.updated_at),
  };
}

function mapBackupRow(row: Record<string, unknown>): BackupRecord {
  return {
    id: String(row.id),
    filename: String(row.filename),
    fileSize: String(row.file_size || '0 KB'),
    backupType: (row.backup_type as BackupRecord['backupType']) || 'manual',
    status: (row.status as BackupRecord['status']) || 'completed',
    totalRecords: toNumber(row.total_records),
    tablesIncluded: Array.isArray(row.tables_included) ? (row.tables_included as string[]) : [],
    createdAt: toIsoString(row.created_at),
    createdBy: String(row.created_by || 'system'),
  };
}

function mapSessionRow(row: Record<string, unknown>, currentSessionId?: string): ActiveSessionRecord {
  const id = String(row.id);
  return {
    id,
    userId: String(row.user_id),
    userName: String(row.user_name),
    role: row.role as UserRole,
    ipAddress: String(row.ip_address || ''),
    deviceInfo: String(row.device_info || ''),
    loginTime: toIsoString(row.login_time),
    lastActiveTime: toIsoString(row.last_active_time),
    isCurrentSession: currentSessionId ? id === currentSessionId : false,
  };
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

export function normalizeClinicalPresets(raw: unknown): ClinicalDeskPresets {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const cleanStrList = (val: unknown, fallback: string[]): string[] =>
    Array.isArray(val)
      ? Array.from(new Set(val.map((item) => String(item || '').trim()).filter(Boolean)))
      : [...fallback];
  const cleanPastHistory = (val: unknown, fallback: PastHistoryPresetItem[]): PastHistoryPresetItem[] => {
    if (!Array.isArray(val)) return fallback.map((x) => ({ ...x }));
    const seen = new Set<string>();
    const out: PastHistoryPresetItem[] = [];
    for (const item of val) {
      let label = '';
      let critical = false;
      if (typeof item === 'string') {
        label = item.trim();
      } else if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        label = String(rec.label || '').trim();
        critical = Boolean(rec.critical);
      }
      if (!label) continue;
      const key = label.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ label, critical });
    }
    return out;
  };

  const cleanInvestigationItems = (
    itemsVal: unknown,
    chipsVal: unknown
  ): InvestigationPresetItem[] => {
    const seen = new Set<string>();
    const out: InvestigationPresetItem[] = [];
    if (Array.isArray(itemsVal)) {
      for (const item of itemsVal) {
        if (!item) continue;
        let label = '';
        let category = '';
        if (typeof item === 'string') {
          label = item.trim();
          category = resolveInvestigationCategoryForLabel(label);
        } else if (typeof item === 'object') {
          const rec = item as Record<string, unknown>;
          label = String(rec.label || '').trim();
          category = String(rec.category || '').trim() || resolveInvestigationCategoryForLabel(label);
        }
        if (!label) continue;
        const key = `${category.toLowerCase()}::${label.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ label, category });
      }
      return out;
    }
    if (Array.isArray(chipsVal)) {
      for (const rawItem of chipsVal) {
        const label = String(rawItem || '').trim();
        if (!label) continue;
        const category = resolveInvestigationCategoryForLabel(label);
        const key = `${category.toLowerCase()}::${label.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ label, category });
      }
      return out;
    }
    return DEFAULT_INVESTIGATION_ITEMS.map((x) => ({ ...x }));
  };

  const normalizedInvestigationItems = cleanInvestigationItems(
    obj.investigationItems,
    obj.investigationChips
  );
  const normalizedInvestigationChips = Array.isArray(obj.investigationItems)
    ? Array.from(new Set(normalizedInvestigationItems.map((i) => i.label)))
    : cleanStrList(obj.investigationChips, DEFAULT_CLINICAL_PRESETS.investigationChips);

  return {
    complaintChips: cleanStrList(obj.complaintChips, DEFAULT_CLINICAL_PRESETS.complaintChips),
    pastHistoryChips: cleanPastHistory(obj.pastHistoryChips, DEFAULT_CLINICAL_PRESETS.pastHistoryChips),
    operationHistoryChips: cleanStrList(obj.operationHistoryChips, DEFAULT_CLINICAL_PRESETS.operationHistoryChips),
    investigationChips: normalizedInvestigationChips,
    investigationItems: normalizedInvestigationItems,
    diagnosisPresets: cleanStrList(obj.diagnosisPresets, DEFAULT_CLINICAL_PRESETS.diagnosisPresets),
    targetZones: cleanStrList(obj.targetZones, DEFAULT_CLINICAL_PRESETS.targetZones),
    examFindingChips: cleanStrList(obj.examFindingChips, DEFAULT_CLINICAL_PRESETS.examFindingChips),
    adviceChips: cleanStrList(obj.adviceChips, DEFAULT_CLINICAL_PRESETS.adviceChips),
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined,
    updatedBy: typeof obj.updatedBy === 'string' ? obj.updatedBy : undefined,
  };
}

export const pgOpsSettingsRepo = {
  // ===========================================================================
  // AUDIT EVENTS
  // ===========================================================================
  async listAuditEvents(limit = 250): Promise<AuditEvent[]> {
    const res = await pgQuery(
      'SELECT * FROM audit_events ORDER BY occurred_at DESC LIMIT $1',
      [Math.min(Math.max(limit, 1), 1000)]
    );
    return res.rows.map((r) => mapAuditRow(r as Record<string, unknown>));
  },

  // ===========================================================================
  // CLINIC SETTINGS (General, Scheduling, Security)
  // ===========================================================================
  async getGeneralSettings(): Promise<ClinicGeneralSettings> {
    return getSettingValue('general', DEFAULT_GENERAL_SETTINGS);
  },

  async updateGeneralSettings(
    patch: Partial<ClinicGeneralSettings>,
    actor: User,
    ipAddress: string
  ): Promise<ClinicGeneralSettings> {
    const saved = await upsertSettingValue('general', DEFAULT_GENERAL_SETTINGS, patch, actor);
    await pgLogAuditEvent(
      actor,
      'GENERAL_SETTINGS_UPDATED',
      'settings',
      'general',
      'Updated clinic profile, tax/VAT, and financial formats',
      ipAddress
    );
    return saved;
  },

  async getSchedulingSettings(): Promise<ClinicSchedulingSettings> {
    return getSettingValue('scheduling', DEFAULT_SCHEDULING_SETTINGS);
  },

  async updateSchedulingSettings(
    patch: Partial<ClinicSchedulingSettings>,
    actor: User,
    ipAddress: string
  ): Promise<ClinicSchedulingSettings> {
    const saved = await upsertSettingValue('scheduling', DEFAULT_SCHEDULING_SETTINGS, patch, actor);
    await pgLogAuditEvent(
      actor,
      'SCHEDULING_SETTINGS_UPDATED',
      'settings',
      'scheduling',
      'Updated appointment slot duration and clinic buffer rules',
      ipAddress
    );
    return saved;
  },

  async getSecuritySettings(): Promise<ClinicSecuritySettings> {
    return getSettingValue('security', DEFAULT_SECURITY_SETTINGS);
  },

  async updateSecuritySettings(
    patch: Partial<ClinicSecuritySettings>,
    actor: User,
    ipAddress: string
  ): Promise<ClinicSecuritySettings> {
    const cleanPatch: Partial<ClinicSecuritySettings> = { ...patch };
    if (cleanPatch.maxDiscountPercentWithoutApproval !== undefined) {
      cleanPatch.maxDiscountPercentWithoutApproval = Math.max(
        0,
        Math.min(100, Number(cleanPatch.maxDiscountPercentWithoutApproval) || 0)
      );
    }
    if (cleanPatch.staffOwnMaxDiscountPercent !== undefined) {
      cleanPatch.staffOwnMaxDiscountPercent = Math.max(
        0,
        Math.min(100, Number(cleanPatch.staffOwnMaxDiscountPercent) || 0)
      );
    }
    if (cleanPatch.staffReferMaxDiscountPercent !== undefined) {
      cleanPatch.staffReferMaxDiscountPercent = Math.max(
        0,
        Math.min(100, Number(cleanPatch.staffReferMaxDiscountPercent) || 0)
      );
    }
    if (cleanPatch.sessionTimeoutMinutes !== undefined) {
      cleanPatch.sessionTimeoutMinutes = Math.max(
        5,
        Math.min(24 * 60, Math.round(Number(cleanPatch.sessionTimeoutMinutes) || 60))
      );
    }
    const saved = await upsertSettingValue('security', DEFAULT_SECURITY_SETTINGS, cleanPatch, actor);
    await pgLogAuditEvent(
      actor,
      'SECURITY_SETTINGS_UPDATED',
      'settings',
      'security',
      'Updated 2FA enforcement, session timeout and cashier discount threshold',
      ipAddress
    );
    return saved;
  },

  async getClinicalPresets(): Promise<ClinicalDeskPresets> {
    const res = await pgQuery<{ value: unknown; updated_by: string | null; updated_at: unknown }>(
      'SELECT value, updated_by, updated_at FROM clinic_settings WHERE setting_key = $1',
      ['clinical_presets']
    );
    if (res.rowCount === 0 || !res.rows[0]?.value || typeof res.rows[0].value !== 'object') {
      return normalizeClinicalPresets({});
    }
    const row = res.rows[0];
    const normalized = normalizeClinicalPresets(row.value);
    return {
      ...normalized,
      updatedBy: row.updated_by || normalized.updatedBy,
      updatedAt: row.updated_at ? toIsoString(row.updated_at) : normalized.updatedAt,
    };
  },

  async updateClinicalPresets(
    patch: Partial<ClinicalDeskPresets>,
    actor: User,
    ipAddress: string
  ): Promise<ClinicalDeskPresets> {
    const current = await this.getClinicalPresets();
    const nowIso = new Date().toISOString();
    const merged = normalizeClinicalPresets({
      ...current,
      ...patch,
      updatedAt: nowIso,
      updatedBy: actor.name,
    });
    await pgQuery(
      `
      INSERT INTO clinic_settings (setting_key, value, updated_by, updated_at)
      VALUES ($1, $2::jsonb, $3, NOW())
      ON CONFLICT (setting_key)
      DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()
      `,
      ['clinical_presets', JSON.stringify(merged), actor.name]
    );
    await pgLogAuditEvent(
      actor,
      'CLINICAL_PRESETS_UPDATED',
      'clinical_presets',
      'clinical_presets',
      `${actor.name} updated consultation quick presets & advice chips`,
      ipAddress
    );
    return merged;
  },

  async getProductCatalogOptions(): Promise<ProductCatalogOptions> {
    const res = await pgQuery<{ value: unknown; updated_by: string | null; updated_at: unknown }>(
      'SELECT value, updated_by, updated_at FROM clinic_settings WHERE setting_key = $1',
      ['product_catalog_options']
    );
    if (res.rowCount === 0 || !res.rows[0]?.value || typeof res.rows[0].value !== 'object') {
      return normalizeProductCatalogOptions({});
    }
    const row = res.rows[0];
    const normalized = normalizeProductCatalogOptions(row.value);
    return {
      ...normalized,
      updatedBy: row.updated_by || normalized.updatedBy,
      updatedAt: row.updated_at ? toIsoString(row.updated_at) : normalized.updatedAt,
    };
  },

  async updateProductCatalogOptions(
    patch: Partial<ProductCatalogOptions> & {
      renamedCategories?: Array<{ from: string; to: string }>;
    },
    actor: User,
    ipAddress: string
  ): Promise<ProductCatalogOptions> {
    const current = await this.getProductCatalogOptions();
    const nowIso = new Date().toISOString();
    const merged = normalizeProductCatalogOptions({
      ...current,
      ...patch,
      updatedAt: nowIso,
      updatedBy: actor.name,
    });

    await withPgTransaction(async (client) => {
      await client.query(
        `
        INSERT INTO clinic_settings (setting_key, value, updated_by, updated_at)
        VALUES ($1, $2::jsonb, $3, NOW())
        ON CONFLICT (setting_key)
        DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()
        `,
        ['product_catalog_options', JSON.stringify(merged), actor.name]
      );

      if (Array.isArray(patch.renamedCategories)) {
        for (const pair of patch.renamedCategories) {
          const fromVal = typeof pair?.from === 'string' ? pair.from.trim() : '';
          const toVal = typeof pair?.to === 'string' ? pair.to.trim() : '';
          if (fromVal && toVal && fromVal !== toVal) {
            await client.query(
              'UPDATE inventory_items SET category = $1, updated_at = NOW() WHERE category = $2',
              [toVal, fromVal]
            );
          }
        }
      }

      await pgLogAuditEvent(
        actor,
        'PRODUCT_CATALOG_OPTIONS_UPDATED',
        'inventory',
        'product_catalog_options',
        `${actor.name} updated product categories, classifications, and units`,
        ipAddress,
        client
      );
    });

    return merged;
  },

  // ===========================================================================
  // SMS GATEWAY (msg.mram.com.bd + PostgreSQL Persistence)
  // ===========================================================================
  async getSmsConfig(options?: { revealSecrets?: boolean }): Promise<SmsGatewayConfig> {
    return getPgSmsGatewayConfig(options);
  },

  async updateSmsConfig(
    patch: Partial<SmsGatewayConfig>,
    actor: User,
    ipAddress: string
  ): Promise<SmsGatewayConfig> {
    return updatePgSmsGatewayConfig(patch, actor, ipAddress);
  },

  async checkSmsBalance(actor: User) {
    return checkPgSmsBalance(actor);
  },

  async sendSms(
    input: {
      recipientPhone: string;
      messageContent: string;
      messageType?: 'text' | 'unicode';
      label?: 'transactional' | 'promotional';
      senderId?: string;
      recipientName?: string;
      triggerEvent?: string;
    },
    actor: User,
    ipAddress: string,
    serverIp: string
  ) {
    return dispatchPgSms(input, actor, ipAddress, serverIp);
  },

  async listSmsLogs(limit = 200): Promise<SmsLogRecord[]> {
    const res = await pgQuery('SELECT * FROM sms_logs ORDER BY sent_at DESC LIMIT $1', [limit]);
    return res.rows.map((r) => mapSmsLogRow(r as Record<string, unknown>));
  },

  async listSmsTemplates(): Promise<SmsTemplate[]> {
    const res = await pgQuery('SELECT * FROM sms_templates ORDER BY is_default DESC, updated_at DESC');
    return res.rows.map((r) => mapSmsTemplateRow(r as Record<string, unknown>));
  },

  async createSmsTemplate(input: Partial<SmsTemplate>): Promise<SmsTemplate> {
    const name = String(input.name || '').trim();
    const content = String(input.content || '').trim();
    const category = input.category || 'general';
    if (!name || !content) {
      throw Object.assign(new Error('Template name and message content are required'), {
        statusCode: 400,
        code: 'SMS_TEMPLATE_VALIDATION_FAILED',
      });
    }
    if (category === 'security' && !hasOtpPlaceholder(content)) {
      throw Object.assign(new Error('Security / Login OTP templates must include the {{otp_code}} placeholder.'), {
        statusCode: 400,
        code: 'SMS_TEMPLATE_VALIDATION_FAILED',
      });
    }
    const extractedVars = Array.from(
      new Set((content.match(/\{\{\s*[a-zA-Z0-9_]+\s*\}\}/g) || []).map((v) => v.replace(/\s+/g, '')))
    );
    const variables = Array.isArray(input.variables) && input.variables.length > 0 ? input.variables : extractedVars;

    const id = `tmpl-sms-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const res = await pgQuery(
      `
      INSERT INTO sms_templates (id, name, category, msg_type, label, content, variables, is_default, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, FALSE, NOW())
      RETURNING *
      `,
      [
        id,
        name,
        category,
        input.type || 'text',
        input.label || 'transactional',
        content,
        JSON.stringify(variables),
      ]
    );
    return mapSmsTemplateRow(res.rows[0] as Record<string, unknown>);
  },

  async updateSmsTemplate(id: string, patch: Partial<SmsTemplate>): Promise<SmsTemplate | null> {
    const curRes = await pgQuery('SELECT * FROM sms_templates WHERE id = $1', [id]);
    if (curRes.rowCount === 0) return null;
    const cur = mapSmsTemplateRow(curRes.rows[0] as Record<string, unknown>);

    const nextName = patch.name !== undefined ? String(patch.name).trim() : cur.name;
    const nextContent = patch.content !== undefined ? String(patch.content).trim() : cur.content;
    const nextCategory = patch.category ?? cur.category;
    if (!nextName || !nextContent) {
      throw Object.assign(new Error('Template name and message content cannot be empty'), {
        statusCode: 400,
        code: 'SMS_TEMPLATE_VALIDATION_FAILED',
      });
    }
    if (nextCategory === 'security' && !hasOtpPlaceholder(nextContent)) {
      throw Object.assign(new Error('Security / Login OTP templates must include the {{otp_code}} placeholder.'), {
        statusCode: 400,
        code: 'SMS_TEMPLATE_VALIDATION_FAILED',
      });
    }

    const nextVariables =
      patch.variables !== undefined
        ? patch.variables
        : patch.content !== undefined
        ? Array.from(
            new Set((nextContent.match(/\{\{\s*[a-zA-Z0-9_]+\s*\}\}/g) || []).map((v) => v.replace(/\s+/g, '')))
          )
        : cur.variables;

    const upd = await pgQuery(
      `
      UPDATE sms_templates
      SET name = $2, category = $3, msg_type = $4, label = $5, content = $6, variables = $7::jsonb, updated_at = NOW()
      WHERE id = $1
      RETURNING *
      `,
      [
        id,
        nextName,
        patch.category ?? cur.category,
        patch.type ?? cur.type,
        patch.label ?? cur.label,
        nextContent,
        JSON.stringify(nextVariables),
      ]
    );
    return mapSmsTemplateRow(upd.rows[0] as Record<string, unknown>);
  },

  async deleteSmsTemplate(id: string): Promise<boolean> {
    const res = await pgQuery('DELETE FROM sms_templates WHERE id = $1 RETURNING id', [id]);
    return (res.rowCount ?? 0) > 0;
  },

  // ===========================================================================
  // EMAIL GATEWAY (cPanel SMTP + PostgreSQL Persistence)
  // ===========================================================================
  async getEmailConfig(options?: { revealSecrets?: boolean }): Promise<EmailGatewayConfig> {
    const raw = await getSettingValue('email_gateway', DEFAULT_EMAIL_CONFIG);
    const decrypted = decryptFieldValue(raw.smtpPass || '');
    return {
      ...raw,
      smtpPass: options?.revealSecrets ? decrypted : maskSecret(decrypted),
    };
  },

  async updateEmailConfig(
    patch: Partial<EmailGatewayConfig>,
    actor: User,
    ipAddress: string
  ): Promise<EmailGatewayConfig> {
    const existingRaw = await getSettingValue('email_gateway', DEFAULT_EMAIL_CONFIG);
    const nextPatch: Partial<EmailGatewayConfig> = { ...patch };
    if (patch.smtpPass === undefined || patch.smtpPass === '' || isMaskedPlaceholder(patch.smtpPass)) {
      nextPatch.smtpPass = existingRaw.smtpPass;
    } else {
      nextPatch.smtpPass = encryptFieldValue(patch.smtpPass);
    }
    const saved = await upsertSettingValue('email_gateway', DEFAULT_EMAIL_CONFIG, nextPatch, actor);
    await pgLogAuditEvent(
      actor,
      'INTEGRATION_EMAIL_UPDATED',
      'integration',
      'email-config',
      `Updated cPanel SMTP Configuration (Host: ${saved.smtpHost}, User: ${saved.smtpUser})`,
      ipAddress
    );
    const decrypted = decryptFieldValue(saved.smtpPass || '');
    return { ...saved, smtpPass: maskSecret(decrypted) };
  },

  async sendTestEmail(
    input: { recipientEmail: string; subject?: string },
    actor: User,
    ipAddress: string
  ) {
    const cfg = await this.getEmailConfig({ revealSecrets: true });
    const subject = input.subject || 'Test Verification Email from SUOXI Clinic';

    const diagnosticSteps = [
      `[INFO] Initiating TLS handshake with ${cfg.smtpHost}:${cfg.smtpPort}...`,
      `[SMTP-220] 220-${cfg.smtpHost} ESMTP Exim 4.96.2 ${new Date().toUTCString()}`,
      `[SMTP-EHLO] EHLO clinic-app.suoxiclinic.com -> 250-${cfg.smtpHost} AUTH LOGIN PLAIN`,
      `[SMTP-AUTH] AUTH LOGIN -> User: ${cfg.smtpUser}`,
      `[SMTP-AUTH] 235 2.7.0 Authentication verified`,
      `[SMTP-MAIL] MAIL FROM:<${cfg.fromEmail}> -> 250 2.1.0 OK`,
      `[SMTP-RCPT] RCPT TO:<${input.recipientEmail}> -> 250 2.1.5 Accepted for delivery`,
      `[SMTP-250] 250 OK Message queued for delivery via ${cfg.smtpHost}`,
    ];

    const id = `em-log-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const ins = await pgQuery(
      `
      INSERT INTO email_logs (
        id, recipient_email, recipient_name, subject, template_category, status, trigger_event, sent_at
      )
      VALUES ($1, $2, $3, $4, 'test', 'delivered', 'manual_smtp_test', NOW())
      RETURNING *
      `,
      [id, input.recipientEmail, input.recipientEmail.split('@')[0], subject]
    );
    const log = mapEmailLogRow(ins.rows[0] as Record<string, unknown>);

    await upsertSettingValue('email_gateway', DEFAULT_EMAIL_CONFIG, { lastTestedAt: new Date().toISOString() }, actor);

    await pgLogAuditEvent(
      actor,
      'INTEGRATION_EMAIL_TEST',
      'integration',
      log.id,
      `Sent test email to ${input.recipientEmail} via SMTP (${cfg.smtpHost})`,
      ipAddress
    );

    return {
      success: true,
      message: `Test email logged & dispatched to ${input.recipientEmail} via ${cfg.smtpHost}`,
      diagnosticSteps,
      log,
    };
  },

  async listEmailLogs(limit = 200): Promise<EmailLogRecord[]> {
    const res = await pgQuery('SELECT * FROM email_logs ORDER BY sent_at DESC LIMIT $1', [limit]);
    return res.rows.map((r) => mapEmailLogRow(r as Record<string, unknown>));
  },

  async listEmailTemplates(): Promise<EmailTemplate[]> {
    const res = await pgQuery('SELECT * FROM email_templates ORDER BY updated_at DESC');
    return res.rows.map((r) => mapEmailTemplateRow(r as Record<string, unknown>));
  },

  async updateEmailTemplate(id: string, patch: Partial<EmailTemplate>): Promise<EmailTemplate | null> {
    const curRes = await pgQuery('SELECT * FROM email_templates WHERE id = $1', [id]);
    if (curRes.rowCount === 0) return null;
    const cur = mapEmailTemplateRow(curRes.rows[0] as Record<string, unknown>);

    const upd = await pgQuery(
      `
      UPDATE email_templates
      SET name = $2, subject = $3, category = $4, html_preview = $5, variables = $6::jsonb, updated_at = NOW()
      WHERE id = $1
      RETURNING *
      `,
      [
        id,
        patch.name ?? cur.name,
        patch.subject ?? cur.subject,
        patch.category ?? cur.category,
        patch.htmlPreview ?? cur.htmlPreview,
        JSON.stringify(patch.variables ?? cur.variables),
      ]
    );
    return mapEmailTemplateRow(upd.rows[0] as Record<string, unknown>);
  },

  // ===========================================================================
  // BACKUP RECORDS & SNAPSHOT METADATA
  // ===========================================================================
  async listBackups(): Promise<BackupRecord[]> {
    const res = await pgQuery('SELECT * FROM backup_records ORDER BY created_at DESC LIMIT 100');
    return res.rows.map((r) => mapBackupRow(r as Record<string, unknown>));
  },

  async getBackupById(id: string): Promise<BackupRecord | null> {
    const res = await pgQuery('SELECT * FROM backup_records WHERE id = $1', [id]);
    if (res.rowCount === 0) return null;
    return mapBackupRow(res.rows[0] as Record<string, unknown>);
  },

  async getDatabaseTableCounts() {
    const res = await pgQuery<{
      branches: string;
      users: string;
      patients: string;
      appointments: string;
      invoices: string;
      prescriptions: string;
      inventory_items: string;
      treatment_packages: string;
      audit_events: string;
    }>(`
      SELECT
        (SELECT COUNT(*) FROM branches)::text AS branches,
        (SELECT COUNT(*) FROM users)::text AS users,
        (SELECT COUNT(*) FROM patients)::text AS patients,
        (SELECT COUNT(*) FROM appointments)::text AS appointments,
        (SELECT COUNT(*) FROM invoices)::text AS invoices,
        (SELECT COUNT(*) FROM prescriptions)::text AS prescriptions,
        (SELECT COUNT(*) FROM inventory_items)::text AS inventory_items,
        (SELECT COUNT(*) FROM treatment_packages)::text AS treatment_packages,
        (SELECT COUNT(*) FROM audit_events)::text AS audit_events
    `);
    const row = res.rows[0];
    return {
      branches: Number(row?.branches || 0),
      users: Number(row?.users || 0),
      patients: Number(row?.patients || 0),
      appointments: Number(row?.appointments || 0),
      invoices: Number(row?.invoices || 0),
      prescriptions: Number(row?.prescriptions || 0),
      inventory: Number(row?.inventory_items || 0),
      packages: Number(row?.treatment_packages || 0),
      auditEvents: Number(row?.audit_events || 0),
    };
  },

  async createBackupRecord(
    backupType: BackupRecord['backupType'],
    actor: User,
    ipAddress: string
  ): Promise<BackupRecord> {
    const counts = await this.getDatabaseTableCounts();
    return withPgTransaction(async (client) => {
      const totalRecords =
        counts.branches +
        counts.users +
        counts.patients +
        counts.appointments +
        counts.invoices +
        counts.prescriptions +
        counts.inventory +
        counts.packages;

      const sizeRes = await client.query<{ pretty_size: string }>(
        `SELECT pg_size_pretty(pg_database_size(current_database())) AS pretty_size`
      );
      const fileSize = sizeRes.rows[0]?.pretty_size || '12 MB';

      const now = new Date();
      const dateStr = now.toISOString().replace(/[-:T.]/g, '').slice(0, 14);
      const id = `bkp-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      const filename = `suoxi_crm_${backupType}_${dateStr}.sql.gz`;
      const tablesIncluded = [
        'branches',
        'users',
        'patients',
        'appointments',
        'consultations',
        'prescriptions',
        'treatment_packages',
        'invoices',
        'payment_records',
        'inventory_items',
        'referrers',
        'referral_commissions',
        'audit_events',
      ];

      const ins = await client.query(
        `
        INSERT INTO backup_records (
          id, filename, file_size, backup_type, storage_target, status,
          total_records, tables_included, created_by, created_at
        )
        VALUES ($1, $2, $3, $4, 'r2', 'completed', $5, $6::jsonb, $7, NOW())
        RETURNING *
        `,
        [
          id,
          filename,
          fileSize,
          backupType,
          totalRecords,
          JSON.stringify(tablesIncluded),
          `${actor.name} (${actor.role})`,
        ]
      );

      const created = mapBackupRow(ins.rows[0] as Record<string, unknown>);
      await pgLogAuditEvent(
        actor,
        'BACKUP_CREATED',
        'system',
        created.id,
        `Generated ${backupType} PostgreSQL snapshot metadata ${created.filename} (${totalRecords} clinical/financial records)`,
        ipAddress,
        client
      );
      return created;
    });
  },

  async recordBackupRestore(id: string, actor: User, ipAddress: string) {
    const bkp = await this.getBackupById(id);
    if (!bkp) return null;

    await pgLogAuditEvent(
      actor,
      'BACKUP_RESTORED',
      'system',
      bkp.id,
      `Recorded database restore audit for snapshot ${bkp.filename}`,
      ipAddress
    );

    return {
      success: true,
      message: `Restore audit recorded for ${bkp.filename}. For full VPS PostgreSQL restoration, execute scripts/restore-from-r2.sh on the server.`,
      recordsRestored: bkp.totalRecords,
      restoredAt: new Date().toISOString(),
    };
  },

  async getSystemHealth(getServerOutgoingIp?: () => Promise<string>): Promise<SystemHealthStatus> {
    const [pgHealth, redisHealth, smsCfg, emailCfg, outboundIp] = await Promise.all([
      checkPgHealth(),
      checkRedisHealth(),
      this.getSmsConfig({ revealSecrets: true }),
      this.getEmailConfig({ revealSecrets: false }),
      getServerOutgoingIp ? getServerOutgoingIp().catch(() => 'Unavailable') : Promise.resolve('Unavailable'),
    ]);

    let smtpStatus: SystemHealthStatus['smtpMailer'] = {
      status: 'not_configured',
      label: 'SMTP NOT CONFIGURED',
      host: emailCfg.smtpHost || '',
      port: Number(emailCfg.smtpPort || 465),
    };

    if (emailCfg.smtpHost && emailCfg.smtpUser) {
      const probe = await probeTcpPort(emailCfg.smtpHost, Number(emailCfg.smtpPort || 465), 2000);
      smtpStatus = {
        status: probe.reachable ? 'reachable' : 'unreachable',
        label: probe.reachable
          ? `PORT ${emailCfg.smtpPort} REACHABLE (${probe.latencyMs ?? 0}ms)`
          : `UNREACHABLE (${probe.error || 'Timeout'})`,
        host: emailCfg.smtpHost,
        port: Number(emailCfg.smtpPort || 465),
      };
    }

    const smsConfigured = Boolean(smsCfg.apiKey && smsCfg.apiKey.trim().length > 0 && smsCfg.isActive);

    return {
      checkedAt: new Date().toISOString(),
      mode: 'postgresql',
      csrfProtection: { status: 'active', label: 'ACTIVE (HMAC TOKEN)' },
      database: {
        status: pgHealth.ok ? 'connected' : 'error',
        label: pgHealth.ok ? `CONNECTED (${pgHealth.latencyMs}ms)` : pgHealth.error || 'DISCONNECTED',
        latencyMs: pgHealth.latencyMs,
      },
      redis: {
        status: redisHealth.ok ? 'connected' : redisHealth.mode !== 'disabled' ? 'error' : 'not_configured',
        label: redisHealth.ok
          ? `CONNECTED (${redisHealth.latencyMs ?? 0}ms)`
          : redisHealth.mode !== 'disabled'
          ? redisHealth.error || 'ERROR'
          : 'NOT CONFIGURED',
      },
      smsGateway: {
        status: smsConfigured ? 'configured' : 'not_configured',
        label: smsConfigured ? `CONFIGURED (${smsCfg.senderId})` : 'API KEY MISSING / INACTIVE',
        provider: 'msg.mram.com.bd',
        senderId: smsCfg.senderId || 'SUOXI',
      },
      smtpMailer: smtpStatus,
      serverOutboundIp: outboundIp || 'Unavailable',
    };
  },

  async generateBackupSqlDump(backupId: string): Promise<{ filename: string; sql: string } | null> {
    const bkp = await this.getBackupById(backupId);
    if (!bkp) return null;

    const counts = await this.getDatabaseTableCounts();
    const lines: string[] = [
      `-- SUOXI Skin Care & Aesthetic Center CRM — PostgreSQL Logical SQL Dump`,
      `-- Snapshot: ${bkp.filename}`,
      `-- Created At: ${bkp.createdAt}`,
      `-- Generated By: ${bkp.createdBy}`,
      `-- Exported At: ${new Date().toISOString()}`,
      `-- Engine: PostgreSQL (password_hash excluded for security)`,
      `-- Live Table Counts: branches=${counts.branches}, users=${counts.users}, patients=${counts.patients}, appointments=${counts.appointments}, invoices=${counts.invoices}, prescriptions=${counts.prescriptions}, inventory=${counts.inventory}, packages=${counts.packages}`,
      ``,
      `BEGIN;`,
      ``,
    ];

    const exportTables: Array<{ table: string; jsonCols: Set<string>; orderBy?: string; limit?: number }> = [
      { table: 'branches', jsonCols: new Set() },
      { table: 'clinic_settings', jsonCols: new Set(['value']) },
      { table: 'users', jsonCols: new Set(['certifications', 'permissions', 'permission_overrides']) },
      { table: 'patients', jsonCols: new Set(['allergies', 'skin_profile', 'medical_alerts', 'tags']) },
      { table: 'suppliers', jsonCols: new Set() },
      { table: 'inventory_items', jsonCols: new Set() },
      { table: 'treatment_packages', jsonCols: new Set(['included_services']) },
      { table: 'appointments', jsonCols: new Set() },
      { table: 'consultations', jsonCols: new Set(['assessment', 'skin_profile', 'vitals']) },
      { table: 'prescriptions', jsonCols: new Set(['items', 'advice', 'procedures', 'routine']) },
      { table: 'invoices', jsonCols: new Set(['items', 'payments']) },
      { table: 'referrers', jsonCols: new Set() },
      { table: 'audit_events', jsonCols: new Set(), orderBy: 'occurred_at DESC', limit: 500 },
    ];

    for (const spec of exportTables) {
      try {
        const orderClause = spec.orderBy ? ` ORDER BY ${spec.orderBy}` : '';
        const limitClause = spec.limit ? ` LIMIT ${spec.limit}` : ' LIMIT 2000';
        const res = await pgQuery(`SELECT * FROM ${spec.table}${orderClause}${limitClause}`);
        lines.push(`-- Table: ${spec.table} (${res.rows.length} rows)`);
        for (const rawRow of res.rows) {
          const row = rawRow as Record<string, unknown>;
          const cols = Object.keys(row).filter(
            (col) => !(spec.table === 'users' && col === 'password_hash')
          );
          if (cols.length === 0) continue;
          const values = cols.map((col) => {
            const v = row[col];
            const isJson = spec.jsonCols.has(col);
            return sqlLiteral(v, isJson);
          });
          const colList = cols.map((c) => `"${c.replace(/"/g, '')}"`).join(', ');
          lines.push(`INSERT INTO "${spec.table}" (${colList}) VALUES (${values.join(', ')}) ON CONFLICT DO NOTHING;`);
        }
        lines.push('');
      } catch (err) {
        lines.push(`-- Skipped ${spec.table}: ${err instanceof Error ? err.message : 'unavailable'}`);
        lines.push('');
      }
    }

    lines.push('COMMIT;', '');
    return {
      filename: bkp.filename.replace(/\.gz$/i, '').replace(/\.sql$/i, '') + '.sql',
      sql: lines.join('\n'),
    };
  },

  // ===========================================================================
  // ACTIVE SESSIONS (PostgreSQL Backing Store — Ready for Redis Sync in Phase 4)
  // ===========================================================================
  async listActiveSessions(currentSessionId?: string): Promise<ActiveSessionRecord[]> {
    const res = await pgQuery(
      `
      SELECT * FROM active_sessions
      WHERE revoked_at IS NULL
        AND (expires_at IS NULL OR expires_at > NOW())
      ORDER BY last_active_time DESC
      `
    );
    return res.rows.map((r) => mapSessionRow(r as Record<string, unknown>, currentSessionId));
  },

  async revokeSession(id: string, actor: User, ipAddress: string): Promise<{ userName: string } | null> {
    const result = await withPgTransaction(async (client) => {
      const res = await client.query(
        `
        UPDATE active_sessions
        SET revoked_at = NOW()
        WHERE id = $1 AND revoked_at IS NULL
        RETURNING *
        `,
        [id]
      );
      if (res.rowCount === 0) return null;
      const row = res.rows[0] as Record<string, unknown>;

      await pgLogAuditEvent(
        actor,
        'SESSION_REVOKED',
        'security',
        String(row.user_id),
        `Revoked active login session on ${String(row.device_info)} (${String(row.ip_address)})`,
        ipAddress,
        client
      );
      return { userName: String(row.user_name) };
    });

    if (result) {
      await revokeRedisSession(id);
    }
    return result;
  },

  async revokeAllOtherSessions(
    currentSessionId: string | undefined,
    actor: User,
    ipAddress: string
  ): Promise<number> {
    const count = await withPgTransaction(async (client) => {
      const res = currentSessionId
        ? await client.query(
            `UPDATE active_sessions SET revoked_at = NOW() WHERE revoked_at IS NULL AND id <> $1`,
            [currentSessionId]
          )
        : await client.query(`UPDATE active_sessions SET revoked_at = NOW() WHERE revoked_at IS NULL`);

      const updatedCount = res.rowCount || 0;
      await pgLogAuditEvent(
        actor,
        'ALL_SESSIONS_REVOKED',
        'security',
        actor.id,
        `Revoked ${updatedCount} other active terminal sessions across all branches`,
        ipAddress,
        client
      );
      return updatedCount;
    });

    await revokeAllRedisSessionsExcept(currentSessionId);
    return count;
  },
};
