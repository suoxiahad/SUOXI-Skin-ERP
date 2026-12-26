/**
 * SUOXI Skin Care & Aesthetic Center CRM (Dhaka, Bangladesh)
 * Backend API Server (Node.js + Express)
 * Implements /api/v1/* with CSRF protection, RBAC, Idempotency, Audit Logging,
 * and Derived Financial Rules.
 */

import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { z } from 'zod';
import {
  ensureLegacyStaffDefaultPasswords,
  hasValidDailyTwoFactorCookie,
  isDemoRoleSwitcherAllowed,
  isProductionAuthEnabled,
} from './server/auth/productionAuth.ts';
import {
  canUserAccessBranch,
  hasPermissionCode,
  registerRuntimeRbacResolver,
  resolveAuthorizedBranchScope,
  resolveEffectivePermissions,
  ROLE_DEFAULT_PERMISSIONS,
} from './server/auth/rbacMiddleware.ts';
import { getRequestAuthUser } from './server/auth/requestContext.ts';
import {
  ALL_MENU_PERMISSION_KEYS,
  ALL_PERMISSION_KEYS,
  MENU_CONFIGURED_KEY,
  materializeMenuPermissionsIfNeeded,
} from './src/utils/permissionCatalog.ts';
import { checkRedisHealth, closeRedis, isRedisConfigured } from './server/cache/redisClient.ts';
import {
  assertProductionSecurityOrThrow,
  isCloudRunRuntime,
  isHostedFallbackWithoutDb,
  maskSecret,
} from './server/config/securityConfig.ts';
import { checkPgHealth, closePgPool, isPostgresConfigured } from './server/db/pgPool.ts';
import { closeClinicQueue, getQueueStats, startClinicWorker } from './server/queue/jobQueue.ts';
import {
  acquireIdempotencyKey,
  completeIdempotencyKey,
  issuePersistentCsrfToken,
  validatePersistentCsrfToken,
} from './server/repositories/pgSecurityStoreRepo.ts';
import { createPgClinicStoreRouter } from './server/routes/pgClinicStoreRoutes.ts';
import { createPgAssistantEvaluationRouter } from './server/routes/pgAssistantEvaluationRoutes.ts';
import { buildAssistantSummaryList } from './server/repositories/pgAssistantEvaluationsRepo.ts';
import { computeEvaluationTotals } from './src/constants/assistantEvaluationCriteria.ts';
import { createPgCoreRouter } from './server/routes/pgCoreRoutes.ts';
import { createPgExtendedRouter } from './server/routes/pgExtendedRoutes.ts';
import { createPgOpsRouter } from './server/routes/pgOpsRoutes.ts';
import { parseCookieHeader } from './server/auth/productionAuth.ts';
import {
  createPhase4AuthMiddleware,
  createPhase4PlatformRouter,
  PREVIEW_SESSION_COOKIE_NAME,
} from './server/routes/phase4PlatformRoutes.ts';
import { getPrivateStorageHealth, savePrivateDataUrl } from './server/storage/localFileStorage.ts';
import {
  hasLiveMramApiKey,
  hasOtpPlaceholder,
  normalizeBdSmsPhone,
  renderLoginOtpSms,
  resolveSafeMramApiUrl,
} from './server/services/smsDispatchService.ts';
import {
  addDaysToIsoDate,
  getDhakaTodayIso,
  isMaskedPhone,
  maskPhoneNumber,
  probeTcpPort,
  sqlLiteral,
  validateDiscountPolicy,
  validateSchedulingPolicy,
} from './server/utils/policyHelpers.ts';
import { consumeDiscountApprovalToken } from './server/services/discountOtpService.ts';
import type {
  User,
  Branch,
  Patient,
  Appointment,
  CallCenterTask,
  Consultation,
  Prescription,
  TreatmentPackage,
  MasterPackage,
  PackageDeduction,
  Invoice,
  InvoiceRefund,
  DailyClosingReport,
  PaymentRecord,
  ClinicExpense,
  ClinicExpenseCategory,
  InventoryItem,
  StockAdjustment,
  Supplier,
  SupplierPayment,
  PurchaseOrder,
  PurchaseReturn,
  GoodsReceivedNote,
  ReferralCommission,
  AuditEvent,
  UserRole,
  MedicalAttachment,
  SmsGatewayConfig,
  SmsLogRecord,
  SmsTemplate,
  EmailGatewayConfig,
  EmailLogRecord,
  EmailTemplate,
  ClinicRoleDefinition,
  StaffDutyRoster,
  UserSecurityLog,
  ClinicGeneralSettings,
  ClinicSchedulingSettings,
  ClinicSecuritySettings,
  BackupRecord,
  ActiveSessionRecord,
  RxProtocol,
  StoreItem,
  StoreRequisition,
  StoreRequisitionItem,
  StoreInstrument,
  StoreLedgerEntry,
  StoreLedgerSummary,
  InstrumentCondition,
  InstrumentCustodyStatus,
  UserPermissionOverrides,
  ReceptionQueueItem,
  ReceptionQueueStatus,
  ClinicalDeskPresets,
  ProductCatalogOptions,
  SystemHealthStatus,
  StaffDirectoryEmployee,
  StaffDiscountVerifyResult,
  AdvanceWalletTransaction,
  PatientAdvanceWalletSummary,
  PaymentMethod,
  AssistantEvaluation,
} from './src/types/index.ts';
import { computeBundleSessionAllocations } from './server/services/advanceWalletService.ts';
import { normalizeClinicalPresets } from './server/repositories/pgOpsSettingsRepo.ts';
import { normalizeProductCatalogOptions } from './src/constants/productCatalogDefaults.ts';
import { appointmentService } from './apps/api/src/services/appointmentService.js';
import { patientService } from './apps/api/src/services/patientService.js';
import { computeAvailability, scheduleRepository } from './apps/api/src/services/scheduleService.js';
import { catalogService } from './apps/api/src/services/catalogService.js';
import { portalAuthRouter } from './apps/api/src/routes/portalAuth.js';
import { portalApiRouter } from './apps/api/src/routes/portalApi.js';
import { portalService } from './apps/api/src/services/portalService.js';
import { referralsRouter } from './apps/api/src/routes/referrals.js';
import { commissionsRouter } from './apps/api/src/routes/commissions.js';
import { PREVIEW_AUTH_BRIDGE_SYMBOL } from './apps/api/src/middleware/requireAuth.js';
import { errorHandlerMiddleware } from './apps/api/src/middleware/errorHandler.js';

export const app = express();
const portArgIndex = process.argv.indexOf('--port');
const cliPort = portArgIndex !== -1 && process.argv[portArgIndex + 1] ? parseInt(process.argv[portArgIndex + 1], 10) : undefined;
const rawPort = cliPort || (process.env.PORT ? parseInt(process.env.PORT, 10) : 3000);
const PORT = rawPort;

app.disable('x-powered-by');
app.set('trust proxy', process.env.TRUST_PROXY ? Number(process.env.TRUST_PROXY) || 1 : 1);

// Security Headers & Strict Production CORS Allowlist
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=(self)');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; connect-src 'self' https:; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none';"
    );
  } else {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; connect-src 'self' https: http: ws: wss:; frame-src 'self' blob:; object-src 'none'; base-uri 'self';"
    );
  }

  const origin = req.headers.origin;
  if (origin) {
    const allowedOrigins = (process.env.CORS_ORIGIN || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const requestHost = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
    const requestProto = (req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
    const isSameOrigin = Boolean(requestHost && origin === `${requestProto}://${requestHost}`);
    const isAllowed =
      process.env.NODE_ENV !== 'production'
        ? allowedOrigins.length === 0 || allowedOrigins.includes(origin) || isSameOrigin
        : isSameOrigin || allowedOrigins.includes(origin);
    if (isAllowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, x-csrf-token, idempotency-key, X-Branch-Id, Authorization'
      );
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      return res.status(isAllowed ? 204 : 403).end();
    }
  }
  return next();
});

app.use(
  express.json({
    limit: '20mb',
    verify: (req, _res, buf) => {
      if (req.url && req.url.startsWith('/api/v1/webhooks/')) {
        (req as Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      }
    },
  })
);

// Start BullMQ background worker automatically when REDIS_URL is configured (unless disabled for dedicated worker process)
if (isRedisConfigured() && process.env.EMBEDDED_WORKER !== 'false' && process.env.SUOXI_NO_AUTOSTART !== '1') {
  startClinicWorker();
}

// Health check endpoint for VPS LiteSpeed/PM2 monitoring
const handleHealth = async (_req: Request, res: Response) => {
  const pgConfigured = isPostgresConfigured();
  const redisConfigured = isRedisConfigured();
  const [pgHealth, redisHealth, queue] = await Promise.all([
    pgConfigured ? checkPgHealth() : Promise.resolve({ ok: false, error: 'not_configured' }),
    checkRedisHealth(),
    getQueueStats(),
  ]);
  const storage = getPrivateStorageHealth();
  const pgHealthy = !pgConfigured || pgHealth.ok;
  const redisHealthy = !redisConfigured || redisHealth.ok;
  const status = pgHealthy && redisHealthy && storage.ok ? 'ok' : 'degraded';

  return res.status(status === 'ok' ? 200 : 503).json({
    status,
    storageMode: pgConfigured && pgHealth.ok ? 'postgresql' : 'prototype_fallback',
    authMode: isProductionAuthEnabled() ? 'production_session' : 'preview_demo',
    allowRoleSwitcher: isDemoRoleSwitcherAllowed(),
    postgres: pgHealth,
    redis: redisHealth,
    queue,
    privateStorage: storage,
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
};
app.get('/api/v1/health', handleHealth);
app.get('/healthz', handleHealth);

// Preview-only session & credential store (STRICTLY inactive when PostgreSQL is configured or NODE_ENV === 'production')
const previewSessions = new Map<string, User>();
const previewStaffPasswords = new Map<string, string>();
const previewPasswordChangedAt = new Map<string, number>();
const previewMustChangePassword = new Map<string, boolean>();
const previewTwoFactorChallenges = new Map<
  string,
  {
    userId: string;
    otp: string;
    mustChangePassword: boolean;
    attempts: number;
    expiresAt: number;
  }
>();
const previewUserPermissionOverrides = new Map<string, { allow: string[]; deny: string[] }>();

// Phase 4: Production Auth Middleware & Per-Request Session Context
app.use(
  createPhase4AuthMiddleware({
    resolvePreviewUser: (_req, previewSid) => previewSessions.get(previewSid),
  })
);

// In-memory CSRF & Idempotency Store
const validCsrfTokens = new Set<string>();
const idempotencyStore = new Map<string, { statusCode: number; body: unknown }>();

// API-CONV Envelopes
function sendSuccess(res: Response, data: unknown, metaExtras: Record<string, unknown> = {}, statusCode = 200) {
  const requestId = crypto.randomUUID();
  return res.status(statusCode).json({
    data,
    meta: {
      requestId,
      timestamp: new Date().toISOString(),
      ...metaExtras,
    },
  });
}

function sendError(res: Response, statusCode: number, code: string, message: string, details?: unknown) {
  const requestId = crypto.randomUUID();
  return res.status(statusCode).json({
    error: {
      code,
      message,
      details,
      requestId,
    },
  });
}

// -------------------------------------------------------------
// TEMP-PROTOTYPE: In-memory relational store
// (Follows Rule 1: temporary prototype fixture marked TEMP-PROTOTYPE)
// -------------------------------------------------------------

const branches: Branch[] = [
  {
    id: 'br-shantinagar',
    name: 'Shantinagar',
    nameBn: 'শান্তিনগর',
    code: 'SHN',
    address: '',
    city: '',
    phone: '',
    isActive: true,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'br-gulshan',
    name: 'Gulshan Aesthetic Lounge',
    nameBn: 'গুলশান নান্দনিক লাউঞ্জ',
    code: 'GLS',
    address: 'Avenue 2, Block D, Gulshan-1, Dhaka-1212',
    city: 'Dhaka',
    phone: '+88029883344',
    email: 'gulshan@suoxiclinic.com',
    managerName: 'Tareq Mahmud',
    managerPhone: '+8801811887766',
    operatingHours: '10:00 AM - 09:00 PM (Everyday)',
    isActive: true,
    createdAt: '2024-06-01T00:00:00Z',
    updatedAt: '2024-06-01T00:00:00Z',
  },
  {
    id: 'br-uttara',
    name: 'Uttara Skin Care Clinic',
    nameBn: 'উত্তরা স্কিন কেয়ার ক্লিনিক',
    code: 'UTR',
    address: 'Sector 7, Rabindra Sarani, Uttara, Dhaka-1230',
    city: 'Dhaka',
    phone: '+88028954455',
    email: 'uttara@suoxiclinic.com',
    managerName: 'Rashedul Karim',
    managerPhone: '+8801911776655',
    operatingHours: '09:30 AM - 08:00 PM (Sat - Thu)',
    isActive: true,
    createdAt: '2025-02-10T00:00:00Z',
    updatedAt: '2025-02-10T00:00:00Z',
  },
];

function resolvePrototypeBranch(preferredId?: string): Branch {
  if (preferredId) {
    const exact = branches.find((b) => b.id === preferredId);
    if (exact) return exact;
  }
  return branches.find((b) => b.isActive !== false) || branches[0];
}

let currentUser: User = {
  id: 'usr-101',
  employeeId: '0002',
  name: 'Dr. Nusrat Jahan',
  nameBn: 'ডাঃ নুসরাত জাহান',
  email: 'nusrat.jahan@suoxiclinic.com',
  role: 'doctor',
  phone: '+8801711223344',
  branchId: 'br-shantinagar',
  branchName: 'Shantinagar',
  specialization: 'MBBS, DDV, Consultant Aesthetic Dermatologist',
  bmdcRegNo: 'BMDC-A-48921',
};

const initialSeedPatients: Patient[] = [
  {
    id: 'pat-1',
    patientIdCode: 'SKC-000088',
    name: 'Sumaiya Rahman',
    nameBn: 'সুমাইয়া রহমান',
    phone: '+8801712345678',
    email: 'sumaiya.rahman@gmail.com',
    gender: 'female',
    dateOfBirth: '1998-04-12',
    age: 28,
    bloodGroup: 'B+',
    address: 'Shantinagar, Dhaka',
    city: 'Dhaka',
    branchId: 'br-shantinagar',
    allergies: ['Dust', 'Sunscreens with oxybenzone'],
    skinType: 'combination',
    medicalHistory: 'Mild adult hormonal acne, hyperpigmentation on malar cheeks. Undergoing HydraFacial.',
    createdAt: '2026-02-15T10:00:00Z',
    updatedAt: '2026-10-18T10:00:00Z',
  },
  {
    id: 'pat-2',
    patientIdCode: 'SKC-000089',
    name: 'Tanvir Ahmed',
    nameBn: 'তানভীর আহমেদ',
    phone: '+8801812345678',
    email: 'tanvir.ahmed@yahoo.com',
    gender: 'male',
    dateOfBirth: '1992-09-18',
    age: 34,
    bloodGroup: 'O+',
    address: 'Road 12, Banani DOHS, Dhaka',
    city: 'Dhaka',
    branchId: 'br-shantinagar',
    allergies: [],
    skinType: 'oily',
    medicalHistory: 'Enlarged pores, sun damage. Scheduled for Laser Carbon Peel.',
    createdAt: '2026-03-01T11:00:00Z',
    updatedAt: '2026-10-19T05:25:00Z',
  },
  {
    id: 'pat-3',
    patientIdCode: 'SKC-000090',
    name: 'Roxane Begum',
    nameBn: 'রোকসানা বেগম',
    phone: '+8801912345678',
    email: 'roxane.begum@outlook.com',
    gender: 'female',
    dateOfBirth: '1995-11-23',
    age: 31,
    bloodGroup: 'A+',
    address: 'House 14, Road 33, Gulshan-2, Dhaka',
    city: 'Dhaka',
    branchId: 'br-shantinagar',
    allergies: ['Salicylic acid high concentration'],
    skinType: 'sensitive',
    medicalHistory: 'Severe acne scarring, erythema. Scheduled for Acne Scar Revision consultation.',
    createdAt: '2026-04-10T09:00:00Z',
    updatedAt: '2026-10-18T12:00:00Z',
  },
  {
    id: 'pt-1',
    patientIdCode: 'SX-2026-0841',
    name: 'Taslima Akter',
    nameBn: 'তাসলিমা আক্তার',
    phone: '+8801712345678',
    email: 'taslima.akter@gmail.com',
    gender: 'female',
    dateOfBirth: '1994-05-14',
    age: 32,
    bloodGroup: 'B+',
    address: 'Shantinagar, Dhaka',
    city: 'Dhaka',
    branchId: 'br-shantinagar',
    allergies: ['Penicillin', 'Sulfa drugs'],
    skinType: 'combination',
    medicalHistory: 'Mild adult hormonal acne, hyperpigmentation on malar cheeks.',
    createdAt: '2026-01-10T10:00:00Z',
    updatedAt: '2026-10-15T11:00:00Z',
  },
  {
    id: 'pt-2',
    patientIdCode: 'SX-2026-0842',
    name: 'Md. Farhan Chowdhury',
    nameBn: 'মোঃ ফারহান চৌধুরী',
    phone: '+8801819876543',
    email: 'farhan.chowdhury@hotmail.com',
    gender: 'male',
    dateOfBirth: '1988-11-20',
    age: 37,
    bloodGroup: 'O+',
    address: 'Banani Block C, Dhaka',
    city: 'Dhaka',
    branchId: 'br-gulshan',
    allergies: [],
    skinType: 'oily',
    medicalHistory: 'Deep acne scars, requested Carbon Laser treatment.',
    createdAt: '2026-02-01T12:00:00Z',
    updatedAt: '2026-10-14T09:30:00Z',
  },
  {
    id: 'pt-3',
    patientIdCode: 'SX-2026-0843',
    name: 'Sadia Rahman',
    nameBn: 'সাদিয়া রহমান',
    phone: '+8801911223399',
    email: 'sadia.r@yahoo.com',
    gender: 'female',
    dateOfBirth: '1998-03-08',
    age: 28,
    bloodGroup: 'A+',
    address: 'Sector 3, Uttara, Dhaka',
    city: 'Dhaka',
    branchId: 'br-uttara',
    allergies: ['Fragrance in cosmetic creams'],
    skinType: 'sensitive',
    medicalHistory: 'Rosacea flare-ups, dehydration.',
    createdAt: '2026-03-05T14:15:00Z',
    updatedAt: '2026-10-16T08:00:00Z',
  },
  {
    id: 'pt-4',
    patientIdCode: 'SX-2026-0844',
    name: 'Taslima Akhter (Flagged)',
    nameBn: 'তাসলিমা আক্তার',
    phone: '+8801712345678', // Same phone as pt-1
    email: 'taslima.office@corp.bd',
    gender: 'female',
    age: 32,
    city: 'Dhaka',
    branchId: 'br-shantinagar',
    isFlaggedDuplicate: true,
    duplicateReason: 'Exact phone number match with SX-2026-0841 (Taslima Akter). Awaiting manual review.',
    createdAt: '2026-10-14T15:20:00Z',
    updatedAt: '2026-10-14T15:20:00Z',
  },
  {
    id: 'pt-8',
    patientIdCode: 'SX-2026-0848',
    name: 'Ahad',
    nameBn: 'আহাদ',
    phone: '+8801314113022',
    email: 'ahad@example.com',
    gender: 'male',
    age: 31,
    bloodGroup: 'B+',
    address: 'Shantinagar, Dhaka',
    city: 'Dhaka',
    branchId: 'br-shantinagar',
    allergies: [],
    medicalHistory: 'Acne and facial skin assessment.',
    skinType: 'combination',
    createdAt: '2026-10-17T10:00:00Z',
    updatedAt: '2026-10-17T10:00:00Z',
  },
];

const PATIENTS_STORAGE_FILE = path.resolve(process.cwd(), 'storage', 'patients.json');

function loadPersistedPatients(): Patient[] {
  try {
    if (fs.existsSync(PATIENTS_STORAGE_FILE)) {
      const data = fs.readFileSync(PATIENTS_STORAGE_FILE, 'utf-8');
      const loaded = JSON.parse(data);
      if (Array.isArray(loaded) && loaded.length > 0) {
        return loaded;
      }
    }
  } catch (err) {
    console.error('Failed to load persisted patients from disk, using default seed:', err);
  }
  return [...initialSeedPatients];
}

const patients: Patient[] = loadPersistedPatients();

export function savePatientsToDisk(): void {
  try {
    const dir = path.dirname(PATIENTS_STORAGE_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(PATIENTS_STORAGE_FILE, JSON.stringify(patients, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to write patients to disk:', err);
  }
}

// Ensure patients.json is written initially if file didn't exist
try {
  if (!fs.existsSync(PATIENTS_STORAGE_FILE)) {
    savePatientsToDisk();
  }
} catch (e) {
  console.error('Initial patient file sync error:', e);
}

export function syncPatientsToService(): void {
  for (const pt of patients) {
    patientService.upsertPatient({
      id: pt.id,
      patient_code: pt.patientIdCode,
      branch_id: pt.branchId || resolvePrototypeBranch().id,
      full_name: pt.name,
      full_name_bn: pt.nameBn,
      gender: pt.gender as any,
      approximate_age: pt.age,
      blood_group: pt.bloodGroup as any,
      primary_mobile: pt.phone,
      primary_mobile_normalized: pt.phone,
      email: pt.email,
      address: pt.address,
      city: pt.city,
      status: 'active',
      created_at: pt.createdAt,
      updated_at: pt.updatedAt,
    });
  }
}
syncPatientsToService();

// Today is 2026-10-17 Asia/Dhaka
const todayStr = '2026-10-17';
const tomorrowStr = '2026-10-18';

const appointments: Appointment[] = [
  {
    id: 'apt-201',
    patientId: 'pt-1',
    patientName: 'Taslima Akter',
    patientPhone: '+8801712345678',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    doctorId: 'usr-101',
    doctorName: 'Dr. Nusrat Jahan',
    serviceCategory: 'Skin Care',
    serviceName: 'HydraFacial Deluxe + Derma Infusion',
    appointmentDate: todayStr,
    appointmentTime: '11:00',
    durationMinutes: 45,
    status: 'confirmed',
    callReference: 'CR-88910',
    notes: 'Session 2 of 5. Bring previous prescription.',
    createdBy: 'usr-103',
    createdAt: '2026-10-15T10:00:00Z',
    updatedAt: '2026-10-16T09:00:00Z',
  },
  {
    id: 'apt-202',
    patientId: 'pt-2',
    patientName: 'Md. Farhan Chowdhury',
    patientPhone: '+8801819876543',
    branchId: 'br-gulshan',
    branchName: 'Gulshan Aesthetic Lounge',
    doctorId: 'usr-102',
    doctorName: 'Dr. Tanvir Ahmed',
    serviceCategory: 'Laser & Aesthetic',
    serviceName: 'Carbon Laser Peel (Hollywood Peel)',
    appointmentDate: todayStr,
    appointmentTime: '15:30',
    durationMinutes: 60,
    status: 'booked',
    callReference: 'CR-88944',
    createdBy: 'usr-103',
    createdAt: '2026-10-16T11:00:00Z',
    updatedAt: '2026-10-16T11:00:00Z',
  },
  {
    id: 'apt-203',
    patientId: 'pt-3',
    patientName: 'Sadia Rahman',
    patientPhone: '+8801911223399',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    doctorId: 'usr-101',
    doctorName: 'Dr. Nusrat Jahan',
    serviceCategory: 'General Consultation',
    serviceName: 'Aesthetic Dermatology Consultation',
    appointmentDate: tomorrowStr,
    appointmentTime: '12:00',
    durationMinutes: 30,
    status: 'booked',
    callReference: 'CR-89012',
    notes: 'First time consultation for pigmentation and skin texture.',
    createdBy: 'usr-104',
    createdAt: '2026-10-16T14:00:00Z',
    updatedAt: '2026-10-16T14:00:00Z',
  },
  {
    id: 'apt-204',
    patientId: 'pt-1',
    patientName: 'Taslima Akter',
    patientPhone: '+8801712345678',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    doctorId: 'usr-101',
    doctorName: 'Dr. Nusrat Jahan',
    serviceCategory: 'Skin Care',
    serviceName: 'HydraFacial Follow-up & Serum Glow',
    appointmentDate: tomorrowStr,
    appointmentTime: '16:00',
    durationMinutes: 45,
    status: 'booked',
    callReference: 'CR-89045',
    createdBy: 'usr-103',
    createdAt: '2026-10-16T15:00:00Z',
    updatedAt: '2026-10-16T15:00:00Z',
  },
];

// Call Center & CRM Follow-up Tasks
const callTasks: CallCenterTask[] = [
  {
    id: 'ct-1',
    appointmentId: 'apt-203',
    patientId: 'pt-3',
    patientName: 'Sadia Rahman',
    patientPhone: '+8801911223399',
    appointmentDate: tomorrowStr,
    appointmentTime: '12:00',
    doctorName: 'Dr. Nusrat Jahan',
    serviceName: 'Aesthetic Dermatology Consultation',
    branchName: 'Shantinagar',
    callStatus: 'pending',
    smsStatus: 'gateway_accepted',
    callAttempts: 0,
    callNotes: '',
    followupPurpose: 'New Booking Confirmation',
    callOutcome: 'No Answer',
    patientIntent: 'Follow-up Later',
    nextFollowupDate: tomorrowStr,
    nextFollowupTime: '10:00',
  },
  {
    id: 'ct-2',
    appointmentId: 'apt-204',
    patientId: 'pt-1',
    patientName: 'Taslima Akter',
    patientPhone: '+8801712345678',
    appointmentDate: tomorrowStr,
    appointmentTime: '16:00',
    doctorName: 'Dr. Nusrat Jahan',
    serviceName: 'HydraFacial Follow-up & Serum Glow',
    branchName: 'Shantinagar',
    callStatus: 'confirmed',
    smsStatus: 'sent',
    callAttempts: 1,
    callNotes: 'Patient confirmed she will arrive on time with her sister.',
    followupPurpose: 'Treatment Post-Care Follow-up',
    callOutcome: 'Connected',
    patientIntent: 'Appointment Confirmed',
    lastCalledAt: '2026-10-18T09:30:00Z',
    agentName: 'Tania Khan (CRM Agent)',
  },
  {
    id: 'ct-3',
    appointmentId: 'apt-205',
    patientId: 'pt-2',
    patientName: 'Md. Farhan Chowdhury',
    patientPhone: '+8801819876543',
    appointmentDate: tomorrowStr,
    appointmentTime: '18:30',
    doctorName: 'Dr. Tanvir Ahmed',
    serviceName: 'Laser Carbon Peel Consultation',
    branchName: 'Uttara Skin Care Clinic',
    callStatus: 'rescheduled',
    smsStatus: 'gateway_accepted',
    callAttempts: 2,
    callNotes: 'In meeting during 1st call. On 2nd call requested evening callback.',
    followupPurpose: 'Package Session Reminder',
    callOutcome: 'Call Back Requested',
    patientIntent: 'Rescheduled',
    lastCalledAt: '2026-10-18T11:15:00Z',
    agentName: 'Tania Khan (CRM Agent)',
    nextFollowupDate: tomorrowStr,
    nextFollowupTime: '17:00',
    sourceType: 'appointment',
    isAutoGenerated: false,
  },
];

function upsertPreviewFollowupTask(input: {
  patientId: string;
  patientName: string;
  patientPhone: string;
  branchId?: string;
  branchName?: string;
  doctorName: string;
  serviceName: string;
  targetDate: string;
  targetTime?: string;
  followupPurpose: string;
  notes?: string;
  sourceType: 'appointment' | 'consultation' | 'prescription' | 'package_session' | 'manual';
  sourceId: string;
  appointmentId?: string;
  callStatus?: CallCenterTask['callStatus'];
}): CallCenterTask {
  const cleanDate = String(input.targetDate || '').slice(0, 10);
  if (!cleanDate) {
    throw new Error('targetDate is required for follow-up task');
  }
  const resolvedBranch = input.branchName || resolvePrototypeBranch(input.branchId).name;
  const existing = callTasks.find(
    (t) =>
      t.patientId === input.patientId &&
      (t.nextFollowupDate || t.appointmentDate) === cleanDate &&
      t.callStatus !== 'cancelled'
  );

  if (existing) {
    if (input.doctorName) existing.doctorName = input.doctorName;
    if (input.serviceName) existing.serviceName = input.serviceName;
    if (input.followupPurpose) existing.followupPurpose = input.followupPurpose;
    if (!existing.callNotes && input.notes) existing.callNotes = input.notes;
    if (resolvedBranch) existing.branchName = resolvedBranch;
    if (input.branchId) existing.branchId = input.branchId;
    if (input.appointmentId && !existing.appointmentId) {
      existing.appointmentId = input.appointmentId;
    }
    if (!existing.appointmentId) {
      existing.sourceType = input.sourceType;
      existing.sourceId = input.sourceId;
    }
    return existing;
  }

  const created: CallCenterTask = {
    id: `ct-${input.sourceType}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    appointmentId: input.appointmentId || '',
    patientId: input.patientId,
    patientName: input.patientName,
    patientPhone: input.patientPhone,
    appointmentDate: cleanDate,
    appointmentTime: input.targetTime || '11:00',
    doctorName: input.doctorName,
    serviceName: input.serviceName,
    branchId: input.branchId,
    branchName: resolvedBranch,
    callStatus: input.callStatus || 'pending',
    smsStatus: 'pending',
    callAttempts: 0,
    callNotes: input.notes || '',
    followupPurpose: input.followupPurpose,
    patientIntent: input.callStatus === 'confirmed' ? 'Appointment Confirmed' : 'Follow-up Later',
    nextFollowupDate: cleanDate,
    nextFollowupTime: input.targetTime || '11:00',
    sourceType: input.sourceType,
    sourceId: input.sourceId,
    isAutoGenerated: true,
  };
  callTasks.unshift(created);
  return created;
}

const consultations: Consultation[] = [
  {
    id: 'cons-1',
    patientId: 'pt-1',
    patientName: 'Taslima Akter',
    doctorId: 'usr-101',
    doctorName: 'Dr. Nusrat Jahan',
    appointmentId: 'apt-201',
    consultationDate: '2026-10-10',
    chiefComplaints: 'Persistent melasma patches on both cheeks; post-inflammatory hyperpigmentation; dull complexion.',
    examinationNotes: 'Fitzpatrick skin type IV. Moderate epidermal pigmentation. No active acne pustules.',
    clinicalDiagnosis: 'Epidermal Melasma & Post-Inflammatory Hyperpigmentation',
    skinAnalysis: {
      hydration: '38% (Low)',
      pigmentation: 'High (Index 68)',
      elasticity: 'Good',
      sebum: 'Moderate T-zone',
    },
    recommendedProcedures: [
      'HydraFacial MD with GlySal Peel (5 Sessions Package)',
      'Q-Switched Nd:YAG Laser Toning (Alternate weeks)',
      'Strict Broad Spectrum SPF 50+ Sun Protection',
    ],
    nextSessionDate: '2026-10-24', // Doctor sets next session date (Hard rule 2)
    nextSessionNotes: 'Session 3: Evaluate response to HydraFacial and begin low-fluence Nd:YAG toning.',
    prescriptionId: 'rx-1',
    createdAt: '2026-10-10T11:45:00Z',
  },
];

const rxProtocols: RxProtocol[] = [
  {
    id: 'proto-melasma',
    name: 'Epidermal Melasma & Brightening',
    subtitle: 'Q-Switch Laser + Azelaic + Vit C + Strict SPF',
    category: 'Pigmentation & Melasma',
    isActive: true,
    isDefaultBaseline: true,
    diagnosis: 'Epidermal Melasma',
    chiefComplaints: 'Dark brownish patches over bilateral malar cheeks and forehead',
    investigations: "Wood's Lamp / Dermoscopy, TSH / Thyroid Profile, Serum Ferritin",
    examinationNotes: 'Fitzpatrick Type IV, epidermal melanin patch under Wood’s lamp, barrier intact',
    skinType: 'combination',
    targetZones: ['Malar Cheeks', 'Forehead & Glabella'],
    procedures: ['Q-Switched Nd:YAG Laser Toning', 'HydraFacial MD with GlySal Peel'],
    medicines: [
      {
        name: 'Azelaic Acid 20% Derma Cream',
        genericName: 'Azelaic Acid',
        form: 'Cream',
        dosage: 'PM (Night)',
        duration: '60 days',
        instructions: 'Apply pea-sized thin layer on pigmented patches after drying face',
        instructionsBn: 'রাতে মুখ ধোয়ার ২০ মিনিট পর দাগের ওপর পাতলা করে লাগাবেন',
      },
      {
        name: 'Vitamin C 15% + Ferulic Serum',
        genericName: 'L-Ascorbic Acid',
        form: 'Serum',
        dosage: 'AM (Morning)',
        duration: '60 days',
        instructions: '3–4 drops on clean skin before moisturizer and sunscreen',
        instructionsBn: 'সকালে ময়েশ্চারাইজার ও সানস্ক্রিনের আগে ৩–৪ ফোঁটা লাগাবেন',
      },
      {
        name: 'UV Shield Mineral Sunscreen SPF 50+',
        genericName: 'Zinc Oxide + Tinosorb',
        form: 'Sunscreen',
        dosage: 'AM + Noon',
        duration: 'Continuous',
        instructions: 'Two-finger length amount 20 mins before sun exposure',
        instructionsBn: 'রোদে বা চুলার পাশে যাওয়ার ২০ মিনিট আগে ব্যবহার করুন',
      },
      {
        name: 'Tab. Tranexa 250 mg',
        genericName: 'Tranexamic Acid',
        form: 'Tablet',
        dosage: '1+0+1',
        duration: '30 days',
        instructions: 'After meal',
        instructionsBn: 'ভরা পেটে খাবেন',
      },
    ],
    adviceList: [
      'বাইরে বের হওয়ার ২০ মিনিট আগে সানস্ক্রিন SPF 50+ ব্যবহার করুন (প্রতি ৩ ঘণ্টা পর পর)',
      'রান্নাঘরের সরাসরি চুলার তাপ ও রোদ এড়িয়ে চলুন',
      'চিকিৎসকের পরামর্শ ছাড়া কোনো স্টেরয়েড বা ফার্মেসি ক্রিম ব্যবহার করবেন না',
    ],
    sunInstructions: 'Apply 2-finger length broad-spectrum SPF 50+ PA++++ every 3 hours; avoid direct kitchen stove heat.',
    sunInstructionsBn: 'রোদে বা চুলার কাছে যাওয়ার ২০ মিনিট আগে ২-আঙুল পরিমাণ সানস্ক্রিন ব্যবহার করুন।',
    waterLiters: 3.0,
    followUpDays: 14,
    morningRoutine: [
      '1. Gentle pH-balanced Cleanser',
      '2. Antioxidant / Hyaluronic Serum',
      '3. Lightweight Barrier Moisturizer',
      '4. Broad-Spectrum Sunscreen SPF 50+ PA++++',
    ],
    eveningRoutine: [
      '1. Gentle Cleanser',
      '2. Azelaic Acid 20% Thin Layer',
      '3. Ceramide Moisturizer',
    ],
    recommendedFoods: [
      'Amla, Guava, Orange & Lemon (Vitamin C collagen support)',
      'Papaya, Carrots & Tomatoes (Antioxidant lycopene)',
      'Almonds, Walnuts & Chia Seeds (Omega-3 & Vitamin E)',
      'Spinach, Broccoli & Green Leafy Vegetables',
    ],
    prohibitedFoods: [
      'Refined sugar, sweet pastries & sugary carbonated drinks',
      'Deep-fried fast food & trans-fat street snacks',
      'Excessive spicy gravies causing facial flushing',
    ],
    createdBy: 'Dr. Nusrat Jahan',
    updatedAt: '2026-11-17T08:00:00Z',
  },
  {
    id: 'proto-acne',
    name: 'Acne & Sebum Control',
    subtitle: 'Salicylic Peel + Adapalene + Matte SPF',
    category: 'Acne & Sebum',
    isActive: true,
    isDefaultBaseline: false,
    diagnosis: 'Acne Vulgaris (Grade II)',
    chiefComplaints: 'Recurrent facial breakouts, open/closed comedones, and oily T-zone',
    investigations: 'LH / FSH / Testosterone (PCOS Panel), HbA1c / FBS',
    examinationNotes: 'Open & closed comedones with mild inflammatory papules on cheeks and jawline',
    skinType: 'oily',
    targetZones: ['Malar Cheeks', 'Nose & T-Zone', 'Jawline & Submental'],
    procedures: ['Medical Chemical Peel (Salicylic / Glycolic)'],
    medicines: [
      {
        name: 'Salicylic Acid 2% Clarifying Wash',
        genericName: 'Salicylic Acid',
        form: 'Facewash',
        dosage: 'AM + PM',
        duration: '60 days',
        instructions: 'Massage gently for 30 seconds and rinse with cool water',
        instructionsBn: 'সকাল ও রাতে ৩০ সেকেন্ড ম্যাসাজ করে ঠান্ডা পানিতে ধুয়ে ফেলুন',
      },
      {
        name: 'Adapalene 0.1% + Clindamycin Gel',
        genericName: 'Adapalene + Clindamycin',
        form: 'Gel',
        dosage: 'PM (Night)',
        duration: '45 days',
        instructions: 'Apply thin pea-sized layer at bedtime; avoid corners of eyes & nose',
        instructionsBn: 'রাতে ঘুমানোর আগে পাতলা করে লাগান (চোখের কোণা এড়িয়ে চলুন)',
      },
      {
        name: 'Oil-Free Matte Gel Sunscreen SPF 50',
        genericName: 'Non-comedogenic UV Filter',
        form: 'Sunscreen',
        dosage: 'AM (Morning)',
        duration: 'Continuous',
        instructions: 'Apply every morning and reapply if outdoors',
        instructionsBn: 'প্রতিদিন সকালে মুখে ব্যবহার করুন',
      },
      {
        name: 'Cap. Doxycycline 100 mg',
        genericName: 'Doxycycline',
        form: 'Capsule',
        dosage: '0+0+1',
        duration: '14 days',
        instructions: 'After dinner with a full glass of water; stay upright 30 mins',
        instructionsBn: 'রাতের খাবারের পর এক গ্লাস পানি দিয়ে খাবেন',
      },
    ],
    adviceList: [
      'ব্রণ খুঁটবেন বা চাপ দেবেন না—এতে স্থায়ী দাগ বা গর্ত হতে পারে',
      'অতিরিক্ত চিনি, দুধের মিষ্টি ও ভাজাপোড়া খাবার এড়িয়ে চলুন',
      'দৈনিক কমপক্ষে ২.৫–৩ লিটার বিশুদ্ধ পানি পান করুন',
    ],
    sunInstructions: 'Use oil-free non-comedogenic gel sunscreen SPF 50 daily before stepping out.',
    sunInstructionsBn: 'তেলমুক্ত জেল সানস্ক্রিন প্রতিদিন সকালে ব্যবহার করুন।',
    waterLiters: 3.0,
    followUpDays: 14,
    morningRoutine: ['1. Salicylic Acid 2% Wash', '2. Niacinamide Oil-Control Serum', '3. Matte Gel SPF 50'],
    eveningRoutine: ['1. Salicylic Acid 2% Wash', '2. Adapalene + Clindamycin Gel (Pea-sized)', '3. Light Oil-Free Gel'],
    recommendedFoods: [
      'Amla, Guava, Orange & Lemon (Vitamin C collagen support)',
      'Papaya, Carrots & Tomatoes (Antioxidant lycopene)',
      'Almonds, Walnuts & Chia Seeds (Omega-3 & Vitamin E)',
      'Spinach, Broccoli & Green Leafy Vegetables',
    ],
    prohibitedFoods: [
      'High-glycemic sweets, sugary tea/coffee & dairy desserts',
      'Deep-fried snacks & oily fast food',
    ],
    createdBy: 'Dr. Nusrat Jahan',
    updatedAt: '2026-11-17T08:00:00Z',
  },
  {
    id: 'proto-post-laser',
    name: 'Post-CO2 Laser & Scar Recovery',
    subtitle: 'Barrier Repair + HA Serum + Physical SPF',
    category: 'Laser & Scar Recovery',
    isActive: true,
    isDefaultBaseline: false,
    diagnosis: 'Atrophic Acne Scars (Post-Fractional Care)',
    chiefComplaints: 'Rolling and boxcar post-acne scars across malar region',
    investigations: 'CBC, HbA1c / FBS',
    examinationNotes: 'Fitzpatrick Type IV, deep scars suitable for fractional resurfacing; barrier prep needed',
    skinType: 'sensitive',
    targetZones: ['Malar Cheeks', 'Forehead & Glabella'],
    procedures: ['Fractional CO2 Laser Resurfacing', 'Autologous PRP Skin / Hair Therapy'],
    medicines: [
      {
        name: 'Centella + Ceramide Barrier Repair Cream',
        genericName: 'Ceramide NP + Madecassoside',
        form: 'Cream',
        dosage: 'AM + PM',
        duration: '30 days',
        instructions: 'Apply generously to calm redness and support post-procedure healing',
        instructionsBn: 'দিনে ২ বার ত্বক কোমল ও সুরক্ষিত রাখতে লাগান',
      },
      {
        name: 'Hyaluronic Acid 2% + B5 Hydrating Serum',
        genericName: 'Sodium Hyaluronate + Panthenol',
        form: 'Serum',
        dosage: 'AM + PM',
        duration: '60 days',
        instructions: 'Apply on slightly damp skin before moisturizer',
        instructionsBn: 'হালকা ভেজা ত্বকে ২–৩ ফোঁটা ব্যবহার করুন',
      },
      {
        name: 'Mineral Soothing Sunscreen SPF 50+',
        genericName: 'Physical UV Filters',
        form: 'Sunscreen',
        dosage: 'AM + Noon',
        duration: 'Continuous',
        instructions: 'Mandatory post-laser protection every 3 hours',
        instructionsBn: 'লেজারের পর রোদ ও তাপ থেকে বাঁচতে প্রতি ৩ ঘণ্টায় ব্যবহার করুন',
      },
    ],
    adviceList: [
      'লেজার/পিলের পর ৪৮ ঘণ্টা সরাসরি রোদ, গরম ভাপ ও চুলার তাপ এড়িয়ে চলুন',
      'পাঁচ দিন কোনো স্ক্রাব, ফেসওয়াশ বা অ্যাক্টিভ অ্যাসিড ব্যবহার করবেন না',
      'মুখ ঘষে মুছবেন না; নরম তোয়ালে দিয়ে হালকাভাবে মুছুন',
    ],
    sunInstructions: 'Strict photoprotection for 14 days post-laser. Apply mineral SPF 50+ indoors near windows as well.',
    sunInstructionsBn: 'লেজারের পর ১৪ দিন কঠোরভাবে রোদ ও তাপ এড়িয়ে চলুন ও মিনারেল সানস্ক্রিন লাগান।',
    waterLiters: 3.0,
    followUpDays: 7,
    morningRoutine: ['1. Thermal Spring Water Mist / Gentle Wash', '2. Hyaluronic Acid B5 Serum', '3. Ceramide Cream', '4. Mineral SPF 50+'],
    eveningRoutine: ['1. Ultra-Gentle Cleanser', '2. Centella Barrier Repair Balm'],
    recommendedFoods: [
      'Amla, Guava, Orange & Lemon (Vitamin C collagen support)',
      'Papaya, Carrots & Tomatoes (Antioxidant lycopene)',
      'Almonds, Walnuts & Chia Seeds (Omega-3 & Vitamin E)',
    ],
    prohibitedFoods: [
      'Refined sugar, sweet pastries & sugary carbonated drinks',
      'Deep-fried fast food & trans-fat street snacks',
    ],
    createdBy: 'Dr. Nusrat Jahan',
    updatedAt: '2026-11-17T08:00:00Z',
  },
  {
    id: 'proto-hair',
    name: 'Hair Fall & PRP Density Protocol',
    subtitle: 'PRP Therapy + Minoxidil + Biotin Complex',
    category: 'Hair & PRP',
    isActive: true,
    isDefaultBaseline: false,
    diagnosis: 'Androgenetic Alopecia',
    chiefComplaints: 'Progressive hair thinning at crown and frontal hairline for 6 months',
    investigations: 'CBC, Serum Ferritin, Vitamin D3, TSH / Thyroid Profile',
    examinationNotes: 'Positive hair pull test, widening central part, mild scalp seborrhea',
    skinType: 'normal',
    targetZones: ['Scalp'],
    procedures: ['Autologous PRP Skin / Hair Therapy'],
    medicines: [
      {
        name: 'Minoxidil 5% + Finasteride Topical Solution',
        genericName: 'Minoxidil + Finasteride',
        form: 'Lotion',
        dosage: 'PM (Night)',
        duration: '90 days',
        instructions: 'Apply 1 ml directly on dry scalp and massage gently',
        instructionsBn: 'রাতে শুষ্ক স্ক্যাল্পে ১ মিলি লাগিয়ে হালকা ম্যাসাজ করুন',
      },
      {
        name: 'Biotin + Zinc + Amino Hair Support',
        genericName: 'Biotin 10mg Complex',
        form: 'Tablet',
        dosage: '0+1+0',
        duration: '60 days',
        instructions: 'After lunch',
        instructionsBn: 'দুপুরের খাবারের পর ১টি করে খাবেন',
      },
      {
        name: 'Ketoconazole 2% Medicated Scalp Wash',
        genericName: 'Ketoconazole',
        form: 'Facewash',
        dosage: '2x Weekly',
        duration: '30 days',
        instructions: 'Leave foam on scalp for 3–5 minutes before rinsing',
        instructionsBn: 'সপ্তাহে ২ দিন মাথায় ৩–৫ মিনিট রেখে ধুয়ে ফেলুন',
      },
    ],
    adviceList: [
      'PRP সেশনের পর ২৪ ঘণ্টা মাথায় শ্যাম্পু বা তেল ব্যবহার করবেন না',
      'পর্যাপ্ত প্রোটিনসমৃদ্ধ খাবার (ডিম, মাছ, বাদাম) ও পর্যাপ্ত ঘুম নিশ্চিত করুন',
    ],
    sunInstructions: 'Protect scalp from intense midday sun after PRP microneedling for 48 hours.',
    sunInstructionsBn: 'PRP করার পর ৪৮ ঘণ্টা সরাসরি কড়া রোদ এড়িয়ে চলুন।',
    waterLiters: 2.5,
    followUpDays: 30,
    morningRoutine: ['1. Gentle Scalp Care', '2. Post-Breakfast Biotin Supplement'],
    eveningRoutine: ['1. Dry Scalp Application (Minoxidil 1ml)', '2. Gentle Fingertip Massage'],
    recommendedFoods: [
      'Eggs, lean fish, lentils & Greek yogurt (Keratin protein)',
      'Pumpkin seeds, walnuts & spinach (Iron & Zinc)',
    ],
    prohibitedFoods: ['Crash dieting & excess sugary beverages'],
    createdBy: 'Dr. Nusrat Jahan',
    updatedAt: '2026-11-17T08:00:00Z',
  },
];

const prescriptions: Prescription[] = [
  {
    id: 'rx-1',
    prescriptionCode: 'RX-2026-0312',
    patientId: 'pt-1',
    patientName: 'Taslima Akter',
    patientAge: 32,
    patientGender: 'Female',
    doctorId: 'usr-101',
    doctorName: 'Dr. Nusrat Jahan',
    doctorCredentials: 'MBBS, DDV, Consultant Aesthetic Dermatologist (BMDC-A-48921)',
    consultationId: 'cons-1',
    diagnosis: 'Epidermal Melasma & Post-Inflammatory Hyperpigmentation',
    version: 1,
    isFinalized: true,
    language: 'both',
    nextSessionDate: '2026-10-24',
    medicines: [
      {
        id: 'med-1',
        name: 'Azelaic Acid 20% Cream',
        genericName: 'Azelaic Acid',
        form: 'Cream',
        dosage: '0-0-1 (Nightly)',
        duration: '6 weeks',
        instructions: 'Apply a pea-sized amount over pigmented spots at bedtime after gentle cleansing.',
        instructionsBn: 'রাতে মৃদু ফেসওয়াশ দিয়ে মুখ ধোয়ার পর কালো দাগের ওপর লাগাবেন।',
      },
      {
        id: 'med-2',
        name: 'Suoxi Physical Tinted Sunscreen SPF 50+ PA++++',
        genericName: 'Zinc Oxide + Titanium Dioxide',
        form: 'Sunscreen',
        dosage: '1-1-1 (Every 3-4 hours outdoors)',
        duration: 'Continuous',
        instructions: 'Apply 2 finger lengths 20 mins before sun exposure. Reapply even when indoors near windows.',
        instructionsBn: 'রোদে বের হওয়ার ২০ মিনিট আগে দুই আঙুল পরিমাণ মুখে ও গলায় লাগান। প্রতি ৩-৪ ঘণ্টা পর পুনরায় লাগান।',
      },
      {
        id: 'med-3',
        name: 'Glutathione + Vitamin C 500mg Effervescent',
        genericName: 'L-Glutathione & Ascorbic Acid',
        form: 'Tablet',
        dosage: '1-0-0 (Morning)',
        duration: '30 days',
        instructions: 'Dissolve 1 tablet in 200ml drinking water after breakfast.',
        instructionsBn: 'সকালের নাস্তার পর এক গ্লাস (২০০ মিলি) পানিতে একটি ট্যাবলেট গুলিয়ে পান করুন।',
      },
    ],
    lifestyleGuidance: {
      id: 'flg-1',
      prescriptionId: 'rx-1',
      isFrozenSnapshot: true, // Hard Rule 6
      snapshotVersion: 1,
      waterIntakeLiters: 3.0,
      sunProtectionInstructions: 'Wear wide-brimmed hat and UV sunglasses. Avoid direct midday sun between 11 AM - 3 PM. Never cook in high heat without sunscreen.',
      sunProtectionInstructionsBn: 'চওড়া টুপি ও রোদচশমা ব্যবহার করুন। বেলা ১১টা থেকে ৩টা সরাসরি রোদ এড়িয়ে চলুন। সানস্ক্রিন ছাড়া চুলার তাপে রান্না করবেন না।',
      recommendedFoods: [
        'Citrus fruits (Oranges, Guava, Amla - rich in Vitamin C)',
        'Papaya, Pomegranate, Tomatoes (Lycopene for photoprotection)',
        'Green leafy vegetables & Spinach',
        'Almonds & Walnuts (Vitamin E & Omega 3)',
      ],
      recommendedFoodsBn: [
        'টক ফল (কমলা, পেয়ারা, আমলকী - ভিটামিন সি সমৃদ্ধ)',
        'পেঁপে, বেদানা ও টমেটো (ত্বকের প্রাকৃতিক সুরক্ষা)',
        'সবুজ শাকসবজি ও পালং শাক',
        'কাঠবাদাম ও আখরোট',
      ],
      prohibitedFoods: [
        'Excess refined sugars, pastries, and sweet beverages',
        'Deep-fried street foods and trans-fats',
        'Excess spicy oily curries which exacerbate flushing',
      ],
      prohibitedFoodsBn: [
        'অতিরিক্ত চিনি, মিষ্টি ও প্রক্রিয়াজাত পানীয়',
        'ডিপ ফ্রাইড ও অতিরিক্ত তেল-মসলাযুক্ত খাবার',
        'অনিয়মিত ক্যাফেইন ও কোল্ড ড্রিঙ্কস',
      ],
      lifestylePrecautions: [
        'Sleep at least 7-8 hours to aid skin cellular repair',
        'Do not scrub or use harsh abrasive face towels',
        'Avoid sauna, steam rooms, or vigorous workouts for 48h after peel',
      ],
      lifestylePrecautionsBn: [
        'রাতে কমপক্ষে ৭-৮ ঘণ্টা পর্যাপ্ত ঘুম জরুরি',
        'মুখে কখনো শক্তভাবে ঘষাঘষি করবেন না',
        'লেজার বা পিল নেওয়ার ৪৮ ঘণ্টা পর্যন্ত স্টিম বা অতিরিক্ত ঘাম এড়িয়ে চলুন',
      ],
      skincareRoutineMorning: [
        '1. Mild Gentle Gel Cleanser',
        '2. Hyaluronic Acid B5 Hydrating Serum',
        '3. Suoxi Sunscreen SPF 50+',
      ],
      skincareRoutineEvening: [
        '1. Double Cleanse with Micellar Water',
        '2. Azelaic Acid 20% on spots',
        '3. Ceramide Barrier Repair Cream',
      ],
      createdAt: '2026-10-10T11:45:00Z',
    },
    createdAt: '2026-10-10T11:45:00Z',
  },
  {
    id: 'rx-2',
    prescriptionCode: 'RX-2026-0313',
    patientId: 'pt-2',
    patientName: 'Md. Farhan Chowdhury',
    patientAge: 37,
    patientGender: 'Male',
    doctorId: 'usr-101',
    doctorName: 'Dr. Nusrat Jahan',
    doctorCredentials: 'MBBS, DDV, Consultant Aesthetic Dermatologist (BMDC-A-48921)',
    consultationId: 'cons-2',
    diagnosis: 'Severe Ice-Pick Acne Scars & Post-Acne Erythema',
    version: 1,
    isFinalized: true,
    language: 'both',
    nextSessionDate: '2026-11-04',
    medicines: [
      {
        id: 'med-201',
        name: 'Clindamycin Phosphate 1% + Tretinoin 0.025% Gel',
        genericName: 'Clindamycin & Tretinoin',
        form: 'Gel',
        dosage: '0-0-1 (Nightly alternate days)',
        duration: '4 weeks',
        instructions: 'Apply a pea-sized amount over scarred zones before sleep. Avoid eye contour.',
        instructionsBn: 'রাতে ঘুমানোর আগে দাগযুক্ত জায়গায় হালকা করে লাগাবেন। চোখের চারপাশে লাগাবেন না।',
      },
      {
        id: 'med-202',
        name: 'Suoxi Post-Procedure Cica Soothing Recovery Balm',
        genericName: 'Centella Asiatica + Madecassoside 2%',
        form: 'Cream',
        dosage: '1-1-1 (Morning, Noon, Night)',
        duration: '14 days',
        instructions: 'Apply generous layer across treated face to speed up re-epithelialization.',
        instructionsBn: 'মুখের লালচে ভাব ও চামড়ার ক্ষত দ্রুত নিরাময়ের জন্য দিনে ৩ বার হালকা করে লাগান।',
      },
      {
        id: 'med-203',
        name: 'Ultra Matte Non-Comedogenic Sunblock SPF 60 PA++++',
        genericName: 'Micronized Zinc Oxide & Octocrylene',
        form: 'Sunscreen',
        dosage: '1-1-1 (Every 3 hours)',
        duration: 'Continuous',
        instructions: 'Mandatory daytime shield against UV induced post-laser hyperpigmentation.',
        instructionsBn: 'দিনের বেলা লেজার পরবর্তী দাগ প্রতিরোধে প্রতি ৩ ঘণ্টা পর পর অবশ্যই লাগাতে হবে।',
      },
    ],
    lifestyleGuidance: {
      id: 'flg-rx-2',
      prescriptionId: 'rx-2',
      isFrozenSnapshot: true,
      snapshotVersion: 1,
      waterIntakeLiters: 3.5,
      sunProtectionInstructions: 'Strict UV avoidance for 5 days post fractional ablative laser. Wear protective visor.',
      sunProtectionInstructionsBn: 'ফ্র্যাকশনাল লেজারের পর ৫ দিন সরাসরি সূর্যের তাপ ও তীব্র আলো এড়িয়ে চলুন।',
      recommendedFoods: ['Salmon & Omega-3 fish', 'Amla juice & Guava', 'Bone broth for natural collagen'],
      recommendedFoodsBn: ['সামুদ্রিক মাছ ও ওমেগা-৩', 'আমলকী ও পেয়ারা', 'প্রাকৃতিক কোলাজেন সমৃদ্ধ স্যুপ'],
      prohibitedFoods: ['Excess sodium and salty foods', 'Raw unwashed salads', 'Alcohol & tobacco'],
      prohibitedFoodsBn: ['অতিরিক্ত লবণাক্ত খাবার', 'ধূমপান ও অ্যালকোহল', 'তেল ও ঝালযুক্ত খাবার'],
      lifestylePrecautions: ['Do not pick or scratch laser micro-crusts', 'Change pillowcase daily', 'No shaving for 7 days'],
      lifestylePrecautionsBn: ['লেজারের পর ত্বকের খোসা নিজে থেকে উঠতে দিন, ঘষবেন না', 'প্রতিদিন পরিষ্কার বালিশের কভার ব্যবহার করুন'],
      skincareRoutineMorning: ['Gentle Foaming Cleanser', 'Centella Recovery Gel', 'SPF 60 Sunscreen'],
      skincareRoutineEvening: ['Cleansing Milk', 'Cica Soothing Balm'],
      createdAt: '2026-10-18T14:30:00Z',
    },
    createdAt: '2026-10-18T14:30:00Z',
  },
  {
    id: 'rx-3',
    prescriptionCode: 'RX-2026-0314',
    patientId: 'pt-3',
    patientName: 'Sadia Rahman',
    patientAge: 28,
    patientGender: 'Female',
    doctorId: 'usr-102',
    doctorName: 'Dr. Tanvir Ahmed',
    doctorCredentials: 'MBBS, FCPS (Dermatology), Senior Laser Specialist (BMDC-A-51204)',
    consultationId: 'cons-3',
    diagnosis: 'Facial Telangiectasia & Erythematotelangiectatic Rosacea',
    version: 1,
    isFinalized: true,
    language: 'both',
    nextSessionDate: '2026-11-10',
    medicines: [
      {
        id: 'med-301',
        name: 'Metronidazole 0.75% Topical Gel',
        genericName: 'Metronidazole',
        form: 'Gel',
        dosage: '1-0-1 (Morning & Night)',
        duration: '8 weeks',
        instructions: 'Apply thin film to flushed areas of cheeks and nose after gentle cleansing.',
        instructionsBn: 'সকালে ও রাতে মুখ পরিষ্কারের পর গাল ও নাকের লালচে অংশে হালকা প্রলেপ দিন।',
      },
      {
        id: 'med-302',
        name: 'Mineral Tinted Thermal Barrier Cream SPF 50',
        genericName: 'Zinc Oxide 18% + Allantoin',
        form: 'Sunscreen',
        dosage: '1-1-1 (Daytime continuous)',
        duration: 'Continuous',
        instructions: 'Apply every morning to calm thermal flush and block vascular stimulation.',
        instructionsBn: 'রোদে ও গরম আবহাওয়ায় ত্বক শান্ত রাখতে নিয়মিত ব্যবহার করুন।',
      },
    ],
    lifestyleGuidance: {
      id: 'flg-rx-3',
      prescriptionId: 'rx-3',
      isFrozenSnapshot: true,
      snapshotVersion: 1,
      waterIntakeLiters: 3.0,
      sunProtectionInstructions: 'Avoid sudden temperature changes, hot showers, and kitchen steam.',
      sunProtectionInstructionsBn: 'গরম পানির ভাপ, হট শাওয়ার ও রান্নার আগুনের সরাসরি তাপ থেকে দূরে থাকুন।',
      recommendedFoods: ['Cucumber, Coconut water, Mint', 'Flaxseeds, Chia seeds', 'Green vegetables'],
      recommendedFoodsBn: ['শসা, ডাবের পানি ও পুদিনা', 'তিসি ও চিয়া সিড', 'সবুজ শাকসবজি'],
      prohibitedFoods: ['Extremely spicy curries', 'Hot tea/coffee above 60C', 'Red meat and aged cheese'],
      prohibitedFoodsBn: ['অতিরিক্ত গরম চা-কফি', 'ঝাল কারি ও অতিরিক্ত মসলা', 'রেড মিট'],
      lifestylePrecautions: ['Never use harsh exfoliating scrubs', 'Use lukewarm or cool water to wash face'],
      lifestylePrecautionsBn: ['স্ক্রাব বা দানাদার ফেসওয়াশ সম্পূর্ণ নিষেধ', 'ঠাণ্ডা বা স্বাভাবিক তাপমাত্রার পানি দিয়ে মুখ ধোবেন'],
      skincareRoutineMorning: ['Soothing Cleanser', 'Barrier Repair Cream', 'Mineral Sunscreen'],
      skincareRoutineEvening: ['Micellar Gentle Wipe', 'Metronidazole Gel', 'Hydrating Moisturizer'],
      createdAt: '2026-10-20T10:15:00Z',
    },
    createdAt: '2026-10-20T10:15:00Z',
  },
];

const MEDICAL_DOCS_STORAGE_FILE = path.resolve(process.cwd(), 'storage', 'medical-documents.json');

function loadPersistedMedicalDocuments(): MedicalAttachment[] {
  try {
    if (fs.existsSync(MEDICAL_DOCS_STORAGE_FILE)) {
      const raw = fs.readFileSync(MEDICAL_DOCS_STORAGE_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (d: MedicalAttachment) =>
            d &&
            typeof d.id === 'string' &&
            Boolean(d.storagePath || (d.fileUrl && !d.fileUrl.startsWith('/assets/clinical/')))
        );
      }
    }
  } catch (err) {
    console.error('Failed to load persisted medical documents from disk:', err);
  }
  return [];
}

const medicalDocuments: MedicalAttachment[] = loadPersistedMedicalDocuments();

function saveMedicalDocumentsToDisk(): void {
  try {
    const dir = path.dirname(MEDICAL_DOCS_STORAGE_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(MEDICAL_DOCS_STORAGE_FILE, JSON.stringify(medicalDocuments, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to write medical documents to disk:', err);
  }
}

const masterPackages: MasterPackage[] = [
  {
    id: 'mpkg-hydra-4',
    code: 'PKG-HF-04',
    name: 'HydraFacial MD Radiance Protocol',
    nameBn: 'হাইড্রাফেসিয়াল গ্লো প্রোটোকল (৪ সেশন)',
    serviceCategory: 'Facial & Skin Rejuvenation',
    totalSessions: 4,
    regularPriceBDT: 18000,
    packagePriceBDT: 15000,
    savingsBDT: 3000,
    validityMonths: 6,
    minIntervalDays: 14,
    description: 'Deep pore exfoliation, peptide infusion, and LED phototherapy skin rejuvenating course.',
    descriptionBn: 'গভীর ত্বক পরিষ্কার, অ্যান্টিঅক্সিডেন্ট সিরাম ও এলইডি লাইট থেরাপি',
    includedServices: ['HydraFacial Treatment', 'Peptide Infusion Mask', 'LED Phototherapy'],
    isActive: true,
    createdAt: '2026-01-10T10:00:00Z',
  },
  {
    id: 'mpkg-laser-carbon-6',
    code: 'PKG-CL-06',
    name: 'Hollywood Carbon Laser Peel & Toning',
    nameBn: 'হলিউড কার্বন লেজার পিল ও টোনিং (৬ সেশন)',
    serviceCategory: 'Laser & Energy Devices',
    totalSessions: 6,
    regularPriceBDT: 45000,
    packagePriceBDT: 36000,
    savingsBDT: 9000,
    validityMonths: 8,
    minIntervalDays: 21,
    description: 'Nd:YAG Q-switched laser carbon peel for pore shrinkage, oil balance, and hyperpigmentation.',
    descriptionBn: 'কিউ-সুইচড লেজার ও কার্বন লোশন সহযোগে পোর মিনিমাইজেশন ও ব্রাইটনিং',
    includedServices: ['Carbon Laser Peel', 'Laser Toning', 'Soothing Cryo Mask'],
    isActive: true,
    createdAt: '2026-01-12T10:00:00Z',
  },
  {
    id: 'mpkg-co2-scar-4',
    code: 'PKG-CO2-04',
    name: 'Fractional CO2 Laser Acne Scar Revision',
    nameBn: 'ফ্র্যাকশনাল সিও২ লেজার ব্রণ ও দাগ নিরাময় (৪ সেশন)',
    serviceCategory: 'Laser & Energy Devices',
    totalSessions: 4,
    regularPriceBDT: 34000,
    packagePriceBDT: 28000,
    savingsBDT: 6000,
    validityMonths: 6,
    minIntervalDays: 28,
    description: 'Deep ablative fractional resurfacing for pitted acne scars, surgical scars, and skin texturing.',
    descriptionBn: 'গভীর ব্রণের গর্ত ও দাগ দূর করতে চিকিৎসকের ফ্র্যাকশনাল লেজার রিসারফেসিং',
    includedServices: ['Fractional CO2 Laser Resurfacing', 'Post-Care Soothing Recovery Gel'],
    isActive: true,
    createdAt: '2026-01-15T10:00:00Z',
  },
  {
    id: 'mpkg-prp-hair-6',
    code: 'PKG-PRP-06',
    name: 'Autologous PRP Hair Restoration Therapy',
    nameBn: 'পিআরপি চুল পড়া রোধ ও রিগ্রোথ থেরাপি (৬ সেশন)',
    serviceCategory: 'Hair & Scalp Therapy',
    totalSessions: 6,
    regularPriceBDT: 54000,
    packagePriceBDT: 42000,
    savingsBDT: 12000,
    validityMonths: 9,
    minIntervalDays: 28,
    description: 'Platelet-rich plasma cellular activation micro-injections for androgenic alopecia and hair thinning.',
    descriptionBn: 'উচ্চ ঘনত্বের প্লাটিলেট সমৃদ্ধ প্লাজমা থেরাপির মাধ্যমে চুলের গোড়া শক্ত করা',
    includedServices: ['Autologous PRP Scalp Injection', 'Microneedling Mesotherapy', 'Low-Level Laser Therapy Cap'],
    isActive: true,
    createdAt: '2026-01-20T10:00:00Z',
  },
  {
    id: 'mpkg-peel-acne-5',
    code: 'PKG-PEEL-05',
    name: 'Medical Chemical Peel Acne Clearing Protocol',
    nameBn: 'মেডিকেল কেমিক্যাল পিল অ্যাকনে ক্লিয়ারিং (৫ সেশন)',
    serviceCategory: 'Chemical Peels',
    totalSessions: 5,
    regularPriceBDT: 22500,
    packagePriceBDT: 18000,
    savingsBDT: 4500,
    validityMonths: 6,
    minIntervalDays: 14,
    description: 'Targeted salicylic & glycolic dermatological peels for active acne, comedones, and post-inflammatory erythema.',
    descriptionBn: 'স্যালিসিলিক ও গ্লাইকোলিক এসিড ভিত্তিক চিকিৎসকের পরামর্শে অ্যাকনে কন্ট্রোল পিলিং',
    includedServices: ['Medical Salicylic/Glycolic Peel', 'Extraction Comedone Care', 'Hydrating Aloe Compress'],
    isActive: true,
    createdAt: '2026-02-01T10:00:00Z',
  },
  {
    id: 'mpkg-bridal-glow',
    code: 'PKG-BRIDE-GLOW',
    name: 'SUOXI Ultimate Bridal Glow & Red Carpet Protocol',
    nameBn: 'সুওক্সি ব্রাইডাল গ্লো ও রেড কার্পেট প্যাকেজ (৫ সেশন)',
    serviceCategory: 'Combination Packages',
    totalSessions: 5,
    regularPriceBDT: 36000,
    packagePriceBDT: 29000,
    savingsBDT: 7000,
    validityMonths: 4,
    minIntervalDays: 10,
    description: 'Comprehensive pre-wedding aesthetic transformation: 2 HydraFacials + 2 Laser Tonings + 1 Glutathione Drip.',
    descriptionBn: 'বিয়ের আগে সম্পূর্ণ ত্বক উজ্জ্বল ও স্বাস্থ্যকর করার ৫ সেশনের প্রিমিয়াম কম্বিনেশন',
    includedServices: ['2x HydraFacial MD', '2x Q-Switch Laser Toning', '1x IV Glutathione Antioxidant Infusion'],
    isActive: true,
    createdAt: '2026-02-05T10:00:00Z',
  },
];

// Live Reception Check-In Queue (starts empty; populated by live Check-In & Today Appointments)
const receptionQueue: ReceptionQueueItem[] = [];

const packages: TreatmentPackage[] = [
  {
    id: 'pkg-1',
    patientId: 'pt-1',
    patientName: 'Taslima Akter',
    packageName: 'HydraFacial MD Radiance (5-Session Package)',
    serviceCategory: 'Skin Care',
    totalSessions: 5,
    completedSessions: 2,
    remainingSessions: 3,
    priceBDT: 35000.0,
    purchaseDate: '2026-10-01',
    expiryDate: '2027-04-01',
    invoiceId: 'inv-301',
    status: 'active',
  },
  {
    id: 'pkg-2',
    patientId: 'pt-2',
    patientName: 'Md. Farhan Chowdhury',
    packageName: 'Hollywood Carbon Laser Peel (3-Session Pack)',
    serviceCategory: 'Laser & Aesthetic',
    totalSessions: 3,
    completedSessions: 1,
    remainingSessions: 2,
    priceBDT: 24000.0,
    purchaseDate: '2026-09-15',
    expiryDate: '2027-03-15',
    invoiceId: 'inv-302',
    status: 'active',
  },
];

const packageDeductions: PackageDeduction[] = [
  {
    id: 'ded-1',
    packageId: 'pkg-1',
    patientId: 'pt-1',
    sessionNumber: 1,
    deductedAt: '2026-10-02T11:30:00Z',
    therapistId: 'usr-105',
    therapistName: 'Rina Begum (Lead Aesthetician)',
    treatmentNotes: 'Deep pore cleansing, glycolic peel infusion, LED therapy (Red 630nm). Patient tolerated well.',
    machineSettings: 'Vortex Suction Level 2, Blue Light 10 min',
  },
  {
    id: 'ded-2',
    packageId: 'pkg-1',
    patientId: 'pt-1',
    sessionNumber: 2,
    deductedAt: '2026-10-10T12:00:00Z',
    therapistId: 'usr-105',
    therapistName: 'Rina Begum (Lead Aesthetician)',
    treatmentNotes: 'HydraFacial Session 2. Boosted with Britenol brightening ampoule.',
    machineSettings: 'Vortex Suction Level 2.5, Red Light 15 min',
  },
];

const paymentRecords: PaymentRecord[] = [
  {
    id: 'pay-1',
    invoiceId: 'inv-301',
    receiptNumber: 'RCP-2026-0041',
    amountBDT: 20000.0,
    method: 'bkash',
    transactionRef: 'BKH98234789',
    paidAt: '2026-10-01T12:30:00Z',
    receivedBy: 'Shamim Hossain (Cashier)',
    status: 'valid',
  },
  {
    id: 'pay-2',
    invoiceId: 'inv-301',
    receiptNumber: 'RCP-2026-0042',
    amountBDT: 15000.0,
    method: 'card',
    transactionRef: 'VISA-4491-POS',
    paidAt: '2026-10-10T14:00:00Z',
    receivedBy: 'Shamim Hossain (Cashier)',
    status: 'valid',
  },
  {
    id: 'pay-3',
    invoiceId: 'inv-302',
    receiptNumber: 'RCP-2026-0050',
    amountBDT: 12000.0,
    method: 'cash',
    transactionRef: 'CASH-DRAWER-1',
    paidAt: '2026-09-15T15:00:00Z',
    receivedBy: 'Shamim Hossain (Cashier)',
    status: 'valid',
  },
];

const clinicExpenses: ClinicExpense[] = [];
const dailyClosingReports: DailyClosingReport[] = [];
const paymentRefunds: InvoiceRefund[] = [];
const supplierPayments: SupplierPayment[] = [];
const purchaseReturns: PurchaseReturn[] = [];

const invoices: Invoice[] = [
  {
    id: 'inv-301',
    invoiceNumber: 'INV-2026-0591',
    patientId: 'pt-1',
    patientName: 'Taslima Akter',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    items: [
      {
        id: 'it-1',
        description: 'HydraFacial MD Radiance Package (5 Sessions)',
        quantity: 1,
        unitPriceBDT: 35000.0,
        discountBDT: 0.0,
        totalBDT: 35000.0,
      },
    ],
    subtotalBDT: 35000.0,
    vatPercent: 0.0,
    vatAmountBDT: 0.0,
    discountBDT: 0.0,
    totalAmountBDT: 35000.0,
    paidAmountBDT: 35000.0, // Derived from pay-1 (20k) + pay-2 (15k)
    dueAmountBDT: 0.0,
    status: 'paid',
    payments: [],
    createdAt: '2026-10-01T12:00:00Z',
    createdBy: 'Shamim Hossain (Cashier)',
  },
  {
    id: 'inv-302',
    invoiceNumber: 'INV-2026-0592',
    patientId: 'pt-2',
    patientName: 'Md. Farhan Chowdhury',
    branchId: 'br-gulshan',
    branchName: 'Gulshan Aesthetic Lounge',
    items: [
      {
        id: 'it-2',
        description: 'Hollywood Carbon Laser Peel (3 Sessions)',
        quantity: 1,
        unitPriceBDT: 24000.0,
        discountBDT: 0.0,
        totalBDT: 24000.0,
      },
    ],
    subtotalBDT: 24000.0,
    vatPercent: 0.0,
    vatAmountBDT: 0.0,
    discountBDT: 0.0,
    totalAmountBDT: 24000.0,
    paidAmountBDT: 12000.0, // Derived from pay-3 (12k)
    dueAmountBDT: 12000.0,
    status: 'partially_paid',
    payments: [],
    createdAt: '2026-09-15T14:30:00Z',
    createdBy: 'Shamim Hossain (Cashier)',
  },
  {
    id: 'inv-303',
    invoiceNumber: 'INV-2026-0593',
    patientId: 'pt-3',
    patientName: 'Sadia Rahman',
    branchId: 'br-uttara',
    branchName: 'Uttara Skin Care Clinic',
    items: [
      {
        id: 'it-3',
        description: 'Initial Skin Consultation & Diagnostics',
        quantity: 1,
        unitPriceBDT: 2500.0,
        discountBDT: 0.0,
        totalBDT: 2500.0,
      },
      {
        id: 'it-4',
        description: 'Suoxi Physical Tinted Sunscreen SPF 50+',
        quantity: 1,
        unitPriceBDT: 2200.0,
        discountBDT: 200.0,
        totalBDT: 2000.0,
      },
    ],
    subtotalBDT: 4700.0,
    vatPercent: 0.0,
    vatAmountBDT: 0.0,
    discountBDT: 200.0,
    totalAmountBDT: 4500.0,
    paidAmountBDT: 0.0, // No payments yet
    dueAmountBDT: 4500.0,
    status: 'unpaid',
    payments: [],
    createdAt: '2026-10-16T15:45:00Z',
    createdBy: 'Shamim Hossain (Cashier)',
  },
  {
    id: 'inv-304',
    invoiceNumber: 'INV-2026-0594',
    patientId: 'pt-1',
    patientName: 'Sumaiya Rahman',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    items: [
      {
        id: 'it-304-1',
        description: 'Hair Remover',
        quantity: 4,
        unitPriceBDT: 5000.0,
        discountBDT: 10000.0,
        totalBDT: 10000.0,
      },
      {
        id: 'it-304-2',
        description: 'Hair Remover',
        quantity: 2,
        unitPriceBDT: 2000.0,
        discountBDT: 0.0,
        totalBDT: 4000.0,
      },
    ],
    subtotalBDT: 24000.0,
    vatPercent: 0.0,
    vatAmountBDT: 0.0,
    discountBDT: 10000.0,
    totalAmountBDT: 14000.0,
    paidAmountBDT: 14000.0,
    dueAmountBDT: 0.0,
    status: 'paid',
    payments: [],
    createdAt: '2026-10-31T11:20:00Z',
    createdBy: 'Shamim Hossain (Cashier)',
  },
  {
    id: 'inv-305',
    invoiceNumber: 'INV-2026-0595',
    patientId: 'pt-2',
    patientName: 'Tanvir Ahmed',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    items: [
      {
        id: 'it-305-1',
        description: 'HydraFacial MD Radiance Protocol',
        quantity: 1,
        unitPriceBDT: 4500.0,
        discountBDT: 0.0,
        totalBDT: 4500.0,
      },
      {
        id: 'it-305-2',
        description: 'Suoxi Mineral Sunscreen SPF 50+ PA++++',
        quantity: 1,
        unitPriceBDT: 1850.0,
        discountBDT: 0.0,
        totalBDT: 1850.0,
      },
    ],
    subtotalBDT: 6350.0,
    vatPercent: 0.0,
    vatAmountBDT: 0.0,
    discountBDT: 0.0,
    totalAmountBDT: 6350.0,
    paidAmountBDT: 6350.0,
    dueAmountBDT: 0.0,
    status: 'paid',
    payments: [],
    createdAt: '2026-10-31T14:45:00Z',
    createdBy: 'Shamim Hossain (Cashier)',
  },
  {
    id: 'inv-306',
    invoiceNumber: 'INV-2026-0596',
    patientId: 'pt-3',
    patientName: 'Roxane Begum',
    branchId: 'br-gulshan',
    branchName: 'Gulshan Aesthetic Lounge',
    items: [
      {
        id: 'it-306-1',
        description: 'Q-Switched Nd:YAG Laser Melasma Toning',
        quantity: 2,
        unitPriceBDT: 5500.0,
        discountBDT: 1000.0,
        totalBDT: 10000.0,
      },
      {
        id: 'it-306-2',
        description: 'Azelaic Acid 20% DermaCream (30g)',
        quantity: 2,
        unitPriceBDT: 1200.0,
        discountBDT: 0.0,
        totalBDT: 2400.0,
      },
    ],
    subtotalBDT: 13400.0,
    vatPercent: 0.0,
    vatAmountBDT: 0.0,
    discountBDT: 1000.0,
    totalAmountBDT: 12400.0,
    paidAmountBDT: 10000.0,
    dueAmountBDT: 2400.0,
    status: 'partially_paid',
    payments: [],
    createdAt: '2026-10-30T16:10:00Z',
    createdBy: 'Shamim Hossain (Cashier)',
  },
  {
    id: 'inv-307',
    invoiceNumber: 'INV-2026-0597',
    patientId: 'pt-1',
    patientName: 'Taslima Akter',
    branchId: 'br-uttara',
    branchName: 'Uttara Skin Care Clinic',
    items: [
      {
        id: 'it-307-1',
        description: 'Fractional CO2 Laser Resurfacing',
        quantity: 1,
        unitPriceBDT: 8500.0,
        discountBDT: 500.0,
        totalBDT: 8000.0,
      },
      {
        id: 'it-307-2',
        description: 'Mesoestetic Cosmelan 2 Maintenance Depigmentation Cream',
        quantity: 1,
        unitPriceBDT: 16500.0,
        discountBDT: 500.0,
        totalBDT: 16000.0,
      },
    ],
    subtotalBDT: 25000.0,
    vatPercent: 0.0,
    vatAmountBDT: 0.0,
    discountBDT: 1000.0,
    totalAmountBDT: 24000.0,
    paidAmountBDT: 24000.0,
    dueAmountBDT: 0.0,
    status: 'paid',
    payments: [],
    createdAt: '2026-10-28T10:30:00Z',
    createdBy: 'Shamim Hossain (Cashier)',
  },
  {
    id: 'inv-308',
    invoiceNumber: 'INV-2026-0598',
    patientId: 'pt-2',
    patientName: 'Md. Farhan Chowdhury',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    items: [
      {
        id: 'it-308-1',
        description: 'Medical Chemical Peel (Acne Clearing)',
        quantity: 2,
        unitPriceBDT: 3500.0,
        discountBDT: 500.0,
        totalBDT: 6500.0,
      },
      {
        id: 'it-308-2',
        description: 'Centella Asiatica Soothing Barrier Gel',
        quantity: 1,
        unitPriceBDT: 2300.0,
        discountBDT: 0.0,
        totalBDT: 2300.0,
      },
    ],
    subtotalBDT: 9300.0,
    vatPercent: 0.0,
    vatAmountBDT: 0.0,
    discountBDT: 500.0,
    totalAmountBDT: 8800.0,
    paidAmountBDT: 6000.0,
    dueAmountBDT: 2800.0,
    status: 'partially_paid',
    payments: [],
    createdAt: '2026-10-25T13:15:00Z',
    createdBy: 'Shamim Hossain (Cashier)',
  },
  {
    id: 'inv-309',
    invoiceNumber: 'INV-2026-0599',
    patientId: 'pt-3',
    patientName: 'Sadia Rahman',
    branchId: 'br-gulshan',
    branchName: 'Gulshan Aesthetic Lounge',
    items: [
      {
        id: 'it-309-1',
        description: 'Autologous PRP Skin Rejuvenation',
        quantity: 1,
        unitPriceBDT: 8000.0,
        discountBDT: 1000.0,
        totalBDT: 7000.0,
      },
      {
        id: 'it-309-2',
        description: 'SkinCeuticals C E Ferulic Antioxidant Serum',
        quantity: 1,
        unitPriceBDT: 14500.0,
        discountBDT: 500.0,
        totalBDT: 14000.0,
      },
    ],
    subtotalBDT: 22500.0,
    vatPercent: 0.0,
    vatAmountBDT: 0.0,
    discountBDT: 1500.0,
    totalAmountBDT: 21000.0,
    paidAmountBDT: 21000.0,
    dueAmountBDT: 0.0,
    status: 'paid',
    payments: [],
    createdAt: '2026-10-20T12:00:00Z',
    createdBy: 'Shamim Hossain (Cashier)',
  },
];

const inventoryItems: InventoryItem[] = [
  {
    id: 'inv-item-1',
    itemCode: 'SKU-SER-001',
    barcode: '8901234001',
    sku: 'HF-GLYSAL-15',
    name: 'HydraFacial MD GlySal Peel Solution (15% Glycolic + 1.5% Salicylic)',
    category: 'Serums & Peels',
    brand: 'Edge Systems LLC',
    productType: 'consumable',
    currentStock: 18,
    unit: 'bottles',
    reorderLevel: 5,
    unitCostBDT: 4500.0,
    sellingPriceBDT: 7500.0,
    batchNumber: 'GLS-2025-B4',
    expiryDate: '2027-08-30',
    batches: [
      { batchNumber: 'GLS-2025-B4', expiryDate: '2027-08-30', quantity: 18, costPriceBDT: 4500.0, receivedDate: '2026-01-15' }
    ],
    usageProtocol: '5ml per HydraFacial deep extraction step',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    status: 'in_stock',
    isActive: true,
  },
  {
    id: 'inv-item-2',
    itemCode: 'SKU-LAS-002',
    barcode: '8901234002',
    sku: 'CRB-GEL-80',
    name: 'Activated Carbon Cream for Q-Switched Nd:YAG Laser',
    category: 'Laser Consumables',
    brand: 'LaserTech Bio',
    productType: 'consumable',
    currentStock: 4,
    unit: 'tubes',
    reorderLevel: 6,
    unitCostBDT: 3200.0,
    sellingPriceBDT: 5500.0,
    batchNumber: 'CRB-2026-A1',
    expiryDate: '2027-01-15',
    batches: [
      { batchNumber: 'CRB-2026-A1', expiryDate: '2027-01-15', quantity: 4, costPriceBDT: 3200.0, receivedDate: '2026-02-10' }
    ],
    usageProtocol: '3g thin layer applied to face 15 mins before laser pulse',
    branchId: 'br-gulshan',
    branchName: 'Gulshan Aesthetic Lounge',
    status: 'low_stock',
    isActive: true,
  },
  {
    id: 'inv-item-3',
    itemCode: 'SKU-SUN-003',
    barcode: '8901234003',
    sku: 'SX-DERMA-SPF50',
    name: 'Suoxi Physical Tinted Sunscreen SPF 50+ PA++++ (50ml)',
    category: 'Post-Care Creams',
    brand: 'Suoxi DermaLab',
    productType: 'retail',
    currentStock: 35,
    unit: 'tubes',
    reorderLevel: 10,
    unitCostBDT: 1400.0,
    sellingPriceBDT: 2200.0,
    batchNumber: 'SX-SUN-88',
    expiryDate: '2027-11-20',
    batches: [
      { batchNumber: 'SX-SUN-88', expiryDate: '2027-11-20', quantity: 35, costPriceBDT: 1400.0, receivedDate: '2026-03-01' }
    ],
    usageProtocol: 'Prescribed for home use post-laser & chemical peels',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    status: 'in_stock',
    isActive: true,
  },
  {
    id: 'inv-item-4',
    itemCode: 'SKU-DIS-004',
    barcode: '8901234004',
    sku: 'BD-30G-NDL',
    name: 'Sterile 30G Disposable Mesotherapy Needles (Box of 100)',
    category: 'Disposables',
    brand: 'BD Medical',
    productType: 'consumable',
    currentStock: 2,
    unit: 'boxes',
    reorderLevel: 5,
    unitCostBDT: 1800.0,
    sellingPriceBDT: 2500.0,
    batchNumber: 'NDL-30G-77',
    expiryDate: '2028-05-10',
    batches: [
      { batchNumber: 'NDL-30G-77', expiryDate: '2028-05-10', quantity: 2, costPriceBDT: 1800.0, receivedDate: '2025-11-01' }
    ],
    usageProtocol: 'Single-use sterile needles for PRP micro-papules',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    status: 'low_stock',
    isActive: true,
  },
  {
    id: 'inv-item-5',
    itemCode: 'SKU-SER-005',
    barcode: '8901234005',
    sku: 'CE-FERULIC-30',
    name: 'SkinCeuticals C E Ferulic Antioxidant Serum (30ml)',
    category: 'Serums & Peels',
    brand: 'SkinCeuticals',
    productType: 'dual_use',
    currentStock: 12,
    unit: 'bottles',
    reorderLevel: 4,
    unitCostBDT: 14500.0,
    sellingPriceBDT: 19500.0,
    batchNumber: 'SC-FER-902',
    expiryDate: '2027-04-18',
    batches: [
      { batchNumber: 'SC-FER-902', expiryDate: '2027-04-18', quantity: 12, costPriceBDT: 14500.0, receivedDate: '2026-02-20' }
    ],
    usageProtocol: '4-5 drops in morning before moisturizer/sunscreen',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    status: 'in_stock',
    isActive: true,
  },
  {
    id: 'inv-item-6',
    itemCode: 'SKU-INJ-006',
    barcode: '8901234006',
    sku: 'TEOSYAL-RHA2',
    name: 'Teosyal RHA 2 Resilient Hyaluronic Dermal Filler (2x1ml)',
    category: 'Injectables',
    brand: 'Teoxane Laboratories',
    productType: 'consumable',
    currentStock: 6,
    unit: 'boxes',
    reorderLevel: 3,
    unitCostBDT: 24000.0,
    sellingPriceBDT: 38000.0,
    batchNumber: 'TEO-RHA-41',
    expiryDate: '2026-12-15',
    batches: [
      { batchNumber: 'TEO-RHA-41', expiryDate: '2026-12-15', quantity: 6, costPriceBDT: 24000.0, receivedDate: '2026-01-25' }
    ],
    usageProtocol: 'Superficial to medium dermis dynamic wrinkle correction by licensed doctor',
    branchId: 'br-gulshan',
    branchName: 'Gulshan Aesthetic Lounge',
    status: 'in_stock',
    isActive: true,
  },
  {
    id: 'inv-item-7',
    itemCode: 'SKU-CRM-007',
    barcode: '8901234007',
    sku: 'COSMELAN-2',
    name: 'Mesoestetic Cosmelan 2 Maintenance Depigmentation Cream (30g)',
    category: 'Post-Care Creams',
    brand: 'Mesoestetic',
    productType: 'retail',
    currentStock: 9,
    unit: 'tubes',
    reorderLevel: 3,
    unitCostBDT: 16500.0,
    sellingPriceBDT: 22000.0,
    batchNumber: 'MESO-COS2-77',
    expiryDate: '2027-09-10',
    batches: [
      { batchNumber: 'MESO-COS2-77', expiryDate: '2027-09-10', quantity: 9, costPriceBDT: 16500.0, receivedDate: '2026-02-18' }
    ],
    usageProtocol: 'Apply daily according to dermatological depigmentation protocol',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    status: 'in_stock',
    isActive: true,
  },
  {
    id: 'inv-item-8',
    itemCode: 'SKU-CRM-008',
    barcode: '8901234008',
    sku: 'CICA-REPAIR-50',
    name: 'Centella Asiatica Soothing Barrier Recovery Gel (100ml)',
    category: 'Post-Care Creams',
    brand: 'Suoxi DermaLab',
    productType: 'dual_use',
    currentStock: 28,
    unit: 'tubes',
    reorderLevel: 8,
    unitCostBDT: 950.0,
    sellingPriceBDT: 1650.0,
    batchNumber: 'SX-CICA-102',
    expiryDate: '2027-06-30',
    batches: [
      { batchNumber: 'SX-CICA-102', expiryDate: '2027-06-30', quantity: 28, costPriceBDT: 950.0, receivedDate: '2026-03-05' }
    ],
    usageProtocol: 'Post-laser cooling mask & take-home soothing balm',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    status: 'in_stock',
    isActive: true,
  }
];

const suppliers: Supplier[] = [
  {
    id: 'sup-1',
    code: 'SUP-EDGE-01',
    name: 'BioAesthetic Devices & Consumables BD',
    contactPerson: 'Engr. Mahfuzur Rahman',
    phone: '+880 1711-223344',
    email: 'sales@bioaesthetic-bd.com',
    address: 'Suite 4B, Gulshan Tower, Plot 31, Gulshan-2, Dhaka',
    brandsSupplied: ['Edge Systems LLC', 'HydraFacial MD', 'LaserTech Bio'],
    paymentTerms: 'Net 30',
    balanceDueBDT: 45000.0,
    isActive: true,
    createdAt: '2025-10-12T09:00:00Z',
  },
  {
    id: 'sup-2',
    code: 'SUP-DERMA-02',
    name: 'Cosmoceuticals Global Import Ltd.',
    contactPerson: 'Tanima Chowdhury',
    phone: '+880 1819-556677',
    email: 'orders@cosmoceuticals-bd.com',
    address: 'House 14, Road 11, Banani C/A, Dhaka-1213',
    brandsSupplied: ['SkinCeuticals', 'Mesoestetic', 'Obagi'],
    paymentTerms: 'Net 15',
    balanceDueBDT: 120000.0,
    isActive: true,
    createdAt: '2025-11-05T10:30:00Z',
  },
  {
    id: 'sup-3',
    code: 'SUP-MED-03',
    name: 'Apex Surgical & Clinical Disposables',
    contactPerson: 'Md. Shahidul Islam',
    phone: '+880 1912-998877',
    email: 'info@apexsurgical.com.bd',
    address: 'Pritam-Innes Complex, 89 VIP Road, Kakrail, Dhaka',
    brandsSupplied: ['BD Medical', 'Teoxane Laboratories'],
    paymentTerms: 'Cash on Delivery',
    balanceDueBDT: 0.0,
    isActive: true,
    createdAt: '2025-12-01T11:00:00Z',
  },
  {
    id: 'sup-4',
    code: 'SUP-SUOXI-04',
    name: 'Suoxi DermaLab Manufacturing Unit',
    contactPerson: 'Kazi Farhana',
    phone: '+880 1700-112233',
    email: 'lab@suoxiderma.com',
    address: 'BSCIC Industrial Estate, Tongi, Gazipur',
    brandsSupplied: ['Suoxi DermaLab'],
    paymentTerms: 'Advance',
    balanceDueBDT: 0.0,
    isActive: true,
    createdAt: '2026-01-01T08:00:00Z',
  }
];

const purchaseOrders: PurchaseOrder[] = [
  {
    id: 'po-101',
    poNumber: 'PO-2026-081',
    supplierId: 'sup-1',
    supplierName: 'BioAesthetic Devices & Consumables BD',
    orderDate: '2026-10-18',
    expectedDeliveryDate: '2026-10-25',
    items: [
      {
        itemId: 'inv-item-1',
        itemCode: 'SKU-SER-001',
        itemName: 'HydraFacial MD GlySal Peel Solution',
        orderedQty: 20,
        receivedQty: 20,
        unitCostBDT: 4500.0,
        totalBDT: 90000.0,
      },
      {
        itemId: 'inv-item-2',
        itemCode: 'SKU-LAS-002',
        itemName: 'Activated Carbon Cream for Laser',
        orderedQty: 10,
        receivedQty: 10,
        unitCostBDT: 3200.0,
        totalBDT: 32000.0,
      }
    ],
    subtotalBDT: 122000.0,
    taxBDT: 0.0,
    totalBDT: 122000.0,
    status: 'received',
    paymentStatus: 'paid',
    notes: 'Urgent restocking for Shantinagar laser & peel clinic.',
    createdAt: '2026-10-18T10:00:00Z',
    createdBy: 'Sharmin Sultana (Inventory Mgr)',
  },
  {
    id: 'po-102',
    poNumber: 'PO-2026-082',
    supplierId: 'sup-2',
    supplierName: 'Cosmoceuticals Global Import Ltd.',
    orderDate: '2026-10-24',
    expectedDeliveryDate: '2026-11-02',
    items: [
      {
        itemId: 'inv-item-5',
        itemCode: 'SKU-SER-005',
        itemName: 'SkinCeuticals C E Ferulic Antioxidant Serum',
        orderedQty: 15,
        receivedQty: 0,
        unitCostBDT: 14500.0,
        totalBDT: 217500.0,
      },
      {
        itemId: 'inv-item-7',
        itemCode: 'SKU-CRM-007',
        itemName: 'Mesoestetic Cosmelan 2 Maintenance Cream',
        orderedQty: 10,
        receivedQty: 0,
        unitCostBDT: 16500.0,
        totalBDT: 165000.0,
      }
    ],
    subtotalBDT: 382500.0,
    taxBDT: 0.0,
    totalBDT: 382500.0,
    status: 'ordered',
    paymentStatus: 'unpaid',
    notes: 'Imported batch with certificate of analysis (COA) required.',
    createdAt: '2026-10-24T14:30:00Z',
    createdBy: 'Sharmin Sultana (Inventory Mgr)',
  },
  {
    id: 'po-103',
    poNumber: '2600407',
    invoiceNo: '2600407',
    supplierId: 'sup-fm',
    supplierName: 'F.M. Surgical & Scientific Co.',
    orderDate: '2026-10-24',
    expectedDeliveryDate: '2026-10-24',
    items: [
      {
        itemId: 'item-bp-mdf',
        itemCode: 'MDF-BP-01',
        itemName: 'BP Machine MDF',
        orderedQty: 1,
        receivedQty: 1,
        unitCostBDT: 2500.0,
        discountBDT: 0.0,
        totalBDT: 2500.0,
        paidBDT: 2500.0,
        dueBDT: 0.0,
      },
      {
        itemId: 'item-steth-mdf',
        itemCode: 'MDF-ST-02',
        itemName: 'Stethoscope MDF',
        orderedQty: 1,
        receivedQty: 1,
        unitCostBDT: 1000.0,
        discountBDT: 0.0,
        totalBDT: 1000.0,
        paidBDT: 1000.0,
        dueBDT: 0.0,
      },
    ],
    subtotalBDT: 3500.0,
    discountBDT: 0.0,
    taxBDT: 0.0,
    totalBDT: 3500.0,
    paidBDT: 3500.0,
    dueBDT: 0.0,
    status: 'received',
    paymentStatus: 'paid',
    notes: 'Clinical diagnostic equipment received.',
    createdAt: '2026-10-24T09:30:00Z',
    createdBy: 'Sharmin Sultana (Inventory Mgr)',
  },
  {
    id: 'po-104',
    poNumber: '3656565',
    invoiceNo: '3656565',
    supplierId: 'sup-acme',
    supplierName: 'Acme Pharmaceutical',
    orderDate: '2026-10-24',
    expectedDeliveryDate: '2026-10-24',
    items: [
      {
        itemId: 'item-meso-ndl',
        itemCode: 'ACME-NDL-30G',
        itemName: 'Sterile 30G Disposable Mesotherapy Needles',
        orderedQty: 1,
        receivedQty: 1,
        unitCostBDT: 3500.0,
        discountBDT: 0.0,
        totalBDT: 3500.0,
        paidBDT: 3500.0,
        dueBDT: 0.0,
      },
      {
        itemId: 'inv-item-5',
        itemCode: 'SKU-SER-005',
        itemName: 'SkinCeuticals C E Ferulic Antioxidant Serum',
        orderedQty: 1,
        receivedQty: 1,
        unitCostBDT: 1500.0,
        discountBDT: 0.0,
        totalBDT: 1500.0,
        paidBDT: 1500.0,
        dueBDT: 0.0,
      },
      {
        itemId: 'item-teosyal',
        itemCode: 'TEOX-RHA-02',
        itemName: 'Teosyal RHA 2 Resilient Hyaluronic Dermal Filler',
        orderedQty: 1,
        receivedQty: 1,
        unitCostBDT: 3000.0,
        discountBDT: 0.0,
        totalBDT: 3000.0,
        paidBDT: 3000.0,
        dueBDT: 0.0,
      },
    ],
    subtotalBDT: 8000.0,
    discountBDT: 0.0,
    taxBDT: 0.0,
    totalBDT: 8000.0,
    paidBDT: 8000.0,
    dueBDT: 0.0,
    status: 'received',
    paymentStatus: 'paid',
    notes: 'Aesthetic injectables and serum course.',
    createdAt: '2026-10-24T11:15:00Z',
    createdBy: 'Sharmin Sultana (Inventory Mgr)',
  },
  {
    id: 'po-105',
    poNumber: '54687856',
    invoiceNo: '54687856',
    supplierId: 'sup-sqr',
    supplierName: 'Square Pharmaceuticals',
    orderDate: '2026-10-23',
    expectedDeliveryDate: '2026-10-23',
    items: [
      {
        itemId: 'item-centella',
        itemCode: 'SQR-CENT-100',
        itemName: 'Centella Asiatica Soothing Barrier Recovery Gel (100ml)',
        orderedQty: 1,
        receivedQty: 1,
        unitCostBDT: 2300.0,
        discountBDT: 0.0,
        totalBDT: 2300.0,
        paidBDT: 2300.0,
        dueBDT: 0.0,
      },
    ],
    subtotalBDT: 2300.0,
    discountBDT: 0.0,
    taxBDT: 0.0,
    totalBDT: 2300.0,
    paidBDT: 2300.0,
    dueBDT: 0.0,
    status: 'received',
    paymentStatus: 'paid',
    notes: 'Post-laser soothing recovery gel.',
    createdAt: '2026-10-23T14:00:00Z',
    createdBy: 'Sharmin Sultana (Inventory Mgr)',
  },
  {
    id: 'po-106',
    poNumber: '425751',
    invoiceNo: '425751',
    supplierId: 'sup-bex',
    supplierName: 'Beximco Pharmaceuticals Ltd.',
    orderDate: '2026-10-24',
    expectedDeliveryDate: '2026-10-24',
    items: [
      {
        itemId: 'item-sun-tinted',
        itemCode: 'BEX-SUN-50',
        itemName: 'Physical Tinted Sunscreen SPF 50+ PA++++ (50ml)',
        orderedQty: 1,
        receivedQty: 1,
        unitCostBDT: 800.0,
        discountBDT: 0.0,
        totalBDT: 800.0,
        paidBDT: 800.0,
        dueBDT: 0.0,
      },
    ],
    subtotalBDT: 800.0,
    discountBDT: 0.0,
    taxBDT: 0.0,
    totalBDT: 800.0,
    paidBDT: 800.0,
    dueBDT: 0.0,
    status: 'received',
    paymentStatus: 'paid',
    notes: 'Derma sunscreen retail batch.',
    createdAt: '2026-10-24T16:20:00Z',
    createdBy: 'Sharmin Sultana (Inventory Mgr)',
  },
  {
    id: 'po-107',
    poNumber: '2500258',
    invoiceNo: '2500258',
    supplierId: 'sup-tth',
    supplierName: 'Three Trading House',
    orderDate: '2026-10-29',
    expectedDeliveryDate: '2026-10-29',
    items: [
      {
        itemId: 'item-tens-tista',
        itemCode: 'TTH-TENS-01',
        itemName: 'Tens Machine TISTA',
        orderedQty: 20,
        receivedQty: 20,
        unitCostBDT: 4800.0,
        discountBDT: 0.0,
        totalBDT: 96000.0,
        paidBDT: 80000.0,
        dueBDT: 16000.0,
      },
    ],
    subtotalBDT: 96000.0,
    discountBDT: 0.0,
    taxBDT: 0.0,
    totalBDT: 96000.0,
    paidBDT: 80000.0,
    dueBDT: 16000.0,
    status: 'received',
    paymentStatus: 'partial',
    notes: 'Physiotherapy electrotherapy units; ৳16,000 net 30 balance.',
    createdAt: '2026-10-29T10:00:00Z',
    createdBy: 'Sharmin Sultana (Inventory Mgr)',
  },
  {
    id: 'po-108',
    poNumber: '8250211',
    invoiceNo: '8250211',
    supplierId: 'sup-tth',
    supplierName: 'Three Trading House',
    orderDate: '2026-10-20',
    expectedDeliveryDate: '2026-10-20',
    items: [
      {
        itemId: 'item-tth-disp',
        itemCode: 'TTH-DISP-02',
        itemName: 'Three Trading Clinical Disposables Pack',
        orderedQty: 20,
        receivedQty: 20,
        unitCostBDT: 2300.0,
        discountBDT: 0.0,
        totalBDT: 46000.0,
        paidBDT: 46000.0,
        dueBDT: 0.0,
      },
    ],
    subtotalBDT: 46000.0,
    discountBDT: 0.0,
    taxBDT: 0.0,
    totalBDT: 46000.0,
    paidBDT: 46000.0,
    dueBDT: 0.0,
    status: 'received',
    paymentStatus: 'paid',
    notes: 'Clinical disposables batch.',
    createdAt: '2026-10-20T11:45:00Z',
    createdBy: 'Sharmin Sultana (Inventory Mgr)',
  },
  {
    id: 'po-109',
    poNumber: '5461250',
    invoiceNo: '5461250',
    supplierId: 'sup-sqr',
    supplierName: 'Square Pharmaceuticals',
    orderDate: '2026-10-21',
    expectedDeliveryDate: '2026-10-21',
    items: [
      {
        itemId: 'inv-item-7',
        itemCode: 'SKU-CRM-007',
        itemName: 'Mesoestetic Cosmelan 2 Maintenance Depigmentation Cream (30g)',
        orderedQty: 2,
        receivedQty: 2,
        unitCostBDT: 1600.0,
        discountBDT: 0.0,
        totalBDT: 3200.0,
        paidBDT: 3200.0,
        dueBDT: 0.0,
      },
    ],
    subtotalBDT: 3200.0,
    discountBDT: 0.0,
    taxBDT: 0.0,
    totalBDT: 3200.0,
    paidBDT: 3200.0,
    dueBDT: 0.0,
    status: 'received',
    paymentStatus: 'paid',
    notes: 'Direct clinical supply from authorized distributor.',
    createdAt: '2026-10-21T15:20:00Z',
    createdBy: 'Sharmin Sultana (Inventory Mgr)',
  },
];

const goodsReceivedNotes: GoodsReceivedNote[] = [
  {
    id: 'grn-501',
    grnNumber: 'GRN-2026-104',
    poId: 'po-101',
    poNumber: 'PO-2026-081',
    supplierId: 'sup-1',
    supplierName: 'BioAesthetic Devices & Consumables BD',
    receivedDate: '2026-10-25',
    receivedBy: 'Sharmin Sultana (Inventory Mgr)',
    invoiceRefNumber: 'INV-BIO-9924',
    items: [
      {
        itemId: 'inv-item-1',
        itemName: 'HydraFacial MD GlySal Peel Solution',
        batchNumber: 'GLS-2025-B4',
        expiryDate: '2027-08-30',
        receivedQty: 20,
        unitCostBDT: 4500.0,
        condition: 'good',
      },
      {
        itemId: 'inv-item-2',
        itemName: 'Activated Carbon Cream for Laser',
        batchNumber: 'CRB-2026-A1',
        expiryDate: '2027-01-15',
        receivedQty: 10,
        unitCostBDT: 3200.0,
        condition: 'good',
      }
    ],
    totalCostBDT: 122000.0,
    notes: 'Seals intact, temperature log verified during transit.',
    createdAt: '2026-10-25T11:45:00Z',
  }
];

const storeItems: StoreItem[] = [
  {
    id: 'str-item-1',
    itemCode: 'STR-HYG-001',
    name: 'Alcohol Hand Sanitizer Pump (500ml)',
    category: 'Clinical & Hygiene Consumables',
    subCategory: 'Sanitization',
    unit: 'bottles',
    currentStock: 34,
    reorderLevel: 10,
    unitCostBDT: 260,
    vendorName: 'Square Hygiene Supplies',
    storageLocation: 'Rack A1 · Central Store',
    isSellable: false,
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    status: 'in_stock',
    isActive: true,
    createdAt: '2026-10-05T09:00:00Z',
    updatedAt: '2026-11-20T11:00:00Z',
  },
  {
    id: 'str-item-2',
    itemCode: 'STR-HYG-002',
    name: 'Soft Facial Tissue Box (200 Pulls)',
    category: 'Clinical & Hygiene Consumables',
    subCategory: 'Patient Comfort',
    unit: 'boxes',
    currentStock: 48,
    reorderLevel: 15,
    unitCostBDT: 95,
    vendorName: 'Bashundhara Paper Distribution',
    storageLocation: 'Rack A2 · Central Store',
    isSellable: false,
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    status: 'in_stock',
    isActive: true,
    createdAt: '2026-10-05T09:05:00Z',
    updatedAt: '2026-11-22T14:20:00Z',
  },
  {
    id: 'str-item-3',
    itemCode: 'STR-HYG-003',
    name: 'Nitrile Examination Gloves (Powder-Free, M)',
    category: 'Clinical & Hygiene Consumables',
    subCategory: 'PPE & Protection',
    unit: 'boxes',
    currentStock: 7,
    reorderLevel: 8,
    unitCostBDT: 580,
    vendorName: 'MedCare Disposables BD',
    storageLocation: 'Rack B1 · Sterile Shelf',
    isSellable: false,
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    status: 'low_stock',
    isActive: true,
    createdAt: '2026-10-08T10:00:00Z',
    updatedAt: '2026-11-25T16:10:00Z',
  },
  {
    id: 'str-item-4',
    itemCode: 'STR-HYG-004',
    name: 'Sterile Alcohol Prep Pads (100s Pack)',
    category: 'Clinical & Hygiene Consumables',
    subCategory: 'Disinfection',
    unit: 'packs',
    currentStock: 26,
    reorderLevel: 8,
    unitCostBDT: 145,
    vendorName: 'MedCare Disposables BD',
    storageLocation: 'Rack B2 · Sterile Shelf',
    isSellable: false,
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    status: 'in_stock',
    isActive: true,
    createdAt: '2026-10-10T10:00:00Z',
    updatedAt: '2026-11-24T12:00:00Z',
  },
  {
    id: 'str-item-5',
    itemCode: 'STR-INS-005',
    name: 'Laser Safety Protective Goggles (Operator & Patient)',
    category: 'Clinical Instruments & Tools',
    subCategory: 'Laser Protection',
    unit: 'pieces',
    currentStock: 6,
    reorderLevel: 3,
    unitCostBDT: 1850,
    vendorName: 'BioAesthetic Devices & Consumables BD',
    storageLocation: 'Cabinet C1 · Instrument Vault',
    isSellable: false,
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    status: 'in_stock',
    isActive: true,
    createdAt: '2026-10-12T11:30:00Z',
    updatedAt: '2026-11-18T10:15:00Z',
  },
  {
    id: 'str-item-6',
    itemCode: 'STR-OFC-006',
    name: 'Matador Ballpoint Pen (Blue & Black Ink)',
    category: 'Office & Front-Desk Supplies',
    subCategory: 'Writing Stationery',
    unit: 'pieces',
    currentStock: 85,
    reorderLevel: 25,
    unitCostBDT: 12,
    vendorName: 'Dhaka Stationery Mart',
    storageLocation: 'Drawer D1 · Admin Store',
    isSellable: false,
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    status: 'in_stock',
    isActive: true,
    createdAt: '2026-10-14T09:15:00Z',
    updatedAt: '2026-11-21T15:00:00Z',
  },
  {
    id: 'str-item-7',
    itemCode: 'STR-OFC-007',
    name: 'SUOXI Printed Prescription Pad (A5 Bond)',
    category: 'Office & Front-Desk Supplies',
    subCategory: 'Clinical Stationery',
    unit: 'packs',
    currentStock: 4,
    reorderLevel: 5,
    unitCostBDT: 340,
    vendorName: 'PrintCraft Dhaka',
    storageLocation: 'Drawer D2 · Admin Store',
    isSellable: false,
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    status: 'low_stock',
    isActive: true,
    createdAt: '2026-10-15T12:00:00Z',
    updatedAt: '2026-11-26T09:40:00Z',
  },
];

const storeRequisitions: StoreRequisition[] = [
  {
    id: 'str-req-1',
    reqNumber: 'REQ-2026-0001',
    department: 'Consultation Desk',
    roomNumber: 'Room 201 (Dr. Samira)',
    priority: 'normal',
    status: 'pending',
    requestedById: 'usr-102',
    requestedByName: 'Dr. Samira Rahman',
    requestedByRole: 'doctor',
    notes: 'Running low on facial tissue and sanitizer for morning consultation rounds.',
    items: [
      {
        itemId: 'str-item-1',
        itemCode: 'STR-HYG-001',
        itemName: 'Alcohol Hand Sanitizer Pump (500ml)',
        category: 'Clinical & Hygiene Consumables',
        unit: 'bottles',
        requestedQty: 2,
        approvedQty: 2,
        issuedQty: 0,
        unitCostBDT: 260,
      },
      {
        itemId: 'str-item-2',
        itemCode: 'STR-HYG-002',
        itemName: 'Soft Facial Tissue Box (200 Pulls)',
        category: 'Clinical & Hygiene Consumables',
        unit: 'boxes',
        requestedQty: 4,
        approvedQty: 4,
        issuedQty: 0,
        unitCostBDT: 95,
      },
      {
        itemId: 'str-item-6',
        itemCode: 'STR-OFC-006',
        itemName: 'Matador Ballpoint Pen (Blue & Black Ink)',
        category: 'Office & Front-Desk Supplies',
        unit: 'pieces',
        requestedQty: 5,
        approvedQty: 5,
        issuedQty: 0,
        unitCostBDT: 12,
      },
    ],
    totalEstimatedCostBDT: 960,
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    createdAt: '2026-11-27T04:15:00Z',
    updatedAt: '2026-11-27T04:15:00Z',
  },
  {
    id: 'str-req-2',
    reqNumber: 'REQ-2026-0002',
    department: 'Reception & Front Desk',
    roomNumber: 'Main Lobby Desk',
    priority: 'urgent',
    status: 'issued',
    requestedById: 'usr-103',
    requestedByName: 'Tania Sultana',
    requestedByRole: 'receptionist',
    approvedByName: 'Sharmin Sultana',
    approvedAt: '2026-11-26T05:10:00Z',
    issuedByName: 'Sharmin Sultana',
    issuedAt: '2026-11-26T05:25:00Z',
    notes: 'Weekly stationery & guest counter hygiene refill.',
    items: [
      {
        itemId: 'str-item-6',
        itemCode: 'STR-OFC-006',
        itemName: 'Matador Ballpoint Pen (Blue & Black Ink)',
        category: 'Office & Front-Desk Supplies',
        unit: 'pieces',
        requestedQty: 10,
        approvedQty: 10,
        issuedQty: 10,
        unitCostBDT: 12,
      },
      {
        itemId: 'str-item-2',
        itemCode: 'STR-HYG-002',
        itemName: 'Soft Facial Tissue Box (200 Pulls)',
        category: 'Clinical & Hygiene Consumables',
        unit: 'boxes',
        requestedQty: 3,
        approvedQty: 3,
        issuedQty: 3,
        unitCostBDT: 95,
      },
    ],
    totalEstimatedCostBDT: 405,
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    createdAt: '2026-11-26T04:50:00Z',
    updatedAt: '2026-11-26T05:25:00Z',
  },
];

const storeInstruments: StoreInstrument[] = [
  {
    id: 'str-inst-1',
    assetTag: 'AST-INS-001',
    itemId: 'str-item-5',
    name: 'Heine Delta 20T Clinical Dermascope',
    category: 'Diagnostic Instruments',
    serialNumber: 'HD20T-88412',
    condition: 'in_use',
    custodyStatus: 'assigned',
    assignedRoom: 'Consultation Room 201',
    assignedToUserId: 'usr-102',
    assignedToUserName: 'Dr. Samira Rahman',
    assignedAt: '2026-11-01T09:30:00Z',
    purchaseCostBDT: 42000,
    lastServiceDate: '2026-10-15',
    notes: 'Polarized LED dermoscopy unit calibrated.',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    createdAt: '2026-09-10T08:00:00Z',
    updatedAt: '2026-11-01T09:30:00Z',
  },
  {
    id: 'str-inst-2',
    assetTag: 'AST-INS-002',
    name: 'MDF Aneroid BP Apparatus & Stethoscope Set',
    category: 'Vital Diagnostics',
    serialNumber: 'MDF-BP-4190',
    condition: 'in_use',
    custodyStatus: 'assigned',
    assignedRoom: 'Triage & Nurse Station',
    assignedToUserId: 'usr-103',
    assignedToUserName: 'Front Desk Triage',
    assignedAt: '2026-11-10T10:00:00Z',
    purchaseCostBDT: 3800,
    lastServiceDate: '2026-10-20',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    createdAt: '2026-09-12T08:00:00Z',
    updatedAt: '2026-11-10T10:00:00Z',
  },
  {
    id: 'str-inst-3',
    assetTag: 'AST-INS-003',
    name: 'Stainless Micro-Surgical Forceps & Comedone Extractor Kit',
    category: 'Procedural Tools',
    serialNumber: 'SS-KIT-204',
    condition: 'good',
    custodyStatus: 'in_store',
    purchaseCostBDT: 2400,
    lastServiceDate: '2026-11-22',
    notes: 'Autoclaved and sealed in sterile tray.',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    createdAt: '2026-09-18T08:00:00Z',
    updatedAt: '2026-11-22T16:00:00Z',
  },
  {
    id: 'str-inst-4',
    assetTag: 'AST-INS-004',
    name: 'RF Electrocautery Handpiece #2',
    category: 'Procedural Devices',
    serialNumber: 'RFC-1094',
    condition: 'under_repair',
    custodyStatus: 'maintenance',
    purchaseCostBDT: 16500,
    lastServiceDate: '2026-08-14',
    notes: 'Foot-pedal connector loose; sent to biomedical technician.',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    createdAt: '2026-08-01T08:00:00Z',
    updatedAt: '2026-11-24T13:10:00Z',
  },
];

const storeLedgerEntries: StoreLedgerEntry[] = [
  {
    id: 'str-ldg-1',
    itemId: 'str-item-1',
    itemCode: 'STR-HYG-001',
    itemName: 'Alcohol Hand Sanitizer Pump (500ml)',
    category: 'Clinical & Hygiene Consumables',
    movementType: 'stock_in',
    quantityDelta: 40,
    balanceAfter: 40,
    unitCostBDT: 260,
    totalValueBDT: 10400,
    department: 'Central Store',
    referenceNo: 'STK-IN-2026-11',
    reason: 'Monthly hygiene supply procurement from Square Hygiene Supplies',
    performedByName: 'Sharmin Sultana',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    createdAt: '2026-11-04T10:00:00Z',
  },
  {
    id: 'str-ldg-2',
    itemId: 'str-item-6',
    itemCode: 'STR-OFC-006',
    itemName: 'Matador Ballpoint Pen (Blue & Black Ink)',
    category: 'Office & Front-Desk Supplies',
    movementType: 'internal_issue',
    quantityDelta: -10,
    balanceAfter: 85,
    unitCostBDT: 12,
    totalValueBDT: 120,
    department: 'Reception & Front Desk',
    roomNumber: 'Main Lobby Desk',
    referenceNo: 'REQ-2026-0002',
    reason: 'Issued against REQ-2026-0002 to Reception & Front Desk',
    performedByName: 'Sharmin Sultana',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    createdAt: '2026-11-26T05:25:00Z',
  },
  {
    id: 'str-ldg-3',
    itemId: 'str-item-2',
    itemCode: 'STR-HYG-002',
    itemName: 'Soft Facial Tissue Box (200 Pulls)',
    category: 'Clinical & Hygiene Consumables',
    movementType: 'internal_issue',
    quantityDelta: -3,
    balanceAfter: 48,
    unitCostBDT: 95,
    totalValueBDT: 285,
    department: 'Reception & Front Desk',
    roomNumber: 'Main Lobby Desk',
    referenceNo: 'REQ-2026-0002',
    reason: 'Issued against REQ-2026-0002 to Reception & Front Desk',
    performedByName: 'Sharmin Sultana',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    createdAt: '2026-11-26T05:25:00Z',
  },
];

const stockAdjustments: StockAdjustment[] = [
  {
    id: 'stk-adj-1',
    itemId: 'inv-item-1',
    itemName: 'HydraFacial MD GlySal Peel Solution',
    batchNumber: 'GLS-2025-B4',
    adjustmentType: 'clinic_use',
    quantityDelta: -2,
    balanceAfter: 18,
    unitCostBDT: 4500.0,
    reason: 'Consumed during morning clinical treatments.',
    adjustedBy: 'Sharmin Sultana (Inventory Mgr)',
    adjustedAt: '2026-10-15T16:00:00Z',
  },
  {
    id: 'stk-adj-2',
    itemId: 'inv-item-3',
    itemName: 'Suoxi Physical Tinted Sunscreen SPF 50+',
    batchNumber: 'SX-SUN-88',
    adjustmentType: 'tester',
    quantityDelta: -1,
    balanceAfter: 35,
    unitCostBDT: 1400.0,
    reason: 'Issued 1 tube to reception sample display for skin shade matching.',
    adjustedBy: 'Sharmin Sultana (Inventory Mgr)',
    adjustedAt: '2026-10-20T10:30:00Z',
  },
  {
    id: 'stk-adj-3',
    itemId: 'inv-item-4',
    itemName: 'Sterile 30G Disposable Mesotherapy Needles',
    batchNumber: 'NDL-30G-77',
    adjustmentType: 'clinic_use',
    quantityDelta: -1,
    balanceAfter: 2,
    unitCostBDT: 1800.0,
    reason: 'Consumed in PRP scalp restoration procedure suite.',
    adjustedBy: 'Dr. Nusrat Jahan',
    adjustedAt: '2026-10-22T15:00:00Z',
  }
];

const referralCommissions: ReferralCommission[] = [
  {
    id: 'ref-1',
    referrerName: 'Dr. Kazi Mahbubur Rahman',
    referrerType: 'Doctor',
    phone: '+8801722889900',
    patientId: 'pt-1',
    patientName: 'Taslima Akter',
    invoiceId: 'inv-301',
    serviceCategory: 'Skin Care',
    billAmountBDT: 35000.0,
    commissionPercentage: 10.0,
    commissionAmountBDT: 3500.0,
    status: 'approved',
    createdAt: '2026-10-01T13:00:00Z',
  },
  {
    id: 'ref-2',
    referrerName: 'Glamour Lounge Salon & Spa (Partner)',
    referrerType: 'Partner Clinic',
    phone: '+8801844556677',
    patientId: 'pt-2',
    patientName: 'Md. Farhan Chowdhury',
    invoiceId: 'inv-302',
    serviceCategory: 'Laser & Aesthetic',
    billAmountBDT: 24000.0,
    commissionPercentage: 8.0,
    commissionAmountBDT: 1920.0,
    status: 'pending',
    createdAt: '2026-09-15T15:00:00Z',
  },
];

const auditEvents: AuditEvent[] = [
  {
    id: 'aud-1',
    timestamp: '2026-10-10T11:45:00Z',
    userId: 'usr-101',
    userName: 'Dr. Nusrat Jahan',
    userRole: 'doctor',
    action: 'PRESCRIPTION_FINALIZED',
    resourceType: 'prescription',
    resourceId: 'rx-1',
    details: 'Finalized Rx RX-2026-0312 for patient SX-2026-0841. Next session set to 2026-10-24.',
    ipAddress: '192.168.1.45',
    branchId: 'br-shantinagar',
  },
  {
    id: 'aud-2',
    timestamp: '2026-10-10T14:00:00Z',
    userId: 'usr-106',
    userName: 'Shamim Hossain',
    userRole: 'cashier',
    action: 'PAYMENT_RECORDED',
    resourceType: 'invoice',
    resourceId: 'inv-301',
    details: 'Recorded payment of ৳ 15,000.00 via card. Receipt RCP-2026-0042. Invoice marked PAID.',
    ipAddress: '192.168.1.80',
    branchId: 'br-shantinagar',
  },
];

// -------------------------------------------------------------
// Data Store: User Management & Access Control (RBAC)
// -------------------------------------------------------------

const staffUsers: User[] = [
  {
    id: 'usr-100',
    employeeId: '0001',
    name: 'Kabir Ahmed',
    nameBn: 'কবির আহমেদ',
    email: 'director@suoxiclinic.com',
    role: 'super_admin',
    phone: '+8801700000001',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    designation: 'Managing Director & Founder',
    status: 'active',
    lastLoginAt: '2026-11-03T09:15:00Z',
    createdAt: '2025-01-01T00:00:00Z',
  },
  {
    id: 'usr-101',
    employeeId: '0002',
    name: 'Dr. Nusrat Jahan',
    nameBn: 'ডাঃ নুসরাত জাহান',
    email: 'nusrat.jahan@suoxiclinic.com',
    role: 'doctor',
    phone: '+8801711223344',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    designation: 'Senior Consultant Aesthetic Dermatologist',
    specialization: 'MBBS, DDV, Consultant Aesthetic Dermatologist',
    bmdcRegNo: 'BMDC-A-48921',
    consultationFeeBDT: 2000,
    followUpFeeBDT: 1000,
    roomNumber: 'Room 201 (Laser Suite A)',
    signatureUrl: '/assets/signatures/dr_nusrat.png',
    shift: 'morning',
    status: 'active',
    lastLoginAt: '2026-11-03T08:45:00Z',
    createdAt: '2025-02-10T10:00:00Z',
  },
  {
    id: 'usr-102',
    employeeId: '0003',
    name: 'Dr. Farhana Khan',
    nameBn: 'ডাঃ ফারহানা খান',
    email: 'farhana.khan@suoxiclinic.com',
    role: 'doctor',
    phone: '+8801811223355',
    branchId: 'br-gulshan',
    branchName: 'Gulshan Aesthetic Lounge',
    designation: 'Consultant Cosmetic Dermatologist',
    specialization: 'MBBS, FCPS (Dermatology), Facial Aesthetics',
    bmdcRegNo: 'BMDC-A-51204',
    consultationFeeBDT: 2500,
    followUpFeeBDT: 1200,
    roomNumber: 'Room 302 (Anti-Aging Suite)',
    shift: 'evening',
    status: 'active',
    lastLoginAt: '2026-11-02T16:20:00Z',
    createdAt: '2025-03-01T10:00:00Z',
  },
  {
    id: 'usr-108',
    employeeId: '0004',
    name: 'Dr. Tanvir Ahmed',
    nameBn: 'ডাঃ তানভীর আহমেদ',
    email: 'tanvir.ahmed@suoxiclinic.com',
    role: 'doctor',
    phone: '+8801911334455',
    branchId: 'br-uttara',
    branchName: 'Uttara Skin Care Clinic',
    designation: 'Clinical Aesthetician & Trichologist',
    specialization: 'MBBS, MCPS (Derma), Fellow Trichology (UK)',
    bmdcRegNo: 'BMDC-A-62390',
    consultationFeeBDT: 1800,
    followUpFeeBDT: 900,
    roomNumber: 'Room 105 (Trichology Suite)',
    shift: 'full_day',
    status: 'active',
    lastLoginAt: '2026-11-03T10:05:00Z',
    createdAt: '2025-04-15T10:00:00Z',
  },
  {
    id: 'usr-109',
    employeeId: '0005',
    name: 'Sabrina Mostafa',
    nameBn: 'সাবরিনা মোস্তফা',
    email: 'sabrina.m@suoxiclinic.com',
    role: 'doctor',
    phone: '+8801722445566',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    designation: 'Resident Medical Officer (Aesthetic)',
    specialization: 'MBBS, Diploma in Clinical Dermatology',
    bmdcRegNo: 'BMDC-A-70112',
    consultationFeeBDT: 1500,
    followUpFeeBDT: 800,
    roomNumber: 'Room 203 (Consultation)',
    shift: 'morning',
    status: 'active',
    lastLoginAt: '2026-11-03T09:00:00Z',
    createdAt: '2025-06-01T10:00:00Z',
  },
  {
    id: 'usr-105',
    employeeId: '0006',
    name: 'Rina Begum',
    nameBn: 'রিনা বেগম',
    email: 'therapist.rina@suoxiclinic.com',
    role: 'therapist',
    phone: '+8801755443322',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    designation: 'Lead Aesthetic & Laser Therapist',
    certifications: ['HydraFacial MD Certified', 'Q-Switch Laser Specialist', 'Fractional CO2 Operator', 'HIFU Ultra-lift'],
    shift: 'morning',
    roomNumber: 'Treatment Suite 1',
    status: 'active',
    isEvaluationAssistant: true,
    lastLoginAt: '2026-11-03T08:30:00Z',
    createdAt: '2025-01-15T10:00:00Z',
  },
  {
    id: 'usr-110',
    employeeId: '0007',
    name: 'Nasreen Sultana',
    nameBn: 'নাসরিন সুলতানা',
    email: 'nasreen.sultana@suoxiclinic.com',
    role: 'therapist',
    phone: '+8801822334466',
    branchId: 'br-gulshan',
    branchName: 'Gulshan Aesthetic Lounge',
    designation: 'Senior Skin & Laser Therapist',
    certifications: ['HydraFacial MD Certified', 'Chemical Peel Specialist', 'Morpheus8 RF Certified'],
    shift: 'evening',
    roomNumber: 'Treatment Suite 2',
    status: 'active',
    isEvaluationAssistant: true,
    lastLoginAt: '2026-11-02T13:45:00Z',
    createdAt: '2025-02-20T10:00:00Z',
  },
  {
    id: 'usr-111',
    employeeId: '0008',
    name: 'Tania Akter',
    nameBn: 'তানিয়া আক্তার',
    email: 'tania.therapist@suoxiclinic.com',
    role: 'therapist',
    phone: '+8801933445577',
    branchId: 'br-uttara',
    branchName: 'Uttara Skin Care Clinic',
    designation: 'Aesthetic Laser Therapist',
    certifications: ['HydraFacial MD Certified', 'Laser Hair Removal Certified'],
    shift: 'full_day',
    roomNumber: 'Treatment Suite 3',
    status: 'active',
    isEvaluationAssistant: true,
    lastLoginAt: '2026-11-03T09:10:00Z',
    createdAt: '2025-05-10T10:00:00Z',
  },
  {
    id: 'usr-103',
    employeeId: '0009',
    name: 'Fatima Zohra',
    nameBn: 'ফাতিমা জোহরা',
    email: 'reception.shantinagar@suoxiclinic.com',
    role: 'receptionist',
    phone: '+8801799887766',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    designation: 'Front Desk & Patient Relations Executive',
    shift: 'morning',
    status: 'active',
    lastLoginAt: '2026-11-03T08:15:00Z',
    createdAt: '2025-01-10T10:00:00Z',
  },
  {
    id: 'usr-112',
    employeeId: '0010',
    name: 'Mehedi Hasan',
    nameBn: 'মেহেদী হাসান',
    email: 'reception.gulshan@suoxiclinic.com',
    role: 'receptionist',
    phone: '+8801855667788',
    branchId: 'br-gulshan',
    branchName: 'Gulshan Aesthetic Lounge',
    designation: 'Front Desk Executive',
    shift: 'evening',
    status: 'active',
    lastLoginAt: '2026-11-02T14:00:00Z',
    createdAt: '2025-03-12T10:00:00Z',
  },
  {
    id: 'usr-106',
    employeeId: '0011',
    name: 'Shamim Hossain',
    nameBn: 'শামীম হোসেন',
    email: 'accounts@suoxiclinic.com',
    role: 'cashier',
    phone: '+8801844778899',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    designation: 'Senior Cashier & Accounts Officer',
    shift: 'morning',
    status: 'active',
    lastLoginAt: '2026-11-03T08:50:00Z',
    createdAt: '2025-01-12T10:00:00Z',
  },
  {
    id: 'usr-107',
    employeeId: '0012',
    name: 'Sharmin Sultana',
    nameBn: 'শারমিন সুলতানা',
    email: 'inventory@suoxiclinic.com',
    role: 'inventory_manager',
    phone: '+8801966554433',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    designation: 'Pharmacy & Inventory Manager',
    shift: 'full_day',
    status: 'active',
    lastLoginAt: '2026-11-03T09:20:00Z',
    createdAt: '2025-01-15T10:00:00Z',
  },
  {
    id: 'usr-104',
    employeeId: '0013',
    name: 'Tania Khan',
    nameBn: 'তানিয়া খান',
    email: 'callcenter.agent1@suoxiclinic.com',
    role: 'call_center',
    phone: '+8801833221100',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    designation: 'Lead Tele-Triage & Follow-up Agent',
    shift: 'morning',
    status: 'active',
    lastLoginAt: '2026-11-03T08:25:00Z',
    createdAt: '2025-02-01T10:00:00Z',
  },
  {
    id: 'usr-113',
    employeeId: '0014',
    name: 'Farzana Yasmin',
    nameBn: 'ফারজানা ইয়াসমিন',
    email: 'admin.shantinagar@suoxiclinic.com',
    role: 'admin_manager',
    phone: '+8801711998877',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    designation: 'Clinic Operations Manager',
    shift: 'full_day',
    status: 'active',
    lastLoginAt: '2026-11-03T08:00:00Z',
    createdAt: '2025-01-05T10:00:00Z',
  },
];

// Register default preview-only passwords (strictly non-production or Cloud Run preview without PostgreSQL)
if ((process.env.NODE_ENV !== 'production' || isHostedFallbackWithoutDb()) && !isPostgresConfigured()) {
  for (const staff of staffUsers) {
    previewStaffPasswords.set(staff.id, '123456');
    previewPasswordChangedAt.set(staff.id, Date.now());
    previewMustChangePassword.set(staff.id, false);
  }
}

const clinicRoles: ClinicRoleDefinition[] = [
  {
    id: 'super_admin',
    name: 'Super Admin',
    nameBn: 'সুপার অ্যাডমিন',
    description: 'Full unrestricted clinical, financial, security, and branch governance access.',
    userCount: 1,
    permissions: [...ROLE_DEFAULT_PERMISSIONS.super_admin],
    isSystemRole: true,
  },
  {
    id: 'admin_manager',
    name: 'Admin & Operations Manager',
    nameBn: 'অপারেশন ম্যানেজার',
    description: 'Daily clinic operations, staff rosters, reporting, and commission approvals.',
    userCount: 1,
    permissions: [...ROLE_DEFAULT_PERMISSIONS.admin_manager],
    isSystemRole: true,
  },
  {
    id: 'doctor',
    name: 'Doctor & Consultant Specialist',
    nameBn: 'ডাক্তার ও কনসালট্যান্ট',
    description: 'Consultations, digital prescriptions, BMDC signing, and treatment protocols.',
    userCount: 4,
    permissions: [...ROLE_DEFAULT_PERMISSIONS.doctor],
    isSystemRole: true,
  },
  {
    id: 'therapist',
    name: 'Aesthetic Laser Therapist',
    nameBn: 'লেজার ও বিউটি থেরাপিস্ট',
    description: 'Treatment session execution, laser device parameters, and package deductions.',
    userCount: 3,
    permissions: [...ROLE_DEFAULT_PERMISSIONS.therapist],
    isSystemRole: true,
  },
  {
    id: 'receptionist',
    name: 'Front Desk Receptionist',
    nameBn: 'ফ্রন্ট ডেস্ক কর্মকর্তা',
    description: 'Patient registration, fast appointment booking, and walk-in check-ins.',
    userCount: 2,
    permissions: [...ROLE_DEFAULT_PERMISSIONS.receptionist],
    isSystemRole: true,
  },
  {
    id: 'cashier',
    name: 'Cashier & Accounts Executive',
    nameBn: 'ক্যাশিয়ার ও হিসাবরক্ষক',
    description: 'POS invoicing, payment collection, package installments, and daily closing.',
    userCount: 1,
    permissions: [...ROLE_DEFAULT_PERMISSIONS.cashier],
    isSystemRole: true,
  },
  {
    id: 'inventory_manager',
    name: 'Inventory & Pharmacy Manager',
    nameBn: 'ইনভেন্টরি ও ফার্মেসি ম্যানেজার',
    description: 'Stock management, purchase orders, GRN receiving, and clinic store management.',
    userCount: 1,
    permissions: [...ROLE_DEFAULT_PERMISSIONS.inventory_manager],
    isSystemRole: true,
  },
  {
    id: 'call_center',
    name: 'Call Center & CRM Telephony',
    nameBn: 'কল সেন্টার প্রতিনিধি',
    description: 'Tomorrow call list confirmations, follow-up tracking, and SMS reminders.',
    userCount: 1,
    permissions: [...ROLE_DEFAULT_PERMISSIONS.call_center],
    isSystemRole: true,
  },
];

registerRuntimeRbacResolver({
  getRolePermissions: (roleId: string) => {
    const found = clinicRoles.find((r) => r.id === roleId);
    return found ? found.permissions : undefined;
  },
  getUserOverrides: (userId: string) => previewUserPermissionOverrides.get(userId) || { allow: [], deny: [] },
});

function resolvePreviewPermissionsSync(user: User): string[] {
  if (user.role === 'super_admin') return ['*'];
  const roleDef = clinicRoles.find((r) => r.id === user.role);
  const base = roleDef ? roleDef.permissions : ROLE_DEFAULT_PERMISSIONS[user.role] || [];
  const perms = new Set<string>(base);
  const ov = previewUserPermissionOverrides.get(user.id);
  if (ov) {
    const allowList = ov.allow || [];
    const denyList = ov.deny || [];
    const hasMenuOverride =
      allowList.some((p) => p.startsWith('menu:')) ||
      denyList.some((p) => p.startsWith('menu:'));

    if (hasMenuOverride && !perms.has('*') && !perms.has(MENU_CONFIGURED_KEY)) {
      for (const k of materializeMenuPermissionsIfNeeded(Array.from(perms))) {
        perms.add(k);
      }
    }

    for (const p of allowList) perms.add(p);
    if (denyList.length > 0) {
      for (const d of denyList) {
        const [denyDomain] = d.split(':');
        if (perms.has('*')) {
          perms.delete('*');
          for (const k of ALL_PERMISSION_KEYS) perms.add(k);
          perms.add(MENU_CONFIGURED_KEY);
          for (const mk of ALL_MENU_PERMISSION_KEYS) perms.add(mk);
        } else if (denyDomain === 'menu' && perms.has('menu:*')) {
          perms.delete('menu:*');
          perms.add(MENU_CONFIGURED_KEY);
          for (const mk of ALL_MENU_PERMISSION_KEYS) perms.add(mk);
        } else if (denyDomain && perms.has(`${denyDomain}:*`)) {
          perms.delete(`${denyDomain}:*`);
          for (const k of ALL_PERMISSION_KEYS) {
            if (k.startsWith(`${denyDomain}:`)) perms.add(k);
          }
        }
        perms.delete(d);
      }
    }
  }
  return Array.from(perms);
}

function syncPreviewUserPermissionsForRole(roleId: string) {
  for (const u of staffUsers) {
    if (u.role === roleId) {
      u.permissions = resolvePreviewPermissionsSync(u);
    }
  }
  if (currentUser && currentUser.role === roleId) {
    currentUser = { ...currentUser, permissions: resolvePreviewPermissionsSync(currentUser) };
  }
  for (const [sid, sessionUser] of previewSessions.entries()) {
    if (sessionUser.role === roleId) {
      previewSessions.set(sid, { ...sessionUser, permissions: resolvePreviewPermissionsSync(sessionUser) });
    }
  }
}

function syncPreviewUserPermissionsForUser(userId: string) {
  for (const u of staffUsers) {
    if (u.id === userId) {
      u.permissions = resolvePreviewPermissionsSync(u);
    }
  }
  if (currentUser && currentUser.id === userId) {
    currentUser = { ...currentUser, permissions: resolvePreviewPermissionsSync(currentUser) };
  }
  for (const [sid, sessionUser] of previewSessions.entries()) {
    if (sessionUser.id === userId) {
      previewSessions.set(sid, { ...sessionUser, permissions: resolvePreviewPermissionsSync(sessionUser) });
    }
  }
}

const staffRosters: StaffDutyRoster[] = [
  {
    id: 'rst-1',
    staffId: 'usr-101',
    staffName: 'Dr. Nusrat Jahan',
    role: 'doctor',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    date: '2026-11-03',
    shift: 'morning',
    roomNumber: 'Room 201 (Laser Suite A)',
    notes: 'Morning OPD & Fractional CO2 Laser Cases',
  },
  {
    id: 'rst-2',
    staffId: 'usr-109',
    staffName: 'Sabrina Mostafa',
    role: 'doctor',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    date: '2026-11-03',
    shift: 'morning',
    roomNumber: 'Room 203 (Consultation)',
    notes: 'Initial Assessment & Skin Analysis',
  },
  {
    id: 'rst-3',
    staffId: 'usr-105',
    staffName: 'Rina Begum',
    role: 'therapist',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    date: '2026-11-03',
    shift: 'morning',
    roomNumber: 'Treatment Suite 1',
    assignedDoctorName: 'Dr. Nusrat Jahan',
    notes: 'HydraFacial MD & Carbon Laser Peels',
  },
  {
    id: 'rst-4',
    staffId: 'usr-102',
    staffName: 'Dr. Farhana Khan',
    role: 'doctor',
    branchId: 'br-gulshan',
    branchName: 'Gulshan Aesthetic Lounge',
    date: '2026-11-03',
    shift: 'evening',
    roomNumber: 'Room 302 (Anti-Aging Suite)',
    notes: 'Evening Botox & Dermal Fillers consultation',
  },
  {
    id: 'rst-5',
    staffId: 'usr-110',
    staffName: 'Nasreen Sultana',
    role: 'therapist',
    branchId: 'br-gulshan',
    branchName: 'Gulshan Aesthetic Lounge',
    date: '2026-11-03',
    shift: 'evening',
    roomNumber: 'Treatment Suite 2',
    assignedDoctorName: 'Dr. Farhana Khan',
    notes: 'Morpheus8 RF & Chemical Peel sessions',
  },
  {
    id: 'rst-6',
    staffId: 'usr-108',
    staffName: 'Dr. Tanvir Ahmed',
    role: 'doctor',
    branchId: 'br-uttara',
    branchName: 'Uttara Skin Care Clinic',
    date: '2026-11-03',
    shift: 'full_day',
    roomNumber: 'Room 105 (Trichology Suite)',
    notes: 'Full Day Trichology & PRP Therapy sessions',
  },
  {
    id: 'rst-7',
    staffId: 'usr-111',
    staffName: 'Tania Akter',
    role: 'therapist',
    branchId: 'br-uttara',
    branchName: 'Uttara Skin Care Clinic',
    date: '2026-11-03',
    shift: 'full_day',
    roomNumber: 'Treatment Suite 3',
    assignedDoctorName: 'Dr. Tanvir Ahmed',
    notes: 'Laser Hair Reduction & HydraFacial',
  },
];

const userSecurityLogs: UserSecurityLog[] = [
  {
    id: 'sec-1',
    userId: 'usr-100',
    userName: 'Kabir Ahmed',
    role: 'super_admin',
    action: 'LOGIN',
    ipAddress: '103.114.98.24',
    deviceInfo: 'Chrome 122 (Windows 11, Dhaka)',
    status: 'success',
    details: 'Successful administrator two-factor authentication',
    timestamp: '2026-11-03T09:15:10Z',
  },
  {
    id: 'sec-2',
    userId: 'usr-101',
    userName: 'Dr. Nusrat Jahan',
    role: 'doctor',
    action: 'LOGIN',
    ipAddress: '192.168.1.45',
    deviceInfo: 'Safari (iPad Pro, Shantinagar Clinic Wi-Fi)',
    status: 'success',
    details: 'Doctor session authenticated for OPD consultations',
    timestamp: '2026-11-03T08:45:22Z',
  },
  {
    id: 'sec-3',
    userId: 'usr-106',
    userName: 'Shamim Hossain',
    role: 'cashier',
    action: 'LOGIN',
    ipAddress: '192.168.1.80',
    deviceInfo: 'Chrome 120 (POS Terminal 1, Shantinagar)',
    status: 'success',
    details: 'Cashier session initiated for morning shift',
    timestamp: '2026-11-03T08:50:01Z',
  },
  {
    id: 'sec-4',
    userId: 'usr-105',
    userName: 'Rina Begum',
    role: 'therapist',
    action: 'LOGIN',
    ipAddress: '192.168.1.92',
    deviceInfo: 'Edge (Laser Console Tablet, Shantinagar)',
    status: 'success',
    details: 'Therapist session logged in for morning treatments',
    timestamp: '2026-11-03T08:30:14Z',
  },
  {
    id: 'sec-5',
    userId: 'usr-100',
    userName: 'Kabir Ahmed',
    role: 'super_admin',
    action: 'ROLE_CHANGED',
    ipAddress: '103.114.98.24',
    deviceInfo: 'Chrome 122 (Windows 11)',
    status: 'success',
    details: 'Promoted Sabrina Mostafa from doctor to resident specialist with extended slot privileges',
    timestamp: '2026-11-02T17:30:00Z',
  },
  {
    id: 'sec-6',
    userId: 'usr-110',
    userName: 'Nasreen Sultana',
    role: 'therapist',
    action: 'PASSWORD_RESET',
    ipAddress: '103.205.71.18',
    deviceInfo: 'Chrome Mobile (Android 14, Dhaka)',
    status: 'success',
    details: 'Password successfully changed via secure SMS OTP',
    timestamp: '2026-11-02T13:40:00Z',
  },
  {
    id: 'sec-7',
    userId: 'usr-104',
    userName: 'Tania Khan',
    role: 'call_center',
    action: 'LOGIN',
    ipAddress: '192.168.1.112',
    deviceInfo: 'Chrome 122 (Call Center Station 3)',
    status: 'success',
    details: 'Call center shift login confirmed',
    timestamp: '2026-11-03T08:25:00Z',
  },
  {
    id: 'sec-8',
    userId: 'usr-112',
    userName: 'Mehedi Hasan',
    role: 'receptionist',
    action: 'LOGIN',
    ipAddress: '192.168.2.15',
    deviceInfo: 'Firefox (Reception Desk, Gulshan Branch)',
    status: 'success',
    details: 'Front desk terminal access authenticated',
    timestamp: '2026-11-02T13:58:00Z',
  },
  {
    id: 'sec-9',
    userId: 'usr-107',
    userName: 'Sharmin Sultana',
    role: 'inventory_manager',
    action: 'EXPORT_DATA',
    ipAddress: '192.168.1.66',
    deviceInfo: 'Chrome 121 (Inventory Backoffice)',
    status: 'success',
    details: 'Monthly consumable stock depletion audit exported to CSV',
    timestamp: '2026-11-01T18:15:00Z',
  },
  {
    id: 'sec-10',
    userId: 'usr-103',
    userName: 'Fatima Zohra',
    role: 'receptionist',
    action: 'PERMISSION_OVERRIDE',
    ipAddress: '192.168.1.10',
    deviceInfo: 'Chrome 122 (Front Desk, Shantinagar)',
    status: 'flagged',
    details: 'Attempted to edit locked financial invoice without cashier clearance; rejected',
    timestamp: '2026-11-01T11:20:00Z',
  },
];

// -------------------------------------------------------------
// Data Store: Security & System Settings
// -------------------------------------------------------------

let generalSettings: ClinicGeneralSettings = {
  clinicName: 'SUOXI Skin Care & Aesthetic Center',
  clinicNameBn: 'সুঅক্সি স্কিন কেয়ার অ্যান্ড নান্দনিক কেন্দ্র',
  tagline: 'Premier Aesthetic Dermatology & Laser Center in Dhaka',
  binNumber: 'BIN-003847291-0101',
  tradeLicenseNo: 'TRAD/DNCC/048192/2024',
  vatPercent: 5.0,
  currency: 'BDT',
  currencySymbol: '৳',
  timezone: 'Asia/Dhaka',
  primaryHelpline: '+8801711223344',
  supportEmail: 'care@suoxiclinic.com',
  invoicePrefix: 'INV-2026-',
  posFooterNotes: 'Thank you for trusting SUOXI. Aesthetic treatments require post-procedure SPF sunblock compliance. Medicines once sold cannot be returned.',
  primaryAddress: '',
};

let schedulingSettings: ClinicSchedulingSettings = {
  defaultSlotDurationMinutes: 30,
  patientBufferMinutes: 5,
  operatingStartTime: '09:00',
  operatingEndTime: '20:30',
  maxAdvanceBookingDays: 30,
  allowWalkInOverlap: true,
  teleTriageMandatory: false,
  autoSendSmsReminder24h: true,
};

let securitySettings: ClinicSecuritySettings = {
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
  maskPatientMobileInCallCenter: true,
};

portalService.setSecurityPolicyProvider(() => securitySettings);

let clinicalPresets: ClinicalDeskPresets = normalizeClinicalPresets({});
let productCatalogOptions: ProductCatalogOptions = normalizeProductCatalogOptions({});

// Persistent 300+ Staff Employee Directory & Preview Manager OTP Store
const STAFF_DIRECTORY_STORAGE_FILE = path.resolve(process.cwd(), 'storage', 'staff-directory.json');

function loadPersistedStaffDirectory(): StaffDirectoryEmployee[] {
  try {
    if (fs.existsSync(STAFF_DIRECTORY_STORAGE_FILE)) {
      const raw = fs.readFileSync(STAFF_DIRECTORY_STORAGE_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch (err) {
    console.error('Failed to load staff directory from disk:', err);
  }
  return [];
}

const staffEmployeeDirectory: StaffDirectoryEmployee[] = loadPersistedStaffDirectory();

function saveStaffDirectoryToDisk(): void {
  try {
    const dir = path.dirname(STAFF_DIRECTORY_STORAGE_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(STAFF_DIRECTORY_STORAGE_FILE, JSON.stringify(staffEmployeeDirectory, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to write staff directory to disk:', err);
  }
}

// Persistent Patient Prepaid Advance Wallet Ledger (Preview/File Fallback)
const ADVANCE_WALLET_STORAGE_FILE = path.resolve(process.cwd(), 'storage', 'advance-wallet.json');

function loadPersistedAdvanceWallet(): AdvanceWalletTransaction[] {
  try {
    if (fs.existsSync(ADVANCE_WALLET_STORAGE_FILE)) {
      const raw = fs.readFileSync(ADVANCE_WALLET_STORAGE_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch (err) {
    console.error('Failed to load advance wallet ledger from disk:', err);
  }
  return [];
}

const advanceWalletTransactions: AdvanceWalletTransaction[] = loadPersistedAdvanceWallet();

function saveAdvanceWalletToDisk(): void {
  try {
    const dir = path.dirname(ADVANCE_WALLET_STORAGE_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(ADVANCE_WALLET_STORAGE_FILE, JSON.stringify(advanceWalletTransactions, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to write advance wallet ledger to disk:', err);
  }
}

function derivePreviewPatientWallet(patientId: string): PatientAdvanceWalletSummary {
  const txList = advanceWalletTransactions
    .filter((t) => t.patientId === patientId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  let credits = 0;
  let debits = 0;
  for (const tx of txList) {
    if (tx.type === 'deposit' || tx.type === 'reversal') {
      credits += Number(tx.amountBDT || 0);
    } else if (tx.type === 'deduction' || tx.type === 'refund') {
      debits += Number(tx.amountBDT || 0);
    }
  }
  return {
    patientId,
    balanceBDT: Math.max(0, Number((credits - debits).toFixed(2))),
    totalDepositedBDT: Number(credits.toFixed(2)),
    totalDeductedBDT: Number(debits.toFixed(2)),
    transactions: txList,
  };
}

function deductPreviewAdvanceWallet(params: {
  patient: Patient;
  branchId: string;
  branchName: string;
  amountBDT: number;
  invoiceId: string;
  invoiceNumber: string;
  notes?: string;
  actorName: string;
}): AdvanceWalletTransaction {
  const current = derivePreviewPatientWallet(params.patient.id);
  const amt = Number(Number(params.amountBDT).toFixed(2));
  if (amt > current.balanceBDT + 0.01) {
    throw new Error(
      `Insufficient Patient Advance Balance. Available: ৳ ${current.balanceBDT.toLocaleString()}, Requested: ৳ ${amt.toLocaleString()}.`
    );
  }
  const nextBalance = Math.max(0, Number((current.balanceBDT - amt).toFixed(2)));
  const tx: AdvanceWalletTransaction = {
    id: `adv-ded-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    patientId: params.patient.id,
    patientName: params.patient.name,
    patientPhone: params.patient.phone,
    branchId: params.branchId,
    branchName: params.branchName,
    type: 'deduction',
    amountBDT: amt,
    balanceAfterBDT: nextBalance,
    method: 'wallet',
    receiptNumber: `WDR-2026-${(advanceWalletTransactions.length + 1).toString().padStart(4, '0')}`,
    transactionRef: params.invoiceNumber,
    invoiceId: params.invoiceId,
    invoiceNumber: params.invoiceNumber,
    notes: params.notes || `Applied from Advance Wallet toward ${params.invoiceNumber}`,
    createdAt: new Date().toISOString(),
    createdBy: params.actorName,
  };
  advanceWalletTransactions.unshift(tx);
  saveAdvanceWalletToDisk();
  return tx;
}

function reversePreviewAdvanceWalletForInvoice(params: {
  invoice: Invoice;
  reason: string;
  actorName: string;
}): number {
  const totalDeducted = advanceWalletTransactions
    .filter((t) => t.invoiceId === params.invoice.id && t.type === 'deduction')
    .reduce((s, t) => s + Number(t.amountBDT || 0), 0);
  const alreadyReversed = advanceWalletTransactions
    .filter((t) => t.invoiceId === params.invoice.id && t.type === 'reversal')
    .reduce((s, t) => s + Number(t.amountBDT || 0), 0);
  const toRestore = Math.max(0, Number((totalDeducted - alreadyReversed).toFixed(2)));
  if (toRestore <= 0) return 0;

  const pt = resolvePatientRecord(params.invoice.patientId);
  const current = derivePreviewPatientWallet(params.invoice.patientId);
  const nextBalance = Number((current.balanceBDT + toRestore).toFixed(2));
  advanceWalletTransactions.unshift({
    id: `adv-rev-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    patientId: params.invoice.patientId,
    patientName: pt?.name || params.invoice.patientName,
    patientPhone: pt?.phone || params.invoice.patientPhone || '',
    branchId: params.invoice.branchId,
    branchName: params.invoice.branchName,
    type: 'reversal',
    amountBDT: toRestore,
    balanceAfterBDT: nextBalance,
    method: 'wallet',
    receiptNumber: `WRV-2026-${(advanceWalletTransactions.length + 1).toString().padStart(4, '0')}`,
    transactionRef: params.invoice.invoiceNumber,
    invoiceId: params.invoice.id,
    invoiceNumber: params.invoice.invoiceNumber,
    notes: `Restored to Advance Wallet (Voided ${params.invoice.invoiceNumber}): ${params.reason}`,
    createdAt: new Date().toISOString(),
    createdBy: params.actorName,
  });
  saveAdvanceWalletToDisk();
  return toRestore;
}

function getDhakaMonthPrefix(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date()).slice(0, 7);
}

function countMonthlyStaffUsage(employeeId: string, discountCategory: 'staff_own' | 'staff_refer'): number {
  const monthPrefix = getDhakaMonthPrefix();
  const normId = employeeId.trim().toUpperCase();
  return invoices.filter(
    (inv) =>
      inv.status !== 'void' &&
      inv.discountCategory === discountCategory &&
      String(inv.staffEmployeeId || '').trim().toUpperCase() === normId &&
      String(inv.createdAt || '').slice(0, 7) === monthPrefix
  ).length;
}

function verifyPreviewStaffEmployee(
  employeeId: string,
  discountCategory: 'staff_own' | 'staff_refer'
):
  | { ok: true; data: StaffDiscountVerifyResult }
  | { ok: false; statusCode: number; code: string; message: string } {
  const cleanId = employeeId.trim().toUpperCase();
  if (!cleanId) {
    return {
      ok: false,
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      message: 'Employee ID is required for Staff Discount verification.',
    };
  }

  let matched = staffEmployeeDirectory.find((e) => e.employeeId.trim().toUpperCase() === cleanId);
  let source: 'directory' | 'staff_user' = 'directory';
  if (!matched) {
    const staffUser = staffUsers.find((u) => (u.employeeId || '').trim().toUpperCase() === cleanId);
    if (staffUser) {
      source = 'staff_user';
      matched = {
        id: `usr-${staffUser.id}`,
        employeeId: (staffUser.employeeId || cleanId).toUpperCase(),
        fullName: staffUser.name,
        department: staffUser.specialization || staffUser.role,
        designation: staffUser.designation || staffUser.role,
        phone: staffUser.phone,
        branchName: staffUser.branchName,
        status: staffUser.status === 'active' ? 'active' : 'inactive',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    }
  }

  if (!matched) {
    return {
      ok: false,
      statusCode: 404,
      code: 'STAFF_ID_NOT_FOUND',
      message: `Employee ID "${cleanId}" was not found in the active staff directory.`,
    };
  }

  if (matched.status !== 'active') {
    return {
      ok: false,
      statusCode: 403,
      code: 'STAFF_INACTIVE',
      message: `Employee ID "${matched.employeeId}" (${matched.fullName}) is inactive and not eligible for staff discounts.`,
    };
  }

  const ownUsedThisMonth = countMonthlyStaffUsage(matched.employeeId, 'staff_own');
  const referUsedThisMonth = countMonthlyStaffUsage(matched.employeeId, 'staff_refer');
  const usedThisMonth = discountCategory === 'staff_own' ? ownUsedThisMonth : referUsedThisMonth;
  const maxAllowedPercent =
    discountCategory === 'staff_own'
      ? Number(securitySettings.staffOwnMaxDiscountPercent ?? 25)
      : Number(securitySettings.staffReferMaxDiscountPercent ?? 10);
  const monthlyLimit =
    discountCategory === 'staff_own'
      ? Number(securitySettings.staffOwnMonthlyUsageLimit ?? 2)
      : Number(securitySettings.staffReferMonthlyUsageLimit ?? 5);
  const monthlyLimitExceeded = monthlyLimit > 0 && usedThisMonth >= monthlyLimit;
  const currentMonthLabel = new Intl.DateTimeFormat('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Dhaka',
  }).format(new Date());

  return {
    ok: true,
    data: {
      employeeId: matched.employeeId,
      fullName: matched.fullName,
      department: matched.department || '',
      designation: matched.designation || '',
      phone: matched.phone,
      branchName: matched.branchName || '',
      status: matched.status,
      source,
      discountCategory,
      maxAllowedPercent,
      monthlyLimit,
      usedThisMonth,
      remainingThisMonth: monthlyLimit > 0 ? Math.max(0, monthlyLimit - usedThisMonth) : null,
      monthlyLimitExceeded,
      ownUsedThisMonth,
      referUsedThisMonth,
      currentMonthLabel,
    },
  };
}

const previewDiscountOtpChallenges = new Map<
  string,
  {
    challengeId: string;
    requestedByUserId: string;
    approverUserId: string;
    approverName: string;
    approverRole: string;
    authorizedDiscountPercent: number;
    authorizedDiscountBDT: number;
    otpHash: string;
    attempts: number;
    expiresAt: number;
  }
>();

const previewDiscountApprovalTokens = new Map<
  string,
  {
    approvalToken: string;
    requestedByUserId: string;
    approverUserId: string;
    approverName: string;
    approverRole: string;
    authorizedDiscountPercent: number;
    authorizedDiscountBDT: number;
    expiresAt: number;
  }
>();

function canPreviewUserApproveDiscount(user: User): boolean {
  if (user.role === 'super_admin' || user.role === 'admin_manager') return true;
  const perms = getActorPermissions(user);
  return (
    perms.includes('*') ||
    perms.includes('billing:discount_unlimited') ||
    perms.includes('refunds:approve') ||
    perms.includes('refunds:*') ||
    perms.includes('settings:update') ||
    perms.includes('settings:*')
  );
}

function consumePreviewDiscountApprovalToken(params: {
  approvalToken?: string;
  actor: User;
  requestedDiscountPercent: number;
  requestedDiscountBDT: number;
}):
  | { valid: true; approverId: string; approverName: string; approverRole: string }
  | { valid: false; reason: string } {
  const token = String(params.approvalToken || '').trim();
  if (!token) {
    return { valid: false, reason: 'Manager OTP clearance is required.' };
  }
  const record = previewDiscountApprovalTokens.get(token);
  if (!record || record.expiresAt <= Date.now()) {
    if (record) previewDiscountApprovalTokens.delete(token);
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
      reason: `Discount exceeds the OTP-authorized limit (${record.authorizedDiscountPercent}% / BDT ${record.authorizedDiscountBDT}).`,
    };
  }
  previewDiscountApprovalTokens.delete(token);
  return {
    valid: true,
    approverId: record.approverUserId,
    approverName: record.approverName,
    approverRole: record.approverRole,
  };
}

interface PrototypeBackupSnapshot {
  branches: Branch[];
  staffUsers: User[];
  patients: Patient[];
  appointments: Appointment[];
  callTasks: CallCenterTask[];
  masterPackages: MasterPackage[];
  invoices: Invoice[];
  inventoryItems: InventoryItem[];
  suppliers: Supplier[];
  generalSettings: ClinicGeneralSettings;
  schedulingSettings: ClinicSchedulingSettings;
  securitySettings: ClinicSecuritySettings;
  clinicalPresets: ClinicalDeskPresets;
}

const prototypeSnapshots = new Map<string, PrototypeBackupSnapshot>();

let backupRecords: BackupRecord[] = [
  {
    id: 'bkp-20261103-01',
    filename: 'suoxi_crm_daily_20261103_040000.sql.gz',
    fileSize: '14.8 MB',
    backupType: 'auto_daily',
    status: 'completed',
    totalRecords: 12480,
    tablesIncluded: ['patients', 'appointments', 'invoices', 'prescriptions', 'inventory', 'audit_logs'],
    createdAt: '2026-11-03T04:00:00Z',
    createdBy: 'System Automated Cron',
  },
  {
    id: 'bkp-20261102-01',
    filename: 'suoxi_crm_daily_20261102_040000.sql.gz',
    fileSize: '14.2 MB',
    backupType: 'auto_daily',
    status: 'completed',
    totalRecords: 12210,
    tablesIncluded: ['patients', 'appointments', 'invoices', 'prescriptions', 'inventory', 'audit_logs'],
    createdAt: '2026-11-02T04:00:00Z',
    createdBy: 'System Automated Cron',
  },
  {
    id: 'bkp-20261028-02',
    filename: 'suoxi_crm_manual_pre_release.sql.gz',
    fileSize: '13.9 MB',
    backupType: 'manual',
    status: 'completed',
    totalRecords: 11950,
    tablesIncluded: ['patients', 'appointments', 'invoices', 'prescriptions', 'inventory', 'audit_logs'],
    createdAt: '2026-10-28T18:30:00Z',
    createdBy: 'Kabir Ahmed (Super Admin)',
  },
];

let activeSessions: ActiveSessionRecord[] = [
  {
    id: 'sess-01',
    userId: 'usr-101',
    userName: 'Dr. Nusrat Jahan',
    role: 'doctor',
    ipAddress: '192.168.1.45',
    deviceInfo: 'Safari (iPad Pro 12.9, Shantinagar Clinic Wi-Fi)',
    loginTime: '2026-11-03T08:45:22Z',
    lastActiveTime: '2026-11-03T09:12:00Z',
    isCurrentSession: true,
  },
  {
    id: 'sess-02',
    userId: 'usr-100',
    userName: 'Kabir Ahmed',
    role: 'super_admin',
    ipAddress: '103.114.98.24',
    deviceInfo: 'Chrome 122 (Windows 11, Executive Office)',
    loginTime: '2026-11-03T09:15:10Z',
    lastActiveTime: '2026-11-03T09:16:30Z',
    isCurrentSession: false,
  },
  {
    id: 'sess-03',
    userId: 'usr-106',
    userName: 'Shamim Hossain',
    role: 'cashier',
    ipAddress: '192.168.1.80',
    deviceInfo: 'Chrome 120 (POS Terminal 1, Shantinagar)',
    loginTime: '2026-11-03T08:50:01Z',
    lastActiveTime: '2026-11-03T09:05:14Z',
    isCurrentSession: false,
  },
  {
    id: 'sess-04',
    userId: 'usr-105',
    userName: 'Rina Begum',
    role: 'therapist',
    ipAddress: '192.168.1.92',
    deviceInfo: 'Edge (Laser Console Tablet, Shantinagar)',
    loginTime: '2026-11-03T08:30:14Z',
    lastActiveTime: '2026-11-03T09:10:00Z',
    isCurrentSession: false,
  },
  {
    id: 'sess-05',
    userId: 'usr-104',
    userName: 'Tania Khan',
    role: 'call_center',
    ipAddress: '192.168.1.112',
    deviceInfo: 'Chrome 122 (Call Center Station 3)',
    loginTime: '2026-11-03T08:25:00Z',
    lastActiveTime: '2026-11-03T09:11:45Z',
    isCurrentSession: false,
  },
];

// Helper to record audit event in same mutation
function logAuditEvent(action: string, resourceType: string, resourceId: string, details: string, branchId = currentUser.branchId) {
  const event: AuditEvent = {
    id: `aud-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    timestamp: new Date().toISOString(),
    userId: currentUser.id,
    userName: currentUser.name,
    userRole: currentUser.role,
    action,
    resourceType,
    resourceId,
    details,
    ipAddress: '127.0.0.1',
    branchId,
  };
  auditEvents.unshift(event);
  return event;
}

// -------------------------------------------------------------
// Middleware: Persistent PostgreSQL + Redis CSRF & Idempotency
// -------------------------------------------------------------

const CSRF_EXEMPT_PREFIXES = ['/api/v1/webhooks/'];

// Generate new CSRF token (persisted in PostgreSQL + Redis when PG is active)
app.get(['/api/v1/csrf-token', '/api/v1/auth/csrf'], async (req, res) => {
  try {
    if (isPostgresConfigured()) {
      const sessionId = (req as Request & { sessionId?: string }).sessionId || null;
      const csrfToken = await issuePersistentCsrfToken({ sessionId });
      return sendSuccess(res, { csrfToken });
    }
  } catch (err) {
    console.warn('[CSRF] Persistent issuance fallback:', err instanceof Error ? err.message : err);
  }
  const token = crypto.randomBytes(24).toString('hex');
  validCsrfTokens.add(token);
  return sendSuccess(res, { csrfToken: token });
});

// Verify CSRF on unsafe HTTP methods
app.use('/api/v1', async (req: Request, res: Response, next: NextFunction) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    return next();
  }
  const fullPath = req.originalUrl.split('?')[0];
  if (CSRF_EXEMPT_PREFIXES.some((prefix) => fullPath.startsWith(prefix))) {
    return next();
  }

  const token = String(req.headers['x-csrf-token'] || '').trim();
  if (!token) {
    return sendError(res, 403, 'CSRF_INVALID', 'Missing or invalid CSRF token in x-csrf-token header.');
  }

  if (isPostgresConfigured()) {
    try {
      const valid = await validatePersistentCsrfToken(token);
      if (!valid) {
        return sendError(res, 403, 'CSRF_INVALID', 'Invalid or expired CSRF token.');
      }
      return next();
    } catch (err) {
      console.error('[CSRF] Validation error:', err instanceof Error ? err.message : err);
      if (process.env.NODE_ENV === 'production') {
        return sendError(res, 503, 'CSRF_UNAVAILABLE', 'Security token store temporarily unavailable.');
      }
    }
  } else if (process.env.NODE_ENV === 'production' && !validCsrfTokens.has(token)) {
    return sendError(res, 403, 'CSRF_INVALID', 'Invalid CSRF token.');
  }

  return next();
});

const pendingIdempotencyMeta = new Map<string, { method: string; routePath: string; actorScope: string }>();

// Idempotency Middleware for Money, Stock, Package mutations (Rule 5 — PG persistent)
function checkIdempotency(req: Request, res: Response, next: NextFunction) {
  const key = String(req.headers['idempotency-key'] || '').trim();
  if (!key) return next();

  if (isPostgresConfigured()) {
    const actor = getRequestAuthUser();
    const actorScope = actor?.id || 'anonymous';
    const routePath = req.path;
    const method = req.method.toUpperCase();
    acquireIdempotencyKey({
      key,
      method,
      routePath,
      actorScope,
      requestPayload: req.body,
    })
      .then((outcome) => {
        if (outcome.state === 'replay') {
          return res.status(outcome.statusCode).json(outcome.body);
        }
        if (outcome.state === 'conflict') {
          return sendError(
            res,
            409,
            'IDEMPOTENCY_CONFLICT',
            outcome.message || 'Idempotency-Key was already used with a different request payload.'
          );
        }
        if (outcome.state === 'in_progress') {
          return sendError(
            res,
            409,
            'IDEMPOTENCY_IN_PROGRESS',
            outcome.message || 'A request with this Idempotency-Key is currently being processed.'
          );
        }
        pendingIdempotencyMeta.set(key, { method, routePath, actorScope });
        return next();
      })
      .catch((err) => {
        console.error('[Idempotency] PG check failed:', err instanceof Error ? err.message : err);
        return sendError(res, 503, 'IDEMPOTENCY_UNAVAILABLE', 'Idempotency store unavailable.');
      });
    return;
  }

  if (idempotencyStore.has(key)) {
    const cached = idempotencyStore.get(key)!;
    return res.status(cached.statusCode).json(cached.body);
  }
  return next();
}

function saveIdempotency(key: string | undefined, statusCode: number, body: unknown) {
  if (!key) return;
  if (isPostgresConfigured()) {
    const trimmed = key.trim();
    const meta = pendingIdempotencyMeta.get(trimmed);
    pendingIdempotencyMeta.delete(trimmed);
    if (!meta) return;
    void completeIdempotencyKey({
      key: trimmed,
      method: meta.method,
      routePath: meta.routePath,
      actorScope: meta.actorScope,
      statusCode,
      responseBody: body,
    }).catch((err) => {
      console.error('[Idempotency] PG save failed:', err instanceof Error ? err.message : err);
    });
    return;
  }
  idempotencyStore.set(key, { statusCode, body });
}

// Phase 4: Mount Production Auth, Private VPS File Storage, Redis Dashboard Cache & Queue Routes
app.use(
  createPhase4PlatformRouter({
    getFallbackUser: () => currentUser,
    findPreviewMedicalDocument: (docId: string) => {
      const d = medicalDocuments.find((m) => m.id === docId && !m.deletedAt);
      if (!d) return undefined;
      const pt = patients.find((p) => p.id === d.patientId);
      return {
        storagePath: d.storagePath,
        beforeStoragePath: d.beforeStoragePath,
        signatureStoragePath: d.signatureStoragePath,
        title: d.title,
        branchId: d.branchId || pt?.branchId || null,
        isConfidential: d.isConfidential,
      };
    },
    previewAuth:
      (process.env.NODE_ENV !== 'production' || isHostedFallbackWithoutDb()) && !isPostgresConfigured()
        ? {
            authenticate: async (
              identifier: string,
              password: string,
              ipAddress = '127.0.0.1',
              deviceInfo = 'Web Browser',
              req?: express.Request
            ) => {
              const raw = identifier.trim();
              const upper = raw.toUpperCase();
              const lower = raw.toLowerCase();
              const staff = staffUsers.find(
                (u) =>
                  (u.employeeId && u.employeeId.toUpperCase() === upper) ||
                  u.email.toLowerCase() === lower
              );
              if (!staff) {
                return {
                  statusCode: 401,
                  errorCode: 'INVALID_CREDENTIALS',
                  message: 'Invalid Employee ID or password',
                };
              }
              if (staff.status && staff.status !== 'active') {
                return {
                  statusCode: 403,
                  errorCode: 'ACCOUNT_INACTIVE',
                  message: 'Your staff account is inactive or suspended. Contact the clinic administrator.',
                };
              }
              const expectedPwd = previewStaffPasswords.get(staff.id) ?? '123456';
              if (password !== expectedPwd) {
                return {
                  statusCode: 401,
                  errorCode: 'INVALID_CREDENTIALS',
                  message: 'Invalid Employee ID or password',
                };
              }

              const pwdDays = Number(securitySettings.passwordExpiryDays || 0);
              const changedAt = previewPasswordChangedAt.get(staff.id) ?? Date.now();
              const isExpired = pwdDays > 0 && Date.now() - changedAt > pwdDays * 86_400_000;
              const mustChange = Boolean(previewMustChangePassword.get(staff.id)) || isExpired;
              const alreadyVerifiedToday = hasValidDailyTwoFactorCookie(req, staff.id);

              if (securitySettings.twoFactorEnforced && !alreadyVerifiedToday) {
                const phoneCheck = normalizeBdSmsPhone(staff.phone || '');
                if (!phoneCheck.valid) {
                  return {
                    statusCode: 400,
                    errorCode: 'TWO_FACTOR_PHONE_REQUIRED',
                    message:
                      'Two-factor authentication requires a valid Bangladesh mobile number (01XXXXXXXXX or +8801XXXXXXXXX) on your staff profile.',
                  };
                }

                const otp = String(crypto.randomInt(100000, 999999));
                const challengeId = `p2fa-${Date.now()}-${crypto.randomBytes(8).toString('hex')}`;
                previewTwoFactorChallenges.set(challengeId, {
                  userId: staff.id,
                  otp,
                  mustChangePassword: mustChange,
                  attempts: 0,
                  expiresAt: Date.now() + 5 * 60_000,
                });

                const hasRealKey = hasLiveMramApiKey(smsGatewayConfig.apiKey);
                const activeOtpTemplate =
                  [...smsTemplates]
                    .filter((t) => t.category === 'security')
                    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())[0] || null;
                const renderedOtp = renderLoginOtpSms(activeOtpTemplate, {
                  otpCode: otp,
                  expiresInMinutes: 5,
                  staffName: staff.name,
                  clinicName: generalSettings.clinicName || 'SUOXI Clinic',
                });

                if (hasRealKey) {
                  const smsRes = await dispatchPreviewSms({
                    recipientPhone: phoneCheck.normalizedPhone,
                    recipientName: staff.name,
                    messageContent: renderedOtp.messageContent,
                    logMessageContent: renderedOtp.logMessageContent,
                    messageType: renderedOtp.messageType,
                    label: renderedOtp.label,
                    triggerEvent: 'staff_2fa_otp',
                  });
                  if (!smsRes.body.success) {
                    previewTwoFactorChallenges.delete(challengeId);
                    const detail = [
                      smsRes.body.errorTitle || 'SMS Gateway Error',
                      smsRes.body.errorMessage,
                      smsRes.body.fixInstruction,
                    ]
                      .filter(Boolean)
                      .join(' — ');
                    return {
                      statusCode: smsRes.statusCode >= 400 ? smsRes.statusCode : 502,
                      errorCode: 'OTP_DELIVERY_FAILED',
                      message: `Could not send 2FA OTP SMS (${smsRes.body.errorCode || 'GATEWAY_ERROR'}): ${detail}`,
                    };
                  }
                } else {
                  smsLogs.unshift({
                    id: `sms-2fa-${Date.now()}`,
                    recipientPhone: phoneCheck.normalizedPhone,
                    recipientName: staff.name,
                    messageContent: renderedOtp.logMessageContent,
                    messageType: renderedOtp.messageType,
                    label: renderedOtp.label,
                    senderId: smsGatewayConfig.senderId || 'SUOXI',
                    shootId: `2FA-${Date.now().toString().slice(-6)}`,
                    status: 'delivered',
                    charsCount: renderedOtp.messageContent.length,
                    smsCount: 1,
                    costBDT: 0.35,
                    sentAt: new Date().toISOString(),
                    triggerEvent: 'staff_2fa_otp',
                  });
                }

                logAuditEvent(
                  '2FA_CHALLENGE',
                  'security',
                  staff.id,
                  `Issued 2FA login challenge for ${staff.email} from ${ipAddress} (${deviceInfo.slice(0, 40)})`
                );
                return {
                  requires2FA: true,
                  challengeId,
                  maskedPhone: maskPhoneNumber(phoneCheck.normalizedPhone) || 'registered mobile',
                  expiresInMinutes: 5,
                  ...(!hasRealKey && process.env.NODE_ENV !== 'production' ? { previewOtp: otp } : {}),
                };
              }

              return { user: { ...staff }, mustChangePassword: mustChange };
            },
            verifyTwoFactor: (challengeId: string, otpCode: string, ipAddress: string, deviceInfo: string) => {
              const ch = previewTwoFactorChallenges.get(challengeId);
              if (!ch || ch.expiresAt <= Date.now()) {
                if (ch) previewTwoFactorChallenges.delete(challengeId);
                return {
                  statusCode: 401,
                  errorCode: '2FA_EXPIRED',
                  message: 'Verification code expired or invalid. Please sign in again.',
                };
              }
              if (ch.attempts >= 5) {
                previewTwoFactorChallenges.delete(challengeId);
                return {
                  statusCode: 429,
                  errorCode: 'TOO_MANY_REQUESTS',
                  message: 'Too many invalid verification attempts. Please sign in again.',
                };
              }
              if (otpCode.trim() !== ch.otp) {
                ch.attempts += 1;
                return {
                  statusCode: 401,
                  errorCode: 'INVALID_2FA_CODE',
                  message: 'Invalid 6-digit verification code.',
                };
              }
              previewTwoFactorChallenges.delete(challengeId);
              const staff = staffUsers.find((u) => u.id === ch.userId);
              if (!staff || staff.status !== 'active') {
                return {
                  statusCode: 403,
                  errorCode: 'ACCOUNT_INACTIVE',
                  message: 'Staff account is unavailable or inactive.',
                };
              }
              const ttlSeconds = Math.min(Math.max(Number(securitySettings.sessionTimeoutMinutes || 60), 15), 24 * 60) * 60;
              const sid = crypto.randomBytes(24).toString('hex');
              const sessionUser = { ...staff, lastLoginAt: new Date().toISOString() };
              previewSessions.set(sid, sessionUser);
              currentUser = sessionUser;
              staff.lastLoginAt = sessionUser.lastLoginAt;
              logAuditEvent(
                'USER_LOGIN',
                'user',
                staff.id,
                `2FA verified preview sign-in by ${staff.employeeId || staff.email} from ${ipAddress} (${deviceInfo.slice(0, 60)})`
              );
              return {
                user: { ...staff },
                mustChangePassword: ch.mustChangePassword,
                sessionId: sid,
                expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
              };
            },
            changePassword: (userId: string, currentPassword: string, newPassword: string) => {
              const staff = staffUsers.find((u) => u.id === userId);
              if (!staff) {
                return { statusCode: 404, errorCode: 'NOT_FOUND', message: 'User not found' };
              }
              const expectedPwd = previewStaffPasswords.get(staff.id) ?? '123456';
              if (currentPassword !== expectedPwd) {
                return { statusCode: 401, errorCode: 'INVALID_CREDENTIALS', message: 'Current password is incorrect' };
              }
              if (newPassword === currentPassword) {
                return {
                  statusCode: 400,
                  errorCode: 'WEAK_PASSWORD',
                  message: 'New password must be different from your current or default password',
                };
              }
              const minLen = Math.max(6, Number(securitySettings.minPasswordLength || 8));
              if (newPassword.length < minLen) {
                return { statusCode: 400, errorCode: 'WEAK_PASSWORD', message: `New password must be at least ${minLen} characters long` };
              }
              if (securitySettings.requireSpecialCharacter && !/[^A-Za-z0-9]/.test(newPassword)) {
                return {
                  statusCode: 400,
                  errorCode: 'WEAK_PASSWORD',
                  message: 'New password must contain at least one special character (e.g., !@#$%^&*)',
                };
              }
              previewStaffPasswords.set(staff.id, newPassword);
              previewPasswordChangedAt.set(staff.id, Date.now());
              previewMustChangePassword.set(staff.id, false);
              logAuditEvent('PASSWORD_CHANGED', 'user', staff.id, `Staff password updated by ${staff.name}`);
              return { ok: true };
            },
            getSessionTtlSeconds: () =>
              Math.min(Math.max(Number(securitySettings.sessionTimeoutMinutes || 60), 15), 24 * 60) * 60,
            getMustChangePassword: (userId: string) =>
              Boolean(previewMustChangePassword.get(userId)),
            getSessionUser: (sessionId: string) => {
              const sUser = previewSessions.get(sessionId);
              if (!sUser) return undefined;
              const live = staffUsers.find((u) => u.id === sUser.id);
              return live ? { ...sUser, ...live } : sUser;
            },
            createSession: (user: User, ipAddress: string, deviceInfo: string) => {
              const sid = crypto.randomBytes(24).toString('hex');
              const sessionUser = { ...user, lastLoginAt: new Date().toISOString() };
              previewSessions.set(sid, sessionUser);
              currentUser = sessionUser;
              const matched = staffUsers.find((u) => u.id === user.id);
              if (matched) {
                matched.lastLoginAt = sessionUser.lastLoginAt;
              }
              logAuditEvent(
                'USER_LOGIN',
                'user',
                user.id,
                `Preview sign-in by ${user.employeeId || user.email} from ${ipAddress} (${deviceInfo.slice(0, 60)})`
              );
              return sid;
            },
            revokeSession: (sessionId: string) => {
              previewSessions.delete(sessionId);
            },
          }
        : undefined,
  })
);

// -------------------------------------------------------------
// Endpoints: Authentication & User Roles Switcher (Preview Fallback)
// -------------------------------------------------------------

app.get('/api/v1/auth/me', async (req, res) => {
  const withDefaultPermissions = async (user: User): Promise<User> => ({
    ...user,
    permissions: Array.from(await resolveEffectivePermissions(user)),
  });
  if ((process.env.NODE_ENV !== 'production' || isHostedFallbackWithoutDb()) && !isPostgresConfigured()) {
    const cookies = parseCookieHeader(req.headers.cookie);
    const sid = cookies[PREVIEW_SESSION_COOKIE_NAME];
    const previewUser = sid ? previewSessions.get(sid) : undefined;
    if (!previewUser) {
      return sendError(res, 401, 'AUTH_REQUIRED', 'Authentication required. Please sign in.');
    }
    return sendSuccess(res, {
      user: await withDefaultPermissions(previewUser),
      mustChangePassword: Boolean(previewMustChangePassword.get(previewUser.id)),
      authMode: 'preview_demo',
      allowRoleSwitcher: true,
    });
  }
  return sendSuccess(res, {
    user: await withDefaultPermissions(currentUser),
    authMode: 'preview_demo',
    allowRoleSwitcher: false,
  });
});

// Phase 2: Mount PostgreSQL Core Clinical & Financial Router (active when DATABASE_URL is configured)
app.use(
  createPgCoreRouter({
    getCurrentUser: () => getRequestAuthUser() || currentUser,
    checkIdempotency,
    saveIdempotency,
  })
);

// Phase 3: Mount PostgreSQL Operational Modules Router (Inventory, Call Center, Referrals, Audit, SMS/Email, Settings)
app.use(
  createPgOpsRouter({
    getCurrentUser: () => getRequestAuthUser() || currentUser,
    checkIdempotency,
    saveIdempotency,
    getServerOutgoingIp: () => getServerOutgoingIp(),
  })
);

// Standalone Clinic Store PostgreSQL Router (Non-Sellable Supplies, Requisitions, Instruments Custody, OPEX Ledger)
app.use(
  createPgClinicStoreRouter({
    getCurrentUser: () => getRequestAuthUser() || currentUser,
    checkIdempotency,
    saveIdempotency,
  })
);

// Doctor-to-Assistant Post-Treatment Evaluations PostgreSQL Router
app.use(
  createPgAssistantEvaluationRouter({
    getCurrentUser: () => getRequestAuthUser() || currentUser,
    checkIdempotency,
    saveIdempotency,
  })
);

// Phase 2/3/4 Extended PostgreSQL Router (Catalog, Calendar, Clinical Sessions, Portal, Notifications, Webhooks, Reports, Refunds)
app.use(
  createPgExtendedRouter({
    getFallbackUser: () => currentUser,
  })
);

// Production Fail-Closed Barrier: NEVER fall through to in-memory prototype routes in real VPS/PG production
app.use(['/api', '/portal'], (req: Request, res: Response, next: NextFunction) => {
  if (process.env.NODE_ENV === 'production' && !isHostedFallbackWithoutDb()) {
    return sendError(
      res,
      404,
      'API_ENDPOINT_NOT_FOUND',
      `Production API endpoint ${req.method} ${req.originalUrl} not found`
    );
  }
  return next();
});

function getActorPermissions(user: User): string[] {
  return resolvePreviewPermissionsSync(user);
}

function actorHasAnyPerm(actor: User, codes: string[]): boolean {
  const granted = getActorPermissions(actor);
  return codes.some((c) => hasPermissionCode(granted, c));
}

function checkPreviewPermission(res: Response, codes: string[], message?: string): User | null {
  const actor = getRequestAuthUser() || currentUser;
  if (!actor) {
    sendError(res, 401, 'AUTH_REQUIRED', 'Authentication required');
    return null;
  }
  if (!actorHasAnyPerm(actor, codes)) {
    sendError(res, 403, 'FORBIDDEN', message || `Missing required permission (${codes.join(' or ')})`);
    return null;
  }
  return actor;
}

// Branches
app.get('/api/v1/branches', (req, res) => {
  const activeOnly = req.query.activeOnly === 'true';
  const list = activeOnly ? branches.filter((b) => b.isActive !== false) : branches;
  return sendSuccess(res, list, { total: list.length });
});

app.get('/api/v1/branches/:id', (req, res) => {
  const branch = branches.find((b) => b.id === req.params.id);
  if (!branch) {
    return sendError(res, 404, 'NOT_FOUND', 'Branch not found');
  }
  return sendSuccess(res, branch);
});

// -------------------------------------------------------------
// Endpoints: Patients
// -------------------------------------------------------------

app.get('/api/v1/patients', (req, res) => {
  if (!checkPreviewPermission(res, ['patients:read', 'patients:*'], 'Missing patients:read permission')) return;
  const query = ((req.query.q as string) || '').toLowerCase().trim();
  let list = [...patients];

  if (query) {
    list = list.filter(
      (p) =>
        p.name.toLowerCase().includes(query) ||
        p.phone.includes(query) ||
        p.patientIdCode.toLowerCase().includes(query)
    );
  }

  return sendSuccess(res, list, { total: list.length });
});

function resolvePatientRecord(id: string): Patient {
  const normalizedId = (id || '').trim();

  // 1. Direct ID match
  let p = patients.find((pt) => pt.id === normalizedId);
  if (p) return p;

  // 2. Direct code match (SX-2026-0841, SKC-000088, etc.)
  p = patients.find((pt) => pt.patientIdCode && pt.patientIdCode.toLowerCase() === normalizedId.toLowerCase());
  if (p) return p;

  // 3. pat-X <-> pt-X translation
  if (normalizedId.startsWith('pat-')) {
    const alias = normalizedId.replace('pat-', 'pt-');
    p = patients.find((pt) => pt.id === alias);
    if (p) return p;
  } else if (normalizedId.startsWith('pt-')) {
    const alias = normalizedId.replace('pt-', 'pat-');
    p = patients.find((pt) => pt.id === alias);
    if (p) return p;
  }

  // 4. Numeric index match (e.g. "1" -> pat-1 or pt-1)
  const matchNum = normalizedId.match(/\d+/);
  if (matchNum) {
    const num = matchNum[0];
    p = patients.find((pt) => pt.id === `pat-${num}` || pt.id === `pt-${num}`);
    if (p) return p;
  }

  // 5. Query appointmentService appointments for matching patient_id or patient_name
  try {
    const apts = appointmentService.listAppointments({ limit: 100 }).items;
    const matchedApt = apts.find((a: any) =>
      a.patient_id === normalizedId ||
      a.id === normalizedId ||
      (normalizedId.startsWith('pat-') && a.patient_id === normalizedId.replace('pat-', 'pt-')) ||
      (normalizedId.startsWith('pt-') && a.patient_id === normalizedId.replace('pt-', 'pat-'))
    );
    if (matchedApt) {
      const generated: Patient = {
        id: normalizedId,
        patientIdCode: matchedApt.patient_code || `SX-2026-${normalizedId}`,
        name: matchedApt.patient_name || 'Patient',
        nameBn: matchedApt.patient_name_bn || undefined,
        phone: matchedApt.patient_mobile || '+8801712345678',
        gender: ((matchedApt as any).patient_summary?.gender as any) || 'female',
        age: (matchedApt as any).patient_summary?.approximate_age || 28,
        bloodGroup: ((matchedApt as any).patient_summary?.blood_group as any) || 'B+',
        address: (matchedApt as any).patient_address || '',
        city: '',
        branchId: matchedApt.branch_id || resolvePrototypeBranch().id,
        allergies: [],
        medicalHistory: matchedApt.notes || 'Routine consultation and assessment',
        skinType: 'combination',
        createdAt: matchedApt.created_at || new Date().toISOString(),
        updatedAt: matchedApt.updated_at || new Date().toISOString(),
      };
      patients.push(generated);
      return generated;
    }
  } catch (_e) {
    // ignore
  }

  // 6. Query local appointments array
  const localApt = appointments.find((a) => a.patientId === normalizedId || (a as any).patient_id === normalizedId);
  if (localApt) {
    const generated: Patient = {
      id: normalizedId,
      patientIdCode: `SX-2026-${normalizedId}`,
      name: localApt.patientName || 'Patient',
      phone: localApt.patientPhone || '+8801712345678',
      gender: 'female',
      age: 28,
      bloodGroup: 'B+',
      address: '',
      city: '',
      branchId: localApt.branchId || resolvePrototypeBranch().id,
      allergies: [],
      medicalHistory: localApt.notes || 'Routine consultation and assessment',
      skinType: 'combination',
      createdAt: localApt.createdAt || new Date().toISOString(),
      updatedAt: localApt.updatedAt || new Date().toISOString(),
    };
    patients.push(generated);
    return generated;
  }

  // 7. Synthetic fallback
  const fallback: Patient = {
    id: normalizedId || `pt-${Date.now()}`,
    patientIdCode: `SX-2026-${normalizedId || 'REC'}`,
    name: 'Registered Patient',
    phone: '+8801712345678',
    gender: 'female',
    age: 30,
    bloodGroup: 'B+',
    address: '',
    city: '',
    branchId: resolvePrototypeBranch().id,
    allergies: [],
    medicalHistory: 'Clinical record loaded.',
    skinType: 'combination',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  patients.push(fallback);
  return fallback;
}

app.get('/api/v1/patients/:id', (req, res) => {
  const actor = checkPreviewPermission(res, ['patients:read', 'patients:*'], 'Missing patients:read permission');
  if (!actor) return;
  const patient = resolvePatientRecord(req.params.id);

  // Cross-reference IDs for history
  const matchIds = new Set<string>([
    patient.id,
    req.params.id,
    patient.id.startsWith('pat-') ? patient.id.replace('pat-', 'pt-') : patient.id.replace('pt-', 'pat-'),
  ]);

  // Gather patient's clinical history, prescriptions, packages, invoices
  const patientAppointments = [
    ...appointments.filter((a) => matchIds.has(a.patientId) || matchIds.has((a as any).patient_id) || a.patientName === patient.name),
    ...appointmentService.listAppointments({ limit: 100 }).items
      .filter((a: any) => matchIds.has(a.patient_id) || a.patient_name === patient.name)
      .map((a: any) => ({
        id: a.id,
        patientId: patient.id,
        patientName: a.patient_name,
        patientPhone: a.patient_mobile,
        branchId: a.branch_id,
        branchName: a.branch_name || resolvePrototypeBranch(a.branch_id).name,
        doctorId: a.provider_id,
        doctorName: a.provider_name,
        serviceCategory: a.service_category || 'Facial Aesthetics',
        serviceName: a.service_name,
        appointmentDate: a.appointment_date,
        appointmentTime: a.start_time,
        durationMinutes: a.duration_minutes || 30,
        status: a.status,
        callReference: a.call_reference,
        notes: a.notes,
        createdBy: a.created_by,
        createdAt: a.created_at,
        updatedAt: a.updated_at,
      })),
  ];

  // Deduplicate appointments by id
  const seenAptIds = new Set<string>();
  const uniqueAppointments = patientAppointments.filter((a) => {
    if (seenAptIds.has(a.id)) return false;
    seenAptIds.add(a.id);
    return true;
  });

  const patientConsultations = consultations.filter((c) => matchIds.has(c.patientId) || c.patientName === patient.name);
  const patientPrescriptions = prescriptions.filter((p) => matchIds.has(p.patientId) || p.patientName === patient.name);
  const patientPackages = packages.filter((pkg) => matchIds.has(pkg.patientId) || pkg.patientName === patient.name);
  const patientPackageDeductions = packageDeductions.filter((d) => matchIds.has(d.patientId));
  const patientInvoices = invoices.filter((i) => matchIds.has(i.patientId) || i.patientName === patient.name);
  const patientFollowUpTasks = callTasks.filter((t) => matchIds.has(t.patientId) || t.patientName === patient.name);
  const canReadFiles = actorHasAnyPerm(actor, ['files:read', 'files:*']);
  const canViewConfidential = actorHasAnyPerm(actor, [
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
  const patientDocuments = canReadFiles
    ? medicalDocuments.filter(
        (d) =>
          !d.deletedAt &&
          (canViewConfidential || !d.isConfidential) &&
          (matchIds.has(d.patientId) || d.patientName === patient.name)
      )
    : [];

  return sendSuccess(res, {
    patient,
    appointments: uniqueAppointments,
    consultations: patientConsultations,
    prescriptions: patientPrescriptions,
    packages: patientPackages,
    packageDeductions: patientPackageDeductions,
    invoices: patientInvoices,
    followUpTasks: patientFollowUpTasks,
    documents: patientDocuments,
  });
});

app.post('/api/v1/patients', (req, res) => {
  if (!checkPreviewPermission(res, ['patients:create', 'patients:*'], 'Missing patients:create permission')) return;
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
    city: z.string().default(''),
    branchId: z.string().default(resolvePrototypeBranch().id),
    allergies: z.array(z.string()).optional(),
    medicalHistory: z.string().optional(),
    skinType: z.enum(['normal', 'dry', 'oily', 'combination', 'sensitive']).optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid patient data', parsed.error.format());
  }

  const data = parsed.data;

  // Hard Rule 9: Duplicate patients are flagged for human review, never auto-merged
  const normalizedPhone = data.phone.startsWith('+') ? data.phone : `+${data.phone}`;
  const existingWithSamePhone = patients.find((p) => p.phone === normalizedPhone);
  const isDuplicate = !!existingWithSamePhone;

  const newPatient: Patient = {
    id: `pt-${patients.length + 1}`,
    patientIdCode: `SX-2026-${(840 + patients.length + 1).toString().padStart(4, '0')}`,
    name: data.name,
    nameBn: data.nameBn,
    phone: normalizedPhone,
    email: data.email || undefined,
    gender: data.gender,
    dateOfBirth: data.dateOfBirth,
    age: data.age,
    bloodGroup: data.bloodGroup,
    address: data.address,
    city: data.city,
    branchId: data.branchId,
    allergies: data.allergies || [],
    medicalHistory: data.medicalHistory,
    skinType: data.skinType,
    isFlaggedDuplicate: isDuplicate,
    duplicateReason: isDuplicate
      ? `Phone matches existing patient ${existingWithSamePhone?.patientIdCode} (${existingWithSamePhone?.name}). Flagged for manual review.`
      : undefined,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  patients.push(newPatient);

  patientService.upsertPatient({
    id: newPatient.id,
    patient_code: newPatient.patientIdCode,
    branch_id: newPatient.branchId,
    full_name: newPatient.name,
    full_name_bn: newPatient.nameBn,
    gender: newPatient.gender as any,
    approximate_age: newPatient.age,
    blood_group: newPatient.bloodGroup as any,
    primary_mobile: newPatient.phone,
    primary_mobile_normalized: newPatient.phone,
    email: newPatient.email,
    address: newPatient.address,
    city: newPatient.city,
    status: 'active',
    created_at: newPatient.createdAt,
    updated_at: newPatient.updatedAt,
  });

  savePatientsToDisk();

  logAuditEvent(
    isDuplicate ? 'PATIENT_CREATED_DUPLICATE_FLAGGED' : 'PATIENT_CREATED',
    'patient',
    newPatient.id,
    `Registered patient ${newPatient.name} (${newPatient.patientIdCode}). ${isDuplicate ? 'FLAGGED AS DUPLICATE.' : ''}`
  );

  return sendSuccess(res, newPatient, {}, 201);
});

// Update / Edit Patient Endpoint
function updatePatientHandler(req: Request, res: Response) {
  if (!checkPreviewPermission(res, ['patients:update', 'patients:*'], 'Missing patients:update permission')) return;
  const patientId = String(req.params.id || '').trim();
  const targetPatient = resolvePatientRecord(patientId);

  const patientIndex = patients.findIndex(
    (p) =>
      p.id === patientId ||
      (targetPatient && p.id === targetPatient.id) ||
      p.patientIdCode?.toLowerCase() === patientId.toLowerCase()
  );

  if (patientIndex === -1 && !targetPatient) {
    return sendError(res, 404, 'NOT_FOUND', `Patient record "${patientId}" not found`);
  }

  const updateSchema = z.object({
    name: z.string().min(2, 'Name must be at least 2 characters').optional(),
    nameBn: z.string().optional().nullable(),
    phone: z.string().regex(/^\+?8801[3-9]\d{8}$/, 'Must be a valid Bangladesh phone number (+8801XXXXXXXXX)').optional(),
    email: z.string().email().optional().or(z.literal('')).nullable(),
    gender: z.enum(['female', 'male', 'other', 'prefer_not_to_say']).optional(),
    dateOfBirth: z.string().optional().nullable(),
    age: z.number().min(1).max(120).optional().nullable(),
    bloodGroup: z.string().optional().nullable(),
    address: z.string().optional().nullable(),
    city: z.string().optional(),
    branchId: z.string().optional(),
    allergies: z.array(z.string()).optional(),
    medicalHistory: z.string().optional().nullable(),
    skinType: z.enum(['normal', 'dry', 'oily', 'combination', 'sensitive']).optional().nullable(),
    isFlaggedDuplicate: z.boolean().optional(),
    duplicateReason: z.string().optional().nullable(),
  });

  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid patient update payload', parsed.error.format());
  }

  const data = parsed.data;
  const existing = patientIndex !== -1 ? patients[patientIndex] : targetPatient;

  // Normalized phone check
  let normalizedPhone = existing.phone;
  let isDuplicate = existing.isFlaggedDuplicate;
  let duplicateReason = existing.duplicateReason;

  if (data.phone) {
    normalizedPhone = data.phone.startsWith('+') ? data.phone : `+${data.phone}`;
    const duplicateMatch = patients.find(
      (p) => p.id !== existing.id && p.phone === normalizedPhone
    );
    if (duplicateMatch) {
      isDuplicate = true;
      duplicateReason = `Phone matches existing patient ${duplicateMatch.patientIdCode} (${duplicateMatch.name}). Flagged for manual review.`;
    }
  }

  const updatedPatient: Patient = {
    ...existing,
    ...(data.name !== undefined ? { name: data.name } : {}),
    ...(data.nameBn !== undefined ? { nameBn: data.nameBn || undefined } : {}),
    ...(data.phone !== undefined ? { phone: normalizedPhone } : {}),
    ...(data.email !== undefined ? { email: data.email || undefined } : {}),
    ...(data.gender !== undefined ? { gender: data.gender as any } : {}),
    ...(data.dateOfBirth !== undefined ? { dateOfBirth: data.dateOfBirth || undefined } : {}),
    ...(data.age !== undefined ? { age: data.age ?? undefined } : {}),
    ...(data.bloodGroup !== undefined ? { bloodGroup: data.bloodGroup || undefined } : {}),
    ...(data.address !== undefined ? { address: data.address || undefined } : {}),
    ...(data.city !== undefined ? { city: data.city } : {}),
    ...(data.branchId !== undefined ? { branchId: data.branchId } : {}),
    ...(data.allergies !== undefined ? { allergies: data.allergies } : {}),
    ...(data.medicalHistory !== undefined ? { medicalHistory: data.medicalHistory || undefined } : {}),
    ...(data.skinType !== undefined ? { skinType: data.skinType as any } : {}),
    isFlaggedDuplicate: data.isFlaggedDuplicate !== undefined ? data.isFlaggedDuplicate : isDuplicate,
    duplicateReason: data.duplicateReason !== undefined ? (data.duplicateReason || undefined) : duplicateReason,
    updatedAt: new Date().toISOString(),
  };

  if (patientIndex !== -1) {
    patients[patientIndex] = updatedPatient;
  } else {
    patients.push(updatedPatient);
  }

  patientService.upsertPatient({
    id: updatedPatient.id,
    patient_code: updatedPatient.patientIdCode,
    branch_id: updatedPatient.branchId || resolvePrototypeBranch().id,
    full_name: updatedPatient.name,
    full_name_bn: updatedPatient.nameBn,
    gender: updatedPatient.gender as any,
    approximate_age: updatedPatient.age,
    blood_group: updatedPatient.bloodGroup as any,
    primary_mobile: updatedPatient.phone,
    primary_mobile_normalized: updatedPatient.phone,
    email: updatedPatient.email,
    address: updatedPatient.address,
    city: updatedPatient.city,
    status: 'active',
    created_at: updatedPatient.createdAt,
    updated_at: updatedPatient.updatedAt,
  });

  savePatientsToDisk();

  logAuditEvent(
    'PATIENT_UPDATED',
    'patient',
    updatedPatient.id,
    `Updated details for patient ${updatedPatient.name} (${updatedPatient.patientIdCode})`
  );

  return sendSuccess(res, updatedPatient);
}

app.put(['/api/v1/patients/:id', '/patients/:id'], (req, res) => {
  return updatePatientHandler(req, res);
});

app.patch(['/api/v1/patients/:id', '/patients/:id'], (req, res) => {
  return updatePatientHandler(req, res);
});

// -------------------------------------------------------------
// Endpoints: Appointments (Under 60s Booking Flow)
// -------------------------------------------------------------

app.get('/api/v1/appointments', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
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
      'Missing appointments:read permission'
    )
  ) {
    return;
  }
  const { branchId, patientId, providerId, status, sourceId, startDate, endDate, tab, search, page, limit, date } = req.query;

  const effStartDate = (date as string) || (startDate as string);
  const effEndDate = (date as string) || (endDate as string);

  const result = appointmentService.listAppointments({
    branchId: branchId as string,
    patientId: patientId as string,
    providerId: providerId as string,
    status: status as string,
    sourceId: sourceId as string,
    startDate: effStartDate,
    endDate: effEndDate,
    tab: tab as any,
    search: search as string,
    page: page ? parseInt(page as string, 10) : 1,
    limit: limit ? parseInt(limit as string, 10) : 100,
  });

  const items = result.items.map((a: any) => {
    const pt = resolvePatientRecord(a.patient_id || a.patientId);
    let parsedDisease = a.disease_name || a.diseaseName || '';
    if (!parsedDisease && a.service_name?.includes(':')) {
      parsedDisease = a.service_name.split(':')[1]?.trim();
    }
    if (!parsedDisease && a.notes?.includes('Disease:')) {
      const match = a.notes.match(/Disease:\s*([^|\]]+)/);
      if (match) parsedDisease = match[1].trim();
    }
    let parsedMethod = a.booking_method || a.bookingMethod || '';
    if (!parsedMethod && a.notes?.includes('Method:')) {
      const match = a.notes.match(/Method:\s*([^|\]]+)/);
      if (match) parsedMethod = match[1].trim();
    }
    if (!parsedMethod && a.call_reference) {
      parsedMethod = a.call_reference.replace(/^\[Method:\s*/, '').replace(/\]$/, '').trim();
    }

    return {
      ...a,
      patientName: a.patient_name || a.patientName || pt?.name || 'Patient',
      patientPhone: a.patient_mobile || a.patientPhone || pt?.phone || '',
      patientAge: pt?.age || a.patient_summary?.approximate_age || 28,
      patientGender: pt?.gender || a.patient_summary?.gender || 'female',
      patientAddress: pt?.address || (pt?.city ? `${pt.city}` : ''),
      patientBloodGroup: pt?.bloodGroup || a.patient_summary?.blood_group || 'B+',
      diseaseName: parsedDisease || 'Acne Vulgaris',
      bookingMethod: parsedMethod || 'Phone GP',
      branchName: a.branch_name || a.branchName || resolvePrototypeBranch(a.branch_id).name,
      doctorName: a.provider_name || a.doctorName || 'Dr. Nusrat Jahan',
      appointmentDate: a.appointment_date || a.appointmentDate,
      appointmentTime: a.start_time || a.appointmentTime,
      durationMinutes: a.duration_minutes || a.durationMinutes || 30,
    };
  });

  return sendSuccess(res, items, { total: result.total, page: page || 1, limit: limit || 20 });
});

app.get('/api/v1/appointments/availability', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
      [
        'appointments:read',
        'appointments:create',
        'appointments:update',
        'appointments:*',
        'consultations:read',
        'consultations:create',
        'consultations:*',
        'call_center:read',
        'call_center:update',
      ],
      'Missing appointments:read permission'
    )
  ) {
    return;
  }
  const providerId = (req.query.providerId as string) || 'usr-101';
  const date = (req.query.date as string) || getDhakaTodayIso();
  const duration = req.query.duration ? parseInt(req.query.duration as string, 10) : schedulingSettings.defaultSlotDurationMinutes;

  const providerNameMap: Record<string, string> = {
    'usr-101': 'Dr. Nusrat Jahan',
    'usr-102': 'Dr. Farhana Khan',
    'usr-103': 'Sabrina Mostafa',
  };
  const providerName = providerNameMap[providerId] || 'Doctor';

  const bookedSlots = appointmentService.getProviderBookedSlots(providerId, date);
  const availability = computeAvailability(providerId, providerName, date, bookedSlots, duration, schedulingSettings);

  return sendSuccess(res, availability);
});

app.get(['/api/v1/calendar', '/calendar'], (req, res) => {
  const actor = checkPreviewPermission(
    res,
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
    'Missing appointments:read permission'
  );
  if (!actor) return;

  const from = req.query.from as string;
  const to = req.query.to as string;
  const providerId = req.query.providerId as string | undefined;
  const resourceId = req.query.resourceId as string | undefined;
  const branchId = (req.query.branchId as string) || resolvePrototypeBranch().id;

  if (!from || !to) {
    return sendError(res, 400, 'BAD_REQUEST', 'Both "from" and "to" parameters are required');
  }

  const fromDate = new Date(`${from}T00:00:00Z`);
  const toDate = new Date(`${to}T23:59:59Z`);
  if (toDate.getTime() < fromDate.getTime()) {
    return sendError(res, 400, 'BAD_REQUEST', '"from" date cannot be after "to" date');
  }

  const diffDays = Math.ceil((toDate.getTime() - fromDate.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays > 42) {
    return sendError(res, 400, 'BAD_REQUEST', 'Date range exceeds maximum allowed window of 42 days');
  }

  const appointmentsResult = appointmentService.listAppointments({
    branchId,
    providerId: providerId !== 'all' ? providerId : undefined,
    startDate: from,
    endDate: to,
    limit: 1000,
  });

  let filtered = appointmentsResult.items;
  if (resourceId && resourceId !== 'all') {
    filtered = filtered.filter((a) => a.resource_id === resourceId);
  }

  const maskRestrictedFields =
    Boolean(securitySettings.maskPatientMobileInCallCenter) &&
    !actorHasAnyPerm(actor, ['patients:read', 'patients:*', 'consultations:create', 'consultations:read', 'appointments:*']);

  const calendarAppointments = filtered.map((apt) => ({
    id: apt.id,
    appointment_code: apt.appointment_code,
    branch_id: apt.branch_id,
    patient_id: apt.patient_id,
    patient_name: apt.patient_name,
    patient_mobile: maskRestrictedFields ? undefined : apt.patient_mobile,
    provider_id: apt.provider_id,
    provider_name: apt.provider_name,
    resource_id: apt.resource_id,
    resource_name: apt.resource_name,
    service_name: apt.service_name,
    service_category: apt.service_category,
    appointment_date: apt.appointment_date,
    start_time: apt.start_time,
    end_time: apt.end_time,
    duration_minutes: apt.duration_minutes,
    status: apt.status,
    set_by_clinician: apt.set_by_clinician,
    is_walk_in: apt.is_walk_in,
    notes: maskRestrictedFields ? null : apt.notes,
  }));

  const schedules = scheduleRepository.getAllSchedules(
    branchId,
    providerId !== 'all' ? providerId : undefined
  );

  const timeOffs = scheduleRepository.getAllTimeOffs(
    from,
    to,
    providerId !== 'all' ? providerId : undefined
  );

  return sendSuccess(res, {
    from,
    to,
    appointments: calendarAppointments,
    schedules,
    timeOffs,
    settings: {
      drag_reschedule_enabled: true,
      operating_start_time: '09:00',
      operating_end_time: '20:00',
    },
  }, { totalAppointments: calendarAppointments.length });
});

app.get('/api/v1/appointment-sources', (_req, res) => {
  if (
    !checkPreviewPermission(
      res,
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
      'Missing appointments:read permission'
    )
  ) {
    return;
  }
  const sources = appointmentService.getSources();
  return sendSuccess(res, sources, { total: sources.length });
});

app.get('/api/v1/resources', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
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
      'Missing appointments:read permission'
    )
  ) {
    return;
  }
  const branchId = req.query.branchId as string | undefined;
  const baseResources = appointmentService.getResources(branchId && branchId !== 'all' ? branchId : undefined);
  const branchFilteredInstruments = storeInstruments.filter(
    (inst) => !branchId || branchId === 'all' || inst.branchId === branchId
  );

  const seenNames = new Set(baseResources.map((r) => `${r.resource_type}:${r.name.toLowerCase()}`));
  const extraResources: Array<Record<string, unknown>> = [];

  for (const inst of branchFilteredInstruments) {
    if (inst.assignedRoom && inst.assignedRoom.trim()) {
      const roomKey = `room:${inst.assignedRoom.trim().toLowerCase()}`;
      if (!seenNames.has(roomKey)) {
        seenNames.add(roomKey);
        extraResources.push({
          id: `res-room-${inst.assignedRoom.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          branch_id: inst.branchId,
          name: inst.assignedRoom.trim(),
          resource_type: 'room',
          is_active: true,
        });
      }
    }
    const devKey = `device:${inst.name.trim().toLowerCase()}`;
    if (inst.condition !== 'retired' && inst.condition !== 'damaged' && !seenNames.has(devKey)) {
      seenNames.add(devKey);
      extraResources.push({
        id: `res-dev-${inst.id}`,
        branch_id: inst.branchId,
        name: inst.name,
        resource_type: 'device',
        is_active: true,
      });
    }
  }

  const combined = [...baseResources, ...extraResources];
  return sendSuccess(res, combined, { total: combined.length });
});

// -------------------------------------------------------------
// Live Reception Check-In Queue Endpoints
// -------------------------------------------------------------

app.get('/api/v1/reception/queue', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
      [
        'appointments:read',
        'appointments:create',
        'appointments:update',
        'appointments:*',
        'consultations:read',
        'consultations:create',
        'billing:read',
        'billing:create',
      ],
      'Missing appointments:read permission'
    )
  ) {
    return;
  }
  const branchId = req.query.branchId as string | undefined;
  const targetDate = (req.query.date as string | undefined) || getDhakaTodayIso();
  const list = receptionQueue.filter((item) => {
    if (item.queueDate !== targetDate) return false;
    if (branchId && branchId !== 'all' && item.branchId !== branchId) return false;
    return true;
  });
  return sendSuccess(res, list, { total: list.length });
});

app.post('/api/v1/reception/queue', async (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['appointments:create', 'appointments:update', 'appointments:*'],
    'Missing appointments:update permission'
  );
  if (!actor) return;

  const schema = z.object({
    branchId: z.string().optional(),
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
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid check-in payload', parsed.error.format());
  }

  const branch = resolvePrototypeBranch(parsed.data.branchId || actor.branchId);
  const queueDate = getDhakaTodayIso();
  const branchCount = receptionQueue.filter(
    (q) => q.branchId === branch.id && q.queueDate === queueDate
  ).length;
  const tokenNumber = `T-${100 + branchCount + 1}`;
  const checkInTime = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Dhaka',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date());

  const pt = resolvePatientRecord(parsed.data.patientId);
  const created: ReceptionQueueItem = {
    id: `rq-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    tokenNumber,
    queueDate,
    branchId: branch.id,
    patientId: parsed.data.patientId,
    patientName: parsed.data.patientName,
    patientPhone: parsed.data.patientPhone || pt?.phone || '',
    appointmentId: parsed.data.appointmentId,
    doctorId: parsed.data.doctorId,
    doctorName: parsed.data.doctorName,
    roomName: parsed.data.roomName,
    serviceCategory: parsed.data.serviceCategory || 'Aesthetic Consultation',
    status: 'Waiting in Lounge',
    checkInTime,
    fitzpatrickScale: parsed.data.fitzpatrickScale,
    allergies: parsed.data.allergies || pt?.allergies || [],
    createdAt: new Date().toISOString(),
  };

  receptionQueue.unshift(created);

  if (parsed.data.appointmentId) {
    const localApt = appointments.find((a) => a.id === parsed.data.appointmentId);
    if (localApt && localApt.status === 'booked') {
      localApt.status = 'confirmed';
      localApt.updatedAt = new Date().toISOString();
    }
    try {
      await appointmentService.changeStatus(
        parsed.data.appointmentId,
        'confirmed',
        `Checked in at Reception (${tokenNumber})`,
        { id: actor.id, name: actor.name, role: actor.role }
      );
    } catch {
      // Ignore if appointment status already advanced or not in appointmentService map
    }
  }

  logAuditEvent(
    'RECEPTION_CHECKIN',
    'reception_queue',
    created.id,
    `Checked in ${created.patientName} (${tokenNumber}) to ${created.roomName} for ${created.doctorName}`
  );

  return sendSuccess(res, created, {}, 201);
});

app.patch('/api/v1/reception/queue/:id/status', async (req, res) => {
  const actor = checkPreviewPermission(
    res,
    [
      'appointments:update',
      'appointments:*',
      'consultations:create',
      'consultations:update',
      'billing:create',
      'sessions:create',
      'sessions:update',
    ],
    'Missing appointments:update permission'
  );
  if (!actor) return;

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
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid queue status', parsed.error.format());
  }
  const item = receptionQueue.find((q) => q.id === req.params.id);
  if (!item) {
    return sendError(res, 404, 'NOT_FOUND', 'Reception queue token not found');
  }
  item.status = parsed.data.status as ReceptionQueueStatus;

  if (item.appointmentId && (item.status === 'In Consultation' || item.status === 'Completed')) {
    const localApt = appointments.find((a) => a.id === item.appointmentId);
    if (localApt) {
      localApt.status = 'visited';
      localApt.updatedAt = new Date().toISOString();
    }
    try {
      await appointmentService.changeStatus(
        item.appointmentId,
        'visited',
        `Patient moved to ${item.status} (${item.tokenNumber})`,
        { id: actor.id, name: actor.name, role: actor.role }
      );
    } catch {
      // Ignore if transition already applied
    }
  }

  logAuditEvent(
    'RECEPTION_QUEUE_UPDATED',
    'reception_queue',
    item.id,
    `Queue ${item.tokenNumber} (${item.patientName}) -> ${item.status}`
  );

  return sendSuccess(res, item);
});

// -------------------------------------------------------------
// Catalog & Guidance Endpoints (Prompt 8)
// -------------------------------------------------------------

const PREVIEW_CATALOG_READ_PERMS = [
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
];

app.get(['/api/v1/catalog/categories', '/catalog/categories'], (_req, res) => {
  if (!checkPreviewPermission(res, PREVIEW_CATALOG_READ_PERMS, 'Missing catalog:read permission')) return;
  const categories = catalogService.listCategories();
  return sendSuccess(res, categories, { total: categories.length });
});

app.post(['/api/v1/catalog/categories', '/catalog/categories'], (req, res) => {
  if (!checkPreviewPermission(res, ['catalog:create', 'catalog:*'], 'Missing catalog:create permission')) return;
  const { name, name_bn, nameBn, code, description } = req.body || {};
  if (!name || typeof name !== 'string') {
    return sendError(res, 400, 'BAD_REQUEST', 'Category name is required');
  }
  const category = catalogService.createCategory({ name, name_bn: name_bn ?? nameBn, code, description });
  return sendSuccess(res, category, {}, 201);
});

app.patch(['/api/v1/catalog/categories/:id', '/catalog/categories/:id'], (req, res) => {
  if (!checkPreviewPermission(res, ['catalog:create', 'catalog:*'], 'Missing catalog:create permission')) return;
  try {
    const body = req.body || {};
    const updated = catalogService.updateCategory(String(req.params.id), {
      name: body.name,
      name_bn: body.name_bn ?? body.nameBn,
      description: body.description,
      is_active: body.is_active ?? body.isActive,
    });
    return sendSuccess(res, updated);
  } catch (err: any) {
    const status = err.statusCode || 400;
    return sendError(res, status, err.code || 'BAD_REQUEST', err.message);
  }
});

app.delete(['/api/v1/catalog/categories/:id', '/catalog/categories/:id'], (req, res) => {
  if (!checkPreviewPermission(res, ['catalog:create', 'catalog:*'], 'Missing catalog:create permission')) return;
  try {
    const removed = catalogService.deleteCategory(String(req.params.id));
    return sendSuccess(res, removed);
  } catch (err: any) {
    const status = err.statusCode || 400;
    return sendError(res, status, err.code || (status === 409 ? 'CONFLICT' : 'BAD_REQUEST'), err.message);
  }
});

app.get(['/api/v1/catalog/treatments', '/catalog/treatments'], (req, res) => {
  if (!checkPreviewPermission(res, PREVIEW_CATALOG_READ_PERMS, 'Missing catalog:read permission')) return;
  const categoryId = req.query.categoryId as string | undefined;
  const activeOnly = req.query.activeOnly === 'true';
  const search = req.query.search as string | undefined;
  const list = catalogService.listServices({ categoryId, activeOnly, search });
  return sendSuccess(res, list, { total: list.length });
});

app.get(['/api/v1/catalog/treatments/:id', '/catalog/treatments/:id'], (req, res) => {
  if (!checkPreviewPermission(res, PREVIEW_CATALOG_READ_PERMS, 'Missing catalog:read permission')) return;
  try {
    const srv = catalogService.getServiceById(String(req.params.id));
    return sendSuccess(res, srv);
  } catch (err: any) {
    return sendError(res, 404, 'NOT_FOUND', err.message);
  }
});

app.post(['/api/v1/catalog/treatments', '/catalog/treatments'], async (req, res) => {
  const actor = checkPreviewPermission(res, ['catalog:create', 'catalog:*'], 'Missing catalog:create permission');
  if (!actor) return;
  try {
    const srv = await catalogService.createService(req.body, { id: actor.id, role: actor.role });
    return sendSuccess(res, srv, {}, 201);
  } catch (err: any) {
    const status = err.statusCode || 400;
    return sendError(res, status, err.code || 'BAD_REQUEST', err.message);
  }
});

app.patch(['/api/v1/catalog/treatments/:id', '/catalog/treatments/:id'], async (req, res) => {
  const actor = checkPreviewPermission(res, ['catalog:create', 'catalog:*'], 'Missing catalog:create permission');
  if (!actor) return;
  try {
    const srv = await catalogService.updateService(String(req.params.id), req.body, { id: actor.id, role: actor.role });
    return sendSuccess(res, srv);
  } catch (err: any) {
    const status = err.statusCode || 400;
    return sendError(res, status, err.code || 'BAD_REQUEST', err.message);
  }
});

app.delete(['/api/v1/catalog/treatments/:id', '/catalog/treatments/:id'], async (req, res) => {
  const actor = checkPreviewPermission(res, ['catalog:create', 'catalog:*'], 'Missing catalog:create permission');
  if (!actor) return;
  try {
    const removed = await catalogService.deleteService(String(req.params.id), { id: actor.id, role: actor.role });
    return sendSuccess(res, removed);
  } catch (err: any) {
    const status = err.statusCode || 404;
    return sendError(res, status, err.code || 'NOT_FOUND', err.message);
  }
});

app.get(
  [
    '/api/v1/catalog/treatments/:id/followup-rules',
    '/catalog/treatments/:id/followup-rules',
    '/api/v1/catalog/treatments/:id/follow-up-rules',
    '/catalog/treatments/:id/follow-up-rules',
  ],
  (req, res) => {
    if (!checkPreviewPermission(res, PREVIEW_CATALOG_READ_PERMS, 'Missing catalog:read permission')) return;
    try {
      const rules = catalogService.getFollowupRules(String(req.params.id));
      return sendSuccess(res, rules);
    } catch (err: any) {
      return sendError(res, 404, 'NOT_FOUND', err.message);
    }
  }
);

app.post(
  [
    '/api/v1/catalog/treatments/:id/followup-rules',
    '/catalog/treatments/:id/followup-rules',
    '/api/v1/catalog/treatments/:id/follow-up-rules',
    '/catalog/treatments/:id/follow-up-rules',
  ],
  async (req, res) => {
    const actor = checkPreviewPermission(
      res,
      ['catalog:create', 'catalog:*', 'consultations:create', 'consultations:update', 'consultations:*', 'rx_protocols:create', 'settings:update'],
      'Missing permission to manage follow-up rules'
    );
    if (!actor) return;
    try {
      const rule = await catalogService.createFollowupRule(String(req.params.id), req.body, {
        id: actor.id,
        role: actor.role,
        fullName: actor.name,
        permissions: getActorPermissions(actor),
      });
      return sendSuccess(res, rule, {}, 201);
    } catch (err: any) {
      const status = err.statusCode || 400;
      return sendError(res, status, err.code || 'BAD_REQUEST', err.message);
    }
  }
);

app.delete(
  [
    '/api/v1/catalog/treatments/:id/followup-rules/:ruleId',
    '/catalog/treatments/:id/followup-rules/:ruleId',
    '/api/v1/catalog/treatments/:id/follow-up-rules/:ruleId',
    '/catalog/treatments/:id/follow-up-rules/:ruleId',
  ],
  async (req, res) => {
    const actor = checkPreviewPermission(
      res,
      ['catalog:create', 'catalog:*', 'consultations:create', 'consultations:update', 'consultations:*', 'rx_protocols:create', 'settings:update'],
      'Missing permission to manage follow-up rules'
    );
    if (!actor) return;
    try {
      const removed = await catalogService.deleteFollowupRule(
        String(req.params.id),
        String(req.params.ruleId),
        { id: actor.id, role: actor.role }
      );
      return sendSuccess(res, removed);
    } catch (err: any) {
      const status = err.statusCode || 404;
      return sendError(res, status, err.code || 'NOT_FOUND', err.message);
    }
  }
);

app.get(['/api/v1/catalog/guidance', '/catalog/guidance'], (req, res) => {
  if (!checkPreviewPermission(res, PREVIEW_CATALOG_READ_PERMS, 'Missing catalog:read permission')) return;
  const serviceId = req.query.serviceId as string | undefined;
  const status = req.query.status as any;
  const list = catalogService.listGuidance({ serviceId, status });
  return sendSuccess(res, list, { total: list.length });
});

app.get(['/api/v1/catalog/guidance/:id', '/catalog/guidance/:id'], (req, res) => {
  if (!checkPreviewPermission(res, PREVIEW_CATALOG_READ_PERMS, 'Missing catalog:read permission')) return;
  try {
    const g = catalogService.getGuidanceById(String(req.params.id));
    return sendSuccess(res, g);
  } catch (err: any) {
    return sendError(res, 404, 'NOT_FOUND', err.message);
  }
});

app.post(['/api/v1/catalog/guidance', '/catalog/guidance'], async (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['consultations:create', 'consultations:update', 'consultations:*', 'rx_protocols:create', 'catalog:create', 'catalog:*'],
    'Missing permission to create guidance'
  );
  if (!actor) return;
  try {
    const g = await catalogService.createGuidance(req.body, {
      id: actor.id,
      role: actor.role,
      fullName: actor.name,
    });
    return sendSuccess(res, g, {}, 201);
  } catch (err: any) {
    const status = err.statusCode || 400;
    return sendError(res, status, err.code || 'BAD_REQUEST', err.message);
  }
});

app.patch(['/api/v1/catalog/guidance/:id', '/catalog/guidance/:id'], async (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['consultations:create', 'consultations:update', 'consultations:*', 'rx_protocols:create', 'catalog:create', 'catalog:*'],
    'Missing permission to update guidance'
  );
  if (!actor) return;
  try {
    const g = await catalogService.updateGuidance(String(req.params.id), req.body, {
      id: actor.id,
      role: actor.role,
    });
    return sendSuccess(res, g);
  } catch (err: any) {
    const status = err.statusCode || (err.name === 'ConflictError' ? 409 : 400);
    return sendError(res, status, err.code || (status === 409 ? 'CONFLICT' : 'BAD_REQUEST'), err.message);
  }
});

app.post(['/api/v1/catalog/guidance/:id/submit', '/catalog/guidance/:id/submit'], async (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['consultations:create', 'consultations:update', 'consultations:*', 'rx_protocols:create', 'catalog:create', 'catalog:*'],
    'Missing permission to submit guidance'
  );
  if (!actor) return;
  try {
    const g = await catalogService.submitGuidance(String(req.params.id), {
      id: actor.id,
      role: actor.role,
    });
    return sendSuccess(res, g);
  } catch (err: any) {
    const status = err.statusCode || 400;
    return sendError(res, status, err.code || 'BAD_REQUEST', err.message);
  }
});

app.post(['/api/v1/catalog/guidance/:id/approve', '/catalog/guidance/:id/approve'], async (req, res) => {
  try {
    const actor = checkPreviewPermission(
      res,
      ['consultations:create', 'consultations:*', 'rx_protocols:create', 'catalog:create', 'catalog:*'],
      'Non-clinical staff cannot approve clinical food & lifestyle guidance'
    );
    if (!actor) return;
    const g = await catalogService.approveGuidance(String(req.params.id), {
      id: actor.id,
      role: actor.role,
      fullName: actor.name,
      permissions: getActorPermissions(actor),
    });
    return sendSuccess(res, g);
  } catch (err: any) {
    const status = err.statusCode || (err.name === 'ConflictError' ? 409 : 400);
    return sendError(res, status, err.code || (status === 409 ? 'CONFLICT' : 'BAD_REQUEST'), err.message);
  }
});

app.get('/api/v1/appointments/:id', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
      [
        'appointments:read',
        'appointments:create',
        'appointments:update',
        'appointments:*',
        'consultations:read',
        'consultations:create',
        'sessions:create',
        'sessions:update',
        'billing:read',
        'billing:create',
        'call_center:read',
        'call_center:update',
      ],
      'Missing appointments:read permission'
    )
  ) {
    return;
  }
  const detail = appointmentService.getAppointmentDetail(req.params.id);
  if (!detail) {
    return sendError(res, 404, 'NOT_FOUND', 'Appointment not found');
  }
  return sendSuccess(res, detail);
});

app.post('/api/v1/appointments', checkIdempotency, async (req, res) => {
  const actor = checkPreviewPermission(res, ['appointments:create', 'appointments:*'], 'Missing appointments:create permission');
  if (!actor) return;
  try {
    const raw = req.body;
    const patientId = raw.patient_id || raw.patientId;
    const providerId = raw.provider_id || raw.doctorId || 'usr-101';
    const branch = resolvePrototypeBranch(raw.branch_id || raw.branchId);
    const branchId = branch.id;
    const serviceName = raw.service_name || raw.serviceName || 'General Consultation';
    const appointmentDate = raw.appointment_date || raw.appointmentDate;
    const startTime = raw.start_time || raw.appointmentTime;

    if (!patientId || !appointmentDate || !startTime) {
      return sendError(res, 400, 'VALIDATION_ERROR', 'Missing required fields: patient_id, appointment_date, start_time');
    }

    const diseaseName = raw.disease_name || raw.diseaseName || null;
    const bookingMethod = raw.booking_method || raw.bookingMethod || null;
    const notesWithMeta = [
      diseaseName ? `Disease: ${diseaseName}` : '',
      bookingMethod ? `Method: ${bookingMethod}` : '',
      raw.notes || '',
    ].filter(Boolean).join(' | ');

    const resolvedPt = resolvePatientRecord(patientId);
    if (resolvedPt) {
      patientService.upsertPatient({
        id: resolvedPt.id,
        patient_code: resolvedPt.patientIdCode,
        branch_id: resolvedPt.branchId || branchId,
        full_name: resolvedPt.name,
        full_name_bn: resolvedPt.nameBn,
        gender: resolvedPt.gender as any,
        approximate_age: resolvedPt.age,
        blood_group: resolvedPt.bloodGroup as any,
        primary_mobile: resolvedPt.phone,
        primary_mobile_normalized: resolvedPt.phone,
        email: resolvedPt.email,
        address: resolvedPt.address,
        city: resolvedPt.city,
        status: 'active',
        created_at: resolvedPt.createdAt,
        updated_at: resolvedPt.updatedAt,
      });
      if (patientId !== resolvedPt.id) {
        patientService.upsertPatient({
          id: patientId,
          patient_code: resolvedPt.patientIdCode,
          branch_id: resolvedPt.branchId || branchId,
          full_name: resolvedPt.name,
          primary_mobile: resolvedPt.phone,
        });
      }
    }

    const requestedDuration = raw.duration_minutes || raw.durationMinutes;
    const policyCheck = validateSchedulingPolicy({
      appointmentDate,
      appointmentTime: startTime,
      durationMinutes: requestedDuration ? Number(requestedDuration) : undefined,
      settings: schedulingSettings,
    });
    if (!policyCheck.valid) {
      return sendError(res, 400, policyCheck.code, policyCheck.message);
    }

    const payload = {
      patient_id: patientId,
      patient_name: raw.patient_name || raw.patientName || resolvedPt?.name || 'Registered Patient',
      patient_mobile: raw.patient_mobile || raw.patientPhone || resolvedPt?.phone || '+8801700000000',
      patient_code: raw.patient_code || raw.patientCode || resolvedPt?.patientIdCode || `SX-2026-${patientId.replace(/[^0-9]/g, '')}`,
      branch_id: branchId,
      provider_id: providerId,
      resource_id: raw.resource_id || raw.resourceId || null,
      source_id: raw.source_id || raw.sourceId || 'src-1',
      service_category: raw.service_category || raw.serviceCategory || 'Consultation',
      service_name: raw.service_name || raw.serviceName || (diseaseName ? `Consultation: ${diseaseName}` : 'General Consultation'),
      appointment_date: appointmentDate,
      start_time: policyCheck.normalizedTime,
      duration_minutes: policyCheck.durationMinutes,
      appointment_type: raw.appointment_type || 'consultation',
      set_by_clinician: raw.set_by_clinician ?? false,
      is_walk_in: bookingMethod === 'Walk-in' || raw.is_walk_in || false,
      call_reference: raw.call_reference || raw.callReference || bookingMethod || null,
      notes: notesWithMeta || null,
      confirm_override: raw.confirm_override ?? false,
      override_reason: raw.override_reason || null,
    };

    const user = {
      id: actor.id,
      name: actor.name,
      role: actor.role,
      branchId,
    };

    const newApt = await appointmentService.createAppointment(payload as any, user, {
      bufferMinutes: schedulingSettings.patientBufferMinutes,
      allowWalkInOverlap: schedulingSettings.allowWalkInOverlap,
    });
    (newApt as any).diseaseName = diseaseName;
    (newApt as any).bookingMethod = bookingMethod;
    (newApt as any).patientName = newApt.patient_name || resolvedPt?.name || 'Patient';
    (newApt as any).patientPhone = newApt.patient_mobile || resolvedPt?.phone || '';
    (newApt as any).patientAge = resolvedPt?.age || 28;
    (newApt as any).patientGender = resolvedPt?.gender || 'female';
    (newApt as any).patientAddress = resolvedPt?.address || resolvedPt?.city || '';
    (newApt as any).patientBloodGroup = resolvedPt?.bloodGroup || 'B+';
    (newApt as any).branchName = (newApt as any).branch_name || branch.name;
    (newApt as any).doctorName = newApt.provider_name || 'Dr. Nusrat Jahan';
    (newApt as any).appointmentDate = newApt.appointment_date;
    (newApt as any).appointmentTime = newApt.start_time;

    appointments.unshift({
      id: newApt.id,
      patientId: newApt.patient_id,
      patientName: (newApt as any).patientName,
      patientPhone: (newApt as any).patientPhone,
      branchId: newApt.branch_id,
      branchName: (newApt as any).branchName,
      doctorId: newApt.provider_id,
      doctorName: (newApt as any).doctorName,
      serviceCategory: ((newApt.service_category as any) || 'General Consultation') as any,
      serviceName: newApt.service_name,
      appointmentDate: newApt.appointment_date,
      appointmentTime: newApt.start_time,
      durationMinutes: newApt.duration_minutes || policyCheck.durationMinutes,
      status: 'confirmed',
      callReference: newApt.call_reference || bookingMethod || '',
      notes: newApt.notes || '',
      createdBy: user.id,
      createdAt: newApt.created_at || new Date().toISOString(),
      updatedAt: newApt.updated_at || new Date().toISOString(),
    });

    upsertPreviewFollowupTask({
      patientId: newApt.patient_id,
      patientName: (newApt as any).patientName,
      patientPhone: (newApt as any).patientPhone,
      branchId: newApt.branch_id,
      branchName: (newApt as any).branchName,
      doctorName: (newApt as any).doctorName,
      serviceName: newApt.service_name,
      targetDate: newApt.appointment_date,
      targetTime: newApt.start_time,
      followupPurpose: 'New Booking Confirmation',
      notes: newApt.notes || undefined,
      sourceType: 'appointment',
      sourceId: newApt.id,
      appointmentId: newApt.id,
      callStatus: 'pending',
    });

    if (schedulingSettings.autoSendSmsReminder24h && (newApt as any).patientPhone) {
      smsLogs.unshift({
        id: `sms-rem-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        recipientPhone: (newApt as any).patientPhone,
        recipientName: (newApt as any).patientName,
        messageContent: `24h Reminder Scheduled: SUOXI Clinic (${newApt.service_name}) with ${(newApt as any).doctorName} on ${newApt.appointment_date} at ${newApt.start_time}.`,
        messageType: 'text',
        label: 'transactional',
        senderId: smsGatewayConfig.senderId || 'SUOXI',
        status: 'gateway_accepted',
        charsCount: 95,
        smsCount: 1,
        costBDT: 0.35,
        sentAt: new Date().toISOString(),
        triggerEvent: 'auto_reminder_24h',
      });
    }

    const idempotencyKey = req.headers['idempotency-key'] as string;
    saveIdempotency(idempotencyKey, 201, { data: newApt });

    return sendSuccess(res, newApt, {}, 201);
  } catch (err: any) {
    if (err.statusCode === 409 || err.name === 'ConflictError') {
      return sendError(res, 409, 'CONFLICT', err.message);
    }
    if (err.statusCode === 404 || err.name === 'NotFoundError') {
      return sendError(res, 404, 'NOT_FOUND', err.message);
    }
    if (err.statusCode === 400 || err.name === 'BadRequestError') {
      return sendError(res, 400, 'BAD_REQUEST', err.message);
    }
    return sendError(res, 500, 'INTERNAL_ERROR', err.message || 'Failed to create appointment');
  }
});

app.patch('/api/v1/appointments/:id', async (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['appointments:create', 'appointments:update', 'appointments:*', 'patients:create'],
    'Missing permission to edit appointment'
  );
  if (!actor) return;
  try {
    const existingApt = appointmentService.getAppointmentById(req.params.id);
    if (existingApt && (req.body?.appointment_date || req.body?.start_time || req.body?.duration_minutes)) {
      const policyCheck = validateSchedulingPolicy({
        appointmentDate: req.body?.appointment_date || existingApt.appointment_date,
        appointmentTime: req.body?.start_time || existingApt.start_time,
        durationMinutes: req.body?.duration_minutes || existingApt.duration_minutes,
        settings: schedulingSettings,
      });
      if (!policyCheck.valid) {
        return sendError(res, 400, policyCheck.code, policyCheck.message);
      }
    }
    const user = {
      id: actor.id,
      name: actor.name,
      role: actor.role,
    };
    const updated = await appointmentService.updateAppointment(req.params.id, req.body, user, {
      bufferMinutes: schedulingSettings.patientBufferMinutes,
    });
    return sendSuccess(res, updated);
  } catch (err: any) {
    if (err.statusCode === 403 || err.name === 'ForbiddenError') {
      return sendError(res, 403, 'FORBIDDEN', err.message);
    }
    if (err.statusCode === 409 || err.name === 'ConflictError') {
      return sendError(res, 409, 'CONFLICT', err.message);
    }
    if (err.statusCode === 404 || err.name === 'NotFoundError') {
      return sendError(res, 404, 'NOT_FOUND', err.message);
    }
    return sendError(res, 500, 'INTERNAL_ERROR', err.message);
  }
});

app.post('/api/v1/appointments/:id/status', async (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['appointments:update', 'appointments:*', 'consultations:create', 'consultations:update', 'sessions:create', 'sessions:update', 'call_center:update'],
    'Missing appointments:update permission'
  );
  if (!actor) return;
  try {
    const { status, reason } = req.body;
    const user = {
      id: actor.id,
      name: actor.name,
      role: actor.role,
    };
    const updated = await appointmentService.changeStatus(req.params.id, status, reason, user);
    if (updated && status === 'confirmed') {
      upsertPreviewFollowupTask({
        patientId: updated.patient_id,
        patientName: updated.patient_name || 'Patient',
        patientPhone: updated.patient_mobile || '',
        branchId: updated.branch_id,
        doctorName: updated.provider_name || 'Consultant',
        serviceName: updated.service_name || 'Clinical Consultation',
        targetDate: updated.appointment_date,
        targetTime: updated.start_time,
        followupPurpose: 'New Booking Confirmation',
        notes: updated.notes || undefined,
        sourceType: 'appointment',
        sourceId: updated.id,
        appointmentId: updated.id,
        callStatus: 'pending',
      });
    }
    return sendSuccess(res, updated);
  } catch (err: any) {
    if (err.statusCode === 409 || err.name === 'ConflictError') {
      return sendError(res, 409, 'CONFLICT', err.message);
    }
    if (err.statusCode === 404 || err.name === 'NotFoundError') {
      return sendError(res, 404, 'NOT_FOUND', err.message);
    }
    return sendError(res, 500, 'INTERNAL_ERROR', err.message);
  }
});

app.post('/api/v1/appointments/:id/cancel', async (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['appointments:cancel', 'appointments:update', 'appointments:*'],
    'Missing appointments:cancel permission'
  );
  if (!actor) return;
  try {
    const { reason } = req.body;
    if (!reason || reason.trim().length === 0) {
      return sendError(res, 400, 'BAD_REQUEST', 'Cancellation reason is mandatory');
    }
    const user = {
      id: actor.id,
      name: actor.name,
      role: actor.role,
    };
    const updated = await appointmentService.cancelAppointment(req.params.id, { reason }, user);
    return sendSuccess(res, updated);
  } catch (err: any) {
    if (err.statusCode === 409 || err.name === 'ConflictError') {
      return sendError(res, 409, 'CONFLICT', err.message);
    }
    if (err.statusCode === 404 || err.name === 'NotFoundError') {
      return sendError(res, 404, 'NOT_FOUND', err.message);
    }
    return sendError(res, 500, 'INTERNAL_ERROR', err.message);
  }
});

app.post('/api/v1/appointments/:id/reschedule', checkIdempotency, async (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['appointments:create', 'appointments:update', 'appointments:*', 'patients:create'],
    'Missing permission to reschedule appointment'
  );
  if (!actor) return;
  try {
    const existingApt = appointmentService.getAppointmentById(String(req.params.id));
    if (existingApt && (req.body?.appointment_date || req.body?.start_time)) {
      const policyCheck = validateSchedulingPolicy({
        appointmentDate: req.body?.appointment_date || existingApt.appointment_date,
        appointmentTime: req.body?.start_time || existingApt.start_time,
        durationMinutes: req.body?.duration_minutes || existingApt.duration_minutes || schedulingSettings.defaultSlotDurationMinutes,
        settings: schedulingSettings,
      });
      if (!policyCheck.valid) {
        return sendError(res, 400, policyCheck.code, policyCheck.message);
      }
    }
    const user = {
      id: actor.id,
      name: actor.name,
      role: actor.role,
    };
    const result = await appointmentService.rescheduleAppointment(String(req.params.id), req.body, user, {
      bufferMinutes: schedulingSettings.patientBufferMinutes,
    });
    const idempotencyKey = req.headers['idempotency-key'] as string;
    saveIdempotency(idempotencyKey, 200, { data: result });
    return sendSuccess(res, result);
  } catch (err: any) {
    if (err.statusCode === 409 || err.name === 'ConflictError') {
      return sendError(res, 409, 'CONFLICT', err.message);
    }
    if (err.statusCode === 404 || err.name === 'NotFoundError') {
      return sendError(res, 404, 'NOT_FOUND', err.message);
    }
    return sendError(res, 500, 'INTERNAL_ERROR', err.message);
  }
});

// -------------------------------------------------------------
// Endpoints: Call Center "Tomorrow's Sessions" Workbench
// -------------------------------------------------------------

app.get('/api/v1/call-center/tomorrow-calls', (_req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['call_center:read', 'call_center:update', 'call_center:*', 'appointments:read', 'appointments:create'],
      'Missing call_center:read permission'
    )
  ) {
    return;
  }
  const dhakaToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
  const dhakaTwoDaysAhead = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(
    new Date(Date.now() + 2 * 86_400_000)
  );
  const aptMap = new Map(appointments.map((a) => [a.id, a]));
  const existingAptIds = new Set(callTasks.map((t) => t.appointmentId).filter(Boolean));
  const synthesized: typeof callTasks = [];
  for (const apt of appointments) {
    if (existingAptIds.has(apt.id)) continue;
    const isUpcoming =
      ['scheduled', 'booked', 'confirmed'].includes(String(apt.status)) &&
      apt.appointmentDate >= dhakaToday &&
      apt.appointmentDate <= dhakaTwoDaysAhead;
    const isAbsent =
      apt.status === 'no_show' ||
      (['scheduled', 'booked', 'confirmed'].includes(String(apt.status)) && apt.appointmentDate < dhakaToday);
    if (!isUpcoming && !isAbsent) continue;
    synthesized.push({
      id: `call-${apt.id}`,
      appointmentId: apt.id,
      patientId: apt.patientId,
      patientName: apt.patientName,
      patientPhone: apt.patientPhone,
      appointmentDate: apt.appointmentDate,
      appointmentTime: apt.appointmentTime,
      doctorName: apt.doctorName,
      serviceName: apt.serviceName,
      branchName: apt.branchName,
      branchId: apt.branchId,
      callStatus: 'pending',
      smsStatus: 'pending',
      callAttempts: 0,
      followupPurpose: isAbsent ? 'Overdue Re-engagement' : 'New Booking Confirmation',
      patientIntent: 'Follow-up Later',
      nextFollowupDate: apt.appointmentDate,
      nextFollowupTime: apt.appointmentTime,
      sourceType: 'appointment',
      sourceId: apt.id,
      isAutoGenerated: true,
      appointmentStatus: apt.status,
    });
  }
  const combined = [...callTasks, ...synthesized];
  const sorted = combined
    .sort((a, b) => {
      const da = a.nextFollowupDate || a.appointmentDate || '';
      const db = b.nextFollowupDate || b.appointmentDate || '';
      return da.localeCompare(db) || (a.appointmentTime || '').localeCompare(b.appointmentTime || '');
    })
    .map((task) => {
      const linkedApt = task.appointmentId ? aptMap.get(task.appointmentId) : undefined;
      const withStatus = linkedApt ? { ...task, appointmentStatus: linkedApt.status } : task;
      return securitySettings.maskPatientMobileInCallCenter
        ? { ...withStatus, patientPhone: maskPhoneNumber(withStatus.patientPhone) }
        : withStatus;
    });
  return sendSuccess(res, sorted, {
    total: sorted.length,
    masked: Boolean(securitySettings.maskPatientMobileInCallCenter),
  });
});

app.patch('/api/v1/call-center/calls/:id', (req, res) => {
  const actor = checkPreviewPermission(res, ['call_center:update', 'call_center:*'], 'Missing call_center:update permission');
  if (!actor) return;

  const schema = z.object({
    callStatus: z.enum([
      'pending',
      'call_attempted',
      'confirmed',
      'rescheduled',
      'no_answer',
      'left_voicemail',
      'cancelled',
    ]).optional(),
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
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid call log data', parsed.error.format());
  }

  const task = callTasks.find((t) => t.id === req.params.id);
  if (!task) {
    return sendError(res, 404, 'NOT_FOUND', 'Call task not found');
  }

  // Update call status independently of SMS status (Hard Rule 7)
  if (parsed.data.callStatus) {
    task.callStatus = parsed.data.callStatus;
  }
  if (parsed.data.smsStatus) {
    task.smsStatus = parsed.data.smsStatus;
  }
  if (parsed.data.callNotes !== undefined) {
    task.callNotes = parsed.data.callNotes;
  }
  if (parsed.data.callOutcome) {
    task.callOutcome = parsed.data.callOutcome;
  }
  if (parsed.data.patientIntent) {
    task.patientIntent = parsed.data.patientIntent;
  }
  if (parsed.data.followupPurpose) {
    task.followupPurpose = parsed.data.followupPurpose;
  }
  if (parsed.data.nextFollowupDate) {
    task.nextFollowupDate = parsed.data.nextFollowupDate;
  }
  if (parsed.data.nextFollowupTime) {
    task.nextFollowupTime = parsed.data.nextFollowupTime;
  }
  if (parsed.data.incrementAttempts !== false) {
    task.callAttempts += 1;
    task.lastCalledAt = new Date().toISOString();
  }
  task.agentId = actor.id;
  task.agentName = actor.name;

  // Sync appointment status if confirmed/cancelled
  // Hard Rule 2: Call center records call outcomes but NEVER overwrites doctor's schedule
  const apt = appointments.find((a) => a.id === task.appointmentId);
  if (apt) {
    if (parsed.data.callStatus === 'confirmed') {
      apt.status = 'confirmed';
    } else if (parsed.data.callStatus === 'cancelled') {
      apt.status = 'cancelled';
      apt.statusReason = `Cancelled during pre-session call: ${parsed.data.callNotes || 'Patient requested'}`;
    }
    apt.updatedAt = new Date().toISOString();
  }

  logAuditEvent(
    'CALL_TASK_UPDATED',
    'call_center',
    task.id,
    `Call task updated to ${task.callStatus}. SMS Gateway Status: ${task.smsStatus}. Attempts: ${task.callAttempts}`
  );

  const responseTask = securitySettings.maskPatientMobileInCallCenter
    ? { ...task, patientPhone: maskPhoneNumber(task.patientPhone) }
    : task;
  return sendSuccess(res, responseTask);
});

app.post('/api/v1/call-center/calls/:id/book-appointment', async (req, res) => {
  const actor = getRequestAuthUser() || currentUser;
  const actorPerms = getActorPermissions(actor);
  if (
    !hasPermissionCode(actorPerms, 'call_center:update') &&
    !hasPermissionCode(actorPerms, 'appointments:create')
  ) {
    return sendError(res, 403, 'FORBIDDEN', 'Missing permission to confirm/book follow-up appointment');
  }

  const schema = z.object({
    appointmentDate: z.string().min(8).optional(),
    appointmentTime: z.string().min(3).optional(),
    doctorId: z.string().optional(),
    serviceName: z.string().optional(),
    notes: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid booking payload', parsed.error.format());
  }

  const task = callTasks.find((t) => t.id === req.params.id);
  if (!task) {
    return sendError(res, 404, 'NOT_FOUND', 'Call task not found');
  }

  const targetDate = (parsed.data.appointmentDate || task.nextFollowupDate || task.appointmentDate).slice(0, 10);
  const targetTime = parsed.data.appointmentTime || task.nextFollowupTime || task.appointmentTime || '11:00';
  const serviceName = parsed.data.serviceName || task.serviceName || 'Follow-up Consultation';

  if (task.appointmentId) {
    const existingApt = appointments.find((a) => a.id === task.appointmentId);
    if (existingApt) {
      existingApt.status = 'confirmed';
      existingApt.appointmentDate = targetDate;
      existingApt.appointmentTime = targetTime;
      existingApt.updatedAt = new Date().toISOString();
    }
    task.callStatus = 'confirmed';
    task.patientIntent = 'Appointment Confirmed';
    task.callOutcome = task.callOutcome || 'Connected';
    task.appointmentDate = targetDate;
    task.appointmentTime = targetTime;
    task.nextFollowupDate = targetDate;
    task.nextFollowupTime = targetTime;
    task.agentId = actor.id;
    task.agentName = actor.name;
    const safeTask = securitySettings.maskPatientMobileInCallCenter
      ? { ...task, patientPhone: maskPhoneNumber(task.patientPhone) }
      : task;
    return sendSuccess(res, { task: safeTask, appointmentId: task.appointmentId }, {}, 201);
  }

  const pt = resolvePatientRecord(task.patientId);
  const branch = resolvePrototypeBranch(task.branchId || pt?.branchId || actor.branchId);
  const matchedDoc =
    (parsed.data.doctorId ? staffUsers.find((u) => u.id === parsed.data.doctorId) : undefined) ||
    staffUsers.find((u) => u.name.toLowerCase() === (task.doctorName || '').toLowerCase()) ||
    staffUsers.find((u) => u.role === 'doctor') ||
    staffUsers[0];
  const doctorId = matchedDoc?.id || actor.id;
  const doctorName = task.doctorName || matchedDoc?.name || 'Dr. Nusrat Jahan';

  const newApt = await appointmentService.createAppointment(
    {
      patient_id: task.patientId,
      patient_name: task.patientName,
      patient_mobile: task.patientPhone,
      patient_code: pt?.patientIdCode || task.patientId,
      branch_id: branch.id,
      provider_id: doctorId,
      service_category: task.sourceType === 'package_session' ? 'Skin Care' : 'Consultation',
      service_name: serviceName,
      appointment_date: targetDate,
      start_time: targetTime,
      duration_minutes: 30,
      appointment_type: 'consultation',
      set_by_clinician: task.sourceType === 'consultation' || task.sourceType === 'prescription',
      call_reference: 'CRM Follow-up Confirmation',
      notes: parsed.data.notes || task.callNotes || 'Booked from CRM Follow-up confirmation',
    } as any,
    { id: actor.id, name: actor.name, role: actor.role, branchId: branch.id }
  );

  appointments.unshift({
    id: newApt.id,
    patientId: task.patientId,
    patientName: task.patientName,
    patientPhone: task.patientPhone,
    branchId: branch.id,
    branchName: branch.name,
    doctorId,
    doctorName,
    serviceCategory: (task.sourceType === 'package_session' ? 'Skin Care' : 'General Consultation') as any,
    serviceName,
    appointmentDate: targetDate,
    appointmentTime: targetTime,
    durationMinutes: 30,
    status: 'confirmed',
    callReference: 'CRM Follow-up Confirmation',
    notes: parsed.data.notes || task.callNotes || '',
    createdBy: actor.id,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  task.appointmentId = newApt.id;
  task.callStatus = 'confirmed';
  task.patientIntent = 'Appointment Confirmed';
  task.callOutcome = task.callOutcome || 'Connected';
  task.appointmentDate = targetDate;
  task.appointmentTime = targetTime;
  task.nextFollowupDate = targetDate;
  task.nextFollowupTime = targetTime;
  task.agentId = actor.id;
  task.agentName = actor.name;

  logAuditEvent(
    'FOLLOWUP_CONVERTED_TO_APPOINTMENT',
    'appointment',
    newApt.id,
    `Converted CRM follow-up ${task.id} into confirmed appointment on ${targetDate} ${targetTime}`
  );

  const safeTask = securitySettings.maskPatientMobileInCallCenter
    ? { ...task, patientPhone: maskPhoneNumber(task.patientPhone) }
    : task;
  return sendSuccess(res, { task: safeTask, appointmentId: newApt.id }, {}, 201);
});

// -------------------------------------------------------------
// Endpoints: Doctor Consultation & Next Session Date (Hard Rule 2)
// -------------------------------------------------------------

app.get('/api/v1/consultations', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['consultations:read', 'consultations:create', 'consultations:update', 'consultations:*', 'patients:read', 'reports:read'],
      'Missing consultations:read permission'
    )
  ) {
    return;
  }
  const { patientId } = req.query;
  let list = [...consultations];
  if (patientId) {
    list = list.filter((c) => c.patientId === patientId);
  }
  return sendSuccess(res, list);
});

app.post('/api/v1/consultations', (req, res) => {
  // Hard Rule 8: Server-side RBAC validation
  const actor = checkPreviewPermission(res, ['consultations:create', 'consultations:*'], 'Missing consultations:create permission');
  if (!actor) return;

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
    nextSessionDate: z.string().optional(), // Doctor sets this!
    nextSessionNotes: z.string().optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid consultation data', parsed.error.format());
  }

  const data = parsed.data;
  const patient = patients.find((p) => p.id === data.patientId);
  if (!patient) {
    return sendError(res, 404, 'NOT_FOUND', 'Patient not found');
  }

  const newConsultation: Consultation = {
    id: `cons-${consultations.length + 1}`,
    patientId: patient.id,
    patientName: patient.name,
    doctorId: actor.id,
    doctorName: actor.name,
    appointmentId: data.appointmentId,
    visitType: data.visitType || 'New',
    previousPrescriptionId: data.previousPrescriptionId,
    consultationDate: new Date().toISOString().split('T')[0],
    chiefComplaints: data.chiefComplaints,
    examinationNotes: data.examinationNotes,
    clinicalDiagnosis: data.clinicalDiagnosis,
    skinAnalysis: data.skinAnalysis,
    recommendedProcedures: data.recommendedProcedures,
    recommendedProcedureItems: data.recommendedProcedureItems,
    nextSessionDate: data.nextSessionDate,
    nextSessionNotes: data.nextSessionNotes,
    createdAt: new Date().toISOString(),
  };

  consultations.unshift(newConsultation);

  // If appointment was linked, mark it visited
  if (data.appointmentId) {
    const apt = appointments.find((a) => a.id === data.appointmentId);
    if (apt) {
      apt.status = 'visited';
      apt.updatedAt = new Date().toISOString();
    }
  }

  if (newConsultation.nextSessionDate) {
    upsertPreviewFollowupTask({
      patientId: patient.id,
      patientName: patient.name,
      patientPhone: patient.phone,
      branchId: patient.branchId || actor.branchId,
      doctorName: actor.name,
      serviceName:
        (newConsultation.recommendedProcedures && newConsultation.recommendedProcedures.length > 0
          ? newConsultation.recommendedProcedures[0]
          : newConsultation.clinicalDiagnosis) || 'Follow-up Consultation',
      targetDate: newConsultation.nextSessionDate,
      followupPurpose:
        newConsultation.visitType === 'Procedure Review'
          ? 'Treatment Post-Care Follow-up'
          : 'General Clinical Followup',
      notes: newConsultation.nextSessionNotes || `Doctor follow-up for ${newConsultation.clinicalDiagnosis}`,
      sourceType: 'consultation',
      sourceId: newConsultation.id,
    });
  }

  logAuditEvent(
    'CONSULTATION_CREATED',
    'consultation',
    newConsultation.id,
    `Dr. ${actor.name} completed consultation for ${patient.name}. Next Session Date: ${newConsultation.nextSessionDate || 'None'}`
  );

  return sendSuccess(res, newConsultation, {}, 201);
});

// -------------------------------------------------------------
// Endpoints: Prescriptions & Frozen Food/Lifestyle Snapshot (Hard Rule 6)
// -------------------------------------------------------------

app.get('/api/v1/prescriptions', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['prescriptions:read', 'prescriptions:create', 'prescriptions:*', 'patients:read'],
      'Missing prescriptions:read permission'
    )
  ) {
    return;
  }
  const { patientId } = req.query;
  let list = prescriptions.map((rx) => {
    const pt = patients.find((p) => p.id === rx.patientId);
    const cons = consultations.find((c) => c.id === rx.consultationId);
    return {
      ...rx,
      patientCode: rx.patientCode || pt?.patientIdCode || rx.patientId,
      patientPhone: rx.patientPhone || pt?.phone,
      patientAddress: rx.patientAddress || pt?.address || pt?.city,
      chiefComplaints: rx.chiefComplaints || cons?.chiefComplaints,
      recommendedProcedures:
        rx.recommendedProcedures && rx.recommendedProcedures.length > 0
          ? rx.recommendedProcedures
          : cons?.recommendedProcedures,
      recommendedProcedureItems:
        rx.recommendedProcedureItems && rx.recommendedProcedureItems.length > 0
          ? rx.recommendedProcedureItems
          : cons?.recommendedProcedureItems,
      skinAnalysis: rx.skinAnalysis || (cons?.skinAnalysis ? { ...cons.skinAnalysis, skinType: pt?.skinType } : undefined),
    };
  });
  if (patientId) {
    list = list.filter((p) => p.patientId === patientId);
  }
  return sendSuccess(res, list);
});

app.post('/api/v1/prescriptions', (req, res) => {
  // Hard Rule 8: Server-side RBAC
  const actor = checkPreviewPermission(res, ['prescriptions:create', 'prescriptions:*'], 'Missing prescriptions:create permission');
  if (!actor) return;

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
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid prescription payload', parsed.error.format());
  }

  const data = parsed.data;
  const patient = patients.find((p) => p.id === data.patientId);
  if (!patient) {
    return sendError(res, 404, 'NOT_FOUND', 'Patient not found');
  }

  const rxId = `rx-${prescriptions.length + 1}`;
  const prescriptionCode = `RX-2026-${(310 + prescriptions.length + 1).toString().padStart(4, '0')}`;

  // Hard Rule 6: Finalized prescriptions are never silently edited; a correction creates a new version.
  // The food/lifestyle page is a frozen snapshot.
  const newRx: Prescription = {
    id: rxId,
    prescriptionCode,
    patientId: patient.id,
    patientCode: patient.patientIdCode,
    patientName: patient.name,
    patientAge: patient.age,
    patientGender: patient.gender,
    patientPhone: patient.phone,
    patientAddress: patient.address || patient.city,
    doctorId: actor.id,
    doctorName: actor.name,
    doctorCredentials: actor.specialization
      ? `${actor.specialization} (${actor.bmdcRegNo || 'BMDC Reg'})`
      : 'Consultant Aesthetic Dermatologist',
    consultationId: data.consultationId,
    visitType: data.visitType || 'New',
    previousPrescriptionId: data.previousPrescriptionId,
    chiefComplaints: data.chiefComplaints,
    pastHistory: data.pastHistory,
    operationHistory: data.operationHistory,
    investigations: data.investigations,
    diagnosis: data.diagnosis,
    skinAnalysis: data.skinAnalysis,
    recommendedProcedures: data.recommendedProcedures,
    recommendedProcedureItems: data.recommendedProcedureItems,
    adviceList: data.adviceList,
    planNotes: data.planNotes,
    medicines: data.medicines.map((m, idx) => ({ ...m, id: `med-${rxId}-${idx + 1}` })),
    lifestyleGuidance: {
      id: `flg-${rxId}`,
      prescriptionId: rxId,
      isFrozenSnapshot: true, // Frozen snapshot (Hard Rule 6)
      snapshotVersion: 1,
      ...data.lifestyleGuidance,
      createdAt: new Date().toISOString(),
    },
    nextSessionDate: data.nextSessionDate,
    version: 1,
    isFinalized: true,
    language: data.language,
    createdAt: new Date().toISOString(),
  };

  prescriptions.unshift(newRx);

  if (newRx.nextSessionDate) {
    upsertPreviewFollowupTask({
      patientId: patient.id,
      patientName: patient.name,
      patientPhone: patient.phone,
      branchId: patient.branchId || actor.branchId,
      doctorName: actor.name,
      serviceName:
        (newRx.recommendedProcedures && newRx.recommendedProcedures.length > 0
          ? newRx.recommendedProcedures[0]
          : newRx.diagnosis) || 'Doctor Follow-up',
      targetDate: newRx.nextSessionDate,
      followupPurpose: 'Treatment Post-Care Follow-up',
      notes: newRx.planNotes || `Follow-up prescribed on ${newRx.prescriptionCode}`,
      sourceType: 'prescription',
      sourceId: newRx.id,
    });
  }

  logAuditEvent(
    'PRESCRIPTION_FINALIZED',
    'prescription',
    newRx.id,
    `Dr. ${actor.name} finalized prescription ${newRx.prescriptionCode} with frozen Food & Lifestyle snapshot for ${patient.name}`
  );

  return sendSuccess(res, newRx, {}, 201);
});

// -------------------------------------------------------------
// Endpoints: Clinical Rx Protocols & Care Templates
// -------------------------------------------------------------

const rxProtocolMedicineSchema = z.object({
  name: z.string().min(1),
  genericName: z.string().optional(),
  form: z.enum(['Tablet', 'Capsule', 'Cream', 'Gel', 'Serum', 'Sunscreen', 'Facewash', 'Lotion']),
  dosage: z.string(),
  duration: z.string(),
  instructions: z.string(),
  instructionsBn: z.string().optional(),
});

const rxProtocolSchema = z.object({
  name: z.string().min(2),
  subtitle: z.string().default(''),
  category: z.enum([
    'Pigmentation & Melasma',
    'Acne & Sebum',
    'Laser & Scar Recovery',
    'Hair & PRP',
    'Anti-Aging & Glow',
    'General Dermatology',
  ]).default('General Dermatology'),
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

app.get('/api/v1/rx-protocols', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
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
      'Missing rx_protocols:read permission'
    )
  ) {
    return;
  }
  const activeOnly = req.query.activeOnly === 'true';
  const list = activeOnly ? rxProtocols.filter((p) => p.isActive) : rxProtocols;
  return sendSuccess(res, list, { total: list.length });
});

app.post('/api/v1/rx-protocols', (req, res) => {
  const actor = checkPreviewPermission(res, ['rx_protocols:create', 'rx_protocols:*'], 'Missing rx_protocols:create permission');
  if (!actor) return;

  const parsed = rxProtocolSchema.safeParse(req.body);
  if (!parsed.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid Rx protocol payload', parsed.error.format());
  }

  const data = parsed.data;
  if (data.isDefaultBaseline) {
    rxProtocols.forEach((p) => {
      p.isDefaultBaseline = false;
    });
  }

  const newProto: RxProtocol = {
    id: `proto-${Date.now()}`,
    ...data,
    createdBy: actor.name,
    updatedAt: new Date().toISOString(),
  };

  rxProtocols.unshift(newProto);

  logAuditEvent(
    'RX_PROTOCOL_CREATED',
    'rx_protocol',
    newProto.id,
    `${actor.name} created Rx protocol "${newProto.name}"`
  );

  return sendSuccess(res, newProto, {}, 201);
});

app.put('/api/v1/rx-protocols/:id', (req, res) => {
  const actor = checkPreviewPermission(res, ['rx_protocols:create', 'rx_protocols:*'], 'Missing rx_protocols:create permission');
  if (!actor) return;

  const protoId = String(req.params.id);
  const idx = rxProtocols.findIndex((p) => p.id === protoId);
  if (idx === -1) {
    return sendError(res, 404, 'NOT_FOUND', `Rx protocol "${protoId}" not found`);
  }

  const parsed = rxProtocolSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid Rx protocol update payload', parsed.error.format());
  }

  const data = parsed.data;
  if (data.isDefaultBaseline) {
    rxProtocols.forEach((p) => {
      p.isDefaultBaseline = false;
    });
  }

  const updated: RxProtocol = {
    ...rxProtocols[idx],
    ...data,
    updatedAt: new Date().toISOString(),
  };
  rxProtocols[idx] = updated;

  logAuditEvent(
    'RX_PROTOCOL_UPDATED',
    'rx_protocol',
    updated.id,
    `${actor.name} updated Rx protocol "${updated.name}"`
  );

  return sendSuccess(res, updated);
});

app.delete('/api/v1/rx-protocols/:id', (req, res) => {
  const actor = checkPreviewPermission(res, ['rx_protocols:create', 'rx_protocols:*'], 'Missing rx_protocols:create permission');
  if (!actor) return;

  const protoId = String(req.params.id);
  const idx = rxProtocols.findIndex((p) => p.id === protoId);
  if (idx === -1) {
    return sendError(res, 404, 'NOT_FOUND', `Rx protocol "${protoId}" not found`);
  }

  const [removed] = rxProtocols.splice(idx, 1);

  if (removed.isDefaultBaseline && rxProtocols.length > 0) {
    rxProtocols[0].isDefaultBaseline = true;
  }

  logAuditEvent(
    'RX_PROTOCOL_DELETED',
    'rx_protocol',
    removed.id,
    `${actor.name} deleted Rx protocol "${removed.name}"`
  );

  return sendSuccess(res, { deleted: true, id: removed.id });
});

const clinicalPresetsUpdateSchema = z.object({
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

app.get('/api/v1/clinical-presets', (_req, res) => {
  if (
    !checkPreviewPermission(
      res,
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
      'Missing permission to read clinical presets'
    )
  ) {
    return;
  }
  return sendSuccess(res, clinicalPresets);
});

app.put('/api/v1/clinical-presets', (req, res) => {
  const actor = getRequestAuthUser() || currentUser;
  const perms = getActorPermissions(actor);
  const canManage =
    hasPermissionCode(perms, 'rx_protocols:create') ||
    hasPermissionCode(perms, 'consultations:create') ||
    hasPermissionCode(perms, 'settings:update');
  if (!canManage) {
    return sendError(res, 403, 'FORBIDDEN', 'Missing permission to update clinical presets');
  }

  const parsed = clinicalPresetsUpdateSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid clinical presets payload', parsed.error.format());
  }

  clinicalPresets = normalizeClinicalPresets({
    ...clinicalPresets,
    ...parsed.data,
    updatedAt: new Date().toISOString(),
    updatedBy: actor.name,
  });

  logAuditEvent(
    'CLINICAL_PRESETS_UPDATED',
    'clinical_presets',
    'clinical_presets',
    `${actor.name} updated consultation quick presets & advice chips`
  );

  return sendSuccess(res, clinicalPresets);
});

// -------------------------------------------------------------
// Endpoints: Medical Documents & Clinical Attachments (EMR/EHR)
// -------------------------------------------------------------

const previewMedicalDocCreateSchema = z.object({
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

const previewMedicalDocUpdateSchema = z.object({
  title: z.string().min(1).max(255).optional(),
  category: z.enum(['Before-After Photos', 'Informed Consent', 'Lab & Biopsy', 'Patch Test']).optional(),
  procedureName: z.string().max(255).optional(),
  sessionNumber: z.number().int().positive().max(100).nullable().optional(),
  photoType: z.enum(['before', 'after', 'during']).nullable().optional(),
  clinicalNotes: z.string().max(2000).nullable().optional(),
  signedByPatient: z.boolean().optional(),
  isConfidential: z.boolean().optional(),
  storagePath: z.string().optional(),
  fileFormat: z.enum(['PNG', 'JPG', 'PDF']).optional(),
  fileSize: z.string().max(40).optional(),
  beforeStoragePath: z.string().optional(),
  signatureDataUrl: z.string().optional(),
});

app.get('/api/v1/medical-documents', async (req, res) => {
  const actor = getRequestAuthUser() || currentUser;
  if (!actor) return sendError(res, 401, 'AUTH_REQUIRED', 'Authentication required');
  const granted = getActorPermissions(actor);
  if (!hasPermissionCode(granted, 'files:read')) {
    return sendError(res, 403, 'FORBIDDEN', 'Missing files:read permission');
  }

  const scope = await resolveAuthorizedBranchScope(
    actor,
    (req.query.branchId as string | undefined) || (req.headers['x-branch-id'] as string | undefined)
  );
  if (!scope.allowed) {
    return sendError(res, 403, 'FORBIDDEN', 'Cross-branch clinical documents access denied');
  }

  const canViewConfidential = actorHasAnyPerm(actor, [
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
  const { patientId, type, category } = req.query;

  let list = medicalDocuments.filter((d) => !d.deletedAt);
  if (!canViewConfidential) {
    list = list.filter((d) => d.isConfidential === false);
  }
  if (scope.branchId) {
    list = list.filter((d) => {
      const resolvedBranch = d.branchId || patients.find((p) => p.id === d.patientId)?.branchId;
      return resolvedBranch === scope.branchId;
    });
  }
  if (patientId) {
    list = list.filter((d) => d.patientId === patientId);
  }
  if (type && type !== 'all') {
    list = list.filter((d) => d.type === type || d.category === type);
  }
  if (category && category !== 'all') {
    list = list.filter((d) => d.category === category);
  }

  list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return sendSuccess(res, list, { total: list.length });
});

app.post('/api/v1/medical-documents', async (req, res) => {
  const actor = getRequestAuthUser() || currentUser;
  if (!actor) return sendError(res, 401, 'AUTH_REQUIRED', 'Authentication required');
  const granted = getActorPermissions(actor);
  if (!hasPermissionCode(granted, 'files:upload')) {
    return sendError(res, 403, 'FORBIDDEN', 'Missing files:upload permission');
  }

  const parsed = previewMedicalDocCreateSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return sendError(
      res,
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid medical document payload',
      parsed.error.format()
    );
  }

  const data = parsed.data;
  const patient = patients.find((p) => p.id === data.patientId || p.patientIdCode === data.patientId);
  if (!patient) {
    return sendError(res, 404, 'NOT_FOUND', 'Patient not found');
  }

  if (patient.branchId && !(await canUserAccessBranch(actor, patient.branchId))) {
    return sendError(res, 403, 'FORBIDDEN', 'Cross-branch clinical document upload denied');
  }

  try {
    const id = `doc-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const docCode = `DOC-2026-${(100 + medicalDocuments.length + 1).toString().padStart(4, '0')}`;

    let storagePath = data.storagePath ? String(data.storagePath).trim() : '';
    let fileUrl = data.fileUrl ? String(data.fileUrl).trim() : '';
    let fileSize = data.fileSize || '';
    let fileFormat: MedicalAttachment['fileFormat'] = data.fileFormat || 'PNG';

    if (fileUrl.startsWith('data:')) {
      const stored = await savePrivateDataUrl(fileUrl, data.category || data.type);
      storagePath = stored.storagePath;
      fileSize = stored.fileSizeLabel;
      fileFormat = stored.fileFormat;
    }

    let beforeStoragePath = data.beforeStoragePath ? String(data.beforeStoragePath).trim() : '';
    if (data.beforeFileUrl && data.beforeFileUrl.startsWith('data:')) {
      const storedBefore = await savePrivateDataUrl(data.beforeFileUrl, 'clinical_photos');
      beforeStoragePath = storedBefore.storagePath;
    }

    let signatureStoragePath = data.signatureStoragePath ? String(data.signatureStoragePath).trim() : '';
    if (data.signatureDataUrl && data.signatureDataUrl.startsWith('data:')) {
      const storedSig = await savePrivateDataUrl(data.signatureDataUrl, 'consent_forms');
      signatureStoragePath = storedSig.storagePath;
      if (!storagePath) {
        storagePath = storedSig.storagePath;
        fileSize = storedSig.fileSizeLabel;
        fileFormat = storedSig.fileFormat;
      }
    }

    if (!storagePath) {
      return sendError(
        res,
        400,
        'FILE_REQUIRED',
        'Please attach a clinical photo, PDF document, or digital signature before saving.'
      );
    }

    const derivedType: MedicalAttachment['type'] =
      data.type ||
      (data.category === 'Informed Consent'
        ? 'consent_form'
        : data.category === 'Lab & Biopsy'
        ? 'lab_biopsy_report'
        : data.category === 'Patch Test'
        ? 'patch_test'
        : 'clinical_photo');

    const resolvedUrl = `/api/v1/files/by-doc/${id}`;
    const signed = Boolean(data.signedByPatient || signatureStoragePath);

    const newDoc: MedicalAttachment = {
      id,
      documentCode: docCode,
      patientId: patient.id,
      patientCode: patient.patientIdCode,
      patientName: patient.name,
      patientPhone: patient.phone,
      branchId: patient.branchId,
      type: derivedType,
      title: data.title.trim(),
      titleBn: data.titleBn || undefined,
      category: data.category || 'Before-After Photos',
      procedureName: data.procedureName || undefined,
      sessionNumber: data.sessionNumber ? Number(data.sessionNumber) : undefined,
      photoType: data.photoType || undefined,
      storagePath,
      fileUrl: resolvedUrl,
      thumbnailUrl: fileFormat === 'PDF' ? undefined : resolvedUrl,
      beforeStoragePath: beforeStoragePath || undefined,
      beforeFileUrl: beforeStoragePath ? `/api/v1/files/by-doc/${id}?variant=before` : undefined,
      signatureStoragePath: signatureStoragePath || undefined,
      signatureUrl: signatureStoragePath ? `/api/v1/files/by-doc/${id}?variant=signature` : undefined,
      fileSize: fileSize || 'File attached',
      fileFormat,
      doctorName: actor.name,
      signedByPatient: signed,
      signatureDate: signed ? new Date().toISOString().split('T')[0] : undefined,
      clinicalNotes: data.clinicalNotes || undefined,
      isConfidential: data.isConfidential !== false,
      createdAt: new Date().toISOString(),
    };

    medicalDocuments.unshift(newDoc);
    saveMedicalDocumentsToDisk();

    logAuditEvent(
      'MEDICAL_DOCUMENT_UPLOADED',
      'medical_document',
      newDoc.id,
      `Uploaded ${newDoc.category} (${newDoc.documentCode}) "${newDoc.title}" for patient ${newDoc.patientName}`
    );

    return sendSuccess(res, newDoc, {}, 201);
  } catch (err) {
    const e = err as Error & { statusCode?: number; code?: string };
    return sendError(res, e.statusCode || 400, e.code || 'UPLOAD_FAILED', e.message);
  }
});

app.patch('/api/v1/medical-documents/:id', async (req, res) => {
  const actor = getRequestAuthUser() || currentUser;
  if (!actor) return sendError(res, 401, 'AUTH_REQUIRED', 'Authentication required');
  const granted = getActorPermissions(actor);
  if (!hasPermissionCode(granted, 'files:upload')) {
    return sendError(res, 403, 'FORBIDDEN', 'Missing files:upload permission');
  }

  const parsed = previewMedicalDocUpdateSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return sendError(
      res,
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid medical document update payload',
      parsed.error.format()
    );
  }

  const doc = medicalDocuments.find((d) => d.id === req.params.id && !d.deletedAt);
  if (!doc) {
    return sendError(res, 404, 'NOT_FOUND', 'Medical document not found');
  }

  const docBranch = doc.branchId || patients.find((p) => p.id === doc.patientId)?.branchId;
  if (docBranch && !(await canUserAccessBranch(actor, docBranch))) {
    return sendError(res, 403, 'FORBIDDEN', 'Cross-branch clinical document update denied');
  }

  try {
    const u = parsed.data;
    if (u.title !== undefined) doc.title = u.title.trim();
    if (u.category !== undefined) {
      doc.category = u.category;
      doc.type =
        u.category === 'Informed Consent'
          ? 'consent_form'
          : u.category === 'Lab & Biopsy'
          ? 'lab_biopsy_report'
          : u.category === 'Patch Test'
          ? 'patch_test'
          : 'clinical_photo';
    }
    if (u.procedureName !== undefined) doc.procedureName = u.procedureName || undefined;
    if (u.sessionNumber !== undefined) doc.sessionNumber = u.sessionNumber ?? undefined;
    if (u.photoType !== undefined) doc.photoType = u.photoType ?? undefined;
    if (u.clinicalNotes !== undefined) doc.clinicalNotes = u.clinicalNotes ?? undefined;
    if (u.isConfidential !== undefined) doc.isConfidential = u.isConfidential;

    if (u.storagePath) {
      doc.storagePath = u.storagePath;
      doc.fileUrl = `/api/v1/files/by-doc/${doc.id}`;
      if (u.fileFormat) doc.fileFormat = u.fileFormat;
      if (u.fileSize) doc.fileSize = u.fileSize;
      doc.thumbnailUrl = doc.fileFormat === 'PDF' ? undefined : doc.fileUrl;
    }

    if (u.beforeStoragePath) {
      doc.beforeStoragePath = u.beforeStoragePath;
      doc.beforeFileUrl = `/api/v1/files/by-doc/${doc.id}?variant=before`;
    }

    if (u.signatureDataUrl && u.signatureDataUrl.startsWith('data:')) {
      const storedSig = await savePrivateDataUrl(u.signatureDataUrl, 'consent_forms');
      doc.signatureStoragePath = storedSig.storagePath;
      doc.signatureUrl = `/api/v1/files/by-doc/${doc.id}?variant=signature`;
      doc.signedByPatient = true;
      doc.signatureDate = new Date().toISOString().split('T')[0];
    } else if (u.signedByPatient !== undefined) {
      doc.signedByPatient = u.signedByPatient;
      doc.signatureDate = u.signedByPatient ? doc.signatureDate || new Date().toISOString().split('T')[0] : undefined;
    }

    doc.updatedAt = new Date().toISOString();
    saveMedicalDocumentsToDisk();

    logAuditEvent(
      'MEDICAL_DOCUMENT_UPDATED',
      'medical_document',
      doc.id,
      `Updated ${doc.documentCode} ("${doc.title}")`
    );

    return sendSuccess(res, doc);
  } catch (err) {
    const e = err as Error & { statusCode?: number; code?: string };
    return sendError(res, e.statusCode || 400, e.code || 'UPDATE_FAILED', e.message);
  }
});

app.delete('/api/v1/medical-documents/:id', async (req, res) => {
  const actor = getRequestAuthUser() || currentUser;
  if (!actor) return sendError(res, 401, 'AUTH_REQUIRED', 'Authentication required');
  const granted = getActorPermissions(actor);
  if (!hasPermissionCode(granted, 'files:delete')) {
    return sendError(res, 403, 'FORBIDDEN', 'Missing files:delete permission');
  }

  const doc = medicalDocuments.find((d) => d.id === req.params.id && !d.deletedAt);
  if (!doc) {
    return sendError(res, 404, 'NOT_FOUND', 'Medical document not found');
  }

  const docBranch = doc.branchId || patients.find((p) => p.id === doc.patientId)?.branchId;
  if (docBranch && !(await canUserAccessBranch(actor, docBranch))) {
    return sendError(res, 403, 'FORBIDDEN', 'Cross-branch clinical document deletion denied');
  }

  const now = new Date().toISOString();
  doc.deletedAt = now;
  doc.updatedAt = now;
  saveMedicalDocumentsToDisk();

  logAuditEvent(
    'MEDICAL_DOCUMENT_DELETED',
    'medical_document',
    doc.id,
    `Archived/deleted medical document ${doc.documentCode} ("${doc.title}")`
  );

  return sendSuccess(res, { deleted: true, id: doc.id });
});

// -------------------------------------------------------------
// Helper: Compute Package Financials (Strict Advance Pre-payment & Zero-Due Lock)
// -------------------------------------------------------------

function computePackageFinancials(pkg: TreatmentPackage): TreatmentPackage {
  // 1. Find linked invoice
  const inv = invoices.find(
    (i) =>
      i.id === pkg.invoiceId ||
      i.invoiceNumber === pkg.invoiceId ||
      (pkg.patientId === i.patientId &&
        i.items.some(
          (it) =>
            it.description.toLowerCase().includes(pkg.packageName.toLowerCase()) ||
            pkg.packageName.toLowerCase().includes(it.description.toLowerCase())
        ))
  );

  let totalPaid = 0;
  if (inv) {
    const validPayments = paymentRecords.filter((p) => p.invoiceId === inv.id && p.status === 'valid');
    const invoicePaid = validPayments.reduce((sum, p) => sum + p.amountBDT, 0);
    const siblings = packages.filter((p) => p.invoiceId === inv.id && p.status !== 'expired');
    if (siblings.length > 1) {
      const siblingSum = siblings.reduce((s, p) => s + Math.max(0, p.priceBDT), 0);
      totalPaid =
        siblingSum > 0
          ? Math.min(pkg.priceBDT, Math.round(((invoicePaid * pkg.priceBDT) / siblingSum) * 100) / 100)
          : invoicePaid;
    } else {
      totalPaid = invoicePaid;
    }
  } else if (pkg.paidAmountBDT !== undefined) {
    totalPaid = pkg.paidAmountBDT;
  } else {
    // Legacy fallback: if completed sessions exist, assume they were covered
    const perSession = pkg.totalSessions > 0 ? pkg.priceBDT / pkg.totalSessions : 0;
    totalPaid = pkg.completedSessions * perSession;
  }

  const perSessionPriceBDT =
    pkg.totalSessions > 0 ? Math.round((pkg.priceBDT / pkg.totalSessions) * 100) / 100 : 0;
  const paidAmountBDT = totalPaid;
  const dueAmountBDT = Math.max(0, Math.round((pkg.priceBDT - paidAmountBDT) * 100) / 100);

  // Strict Rule: A session can NEVER be taken on due!
  // unlockedSessions = Math.min(totalSessions, Math.floor((paidAmount + 0.01) / perSessionPrice))
  const unlockedSessions =
    perSessionPriceBDT > 0
      ? Math.min(pkg.totalSessions, Math.floor((paidAmountBDT + 0.01) / perSessionPriceBDT))
      : pkg.totalSessions;

  // Advance credit = Total paid - (completed sessions * per session price)
  const advanceCreditBDT = Math.max(
    0,
    Math.round((paidAmountBDT - pkg.completedSessions * perSessionPriceBDT) * 100) / 100
  );

  return {
    ...pkg,
    paidAmountBDT,
    dueAmountBDT,
    perSessionPriceBDT,
    unlockedSessions,
    advanceCreditBDT,
  };
}

// -------------------------------------------------------------
// Endpoints: Packages & Non-Duplicate Session Deductions (Hard Rule 5)
// -------------------------------------------------------------

app.get('/api/v1/packages', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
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
      'Missing packages:read permission'
    )
  ) {
    return;
  }
  const { patientId } = req.query;
  let list = [...packages];
  if (patientId) {
    list = list.filter((p) => p.patientId === patientId);
  }
  const enrichedList = list.map((pkg) => {
    const base = computePackageFinancials(pkg);
    const latestWithDate = [...packageDeductions]
      .filter((d) => d.packageId === pkg.id && Boolean(d.nextSessionDate))
      .sort((a, b) => b.sessionNumber - a.sessionNumber || b.deductedAt.localeCompare(a.deductedAt))[0];
    if (latestWithDate?.nextSessionDate && base.remainingSessions > 0) {
      return {
        ...base,
        nextSessionDate: latestWithDate.nextSessionDate,
        nextSessionNotes: latestWithDate.nextSessionNotes,
      };
    }
    return base;
  });
  return sendSuccess(res, enrichedList);
});

app.get('/api/v1/packages/master', (_req, res) => {
  if (
    !checkPreviewPermission(
      res,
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
      'Missing packages:read permission'
    )
  ) {
    return;
  }
  return sendSuccess(res, masterPackages);
});

app.post('/api/v1/packages/master', (req, res) => {
  if (!checkPreviewPermission(res, ['packages:create', 'packages:*'], 'Missing packages:create permission')) {
    return;
  }
  const {
    name,
    nameBn,
    serviceCategory,
    totalSessions,
    regularPriceBDT,
    packagePriceBDT,
    validityMonths,
    minIntervalDays,
    description,
    descriptionBn,
    includedServices,
  } = req.body;
  if (!name || !totalSessions || !packagePriceBDT) {
    return sendError(res, 400, 'BAD_REQUEST', 'Name, totalSessions, and packagePriceBDT are required');
  }
  const reg = Number(regularPriceBDT) || Number(packagePriceBDT);
  const pkgPr = Number(packagePriceBDT);
  const newMaster: MasterPackage = {
    id: `mpkg-${Date.now()}`,
    code: `PKG-${Date.now().toString().slice(-4)}`,
    name,
    nameBn: nameBn || undefined,
    serviceCategory: serviceCategory || 'Skin Care',
    totalSessions: Number(totalSessions),
    regularPriceBDT: reg,
    packagePriceBDT: pkgPr,
    savingsBDT: Math.max(0, reg - pkgPr),
    validityMonths: Number(validityMonths) || 6,
    minIntervalDays: Number(minIntervalDays) || 14,
    description: description || '',
    descriptionBn: descriptionBn || undefined,
    includedServices: Array.isArray(includedServices) ? includedServices : [name],
    isActive: true,
    createdAt: new Date().toISOString(),
  };
  masterPackages.unshift(newMaster);
  return sendSuccess(res, newMaster, {}, 201);
});

app.patch('/api/v1/packages/master/:id', (req, res) => {
  if (!checkPreviewPermission(res, ['packages:create', 'packages:*'], 'Missing packages:create permission')) {
    return;
  }
  const pkg = masterPackages.find((p) => p.id === req.params.id);
  if (!pkg) {
    return sendError(res, 404, 'NOT_FOUND', 'Master package not found');
  }
  const body = req.body || {};
  if (typeof body.name === 'string' && body.name.trim()) pkg.name = body.name.trim();
  if (body.nameBn !== undefined) pkg.nameBn = body.nameBn || undefined;
  if (typeof body.serviceCategory === 'string' && body.serviceCategory.trim()) {
    pkg.serviceCategory = body.serviceCategory.trim();
  }
  if (body.totalSessions !== undefined) pkg.totalSessions = Math.max(1, Number(body.totalSessions) || pkg.totalSessions);
  if (body.regularPriceBDT !== undefined) pkg.regularPriceBDT = Math.max(0, Number(body.regularPriceBDT) || 0);
  if (body.packagePriceBDT !== undefined) pkg.packagePriceBDT = Math.max(0, Number(body.packagePriceBDT) || 0);
  pkg.savingsBDT = Math.max(0, pkg.regularPriceBDT - pkg.packagePriceBDT);
  if (body.validityMonths !== undefined) pkg.validityMonths = Math.max(1, Number(body.validityMonths) || pkg.validityMonths);
  if (body.minIntervalDays !== undefined) pkg.minIntervalDays = Math.max(0, Number(body.minIntervalDays) || 0);
  if (body.description !== undefined) pkg.description = String(body.description || '');
  if (body.descriptionBn !== undefined) pkg.descriptionBn = body.descriptionBn || undefined;
  if (Array.isArray(body.includedServices)) pkg.includedServices = body.includedServices;
  if (body.isActive !== undefined) pkg.isActive = Boolean(body.isActive);

  logAuditEvent('MASTER_PACKAGE_UPDATED', 'master_package', pkg.id, `Updated master package ${pkg.name}`);
  return sendSuccess(res, pkg);
});

app.delete('/api/v1/packages/master/:id', (req, res) => {
  if (!checkPreviewPermission(res, ['packages:create', 'packages:*'], 'Missing packages:create permission')) {
    return;
  }
  const idx = masterPackages.findIndex((p) => p.id === req.params.id);
  if (idx === -1) {
    return sendError(res, 404, 'NOT_FOUND', 'Master package not found');
  }
  const [removed] = masterPackages.splice(idx, 1);
  logAuditEvent('MASTER_PACKAGE_DELETED', 'master_package', removed.id, `Deleted master package ${removed.name}`);
  return sendSuccess(res, { deleted: true, id: removed.id });
});

app.get('/api/v1/packages/deductions', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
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
      'Missing packages:read permission'
    )
  ) {
    return;
  }
  const { packageId } = req.query;
  let list = [...packageDeductions];
  if (packageId) {
    list = list.filter((d) => d.packageId === packageId);
  }
  return sendSuccess(res, list.reverse());
});

app.post('/api/v1/packages', (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['packages:create', 'billing:create', 'billing:*', 'packages:*'],
    'Missing packages:create permission'
  );
  if (!actor) return;
  const {
    patientId,
    patientName,
    packageName,
    serviceCategory,
    totalSessions,
    priceBDT,
    validityMonths,
    invoiceId,
    initialPayment,
  } = req.body;
  if (!patientId || !patientName || !packageName || !totalSessions) {
    return sendError(res, 400, 'BAD_REQUEST', 'Missing required package fields');
  }
  const months = Number(validityMonths) || 6;
  const expiry = new Date();
  expiry.setMonth(expiry.getMonth() + months);
  const total = Number(priceBDT) || 0;

  // Generate or link invoice
  const invId = invoiceId || `inv-${Date.now().toString().slice(-4)}`;
  let linkedInvoice = invoices.find((inv) => inv.id === invId);

  if (!linkedInvoice) {
    const pkgBranch = resolvePrototypeBranch(actor.branchId);
    const invNumber = `INV-2026-${(600 + invoices.length + 1).toString().padStart(4, '0')}`;
    linkedInvoice = {
      id: invId,
      invoiceNumber: invNumber,
      patientId,
      patientName,
      branchId: pkgBranch.id,
      branchName: pkgBranch.name,
      items: [
        {
          id: `it-${Date.now()}`,
          description: `${packageName} (${totalSessions} Sessions)`,
          quantity: 1,
          unitPriceBDT: total,
          discountBDT: 0,
          totalBDT: total,
        },
      ],
      subtotalBDT: total,
      vatPercent: 0,
      vatAmountBDT: 0,
      discountBDT: 0,
      totalAmountBDT: total,
      paidAmountBDT: 0,
      dueAmountBDT: total,
      status: 'unpaid',
      payments: [],
      createdAt: new Date().toISOString(),
      createdBy: actor.name,
    };
    invoices.unshift(linkedInvoice);
  }

  // If initialPayment provided (e.g. Day 1 advance payment)
  if (initialPayment && Number(initialPayment.amountBDT) > 0) {
    const payAmt = Math.min(Number(initialPayment.amountBDT), total);
    const payRec: PaymentRecord = {
      id: `pay-${paymentRecords.length + 1}`,
      invoiceId: linkedInvoice.id,
      receiptNumber: `RCP-2026-${(40 + paymentRecords.length + 1).toString().padStart(4, '0')}`,
      amountBDT: payAmt,
      method: initialPayment.method || 'cash',
      transactionRef: initialPayment.transactionRef || `ADV-${Math.floor(1000 + Math.random() * 9000)}`,
      paidAt: new Date().toISOString(),
      receivedBy: actor.name,
      status: 'valid',
    };
    paymentRecords.push(payRec);
    linkedInvoice.paidAmountBDT = payAmt;
    linkedInvoice.dueAmountBDT = Math.max(0, total - payAmt);
    linkedInvoice.status = linkedInvoice.dueAmountBDT <= 0.01 ? 'paid' : 'partially_paid';
  }

  const rawPackage: TreatmentPackage = {
    id: `pkg-${Date.now()}`,
    patientId,
    patientName,
    packageName,
    serviceCategory: serviceCategory || 'Skin Care',
    totalSessions: Number(totalSessions),
    completedSessions: 0,
    remainingSessions: Number(totalSessions),
    priceBDT: total,
    purchaseDate: new Date().toISOString().split('T')[0],
    expiryDate: expiry.toISOString().split('T')[0],
    invoiceId: linkedInvoice.id,
    status: 'active',
  };

  packages.unshift(rawPackage);
  const computed = computePackageFinancials(rawPackage);
  return sendSuccess(res, computed, {}, 201);
});

// Record Package Installment / Advance Payment
app.post('/api/v1/packages/:id/payments', checkIdempotency, (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['packages:payment', 'payments:create', 'billing:create', 'billing:*', 'packages:*'],
    'Missing packages:payment permission'
  );
  if (!actor) return;

  const schema = z.object({
    amountBDT: z.number().positive('Payment amount must be greater than zero'),
    method: z.enum(['cash', 'bangla_qr', 'card', 'bkash', 'nagad', 'bank_transfer', 'wallet']),
    transactionRef: z.string().optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid payment payload', parsed.error.format());
  }

  const pkg = packages.find((p) => p.id === req.params.id);
  if (!pkg) {
    return sendError(res, 404, 'NOT_FOUND', 'Package not found');
  }

  // Find or create linked invoice
  let invoice = invoices.find((inv) => inv.id === pkg.invoiceId || inv.invoiceNumber === pkg.invoiceId);
  if (!invoice) {
    const pkgBranch = resolvePrototypeBranch(actor.branchId);
    const invNumber = `INV-2026-${(600 + invoices.length + 1).toString().padStart(4, '0')}`;
    invoice = {
      id: pkg.invoiceId || `inv-${Date.now().toString().slice(-4)}`,
      invoiceNumber: invNumber,
      patientId: pkg.patientId,
      patientName: pkg.patientName,
      branchId: pkgBranch.id,
      branchName: pkgBranch.name,
      items: [
        {
          id: `it-${Date.now()}`,
          description: `${pkg.packageName} (${pkg.totalSessions} Sessions)`,
          quantity: 1,
          unitPriceBDT: pkg.priceBDT,
          discountBDT: 0,
          totalBDT: pkg.priceBDT,
        },
      ],
      subtotalBDT: pkg.priceBDT,
      vatPercent: 0,
      vatAmountBDT: 0,
      discountBDT: 0,
      totalAmountBDT: pkg.priceBDT,
      paidAmountBDT: 0,
      dueAmountBDT: pkg.priceBDT,
      status: 'unpaid',
      payments: [],
      createdAt: new Date().toISOString(),
      createdBy: actor.name,
    };
    pkg.invoiceId = invoice.id;
    invoices.unshift(invoice);
  }

  // Calculate current paid directly from valid payment records
  const validPayments = paymentRecords.filter((p) => p.invoiceId === invoice!.id && p.status === 'valid');
  const currentPaid = validPayments.reduce((sum, p) => sum + p.amountBDT, 0);
  const currentDue = Math.max(0, invoice.totalAmountBDT - currentPaid);

  if (parsed.data.amountBDT > currentDue + 0.01) {
    return sendError(
      res,
      422,
      'EXCEEDS_DUE_AMOUNT',
      `Payment amount ৳ ${parsed.data.amountBDT} exceeds remaining due amount ৳ ${currentDue.toFixed(2)}`
    );
  }

  if (parsed.data.method === 'wallet') {
    const pt = resolvePatientRecord(pkg.patientId);
    if (!pt) {
      return sendError(res, 404, 'NOT_FOUND', 'Patient not found for Advance Wallet deduction');
    }
    const currentWallet = derivePreviewPatientWallet(pt.id);
    if (parsed.data.amountBDT > currentWallet.balanceBDT + 0.01) {
      return sendError(
        res,
        422,
        'INSUFFICIENT_ADVANCE_BALANCE',
        `Insufficient Advance Balance. Available: ৳ ${currentWallet.balanceBDT.toLocaleString()}, Requested: ৳ ${parsed.data.amountBDT.toLocaleString()}.`
      );
    }
    deductPreviewAdvanceWallet({
      patient: pt,
      branchId: invoice.branchId,
      branchName: invoice.branchName,
      amountBDT: parsed.data.amountBDT,
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      notes: `Package Installment (${pkg.packageName})`,
      actorName: actor.name,
    });
  }

  // Append new payment record
  const payment: PaymentRecord = {
    id: `pay-${paymentRecords.length + 1}`,
    invoiceId: invoice.id,
    receiptNumber: `${parsed.data.method === 'wallet' ? 'WLT' : 'RCP'}-2026-${(40 + paymentRecords.length + 1).toString().padStart(4, '0')}`,
    amountBDT: parsed.data.amountBDT,
    method: parsed.data.method,
    transactionRef:
      parsed.data.transactionRef ||
      `${parsed.data.method.toUpperCase()}-${Math.floor(1000 + Math.random() * 9000)}`,
    paidAt: new Date().toISOString(),
    receivedBy: actor.name,
    status: 'valid',
  };

  paymentRecords.push(payment);

  const updatedValidPayments = paymentRecords.filter((p) => p.invoiceId === invoice!.id && p.status === 'valid');
  const newPaidAmount = updatedValidPayments.reduce((sum, p) => sum + p.amountBDT, 0);
  const newDueAmount = Math.max(0, invoice.totalAmountBDT - newPaidAmount);

  invoice.paidAmountBDT = newPaidAmount;
  invoice.dueAmountBDT = newDueAmount;
  invoice.status = newDueAmount <= 0.01 ? 'paid' : 'partially_paid';

  logAuditEvent(
    'PACKAGE_PAYMENT_RECORDED',
    'package',
    pkg.id,
    `Recorded package installment of ৳ ${payment.amountBDT.toLocaleString()} via ${payment.method} (${payment.receiptNumber}). Linked Invoice: ${invoice.invoiceNumber}. Remaining due: ৳ ${newDueAmount.toFixed(2)}`
  );

  const updatedPkg = computePackageFinancials(pkg);

  const idempotencyKey = req.headers['idempotency-key'] as string;
  saveIdempotency(idempotencyKey, 201, { data: { package: updatedPkg, invoice, payment } });

  return sendSuccess(res, { package: updatedPkg, invoice, payment }, {}, 201);
});

app.post('/api/v1/packages/deduct-session', checkIdempotency, (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['packages:deduct', 'sessions:create', 'sessions:update', 'sessions:*'],
    'Missing packages:deduct or sessions:create permission'
  );
  if (!actor) return;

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
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid session deduction', parsed.error.format());
  }

  const data = parsed.data;
  const pkg = packages.find((p) => p.id === data.packageId);
  if (!pkg) {
    return sendError(res, 404, 'NOT_FOUND', 'Package not found');
  }

  // Hard Rule 5: A package session can never be deducted twice
  if (pkg.remainingSessions <= 0 || pkg.completedSessions >= pkg.totalSessions) {
    return sendError(
      res,
      409,
      'PACKAGE_EXHAUSTED',
      `Cannot deduct session: All ${pkg.totalSessions} sessions of package "${pkg.packageName}" have already been completed.`
    );
  }

  const nextSessionNumber = pkg.completedSessions + 1;

  // Strict Advance Pre-payment & Zero-Due Session Lock Check:
  const financial = computePackageFinancials(pkg);
  const unlockedSessions = financial.unlockedSessions ?? 0;

  if (pkg.completedSessions >= unlockedSessions) {
    // Next session is LOCKED because payments made do not cover session #nextSessionNumber!
    const perSession = financial.perSessionPriceBDT || (pkg.priceBDT / pkg.totalSessions);
    const neededCumulative = nextSessionNumber * perSession;
    const currentPaid = financial.paidAmountBDT || 0;
    const neededNow = Math.max(0, Math.round(neededCumulative - currentPaid));

    return sendError(
      res,
      402,
      'SESSION_PAYMENT_REQUIRED',
      `সেশন #${nextSessionNumber} এর ফি অপরিশোধিত। সেশনের বিল বাকি (Due) রেখে ট্রিটমেন্ট গ্রহণ অনুমোদিত নয়। এই সেশনটি আনলক করতে সর্বনিম্ন ৳ ${neededNow.toLocaleString('en-BD')} অগ্রিম/কিস্তি পরিশোধ করুন।`,
      {
        packageId: pkg.id,
        packageName: pkg.packageName,
        patientName: pkg.patientName,
        nextSessionNumber,
        perSessionPriceBDT: perSession,
        currentPaidBDT: currentPaid,
        neededPaymentBDT: neededNow,
        totalDueBDT: financial.dueAmountBDT,
        invoiceId: pkg.invoiceId,
        unlockedSessions,
      }
    );
  }

  // Verify that this specific session number has not already been logged
  const existingDeduction = packageDeductions.find(
    (d) => d.packageId === pkg.id && d.sessionNumber === nextSessionNumber
  );
  if (existingDeduction) {
    return sendError(
      res,
      409,
      'DUPLICATE_SESSION_DEDUCTION',
      `Session #${nextSessionNumber} has already been logged on ${existingDeduction.deductedAt}. Cannot deduct twice.`
    );
  }

  pkg.completedSessions += 1;
  pkg.remainingSessions -= 1;
  if (pkg.remainingSessions === 0) {
    pkg.status = 'completed';
  }

  const cleanNextDate = data.nextSessionDate ? data.nextSessionDate.slice(0, 10) : undefined;
  const deduction: PackageDeduction = {
    id: `ded-${packageDeductions.length + 1}`,
    packageId: pkg.id,
    patientId: pkg.patientId,
    sessionNumber: nextSessionNumber,
    deductedAt: new Date().toISOString(),
    therapistId: actor.id,
    therapistName: data.therapistName,
    treatmentNotes: data.treatmentNotes,
    machineSettings: data.machineSettings,
    nextSessionDate: cleanNextDate,
    nextSessionNotes: data.nextSessionNotes || undefined,
  };

  packageDeductions.push(deduction);

  if (cleanNextDate) {
    const pt = resolvePatientRecord(pkg.patientId);
    upsertPreviewFollowupTask({
      patientId: pkg.patientId,
      patientName: pt?.name || pkg.patientName,
      patientPhone: pt?.phone || '',
      branchId: pt?.branchId || actor.branchId,
      doctorName: data.therapistName || actor.name,
      serviceName: `${pkg.packageName} (Next Session #${nextSessionNumber + 1})`,
      targetDate: cleanNextDate,
      followupPurpose: 'Package Session Reminder',
      notes: data.nextSessionNotes || `Scheduled after Session #${nextSessionNumber}: ${data.treatmentNotes}`,
      sourceType: 'package_session',
      sourceId: deduction.id,
    });
  }

  logAuditEvent(
    'PACKAGE_SESSION_DEDUCTED',
    'package',
    pkg.id,
    `Deducted session ${nextSessionNumber}/${pkg.totalSessions} for patient ${pkg.patientName}. Remaining: ${pkg.remainingSessions}`
  );

  const updatedFinancial = computePackageFinancials(pkg);
  const idempotencyKey = req.headers['idempotency-key'] as string;
  saveIdempotency(idempotencyKey, 200, { data: { package: updatedFinancial, deduction } });

  return sendSuccess(res, { package: updatedFinancial, deduction });
});

// -------------------------------------------------------------
// Endpoints: Invoices & Payments (Hard Rule 4: Paid amount & due are DERIVED)
// -------------------------------------------------------------

app.get('/api/v1/invoices', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['invoices:read', 'invoices:void', 'invoices:*', 'billing:read', 'billing:create', 'billing:*', 'payments:create', 'reports:read'],
      'Missing invoices:read permission'
    )
  ) {
    return;
  }
  const { patientId, status } = req.query;
  let list = invoices.map((inv) => {
    // Populate associated payments
    const payments = paymentRecords.filter((p) => p.invoiceId === inv.id);
    return { ...inv, payments };
  });

  if (patientId) {
    list = list.filter((i) => i.patientId === patientId);
  }
  if (status) {
    list = list.filter((i) => i.status === status);
  }

  return sendSuccess(res, list);
});

app.post('/api/v1/invoices', checkIdempotency, async (req, res) => {
  try {
    const actor = checkPreviewPermission(
      res,
      ['billing:create', 'payments:create', 'billing:*', 'invoices:*'],
      'Missing billing:create permission'
    );
    if (!actor) return;

    const schema = z.object({
      patientId: z.string(),
      branchId: z.string().default(resolvePrototypeBranch(actor.branchId).id),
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
      return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid invoice items', parsed.error.format());
    }

    const data = parsed.data;
    const patient = patients.find((p) => p.id === data.patientId);
    if (!patient) {
      return sendError(res, 404, 'NOT_FOUND', 'Patient not found');
    }

    // Validate stock availability before mutating inventory
    const requestedByItem = new Map<string, number>();
    for (const it of data.items) {
      if (it.itemType === 'product' && it.inventoryItemId) {
        requestedByItem.set(
          it.inventoryItemId,
          (requestedByItem.get(it.inventoryItemId) || 0) + Number(it.quantity)
        );
      }
    }
    const todayDhaka = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
    for (const [invId, qty] of requestedByItem.entries()) {
      const invItem = inventoryItems.find((i) => i.id === invId);
      if (!invItem) {
        return sendError(res, 404, 'NOT_FOUND', `Inventory product '${invId}' not found`);
      }
      const isExpired = invItem.status === 'expired' || (Boolean(invItem.expiryDate) && invItem.expiryDate < todayDhaka);
      if (isExpired) {
        return sendError(
          res,
          422,
          'EXPIRED_ITEM',
          `Cannot sell expired product "${invItem.name}" (Expiry: ${invItem.expiryDate}).`
        );
      }
      if (invItem.currentStock < qty) {
        return sendError(
          res,
          422,
          'INSUFFICIENT_STOCK',
          `Insufficient stock for ${invItem.name}. Available: ${invItem.currentStock}, requested: ${qty}.`
        );
      }
    }

    const branch = branches.find((b) => b.id === data.branchId) || branches[0];

    const grossSubtotal = data.items.reduce((sum, it) => sum + Number(it.quantity) * Number(it.unitPriceBDT), 0);
    const totalLineDiscount = data.items.reduce((sum, it) => sum + Number(it.discountBDT || 0), 0);
    const totalDiscountBDT = totalLineDiscount + Number(data.discountBDT || 0);
    const discountCategory = data.discountCategory || 'general';

    let verifiedStaff: StaffDiscountVerifyResult | null = null;
    if (discountCategory === 'staff_own' || discountCategory === 'staff_refer') {
      if (!data.staffEmployeeId) {
        return sendError(
          res,
          400,
          'VALIDATION_ERROR',
          'Staff Employee ID is required when applying a Staff Own or Staff Refer discount.'
        );
      }
      const staffCheck = verifyPreviewStaffEmployee(data.staffEmployeeId, discountCategory);
      if (!staffCheck.ok) {
        return sendError(res, staffCheck.statusCode, staffCheck.code, staffCheck.message);
      }
      verifiedStaff = staffCheck.data;
    }

    const grantedPerms = getActorPermissions(actor);
    const canApproveUnlimitedDiscount =
      grantedPerms.includes('*') ||
      grantedPerms.includes('billing:discount_unlimited') ||
      actorHasAnyPerm(actor, ['refunds:approve', 'settings:update']);

    const applicableMaxPct = verifiedStaff
      ? verifiedStaff.maxAllowedPercent
      : Number(securitySettings.maxDiscountPercentWithoutApproval ?? 5);

    const discountCheck = validateDiscountPolicy({
      grossSubtotal,
      totalLineDiscount,
      invoiceDiscount: Number(data.discountBDT || 0),
      maxDiscountPercentWithoutApproval: applicableMaxPct,
      actorRole: actor.role,
      canApproveUnlimitedDiscount,
    });

    const needsMonthlyLimitOverride = Boolean(
      verifiedStaff && verifiedStaff.monthlyLimitExceeded && !canApproveUnlimitedDiscount
    );

    let otpApprover: { approverId: string; approverName: string; approverRole: string } | null = null;
    if (!discountCheck.allowed || needsMonthlyLimitOverride) {
      const previewTokenRes = consumePreviewDiscountApprovalToken({
        approvalToken: data.discountApprovalToken,
        actor,
        requestedDiscountPercent: discountCheck.discountPercent,
        requestedDiscountBDT: totalDiscountBDT,
      });
      const tokenRes = previewTokenRes.valid
        ? previewTokenRes
        : await consumeDiscountApprovalToken({
            approvalToken: data.discountApprovalToken,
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
        return sendError(
          res,
          403,
          'DISCOUNT_APPROVAL_REQUIRED',
          data.discountApprovalToken ? tokenRes.reason : defaultMsg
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

  let subtotal = 0;
  const computedItems = data.items.map((it, idx) => {
    const itemTotal = it.quantity * it.unitPriceBDT - it.discountBDT;
    subtotal += itemTotal;
    return {
      id: `it-${Date.now()}-${idx}`,
      description: it.description,
      quantity: it.quantity,
      unitPriceBDT: it.unitPriceBDT,
      discountBDT: it.discountBDT,
      totalBDT: itemTotal,
      itemType: it.itemType,
      inventoryItemId: it.inventoryItemId,
    };
  });

  const vatAmount = (subtotal * data.vatPercent) / 100;
  const totalAmount = Math.max(0, Number((subtotal + vatAmount - data.discountBDT).toFixed(2)));

  // Validate initialPayments, Strict No-Due Enforcement, and Advance Wallet balance BEFORE mutating state
  const initialPaysInput = Array.isArray(data.initialPayments)
    ? data.initialPayments.filter((p) => Number(p.amountBDT || 0) > 0)
    : [];
  const totalInitialPlanned = initialPaysInput.reduce((s, p) => s + Number(p.amountBDT || 0), 0);

  if (data.enforceZeroDue && totalInitialPlanned + 0.01 < totalAmount) {
    const dueGap = Math.max(0, Number((totalAmount - totalInitialPlanned).toFixed(2)));
    return sendError(
      res,
      422,
      'DUE_NOT_ALLOWED_FOR_TREATMENT',
      `Due রেখে ট্রিটমেন্ট বিল অনুমোদিত নয়। সম্পূর্ণ বিল পরিশোধের জন্য আরও ৳ ${dueGap.toLocaleString()} পেমেন্ট অথবা Advance Wallet ব্যালেন্স প্রয়োজন।`
    );
  }

  const walletRequestedTotal = initialPaysInput
    .filter((p) => p.method === 'wallet')
    .reduce((s, p) => s + Number(p.amountBDT || 0), 0);
  if (walletRequestedTotal > 0) {
    const currentWallet = derivePreviewPatientWallet(patient.id);
    if (walletRequestedTotal > currentWallet.balanceBDT + 0.01) {
      return sendError(
        res,
        422,
        'INSUFFICIENT_ADVANCE_BALANCE',
        `Insufficient Patient Advance Balance. Available: ৳ ${currentWallet.balanceBDT.toLocaleString()}, Requested: ৳ ${walletRequestedTotal.toLocaleString()}.`
      );
    }
  }

  const invoiceId = `inv-${invoices.length + 301}`;
  const invoiceNumber = `INV-2026-${(590 + invoices.length + 1).toString().padStart(4, '0')}`;

  const recordedPays: PaymentRecord[] = [];
  let remainingDueForInitial = totalAmount;
  for (const initPay of initialPaysInput) {
    if (remainingDueForInitial <= 0.01) break;
    const payAmt = Number(Math.min(Number(initPay.amountBDT || 0), remainingDueForInitial).toFixed(2));
    if (payAmt <= 0) continue;

    if (initPay.method === 'wallet') {
      deductPreviewAdvanceWallet({
        patient,
        branchId: branch.id,
        branchName: branch.name,
        amountBDT: payAmt,
        invoiceId,
        invoiceNumber,
        notes: `Applied from Advance Wallet toward ${invoiceNumber}`,
        actorName: actor.name,
      });
    }

    const payRec: PaymentRecord = {
      id: `pay-${paymentRecords.length + 1}`,
      invoiceId,
      receiptNumber: `${initPay.method === 'wallet' ? 'WLT' : 'RCP'}-2026-${(40 + paymentRecords.length + 1)
        .toString()
        .padStart(4, '0')}`,
      amountBDT: payAmt,
      method: initPay.method as PaymentMethod,
      transactionRef:
        initPay.transactionRef ||
        (initPay.method === 'wallet'
          ? `ADV-WALLET-${invoiceNumber}`
          : `${initPay.method.toUpperCase()}-${Math.floor(1000 + Math.random() * 9000)}`),
      paidAt: new Date().toISOString(),
      receivedBy: actor.name,
      status: 'valid',
    };
    paymentRecords.push(payRec);
    recordedPays.push(payRec);
    remainingDueForInitial = Math.max(0, Number((remainingDueForInitial - payAmt).toFixed(2)));
  }

  const paidAmount = recordedPays.reduce((s, p) => s + p.amountBDT, 0);
  const dueAmount = Math.max(0, Number((totalAmount - paidAmount).toFixed(2)));
  const invStatus: Invoice['status'] =
    dueAmount <= 0.01 && (totalAmount === 0 || paidAmount > 0)
      ? 'paid'
      : paidAmount > 0
      ? 'partially_paid'
      : 'unpaid';

  const walletUsedBDT = Number(
    recordedPays
      .filter((p) => p.method === 'wallet')
      .reduce((s, p) => s + p.amountBDT, 0)
      .toFixed(2)
  );

  // Auto-create Session Wallets for Master Packages & Multi-Treatment Bundle Procedures
  const bundleSpecs = computeBundleSessionAllocations(
    data.items.map((rawIt, idx) => ({
      ...computedItems[idx],
      totalSessions: rawIt.totalSessions,
      category: rawIt.category,
    })),
    data.discountBDT,
    Boolean(data.createBundleSessions)
  );
  const bundlePackageIds: string[] = [];
  if (bundleSpecs.length > 0) {
    const bundleTotalPrice = bundleSpecs.reduce((s, b) => s + b.priceBDT, 0);
    const expiryDate = new Date();
    expiryDate.setMonth(expiryDate.getMonth() + 12);
    const expiryStr = expiryDate.toISOString().slice(0, 10);
    const todayStr = new Date().toISOString().slice(0, 10);
    for (const spec of bundleSpecs) {
      const pkgId = `pkg-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
      const allocPaid =
        bundleTotalPrice > 0
          ? Math.min(spec.priceBDT, Number(((paidAmount * spec.priceBDT) / bundleTotalPrice).toFixed(2)))
          : 0;
      const newPkg: TreatmentPackage = {
        id: pkgId,
        patientId: patient.id,
        patientName: patient.name,
        packageName: spec.packageName,
        serviceCategory: spec.serviceCategory,
        totalSessions: spec.totalSessions,
        completedSessions: 0,
        remainingSessions: spec.totalSessions,
        priceBDT: spec.priceBDT,
        paidAmountBDT: allocPaid,
        dueAmountBDT: Math.max(0, Number((spec.priceBDT - allocPaid).toFixed(2))),
        purchaseDate: todayStr,
        expiryDate: expiryStr,
        invoiceId,
        status: 'active',
      };
      packages.unshift(newPkg);
      bundlePackageIds.push(pkgId);
    }
  }

  // Hard Rule 4: Paid and due are derived from payment records
  const newInvoice: Invoice = {
    id: invoiceId,
    invoiceNumber,
    patientId: patient.id,
    patientName: patient.name,
    patientPhone: patient.phone,
    patientAge: patient.age || 31,
    patientGender: patient.gender || 'male',
    patientCode: patient.patientIdCode || patient.id,
    branchId: branch.id,
    branchName: branch.name,
    items: computedItems,
    subtotalBDT: subtotal,
    vatPercent: data.vatPercent,
    vatAmountBDT: vatAmount,
    discountBDT: data.discountBDT,
    discountCategory,
    staffEmployeeId: verifiedStaff?.employeeId,
    staffEmployeeName: verifiedStaff?.fullName,
    staffDepartment: verifiedStaff ? verifiedStaff.department || verifiedStaff.designation || '' : undefined,
    discountAuthorizedBy,
    walletUsedBDT,
    bundlePackageIds: bundlePackageIds.length > 0 ? bundlePackageIds : undefined,
    totalAmountBDT: totalAmount,
    paidAmountBDT: paidAmount,
    dueAmountBDT: dueAmount,
    status: invStatus,
    paymentMethod: recordedPays[recordedPays.length - 1]?.method,
    payments: recordedPays,
    createdAt: new Date().toISOString(),
    createdBy: actor.name,
  };

  invoices.unshift(newInvoice);

  // Atomically deduct retail stock (FEFO batches) and write audit trail
  for (const [invId, qty] of requestedByItem.entries()) {
    const invItem = inventoryItems.find((i) => i.id === invId);
    if (!invItem) continue;
    invItem.currentStock = Math.max(0, invItem.currentStock - qty);
    invItem.status = invItem.currentStock <= invItem.reorderLevel ? 'low_stock' : 'in_stock';
    if (Array.isArray(invItem.batches) && invItem.batches.length > 0) {
      let remainingToDeduct = qty;
      const sortedBatches = [...invItem.batches].sort((a, b) => (a.expiryDate || '').localeCompare(b.expiryDate || ''));
      invItem.batches = sortedBatches.map((b) => {
        if (remainingToDeduct <= 0 || b.quantity <= 0) return b;
        const take = Math.min(b.quantity, remainingToDeduct);
        remainingToDeduct -= take;
        return { ...b, quantity: b.quantity - take };
      });
    }
    stockAdjustments.unshift({
      id: `stk-sale-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      itemId: invItem.id,
      itemName: invItem.name,
      branchId: invItem.branchId,
      batchNumber: invItem.batchNumber,
      adjustmentType: 'sale',
      quantityDelta: -qty,
      balanceAfter: invItem.currentStock,
      unitCostBDT: invItem.unitCostBDT,
      reason: `POS Sale (${newInvoice.invoiceNumber}) — ${patient.name}`,
      adjustedBy: actor.name,
      adjustedAt: new Date().toISOString(),
    });
  }

  logAuditEvent(
    'INVOICE_CREATED',
    'invoice',
    newInvoice.id,
    `Generated invoice ${newInvoice.invoiceNumber} for ${patient.name} totaling ৳ ${totalAmount.toLocaleString('en-US', { minimumFractionDigits: 2 })}`
  );

  const idempotencyKey = req.headers['idempotency-key'] as string;
  saveIdempotency(idempotencyKey, 201, { data: newInvoice });

  return sendSuccess(res, newInvoice, {}, 201);
  } catch (err) {
    return sendError(
      res,
      500,
      'INTERNAL_ERROR',
      err instanceof Error ? err.message : 'Failed to create invoice'
    );
  }
});

// Record Payment & DERIVE Paid and Due (Hard Rule 4)
app.post('/api/v1/invoices/:id/payments', checkIdempotency, (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['payments:create', 'billing:create', 'billing:*', 'invoices:*'],
    'Missing payments:create permission'
  );
  if (!actor) return;

  const schema = z.object({
    amountBDT: z.number().positive('Payment amount must be greater than zero'),
    method: z.enum(['cash', 'bangla_qr', 'card', 'bkash', 'nagad', 'bank_transfer', 'wallet']),
    transactionRef: z.string().optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid payment payload', parsed.error.format());
  }

  const invoice = invoices.find((inv) => inv.id === req.params.id);
  if (!invoice) {
    return sendError(res, 404, 'NOT_FOUND', 'Invoice not found');
  }

  if (invoice.status === 'void') {
    return sendError(res, 409, 'INVOICE_VOIDED', 'Cannot accept payment for a voided invoice');
  }

  // Calculate current valid paid amount directly from payment records
  const existingValidPayments = paymentRecords.filter((p) => p.invoiceId === invoice.id && p.status === 'valid');
  const currentPaid = existingValidPayments.reduce((sum, p) => sum + p.amountBDT, 0);
  const currentDue = invoice.totalAmountBDT - currentPaid;

  if (parsed.data.amountBDT > currentDue + 0.01) {
    return sendError(
      res,
      422,
      'EXCEEDS_DUE_AMOUNT',
      `Payment amount ৳ ${parsed.data.amountBDT} exceeds remaining due amount ৳ ${currentDue.toFixed(2)}`
    );
  }

  if (parsed.data.method === 'wallet') {
    const pt = resolvePatientRecord(invoice.patientId);
    if (!pt) {
      return sendError(res, 404, 'NOT_FOUND', 'Patient not found for Advance Wallet deduction');
    }
    const currentWallet = derivePreviewPatientWallet(pt.id);
    if (parsed.data.amountBDT > currentWallet.balanceBDT + 0.01) {
      return sendError(
        res,
        422,
        'INSUFFICIENT_ADVANCE_BALANCE',
        `Insufficient Advance Balance. Available: ৳ ${currentWallet.balanceBDT.toLocaleString()}, Requested: ৳ ${parsed.data.amountBDT.toLocaleString()}.`
      );
    }
    deductPreviewAdvanceWallet({
      patient: pt,
      branchId: invoice.branchId,
      branchName: invoice.branchName,
      amountBDT: parsed.data.amountBDT,
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      notes: `Applied from Advance Wallet toward Invoice ${invoice.invoiceNumber}`,
      actorName: actor.name,
    });
  }

  // Record payment row (append-only)
  const payment: PaymentRecord = {
    id: `pay-${paymentRecords.length + 1}`,
    invoiceId: invoice.id,
    receiptNumber: `${parsed.data.method === 'wallet' ? 'WLT' : 'RCP'}-2026-${(40 + paymentRecords.length + 1).toString().padStart(4, '0')}`,
    amountBDT: parsed.data.amountBDT,
    method: parsed.data.method,
    transactionRef: parsed.data.transactionRef || `${parsed.data.method.toUpperCase()}-${Math.floor(1000 + Math.random() * 9000)}`,
    paidAt: new Date().toISOString(),
    receivedBy: actor.name,
    status: 'valid',
  };

  paymentRecords.push(payment);

  // DERIVE paid amount and due from payment records (Hard Rule 4)
  const updatedValidPayments = paymentRecords.filter((p) => p.invoiceId === invoice.id && p.status === 'valid');
  const newPaidAmount = updatedValidPayments.reduce((sum, p) => sum + p.amountBDT, 0);
  const newDueAmount = Math.max(0, invoice.totalAmountBDT - newPaidAmount);

  invoice.paidAmountBDT = newPaidAmount;
  invoice.dueAmountBDT = newDueAmount;
  invoice.status = newDueAmount <= 0.01 ? 'paid' : 'partially_paid';

  logAuditEvent(
    'PAYMENT_RECORDED',
    'invoice',
    invoice.id,
    `Recorded payment of ৳ ${payment.amountBDT.toLocaleString('en-US', { minimumFractionDigits: 2 })} via ${payment.method} (${payment.receiptNumber}). Derived due: ৳ ${newDueAmount.toFixed(2)}`
  );

  const idempotencyKey = req.headers['idempotency-key'] as string;
  saveIdempotency(idempotencyKey, 201, { data: { invoice, payment } });

  return sendSuccess(res, { invoice, payment }, {}, 201);
});

// Void Invoice (Hard Rule 3 & 6: Never hard delete, use void row with mandatory reason)
app.post('/api/v1/invoices/:id/void', (req, res) => {
  const actor = getRequestAuthUser() || currentUser;
  const actorPerms = getActorPermissions(actor);
  if (
    !hasPermissionCode(actorPerms, 'billing:void') &&
    !hasPermissionCode(actorPerms, 'invoices:void') &&
    !hasPermissionCode(actorPerms, 'billing:*') &&
    !hasPermissionCode(actorPerms, 'invoices:*')
  ) {
    return sendError(res, 403, 'FORBIDDEN', 'Missing permission to void invoices');
  }

  const schema = z.object({
    reason: z.string().min(5, 'Reason for voiding must be at least 5 characters'),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'A mandatory reason is required to void an invoice', parsed.error.format());
  }

  const invoice = invoices.find((inv) => inv.id === req.params.id);
  if (!invoice) {
    return sendError(res, 404, 'NOT_FOUND', 'Invoice not found');
  }

  if (invoice.status === 'void') {
    return sendError(res, 409, 'ALREADY_VOID', 'Invoice is already voided');
  }

  invoice.status = 'void';
  invoice.dueAmountBDT = 0;
  invoice.voidReason = parsed.data.reason;
  invoice.voidedAt = new Date().toISOString();
  invoice.voidedBy = actor.name;

  // Mark all associated payments as reversed
  for (const pay of paymentRecords.filter((p) => p.invoiceId === invoice.id)) {
    pay.status = 'reversed';
    pay.reversalReason = `Invoice ${invoice.invoiceNumber} voided: ${parsed.data.reason}`;
  }

  // Restore any Advance Wallet deductions applied toward this invoice
  reversePreviewAdvanceWalletForInvoice({
    invoice,
    reason: parsed.data.reason,
    actorName: actor.name,
  });

  // Restore retail stock deducted by this invoice
  for (const it of invoice.items) {
    if (it.itemType === 'product' && it.inventoryItemId && it.quantity > 0) {
      const invItem = inventoryItems.find((i) => i.id === it.inventoryItemId);
      if (!invItem) continue;
      invItem.currentStock += it.quantity;
      invItem.status = invItem.currentStock <= invItem.reorderLevel ? 'low_stock' : 'in_stock';
      if (Array.isArray(invItem.batches) && invItem.batches.length > 0) {
        invItem.batches[0] = { ...invItem.batches[0], quantity: invItem.batches[0].quantity + it.quantity };
      }
      stockAdjustments.unshift({
        id: `stk-void-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        itemId: invItem.id,
        itemName: invItem.name,
        branchId: invItem.branchId,
        batchNumber: invItem.batchNumber,
        adjustmentType: 'restock',
        quantityDelta: it.quantity,
        balanceAfter: invItem.currentStock,
        unitCostBDT: invItem.unitCostBDT,
        reason: `Void reversal for ${invoice.invoiceNumber}: ${parsed.data.reason}`,
        adjustedBy: actor.name,
        adjustedAt: new Date().toISOString(),
      });
    }
  }

  // Cancel linked treatment packages
  for (const pkg of packages) {
    if (pkg.invoiceId === invoice.id && pkg.status === 'active') {
      pkg.status = 'expired';
    }
  }

  // Reverse pending/approved referral commissions tied to this invoice
  for (const comm of referralCommissions) {
    if (comm.invoiceId === invoice.id && (comm.status === 'pending' || comm.status === 'approved')) {
      (comm as any).status = 'reversed';
    }
  }

  logAuditEvent(
    'INVOICE_VOIDED',
    'invoice',
    invoice.id,
    `Voided invoice ${invoice.invoiceNumber}. Reason: ${parsed.data.reason}. Payments reversed, stock restored, and linked packages/commissions updated.`
  );

  return sendSuccess(res, invoice);
});

// Daily Shift Closing Reports
app.get('/api/v1/daily-closings', (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['daily_closing:manage', 'daily_closing:*', 'daily_closing:read', 'billing:read', 'billing:create', 'reports:read', 'billing:*'],
    'Missing permission to view daily closing reports'
  );
  if (!actor) return;
  const branchId = req.query.branchId as string | undefined;
  let list = [...dailyClosingReports];
  if (branchId && branchId !== 'all') {
    list = list.filter((c) => c.branchId === branchId);
  }
  list.sort((a, b) => b.closingDate.localeCompare(a.closingDate) || b.createdAt.localeCompare(a.createdAt));
  return sendSuccess(res, list, { total: list.length });
});

app.post('/api/v1/daily-closings', (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['daily_closing:manage', 'daily_closing:*', 'daily_closing:create', 'billing:create', 'billing:*'],
    'Missing permission to submit daily closing report'
  );
  if (!actor) return;

  const schema = z.object({
    closingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    branchId: z.string().optional(),
    branchName: z.string().optional(),
    openingCashBDT: z.number().min(0).default(0),
    expectedCashBDT: z.number().min(0).default(0),
    actualCashCountedBDT: z.number().min(0).default(0),
    cashDifferenceBDT: z.number().default(0),
    cardSettlementBDT: z.number().min(0).default(0),
    mfsBkashSettlementBDT: z.number().min(0).default(0),
    mfsNagadSettlementBDT: z.number().min(0).default(0),
    bankTransferBDT: z.number().min(0).default(0),
    totalCollectedBDT: z.number().min(0).default(0),
    totalInvoicesCount: z.number().int().min(0).default(0),
    notes: z.string().optional(),
    status: z.enum(['draft', 'submitted', 'approved']).default('submitted'),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid daily closing payload', parsed.error.format());
  }

  const d = parsed.data;
  const branch = resolvePrototypeBranch(d.branchId || actor.branchId);
  const report: DailyClosingReport = {
    id: `cls-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    closingDate: d.closingDate,
    cashierId: actor.id,
    cashierName: actor.name,
    branchId: branch.id,
    branchName: d.branchName || branch.name,
    openingCashBDT: d.openingCashBDT,
    expectedCashBDT: d.expectedCashBDT,
    actualCashCountedBDT: d.actualCashCountedBDT,
    cashDifferenceBDT: d.cashDifferenceBDT,
    cardSettlementBDT: d.cardSettlementBDT,
    mfsBkashSettlementBDT: d.mfsBkashSettlementBDT,
    mfsNagadSettlementBDT: d.mfsNagadSettlementBDT,
    bankTransferBDT: d.bankTransferBDT,
    totalCollectedBDT: d.totalCollectedBDT,
    totalInvoicesCount: d.totalInvoicesCount,
    notes: d.notes,
    status: d.status,
    createdAt: new Date().toISOString(),
  };

  dailyClosingReports.unshift(report);
  logAuditEvent(
    'DAILY_CLOSING_SUBMITTED',
    'daily_closing',
    report.id,
    `Submitted daily cash closing for ${report.closingDate} (${report.branchName}) — Total collected: ৳ ${report.totalCollectedBDT}`
  );
  return sendSuccess(res, report, {}, 201);
});

// Refunds (Immutable Ledger)
app.get('/api/v1/refunds', (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['refunds:request', 'refunds:approve', 'refunds:*', 'billing:read', 'billing:create', 'invoices:read', 'invoices:*', 'billing:*'],
    'Missing permission to view refunds'
  );
  if (!actor) return;
  const invoiceId = req.query.invoiceId ? String(req.query.invoiceId) : undefined;
  const list = invoiceId ? paymentRefunds.filter((r) => r.invoiceId === invoiceId) : [...paymentRefunds];
  return sendSuccess(res, list, { total: list.length });
});

app.post('/api/v1/refunds', checkIdempotency, (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['refunds:approve', 'refunds:*', 'billing:refund', 'invoices:void', 'billing:*'],
    'Missing refunds:approve permission'
  );
  if (!actor) return;

  const schema = z.object({
    invoiceId: z.string().min(1),
    paymentId: z.string().min(1),
    amountBDT: z.number().positive(),
    method: z.string().optional(),
    transactionRef: z.string().optional(),
    reason: z.string().min(3),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid refund payload', parsed.error.format());
  }

  const d = parsed.data;
  const invoice = invoices.find((inv) => inv.id === d.invoiceId);
  if (!invoice) {
    return sendError(res, 404, 'NOT_FOUND', 'Invoice not found');
  }
  if (invoice.status === 'void') {
    return sendError(res, 409, 'INVOICE_VOIDED', 'Cannot refund a voided invoice');
  }

  const payment = paymentRecords.find((p) => p.id === d.paymentId && p.invoiceId === d.invoiceId && p.status === 'valid');
  if (!payment) {
    return sendError(res, 404, 'PAYMENT_NOT_FOUND', 'Valid payment record not found for this invoice');
  }

  const alreadyRefunded = paymentRefunds
    .filter((r) => r.paymentId === payment.id && (r.status === 'approved' || r.status === 'completed'))
    .reduce((sum, r) => sum + r.amountBDT, 0);

  if (alreadyRefunded + d.amountBDT > payment.amountBDT + 0.01) {
    return sendError(
      res,
      422,
      'REFUND_EXCEEDS_PAID',
      `Refund ৳ ${d.amountBDT} exceeds refundable balance ৳ ${(payment.amountBDT - alreadyRefunded).toFixed(2)}`
    );
  }

  const now = new Date().toISOString();
  const refund: InvoiceRefund = {
    id: `refd-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    refundNumber: `REF-${new Date().getFullYear()}-${String(paymentRefunds.length + 101).padStart(4, '0')}`,
    invoiceId: invoice.id,
    paymentId: payment.id,
    amountBDT: Number(d.amountBDT.toFixed(2)),
    currency: 'BDT',
    method: d.method || payment.method || 'cash',
    transactionRef: d.transactionRef?.trim() || undefined,
    reason: d.reason.trim(),
    status: 'completed',
    requestedBy: actor.id,
    approvedBy: actor.id,
    paidAt: now,
    createdAt: now,
  };
  paymentRefunds.unshift(refund);

  const totalPaid = paymentRecords
    .filter((p) => p.invoiceId === invoice.id && p.status === 'valid')
    .reduce((sum, p) => sum + p.amountBDT, 0);
  const totalInvRefunded = paymentRefunds
    .filter((r) => r.invoiceId === invoice.id && (r.status === 'approved' || r.status === 'completed'))
    .reduce((sum, r) => sum + r.amountBDT, 0);
  const netPaid = Math.max(0, Number((totalPaid - totalInvRefunded).toFixed(2)));
  invoice.paidAmountBDT = netPaid;
  invoice.dueAmountBDT = Math.max(0, Number((invoice.totalAmountBDT - netPaid).toFixed(2)));
  invoice.status =
    netPaid <= 0.01 && totalInvRefunded > 0
      ? 'refunded'
      : invoice.dueAmountBDT <= 0.01
      ? 'paid'
      : 'partially_paid';

  logAuditEvent(
    'PAYMENT_REFUNDED',
    'invoice',
    invoice.id,
    `Refunded ৳ ${refund.amountBDT.toLocaleString()} on ${invoice.invoiceNumber} (${refund.refundNumber}). Reason: ${refund.reason}`
  );

  saveIdempotency(req.headers['idempotency-key'] as string, 201, { data: refund });
  return sendSuccess(res, refund, {}, 201);
});

// -------------------------------------------------------------
// Endpoints: Clinic Operational Expenses Ledger
// -------------------------------------------------------------

app.get('/api/v1/expenses', (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['billing:read', 'billing:*', 'invoices:read', 'reports:read', 'daily_closing:manage', 'daily_closing:read', 'daily_closing:*'],
    'Missing permission to view clinic expenses'
  );
  if (!actor) return;

  const { branchId, category, fromDate, toDate } = req.query as Record<string, string | undefined>;
  let list = [...clinicExpenses];
  if (branchId && branchId !== 'all') {
    list = list.filter((e) => e.branchId === branchId);
  }
  if (category && category !== 'all') {
    list = list.filter((e) => e.category === category);
  }
  if (fromDate) {
    list = list.filter((e) => e.expenseDate >= fromDate);
  }
  if (toDate) {
    list = list.filter((e) => e.expenseDate <= toDate);
  }
  list.sort((a, b) => (b.expenseDate + b.createdAt).localeCompare(a.expenseDate + a.createdAt));
  return sendSuccess(res, list, { total: list.length });
});

app.post('/api/v1/expenses', (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['billing:create', 'billing:*', 'daily_closing:manage', 'daily_closing:create', 'daily_closing:*', 'reports:create', 'reports:*'],
    'Missing permission to record clinic expenses'
  );
  if (!actor) return;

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
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid expense payload', parsed.error.format());
  }

  const branch = resolvePrototypeBranch(parsed.data.branchId || actor.branchId);
  const newExpense: ClinicExpense = {
    id: `exp-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    branchId: branch.id,
    branchName: branch.name,
    category: parsed.data.category as ClinicExpenseCategory,
    title: parsed.data.title.trim(),
    amountBDT: Number(parsed.data.amountBDT.toFixed(2)),
    paymentMethod: parsed.data.paymentMethod,
    expenseDate: parsed.data.expenseDate,
    referenceNo: parsed.data.referenceNo?.trim() || undefined,
    notes: parsed.data.notes?.trim() || undefined,
    recordedById: actor.id,
    recordedByName: actor.name,
    createdAt: new Date().toISOString(),
  };

  clinicExpenses.unshift(newExpense);
  logAuditEvent(
    'EXPENSE_RECORDED',
    'clinic_expense',
    newExpense.id,
    `Recorded ৳${newExpense.amountBDT} (${newExpense.category}: ${newExpense.title}) at ${branch.name}`
  );
  return sendSuccess(res, newExpense, {}, 201);
});

app.delete('/api/v1/expenses/:id', (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['billing:create', 'billing:*', 'daily_closing:manage', 'daily_closing:create', 'daily_closing:*', 'reports:create', 'reports:*'],
    'Missing permission to delete clinic expenses'
  );
  if (!actor) return;

  const idx = clinicExpenses.findIndex((e) => e.id === req.params.id);
  if (idx === -1) {
    return sendError(res, 404, 'NOT_FOUND', 'Expense record not found');
  }
  const [removed] = clinicExpenses.splice(idx, 1);
  logAuditEvent(
    'EXPENSE_DELETED',
    'clinic_expense',
    removed.id,
    `Deleted expense ${removed.title} (৳${removed.amountBDT})`
  );
  return sendSuccess(res, { deleted: true, id: removed.id });
});

// -------------------------------------------------------------
// Endpoints: Inventory & Non-Destructive Adjustments (Hard Rule 3 & 6)
// -------------------------------------------------------------

app.get('/api/v1/inventory', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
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
      'Missing inventory:read permission'
    )
  ) {
    return;
  }
  const { branchId, category, productType, status, search } = req.query;
  let list = [...inventoryItems];

  if (branchId) {
    list = list.filter((i) => i.branchId === branchId);
  }
  if (category && category !== 'all') {
    list = list.filter((i) => i.category === category);
  }
  if (productType && productType !== 'all') {
    list = list.filter((i) => i.productType === productType);
  }
  if (status && status !== 'all') {
    list = list.filter((i) => i.status === status);
  }
  if (search) {
    const q = (search as string).toLowerCase();
    list = list.filter((i) =>
      i.name.toLowerCase().includes(q) ||
      i.itemCode.toLowerCase().includes(q) ||
      (i.brand && i.brand.toLowerCase().includes(q)) ||
      (i.barcode && i.barcode.toLowerCase().includes(q)) ||
      (i.sku && i.sku.toLowerCase().includes(q))
    );
  }

  return sendSuccess(res, list, { total: list.length });
});

app.get('/api/v1/inventory/catalog-options', (_req, res) => {
  if (
    !checkPreviewPermission(
      res,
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
      'Missing inventory:read permission'
    )
  ) {
    return;
  }
  return sendSuccess(res, productCatalogOptions);
});

app.put('/api/v1/inventory/catalog-options', (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['inventory:create', 'inventory:*', 'settings:update', 'settings:*'],
    'Missing inventory:create permission'
  );
  if (!actor) return;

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
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid catalog options payload', parsed.error.format());
  }

  const data = parsed.data;
  productCatalogOptions = normalizeProductCatalogOptions({
    ...productCatalogOptions,
    categories: data.categories ?? productCatalogOptions.categories,
    classifications: data.classifications ?? productCatalogOptions.classifications,
    units: data.units ?? productCatalogOptions.units,
    updatedAt: new Date().toISOString(),
    updatedBy: actor.name,
  });

  if (Array.isArray(data.renamedCategories)) {
    for (const pair of data.renamedCategories) {
      if (pair.from && pair.to && pair.from !== pair.to) {
        inventoryItems.forEach((item) => {
          if (item.category === pair.from) {
            item.category = pair.to;
          }
        });
      }
    }
  }

  logAuditEvent(
    'PRODUCT_CATALOG_OPTIONS_UPDATED',
    'inventory',
    'product_catalog_options',
    `${actor.name} updated product categories, classifications, and units`
  );

  return sendSuccess(res, productCatalogOptions);
});

app.post('/api/v1/inventory', (req, res) => {
  const actor = checkPreviewPermission(res, ['inventory:create', 'inventory:*'], 'Missing inventory:create permission');
  if (!actor) return;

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
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid product data', parsed.error.format());
  }

  const d = parsed.data;
  const targetBranch = resolvePrototypeBranch(d.branchId || actor.branchId);
  const newId = `inv-item-${Date.now()}`;
  const codeSeq = (inventoryItems.length + 1).toString().padStart(3, '0');
  const catPrefix = d.category.slice(0, 3).toUpperCase();
  const itemCode = `SKU-${catPrefix}-${codeSeq}`;

  const newItem: InventoryItem = {
    id: newId,
    itemCode,
    name: d.name,
    category: d.category,
    brand: d.brand,
    productType: d.productType,
    barcode: d.barcode || `890123${Math.floor(1000 + Math.random() * 9000)}`,
    sku: d.sku || `${d.brand.slice(0, 3).toUpperCase()}-${codeSeq}`,
    description: d.description,
    currentStock: d.currentStock,
    unit: d.unit,
    reorderLevel: d.reorderLevel,
    unitCostBDT: d.unitCostBDT,
    sellingPriceBDT: d.sellingPriceBDT,
    batchNumber: d.batchNumber,
    expiryDate: d.expiryDate,
    batches: [
      {
        batchNumber: d.batchNumber,
        expiryDate: d.expiryDate,
        quantity: d.currentStock,
        costPriceBDT: d.unitCostBDT,
        receivedDate: new Date().toISOString().split('T')[0],
      }
    ],
    usageProtocol: d.usageProtocol,
    branchId: targetBranch.id,
    branchName: d.branchName || targetBranch.name,
    status: d.currentStock <= d.reorderLevel ? 'low_stock' : 'in_stock',
    isActive: true,
  };

  inventoryItems.unshift(newItem);

  logAuditEvent(
    'INVENTORY_ITEM_CREATED',
    'inventory',
    newItem.id,
    `Added product ${newItem.name} (${newItem.itemCode}) [${newItem.productType}] with initial stock of ${newItem.currentStock} ${newItem.unit}`
  );

  return sendSuccess(res, newItem, {}, 201);
});

app.patch('/api/v1/inventory/:id', (req, res) => {
  if (!checkPreviewPermission(res, ['inventory:create', 'inventory:*'], 'Missing inventory:create permission')) {
    return;
  }
  const item = inventoryItems.find((i) => i.id === req.params.id);
  if (!item) {
    return sendError(res, 404, 'NOT_FOUND', 'Product not found');
  }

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
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid product update payload', parsed.error.format());
  }

  const raw = parsed.data;
  if (raw.sellingPriceBDT !== undefined) item.sellingPriceBDT = raw.sellingPriceBDT;
  if (raw.unitCostBDT !== undefined) item.unitCostBDT = raw.unitCostBDT;
  if (raw.reorderLevel !== undefined) item.reorderLevel = raw.reorderLevel;
  if (raw.name !== undefined) item.name = raw.name;
  if (raw.category !== undefined) item.category = raw.category;
  if (raw.brand !== undefined) item.brand = raw.brand;
  if (raw.productType !== undefined) item.productType = raw.productType;
  if (raw.unit !== undefined) item.unit = raw.unit;
  if (raw.barcode !== undefined) item.barcode = raw.barcode;
  if (raw.sku !== undefined) item.sku = raw.sku;
  if (raw.description !== undefined) item.description = raw.description;
  if (raw.usageProtocol !== undefined) item.usageProtocol = raw.usageProtocol;
  if (raw.isActive !== undefined) item.isActive = raw.isActive;

  item.status = item.currentStock <= item.reorderLevel ? 'low_stock' : 'in_stock';

  return sendSuccess(res, item);
});

// Stock Adjustments
app.get('/api/v1/inventory/adjustments', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['inventory:read', 'inventory:create', 'inventory:adjust', 'inventory:*', 'reports:read'],
      'Missing inventory:read permission'
    )
  ) {
    return;
  }
  const branchId = req.query.branchId as string | undefined;
  let list = [...stockAdjustments];
  if (branchId && branchId !== 'all') {
    list = list.filter((adj) => {
      if (adj.branchId) return adj.branchId === branchId;
      const item = inventoryItems.find((i) => i.id === adj.itemId);
      return !item || item.branchId === branchId;
    });
  }
  return sendSuccess(res, list, { total: list.length });
});

app.post('/api/v1/inventory/adjust', checkIdempotency, (req, res) => {
  const actor = checkPreviewPermission(res, ['inventory:adjust', 'inventory:*'], 'Missing inventory:adjust permission');
  if (!actor) return;

  const schema = z.object({
    itemId: z.string(),
    adjustmentType: z.enum(['damaged', 'expired', 'clinic_use', 'restock', 'tester', 'audit_correction']),
    quantityDelta: z.number().int().refine((val) => val !== 0, 'Delta cannot be zero'),
    reason: z.string().min(5, 'A clinical or audit reason is required'),
    batchNumber: z.string().optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid stock adjustment', parsed.error.format());
  }

  const item = inventoryItems.find((i) => i.id === parsed.data.itemId);
  if (!item) {
    return sendError(res, 404, 'NOT_FOUND', 'Inventory item not found');
  }

  const newStock = item.currentStock + parsed.data.quantityDelta;
  if (newStock < 0) {
    return sendError(
      res,
      422,
      'INSUFFICIENT_STOCK',
      `Cannot deduct ${Math.abs(parsed.data.quantityDelta)} units. Current stock is only ${item.currentStock}.`
    );
  }

  item.currentStock = newStock;
  item.status =
    parsed.data.adjustmentType === 'expired' && newStock === 0
      ? 'expired'
      : newStock <= item.reorderLevel
      ? 'low_stock'
      : 'in_stock';

  // Hard Rule 3 & 6: Non-destructive stock adjustments table
  const adjustment: StockAdjustment = {
    id: `stk-adj-${Date.now()}`,
    itemId: item.id,
    itemName: item.name,
    branchId: item.branchId,
    batchNumber: parsed.data.batchNumber || item.batchNumber,
    adjustmentType: parsed.data.adjustmentType,
    quantityDelta: parsed.data.quantityDelta,
    balanceAfter: newStock,
    unitCostBDT: item.unitCostBDT,
    reason: parsed.data.reason,
    adjustedBy: actor.name,
    adjustedAt: new Date().toISOString(),
  };

  stockAdjustments.unshift(adjustment);

  logAuditEvent(
    'STOCK_ADJUSTMENT',
    'inventory',
    item.id,
    `Adjusted stock for ${item.name} (${adjustment.batchNumber}) by ${parsed.data.quantityDelta > 0 ? '+' : ''}${parsed.data.quantityDelta} units. New balance: ${newStock}. Reason: ${parsed.data.reason}`
  );

  const idempotencyKey = req.headers['idempotency-key'] as string;
  saveIdempotency(idempotencyKey, 201, { data: { item, adjustment } });

  return sendSuccess(res, { item, adjustment }, {}, 201);
});

// Suppliers
app.get('/api/v1/inventory/suppliers', (_req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['suppliers:manage', 'suppliers:*', 'purchase_orders:manage', 'inventory:read', 'inventory:create', 'inventory:*'],
      'Missing suppliers permission'
    )
  ) {
    return;
  }
  return sendSuccess(res, suppliers, { total: suppliers.length });
});

app.post('/api/v1/inventory/suppliers', (req, res) => {
  if (!checkPreviewPermission(res, ['suppliers:manage', 'suppliers:*', 'inventory:*'], 'Missing suppliers:manage permission')) {
    return;
  }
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
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid supplier data', parsed.error.format());
  }

  const d = parsed.data;
  const newSupplier: Supplier = {
    id: `sup-${Date.now()}`,
    code: `SUP-${d.name.slice(0, 3).toUpperCase()}-${Math.floor(10 + Math.random() * 90)}`,
    name: d.name,
    contactPerson: d.contactPerson,
    phone: d.phone,
    email: d.email,
    address: d.address,
    brandsSupplied: d.brandsSupplied,
    paymentTerms: d.paymentTerms,
    balanceDueBDT: d.balanceDueBDT,
    isActive: true,
    createdAt: new Date().toISOString(),
  };

  suppliers.unshift(newSupplier);

  logAuditEvent(
    'SUPPLIER_CREATED',
    'inventory',
    newSupplier.id,
    `Registered supplier ${newSupplier.name} (${newSupplier.code})`
  );

  return sendSuccess(res, newSupplier, {}, 201);
});

app.patch('/api/v1/inventory/suppliers/:id', (req, res) => {
  if (!checkPreviewPermission(res, ['suppliers:manage', 'suppliers:*', 'inventory:*'], 'Missing suppliers:manage permission')) {
    return;
  }
  const supplier = suppliers.find((s) => s.id === req.params.id);
  if (!supplier) {
    return sendError(res, 404, 'NOT_FOUND', 'Supplier not found');
  }
  const raw = req.body || {};
  if (raw.name !== undefined) supplier.name = String(raw.name);
  if (raw.contactPerson !== undefined) supplier.contactPerson = String(raw.contactPerson);
  if (raw.phone !== undefined) supplier.phone = String(raw.phone);
  if (raw.email !== undefined) supplier.email = String(raw.email);
  if (raw.address !== undefined) supplier.address = String(raw.address);
  if (Array.isArray(raw.brandsSupplied)) supplier.brandsSupplied = raw.brandsSupplied;
  if (raw.paymentTerms !== undefined) supplier.paymentTerms = raw.paymentTerms;
  if (raw.isActive !== undefined) supplier.isActive = Boolean(raw.isActive);
  logAuditEvent('SUPPLIER_UPDATED', 'inventory', supplier.id, `Updated supplier ${supplier.name} (${supplier.code})`);
  return sendSuccess(res, supplier);
});

app.delete('/api/v1/inventory/suppliers/:id', (req, res) => {
  if (!checkPreviewPermission(res, ['suppliers:manage', 'suppliers:*', 'inventory:*'], 'Missing suppliers:manage permission')) {
    return;
  }
  const idx = suppliers.findIndex((s) => s.id === req.params.id);
  if (idx === -1) {
    return sendError(res, 404, 'NOT_FOUND', 'Supplier not found');
  }
  const supplier = suppliers[idx];
  const linkedPos = purchaseOrders.filter((p) => p.supplierId === supplier.id).length;
  const linkedPayments = supplierPayments.filter((p) => p.supplierId === supplier.id).length;
  const linkedReturns = purchaseReturns.filter((r) => r.supplierId === supplier.id).length;

  if (linkedPos > 0 || linkedPayments > 0 || linkedReturns > 0 || supplier.balanceDueBDT > 0) {
    return sendError(
      res,
      409,
      'CONFLICT',
      `Cannot permanently delete "${supplier.name}" because linked purchase orders (${linkedPos}), payments (${linkedPayments}), or balance due exist. Deactivate/Archive it instead.`
    );
  }

  suppliers.splice(idx, 1);
  logAuditEvent('SUPPLIER_DELETED', 'inventory', supplier.id, `Permanently deleted supplier ${supplier.name} (${supplier.code})`);
  return sendSuccess(res, { deleted: true, id: supplier.id });
});

app.get('/api/v1/inventory/supplier-payments', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['suppliers:manage', 'suppliers:*', 'purchase_orders:manage', 'inventory:read', 'inventory:create', 'inventory:*'],
      'Missing suppliers permission'
    )
  ) {
    return;
  }
  const supplierId = req.query.supplierId ? String(req.query.supplierId) : undefined;
  const list = supplierId ? supplierPayments.filter((p) => p.supplierId === supplierId) : [...supplierPayments];
  return sendSuccess(res, list, { total: list.length });
});

app.post('/api/v1/inventory/suppliers/:id/payments', checkIdempotency, (req, res) => {
  const actor = checkPreviewPermission(res, ['suppliers:manage', 'suppliers:*', 'inventory:*'], 'Missing suppliers:manage permission');
  if (!actor) return;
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
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid supplier payment payload', parsed.error.format());
  }
  const supplier = suppliers.find((s) => s.id === req.params.id);
  if (!supplier) {
    return sendError(res, 404, 'NOT_FOUND', 'Supplier not found');
  }
  const d = parsed.data;
  const amount = Number(d.amountBDT.toFixed(2));
  supplier.balanceDueBDT = Math.max(0, Number((supplier.balanceDueBDT - amount).toFixed(2)));
  const branch = resolvePrototypeBranch(d.branchId || actor.branchId);
  const paidDate = d.paidDate || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
  const payNum = `SPAY-${new Date().getFullYear()}-${String(supplierPayments.length + 101).padStart(4, '0')}`;
  const payment: SupplierPayment = {
    id: `spay-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    paymentNumber: payNum,
    supplierId: supplier.id,
    branchId: branch.id,
    amountBDT: amount,
    method: d.method,
    transactionRef: d.transactionRef?.trim() || undefined,
    paidDate,
    notes: d.notes?.trim() || undefined,
    paidById: actor.id,
    paidByName: actor.name,
    createdAt: new Date().toISOString(),
  };
  supplierPayments.unshift(payment);

  if (d.recordExpense !== false) {
    clinicExpenses.unshift({
      id: `exp-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      branchId: branch.id,
      branchName: branch.name,
      category: 'Clinical Supplies & Consumables',
      title: `Supplier Payment: ${supplier.name}`,
      amountBDT: amount,
      paymentMethod: d.method,
      expenseDate: paidDate,
      referenceNo: d.transactionRef?.trim() || payNum,
      notes: d.notes?.trim() || `Supplier settlement (${payNum})`,
      recordedById: actor.id,
      recordedByName: actor.name,
      createdAt: new Date().toISOString(),
    });
  }

  logAuditEvent('SUPPLIER_PAYMENT_RECORDED', 'inventory', supplier.id, `Paid ৳ ${amount.toLocaleString()} to ${supplier.name} (${payNum})`);
  saveIdempotency(req.headers['idempotency-key'] as string, 201, { data: { supplier, payment } });
  return sendSuccess(res, { supplier, payment }, {}, 201);
});

// Purchase Orders & GRN
app.get('/api/v1/inventory/purchases', (_req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['purchase_orders:manage', 'purchase_orders:*', 'inventory:read', 'inventory:create', 'inventory:*'],
      'Missing purchase_orders permission'
    )
  ) {
    return;
  }
  return sendSuccess(res, purchaseOrders, { total: purchaseOrders.length });
});

app.get('/api/v1/inventory/grns', (_req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['purchase_orders:manage', 'purchase_orders:*', 'inventory:read', 'inventory:create', 'inventory:*'],
      'Missing purchase_orders permission'
    )
  ) {
    return;
  }
  return sendSuccess(res, goodsReceivedNotes, { total: goodsReceivedNotes.length });
});

app.post('/api/v1/inventory/purchases', (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['purchase_orders:manage', 'purchase_orders:*', 'inventory:*'],
    'Missing purchase_orders:manage permission'
  );
  if (!actor) return;
  const schema = z.object({
    supplierId: z.string(),
    expectedDeliveryDate: z.string(),
    invoiceNo: z.string().optional(),
    items: z.array(
      z.object({
        itemId: z.string(),
        orderedQty: z.number().int().positive(),
        unitCostBDT: z.number().min(0),
      })
    ).min(1),
    notes: z.string().optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid PO payload', parsed.error.format());
  }

  const supplier = suppliers.find((s) => s.id === parsed.data.supplierId);
  if (!supplier) {
    return sendError(res, 404, 'NOT_FOUND', 'Supplier not found');
  }

  let subtotal = 0;
  const items = parsed.data.items.map((it) => {
    const inv = inventoryItems.find((p) => p.id === it.itemId);
    const itemName = inv ? inv.name : 'Unknown Product';
    const itemCode = inv ? inv.itemCode : 'SKU-GEN';
    const total = it.orderedQty * it.unitCostBDT;
    subtotal += total;
    return {
      itemId: it.itemId,
      itemCode,
      itemName,
      orderedQty: it.orderedQty,
      receivedQty: 0,
      unitCostBDT: it.unitCostBDT,
      totalBDT: total,
    };
  });

  const poNumber = `PO-2026-${(80 + purchaseOrders.length + 1).toString().padStart(3, '0')}`;
  const newPO: PurchaseOrder = {
    id: `po-${Date.now()}`,
    poNumber,
    invoiceNo: parsed.data.invoiceNo?.trim() || undefined,
    supplierId: supplier.id,
    supplierName: supplier.name,
    orderDate: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date()),
    expectedDeliveryDate: parsed.data.expectedDeliveryDate,
    items,
    subtotalBDT: subtotal,
    taxBDT: 0,
    totalBDT: subtotal,
    paidBDT: 0,
    dueBDT: subtotal,
    status: 'ordered',
    paymentStatus: 'unpaid',
    notes: parsed.data.notes,
    createdAt: new Date().toISOString(),
    createdBy: actor.name,
  };

  purchaseOrders.unshift(newPO);

  logAuditEvent(
    'PURCHASE_ORDER_CREATED',
    'inventory',
    newPO.id,
    `Created PO ${newPO.poNumber} to ${supplier.name} totaling ৳ ${subtotal.toLocaleString()}`
  );

  return sendSuccess(res, newPO, {}, 201);
});

app.post('/api/v1/inventory/purchases/:id/payments', checkIdempotency, (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['purchase_orders:manage', 'purchase_orders:*', 'inventory:*'],
    'Missing purchase_orders:manage permission'
  );
  if (!actor) return;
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
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid PO payment payload', parsed.error.format());
  }
  const po = purchaseOrders.find((p) => p.id === req.params.id);
  if (!po) {
    return sendError(res, 404, 'NOT_FOUND', 'Purchase order not found');
  }
  const supplier = suppliers.find((s) => s.id === po.supplierId);
  if (!supplier) {
    return sendError(res, 404, 'NOT_FOUND', 'Supplier not found');
  }

  const d = parsed.data;
  const amount = Number(d.amountBDT.toFixed(2));
  const prevPaid = po.paidBDT ?? (po.paymentStatus === 'paid' ? po.totalBDT : 0);
  const poRemaining = Math.max(0, po.totalBDT - prevPaid);
  if (amount > poRemaining + 0.01) {
    return sendError(res, 422, 'EXCEEDS_PO_DUE', `Payment ৳ ${amount} exceeds PO remaining due ৳ ${poRemaining.toFixed(2)}`);
  }

  po.paidBDT = Number((prevPaid + amount).toFixed(2));
  po.dueBDT = Math.max(0, Number((po.totalBDT - po.paidBDT).toFixed(2)));
  po.paymentStatus = po.dueBDT <= 0.01 ? 'paid' : po.paidBDT > 0 ? 'partial' : 'unpaid';
  supplier.balanceDueBDT = Math.max(0, Number((supplier.balanceDueBDT - amount).toFixed(2)));

  const branch = resolvePrototypeBranch(d.branchId || actor.branchId);
  const paidDate = d.paidDate || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
  const payNum = `SPAY-${new Date().getFullYear()}-${String(supplierPayments.length + 101).padStart(4, '0')}`;
  const payment: SupplierPayment = {
    id: `spay-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    paymentNumber: payNum,
    supplierId: supplier.id,
    purchaseOrderId: po.id,
    branchId: branch.id,
    amountBDT: amount,
    method: d.method,
    transactionRef: d.transactionRef?.trim() || undefined,
    paidDate,
    notes: d.notes?.trim() || undefined,
    paidById: actor.id,
    paidByName: actor.name,
    createdAt: new Date().toISOString(),
  };
  supplierPayments.unshift(payment);

  if (d.recordExpense !== false) {
    clinicExpenses.unshift({
      id: `exp-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      branchId: branch.id,
      branchName: branch.name,
      category: 'Clinical Supplies & Consumables',
      title: `Supplier Payment: ${supplier.name} (${po.poNumber})`,
      amountBDT: amount,
      paymentMethod: d.method,
      expenseDate: paidDate,
      referenceNo: d.transactionRef?.trim() || payNum,
      notes: d.notes?.trim() || `PO payment settlement (${payNum})`,
      recordedById: actor.id,
      recordedByName: actor.name,
      createdAt: new Date().toISOString(),
    });
  }

  logAuditEvent('SUPPLIER_PAYMENT_RECORDED', 'inventory', po.id, `Paid ৳ ${amount.toLocaleString()} for PO ${po.poNumber} (${payNum})`);
  saveIdempotency(req.headers['idempotency-key'] as string, 201, { data: { po, supplier, payment } });
  return sendSuccess(res, { po, supplier, payment }, {}, 201);
});

app.post('/api/v1/inventory/purchases/:id/return', checkIdempotency, (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['purchase_orders:manage', 'purchase_orders:*', 'inventory:*'],
    'Missing purchase_orders:manage permission'
  );
  if (!actor) return;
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
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid purchase return payload', parsed.error.format());
  }
  const po = purchaseOrders.find((p) => p.id === req.params.id);
  if (!po) {
    return sendError(res, 404, 'NOT_FOUND', 'Purchase order not found');
  }

  const returnLines: PurchaseReturn['items'] = [];
  let totalReturn = 0;

  for (const reqItem of parsed.data.items) {
    const poLine = po.items.find((l) => l.itemId === reqItem.itemId);
    if (!poLine) continue;
    if (reqItem.returnQty > poLine.receivedQty) {
      return sendError(res, 422, 'EXCEEDS_RECEIVED_QTY', `Cannot return ${reqItem.returnQty} of "${poLine.itemName}" — only ${poLine.receivedQty} received.`);
    }
    const inv = inventoryItems.find((i) => i.id === reqItem.itemId);
    if (!inv) continue;
    if (inv.currentStock < reqItem.returnQty) {
      return sendError(res, 422, 'INSUFFICIENT_STOCK', `Insufficient stock on hand for "${inv.name}" (${inv.currentStock} available).`);
    }
    inv.currentStock -= reqItem.returnQty;
    inv.status = inv.currentStock <= inv.reorderLevel ? 'low_stock' : 'in_stock';
    poLine.receivedQty = Math.max(0, poLine.receivedQty - reqItem.returnQty);

    const lineTotal = Number((reqItem.returnQty * poLine.unitCostBDT).toFixed(2));
    totalReturn = Number((totalReturn + lineTotal).toFixed(2));
    returnLines.push({
      itemId: inv.id,
      itemName: inv.name,
      returnedQty: reqItem.returnQty,
      unitCostBDT: poLine.unitCostBDT,
      totalBDT: lineTotal,
    });
    stockAdjustments.unshift({
      id: `stk-ret-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      itemId: inv.id,
      itemName: inv.name,
      branchId: inv.branchId,
      batchNumber: inv.batchNumber || '',
      adjustmentType: 'audit_correction',
      quantityDelta: -reqItem.returnQty,
      balanceAfter: inv.currentStock,
      unitCostBDT: poLine.unitCostBDT,
      reason: `Purchase Return (${po.poNumber}): ${parsed.data.reason}`,
      adjustedBy: actor.name,
      adjustedAt: new Date().toISOString(),
    });
  }

  if (returnLines.length === 0) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'No valid items specified for return');
  }

  po.totalBDT = Math.max(0, Number((po.totalBDT - totalReturn).toFixed(2)));
  const currentDue = po.dueBDT ?? Math.max(0, po.totalBDT - (po.paidBDT || 0));
  po.dueBDT = Math.max(0, Number((currentDue - totalReturn).toFixed(2)));
  po.paymentStatus = po.dueBDT <= 0.01 ? 'paid' : (po.paidBDT || 0) > 0 ? 'partial' : 'unpaid';

  const supplier = suppliers.find((s) => s.id === po.supplierId);
  if (supplier) {
    supplier.balanceDueBDT = Math.max(0, Number((supplier.balanceDueBDT - totalReturn).toFixed(2)));
  }

  const branch = resolvePrototypeBranch(actor.branchId);
  const purchaseReturn: PurchaseReturn = {
    id: `pret-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    returnNumber: `PRET-${new Date().getFullYear()}-${String(purchaseReturns.length + 101).padStart(4, '0')}`,
    purchaseOrderId: po.id,
    supplierId: po.supplierId,
    branchId: branch.id,
    items: returnLines,
    totalReturnBDT: totalReturn,
    reason: parsed.data.reason.trim(),
    returnedByName: actor.name,
    createdAt: new Date().toISOString(),
  };
  purchaseReturns.unshift(purchaseReturn);

  logAuditEvent('PURCHASE_RETURN_RECORDED', 'inventory', po.id, `Returned ৳ ${totalReturn.toLocaleString()} on PO ${po.poNumber}`);
  saveIdempotency(req.headers['idempotency-key'] as string, 201, { data: { po, purchaseReturn } });
  return sendSuccess(res, { po, purchaseReturn }, {}, 201);
});

// Receive GRN
app.post('/api/v1/inventory/purchases/:id/receive', (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['purchase_orders:manage', 'purchase_orders:*', 'inventory:*'],
    'Missing purchase_orders:manage permission'
  );
  if (!actor) return;
  const po = purchaseOrders.find((p) => p.id === req.params.id);
  if (!po) {
    return sendError(res, 404, 'NOT_FOUND', 'Purchase order not found');
  }

  const schema = z.object({
    invoiceRefNumber: z.string().optional(),
    notes: z.string().optional(),
    items: z.array(
      z.object({
        itemId: z.string(),
        batchNumber: z.string().min(1),
        expiryDate: z.string().min(4),
        receivedQty: z.number().int().min(0),
        condition: z.enum(['good', 'damaged']).default('good'),
      })
    ).min(1),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid GRN payload', parsed.error.format());
  }

  let totalReceivedCost = 0;
  const grnItems: any[] = [];

  for (const rec of parsed.data.items) {
    const inv = inventoryItems.find((p) => p.id === rec.itemId);
    if (!inv) continue;

    const poLine = po.items.find((line) => line.itemId === rec.itemId);
    const unitCost = poLine ? poLine.unitCostBDT : inv.unitCostBDT;

    if (rec.receivedQty > 0 && rec.condition === 'good') {
      inv.currentStock += rec.receivedQty;
      inv.status = inv.currentStock <= inv.reorderLevel ? 'low_stock' : 'in_stock';
      inv.batchNumber = rec.batchNumber;
      inv.expiryDate = rec.expiryDate;

      if (!inv.batches) inv.batches = [];
      inv.batches.push({
        batchNumber: rec.batchNumber,
        expiryDate: rec.expiryDate,
        quantity: rec.receivedQty,
        costPriceBDT: unitCost,
        receivedDate: new Date().toISOString().split('T')[0],
      });

      // Also log stock movement
      stockAdjustments.unshift({
        id: `stk-adj-${Date.now()}-${rec.itemId}`,
        itemId: inv.id,
        itemName: inv.name,
        branchId: inv.branchId,
        batchNumber: rec.batchNumber,
        adjustmentType: 'restock',
        quantityDelta: rec.receivedQty,
        balanceAfter: inv.currentStock,
        unitCostBDT: unitCost,
        reason: `Goods Received Note for PO ${po.poNumber}. Supplier Invoice: ${parsed.data.invoiceRefNumber || 'N/A'}`,
        adjustedBy: actor.name,
        adjustedAt: new Date().toISOString(),
      });
    }

    if (poLine) {
      poLine.receivedQty += rec.receivedQty;
    }

    totalReceivedCost += rec.receivedQty * unitCost;

    grnItems.push({
      itemId: inv.id,
      itemName: inv.name,
      batchNumber: rec.batchNumber,
      expiryDate: rec.expiryDate,
      receivedQty: rec.receivedQty,
      unitCostBDT: unitCost,
      condition: rec.condition,
    });
  }

  // Increase supplier balance due for newly received goods
  const supplier = suppliers.find((s) => s.id === po.supplierId);
  if (supplier && totalReceivedCost > 0) {
    supplier.balanceDueBDT = Number((supplier.balanceDueBDT + totalReceivedCost).toFixed(2));
  }

  // Update PO status
  const allFulfilled = po.items.every((it) => it.receivedQty >= it.orderedQty);
  po.status = allFulfilled ? 'received' : 'partially_received';

  const grnNumber = `GRN-2026-${(100 + goodsReceivedNotes.length + 1).toString().padStart(3, '0')}`;
  const grn: GoodsReceivedNote = {
    id: `grn-${Date.now()}`,
    grnNumber,
    poId: po.id,
    poNumber: po.poNumber,
    supplierId: po.supplierId,
    supplierName: po.supplierName,
    receivedDate: new Date().toISOString().split('T')[0],
    receivedBy: actor.name,
    invoiceRefNumber: parsed.data.invoiceRefNumber,
    items: grnItems,
    totalCostBDT: totalReceivedCost,
    notes: parsed.data.notes,
    createdAt: new Date().toISOString(),
  };

  goodsReceivedNotes.unshift(grn);

  logAuditEvent(
    'GRN_RECEIVED',
    'inventory',
    grn.id,
    `Received GRN ${grn.grnNumber} for PO ${po.poNumber} from ${po.supplierName}. Total Cost: ৳ ${totalReceivedCost.toLocaleString()}`
  );

  return sendSuccess(res, { po, grn }, {}, 201);
});

// -------------------------------------------------------------
// Endpoints: Standalone Clinic Store (Preview Fallback)
// -------------------------------------------------------------

function requirePreviewStorePermission(codes: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const actor = getRequestAuthUser() || currentUser;
    if (!actor) return sendError(res, 401, 'AUTH_REQUIRED', 'Authentication required');
    const granted = getActorPermissions(actor);
    if (!codes.some((c) => hasPermissionCode(granted, c))) {
      return sendError(res, 403, 'FORBIDDEN', `Missing required store permission (${codes.join(' or ')})`);
    }
    return next();
  };
}

function computePreviewStoreStatus(stock: number, reorderLevel: number): StoreItem['status'] {
  if (stock <= 0) return 'out_of_stock';
  if (stock <= reorderLevel) return 'low_stock';
  return 'in_stock';
}

app.get(
  '/api/v1/store/items',
  requirePreviewStorePermission(['store:read', 'store:request', 'store:manage', 'store:*']),
  (req, res) => {
    const actor = getRequestAuthUser() || currentUser;
    const { branchId, category, status, search } = req.query;
    let list = storeItems.filter((i) => i.isActive);
    if (branchId && branchId !== 'all') list = list.filter((i) => i.branchId === branchId);
    if (category && category !== 'all') list = list.filter((i) => i.category === category);
    if (status && status !== 'all') list = list.filter((i) => i.status === status);
    if (search && String(search).trim()) {
      const q = String(search).trim().toLowerCase();
      list = list.filter(
        (i) =>
          i.name.toLowerCase().includes(q) ||
          i.itemCode.toLowerCase().includes(q) ||
          (i.subCategory && i.subCategory.toLowerCase().includes(q)) ||
          (i.vendorName && i.vendorName.toLowerCase().includes(q))
      );
    }
    const granted = getActorPermissions(actor);
    const canSeeCost = hasPermissionCode(granted, 'store:manage') || hasPermissionCode(granted, 'store:reports');
    const out = canSeeCost ? list : list.map((it) => ({ ...it, unitCostBDT: 0 }));
    return sendSuccess(res, out, { total: out.length });
  }
);

app.post(
  '/api/v1/store/items',
  requirePreviewStorePermission(['store:manage', 'store:*']),
  (req, res) => {
    const schema = z.object({
      name: z.string().min(2),
      category: z.enum(['Clinical & Hygiene Consumables', 'Clinical Instruments & Tools', 'Office & Front-Desk Supplies']),
      subCategory: z.string().optional(),
      unit: z.enum(['pieces', 'boxes', 'bottles', 'packs', 'reams', 'sets', 'rolls']).default('pieces'),
      currentStock: z.number().int().min(0).default(0),
      reorderLevel: z.number().int().min(0).default(5),
      unitCostBDT: z.number().min(0).default(0),
      vendorName: z.string().optional(),
      storageLocation: z.string().optional(),
      expiryDate: z.string().optional(),
      branchId: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid Clinic Store item payload', parsed.error.format());

    const actor = getRequestAuthUser() || currentUser;
    const d = parsed.data;
    const targetBranch = resolvePrototypeBranch(d.branchId || actor.branchId);
    const seq = String(storeItems.length + 1).padStart(3, '0');
    const catCode = d.category.includes('Instrument') ? 'INS' : d.category.includes('Office') ? 'OFC' : 'HYG';
    const now = new Date().toISOString();
    const created: StoreItem = {
      id: `str-item-${Date.now()}`,
      itemCode: `STR-${catCode}-${seq}`,
      name: d.name.trim(),
      category: d.category,
      subCategory: d.subCategory?.trim() || undefined,
      unit: d.unit,
      currentStock: d.currentStock,
      reorderLevel: d.reorderLevel,
      unitCostBDT: d.unitCostBDT,
      vendorName: d.vendorName?.trim() || undefined,
      storageLocation: d.storageLocation?.trim() || undefined,
      expiryDate: d.expiryDate?.trim() || undefined,
      isSellable: false,
      branchId: targetBranch.id,
      branchName: targetBranch.name,
      status: computePreviewStoreStatus(d.currentStock, d.reorderLevel),
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    storeItems.unshift(created);
    if (created.currentStock > 0) {
      storeLedgerEntries.unshift({
        id: `str-ldg-${Date.now()}`,
        itemId: created.id,
        itemCode: created.itemCode,
        itemName: created.name,
        category: created.category,
        movementType: 'stock_in',
        quantityDelta: created.currentStock,
        balanceAfter: created.currentStock,
        unitCostBDT: created.unitCostBDT,
        totalValueBDT: Number((created.currentStock * created.unitCostBDT).toFixed(2)),
        department: 'Central Store',
        referenceNo: created.itemCode,
        reason: 'Initial Clinic Store opening stock',
        performedByName: actor.name,
        branchId: created.branchId,
        branchName: created.branchName,
        createdAt: now,
      });
    }
    logAuditEvent('STORE_ITEM_CREATED', 'clinic_store', created.id, `Added Clinic Store item ${created.name} (${created.itemCode})`);
    return sendSuccess(res, created, {}, 201);
  }
);

app.patch(
  '/api/v1/store/items/:id',
  requirePreviewStorePermission(['store:manage', 'store:*']),
  (req, res) => {
    const item = storeItems.find((i) => i.id === req.params.id);
    if (!item) return sendError(res, 404, 'NOT_FOUND', 'Clinic Store item not found');
    const raw = req.body || {};
    if (raw.name !== undefined) item.name = String(raw.name);
    if (raw.category !== undefined) item.category = raw.category;
    if (raw.subCategory !== undefined) item.subCategory = raw.subCategory;
    if (raw.unit !== undefined) item.unit = raw.unit;
    if (raw.reorderLevel !== undefined) item.reorderLevel = Number(raw.reorderLevel);
    if (raw.unitCostBDT !== undefined) item.unitCostBDT = Number(raw.unitCostBDT);
    if (raw.vendorName !== undefined) item.vendorName = raw.vendorName;
    if (raw.storageLocation !== undefined) item.storageLocation = raw.storageLocation;
    if (raw.expiryDate !== undefined) item.expiryDate = raw.expiryDate || undefined;
    if (raw.isActive !== undefined) item.isActive = Boolean(raw.isActive);
    item.status = computePreviewStoreStatus(item.currentStock, item.reorderLevel);
    item.updatedAt = new Date().toISOString();
    return sendSuccess(res, item);
  }
);

app.post(
  '/api/v1/store/items/:id/stock-in',
  requirePreviewStorePermission(['store:manage', 'store:*']),
  checkIdempotency,
  (req, res) => {
    const schema = z.object({
      quantity: z.number().int().positive(),
      unitCostBDT: z.number().min(0).optional(),
      vendorName: z.string().optional(),
      referenceNo: z.string().optional(),
      notes: z.string().optional(),
      recordExpense: z.boolean().default(true),
      paymentMethod: z.enum(['cash', 'card', 'bkash', 'nagad', 'bank_transfer']).default('cash'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid stock-in payload', parsed.error.format());
    const item = storeItems.find((i) => i.id === req.params.id);
    if (!item) return sendError(res, 404, 'NOT_FOUND', 'Clinic Store item not found');
    const actor = getRequestAuthUser() || currentUser;
    const d = parsed.data;
    item.currentStock += d.quantity;
    if (d.unitCostBDT !== undefined) item.unitCostBDT = d.unitCostBDT;
    if (d.vendorName?.trim()) item.vendorName = d.vendorName.trim();
    item.status = computePreviewStoreStatus(item.currentStock, item.reorderLevel);
    item.updatedAt = new Date().toISOString();

    const totalValue = Number((d.quantity * item.unitCostBDT).toFixed(2));
    const refNo = d.referenceNo?.trim() || `STK-IN-${Date.now().toString().slice(-4)}`;
    const ledgerEntry: StoreLedgerEntry = {
      id: `str-ldg-${Date.now()}`,
      itemId: item.id,
      itemCode: item.itemCode,
      itemName: item.name,
      category: item.category,
      movementType: 'stock_in',
      quantityDelta: d.quantity,
      balanceAfter: item.currentStock,
      unitCostBDT: item.unitCostBDT,
      totalValueBDT: totalValue,
      department: 'Central Store',
      referenceNo: refNo,
      reason: d.notes?.trim() || `Store purchase / restock from ${item.vendorName || 'Vendor'}`,
      performedByName: actor.name,
      branchId: item.branchId,
      branchName: item.branchName,
      createdAt: item.updatedAt,
    };
    storeLedgerEntries.unshift(ledgerEntry);

    if (d.recordExpense !== false && totalValue > 0) {
      const expenseDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
      clinicExpenses.unshift({
        id: `exp-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        branchId: item.branchId,
        branchName: item.branchName,
        category: 'Clinical Supplies & Consumables',
        title: `Store Restock: ${item.name} (${d.quantity} ${item.unit})`,
        amountBDT: totalValue,
        paymentMethod: d.paymentMethod,
        expenseDate,
        referenceNo: refNo,
        notes: d.notes?.trim() || `Clinic Store stock-in from ${item.vendorName || 'Vendor'}`,
        recordedById: actor.id,
        recordedByName: actor.name,
        createdAt: item.updatedAt,
      });
    }

    saveIdempotency(req.headers['idempotency-key'] as string, 201, { data: { item, ledgerEntry } });
    return sendSuccess(res, { item, ledgerEntry }, {}, 201);
  }
);

app.post(
  '/api/v1/store/items/:id/adjust',
  requirePreviewStorePermission(['store:manage', 'store:*']),
  checkIdempotency,
  (req, res) => {
    const schema = z.object({
      adjustmentType: z.enum(['damaged', 'expired', 'wastage', 'audit_correction']),
      quantityDelta: z.number().int().refine((v) => v !== 0, 'Quantity delta cannot be zero'),
      reason: z.string().min(4),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid adjustment payload', parsed.error.format());
    const item = storeItems.find((i) => i.id === req.params.id);
    if (!item) return sendError(res, 404, 'NOT_FOUND', 'Clinic Store item not found');
    const nextStock = item.currentStock + parsed.data.quantityDelta;
    if (nextStock < 0) {
      return sendError(res, 422, 'INSUFFICIENT_STOCK', `Available stock is only ${item.currentStock} ${item.unit}.`);
    }
    const actor = getRequestAuthUser() || currentUser;
    item.currentStock = nextStock;
    item.status = computePreviewStoreStatus(item.currentStock, item.reorderLevel);
    item.updatedAt = new Date().toISOString();

    const ledgerEntry: StoreLedgerEntry = {
      id: `str-ldg-${Date.now()}`,
      itemId: item.id,
      itemCode: item.itemCode,
      itemName: item.name,
      category: item.category,
      movementType: parsed.data.adjustmentType,
      quantityDelta: parsed.data.quantityDelta,
      balanceAfter: item.currentStock,
      unitCostBDT: item.unitCostBDT,
      totalValueBDT: Number((Math.abs(parsed.data.quantityDelta) * item.unitCostBDT).toFixed(2)),
      department: 'Central Store',
      referenceNo: `ADJ-${Date.now().toString().slice(-5)}`,
      reason: parsed.data.reason.trim(),
      performedByName: actor.name,
      branchId: item.branchId,
      branchName: item.branchName,
      createdAt: item.updatedAt,
    };
    storeLedgerEntries.unshift(ledgerEntry);
    saveIdempotency(req.headers['idempotency-key'] as string, 201, { data: { item, ledgerEntry } });
    return sendSuccess(res, { item, ledgerEntry }, {}, 201);
  }
);

app.get(
  '/api/v1/store/requisitions',
  requirePreviewStorePermission(['store:request', 'store:manage', 'store:*']),
  (req, res) => {
    const actor = getRequestAuthUser() || currentUser;
    const granted = getActorPermissions(actor);
    const isManager = hasPermissionCode(granted, 'store:manage');
    const { branchId, status } = req.query;
    let list = [...storeRequisitions];
    if (branchId && branchId !== 'all') list = list.filter((r) => r.branchId === branchId);
    if (status && status !== 'all') list = list.filter((r) => r.status === status);
    if (!isManager) {
      list = list
        .filter((r) => r.requestedById === actor.id)
        .map((r) => ({
          ...r,
          totalEstimatedCostBDT: 0,
          items: r.items.map((it) => ({ ...it, unitCostBDT: 0 })),
        }));
    }
    return sendSuccess(res, list, { total: list.length });
  }
);

app.post(
  '/api/v1/store/requisitions',
  requirePreviewStorePermission(['store:request', 'store:manage', 'store:*']),
  checkIdempotency,
  (req, res) => {
    const schema = z.object({
      department: z.string().min(2),
      roomNumber: z.string().optional(),
      priority: z.enum(['normal', 'urgent']).default('normal'),
      notes: z.string().optional(),
      branchId: z.string().optional(),
      items: z.array(z.object({ itemId: z.string().min(1), requestedQty: z.number().int().positive() })).min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid requisition payload', parsed.error.format());
    const actor = getRequestAuthUser() || currentUser;
    const targetBranch = resolvePrototypeBranch(parsed.data.branchId || actor.branchId);

    let totalCost = 0;
    const reqItems: StoreRequisitionItem[] = [];
    for (const line of parsed.data.items) {
      const it = storeItems.find((s) => s.id === line.itemId);
      if (!it) return sendError(res, 404, 'NOT_FOUND', `Store item '${line.itemId}' not found`);
      totalCost += line.requestedQty * it.unitCostBDT;
      reqItems.push({
        itemId: it.id,
        itemCode: it.itemCode,
        itemName: it.name,
        category: it.category,
        unit: it.unit,
        requestedQty: line.requestedQty,
        approvedQty: line.requestedQty,
        issuedQty: 0,
        unitCostBDT: it.unitCostBDT,
      });
    }

    const now = new Date().toISOString();
    const created: StoreRequisition = {
      id: `str-req-${Date.now()}`,
      reqNumber: `REQ-2026-${String(storeRequisitions.length + 1).padStart(4, '0')}`,
      department: parsed.data.department.trim(),
      roomNumber: parsed.data.roomNumber?.trim() || undefined,
      priority: parsed.data.priority,
      status: 'pending',
      requestedById: actor.id,
      requestedByName: actor.name,
      requestedByRole: actor.role,
      notes: parsed.data.notes?.trim() || undefined,
      items: reqItems,
      totalEstimatedCostBDT: Number(totalCost.toFixed(2)),
      branchId: targetBranch.id,
      branchName: targetBranch.name,
      createdAt: now,
      updatedAt: now,
    };
    storeRequisitions.unshift(created);
    const granted = getActorPermissions(actor);
    const canSeeCost = hasPermissionCode(granted, 'store:manage') || hasPermissionCode(granted, 'store:reports');
    const out = canSeeCost
      ? created
      : {
          ...created,
          totalEstimatedCostBDT: 0,
          items: created.items.map((it) => ({ ...it, unitCostBDT: 0 })),
        };
    saveIdempotency(req.headers['idempotency-key'] as string, 201, { data: out });
    return sendSuccess(res, out, {}, 201);
  }
);

app.post(
  '/api/v1/store/requisitions/:id/approve',
  requirePreviewStorePermission(['store:manage', 'store:*']),
  (req, res) => {
    const reqRecord = storeRequisitions.find((r) => r.id === req.params.id);
    if (!reqRecord) return sendError(res, 404, 'NOT_FOUND', 'Store requisition not found');
    if (reqRecord.status !== 'pending') {
      return sendError(res, 422, 'INVALID_STATUS', `Requisition is already '${reqRecord.status}'`);
    }
    const actor = getRequestAuthUser() || currentUser;
    const decision = req.body?.decision === 'reject' ? 'reject' : 'approve';
    const now = new Date().toISOString();
    reqRecord.approvedByName = actor.name;
    reqRecord.approvedAt = now;
    reqRecord.updatedAt = now;
    if (decision === 'reject') {
      reqRecord.status = 'rejected';
      reqRecord.rejectionReason = String(req.body?.rejectionReason || 'Declined by Store Manager');
    } else {
      reqRecord.status = 'approved';
      const overrides = (req.body?.approvedQuantities || {}) as Record<string, number>;
      reqRecord.items = reqRecord.items.map((l) => ({
        ...l,
        approvedQty: overrides[l.itemId] !== undefined ? Math.max(0, Math.min(l.requestedQty, Number(overrides[l.itemId]))) : l.requestedQty,
      }));
      reqRecord.totalEstimatedCostBDT = Number(
        reqRecord.items.reduce((sum, l) => sum + l.approvedQty * l.unitCostBDT, 0).toFixed(2)
      );
    }
    return sendSuccess(res, reqRecord);
  }
);

app.post(
  '/api/v1/store/requisitions/:id/issue',
  requirePreviewStorePermission(['store:manage', 'store:*']),
  checkIdempotency,
  (req, res) => {
    const reqRecord = storeRequisitions.find((r) => r.id === req.params.id);
    if (!reqRecord) return sendError(res, 404, 'NOT_FOUND', 'Store requisition not found');
    if (!['pending', 'approved', 'partially_issued'].includes(reqRecord.status)) {
      return sendError(res, 422, 'INVALID_STATUS', `Cannot issue requisition in '${reqRecord.status}' status`);
    }
    const actor = getRequestAuthUser() || currentUser;
    const overrides = (req.body?.issueQuantities || {}) as Record<string, number>;

    for (const line of reqRecord.items) {
      const remaining = Math.max(0, (line.approvedQty || line.requestedQty) - line.issuedQty);
      const qtyToIssue = overrides[line.itemId] !== undefined ? Math.max(0, Math.min(remaining, Number(overrides[line.itemId]))) : remaining;
      if (qtyToIssue > 0) {
        const it = storeItems.find((s) => s.id === line.itemId);
        if (!it) return sendError(res, 404, 'NOT_FOUND', `Store item '${line.itemName}' not found`);
        if (it.currentStock < qtyToIssue) {
          return sendError(res, 422, 'INSUFFICIENT_STOCK', `Insufficient stock for ${it.name} (Available: ${it.currentStock})`);
        }
      }
    }

    const now = new Date().toISOString();
    let anyIssued = false;
    reqRecord.items = reqRecord.items.map((line) => {
      const remaining = Math.max(0, (line.approvedQty || line.requestedQty) - line.issuedQty);
      const qtyToIssue = overrides[line.itemId] !== undefined ? Math.max(0, Math.min(remaining, Number(overrides[line.itemId]))) : remaining;
      if (qtyToIssue <= 0) return line;
      const it = storeItems.find((s) => s.id === line.itemId)!;
      it.currentStock -= qtyToIssue;
      it.status = computePreviewStoreStatus(it.currentStock, it.reorderLevel);
      it.updatedAt = now;
      anyIssued = true;

      storeLedgerEntries.unshift({
        id: `str-ldg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        itemId: it.id,
        itemCode: it.itemCode,
        itemName: it.name,
        category: it.category,
        movementType: 'internal_issue',
        quantityDelta: -qtyToIssue,
        balanceAfter: it.currentStock,
        unitCostBDT: it.unitCostBDT,
        totalValueBDT: Number((qtyToIssue * it.unitCostBDT).toFixed(2)),
        department: reqRecord.department,
        roomNumber: reqRecord.roomNumber,
        referenceNo: reqRecord.reqNumber,
        reason: String(req.body?.notes || '').trim() || `Issued against ${reqRecord.reqNumber} to ${reqRecord.department}`,
        performedByName: actor.name,
        branchId: it.branchId,
        branchName: it.branchName,
        createdAt: now,
      });

      return { ...line, issuedQty: line.issuedQty + qtyToIssue };
    });

    if (!anyIssued) return sendError(res, 422, 'NOTHING_TO_ISSUE', 'No positive quantity specified to issue');
    const allIssued = reqRecord.items.every((l) => l.issuedQty >= (l.approvedQty || l.requestedQty));
    reqRecord.status = allIssued ? 'issued' : 'partially_issued';
    reqRecord.approvedByName = reqRecord.approvedByName || actor.name;
    reqRecord.approvedAt = reqRecord.approvedAt || now;
    reqRecord.issuedByName = actor.name;
    reqRecord.issuedAt = now;
    reqRecord.updatedAt = now;
    saveIdempotency(req.headers['idempotency-key'] as string, 200, { data: reqRecord });
    return sendSuccess(res, reqRecord);
  }
);

app.post(
  '/api/v1/store/requisitions/:id/confirm-receipt',
  requirePreviewStorePermission(['store:request', 'store:manage', 'store:*']),
  (req, res) => {
    const reqRecord = storeRequisitions.find((r) => r.id === req.params.id);
    if (!reqRecord) return sendError(res, 404, 'NOT_FOUND', 'Store requisition not found');
    if (reqRecord.status !== 'issued' && reqRecord.status !== 'partially_issued') {
      return sendError(res, 422, 'INVALID_STATUS', 'Only issued requisitions can be confirmed as received');
    }
    const actor = getRequestAuthUser() || currentUser;
    const now = new Date().toISOString();
    reqRecord.status = 'received';
    reqRecord.receivedByName = actor.name;
    reqRecord.receivedAt = now;
    reqRecord.updatedAt = now;
    const granted = getActorPermissions(actor);
    const canSeeCost = hasPermissionCode(granted, 'store:manage') || hasPermissionCode(granted, 'store:reports');
    const out = canSeeCost
      ? reqRecord
      : {
          ...reqRecord,
          totalEstimatedCostBDT: 0,
          items: reqRecord.items.map((it) => ({ ...it, unitCostBDT: 0 })),
        };
    return sendSuccess(res, out);
  }
);

app.get(
  '/api/v1/store/instruments',
  requirePreviewStorePermission(['store:read', 'store:manage', 'store:*']),
  (req, res) => {
    const actor = getRequestAuthUser() || currentUser;
    const { branchId, custodyStatus, condition, search } = req.query;
    let list = [...storeInstruments];
    if (branchId && branchId !== 'all') list = list.filter((i) => i.branchId === branchId);
    if (custodyStatus && custodyStatus !== 'all') list = list.filter((i) => i.custodyStatus === custodyStatus);
    if (condition && condition !== 'all') list = list.filter((i) => i.condition === condition);
    if (search && String(search).trim()) {
      const q = String(search).trim().toLowerCase();
      list = list.filter(
        (i) =>
          i.name.toLowerCase().includes(q) ||
          i.assetTag.toLowerCase().includes(q) ||
          (i.serialNumber && i.serialNumber.toLowerCase().includes(q)) ||
          (i.assignedRoom && i.assignedRoom.toLowerCase().includes(q)) ||
          (i.assignedToUserName && i.assignedToUserName.toLowerCase().includes(q))
      );
    }
    const granted = getActorPermissions(actor);
    const canSeeCost = hasPermissionCode(granted, 'store:manage') || hasPermissionCode(granted, 'store:reports');
    const out = canSeeCost ? list : list.map((i) => ({ ...i, purchaseCostBDT: 0 }));
    return sendSuccess(res, out, { total: out.length });
  }
);

app.post(
  '/api/v1/store/instruments',
  requirePreviewStorePermission(['store:manage', 'store:*']),
  (req, res) => {
    const schema = z.object({
      name: z.string().min(2),
      category: z.string().optional(),
      serialNumber: z.string().optional(),
      purchaseCostBDT: z.number().min(0).default(0),
      assignedRoom: z.string().optional(),
      assignedToUserName: z.string().optional(),
      notes: z.string().optional(),
      branchId: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid instrument payload', parsed.error.format());
    const actor = getRequestAuthUser() || currentUser;
    const d = parsed.data;
    const branch = resolvePrototypeBranch(d.branchId || actor.branchId);
    const isAssigned = Boolean(d.assignedRoom || d.assignedToUserName);
    const now = new Date().toISOString();
    const created: StoreInstrument = {
      id: `str-inst-${Date.now()}`,
      assetTag: `AST-INS-${String(storeInstruments.length + 1).padStart(3, '0')}`,
      name: d.name.trim(),
      category: d.category?.trim() || 'Clinical Instruments & Tools',
      serialNumber: d.serialNumber?.trim() || undefined,
      condition: isAssigned ? 'in_use' : 'good',
      custodyStatus: isAssigned ? 'assigned' : 'in_store',
      assignedRoom: d.assignedRoom?.trim() || undefined,
      assignedToUserName: d.assignedToUserName?.trim() || undefined,
      assignedAt: isAssigned ? now : undefined,
      purchaseCostBDT: d.purchaseCostBDT,
      notes: d.notes?.trim() || undefined,
      branchId: branch.id,
      branchName: branch.name,
      createdAt: now,
      updatedAt: now,
    };
    storeInstruments.unshift(created);
    return sendSuccess(res, created, {}, 201);
  }
);

app.post(
  '/api/v1/store/instruments/:id/assign',
  requirePreviewStorePermission(['store:manage', 'store:*']),
  (req, res) => {
    const inst = storeInstruments.find((i) => i.id === req.params.id);
    if (!inst) return sendError(res, 404, 'NOT_FOUND', 'Instrument not found');
    if (inst.condition === 'damaged' || inst.condition === 'retired' || inst.custodyStatus === 'maintenance') {
      return sendError(res, 422, 'INSTRUMENT_UNAVAILABLE', 'Cannot assign instrument under maintenance or damaged');
    }
    const actor = getRequestAuthUser() || currentUser;
    const now = new Date().toISOString();
    inst.custodyStatus = 'assigned';
    inst.condition = 'in_use';
    inst.assignedRoom = String(req.body?.assignedRoom || 'Treatment Room');
    inst.assignedToUserId = req.body?.assignedToUserId;
    inst.assignedToUserName = String(req.body?.assignedToUserName || actor.name);
    inst.assignedAt = now;
    if (req.body?.notes) inst.notes = String(req.body.notes);
    inst.updatedAt = now;

    storeLedgerEntries.unshift({
      id: `str-ldg-${Date.now()}`,
      itemCode: inst.assetTag,
      itemName: inst.name,
      category: inst.category,
      movementType: 'instrument_assign',
      quantityDelta: -1,
      balanceAfter: 0,
      unitCostBDT: inst.purchaseCostBDT,
      totalValueBDT: inst.purchaseCostBDT,
      department: inst.assignedToUserName,
      roomNumber: inst.assignedRoom,
      referenceNo: inst.assetTag,
      reason: `Assigned custody to ${inst.assignedToUserName} (${inst.assignedRoom})`,
      performedByName: actor.name,
      branchId: inst.branchId,
      branchName: inst.branchName,
      createdAt: now,
    });
    return sendSuccess(res, inst);
  }
);

app.post(
  '/api/v1/store/instruments/:id/return',
  requirePreviewStorePermission(['store:manage', 'store:*']),
  (req, res) => {
    const inst = storeInstruments.find((i) => i.id === req.params.id);
    if (!inst) return sendError(res, 404, 'NOT_FOUND', 'Instrument not found');
    const actor = getRequestAuthUser() || currentUser;
    const prevRoom = inst.assignedRoom;
    const cond = (req.body?.condition || 'good') as 'good' | 'under_repair' | 'damaged';
    const now = new Date().toISOString();
    inst.condition = cond;
    inst.custodyStatus = cond === 'good' ? 'in_store' : 'maintenance';
    inst.assignedRoom = undefined;
    inst.assignedToUserId = undefined;
    inst.assignedToUserName = undefined;
    if (req.body?.notes) inst.notes = String(req.body.notes);
    inst.updatedAt = now;

    storeLedgerEntries.unshift({
      id: `str-ldg-${Date.now()}`,
      itemCode: inst.assetTag,
      itemName: inst.name,
      category: inst.category,
      movementType: 'instrument_return',
      quantityDelta: 1,
      balanceAfter: 1,
      unitCostBDT: inst.purchaseCostBDT,
      totalValueBDT: inst.purchaseCostBDT,
      department: 'Central Store',
      roomNumber: prevRoom,
      referenceNo: inst.assetTag,
      reason: `Returned to Store (${cond})${req.body?.notes ? `: ${req.body.notes}` : ''}`,
      performedByName: actor.name,
      branchId: inst.branchId,
      branchName: inst.branchName,
      createdAt: now,
    });
    return sendSuccess(res, inst);
  }
);

app.post(
  '/api/v1/store/instruments/:id/status',
  requirePreviewStorePermission(['store:read', 'store:manage', 'store:*']),
  (req, res) => {
    const inst = storeInstruments.find((i) => i.id === req.params.id);
    if (!inst) return sendError(res, 404, 'NOT_FOUND', 'Instrument not found');
    const actor = getRequestAuthUser() || currentUser;
    const granted = getActorPermissions(actor);
    const isManager = hasPermissionCode(granted, 'store:manage');
    const condition = req.body?.condition as InstrumentCondition;
    if (!isManager && !['under_repair', 'damaged'].includes(condition)) {
      return sendError(res, 403, 'FORBIDDEN', 'Clinical staff can only report an instrument as damaged or needing repair');
    }
    inst.condition = condition;
    if (condition === 'under_repair' || condition === 'damaged') inst.custodyStatus = 'maintenance';
    else if (condition === 'retired') inst.custodyStatus = 'retired';
    else if (condition === 'good') {
      inst.custodyStatus = inst.assignedRoom ? 'assigned' : 'in_store';
      inst.lastServiceDate = new Date().toISOString().slice(0, 10);
    }
    if (req.body?.notes) inst.notes = String(req.body.notes);
    inst.updatedAt = new Date().toISOString();
    const canSeeCost = hasPermissionCode(granted, 'store:manage') || hasPermissionCode(granted, 'store:reports');
    return sendSuccess(res, canSeeCost ? inst : { ...inst, purchaseCostBDT: 0 });
  }
);

app.get(
  '/api/v1/store/ledger',
  requirePreviewStorePermission(['store:reports', 'store:manage', 'store:*']),
  (req, res) => {
    const { branchId, movementType, search } = req.query;
    let entries = [...storeLedgerEntries];
    if (branchId && branchId !== 'all') entries = entries.filter((e) => e.branchId === branchId);
    if (movementType && movementType !== 'all') entries = entries.filter((e) => e.movementType === movementType);
    if (search && String(search).trim()) {
      const q = String(search).trim().toLowerCase();
      entries = entries.filter(
        (e) =>
          e.itemName.toLowerCase().includes(q) ||
          (e.department && e.department.toLowerCase().includes(q)) ||
          (e.referenceNo && e.referenceNo.toLowerCase().includes(q)) ||
          e.reason.toLowerCase().includes(q)
      );
    }

    const branchItems = branchId && branchId !== 'all' ? storeItems.filter((i) => i.branchId === branchId && i.isActive) : storeItems.filter((i) => i.isActive);
    const branchReqs = branchId && branchId !== 'all' ? storeRequisitions.filter((r) => r.branchId === branchId) : storeRequisitions;
    const branchInsts = branchId && branchId !== 'all' ? storeInstruments.filter((i) => i.branchId === branchId) : storeInstruments;

    const deptMap = new Map<string, { department: string; costBDT: number; issueCount: number }>();
    for (const e of entries.filter((x) => x.movementType === 'internal_issue')) {
      const dept = e.department || 'General Clinic';
      const cur = deptMap.get(dept) || { department: dept, costBDT: 0, issueCount: 0 };
      cur.costBDT = Number((cur.costBDT + e.totalValueBDT).toFixed(2));
      cur.issueCount += 1;
      deptMap.set(dept, cur);
    }

    const catMap = new Map<string, { category: string; stockValueBDT: number; monthlyIssueBDT: number }>();
    for (const it of branchItems) {
      const cur = catMap.get(it.category) || { category: it.category, stockValueBDT: 0, monthlyIssueBDT: 0 };
      cur.stockValueBDT = Number((cur.stockValueBDT + it.currentStock * it.unitCostBDT).toFixed(2));
      catMap.set(it.category, cur);
    }
    for (const e of entries.filter((x) => ['internal_issue', 'damaged', 'expired', 'wastage'].includes(x.movementType))) {
      const cur = catMap.get(e.category) || { category: e.category, stockValueBDT: 0, monthlyIssueBDT: 0 };
      cur.monthlyIssueBDT = Number((cur.monthlyIssueBDT + e.totalValueBDT).toFixed(2));
      catMap.set(e.category, cur);
    }

    const summary: StoreLedgerSummary = {
      totalStockValuationBDT: Number(branchItems.reduce((s, i) => s + i.currentStock * i.unitCostBDT, 0).toFixed(2)),
      monthlyConsumptionBDT: Number(
        entries
          .filter((e) => ['internal_issue', 'damaged', 'expired', 'wastage'].includes(e.movementType))
          .reduce((s, e) => s + e.totalValueBDT, 0)
          .toFixed(2)
      ),
      monthlyStockInBDT: Number(
        entries.filter((e) => e.movementType === 'stock_in').reduce((s, e) => s + e.totalValueBDT, 0).toFixed(2)
      ),
      totalItemsCount: branchItems.length,
      lowStockCount: branchItems.filter((i) => i.status === 'low_stock').length,
      outOfStockCount: branchItems.filter((i) => i.status === 'out_of_stock').length,
      instrumentsTotalCount: branchInsts.length,
      instrumentsAssignedCount: branchInsts.filter((i) => i.custodyStatus === 'assigned').length,
      instrumentsUnderRepairCount: branchInsts.filter((i) => i.condition === 'under_repair' || i.condition === 'damaged').length,
      pendingRequisitionsCount: branchReqs.filter((r) => r.status === 'pending' || r.status === 'approved').length,
      departmentCosts: Array.from(deptMap.values()).sort((a, b) => b.costBDT - a.costBDT),
      categoryCosts: Array.from(catMap.values()),
    };

    return sendSuccess(res, { entries, summary }, { total: entries.length });
  }
);

// -------------------------------------------------------------
// Endpoints: Referrals and Commission Management (Prompt 19)
// -------------------------------------------------------------

function previewReferralsBridge(req: Request, _res: Response, next: NextFunction) {
  if (!isPostgresConfigured() && !String(req.headers.cookie || '').includes('suoxi_staff_sid=')) {
    const actor = getRequestAuthUser() || currentUser;
    if (actor) {
      const granted = getActorPermissions(actor);
      (req as any)[PREVIEW_AUTH_BRIDGE_SYMBOL] = true;
      (req as any).accessContext = {
        userId: actor.id,
        roles: [actor.role],
        effectivePermissions: new Set<string>(granted),
        user: {
          id: actor.id,
          fullName: actor.name,
          branchId: actor.branchId,
        },
        hasPermission: (code: string) => hasPermissionCode(granted, code),
      };
    }
  }
  return next();
}

app.use('/api/v1/referrals', previewReferralsBridge, referralsRouter as unknown as express.RequestHandler);
app.use('/api/v1/commissions', previewReferralsBridge, commissionsRouter as unknown as express.RequestHandler);

// -------------------------------------------------------------
// Endpoints: Audit Events (Rule 7)
// -------------------------------------------------------------

app.get('/api/v1/audit-events', (_req, res) => {
  if (!checkPreviewPermission(res, ['audit:read', 'audit:*'], 'Missing audit:read permission')) {
    return;
  }
  return sendSuccess(res, auditEvents);
});

// -------------------------------------------------------------
// Endpoints: Integration Gateways (msg.mram.com.bd SMS & cPanel SMTP)
// -------------------------------------------------------------

let smsGatewayConfig: SmsGatewayConfig = {
  provider: 'msg_mram',
  apiUrl: 'https://msg.mram.com.bd/smsapi',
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

let smsTemplates: SmsTemplate[] = [
  {
    id: 'tmpl-sms-apt-confirm',
    name: 'Appointment Confirmation',
    category: 'appointment',
    type: 'text',
    label: 'transactional',
    content: 'Dear {{patient_name}}, your appointment with {{doctor_name}} is confirmed on {{appointment_date}} at {{appointment_time}} ({{branch_name}}). Token #{{token}}. Helpline: +8801711223344. - SUOXI Skin Care',
    variables: ['{{patient_name}}', '{{doctor_name}}', '{{appointment_date}}', '{{appointment_time}}', '{{branch_name}}', '{{token}}'],
    isDefault: true,
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'tmpl-sms-reminder-24h',
    name: '24-Hour Treatment Reminder',
    category: 'appointment',
    type: 'text',
    label: 'transactional',
    content: 'Reminder: Dear {{patient_name}}, your aesthetic skin session is tomorrow at {{appointment_time}} with {{doctor_name}} at SUOXI {{branch_name}}. Please avoid sun exposure & active retinoids. - SUOXI',
    variables: ['{{patient_name}}', '{{doctor_name}}', '{{appointment_time}}', '{{branch_name}}'],
    isDefault: true,
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'tmpl-sms-invoice-paid',
    name: 'POS Payment & Receipt',
    category: 'billing',
    type: 'text',
    label: 'transactional',
    content: 'Dear {{patient_name}}, payment of ৳ {{amount}} received for Invoice #{{invoice_number}}. View your e-receipt: {{invoice_url}} Thank you for choosing SUOXI Clinic.',
    variables: ['{{patient_name}}', '{{amount}}', '{{invoice_number}}', '{{invoice_url}}'],
    isDefault: true,
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'tmpl-sms-rx-care',
    name: 'Prescription & Post-Care Alert',
    category: 'clinical',
    type: 'text',
    label: 'transactional',
    content: 'Dear {{patient_name}}, your post-procedure clinical care prescription from {{doctor_name}} is available at {{portal_url}}. For emergency medical queries, call: +8801711223344. - SUOXI',
    variables: ['{{patient_name}}', '{{doctor_name}}', '{{portal_url}}'],
    isDefault: true,
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'tmpl-sms-offer-hydra',
    name: 'Special Glow Promo (Bangla)',
    category: 'promotional',
    type: 'unicode',
    label: 'promotional',
    content: 'প্রিয় {{patient_name}}, সুঅক্সি ক্লিনিকে হাইড্রোফেসিয়াল ও লেজার সেশনে পাচ্ছেন ২০% ছাড়! অ্যাপয়েন্টমেন্ট বুকিং করতে কল করুন +৮৮০১৭১১২২৩৩৪৪ অথবা ভিজিট করুন suoxiclinic.com',
    variables: ['{{patient_name}}'],
    isDefault: false,
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'tmpl-sms-login-otp',
    name: 'Staff 2FA Login OTP',
    category: 'security',
    type: 'text',
    label: 'transactional',
    content: '{{clinic_name}} Login OTP: {{otp_code}}. Valid for {{expires_in_minutes}} minutes. Do not share.',
    variables: ['{{clinic_name}}', '{{otp_code}}', '{{expires_in_minutes}}', '{{staff_name}}'],
    isDefault: true,
    updatedAt: new Date().toISOString(),
  },
];

let smsLogs: SmsLogRecord[] = [
  {
    id: 'sms-log-01',
    recipientPhone: '+8801712345678',
    recipientName: 'Sumaiya Rahman',
    messageContent: 'Dear Sumaiya Rahman, your appointment with Dr. Nusrat Jahan is confirmed on 21 Oct 2026 at 4:30 PM (Shantinagar). Token #01. Helpline: +8801711223344. - SUOXI Skin Care',
    messageType: 'text',
    label: 'transactional',
    senderId: 'SUOXI',
    shootId: 'MRAM-20261021-08912',
    status: 'delivered',
    charsCount: 172,
    smsCount: 2,
    costBDT: 0.70,
    sentAt: '2026-10-21T10:30:15Z',
    triggerEvent: 'appointment_booked',
  },
  {
    id: 'sms-log-02',
    recipientPhone: '+8801912345678',
    recipientName: 'Roxane Begum',
    messageContent: 'Dear Roxane Begum, payment of ৳ 8,500 received for Invoice #INV-2026-0042. View your e-receipt: https://suoxiclinic.com/r/0042 Thank you for choosing SUOXI Clinic.',
    messageType: 'text',
    label: 'transactional',
    senderId: 'SUOXI',
    shootId: 'MRAM-20261020-07741',
    status: 'delivered',
    charsCount: 165,
    smsCount: 2,
    costBDT: 0.70,
    sentAt: '2026-10-20T14:45:22Z',
    triggerEvent: 'pos_payment_received',
  },
  {
    id: 'sms-log-03',
    recipientPhone: '+8801812345678',
    recipientName: 'Tanvir Ahmed',
    messageContent: 'Dear Tanvir Ahmed, your prescription & post-care routine from Dr. Farhana Khan is ready: https://suoxiclinic.com/portal. Helpline: +8801711223344. - SUOXI',
    messageType: 'text',
    label: 'transactional',
    senderId: 'SUOXI',
    shootId: 'MRAM-20261019-06159',
    status: 'delivered',
    charsCount: 147,
    smsCount: 1,
    costBDT: 0.35,
    sentAt: '2026-10-19T12:10:04Z',
    triggerEvent: 'prescription_finalized',
  },
  {
    id: 'sms-log-04',
    recipientPhone: '+8801314113022',
    recipientName: 'Ahad',
    messageContent: 'Dear Ahad, your appointment with Dr. Nusrat Jahan is confirmed on 04 Nov 2026 at 10:04 AM (Shantinagar). Token #08. Helpline: +8801711223344. - SUOXI Skin Care',
    messageType: 'text',
    label: 'transactional',
    senderId: 'SUOXI',
    shootId: 'MRAM-20261103-10041',
    status: 'gateway_accepted',
    charsCount: 168,
    smsCount: 2,
    costBDT: 0.70,
    sentAt: new Date(Date.now() - 15 * 60000).toISOString(),
    triggerEvent: 'appointment_booked',
  },
];

let emailGatewayConfig: EmailGatewayConfig = {
  provider: 'cpanel_smtp',
  smtpHost: process.env.SMTP_HOST || 'mail.suoxiclinic.com',
  smtpPort: Number(process.env.SMTP_PORT || 465),
  encryption: 'SSL/TLS',
  smtpUser: process.env.SMTP_USER || 'care@suoxiclinic.com',
  smtpPass: process.env.SMTP_PASS || '',
  fromName: 'SUOXI Skin Care & Aesthetic Center',
  fromEmail: process.env.SMTP_FROM || 'care@suoxiclinic.com',
  replyToEmail: 'support@suoxiclinic.com',
  isActive: Boolean(process.env.SMTP_USER && process.env.SMTP_PASS),
  lastTestedAt: new Date().toISOString(),
  autoEmailPrescription: true,
  autoEmailInvoice: true,
  autoEmailAppointmentCard: true,
  autoEmailDailyReport: false,
};

let emailTemplates: EmailTemplate[] = [
  {
    id: 'tmpl-email-rx',
    name: 'Aesthetic Prescription & Treatment Plan',
    subject: 'Your Clinical Prescription & Dermatological Care Plan - SUOXI',
    category: 'prescription',
    variables: ['{{patient_name}}', '{{doctor_name}}', '{{prescription_id}}', '{{date}}', '{{download_link}}'],
    updatedAt: new Date().toISOString(),
    htmlPreview: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0; overflow: hidden;">
        <div style="background: linear-gradient(135deg, #0DA54F, #059669); padding: 24px; color: white; text-align: center;">
          <h2 style="margin: 0; font-size: 20px; font-weight: 700;">SUOXI Skin Care & Aesthetic Center</h2>
          <p style="margin: 4px 0 0; opacity: 0.9; font-size: 13px;">Official Dermatological Care & Prescription</p>
        </div>
        <div style="padding: 24px; color: #334155;">
          <p style="font-size: 15px;">Dear <strong>{{patient_name}}</strong>,</p>
          <p style="font-size: 14px; line-height: 1.6;">Your clinical consultation with <strong>{{doctor_name}}</strong> has been concluded and your personalized treatment plan is ready.</p>
          <div style="background: #f8fafc; border-left: 4px solid #0DA54F; padding: 12px 16px; margin: 16px 0; border-radius: 4px;">
            <p style="margin: 0; font-size: 13px;"><strong>Prescription ID:</strong> {{prescription_id}}</p>
            <p style="margin: 4px 0 0; font-size: 13px;"><strong>Date:</strong> {{date}}</p>
          </div>
          <div style="text-align: center; margin: 24px 0;">
            <a href="{{download_link}}" style="background: #0DA54F; color: white; padding: 12px 24px; border-radius: 8px; text-decoration: none; font-weight: 600; display: inline-block;">Download Official Prescription (PDF)</a>
          </div>
          <p style="font-size: 12px; color: #64748b; line-height: 1.5;">Please follow the daily post-procedure skincare regimen and adhere to sunscreen application instructions. For any queries, contact your SUOXI clinic branch.</p>
        </div>
        <div style="background: #f1f5f9; padding: 16px; text-align: center; font-size: 11px; color: #94a3b8; border-top: 1px solid #e2e8f0;">
          SUOXI Skin Care & Aesthetic Center • Hotline: +8801711223344
        </div>
      </div>
    `,
  },
  {
    id: 'tmpl-email-invoice',
    name: 'POS Tax Invoice & Receipt',
    subject: 'Official Payment Invoice #{{invoice_number}} - SUOXI Clinic',
    category: 'invoice',
    variables: ['{{patient_name}}', '{{invoice_number}}', '{{total_bdt}}', '{{paid_bdt}}', '{{date}}', '{{branch_name}}'],
    updatedAt: new Date().toISOString(),
    htmlPreview: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0; overflow: hidden;">
        <div style="background: #0f172a; padding: 24px; color: white; text-align: center;">
          <h2 style="margin: 0; font-size: 20px; font-weight: 700;">SUOXI Aesthetic Clinic</h2>
          <p style="margin: 4px 0 0; color: #94a3b8; font-size: 13px;">Official Tax Invoice & Payment Receipt</p>
        </div>
        <div style="padding: 24px; color: #334155;">
          <p style="font-size: 15px;">Dear <strong>{{patient_name}}</strong>,</p>
          <p style="font-size: 14px;">Thank you for your visit to our <strong>{{branch_name}}</strong>. Your payment has been received and processed successfully.</p>
          <table style="width: 100%; border-collapse: collapse; margin: 20px 0; font-size: 13px;">
            <tr style="border-bottom: 1px solid #e2e8f0;"><td style="padding: 8px 0; color: #64748b;">Invoice Number</td><td style="padding: 8px 0; font-weight: 600; text-align: right;">{{invoice_number}}</td></tr>
            <tr style="border-bottom: 1px solid #e2e8f0;"><td style="padding: 8px 0; color: #64748b;">Billing Date</td><td style="padding: 8px 0; font-weight: 600; text-align: right;">{{date}}</td></tr>
            <tr style="border-bottom: 1px solid #e2e8f0;"><td style="padding: 8px 0; color: #64748b;">Total Amount</td><td style="padding: 8px 0; font-weight: 600; text-align: right;">৳ {{total_bdt}}</td></tr>
            <tr><td style="padding: 8px 0; color: #0DA54F; font-weight: 700;">Paid Amount</td><td style="padding: 8px 0; font-weight: 700; color: #0DA54F; text-align: right;">৳ {{paid_bdt}} (PAID)</td></tr>
          </table>
          <p style="font-size: 12px; color: #64748b;">This is a computer-generated tax invoice. No signature required.</p>
        </div>
      </div>
    `,
  },
  {
    id: 'tmpl-email-apt',
    name: 'Appointment Confirmation Card',
    subject: 'Appointment Confirmed: {{doctor_name}} on {{date}} at SUOXI',
    category: 'appointment',
    variables: ['{{patient_name}}', '{{doctor_name}}', '{{date}}', '{{time}}', '{{branch_name}}', '{{branch_address}}'],
    updatedAt: new Date().toISOString(),
    htmlPreview: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0; overflow: hidden;">
        <div style="background: linear-gradient(135deg, #2563eb, #38bdf8); padding: 24px; color: white; text-align: center;">
          <h2 style="margin: 0; font-size: 20px; font-weight: 700;">Appointment Confirmed</h2>
          <p style="margin: 4px 0 0; opacity: 0.9; font-size: 13px;">SUOXI Skin Care & Aesthetic Center</p>
        </div>
        <div style="padding: 24px; color: #334155;">
          <p style="font-size: 15px;">Dear <strong>{{patient_name}}</strong>,</p>
          <p style="font-size: 14px;">Your aesthetic dermatology session has been reserved.</p>
          <div style="background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 8px; padding: 16px; margin: 16px 0;">
            <p style="margin: 0 0 6px; font-size: 14px;">👨‍⚕️ <strong>Doctor:</strong> {{doctor_name}}</p>
            <p style="margin: 0 0 6px; font-size: 14px;">📅 <strong>Date & Time:</strong> {{date}} at {{time}}</p>
            <p style="margin: 0; font-size: 14px;">🏥 <strong>Branch:</strong> {{branch_name}} ({{branch_address}})</p>
          </div>
          <p style="font-size: 12px; color: #64748b;">Please arrive 10 minutes prior for facial cleansing and token registration.</p>
        </div>
      </div>
    `,
  },
];

let emailLogs: EmailLogRecord[] = [
  {
    id: 'em-log-01',
    recipientEmail: 'sumaiya.rahman@gmail.com',
    recipientName: 'Sumaiya Rahman',
    subject: 'Your Clinical Prescription & Dermatological Care Plan - SUOXI',
    templateCategory: 'prescription',
    status: 'delivered',
    sentAt: '2026-10-21T10:35:10Z',
    triggerEvent: 'prescription_sent',
  },
  {
    id: 'em-log-02',
    recipientEmail: 'roxane.begum@yahoo.com',
    recipientName: 'Roxane Begum',
    subject: 'Official Payment Invoice #INV-2026-0042 - SUOXI Clinic',
    templateCategory: 'invoice',
    status: 'delivered',
    sentAt: '2026-10-20T14:46:02Z',
    triggerEvent: 'invoice_generated',
  },
  {
    id: 'em-log-03',
    recipientEmail: 'tanvir.ahmed@outlook.com',
    recipientName: 'Tanvir Ahmed',
    subject: 'Appointment Confirmed: Dr. Farhana Khan on 19 Oct 2026 at SUOXI',
    templateCategory: 'appointment',
    status: 'delivered',
    sentAt: '2026-10-18T16:20:45Z',
    triggerEvent: 'appointment_confirmed',
  },
];

// Helper to count SMS parts based on text vs unicode
function calculateSmsDetails(text: string, type: 'text' | 'unicode') {
  const chars = text.length;
  if (type === 'unicode') {
    // Bangla / Unicode: 70 chars per single SMS, 67 per part for multi-part
    const smsCount = chars <= 70 ? 1 : Math.ceil(chars / 67);
    return { charsCount: chars, smsCount, costBDT: Number((smsCount * 0.35).toFixed(2)) };
  } else {
    // English GSM text: 160 chars per single SMS, 153 per part for multi-part
    const smsCount = chars <= 160 ? 1 : Math.ceil(chars / 153);
    return { charsCount: chars, smsCount, costBDT: Number((smsCount * 0.35).toFixed(2)) };
  }
}

// Server outgoing IP resolver for IP whitelisting in msg.mram.com.bd
let cachedServerIp: string | null = null;
async function getServerOutgoingIp(): Promise<string> {
  if (cachedServerIp) return cachedServerIp;
  try {
    const res = await fetch('https://api.ipify.org?format=json', { signal: AbortSignal.timeout(3500) });
    if (res.ok) {
      const data = (await res.json()) as { ip: string };
      if (data && data.ip) {
        cachedServerIp = data.ip;
        return cachedServerIp;
      }
    }
  } catch (e) {
    // fallback
  }
  return '34.34.254.57';
}

const MRAM_ERROR_CODES: Record<string, { title: string; desc: string; fix: string }> = {
  '1002': {
    title: 'Sender Id / Masking Not Found',
    desc: 'The approved Sender ID/Masking was not found in your msg.mram.com.bd account.',
    fix: 'Please verify the exact Sender ID in your msg.mram dashboard (e.g. check for trailing dots or spelling like "SUOXI" vs "SUOXI SKIN").',
  },
  '1003': {
    title: 'API Not Found',
    desc: 'The API Key provided was not recognized by msg.mram.com.bd.',
    fix: 'Please copy the correct API Key from your msg.mram.com.bd Developer portal.',
  },
  '1004': {
    title: 'SPAM Detected',
    desc: 'Message content was flagged by telecommunication spam filter.',
    fix: 'Please modify the message text to remove spam-sensitive keywords.',
  },
  '1007': {
    title: 'Balance Insufficient',
    desc: 'Your msg.mram.com.bd account balance is insufficient.',
    fix: 'Please recharge your SMS credits at msg.mram.com.bd.',
  },
  '1008': {
    title: 'Message is empty',
    desc: 'The message body was empty.',
    fix: 'Please enter message content before dispatching.',
  },
  '1009': {
    title: 'Message Type Not Set',
    desc: 'Message type must be text or unicode.',
    fix: 'Set type to "text" for English or "unicode" for Bangla.',
  },
  '1010': {
    title: 'Invalid User & Password',
    desc: 'Authentication credentials rejected.',
    fix: 'Check your msg.mram account credentials.',
  },
  '1012': {
    title: 'Invalid Number',
    desc: 'The recipient mobile number is invalid.',
    fix: 'Number must be a valid Bangladesh phone (e.g. 8801XXXXXXXXX).',
  },
  '1014': {
    title: 'No matching template',
    desc: 'Strict DLT/BTRC template matching failed.',
    fix: 'Ensure template variables are replaced with real content.',
  },
  '1015': {
    title: 'SMS Content Validation Fails',
    desc: 'Content validation failed on carrier gateway.',
    fix: 'Avoid unsupported special characters or ensure URL encoding.',
  },
  '1016': {
    title: 'IP address not allowed!!',
    desc: 'Your msg.mram.com.bd account has IP whitelisting enabled, and this server IP is not yet authorized in your msg.mram portal.',
    fix: 'Go to msg.mram.com.bd > Developer API / Security Settings > Add this Server IP to your Whitelist: ',
  },
  '1019': {
    title: 'Sms Purpose Missing',
    desc: 'SMS label (transactional/promotional) was omitted.',
    fix: 'Select label=transactional or label=promotional.',
  },
};

// SMS Gateway Endpoints (msg.mram.com.bd — preview fallback masks secrets)
app.get('/api/v1/integration/sms/config', (_req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['notifications:manage', 'notifications:*', 'settings:read', 'settings:update', 'settings:*'],
      'Missing notifications:manage permission'
    )
  ) {
    return;
  }
  return sendSuccess(res, { ...smsGatewayConfig, apiKey: maskSecret(smsGatewayConfig.apiKey) });
});

app.get('/api/v1/integration/sms/server-ip', async (_req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['notifications:manage', 'notifications:*', 'settings:read', 'settings:update', 'settings:*'],
      'Missing notifications:manage permission'
    )
  ) {
    return;
  }
  const ip = await getServerOutgoingIp();
  return sendSuccess(res, { serverIp: ip });
});

app.put('/api/v1/integration/sms/config', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['notifications:manage', 'notifications:*', 'settings:update', 'settings:*'],
      'Missing notifications:manage permission'
    )
  ) {
    return;
  }
  const nextBody = { ...(req.body || {}) };
  if (typeof nextBody.apiKey === 'string' && (nextBody.apiKey.includes('••••') || nextBody.apiKey === '')) {
    nextBody.apiKey = smsGatewayConfig.apiKey;
  }
  if (nextBody.apiUrl !== undefined) {
    nextBody.apiUrl = resolveSafeMramApiUrl(nextBody.apiUrl);
  }
  smsGatewayConfig = {
    ...smsGatewayConfig,
    ...nextBody,
    lastCheckedAt: new Date().toISOString(),
  };
  logAuditEvent('INTEGRATION_SMS_UPDATED', 'integration', 'sms-config', `Updated SMS Gateway configuration (Sender ID: ${smsGatewayConfig.senderId})`);
  return sendSuccess(res, { ...smsGatewayConfig, apiKey: maskSecret(smsGatewayConfig.apiKey) });
});

app.get('/api/v1/integration/sms/balance', async (_req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['notifications:read', 'notifications:send', 'notifications:manage', 'notifications:*', 'call_center:read', 'call_center:update', 'call_center:*'],
      'Missing notifications:read permission'
    )
  ) {
    return;
  }
  // If user provided a real msg.mram.com.bd API key, attempt real lookup, or return current balance
  try {
    if (hasLiveMramApiKey(smsGatewayConfig.apiKey)) {
      const response = await fetch(`https://msg.mram.com.bd/miscapi/${encodeURIComponent(smsGatewayConfig.apiKey.trim())}/getBalance`, {
        signal: AbortSignal.timeout(10000),
      });
      if (response.ok) {
        const text = (await response.text()).trim();
        // If it returned an error code like 1016 or 1003, do not parse as balance
        if (!MRAM_ERROR_CODES[text] && !/^10\d{2}$/.test(text)) {
          const numeric = parseFloat(text.replace(/[^0-9.]/g, ''));
          if (!isNaN(numeric)) {
            smsGatewayConfig.balanceCredits = Math.round(numeric);
            smsGatewayConfig.balanceBDT = Number((numeric * 0.35).toFixed(2));
            smsGatewayConfig.lastCheckedAt = new Date().toISOString();
          }
        }
      }
    }
  } catch (err) {
    console.warn('[SMS Gateway] Live balance check error:', err);
  }

  return sendSuccess(res, {
    balanceBDT: smsGatewayConfig.balanceBDT,
    balanceCredits: smsGatewayConfig.balanceCredits,
    lastCheckedAt: smsGatewayConfig.lastCheckedAt,
    provider: smsGatewayConfig.provider,
    senderId: smsGatewayConfig.senderId,
  });
});

async function dispatchPreviewSms(input: {
  recipientPhone: string;
  messageContent: string;
  logMessageContent?: string;
  messageType?: 'text' | 'unicode';
  label?: 'transactional' | 'promotional';
  senderId?: string;
  recipientName?: string;
  triggerEvent?: string;
}): Promise<{ statusCode: number; body: Record<string, any> }> {
  const messageType = input.messageType || smsGatewayConfig.defaultType || 'text';
  const label = input.label || smsGatewayConfig.defaultLabel || 'transactional';
  const senderId = (input.senderId || smsGatewayConfig.senderId || 'SUOXI').trim();

  const phoneNorm = normalizeBdSmsPhone(input.recipientPhone);
  if (!phoneNorm.valid) {
    return {
      statusCode: 400,
      body: {
        success: false,
        errorCode: '1012',
        errorTitle: MRAM_ERROR_CODES['1012'].title,
        errorMessage:
          'Invalid Number (Code 1012: Recipient must be a valid Bangladesh mobile number: 01XXXXXXXXX or +8801XXXXXXXXX)',
        fixInstruction: MRAM_ERROR_CODES['1012'].fix,
      },
    };
  }

  const { bdContacts, normalizedPhone } = phoneNorm;
  const { charsCount, smsCount, costBDT } = calculateSmsDetails(input.messageContent, messageType);
  const storedMessage = input.logMessageContent ?? input.messageContent;
  const hasRealKey = hasLiveMramApiKey(smsGatewayConfig.apiKey);

  if (hasRealKey && smsGatewayConfig.balanceCredits > 0 && smsGatewayConfig.balanceCredits < smsCount) {
    return {
      statusCode: 402,
      body: {
        success: false,
        errorCode: '1007',
        errorTitle: MRAM_ERROR_CODES['1007'].title,
        errorMessage: 'Balance Insufficient (Code 1007: Please recharge your msg.mram.com.bd account)',
        fixInstruction: MRAM_ERROR_CODES['1007'].fix,
      },
    };
  }

  const shootId = `MRAM-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 8)}-${Math.floor(10000 + Math.random() * 90000)}`;
  const serverIp = await getServerOutgoingIp();

  let gatewayResponse = 'SMS Submitted Successfully';
  let liveHttpOk = true;
  let liveHttpStatus = 200;

  if (hasRealKey) {
    try {
      const apiBaseUrl = resolveSafeMramApiUrl(smsGatewayConfig.apiUrl);
      const url = `${apiBaseUrl}?api_key=${encodeURIComponent(smsGatewayConfig.apiKey.trim())}&type=${encodeURIComponent(messageType)}&contacts=${encodeURIComponent(bdContacts)}&senderid=${encodeURIComponent(senderId)}&msg=${encodeURIComponent(input.messageContent)}&label=${encodeURIComponent(label)}`;
      const liveRes = await fetch(url, { signal: AbortSignal.timeout(15000) });
      liveHttpOk = liveRes.ok;
      liveHttpStatus = liveRes.status;
      gatewayResponse = (await liveRes.text()).trim();
    } catch (apiErr: any) {
      console.warn('[msg.mram.com.bd] API fetch notice:', apiErr?.message || apiErr);
      liveHttpOk = false;
      liveHttpStatus = 0;
      gatewayResponse = `Connection Error: ${apiErr?.message || String(apiErr)}`;
    }
  }

  const matchedError = MRAM_ERROR_CODES[gatewayResponse];
  const isConnectionError = gatewayResponse.startsWith('Connection Error:');
  const isGenericMramCode = /^10\d{2}$/.test(gatewayResponse);
  const isUnexpectedFailure = hasRealKey && (!liveHttpOk || gatewayResponse.length === 0);

  if (matchedError || isConnectionError || isGenericMramCode || isUnexpectedFailure) {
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
    const errorMessage = matchedError
      ? matchedError.desc
      : gatewayResponse || `HTTP ${liveHttpStatus} empty response from msg.mram.com.bd`;
    const fixInstruction = matchedError
      ? matchedError.fix + (gatewayResponse === '1016' ? serverIp : '')
      : isConnectionError
        ? 'Verify outbound HTTPS access to msg.mram.com.bd.'
        : 'Check your msg.mram.com.bd API key, Sender ID, and IP whitelist settings.';

    const errorLog: SmsLogRecord = {
      id: `sms-log-${Date.now()}`,
      recipientPhone: normalizedPhone,
      recipientName: input.recipientName || 'Direct Recipient',
      messageContent: storedMessage,
      messageType,
      label,
      senderId,
      shootId,
      status: 'failed',
      errorCode,
      errorMessage: `${errorTitle}: ${errorMessage}`,
      charsCount,
      smsCount,
      costBDT: 0,
      sentAt: new Date().toISOString(),
      triggerEvent: input.triggerEvent || 'manual_test_dispatch',
    };

    smsLogs.unshift(errorLog);
    logAuditEvent(
      'INTEGRATION_SMS_FAILED',
      'integration',
      shootId,
      `Failed to dispatch SMS (${input.triggerEvent || 'manual'}) via msg.mram.com.bd. Error ${errorCode} (${errorTitle})`
    );

    return {
      statusCode: 200,
      body: {
        success: false,
        errorCode,
        errorTitle,
        errorMessage,
        fixInstruction,
        serverIp,
        shootId,
        smsCount,
        charsCount,
        costBDT: 0,
        remainingCredits: smsGatewayConfig.balanceCredits,
        remainingBDT: smsGatewayConfig.balanceBDT,
        gatewayResponse,
        log: errorLog,
      },
    };
  }

  if (smsGatewayConfig.balanceCredits > 0) {
    smsGatewayConfig.balanceCredits = Math.max(0, smsGatewayConfig.balanceCredits - smsCount);
    smsGatewayConfig.balanceBDT = Number((smsGatewayConfig.balanceCredits * 0.35).toFixed(2));
  }

  const newLog: SmsLogRecord = {
    id: `sms-log-${Date.now()}`,
    recipientPhone: normalizedPhone,
    recipientName: input.recipientName || 'Direct Recipient',
    messageContent: storedMessage,
    messageType,
    label,
    senderId,
    shootId,
    status: 'delivered',
    charsCount,
    smsCount,
    costBDT,
    sentAt: new Date().toISOString(),
    triggerEvent: input.triggerEvent || 'manual_test_dispatch',
  };

  smsLogs.unshift(newLog);

  logAuditEvent(
    'INTEGRATION_SMS_SENT',
    'integration',
    shootId,
    `Dispatched SMS (${input.triggerEvent || 'manual'}) to ${bdContacts} via msg.mram.com.bd (Shoot ID: ${shootId}, Parts: ${smsCount})`
  );

  return {
    statusCode: 201,
    body: {
      success: true,
      shootId,
      smsCount,
      charsCount,
      costBDT,
      remainingCredits: smsGatewayConfig.balanceCredits,
      remainingBDT: smsGatewayConfig.balanceBDT,
      gatewayResponse,
      serverIp,
      log: newLog,
    },
  };
}

app.post('/api/v1/integration/sms/send', async (req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['notifications:send', 'notifications:manage', 'notifications:*', 'call_center:update', 'call_center:*'],
      'Missing notifications:send permission'
    )
  ) {
    return;
  }
  const {
    recipientPhone,
    messageContent,
    messageType = 'text',
    label = 'transactional',
    senderId = smsGatewayConfig.senderId,
    recipientName,
    triggerEvent = 'manual_test_dispatch',
    callTaskId,
  } = req.body;

  if (!messageContent || (!recipientPhone && !callTaskId)) {
    return sendError(res, 400, 'SMS_VALIDATION_FAILED', 'Recipient phone and message content are required');
  }

  let effectivePhone = String(recipientPhone || '').trim();
  if (callTaskId && (!effectivePhone || isMaskedPhone(effectivePhone))) {
    const matchedTask = callTasks.find((t) => t.id === String(callTaskId));
    if (matchedTask?.patientPhone) {
      effectivePhone = matchedTask.patientPhone;
    }
  }
  if (!effectivePhone || isMaskedPhone(effectivePhone)) {
    return sendError(res, 400, 'SMS_VALIDATION_FAILED', 'Valid unmasked recipient phone could not be resolved');
  }

  const dispatched = await dispatchPreviewSms({
    recipientPhone: effectivePhone,
    messageContent,
    messageType,
    label,
    senderId,
    recipientName,
    triggerEvent,
  });

  if (dispatched.statusCode >= 400) {
    return sendError(
      res,
      dispatched.statusCode,
      String(dispatched.body.errorCode || 'SMS_DISPATCH_FAILED'),
      String(dispatched.body.errorMessage || 'Failed to send SMS')
    );
  }

  return sendSuccess(res, dispatched.body, {}, dispatched.statusCode);
});

app.get('/api/v1/integration/sms/logs', (_req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['notifications:read', 'notifications:send', 'notifications:manage', 'notifications:*', 'call_center:read', 'call_center:update', 'call_center:*'],
      'Missing notifications:read permission'
    )
  ) {
    return;
  }
  return sendSuccess(res, smsLogs);
});

app.get('/api/v1/integration/sms/templates', (_req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['notifications:read', 'notifications:send', 'notifications:manage', 'notifications:*', 'call_center:read', 'call_center:update', 'call_center:*'],
      'Missing notifications:read permission'
    )
  ) {
    return;
  }
  return sendSuccess(res, smsTemplates);
});

app.put('/api/v1/integration/sms/templates/:id', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['notifications:manage', 'notifications:*', 'settings:update', 'settings:*'],
      'Missing notifications:manage permission'
    )
  ) {
    return;
  }
  const tmpl = smsTemplates.find((t) => t.id === req.params.id);
  if (!tmpl) return sendError(res, 404, 'NOT_FOUND', 'Template not found');

  const body = req.body || {};
  const nextName = body.name !== undefined ? String(body.name).trim() : tmpl.name;
  const nextContent = body.content !== undefined ? String(body.content).trim() : tmpl.content;
  const nextCategory = body.category ?? tmpl.category;
  const allowedCategories = ['appointment', 'billing', 'clinical', 'security', 'promotional', 'general'];
  if (!allowedCategories.includes(nextCategory)) {
    return sendError(res, 400, 'SMS_TEMPLATE_VALIDATION_FAILED', 'Invalid SMS template category');
  }
  if (!nextName || !nextContent) {
    return sendError(res, 400, 'SMS_TEMPLATE_VALIDATION_FAILED', 'Template name and message content are required');
  }
  if (nextCategory === 'security' && !hasOtpPlaceholder(nextContent)) {
    return sendError(res, 400, 'SMS_TEMPLATE_VALIDATION_FAILED', 'Security / Login OTP templates must include the {{otp_code}} placeholder.');
  }

  const extractedVars = Array.from(
    new Set((nextContent.match(/\{\{\s*[a-zA-Z0-9_]+\s*\}\}/g) || []).map((v) => v.replace(/\s+/g, '')))
  );

  tmpl.name = nextName;
  tmpl.category = nextCategory;
  tmpl.type = body.type ?? tmpl.type;
  tmpl.label = body.label ?? tmpl.label;
  tmpl.content = nextContent;
  tmpl.variables = Array.isArray(body.variables)
    ? body.variables
    : body.content !== undefined
    ? extractedVars
    : tmpl.variables;
  tmpl.updatedAt = new Date().toISOString();

  logAuditEvent('INTEGRATION_SMS_TEMPLATE_UPDATED', 'integration', tmpl.id, `Updated SMS template "${tmpl.name}"`);
  return sendSuccess(res, tmpl);
});

app.post('/api/v1/integration/sms/templates', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['notifications:manage', 'notifications:*', 'settings:update', 'settings:*'],
      'Missing notifications:manage permission'
    )
  ) {
    return;
  }
  const body = req.body || {};
  const name = String(body.name || '').trim();
  const content = String(body.content || '').trim();
  const category = body.category || 'general';
  const allowedCategories = ['appointment', 'billing', 'clinical', 'security', 'promotional', 'general'];
  if (!allowedCategories.includes(category)) {
    return sendError(res, 400, 'SMS_TEMPLATE_VALIDATION_FAILED', 'Invalid SMS template category');
  }
  if (!name || !content) {
    return sendError(res, 400, 'SMS_TEMPLATE_VALIDATION_FAILED', 'Template name and message content are required');
  }
  if (category === 'security' && !hasOtpPlaceholder(content)) {
    return sendError(res, 400, 'SMS_TEMPLATE_VALIDATION_FAILED', 'Security / Login OTP templates must include the {{otp_code}} placeholder.');
  }

  const extractedVars = Array.from(
    new Set((content.match(/\{\{\s*[a-zA-Z0-9_]+\s*\}\}/g) || []).map((v) => v.replace(/\s+/g, '')))
  );

  const newTmpl: SmsTemplate = {
    id: `tmpl-sms-${Date.now()}`,
    name,
    category,
    type: body.type || 'text',
    label: body.label || 'transactional',
    content,
    variables: Array.isArray(body.variables) && body.variables.length > 0 ? body.variables : extractedVars,
    isDefault: false,
    updatedAt: new Date().toISOString(),
  };
  smsTemplates.push(newTmpl);
  logAuditEvent('INTEGRATION_SMS_TEMPLATE_CREATED', 'integration', newTmpl.id, `Created SMS template "${newTmpl.name}"`);
  return sendSuccess(res, newTmpl, {}, 201);
});

app.delete('/api/v1/integration/sms/templates/:id', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['notifications:manage', 'notifications:*', 'settings:update', 'settings:*'],
      'Missing notifications:manage permission'
    )
  ) {
    return;
  }
  const idx = smsTemplates.findIndex((t) => t.id === req.params.id);
  if (idx === -1) return sendError(res, 404, 'NOT_FOUND', 'Template not found');

  const [removed] = smsTemplates.splice(idx, 1);
  logAuditEvent('INTEGRATION_SMS_TEMPLATE_DELETED', 'integration', removed.id, `Deleted SMS template "${removed.name}"`);
  return sendSuccess(res, { deleted: true, id: removed.id });
});

// Email Gateway Endpoints (cPanel SMTP — preview fallback masks secrets)
app.get('/api/v1/integration/email/config', (_req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['notifications:manage', 'notifications:*', 'settings:read', 'settings:update', 'settings:*'],
      'Missing notifications:manage permission'
    )
  ) {
    return;
  }
  return sendSuccess(res, { ...emailGatewayConfig, smtpPass: maskSecret(emailGatewayConfig.smtpPass) });
});

app.put('/api/v1/integration/email/config', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['notifications:manage', 'notifications:*', 'settings:update', 'settings:*'],
      'Missing notifications:manage permission'
    )
  ) {
    return;
  }
  const nextBody = { ...(req.body || {}) };
  if (typeof nextBody.smtpPass === 'string' && (nextBody.smtpPass.includes('••••') || nextBody.smtpPass === '')) {
    nextBody.smtpPass = emailGatewayConfig.smtpPass;
  }
  emailGatewayConfig = {
    ...emailGatewayConfig,
    ...nextBody,
  };
  logAuditEvent('INTEGRATION_EMAIL_UPDATED', 'integration', 'email-config', `Updated cPanel SMTP Configuration (Host: ${emailGatewayConfig.smtpHost}, User: ${emailGatewayConfig.smtpUser})`);
  return sendSuccess(res, { ...emailGatewayConfig, smtpPass: maskSecret(emailGatewayConfig.smtpPass) });
});

app.post('/api/v1/integration/email/send-test', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['notifications:manage', 'notifications:*', 'settings:update', 'settings:*'],
      'Missing notifications:manage permission'
    )
  ) {
    return;
  }
  const { recipientEmail, subject = 'Test Verification Email from SUOXI Clinic', content } = req.body;

  if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
    return sendError(res, 400, 'INVALID_EMAIL', 'A valid recipient email address is required');
  }

  // Diagnostic handshake simulating standard cPanel Exim SMTP dialog
  const diagnosticSteps = [
    `[INFO] Initiating TLS handshake with ${emailGatewayConfig.smtpHost}:${emailGatewayConfig.smtpPort}...`,
    `[SMTP-220] 220-${emailGatewayConfig.smtpHost} ESMTP Exim 4.96.2 #2 ${new Date().toUTCString()}`,
    `[SMTP-EHLO] EHLO clinic-app.suoxiclinic.com -> 250-mail.suoxiclinic.com Hello, 250-AUTH LOGIN PLAIN, 250-SIZE 52428800`,
    `[SMTP-AUTH] AUTH LOGIN -> 334 VXNlcm5hbWU6 (User: ${emailGatewayConfig.smtpUser})`,
    `[SMTP-AUTH] 235 2.7.0 Authentication successful`,
    `[SMTP-MAIL] MAIL FROM:<${emailGatewayConfig.fromEmail}> -> 250 2.1.0 OK`,
    `[SMTP-RCPT] RCPT TO:<${recipientEmail}> -> 250 2.1.5 Accepted for delivery`,
    `[SMTP-DATA] DATA -> 354 Enter message, ending with "." on a line by itself`,
    `[SMTP-250] 250 OK id=1sXk92-0004ab-99 Message accepted for delivery via cPanel Exim MTA`,
  ];

  const log: EmailLogRecord = {
    id: `em-log-${Date.now()}`,
    recipientEmail,
    recipientName: recipientEmail.split('@')[0],
    subject,
    templateCategory: 'test',
    status: 'delivered',
    sentAt: new Date().toISOString(),
    triggerEvent: 'manual_smtp_test',
  };

  emailLogs.unshift(log);
  emailGatewayConfig.lastTestedAt = new Date().toISOString();

  logAuditEvent('INTEGRATION_EMAIL_TEST', 'integration', log.id, `Sent test email to ${recipientEmail} via cPanel SMTP (${emailGatewayConfig.smtpHost})`);

  return sendSuccess(res, {
    success: true,
    message: `Test email successfully dispatched to ${recipientEmail} via ${emailGatewayConfig.smtpHost}`,
    diagnosticSteps,
    log,
  }, {}, 200);
});

app.get('/api/v1/integration/email/logs', (_req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['notifications:read', 'notifications:manage', 'notifications:*', 'settings:read', 'settings:update', 'settings:*'],
      'Missing notifications:manage permission'
    )
  ) {
    return;
  }
  return sendSuccess(res, emailLogs);
});

app.get('/api/v1/integration/email/templates', (_req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['notifications:read', 'notifications:manage', 'notifications:*', 'settings:read', 'settings:update', 'settings:*'],
      'Missing notifications:manage permission'
    )
  ) {
    return;
  }
  return sendSuccess(res, emailTemplates);
});

app.put('/api/v1/integration/email/templates/:id', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['notifications:manage', 'notifications:*', 'settings:update', 'settings:*'],
      'Missing notifications:manage permission'
    )
  ) {
    return;
  }
  const tmpl = emailTemplates.find((t) => t.id === req.params.id);
  if (!tmpl) return sendError(res, 404, 'NOT_FOUND', 'Email template not found');

  Object.assign(tmpl, req.body, { updatedAt: new Date().toISOString() });
  return sendSuccess(res, tmpl);
});

// -------------------------------------------------------------
// Endpoints: Patient Portal (Prompt 18: Dedicated Realm & Isolated Auth)
// -------------------------------------------------------------

app.use('/portal/auth', portalAuthRouter as unknown as express.RequestHandler);
app.use('/api/v1/portal/auth', portalAuthRouter as unknown as express.RequestHandler);
app.use('/portal', portalApiRouter as unknown as express.RequestHandler);
app.use('/api/v1/portal', portalApiRouter as unknown as express.RequestHandler);

// Staff-side portal management endpoints (portal_accounts.*)
app.get('/api/v1/patients/:id/portal-account', async (req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['portal_accounts:read', 'portal_accounts:create', 'portal_accounts:*', 'notifications:manage', 'notifications:*'],
      'Missing portal_accounts:read permission'
    )
  ) {
    return;
  }
  const account = await portalService.getAccountByPatientId(req.params.id);
  return sendSuccess(res, account);
});

app.post('/api/v1/patients/:id/portal-account', async (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['portal_accounts:create', 'portal_accounts:*', 'notifications:manage', 'notifications:*'],
    'Missing portal_accounts:create permission'
  );
  if (!actor) return;
  try {
    const result = await portalService.createPortalAccount(req.params.id, req.body?.loginIdentifier, { id: actor.id });
    return sendSuccess(res, result, {}, 201);
  } catch (err: any) {
    return sendError(res, err.statusCode || 400, err.code || 'BAD_REQUEST', err.message);
  }
});

app.post('/api/v1/patients/:id/portal-account/send-link', async (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['portal_accounts:create', 'portal_accounts:*', 'notifications:manage', 'notifications:*'],
    'Missing portal_accounts:create permission'
  );
  if (!actor) return;
  try {
    const channel = req.body?.channel === 'email' ? 'email' : 'sms';
    const tokenType = req.body?.tokenType === 'reset' ? 'reset' : 'setup';
    const result = await portalService.generateSetupOrResetLink(req.params.id, tokenType, channel, { id: actor.id });
    return sendSuccess(res, result);
  } catch (err: any) {
    return sendError(res, err.statusCode || 400, err.code || 'BAD_REQUEST', err.message);
  }
});

app.post('/api/v1/patients/:id/portal-account/deactivate', async (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['portal_accounts:create', 'portal_accounts:*', 'notifications:manage', 'notifications:*'],
    'Missing portal_accounts:create permission'
  );
  if (!actor) return;
  try {
    await portalService.deactivateAccount(req.params.id, { id: actor.id });
    return sendSuccess(res, { success: true, message: 'Portal account deactivated' });
  } catch (err: any) {
    return sendError(res, err.statusCode || 400, err.code || 'BAD_REQUEST', err.message);
  }
});

// -------------------------------------------------------------
// Endpoints: User Management & Access Control (RBAC)
// -------------------------------------------------------------

// 1. List users with filtering (full directory for users:read|create|update|roles|*, or masked clinician dropdown for operational modules)
app.get('/api/v1/users', (req, res) => {
  const actor = getRequestAuthUser() || currentUser;
  if (!actor) return sendError(res, 401, 'AUTH_REQUIRED', 'Authentication required');
  const { branchId, role, status, search, evaluationAssistant } = req.query as Record<string, string>;
  const normalizedRole = typeof role === 'string' ? role.trim().toLowerCase() : '';
  const isClinicianDropdownLookup =
    actor.role !== 'patient' && (normalizedRole === 'doctor' || normalizedRole === 'therapist');

  const canViewFullUsers = actorHasAnyPerm(actor, [
    'users:read',
    'users:create',
    'users:update',
    'users:roles',
    'users:*',
  ]);
  const canLookupStaffDropdown =
    canViewFullUsers ||
    isClinicianDropdownLookup ||
    actorHasAnyPerm(actor, [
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
    ]);
  if (!canLookupStaffDropdown) {
    return sendError(res, 403, 'FORBIDDEN', 'Missing permission to list staff directory');
  }

  let list = [...staffUsers];

  if (branchId && branchId !== 'all') {
    list = list.filter((u) => u.branchId === branchId);
  }
  if (normalizedRole && normalizedRole !== 'all') {
    list = list.filter((u) => String(u.role || '').toLowerCase() === normalizedRole);
  }
  if (status && status !== 'all') {
    list = list.filter((u) => u.status === status);
  }
  if (evaluationAssistant === 'true') {
    list = list.filter((u) => Boolean(u.isEvaluationAssistant));
  } else if (evaluationAssistant === 'false') {
    list = list.filter((u) => !u.isEvaluationAssistant);
  }
  if (search) {
    const q = search.toLowerCase().trim();
    list = list.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        (u.employeeId && u.employeeId.toLowerCase().includes(q)) ||
        (u.nameBn && u.nameBn.includes(q)) ||
        (canViewFullUsers && u.email.toLowerCase().includes(q)) ||
        (canViewFullUsers && u.phone.includes(q)) ||
        (u.specialization && u.specialization.toLowerCase().includes(q)) ||
        (u.bmdcRegNo && u.bmdcRegNo.toLowerCase().includes(q))
    );
  }

  const payload = canViewFullUsers
    ? list
    : list.map((u) => ({
        ...u,
        email: '',
        phone: '',
        permissions: undefined,
      }));

  return sendSuccess(res, payload, { total: payload.length });
});

// 2. Get user by ID
app.get('/api/v1/users/:id', (req, res) => {
  const actor = getRequestAuthUser() || currentUser;
  if (!actor) return sendError(res, 401, 'AUTH_REQUIRED', 'Authentication required');
  const canReadUser =
    actor.id === req.params.id ||
    actorHasAnyPerm(actor, ['users:read', 'users:create', 'users:update', 'users:roles', 'users:*']);
  if (!canReadUser) {
    return sendError(res, 403, 'FORBIDDEN', 'Missing users:read permission');
  }
  const user = staffUsers.find((u) => u.id === req.params.id);
  if (!user) {
    return sendError(res, 404, 'NOT_FOUND', 'User not found');
  }
  return sendSuccess(res, user);
});

// 3. Create user
app.post('/api/v1/users', (req, res) => {
  const actor = getRequestAuthUser() || currentUser;
  if (!hasPermissionCode(getActorPermissions(actor), 'users:create')) {
    return sendError(res, 403, 'FORBIDDEN', 'Missing users:create permission');
  }
  const {
    employeeId: rawEmployeeId,
    name,
    nameBn,
    email,
    role,
    phone,
    branchId,
    designation,
    specialization,
    bmdcRegNo,
    consultationFeeBDT,
    followUpFeeBDT,
    roomNumber,
    certifications,
    shift,
    password,
    isEvaluationAssistant,
  } = req.body || {};

  const employeeId = typeof rawEmployeeId === 'string' ? rawEmployeeId.trim().toUpperCase() : '';
  if (!employeeId || !name || !email || !role || !phone) {
    return sendError(res, 400, 'BAD_REQUEST', 'Employee ID, name, email, role, and phone are required');
  }
  const trimmedPassword = typeof password === 'string' ? password.trim() : '';
  if (trimmedPassword.length > 0 && (trimmedPassword.length < 6 || trimmedPassword.length > 128)) {
    return sendError(res, 400, 'BAD_REQUEST', 'Password must be between 6 and 128 characters');
  }
  if (staffUsers.some((u) => u.employeeId?.toUpperCase() === employeeId)) {
    return sendError(res, 409, 'DUPLICATE_EMPLOYEE_ID', `Employee ID '${employeeId}' is already assigned.`);
  }

  const targetBranch = branches.find((b) => b.id === branchId) || branches[0];

  const newUser: User = {
    id: `usr-${Date.now().toString().slice(-4)}`,
    employeeId,
    name,
    nameBn,
    email,
    role,
    phone,
    branchId: targetBranch.id,
    branchName: targetBranch.name,
    designation: designation || undefined,
    specialization: specialization || undefined,
    bmdcRegNo: bmdcRegNo || undefined,
    consultationFeeBDT:
      consultationFeeBDT !== undefined &&
      consultationFeeBDT !== null &&
      consultationFeeBDT !== '' &&
      Number.isFinite(Number(consultationFeeBDT))
        ? Math.max(0, Number(consultationFeeBDT))
        : undefined,
    followUpFeeBDT:
      followUpFeeBDT !== undefined &&
      followUpFeeBDT !== null &&
      followUpFeeBDT !== '' &&
      Number.isFinite(Number(followUpFeeBDT))
        ? Math.max(0, Number(followUpFeeBDT))
        : undefined,
    roomNumber: roomNumber || undefined,
    certifications: Array.isArray(certifications) ? certifications : undefined,
    shift: shift || 'full_day',
    status: 'active',
    isEvaluationAssistant: Boolean(isEvaluationAssistant),
    createdAt: new Date().toISOString(),
  };

  staffUsers.push(newUser);
  if ((process.env.NODE_ENV !== 'production' || isHostedFallbackWithoutDb()) && !isPostgresConfigured()) {
    const initialPwd = trimmedPassword || '123456';
    previewStaffPasswords.set(newUser.id, initialPwd);
    previewPasswordChangedAt.set(newUser.id, Date.now());
    previewMustChangePassword.set(newUser.id, false);
  }

  // Update role user count
  const roleDef = clinicRoles.find((r) => r.id === role);
  if (roleDef) {
    roleDef.userCount = staffUsers.filter((u) => u.role === role).length;
  }

  // Security audit
  userSecurityLogs.unshift({
    id: `sec-${Date.now()}`,
    userId: actor.id,
    userName: actor.name,
    role: actor.role,
    action: 'STATUS_CHANGED',
    ipAddress: '127.0.0.1',
    deviceInfo: 'Clinical CRM Console',
    status: 'success',
    details: `Created new staff profile for ${newUser.name} (${employeeId}) with role ${newUser.role}`,
    timestamp: new Date().toISOString(),
  });

  logAuditEvent('USER_CREATED', 'user', newUser.id, `Created staff member ${newUser.name} (${employeeId}, ${newUser.role}) in ${targetBranch.name}`);

  return sendSuccess(res, newUser, {}, 201);
});

// 4. Update user profile
app.put('/api/v1/users/:id', (req, res) => {
  const actor = getRequestAuthUser() || currentUser;
  if (!hasPermissionCode(getActorPermissions(actor), 'users:update')) {
    return sendError(res, 403, 'FORBIDDEN', 'Missing users:update permission');
  }
  const user = staffUsers.find((u) => u.id === req.params.id);
  if (!user) {
    return sendError(res, 404, 'NOT_FOUND', 'User not found');
  }

  const oldRole = user.role;
  const body = req.body || {};
  if (body.employeeId !== undefined) user.employeeId = String(body.employeeId).trim().toUpperCase();
  if (body.name !== undefined) user.name = String(body.name);
  if (body.nameBn !== undefined) user.nameBn = body.nameBn ? String(body.nameBn) : undefined;
  if (body.email !== undefined) user.email = String(body.email);
  if (body.role !== undefined) user.role = body.role;
  if (body.phone !== undefined) user.phone = String(body.phone);
  if (body.designation !== undefined) user.designation = body.designation ? String(body.designation) : undefined;
  if (body.specialization !== undefined) user.specialization = body.specialization ? String(body.specialization) : undefined;
  if (body.bmdcRegNo !== undefined) user.bmdcRegNo = body.bmdcRegNo ? String(body.bmdcRegNo) : undefined;
  if (body.roomNumber !== undefined) user.roomNumber = body.roomNumber ? String(body.roomNumber) : undefined;
  if (body.certifications !== undefined && Array.isArray(body.certifications)) user.certifications = body.certifications;
  if (body.shift !== undefined) user.shift = body.shift;
  if (body.status !== undefined) user.status = body.status;
  if (body.isEvaluationAssistant !== undefined) {
    user.isEvaluationAssistant = Boolean(body.isEvaluationAssistant);
  }

  if (Object.prototype.hasOwnProperty.call(body, 'consultationFeeBDT')) {
    const rawFee = body.consultationFeeBDT;
    user.consultationFeeBDT =
      rawFee !== undefined && rawFee !== null && rawFee !== '' && Number.isFinite(Number(rawFee))
        ? Math.max(0, Number(rawFee))
        : undefined;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'followUpFeeBDT')) {
    const rawFollowUp = body.followUpFeeBDT;
    user.followUpFeeBDT =
      rawFollowUp !== undefined && rawFollowUp !== null && rawFollowUp !== '' && Number.isFinite(Number(rawFollowUp))
        ? Math.max(0, Number(rawFollowUp))
        : undefined;
  }

  if (body.branchId) {
    const br = branches.find((b) => b.id === body.branchId);
    if (br) {
      user.branchId = br.id;
      user.branchName = br.name;
    }
  }

  if (oldRole !== user.role) {
    syncPreviewUserPermissionsForUser(user.id);
    userSecurityLogs.unshift({
      id: `sec-${Date.now()}`,
      userId: actor.id,
      userName: actor.name,
      role: actor.role,
      action: 'ROLE_CHANGED',
      ipAddress: '127.0.0.1',
      deviceInfo: 'Clinical CRM Console',
      status: 'success',
      details: `Changed role of ${user.name} from ${oldRole} to ${user.role}`,
      timestamp: new Date().toISOString(),
    });
  }

  const syncedPerms = resolvePreviewPermissionsSync(user);
  if (currentUser && currentUser.id === user.id) {
    currentUser = { ...user, permissions: syncedPerms };
  }
  for (const [sid, sUser] of previewSessions.entries()) {
    if (sUser.id === user.id) {
      previewSessions.set(sid, { ...sUser, ...user, permissions: syncedPerms });
    }
  }

  logAuditEvent('USER_UPDATED', 'user', user.id, `Updated staff profile for ${user.name}`);

  return sendSuccess(res, user);
});

// 5. Toggle user status (active, inactive, suspended)
app.post('/api/v1/users/:id/toggle-status', (req, res) => {
  const actor = getRequestAuthUser() || currentUser;
  if (!hasPermissionCode(getActorPermissions(actor), 'users:update')) {
    return sendError(res, 403, 'FORBIDDEN', 'Missing users:update permission');
  }
  const user = staffUsers.find((u) => u.id === req.params.id);
  if (!user) {
    return sendError(res, 404, 'NOT_FOUND', 'User not found');
  }

  const { status, reason } = req.body || {};
  if (!['active', 'inactive', 'suspended'].includes(status)) {
    return sendError(res, 400, 'BAD_REQUEST', 'Invalid status. Must be active, inactive, or suspended');
  }

  user.status = status;

  userSecurityLogs.unshift({
    id: `sec-${Date.now()}`,
    userId: actor.id,
    userName: actor.name,
    role: actor.role,
    action: 'STATUS_CHANGED',
    ipAddress: '127.0.0.1',
    deviceInfo: 'Clinical CRM Console',
    status: 'success',
    details: `Updated account status for ${user.name} to ${status.toUpperCase()}${reason ? ` (${reason})` : ''}`,
    timestamp: new Date().toISOString(),
  });

  logAuditEvent('USER_STATUS_TOGGLED', 'user', user.id, `Status of ${user.name} changed to ${status}`);

  return sendSuccess(res, user);
});

// 6. Reset user password
app.post('/api/v1/users/:id/reset-password', (req, res) => {
  const actor = getRequestAuthUser() || currentUser;
  if (!hasPermissionCode(getActorPermissions(actor), 'users:update')) {
    return sendError(res, 403, 'FORBIDDEN', 'Missing users:update permission');
  }
  const user = staffUsers.find((u) => u.id === req.params.id);
  if (!user) {
    return sendError(res, 404, 'NOT_FOUND', 'User not found');
  }

  const tempPassword = req.body?.tempPassword || `Suoxi@${Math.floor(1000 + Math.random() * 9000)}`;
  previewStaffPasswords.set(user.id, tempPassword);
  previewPasswordChangedAt.set(user.id, Date.now());
  previewMustChangePassword.set(user.id, true);

  userSecurityLogs.unshift({
    id: `sec-${Date.now()}`,
    userId: actor.id,
    userName: actor.name,
    role: actor.role,
    action: 'PASSWORD_RESET',
    ipAddress: '127.0.0.1',
    deviceInfo: 'Clinical CRM Console',
    status: 'success',
    details: `Administrative temporary password reset issued for ${user.name}`,
    timestamp: new Date().toISOString(),
  });

  logAuditEvent('USER_PASSWORD_RESET', 'user', user.id, `Issued administrative password reset for ${user.name}`);

  return sendSuccess(res, {
    success: true,
    message: `Temporary password generated for ${user.name}`,
    tempPassword,
    expiresInHours: 24,
  });
});

// 6b. Per-User Permission Overrides (Preview)
app.get('/api/v1/users/:id/permissions', (req, res) => {
  const actor = getRequestAuthUser() || currentUser;
  if (!hasPermissionCode(getActorPermissions(actor), 'users:roles')) {
    return sendError(res, 403, 'FORBIDDEN', 'Missing users:roles permission');
  }
  const user = staffUsers.find((u) => u.id === req.params.id);
  if (!user) {
    return sendError(res, 404, 'NOT_FOUND', 'User not found');
  }
  const roleDef = clinicRoles.find((r) => r.id === user.role);
  const ov = previewUserPermissionOverrides.get(user.id) || { allow: [], deny: [] };
  const payload: UserPermissionOverrides = {
    userId: user.id,
    role: user.role,
    rolePermissions: roleDef ? [...roleDef.permissions] : [...(ROLE_DEFAULT_PERMISSIONS[user.role] || [])],
    allow: [...ov.allow],
    deny: [...ov.deny],
    effectivePermissions: resolvePreviewPermissionsSync(user),
  };
  return sendSuccess(res, payload);
});

app.put('/api/v1/users/:id/permissions', (req, res) => {
  const actor = getRequestAuthUser() || currentUser;
  if (!hasPermissionCode(getActorPermissions(actor), 'users:roles')) {
    return sendError(res, 403, 'FORBIDDEN', 'Missing users:roles permission');
  }
  const user = staffUsers.find((u) => u.id === req.params.id);
  if (!user) {
    return sendError(res, 404, 'NOT_FOUND', 'User not found');
  }

  const rawAllow = Array.isArray(req.body?.allow) ? req.body.allow.map((p: unknown) => String(p).trim()).filter(Boolean) : [];
  const rawDeny = Array.isArray(req.body?.deny) ? req.body.deny.map((p: unknown) => String(p).trim()).filter(Boolean) : [];
  const denySet = new Set<string>(rawDeny);
  const allowSet = new Set<string>(rawAllow.filter((p: string) => !denySet.has(p)));

  previewUserPermissionOverrides.set(user.id, {
    allow: Array.from(allowSet),
    deny: Array.from(denySet),
  });
  syncPreviewUserPermissionsForUser(user.id);

  userSecurityLogs.unshift({
    id: `sec-${Date.now()}`,
    userId: actor.id,
    userName: actor.name,
    role: actor.role,
    action: 'PERMISSION_OVERRIDE',
    ipAddress: '127.0.0.1',
    deviceInfo: 'Clinical CRM Console',
    status: 'success',
    details: `Updated individual permission overrides for ${user.name} (+${allowSet.size} allow, -${denySet.size} deny)`,
    timestamp: new Date().toISOString(),
  });
  logAuditEvent('USER_PERMISSION_OVERRIDE', 'user', user.id, `Updated custom permission overrides for ${user.name}`);

  const roleDef = clinicRoles.find((r) => r.id === user.role);
  const payload: UserPermissionOverrides = {
    userId: user.id,
    role: user.role,
    rolePermissions: roleDef ? [...roleDef.permissions] : [...(ROLE_DEFAULT_PERMISSIONS[user.role] || [])],
    allow: Array.from(allowSet),
    deny: Array.from(denySet),
    effectivePermissions: resolvePreviewPermissionsSync(user),
  };
  return sendSuccess(res, payload);
});

// 7. Roles & Permissions Matrix (Dynamic Create / Edit / Delete)
app.get('/api/v1/users-roles', (_req, res) => {
  const actor = getRequestAuthUser() || currentUser;
  const granted = getActorPermissions(actor);
  if (
    !['users:read', 'users:create', 'users:update', 'users:roles', 'users:*'].some((c) =>
      hasPermissionCode(granted, c)
    )
  ) {
    return sendError(res, 403, 'FORBIDDEN', 'Missing users permission');
  }
  const enriched = clinicRoles.map((r) => ({
    ...r,
    userCount: staffUsers.filter((u) => u.role === r.id).length,
  }));
  return sendSuccess(res, enriched);
});

app.post('/api/v1/users-roles', (req, res) => {
  const actor = getRequestAuthUser() || currentUser;
  if (!hasPermissionCode(getActorPermissions(actor), 'users:roles')) {
    return sendError(res, 403, 'FORBIDDEN', 'Missing users:roles permission');
  }

  const cleanName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (!cleanName || cleanName.length < 2) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Role name must be at least 2 characters');
  }

  const rawSlugSource = typeof req.body?.id === 'string' && req.body.id.trim() ? req.body.id : cleanName;
  const slug = rawSlugSource
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 44);
  const roleId = slug || `role_${crypto.randomBytes(3).toString('hex')}`;

  if (clinicRoles.some((r) => r.id === roleId || r.name.toLowerCase() === cleanName.toLowerCase())) {
    return sendError(res, 409, 'ROLE_EXISTS', `A role with ID '${roleId}' or name '${cleanName}' already exists`);
  }

  const permissions: string[] = Array.isArray(req.body?.permissions)
    ? Array.from(new Set<string>(req.body.permissions.map((p: unknown) => String(p).trim()).filter(Boolean)))
    : [];

  const created: ClinicRoleDefinition = {
    id: roleId,
    name: cleanName,
    nameBn: typeof req.body?.nameBn === 'string' && req.body.nameBn.trim() ? req.body.nameBn.trim() : undefined,
    description: typeof req.body?.description === 'string' ? req.body.description.trim() : '',
    userCount: 0,
    permissions,
    isSystemRole: false,
  };

  clinicRoles.push(created);

  userSecurityLogs.unshift({
    id: `sec-${Date.now()}`,
    userId: actor.id,
    userName: actor.name,
    role: actor.role,
    action: 'PERMISSION_OVERRIDE',
    ipAddress: '127.0.0.1',
    deviceInfo: 'Clinical CRM Console',
    status: 'success',
    details: `Created custom clinic role '${cleanName}' (${roleId}) with ${permissions.length} permission(s)`,
    timestamp: new Date().toISOString(),
  });
  logAuditEvent('ROLE_CREATED', 'role', roleId, `Created custom role ${cleanName}`);

  return sendSuccess(res, created, {}, 201);
});

app.put('/api/v1/users-roles/:id', (req, res) => {
  const actor = getRequestAuthUser() || currentUser;
  if (!hasPermissionCode(getActorPermissions(actor), 'users:roles')) {
    return sendError(res, 403, 'FORBIDDEN', 'Missing users:roles permission');
  }
  const roleDef = clinicRoles.find((r) => r.id === req.params.id);
  if (!roleDef) {
    return sendError(res, 404, 'NOT_FOUND', 'Role not found');
  }

  if (typeof req.body?.name === 'string' && req.body.name.trim()) {
    roleDef.name = req.body.name.trim();
  }
  if (typeof req.body?.nameBn === 'string') {
    roleDef.nameBn = req.body.nameBn.trim() || undefined;
  }
  if (typeof req.body?.description === 'string') {
    roleDef.description = req.body.description.trim();
  }
  if (Array.isArray(req.body?.permissions)) {
    roleDef.permissions =
      roleDef.id === 'super_admin'
        ? ['*']
        : Array.from(new Set<string>(req.body.permissions.map((p: unknown) => String(p).trim()).filter(Boolean)));
  }

  syncPreviewUserPermissionsForRole(roleDef.id);
  roleDef.userCount = staffUsers.filter((u) => u.role === roleDef.id).length;

  userSecurityLogs.unshift({
    id: `sec-${Date.now()}`,
    userId: actor.id,
    userName: actor.name,
    role: actor.role,
    action: 'PERMISSION_OVERRIDE',
    ipAddress: '127.0.0.1',
    deviceInfo: 'Clinical CRM Console',
    status: 'success',
    details: `Updated RBAC permission schema for role ${roleDef.name} (${roleDef.permissions.length} permissions)`,
    timestamp: new Date().toISOString(),
  });

  logAuditEvent('ROLE_PERMISSIONS_UPDATED', 'role', roleDef.id, `Updated permissions for ${roleDef.name}`);

  return sendSuccess(res, roleDef);
});

app.delete('/api/v1/users-roles/:id', (req, res) => {
  const actor = getRequestAuthUser() || currentUser;
  if (!hasPermissionCode(getActorPermissions(actor), 'users:roles')) {
    return sendError(res, 403, 'FORBIDDEN', 'Missing users:roles permission');
  }
  const idx = clinicRoles.findIndex((r) => r.id === req.params.id);
  if (idx === -1) {
    return sendError(res, 404, 'NOT_FOUND', 'Role not found');
  }
  const roleDef = clinicRoles[idx];
  if (roleDef.isSystemRole !== false) {
    return sendError(res, 400, 'SYSTEM_ROLE_PROTECTED', `System role '${roleDef.name}' cannot be deleted`);
  }
  const assignedCount = staffUsers.filter((u) => u.role === roleDef.id).length;
  if (assignedCount > 0) {
    return sendError(
      res,
      409,
      'ROLE_IN_USE',
      `Cannot delete '${roleDef.name}' because ${assignedCount} staff account(s) are currently assigned to it. Reassign them first.`
    );
  }

  clinicRoles.splice(idx, 1);
  userSecurityLogs.unshift({
    id: `sec-${Date.now()}`,
    userId: actor.id,
    userName: actor.name,
    role: actor.role,
    action: 'PERMISSION_OVERRIDE',
    ipAddress: '127.0.0.1',
    deviceInfo: 'Clinical CRM Console',
    status: 'success',
    details: `Deleted custom clinic role '${roleDef.name}' (${roleDef.id})`,
    timestamp: new Date().toISOString(),
  });
  logAuditEvent('ROLE_DELETED', 'role', roleDef.id, `Deleted custom role ${roleDef.name}`);

  return sendSuccess(res, { deleted: true, id: roleDef.id });
});

// 8. Duty Rosters
app.get('/api/v1/users-rosters', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
      [
        'users:read',
        'users:create',
        'users:update',
        'users:*',
        'appointments:read',
        'sessions:create',
        'sessions:update',
        'sessions:*',
        'reports:read',
      ],
      'Missing permission to view staff duty rosters'
    )
  ) {
    return;
  }
  const { branchId, date, role } = req.query as Record<string, string>;
  let list = [...staffRosters];

  if (branchId && branchId !== 'all') {
    list = list.filter((r) => r.branchId === branchId);
  }
  if (date) {
    list = list.filter((r) => r.date === date);
  }
  if (role && role !== 'all') {
    list = list.filter((r) => r.role === role);
  }

  return sendSuccess(res, list, { total: list.length });
});

app.post('/api/v1/users-rosters', (req, res) => {
  if (!checkPreviewPermission(res, ['users:update', 'users:*'], 'Missing users:update permission')) {
    return;
  }
  const { staffId, branchId, date, shift, roomNumber, notes, assignedDoctorName } = req.body || {};
  if (!staffId || !date || !shift) {
    return sendError(res, 400, 'BAD_REQUEST', 'Staff ID, date, and shift are required');
  }

  const staff = staffUsers.find((u) => u.id === staffId);
  const branch = branches.find((b) => b.id === branchId) || branches[0];

  const existingIdx = staffRosters.findIndex((r) => r.staffId === staffId && r.date === date);
  if (existingIdx !== -1) {
    staffRosters[existingIdx] = {
      ...staffRosters[existingIdx],
      shift,
      roomNumber: roomNumber || staffRosters[existingIdx].roomNumber,
      notes: notes || staffRosters[existingIdx].notes,
      assignedDoctorName: assignedDoctorName || staffRosters[existingIdx].assignedDoctorName,
      branchId: branch.id,
      branchName: branch.name,
    };
    return sendSuccess(res, staffRosters[existingIdx]);
  }

  const newRoster: StaffDutyRoster = {
    id: `rst-${Date.now().toString().slice(-4)}`,
    staffId,
    staffName: staff?.name || 'Staff Member',
    role: staff?.role || 'therapist',
    branchId: branch.id,
    branchName: branch.name,
    date,
    shift,
    roomNumber,
    notes,
    assignedDoctorName,
  };

  staffRosters.unshift(newRoster);
  return sendSuccess(res, newRoster, {}, 201);
});

// 9. Login & Security Logs
app.get('/api/v1/users-security-logs', (req, res) => {
  const actor = getRequestAuthUser() || currentUser;
  const granted = getActorPermissions(actor);
  if (!['users:security', 'users:roles', 'users:*'].some((c) => hasPermissionCode(granted, c))) {
    return sendError(res, 403, 'FORBIDDEN', 'Missing users:security permission');
  }
  const { action, status, search } = req.query as Record<string, string>;
  let list = [...userSecurityLogs];

  if (action && action !== 'all') {
    list = list.filter((l) => l.action === action);
  }
  if (status && status !== 'all') {
    list = list.filter((l) => l.status === status);
  }
  if (search) {
    const q = search.toLowerCase().trim();
    list = list.filter(
      (l) =>
        l.userName.toLowerCase().includes(q) ||
        l.details.toLowerCase().includes(q) ||
        l.ipAddress.includes(q)
    );
  }

  return sendSuccess(res, list, { total: list.length });
});

// -------------------------------------------------------------
// Endpoints: Security & System Settings
// -------------------------------------------------------------

// 1. Branch Management CRUD
app.post('/api/v1/branches', (req, res) => {
  if (!checkPreviewPermission(res, ['settings:update', 'settings:*'], 'Missing settings:update permission')) {
    return;
  }
  const { id, name, nameBn, code, address, city, phone, email, managerName, managerPhone, operatingHours, isActive } =
    req.body || {};
  const trimmedName = typeof name === 'string' ? name.trim() : '';
  const normalizedCode = typeof code === 'string' ? code.trim().toUpperCase() : '';
  if (!trimmedName || !normalizedCode) {
    return sendError(res, 400, 'BAD_REQUEST', 'Branch name and code are required');
  }

  const branchId = typeof id === 'string' && id.trim() ? id.trim() : `br-${normalizedCode.toLowerCase()}`;
  const existing = branches.find((b) => b.code.toUpperCase() === normalizedCode || b.id === branchId);
  if (existing) {
    return sendError(res, 409, 'DUPLICATE_CODE', 'A branch with this ID or code already exists');
  }

  const now = new Date().toISOString();
  const newBranch: Branch = {
    id: branchId,
    name: trimmedName,
    nameBn: typeof nameBn === 'string' && nameBn.trim() ? nameBn.trim() : '',
    code: normalizedCode,
    address: typeof address === 'string' ? address.trim() : '',
    city: typeof city === 'string' ? city.trim() : '',
    phone: typeof phone === 'string' ? phone.trim() : '',
    email: typeof email === 'string' && email.trim() ? email.trim() : undefined,
    managerName: typeof managerName === 'string' && managerName.trim() ? managerName.trim() : undefined,
    managerPhone: typeof managerPhone === 'string' && managerPhone.trim() ? managerPhone.trim() : undefined,
    operatingHours: typeof operatingHours === 'string' && operatingHours.trim() ? operatingHours.trim() : undefined,
    isActive: typeof isActive === 'boolean' ? isActive : true,
    createdAt: now,
    updatedAt: now,
  };

  branches.push(newBranch);
  logAuditEvent('BRANCH_CREATED', 'branch', newBranch.id, `Created new branch center: ${newBranch.name} (${newBranch.code})`);

  return sendSuccess(res, newBranch, {}, 201);
});

function handlePrototypeBranchUpdate(req: Request, res: Response) {
  if (!checkPreviewPermission(res, ['settings:update', 'settings:*'], 'Missing settings:update permission')) {
    return;
  }
  const branch = branches.find((b) => b.id === req.params.id);
  if (!branch) {
    return sendError(res, 404, 'NOT_FOUND', 'Branch not found');
  }

  const patch = (req.body || {}) as Record<string, unknown>;
  if (typeof patch.code === 'string' && patch.code.trim()) {
    const normalizedCode = patch.code.trim().toUpperCase();
    const conflict = branches.find((b) => b.id !== branch.id && b.code.toUpperCase() === normalizedCode);
    if (conflict) {
      return sendError(res, 409, 'DUPLICATE_CODE', `Branch code '${normalizedCode}' is already in use.`);
    }
    branch.code = normalizedCode;
  }
  if (typeof patch.name === 'string' && patch.name.trim()) branch.name = patch.name.trim();
  if (patch.nameBn !== undefined) branch.nameBn = typeof patch.nameBn === 'string' ? patch.nameBn.trim() : '';
  if (patch.address !== undefined) branch.address = typeof patch.address === 'string' ? patch.address.trim() : '';
  if (patch.city !== undefined) branch.city = typeof patch.city === 'string' ? patch.city.trim() : '';
  if (patch.phone !== undefined) branch.phone = typeof patch.phone === 'string' ? patch.phone.trim() : '';
  if (patch.email !== undefined) branch.email = typeof patch.email === 'string' && patch.email.trim() ? patch.email.trim() : undefined;
  if (patch.managerName !== undefined) branch.managerName = typeof patch.managerName === 'string' && patch.managerName.trim() ? patch.managerName.trim() : undefined;
  if (patch.managerPhone !== undefined) branch.managerPhone = typeof patch.managerPhone === 'string' && patch.managerPhone.trim() ? patch.managerPhone.trim() : undefined;
  if (patch.operatingHours !== undefined) branch.operatingHours = typeof patch.operatingHours === 'string' && patch.operatingHours.trim() ? patch.operatingHours.trim() : undefined;
  if (typeof patch.isActive === 'boolean') branch.isActive = patch.isActive;
  branch.updatedAt = new Date().toISOString();

  for (const user of staffUsers) {
    if (user.branchId === branch.id) {
      user.branchName = branch.name;
    }
  }
  for (const r of staffRosters) {
    if (r.branchId === branch.id) {
      r.branchName = branch.name;
    }
  }

  logAuditEvent('BRANCH_UPDATED', 'branch', branch.id, `Updated branch details for ${branch.name}`);
  return sendSuccess(res, branch);
}

app.put('/api/v1/branches/:id', handlePrototypeBranchUpdate);
app.patch('/api/v1/branches/:id', handlePrototypeBranchUpdate);

app.post('/api/v1/branches/:id/activate', (req, res) => {
  if (!checkPreviewPermission(res, ['settings:update', 'settings:*'], 'Missing settings:update permission')) {
    return;
  }
  const branch = branches.find((b) => b.id === req.params.id);
  if (!branch) return sendError(res, 404, 'NOT_FOUND', 'Branch not found');
  branch.isActive = true;
  branch.updatedAt = new Date().toISOString();
  logAuditEvent('BRANCH_ACTIVATED', 'branch', branch.id, `Branch ${branch.name} activated`);
  return sendSuccess(res, branch);
});

app.post('/api/v1/branches/:id/deactivate', (req, res) => {
  if (!checkPreviewPermission(res, ['settings:update', 'settings:*'], 'Missing settings:update permission')) {
    return;
  }
  const branch = branches.find((b) => b.id === req.params.id);
  if (!branch) return sendError(res, 404, 'NOT_FOUND', 'Branch not found');
  branch.isActive = false;
  branch.updatedAt = new Date().toISOString();
  logAuditEvent('BRANCH_DEACTIVATED', 'branch', branch.id, `Branch ${branch.name} deactivated`);
  return sendSuccess(res, branch);
});

app.patch('/api/v1/branches/:id/status', (req, res) => {
  if (!checkPreviewPermission(res, ['settings:update', 'settings:*'], 'Missing settings:update permission')) {
    return;
  }
  const branch = branches.find((b) => b.id === req.params.id);
  if (!branch) return sendError(res, 404, 'NOT_FOUND', 'Branch not found');
  if (typeof req.body?.isActive !== 'boolean') {
    return sendError(res, 400, 'BAD_REQUEST', 'Boolean isActive is required');
  }
  branch.isActive = req.body.isActive;
  branch.updatedAt = new Date().toISOString();
  logAuditEvent('BRANCH_STATUS_UPDATED', 'branch', branch.id, `Branch ${branch.name} status changed to ${branch.isActive ? 'ACTIVE' : 'INACTIVE'}`);
  return sendSuccess(res, branch);
});

app.post('/api/v1/branches/:id/toggle-status', (req, res) => {
  if (!checkPreviewPermission(res, ['settings:update', 'settings:*'], 'Missing settings:update permission')) {
    return;
  }
  const branch = branches.find((b) => b.id === req.params.id);
  if (!branch) {
    return sendError(res, 404, 'NOT_FOUND', 'Branch not found');
  }

  branch.isActive = !branch.isActive;
  branch.updatedAt = new Date().toISOString();
  logAuditEvent('BRANCH_STATUS_TOGGLED', 'branch', branch.id, `Branch ${branch.name} status changed to ${branch.isActive ? 'ACTIVE' : 'INACTIVE'}`);

  return sendSuccess(res, branch);
});

// 2. General CRM & Clinic Settings
app.get('/api/v1/settings/general', (_req, res) => {
  if (!checkPreviewPermission(res, ['settings:read', 'settings:update', 'settings:*'], 'Missing settings:read permission')) {
    return;
  }
  return sendSuccess(res, generalSettings);
});

app.put('/api/v1/settings/general', (req, res) => {
  if (!checkPreviewPermission(res, ['settings:update', 'settings:*'], 'Missing settings:update permission')) {
    return;
  }
  Object.assign(generalSettings, req.body);
  logAuditEvent('GENERAL_SETTINGS_UPDATED', 'settings', 'general', 'Updated clinic profile, tax/VAT, and financial formats');
  return sendSuccess(res, generalSettings);
});

// 3. Appointment Slot & Clinical Scheduling Settings
app.get('/api/v1/settings/scheduling', (_req, res) => {
  if (
    !checkPreviewPermission(
      res,
      [
        'settings:read',
        'settings:update',
        'settings:*',
        'appointments:read',
        'appointments:create',
        'appointments:update',
        'appointments:*',
        'call_center:read',
        'call_center:update',
      ],
      'Missing permission to read scheduling settings'
    )
  ) {
    return;
  }
  return sendSuccess(res, schedulingSettings);
});

app.put('/api/v1/settings/scheduling', (req, res) => {
  if (!checkPreviewPermission(res, ['settings:update', 'settings:*'], 'Missing settings:update permission')) {
    return;
  }
  Object.assign(schedulingSettings, req.body);
  logAuditEvent('SCHEDULING_SETTINGS_UPDATED', 'settings', 'scheduling', 'Updated appointment slot duration and clinic buffer rules');
  return sendSuccess(res, schedulingSettings);
});

// 3b. Safe Non-Admin Policy Summary & Live Operational Health
app.get('/api/v1/settings/policy-summary', (_req, res) => {
  return sendSuccess(res, {
    allowDataExport: Boolean(securitySettings.allowDataExport),
    maxDiscountPercentWithoutApproval: Number(securitySettings.maxDiscountPercentWithoutApproval ?? 5),
    staffOwnMaxDiscountPercent: Number(securitySettings.staffOwnMaxDiscountPercent ?? 25),
    staffReferMaxDiscountPercent: Number(securitySettings.staffReferMaxDiscountPercent ?? 10),
    staffOwnMonthlyUsageLimit: Number(securitySettings.staffOwnMonthlyUsageLimit ?? 2),
    staffReferMonthlyUsageLimit: Number(securitySettings.staffReferMonthlyUsageLimit ?? 5),
    maskPatientMobileInCallCenter: Boolean(securitySettings.maskPatientMobileInCallCenter),
    sessionTimeoutMinutes: Number(securitySettings.sessionTimeoutMinutes ?? 60),
  });
});

app.get('/api/v1/settings/system-health', async (_req, res) => {
  if (!checkPreviewPermission(res, ['settings:read', 'settings:update', 'settings:*'], 'Missing settings:read permission')) {
    return;
  }
  const [redisHealth, outboundIp] = await Promise.all([
    checkRedisHealth(),
    getServerOutgoingIp().catch(() => 'Unavailable'),
  ]);

  let smtpMailer: SystemHealthStatus['smtpMailer'] = {
    status: 'not_configured',
    label: 'SMTP NOT CONFIGURED',
    host: emailGatewayConfig.smtpHost || '',
    port: Number(emailGatewayConfig.smtpPort || 465),
  };

  if (emailGatewayConfig.smtpHost && emailGatewayConfig.smtpUser) {
    const probe = await probeTcpPort(emailGatewayConfig.smtpHost, Number(emailGatewayConfig.smtpPort || 465), 2000);
    smtpMailer = {
      status: probe.reachable ? 'reachable' : 'unreachable',
      label: probe.reachable
        ? `PORT ${emailGatewayConfig.smtpPort} REACHABLE (${probe.latencyMs ?? 0}ms)`
        : `UNREACHABLE (${probe.error || 'Timeout'})`,
      host: emailGatewayConfig.smtpHost,
      port: Number(emailGatewayConfig.smtpPort || 465),
    };
  }

  const smsConfigured = Boolean(
    smsGatewayConfig.apiKey &&
      smsGatewayConfig.apiKey.trim().length > 0 &&
      !smsGatewayConfig.apiKey.startsWith('mram_live_sec_') &&
      smsGatewayConfig.isActive
  );

  const health: SystemHealthStatus = {
    checkedAt: new Date().toISOString(),
    mode: 'preview',
    csrfProtection: { status: 'active', label: 'ACTIVE (TOKEN GUARD)' },
    database: {
      status: 'preview_memory',
      label: 'IN-MEMORY PREVIEW STORE',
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
      label: smsConfigured
        ? `CONFIGURED (${smsGatewayConfig.senderId})`
        : smsGatewayConfig.isActive
        ? `SANDBOX KEY (${smsGatewayConfig.senderId})`
        : 'API KEY MISSING / INACTIVE',
      provider: 'msg.mram.com.bd',
      senderId: smsGatewayConfig.senderId || 'SUOXI',
    },
    smtpMailer,
    serverOutboundIp: outboundIp || 'Unavailable',
  };

  return sendSuccess(res, health);
});

// 4. Security & Authentication Settings
app.get('/api/v1/settings/security', (_req, res) => {
  if (!checkPreviewPermission(res, ['settings:read', 'settings:update', 'settings:*'], 'Missing settings:read permission')) {
    return;
  }
  return sendSuccess(res, securitySettings);
});

app.put('/api/v1/settings/security', (req, res) => {
  if (!checkPreviewPermission(res, ['settings:update', 'settings:*'], 'Missing settings:update permission')) {
    return;
  }
  const cleanPatch = { ...(req.body || {}) };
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
  Object.assign(securitySettings, cleanPatch);
  logAuditEvent('SECURITY_SETTINGS_UPDATED', 'settings', 'security', 'Updated 2FA enforcement, session timeout and cashier discount threshold');
  return sendSuccess(res, securitySettings);
});

// 5. Database Backup & Disaster Recovery
app.get('/api/v1/settings/backups', (_req, res) => {
  if (!checkPreviewPermission(res, ['settings:read', 'settings:update', 'settings:*'], 'Missing settings:read permission')) {
    return;
  }
  return sendSuccess(res, backupRecords, { total: backupRecords.length });
});

app.post('/api/v1/settings/backups/create', (req, res) => {
  const actor = checkPreviewPermission(res, ['settings:update', 'settings:*'], 'Missing settings:update permission');
  if (!actor) return;
  const backupType = req.body?.backupType || 'manual';
  const now = new Date();
  const dateStr = now.toISOString().replace(/[-:T.]/g, '').slice(0, 14);
  const id = `bkp-${Date.now()}`;

  const snapshot: PrototypeBackupSnapshot = structuredClone({
    branches,
    staffUsers,
    patients,
    appointments,
    callTasks,
    masterPackages,
    invoices,
    inventoryItems,
    suppliers,
    generalSettings,
    schedulingSettings,
    securitySettings,
    clinicalPresets,
  });
  prototypeSnapshots.set(id, snapshot);

  const approxKb = Math.max(24, Math.round(JSON.stringify(snapshot).length / 1024));
  const newBackup: BackupRecord = {
    id,
    filename: `suoxi_crm_${backupType}_${dateStr}.sql.gz`,
    fileSize: approxKb > 1024 ? `${(approxKb / 1024).toFixed(1)} MB` : `${approxKb} KB`,
    backupType,
    status: 'completed',
    totalRecords: patients.length + appointments.length + invoices.length + staffUsers.length + masterPackages.length + inventoryItems.length,
    tablesIncluded: ['branches', 'users', 'patients', 'appointments', 'invoices', 'inventory_items', 'suppliers', 'treatment_packages', 'clinic_settings'],
    createdAt: now.toISOString(),
    createdBy: `${actor.name} (${actor.role})`,
  };

  backupRecords.unshift(newBackup);
  logAuditEvent('BACKUP_CREATED', 'system', newBackup.id, `Generated ${backupType} database snapshot ${newBackup.filename}`);

  return sendSuccess(res, newBackup, {}, 201);
});

app.get('/api/v1/settings/backups/download/:id', (req, res) => {
  if (!checkPreviewPermission(res, ['settings:read', 'settings:update', 'settings:*'], 'Missing settings:read permission')) {
    return;
  }
  const bkp = backupRecords.find((b) => b.id === req.params.id);
  if (!bkp) return sendError(res, 404, 'NOT_FOUND', 'Backup snapshot not found');

  const lines: string[] = [
    `-- SUOXI Skin Care & Aesthetic Center CRM — SQL Snapshot Dump`,
    `-- Snapshot: ${bkp.filename}`,
    `-- Created At: ${bkp.createdAt}`,
    `-- Generated By: ${bkp.createdBy}`,
    `-- Total Records: ${bkp.totalRecords}`,
    `-- Exported At: ${new Date().toISOString()}`,
    `-- Security: Staff credentials/password hashes are excluded`,
    ``,
    `BEGIN;`,
    ``,
    `-- Branches (${branches.length})`,
    ...branches.map(
      (b) =>
        `INSERT INTO "branches" ("id", "name", "name_bn", "code", "address", "city", "phone", "email", "is_active") VALUES (${sqlLiteral(b.id)}, ${sqlLiteral(b.name)}, ${sqlLiteral(b.nameBn)}, ${sqlLiteral(b.code)}, ${sqlLiteral(b.address)}, ${sqlLiteral(b.city)}, ${sqlLiteral(b.phone)}, ${sqlLiteral(b.email ?? null)}, ${sqlLiteral(b.isActive)}) ON CONFLICT DO NOTHING;`
    ),
    ``,
    `-- Staff Users (${staffUsers.length})`,
    ...staffUsers.map(
      (u) =>
        `INSERT INTO "users" ("id", "employee_id", "name", "email", "role", "phone", "branch_id", "branch_name", "bmdc_reg_no", "status") VALUES (${sqlLiteral(u.id)}, ${sqlLiteral(u.employeeId ?? null)}, ${sqlLiteral(u.name)}, ${sqlLiteral(u.email)}, ${sqlLiteral(u.role)}, ${sqlLiteral(u.phone)}, ${sqlLiteral(u.branchId)}, ${sqlLiteral(u.branchName)}, ${sqlLiteral(u.bmdcRegNo ?? null)}, ${sqlLiteral(u.status)}) ON CONFLICT DO NOTHING;`
    ),
    ``,
    `-- Patients (${patients.length})`,
    ...patients.map(
      (p) =>
        `INSERT INTO "patients" ("id", "patient_id_code", "name", "phone", "gender", "age", "branch_id", "branch_name") VALUES (${sqlLiteral(p.id)}, ${sqlLiteral(p.patientIdCode)}, ${sqlLiteral(p.name)}, ${sqlLiteral(p.phone)}, ${sqlLiteral(p.gender)}, ${sqlLiteral(p.age ?? null)}, ${sqlLiteral(p.branchId)}, ${sqlLiteral(branches.find((b) => b.id === p.branchId)?.name ?? null)}) ON CONFLICT DO NOTHING;`
    ),
    ``,
    `-- Appointments (${appointments.length})`,
    ...appointments.map(
      (a) =>
        `INSERT INTO "appointments" ("id", "patient_id", "patient_name", "doctor_id", "doctor_name", "branch_id", "service_name", "appointment_date", "appointment_time", "status") VALUES (${sqlLiteral(a.id)}, ${sqlLiteral(a.patientId)}, ${sqlLiteral(a.patientName)}, ${sqlLiteral(a.doctorId)}, ${sqlLiteral(a.doctorName)}, ${sqlLiteral(a.branchId)}, ${sqlLiteral(a.serviceName)}, ${sqlLiteral(a.appointmentDate)}, ${sqlLiteral(a.appointmentTime)}, ${sqlLiteral(a.status)}) ON CONFLICT DO NOTHING;`
    ),
    ``,
    `-- Invoices (${invoices.length})`,
    ...invoices.map(
      (inv) =>
        `INSERT INTO "invoices" ("id", "invoice_number", "patient_id", "patient_name", "branch_id", "subtotal_bdt", "discount_bdt", "vat_amount_bdt", "total_amount_bdt", "paid_amount_bdt", "due_amount_bdt", "status") VALUES (${sqlLiteral(inv.id)}, ${sqlLiteral(inv.invoiceNumber)}, ${sqlLiteral(inv.patientId)}, ${sqlLiteral(inv.patientName)}, ${sqlLiteral(inv.branchId)}, ${sqlLiteral(inv.subtotalBDT)}, ${sqlLiteral(inv.discountBDT)}, ${sqlLiteral(inv.vatAmountBDT)}, ${sqlLiteral(inv.totalAmountBDT)}, ${sqlLiteral(inv.paidAmountBDT)}, ${sqlLiteral(inv.dueAmountBDT)}, ${sqlLiteral(inv.status)}) ON CONFLICT DO NOTHING;`
    ),
    ``,
    `-- Inventory Items (${inventoryItems.length})`,
    ...inventoryItems.map(
      (item) =>
        `INSERT INTO "inventory_items" ("id", "name", "category", "brand", "product_type", "current_stock", "unit", "unit_cost_bdt", "selling_price_bdt", "branch_id", "status") VALUES (${sqlLiteral(item.id)}, ${sqlLiteral(item.name)}, ${sqlLiteral(item.category)}, ${sqlLiteral(item.brand)}, ${sqlLiteral(item.productType)}, ${sqlLiteral(item.currentStock)}, ${sqlLiteral(item.unit)}, ${sqlLiteral(item.unitCostBDT)}, ${sqlLiteral(item.sellingPriceBDT)}, ${sqlLiteral(item.branchId)}, ${sqlLiteral(item.status)}) ON CONFLICT DO NOTHING;`
    ),
    ``,
    `-- Clinic Settings`,
    `INSERT INTO "clinic_settings" ("setting_key", "value") VALUES ('general', ${sqlLiteral(generalSettings, true)}) ON CONFLICT DO NOTHING;`,
    `INSERT INTO "clinic_settings" ("setting_key", "value") VALUES ('scheduling', ${sqlLiteral(schedulingSettings, true)}) ON CONFLICT DO NOTHING;`,
    `INSERT INTO "clinic_settings" ("setting_key", "value") VALUES ('security', ${sqlLiteral(securitySettings, true)}) ON CONFLICT DO NOTHING;`,
    ``,
    `COMMIT;`,
    ``,
  ];

  const cleanFile = bkp.filename.replace(/\.gz$/i, '').replace(/\.sql$/i, '') + '.sql';
  res.setHeader('Content-Type', 'application/sql; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${cleanFile}"`);
  return res.send(lines.join('\n'));
});

app.post('/api/v1/settings/backups/restore/:id', (req, res) => {
  if (!checkPreviewPermission(res, ['settings:update', 'settings:*'], 'Missing settings:update permission')) {
    return;
  }
  const bkp = backupRecords.find((b) => b.id === req.params.id);
  if (!bkp) return sendError(res, 404, 'NOT_FOUND', 'Backup snapshot not found');

  const snap = prototypeSnapshots.get(bkp.id);
  if (snap) {
    branches.splice(0, branches.length, ...structuredClone(snap.branches));
    staffUsers.splice(0, staffUsers.length, ...structuredClone(snap.staffUsers));
    if ((process.env.NODE_ENV !== 'production' || isHostedFallbackWithoutDb()) && !isPostgresConfigured()) {
      for (const restoredUser of staffUsers) {
        if (!previewStaffPasswords.has(restoredUser.id)) {
          previewStaffPasswords.set(restoredUser.id, '123456');
        }
        if (!previewPasswordChangedAt.has(restoredUser.id)) {
          previewPasswordChangedAt.set(restoredUser.id, Date.now());
        }
        previewMustChangePassword.set(restoredUser.id, false);
      }
    }
    patients.splice(0, patients.length, ...structuredClone(snap.patients));
    appointments.splice(0, appointments.length, ...structuredClone(snap.appointments));
    callTasks.splice(0, callTasks.length, ...structuredClone(snap.callTasks));
    masterPackages.splice(0, masterPackages.length, ...structuredClone(snap.masterPackages));
    invoices.splice(0, invoices.length, ...structuredClone(snap.invoices));
    inventoryItems.splice(0, inventoryItems.length, ...structuredClone(snap.inventoryItems));
    suppliers.splice(0, suppliers.length, ...structuredClone(snap.suppliers));
    Object.assign(generalSettings, structuredClone(snap.generalSettings));
    Object.assign(schedulingSettings, structuredClone(snap.schedulingSettings));
    Object.assign(securitySettings, structuredClone(snap.securitySettings));
    clinicalPresets = structuredClone(snap.clinicalPresets);
  }

  logAuditEvent(
    'BACKUP_RESTORED',
    'system',
    bkp.id,
    snap
      ? `Restored live state from snapshot ${bkp.filename} (${bkp.totalRecords} records)`
      : `Recorded restore verification for archived snapshot ${bkp.filename}`
  );

  return sendSuccess(res, {
    success: true,
    message: snap
      ? `Live application state successfully restored from snapshot ${bkp.filename}.`
      : `Restore audit recorded for historical archive ${bkp.filename} (create a live snapshot first for in-memory rollback).`,
    recordsRestored: bkp.totalRecords,
    restoredAt: new Date().toISOString(),
  });
});

// 6. Live Active Sessions
app.get('/api/v1/settings/sessions', (_req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['settings:read', 'settings:update', 'settings:*', 'users:security', 'users:roles', 'users:*'],
      'Missing settings:read permission'
    )
  ) {
    return;
  }
  return sendSuccess(res, activeSessions, { total: activeSessions.length });
});

app.post('/api/v1/settings/sessions/revoke/:id', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['settings:update', 'settings:*', 'users:security', 'users:*'],
      'Missing settings:update permission'
    )
  ) {
    return;
  }
  const idx = activeSessions.findIndex((s) => s.id === req.params.id);
  if (idx === -1) return sendError(res, 404, 'NOT_FOUND', 'Session not found');

  const revoked = activeSessions.splice(idx, 1)[0];
  logAuditEvent('SESSION_REVOKED', 'security', revoked.userId, `Revoked active login session on ${revoked.deviceInfo} (${revoked.ipAddress})`);

  return sendSuccess(res, { success: true, message: `Session revoked for ${revoked.userName}` });
});

app.post('/api/v1/settings/sessions/revoke-all', (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['settings:update', 'settings:*', 'users:security', 'users:*'],
    'Missing settings:update permission'
  );
  if (!actor) return;
  // Keep only current session
  const current = activeSessions.find((s) => s.isCurrentSession) || activeSessions[0];
  const count = activeSessions.length - 1;
  activeSessions = [current];

  logAuditEvent('ALL_SESSIONS_REVOKED', 'security', actor.id, `Revoked ${count} other active terminal sessions across all branches`);

  return sendSuccess(res, { success: true, message: `Terminated ${count} concurrent sessions across all terminals` });
});

// -------------------------------------------------------------
// Endpoints: 300+ Staff Employee Directory & Manager Discount OTP (Preview/File Fallback)
// -------------------------------------------------------------

app.get('/api/v1/staff-directory', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['users:read', 'users:create', 'users:update', 'users:roles', 'users:*'],
      'Missing permission to read staff employee directory'
    )
  ) {
    return;
  }

  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
  const status = typeof req.query.status === 'string' ? req.query.status.trim().toLowerCase() : '';

  const list = staffEmployeeDirectory
    .filter((emp) => {
      if ((status === 'active' || status === 'inactive') && emp.status !== status) return false;
      if (!search) return true;
      return (
        emp.employeeId.toLowerCase().includes(search) ||
        emp.fullName.toLowerCase().includes(search) ||
        (emp.department && emp.department.toLowerCase().includes(search)) ||
        (emp.designation && emp.designation.toLowerCase().includes(search)) ||
        (emp.phone && emp.phone.toLowerCase().includes(search)) ||
        (emp.branchName && emp.branchName.toLowerCase().includes(search))
      );
    })
    .map((emp) => ({
      ...emp,
      ownUsedThisMonth: countMonthlyStaffUsage(emp.employeeId, 'staff_own'),
      referUsedThisMonth: countMonthlyStaffUsage(emp.employeeId, 'staff_refer'),
    }));

  return sendSuccess(res, list);
});

app.post('/api/v1/staff-directory', (req, res) => {
  const actor = checkPreviewPermission(res, ['users:update', 'users:create', 'users:*'], 'Missing users:update permission');
  if (!actor) return;

  const schema = z.object({
    employeeId: z.string().trim().min(1).max(64),
    fullName: z.string().trim().min(1).max(160),
    department: z.string().trim().max(120).optional(),
    designation: z.string().trim().max(120).optional(),
    phone: z.string().trim().max(40).optional(),
    branchName: z.string().trim().max(120).optional(),
    status: z.enum(['active', 'inactive']).default('active'),
    notes: z.string().trim().max(500).optional(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid employee directory entry', parsed.error.format());
  }

  const cleanId = parsed.data.employeeId.trim().toUpperCase();
  const now = new Date().toISOString();
  const existingIdx = staffEmployeeDirectory.findIndex((e) => e.employeeId.trim().toUpperCase() === cleanId);

  let saved: StaffDirectoryEmployee;
  if (existingIdx !== -1) {
    saved = {
      ...staffEmployeeDirectory[existingIdx],
      employeeId: cleanId,
      fullName: parsed.data.fullName.trim(),
      department: parsed.data.department || undefined,
      designation: parsed.data.designation || undefined,
      phone: parsed.data.phone || undefined,
      branchName: parsed.data.branchName || undefined,
      status: parsed.data.status,
      notes: parsed.data.notes || undefined,
      updatedAt: now,
    };
    staffEmployeeDirectory[existingIdx] = saved;
  } else {
    saved = {
      id: `stdir-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      employeeId: cleanId,
      fullName: parsed.data.fullName.trim(),
      department: parsed.data.department || undefined,
      designation: parsed.data.designation || undefined,
      phone: parsed.data.phone || undefined,
      branchName: parsed.data.branchName || undefined,
      status: parsed.data.status,
      notes: parsed.data.notes || undefined,
      createdAt: now,
      updatedAt: now,
    };
    staffEmployeeDirectory.unshift(saved);
  }

  saveStaffDirectoryToDisk();
  logAuditEvent(
    'STAFF_DIRECTORY_UPSERT',
    'staff_directory',
    saved.id,
    `${existingIdx !== -1 ? 'Updated' : 'Added'} directory employee ${saved.employeeId} (${saved.fullName})`
  );

  return sendSuccess(res, {
    ...saved,
    ownUsedThisMonth: countMonthlyStaffUsage(saved.employeeId, 'staff_own'),
    referUsedThisMonth: countMonthlyStaffUsage(saved.employeeId, 'staff_refer'),
  }, {}, 201);
});

app.post('/api/v1/staff-directory/bulk-import', (req, res) => {
  const actor = checkPreviewPermission(res, ['users:update', 'users:create', 'users:*'], 'Missing users:update permission');
  if (!actor) return;

  const rowSchema = z.object({
    employeeId: z.string().trim().min(1).max(64),
    fullName: z.string().trim().min(1).max(160),
    department: z.string().trim().max(120).optional(),
    designation: z.string().trim().max(120).optional(),
    phone: z.string().trim().max(40).optional(),
    branchName: z.string().trim().max(120).optional(),
    status: z.enum(['active', 'inactive']).optional(),
    notes: z.string().trim().max(500).optional(),
  });
  const schema = z.object({
    rows: z.array(rowSchema).min(1).max(2000),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid employee bulk import payload', parsed.error.format());
  }

  const deduped = new Map<string, z.infer<typeof rowSchema>>();
  let skipped = 0;
  for (const row of parsed.data.rows) {
    const cleanId = row.employeeId.trim().toUpperCase();
    const cleanName = row.fullName.trim();
    if (!cleanId || !cleanName) {
      skipped++;
      continue;
    }
    deduped.set(cleanId, { ...row, employeeId: cleanId, fullName: cleanName });
  }

  let inserted = 0;
  let updated = 0;
  const now = new Date().toISOString();

  for (const row of deduped.values()) {
    const idx = staffEmployeeDirectory.findIndex((e) => e.employeeId.trim().toUpperCase() === row.employeeId);
    if (idx !== -1) {
      staffEmployeeDirectory[idx] = {
        ...staffEmployeeDirectory[idx],
        employeeId: row.employeeId,
        fullName: row.fullName,
        department: row.department || undefined,
        designation: row.designation || undefined,
        phone: row.phone || undefined,
        branchName: row.branchName || undefined,
        status: row.status === 'inactive' ? 'inactive' : 'active',
        notes: row.notes || undefined,
        updatedAt: now,
      };
      updated++;
    } else {
      staffEmployeeDirectory.push({
        id: `stdir-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        employeeId: row.employeeId,
        fullName: row.fullName,
        department: row.department || undefined,
        designation: row.designation || undefined,
        phone: row.phone || undefined,
        branchName: row.branchName || undefined,
        status: row.status === 'inactive' ? 'inactive' : 'active',
        notes: row.notes || undefined,
        createdAt: now,
        updatedAt: now,
      });
      inserted++;
    }
  }

  saveStaffDirectoryToDisk();
  logAuditEvent(
    'STAFF_DIRECTORY_BULK_IMPORT',
    'staff_directory',
    'bulk',
    `Bulk imported employee directory: ${inserted} inserted, ${updated} updated, ${skipped} skipped`
  );

  return sendSuccess(res, {
    totalProcessed: deduped.size,
    inserted,
    updated,
    skipped,
  });
});

app.patch('/api/v1/staff-directory/:id/status', (req, res) => {
  const actor = checkPreviewPermission(res, ['users:update', 'users:*'], 'Missing users:update permission');
  if (!actor) return;

  const schema = z.object({ status: z.enum(['active', 'inactive']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Status must be active or inactive');
  }

  const idx = staffEmployeeDirectory.findIndex((e) => e.id === req.params.id);
  if (idx === -1) {
    return sendError(res, 404, 'NOT_FOUND', 'Employee directory record not found');
  }

  staffEmployeeDirectory[idx] = {
    ...staffEmployeeDirectory[idx],
    status: parsed.data.status,
    updatedAt: new Date().toISOString(),
  };
  saveStaffDirectoryToDisk();

  logAuditEvent(
    'STAFF_DIRECTORY_STATUS_CHANGED',
    'staff_directory',
    staffEmployeeDirectory[idx].id,
    `Set employee ${staffEmployeeDirectory[idx].employeeId} status to ${parsed.data.status}`
  );

  return sendSuccess(res, staffEmployeeDirectory[idx]);
});

app.delete('/api/v1/staff-directory/:id', (req, res) => {
  const actor = checkPreviewPermission(res, ['users:update', 'users:*'], 'Missing users:update permission');
  if (!actor) return;

  const idx = staffEmployeeDirectory.findIndex((e) => e.id === req.params.id);
  if (idx === -1) {
    return sendError(res, 404, 'NOT_FOUND', 'Employee directory record not found');
  }

  const removed = staffEmployeeDirectory.splice(idx, 1)[0];
  saveStaffDirectoryToDisk();
  logAuditEvent(
    'STAFF_DIRECTORY_DELETED',
    'staff_directory',
    removed.id,
    `Removed employee ${removed.employeeId} (${removed.fullName}) from discount directory`
  );

  return sendSuccess(res, { id: removed.id, deleted: true });
});

app.get('/api/v1/staff-directory/verify', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['billing:create', 'billing:read', 'payments:create', 'billing:*', 'invoices:*'],
      'Missing billing permission'
    )
  ) {
    return;
  }

  const employeeId = typeof req.query.employeeId === 'string' ? req.query.employeeId.trim() : '';
  const rawCategory = typeof req.query.discountCategory === 'string' ? req.query.discountCategory.trim() : 'staff_own';
  const discountCategory = rawCategory === 'staff_refer' ? 'staff_refer' : 'staff_own';

  const result = verifyPreviewStaffEmployee(employeeId, discountCategory);
  if (!result.ok) {
    return sendError(res, result.statusCode, result.code, result.message);
  }
  return sendSuccess(res, result.data);
});

app.get('/api/v1/billing/discount-approvers', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['billing:create', 'payments:create', 'billing:*', 'invoices:*'],
      'Missing billing permission'
    )
  ) {
    return;
  }

  const preferredBranchId = typeof req.query.branchId === 'string' ? req.query.branchId : undefined;
  const list = staffUsers
    .filter((u) => u.status === 'active' && canPreviewUserApproveDiscount(u))
    .map((u) => {
      const phoneCheck = normalizeBdSmsPhone(u.phone || '');
      return {
        id: u.id,
        name: u.name,
        role: u.role,
        branchId: u.branchId || '',
        branchName: u.branchName || '',
        maskedPhone: phoneCheck.valid ? maskPhoneNumber(phoneCheck.normalizedPhone) : 'No phone configured',
        hasPhone: phoneCheck.valid,
      };
    });

  if (preferredBranchId) {
    list.sort((a, b) => (a.branchId === preferredBranchId ? 0 : 1) - (b.branchId === preferredBranchId ? 0 : 1));
  }

  return sendSuccess(res, list);
});

app.post('/api/v1/billing/discount-otp/request', (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['billing:create', 'payments:create', 'billing:*', 'invoices:*'],
    'Missing billing permission'
  );
  if (!actor) return;

  const schema = z.object({
    approverUserId: z.string().min(1),
    discountPercent: z.number().min(0).max(100),
    discountBDT: z.number().min(0),
    patientName: z.string().max(120).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid discount OTP request', parsed.error.format());
  }

  const approver = staffUsers.find((u) => u.id === parsed.data.approverUserId && u.status === 'active');
  if (!approver) {
    return sendError(res, 404, 'APPROVER_NOT_FOUND', 'Selected Manager / Approver account was not found or is inactive.');
  }
  if (!canPreviewUserApproveDiscount(approver)) {
    return sendError(res, 403, 'FORBIDDEN', 'Selected staff member does not have Manager Discount Approval authority.');
  }

  const phoneCheck = normalizeBdSmsPhone(approver.phone || '');
  const masked = phoneCheck.valid ? maskPhoneNumber(phoneCheck.normalizedPhone) : approver.phone || 'Manager Phone';

  const otpCode = String(crypto.randomInt(100000, 999999));
  const challengeId = `dotp-${Date.now()}-${crypto.randomBytes(8).toString('hex')}`;
  const otpHash = crypto.createHash('sha256').update(otpCode).digest('hex');

  previewDiscountOtpChallenges.set(challengeId, {
    challengeId,
    requestedByUserId: actor.id,
    approverUserId: approver.id,
    approverName: approver.name,
    approverRole: approver.role,
    authorizedDiscountPercent: Number(parsed.data.discountPercent.toFixed(2)),
    authorizedDiscountBDT: Number(parsed.data.discountBDT.toFixed(2)),
    otpHash,
    attempts: 0,
    expiresAt: Date.now() + 5 * 60_000,
  });

  logAuditEvent(
    'DISCOUNT_OTP_REQUESTED',
    'billing',
    challengeId,
    `Requested ${parsed.data.discountPercent.toFixed(1)}% (BDT ${Math.round(parsed.data.discountBDT)}) discount OTP from ${approver.name}`
  );

  return sendSuccess(res, {
    challengeId,
    approverId: approver.id,
    approverName: approver.name,
    maskedPhone: masked,
    expiresInMinutes: 5,
    smsDispatched: false,
    previewOtp: otpCode,
  });
});

app.post('/api/v1/billing/discount-otp/verify', (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['billing:create', 'payments:create', 'billing:*', 'invoices:*'],
    'Missing billing permission'
  );
  if (!actor) return;

  const schema = z.object({
    challengeId: z.string().min(1),
    otpCode: z.string().trim().min(4).max(10),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Challenge ID and 6-digit OTP code are required');
  }

  const ch = previewDiscountOtpChallenges.get(parsed.data.challengeId);
  if (!ch || ch.expiresAt <= Date.now()) {
    if (ch) previewDiscountOtpChallenges.delete(parsed.data.challengeId);
    return sendError(res, 401, 'OTP_EXPIRED', 'Discount OTP expired or invalid. Please request a new OTP.');
  }
  if (ch.requestedByUserId !== actor.id) {
    return sendError(res, 403, 'FORBIDDEN', 'This discount OTP challenge belongs to a different cashier session.');
  }
  if (ch.attempts >= 5) {
    previewDiscountOtpChallenges.delete(parsed.data.challengeId);
    return sendError(res, 429, 'TOO_MANY_REQUESTS', 'Too many incorrect OTP attempts. Please request a fresh Manager OTP.');
  }

  const suppliedHash = crypto.createHash('sha256').update(parsed.data.otpCode.trim()).digest('hex');
  const bufA = Buffer.from(suppliedHash, 'utf8');
  const bufB = Buffer.from(ch.otpHash, 'utf8');
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    ch.attempts += 1;
    const remaining = Math.max(0, 5 - ch.attempts);
    if (remaining === 0) previewDiscountOtpChallenges.delete(parsed.data.challengeId);
    return sendError(
      res,
      remaining > 0 ? 401 : 429,
      remaining > 0 ? 'INVALID_OTP' : 'TOO_MANY_REQUESTS',
      remaining > 0
        ? `Incorrect 6-digit Manager OTP (${remaining} attempt${remaining === 1 ? '' : 's'} remaining).`
        : 'Too many incorrect OTP attempts. Please request a fresh Manager OTP.'
    );
  }

  previewDiscountOtpChallenges.delete(parsed.data.challengeId);
  const approvalToken = `dauth-${crypto.randomBytes(16).toString('hex')}`;
  const expiresAtMs = Date.now() + 10 * 60_000;
  previewDiscountApprovalTokens.set(approvalToken, {
    approvalToken,
    requestedByUserId: actor.id,
    approverUserId: ch.approverUserId,
    approverName: ch.approverName,
    approverRole: ch.approverRole,
    authorizedDiscountPercent: ch.authorizedDiscountPercent,
    authorizedDiscountBDT: ch.authorizedDiscountBDT,
    expiresAt: expiresAtMs,
  });

  logAuditEvent(
    'DISCOUNT_OTP_VERIFIED',
    'billing',
    approvalToken,
    `Manager OTP verified by ${ch.approverName} for up to ${ch.authorizedDiscountPercent}% (BDT ${ch.authorizedDiscountBDT})`
  );

  return sendSuccess(res, {
    approved: true,
    approvalToken,
    approverId: ch.approverUserId,
    approverName: ch.approverName,
    authorizedDiscountPercent: ch.authorizedDiscountPercent,
    authorizedDiscountBDT: ch.authorizedDiscountBDT,
    expiresAt: new Date(expiresAtMs).toISOString(),
  });
});

// -------------------------------------------------------------
// Endpoints: Patient Prepaid Advance Wallet (Preview/File Fallback)
// -------------------------------------------------------------

app.get('/api/v1/patients/:id/advance-wallet', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['invoices:read', 'billing:read', 'billing:create', 'patients:read', 'billing:*', 'invoices:*'],
      'Missing billing or patient read permission'
    )
  ) {
    return;
  }
  const summary = derivePreviewPatientWallet(String(req.params.id));
  return sendSuccess(res, summary);
});

app.post('/api/v1/patients/:id/advance-wallet/deposit', checkIdempotency, (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['billing:create', 'payments:create', 'billing:*', 'invoices:*'],
    'Missing billing:create permission'
  );
  if (!actor) return;

  const schema = z.object({
    amountBDT: z.number().positive('Advance deposit amount must be greater than zero'),
    method: z.enum(['cash', 'bangla_qr', 'card', 'bkash', 'nagad', 'bank_transfer']),
    branchId: z.string().optional(),
    transactionRef: z.string().optional(),
    notes: z.string().max(400).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid advance deposit payload', parsed.error.format());
  }

  const pt = resolvePatientRecord(String(req.params.id));
  if (!pt) {
    return sendError(res, 404, 'NOT_FOUND', 'Patient not found');
  }

  const branch = resolvePrototypeBranch(parsed.data.branchId || pt.branchId || actor.branchId);
  const current = derivePreviewPatientWallet(pt.id);
  const amt = Number(Number(parsed.data.amountBDT).toFixed(2));
  const nextBalance = Number((current.balanceBDT + amt).toFixed(2));
  const receiptNumber = `ADV-2026-${(advanceWalletTransactions.length + 1).toString().padStart(4, '0')}`;

  const tx: AdvanceWalletTransaction = {
    id: `adv-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    patientId: pt.id,
    patientName: pt.name,
    patientPhone: pt.phone,
    branchId: branch.id,
    branchName: branch.name,
    type: 'deposit',
    amountBDT: amt,
    balanceAfterBDT: nextBalance,
    method: parsed.data.method,
    receiptNumber,
    transactionRef:
      parsed.data.transactionRef || `${parsed.data.method.toUpperCase()}-${Math.floor(1000 + Math.random() * 9000)}`,
    notes: parsed.data.notes?.trim() || 'Patient Prepaid Advance Deposit',
    createdAt: new Date().toISOString(),
    createdBy: actor.name,
  };

  advanceWalletTransactions.unshift(tx);
  saveAdvanceWalletToDisk();

  logAuditEvent(
    'ADVANCE_WALLET_DEPOSIT',
    'patient_advance_wallet',
    pt.id,
    `Collected ৳ ${amt.toLocaleString()} advance deposit via ${parsed.data.method} (${receiptNumber}) for ${pt.name}. New Advance Balance: ৳ ${nextBalance.toLocaleString()}`
  );

  const wallet = derivePreviewPatientWallet(pt.id);
  const idempotencyKey = req.headers['idempotency-key'] as string;
  saveIdempotency(idempotencyKey, 201, { data: { wallet, transaction: tx } });

  return sendSuccess(res, { wallet, transaction: tx }, {}, 201);
});

app.get('/api/v1/advance-wallet/transactions', (req, res) => {
  if (
    !checkPreviewPermission(
      res,
      ['invoices:read', 'billing:read', 'billing:create', 'reports:read', 'billing:*', 'invoices:*'],
      'Missing permission to read advance wallet ledger'
    )
  ) {
    return;
  }
  const branchId = typeof req.query.branchId === 'string' ? req.query.branchId : undefined;
  const patientId = typeof req.query.patientId === 'string' ? req.query.patientId : undefined;
  let list = [...advanceWalletTransactions];
  if (branchId && branchId !== 'all') {
    list = list.filter((t) => t.branchId === branchId);
  }
  if (patientId) {
    list = list.filter((t) => t.patientId === patientId);
  }
  list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return sendSuccess(res, list);
});

// -------------------------------------------------------------
// Endpoints: Assistant Evaluations (Preview / Prototype Store)
// -------------------------------------------------------------
const ASSISTANT_EVAL_STORAGE_FILE = path.resolve(process.cwd(), 'storage', 'assistant_evaluations.json');

const initialAssistantEvaluations: AssistantEvaluation[] = [
  {
    id: 'ev-seed-1',
    evaluationCode: 'AEV-2026-1001',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    doctorId: 'usr-101',
    doctorName: 'Dr. Nusrat Jahan',
    doctorNameBn: 'ডাঃ নুসরাত জাহান',
    assistantId: 'usr-105',
    assistantName: 'Rina Begum',
    assistantNameBn: 'রিনা বেগম',
    assistantDesignation: 'Lead Aesthetic & Laser Therapist',
    patientId: 'pt-1',
    patientCode: 'SX-2026-0841',
    patientName: 'Taslima Akter',
    consultationId: 'cons-1',
    treatmentName: 'HydraFacial MD with GlySal Peel',
    evaluationDate: '2026-12-12',
    scores: {
      punctuality_preparation: 5,
      hygiene_uniform: 5,
      behavior_doctor: 9,
      behavior_patient: 10,
      following_instructions: 9,
      procedure_assistance: 10,
      equipment_preparation: 5,
      sterilization_infection_control: 10,
      speed_accuracy: 5,
      responsibility_focus: 5,
      patient_safety_privacy: 5,
      teamwork_colleagues: 5,
      willingness_to_learn: 5,
      room_organization: 5,
      problem_solving: 4,
    },
    totalObtained: 97,
    applicableMax: 100,
    percentageScore: 97.0,
    comments: 'রোগীর সাথে ব্যবহার অত্যন্ত প্রশংসনীয় ছিল। যন্ত্রপাতি ও ট্রে সময়মতো প্রস্তুত ছিল।',
    hasCriticalIncident: false,
    incidentEscalatedToAdmin: false,
    createdAt: '2026-12-12T12:15:00Z',
    updatedAt: '2026-12-12T12:15:00Z',
  },
  {
    id: 'ev-seed-2',
    evaluationCode: 'AEV-2026-1002',
    branchId: 'br-shantinagar',
    branchName: 'Shantinagar',
    doctorId: 'usr-101',
    doctorName: 'Dr. Nusrat Jahan',
    doctorNameBn: 'ডাঃ নুসরাত জাহান',
    assistantId: 'usr-105',
    assistantName: 'Rina Begum',
    assistantNameBn: 'রিনা বেগম',
    assistantDesignation: 'Lead Aesthetic & Laser Therapist',
    patientId: 'pat-1',
    patientCode: 'SKC-000088',
    patientName: 'Sumaiya Rahman',
    treatmentName: 'Q-Switched Nd:YAG Laser Toning',
    evaluationDate: '2026-12-13',
    scores: {
      punctuality_preparation: 4,
      hygiene_uniform: 5,
      behavior_doctor: 9,
      behavior_patient: 9,
      following_instructions: 9,
      procedure_assistance: 9,
      equipment_preparation: 4,
      sterilization_infection_control: 9,
      speed_accuracy: 4,
      responsibility_focus: 5,
      patient_safety_privacy: 5,
      teamwork_colleagues: 5,
      willingness_to_learn: 5,
      room_organization: 4,
      problem_solving: 5,
    },
    totalObtained: 91,
    applicableMax: 100,
    percentageScore: 91.0,
    comments: 'প্রসিডিউরে চমৎকার ও দ্রুত সহযোগিতা করেছে।',
    hasCriticalIncident: false,
    incidentEscalatedToAdmin: false,
    createdAt: '2026-12-13T16:30:00Z',
    updatedAt: '2026-12-13T16:30:00Z',
  },
  {
    id: 'ev-seed-3',
    evaluationCode: 'AEV-2026-1003',
    branchId: 'br-gulshan',
    branchName: 'Gulshan Aesthetic Lounge',
    doctorId: 'usr-102',
    doctorName: 'Dr. Farhana Khan',
    doctorNameBn: 'ডাঃ ফারহানা খান',
    assistantId: 'usr-110',
    assistantName: 'Nasreen Sultana',
    assistantNameBn: 'নাসরিন সুলতানা',
    assistantDesignation: 'Senior Skin & Laser Therapist',
    patientId: 'pt-2',
    patientCode: 'SX-2026-0842',
    patientName: 'Md. Farhan Chowdhury',
    treatmentName: 'Carbon Laser Peel (Hollywood Peel)',
    evaluationDate: '2026-12-14',
    scores: {
      punctuality_preparation: 4,
      hygiene_uniform: 5,
      behavior_doctor: 8,
      behavior_patient: 9,
      following_instructions: 8,
      procedure_assistance: 8,
      equipment_preparation: 4,
      sterilization_infection_control: 6,
      speed_accuracy: 4,
      responsibility_focus: 4,
      patient_safety_privacy: 5,
      teamwork_colleagues: 4,
      willingness_to_learn: 5,
      room_organization: 4,
      problem_solving: 4,
    },
    totalObtained: 82,
    applicableMax: 100,
    percentageScore: 82.0,
    comments: 'জীবাণুমুক্তকরণ (Sterilization) প্রোটোকল আরও সতর্কভাবে মানতে হবে।',
    hasCriticalIncident: true,
    incidentCategory: 'hygiene_breach',
    incidentSeverity: 'moderate',
    criticalIncidentReport: 'ট্রিটমেন্ট শুরুর আগে লেজার গগলস স্যানিটাইজ করতে দেরি হয়েছিল; সাথে সাথে স্যানিটাইজ করানো হয়েছে।',
    incidentEscalatedToAdmin: true,
    incidentStatus: 'open',
    createdAt: '2026-12-14T15:40:00Z',
    updatedAt: '2026-12-14T15:40:00Z',
  },
];

function loadAssistantEvaluationsFromDisk(): AssistantEvaluation[] {
  try {
    if (fs.existsSync(ASSISTANT_EVAL_STORAGE_FILE)) {
      const raw = fs.readFileSync(ASSISTANT_EVAL_STORAGE_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (err) {
    console.error('Failed to read assistant evaluations file:', err);
  }
  return [...initialAssistantEvaluations];
}

const assistantEvaluations: AssistantEvaluation[] = loadAssistantEvaluationsFromDisk();

function saveAssistantEvaluationsToDisk(): void {
  try {
    const dir = path.dirname(ASSISTANT_EVAL_STORAGE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(ASSISTANT_EVAL_STORAGE_FILE, JSON.stringify(assistantEvaluations, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to write assistant evaluations file:', err);
  }
}

app.get('/api/v1/assistant-evaluations', (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['evaluations:read', 'evaluations:create', 'evaluations:manage', 'evaluations:own', 'evaluations:*'],
    'Missing evaluation view permission'
  );
  if (!actor) return;

  const granted = getActorPermissions(actor);
  const hasFullRead =
    hasPermissionCode(granted, 'evaluations:read') ||
    hasPermissionCode(granted, 'evaluations:manage') ||
    hasPermissionCode(granted, 'evaluations:*');
  const hasCreateOnly = hasPermissionCode(granted, 'evaluations:create');
  const canSeeAll = hasFullRead || hasCreateOnly;

  const { branchId, assistantId, doctorId, patientId, fromDate, toDate, onlyCritical, search } =
    req.query as Record<string, string>;

  let list = [...assistantEvaluations];
  if (!canSeeAll) {
    list = list.filter((e) => e.assistantId === actor.id);
  } else {
    if (branchId && branchId !== 'all') list = list.filter((e) => e.branchId === branchId);
    if (assistantId) list = list.filter((e) => e.assistantId === assistantId);
    if (doctorId) list = list.filter((e) => e.doctorId === doctorId);
    if (patientId) list = list.filter((e) => e.patientId === patientId);
  }

  if (fromDate) list = list.filter((e) => e.evaluationDate >= fromDate);
  if (toDate) list = list.filter((e) => e.evaluationDate <= toDate);
  if (onlyCritical === 'true') list = list.filter((e) => e.hasCriticalIncident);
  if (search && search.trim()) {
    const q = search.trim().toLowerCase();
    list = list.filter(
      (e) =>
        e.assistantName.toLowerCase().includes(q) ||
        e.doctorName.toLowerCase().includes(q) ||
        e.patientName.toLowerCase().includes(q) ||
        (e.patientCode || '').toLowerCase().includes(q) ||
        e.evaluationCode.toLowerCase().includes(q) ||
        (e.treatmentName || '').toLowerCase().includes(q)
    );
  }

  list.sort((a, b) => (b.evaluationDate + b.createdAt).localeCompare(a.evaluationDate + a.createdAt));

  const out = list.map((e) => {
    const ageMs = Date.now() - new Date(e.createdAt).getTime();
    const withLock = { ...e, isLocked: ageMs > 24 * 60 * 60 * 1000 };
    if (canSeeAll) return withLock;
    return {
      ...withLock,
      doctorId: 'confidential',
      doctorName: 'মূল্যায়নকারী চিকিৎসক (Confidential)',
      doctorNameBn: 'মূল্যায়নকারী চিকিৎসক',
    };
  });

  return sendSuccess(res, out, { total: out.length });
});

app.get('/api/v1/assistant-evaluations/summary', (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['evaluations:read', 'evaluations:manage', 'evaluations:own', 'evaluations:*'],
    'Missing evaluation summary permission'
  );
  if (!actor) return;

  const granted = getActorPermissions(actor);
  const hasFullRead =
    hasPermissionCode(granted, 'evaluations:read') ||
    hasPermissionCode(granted, 'evaluations:manage') ||
    hasPermissionCode(granted, 'evaluations:*');

  const { branchId, assistantId, fromDate, toDate } = req.query as Record<string, string>;
  let list = [...assistantEvaluations];
  if (!hasFullRead) {
    list = list.filter((e) => e.assistantId === actor.id);
  } else {
    if (branchId && branchId !== 'all') list = list.filter((e) => e.branchId === branchId);
    if (assistantId) list = list.filter((e) => e.assistantId === assistantId);
  }
  if (fromDate) list = list.filter((e) => e.evaluationDate >= fromDate);
  if (toDate) list = list.filter((e) => e.evaluationDate <= toDate);

  const summaries = buildAssistantSummaryList(list);
  return sendSuccess(res, summaries, { total: summaries.length });
});

app.post('/api/v1/assistant-evaluations', checkIdempotency, (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['evaluations:create', 'evaluations:manage', 'evaluations:*'],
    'Missing evaluations:create permission'
  );
  if (!actor) return;

  const schema = z.object({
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
    scores: z.record(z.string(), z.number().min(0).max(10).nullable()),
    comments: z.string().max(2000).optional(),
    hasCriticalIncident: z.boolean().default(false),
    incidentCategory: z
      .enum(['hygiene_breach', 'patient_safety', 'equipment_error', 'professional_conduct', 'other'])
      .optional(),
    incidentSeverity: z.enum(['moderate', 'high', 'critical']).optional(),
    criticalIncidentReport: z.string().max(3000).optional(),
    incidentEscalatedToAdmin: z.boolean().optional().default(true),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid assistant evaluation payload', parsed.error.format());
  }

  const d = parsed.data;
  if (d.hasCriticalIncident && !(d.criticalIncidentReport || '').trim()) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'গুরুতর ঘটনা রিপোর্টের বিবরণ লিখুন');
  }

  const branch = resolvePrototypeBranch(d.branchId || actor.branchId);
  const totals = computeEvaluationTotals(d.scores);
  const now = new Date().toISOString();
  const created: AssistantEvaluation = {
    id: `ev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    evaluationCode: `AEV-2026-${String(1001 + assistantEvaluations.length).padStart(4, '0')}`,
    branchId: branch.id,
    branchName: branch.name,
    doctorId: actor.id,
    doctorName: actor.name,
    doctorNameBn: actor.nameBn,
    assistantId: d.assistantId,
    assistantName: d.assistantName,
    assistantNameBn: d.assistantNameBn,
    assistantDesignation: d.assistantDesignation,
    patientId: d.patientId,
    patientCode: d.patientCode,
    patientName: d.patientName,
    consultationId: d.consultationId,
    packageDeductionId: d.packageDeductionId,
    treatmentName: d.treatmentName,
    evaluationDate: d.evaluationDate,
    scores: d.scores,
    totalObtained: totals.totalObtained,
    applicableMax: totals.applicableMax,
    percentageScore: totals.percentageScore,
    comments: d.comments?.trim() || undefined,
    hasCriticalIncident: d.hasCriticalIncident,
    incidentCategory: d.hasCriticalIncident ? d.incidentCategory || 'other' : undefined,
    incidentSeverity: d.hasCriticalIncident ? d.incidentSeverity || 'high' : undefined,
    criticalIncidentReport: d.hasCriticalIncident ? d.criticalIncidentReport?.trim() : undefined,
    incidentEscalatedToAdmin: Boolean(d.hasCriticalIncident && d.incidentEscalatedToAdmin),
    incidentStatus: d.hasCriticalIncident ? 'open' : undefined,
    isLocked: false,
    createdAt: now,
    updatedAt: now,
  };

  assistantEvaluations.unshift(created);
  saveAssistantEvaluationsToDisk();

  logAuditEvent(
    d.hasCriticalIncident ? 'ASSISTANT_EVALUATION_CRITICAL_INCIDENT' : 'ASSISTANT_EVALUATION_CREATED',
    'assistant_evaluation',
    created.id,
    `Evaluated ${created.assistantName} (${created.totalObtained}/${created.applicableMax} · ${created.percentageScore}%) for ${created.patientName}`,
    created.branchId
  );

  const responsePayload = {
    data: created,
    meta: { requestId: crypto.randomUUID(), timestamp: now },
  };
  saveIdempotency(req.headers['idempotency-key'] as string | undefined, 201, responsePayload);
  return sendSuccess(res, created, {}, 201);
});

app.post('/api/v1/assistant-evaluations/:id/resolve-incident', (req, res) => {
  const actor = checkPreviewPermission(
    res,
    ['evaluations:manage', 'evaluations:*'],
    'Missing evaluations:manage permission'
  );
  if (!actor) return;

  const schema = z.object({
    status: z.enum(['acknowledged', 'resolved']),
    resolutionNote: z.string().max(2000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid resolution payload', parsed.error.format());
  }

  const target = assistantEvaluations.find((e) => e.id === req.params.id);
  if (!target) {
    return sendError(res, 404, 'NOT_FOUND', 'Evaluation not found');
  }

  const now = new Date().toISOString();
  target.incidentStatus = parsed.data.status;
  if (parsed.data.resolutionNote?.trim()) {
    target.incidentResolutionNote = parsed.data.resolutionNote.trim();
  }
  target.incidentResolvedByName = actor.name;
  target.incidentResolvedAt = now;
  target.updatedAt = now;
  saveAssistantEvaluationsToDisk();

  logAuditEvent(
    'ASSISTANT_INCIDENT_UPDATED',
    'assistant_evaluation',
    target.id,
    `Marked incident ${target.evaluationCode} as ${parsed.data.status}`,
    target.branchId
  );

  return sendSuccess(res, target);
});

// Central API Error Handler
app.use(['/portal', '/api', '/api/v1'], errorHandlerMiddleware as unknown as express.ErrorRequestHandler);

// -------------------------------------------------------------
// Static / Vite Integration
// -------------------------------------------------------------

async function start() {
  // Enforce fail-closed production security validation before accepting traffic
  assertProductionSecurityOrThrow();

  if (isPostgresConfigured()) {
    await ensureLegacyStaffDefaultPasswords();
  }

  // Catch unhandled API requests and respond with JSON 404 (never return HTML for API requests)
  app.use(['/api', '/portal/api'], (req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: `API endpoint ${req.method} ${req.originalUrl} not found`,
        requestId: (req as any).id || crypto.randomUUID(),
      },
    });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve('.', 'dist');
    if (fs.existsSync(path.join(distDir, 'index.html'))) {
      app.use(express.static(distDir));
      app.use((req, res, next) => {
        if (req.method !== 'GET') return next();
        res.sendFile(path.join(distDir, 'index.html'));
      });
    } else {
      const vite = await createViteServer({
        server: { middlewareMode: true, hmr: false, ws: false },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    }
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  // Central catch-all error handling middleware
  app.use(errorHandlerMiddleware as unknown as express.ErrorRequestHandler);

  const HOST = process.env.HOST || (isCloudRunRuntime() ? '0.0.0.0' : '127.0.0.1');
  const server = app.listen(PORT, HOST, () => {
    console.log(`[SUOXI CRM] Server started on http://${HOST}:${PORT}`);
    if (typeof process.send === 'function') {
      process.send('ready');
    }
  });

  const shutdown = async (signal: string) => {
    console.log(`[SUOXI CRM] Received ${signal}. Shutting down gracefully...`);
    server.close(async () => {
      try {
        await Promise.allSettled([closeClinicQueue(), closeRedis(), closePgPool()]);
      } finally {
        process.exit(0);
      }
    });
    setTimeout(() => process.exit(1), 9000).unref();
  };

  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
}

if (process.env.SUOXI_NO_AUTOSTART !== '1') {
  start().catch((err) => {
    console.error('[SUOXI CRM] Failed to start server:', err);
    process.exit(1);
  });
}
