/**
 * SUOXI Skin Care & Aesthetic Center CRM
 * Typed API Client for /api/v1/*
 * Follows Rule 1 (all data through /api/v1), Rule 2 (CSRF), Rule 5 (Idempotency-Key), Rule 8 (API-CONV)
 */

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
  AdvanceWalletTransaction,
  PatientAdvanceWalletSummary,
  ClinicExpense,
  ClinicExpenseCategory,
  PaymentMethod,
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
  ApiResponse,
  ApiError,
  MedicalAttachment,
  SmsGatewayConfig,
  SmsLogRecord,
  SmsTemplate,
  ProductCatalogOptions,
  EmailGatewayConfig,
  EmailLogRecord,
  EmailTemplate,
  ClinicRoleDefinition,
  StaffDutyRoster,
  UserSecurityLog,
  UserPermissionOverrides,
  ClinicGeneralSettings,
  ClinicSchedulingSettings,
  ClinicSecuritySettings,
  BackupRecord,
  ActiveSessionRecord,
  RxProtocol,
  ClinicalDeskPresets,
  StaffDirectoryEmployee,
  StaffDiscountCategory,
  StaffDiscountVerifyResult,
  StoreItem,
  StoreItemCategory,
  StoreItemUnit,
  StoreRequisition,
  StoreInstrument,
  InstrumentCondition,
  StoreLedgerEntry,
  StoreLedgerSummary,
  ReceptionQueueItem,
  ReceptionQueueStatus,
  ClinicPolicySummary,
  SystemHealthStatus,
  AssistantEvaluation,
  AssistantEvaluationScores,
  AssistantEvaluationSummaryItem,
  CriticalIncidentCategory,
  CriticalIncidentSeverity,
} from '../types/index.ts';
import type {
  ReferrerDto,
  CreateReferrerRequest,
  UpdateReferrerRequest,
  PatientReferralDto,
  AssignPatientReferrerRequest,
  CommissionRuleDto,
  CreateCommissionRuleRequest,
  CommissionDto,
  CommissionPayoutDto,
  CreatePayoutRequest,
  ReferrerDetailSummaryDto,
} from '@suoxi/shared-types';

let cachedCsrfToken: string | null = null;
const API_ORIGIN = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_ORIGIN?.replace(/\/+$/, '') || '';

function resolveEndpoint(endpoint: string): string {
  if (/^https?:\/\//i.test(endpoint)) return endpoint;
  return `${API_ORIGIN}${endpoint}`;
}

async function getCsrfToken(forceRefresh = false): Promise<string> {
  if (cachedCsrfToken && !forceRefresh) return cachedCsrfToken;
  const res = await fetch(resolveEndpoint('/api/v1/csrf-token'), { credentials: 'include' });
  if (!res.ok) {
    throw new ApiClientError(res.status, {
      code: 'CSRF_FETCH_FAILED',
      message: 'Failed to retrieve CSRF security token from server.',
      requestId: 'unknown',
    });
  }
  const json = (await res.json()) as ApiResponse<{ csrfToken: string }>;
  cachedCsrfToken = json.data.csrfToken;
  return cachedCsrfToken;
}

export class ApiClientError extends Error {
  code: string;
  details?: unknown;
  requestId?: string;
  status: number;

  constructor(status: number, errorData: ApiError['error']) {
    super(errorData.message || 'API request failed');
    this.name = 'ApiClientError';
    this.code = errorData.code || 'UNKNOWN_ERROR';
    this.details = errorData.details;
    this.requestId = errorData.requestId;
    this.status = status;
  }
}

interface RequestOptions extends RequestInit {
  idempotent?: boolean;
  _csrfRetried?: boolean;
}

async function request<T>(endpoint: string, options: RequestOptions = {}): Promise<{ data: T; meta?: Record<string, unknown> }> {
  const method = (options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers || {});
  headers.set('Content-Type', 'application/json');
  headers.set('Accept', 'application/json');

  const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
  if (isMutating) {
    const csrf = await getCsrfToken(Boolean(options._csrfRetried));
    headers.set('x-csrf-token', csrf);

    if (options.idempotent && !headers.has('idempotency-key')) {
      const rand =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).substring(2, 10)}`;
      headers.set('idempotency-key', `idem-${rand}`);
    }
  }

  const response = await fetch(resolveEndpoint(endpoint), {
    credentials: 'include',
    ...options,
    headers,
  });

  const contentType = response.headers.get('content-type') || '';
  let body: any;

  if (contentType.includes('application/json')) {
    try {
      body = await response.json();
    } catch {
      throw new ApiClientError(response.status, {
        code: 'INVALID_JSON',
        message: 'Malformed JSON received from server',
        requestId: 'unknown',
      });
    }
  } else {
    // Non-JSON response (e.g. 502/503 proxy gateway error or 404 HTML fallback)
    await response.text();
    if (!response.ok) {
      throw new ApiClientError(response.status, {
        code: `HTTP_${response.status}`,
        message:
          response.status === 502 || response.status === 503
            ? 'Server is restarting or warming up. Please try again in a few seconds.'
            : `Server returned HTTP ${response.status}`,
        requestId: 'unknown',
      });
    }
    throw new ApiClientError(500, {
      code: 'API_HTML_FALLBACK',
      message: 'API endpoint returned HTML instead of JSON. Server is initializing or route is missing.',
      requestId: 'unknown',
    });
  }

  if (!response.ok) {
    const errorBody = body as ApiError;
    if (
      response.status === 403 &&
      errorBody?.error?.code === 'CSRF_INVALID' &&
      isMutating &&
      !options._csrfRetried
    ) {
      cachedCsrfToken = null;
      return request<T>(endpoint, { ...options, headers, _csrfRetried: true });
    }
    throw new ApiClientError(response.status, errorBody.error || {
      code: 'REQUEST_FAILED',
      message: `HTTP error ${response.status}`,
      requestId: 'unknown',
    });
  }

  return body as ApiResponse<T>;
}

function normalizeAppointment(raw: any): Appointment {
  const branchId = raw.branchId || raw.branch_id || '';
  const branchName = raw.branchName || raw.branch_name || '';
  return {
    id: raw.id || raw.appointment_id || raw.appointment_code || `apt-${Math.random().toString(36).substring(2, 9)}`,
    patientId: raw.patientId || raw.patient_id || '',
    patientName: raw.patientName || raw.patient_name || 'Patient',
    patientPhone: raw.patientPhone || raw.patient_mobile || '',
    patientAge: raw.patientAge || raw.age || undefined,
    patientGender: raw.patientGender || raw.gender || undefined,
    patientAddress: raw.patientAddress || raw.address || undefined,
    patientBloodGroup: raw.patientBloodGroup || raw.bloodGroup || undefined,
    branchId,
    branchName,
    doctorId: raw.doctorId || raw.provider_id || '',
    doctorName: raw.doctorName || raw.provider_name || 'Assigned Consultant',
    diseaseName: raw.diseaseName || raw.disease_name || raw.disease || (raw.service_name?.includes(':') ? raw.service_name.split(':')[1]?.trim() : raw.serviceName || undefined),
    bookingMethod: raw.bookingMethod || raw.booking_method || raw.call_reference || undefined,
    serviceCategory: raw.serviceCategory || raw.service_category || 'Skin Care',
    serviceName: raw.serviceName || raw.service_name || 'Consultation',
    appointmentDate: raw.appointmentDate || raw.appointment_date || '',
    appointmentTime: raw.appointmentTime || raw.start_time || '',
    durationMinutes: raw.durationMinutes || raw.duration_minutes || 30,
    status: raw.status || 'booked',
    statusReason: raw.statusReason || raw.reason || raw.cancel_reason,
    callReference: raw.callReference || raw.call_reference,
    notes: raw.notes,
    createdBy: raw.createdBy || raw.created_by || 'usr-101',
    createdAt: raw.createdAt || raw.created_at || new Date().toISOString(),
    updatedAt: raw.updatedAt || raw.updated_at || new Date().toISOString(),
  };
}

export const api = {
  auth: {
    me: async (): Promise<User> => {
      const res = await request<{ user: User }>('/api/v1/auth/me');
      return res.data.user;
    },
    meWithMeta: async (): Promise<{
      user: User;
      mustChangePassword?: boolean;
      authMode?: 'production_session' | 'preview_demo';
    }> => {
      const res = await request<{
        user: User;
        mustChangePassword?: boolean;
        authMode?: 'production_session' | 'preview_demo';
      }>('/api/v1/auth/me');
      return res.data;
    },
    login: async (
      identifier: string,
      password: string
    ): Promise<{
      requires2FA?: boolean;
      challengeId?: string;
      maskedPhone?: string;
      expiresInMinutes?: number;
      previewOtp?: string;
      user?: User;
      mustChangePassword?: boolean;
    }> => {
      const res = await request<{
        requires2FA?: boolean;
        challengeId?: string;
        maskedPhone?: string;
        expiresInMinutes?: number;
        previewOtp?: string;
        user?: User;
        mustChangePassword?: boolean;
      }>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password }),
      });
      return res.data;
    },
    verify2FA: async (
      challengeId: string,
      otpCode: string
    ): Promise<{
      user: User;
      mustChangePassword?: boolean;
    }> => {
      const res = await request<{
        user: User;
        mustChangePassword?: boolean;
      }>('/api/v1/auth/verify-2fa', {
        method: 'POST',
        body: JSON.stringify({ challengeId, otpCode }),
      });
      return res.data;
    },
    logout: async (): Promise<void> => {
      await request<{ loggedOut: boolean }>('/api/v1/auth/logout', {
        method: 'POST',
      });
    },
    changePassword: async (currentPassword: string, newPassword: string): Promise<void> => {
      await request<{ updated: boolean }>('/api/v1/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
    },
  },

  files: {
    uploadMultipart: async (
      file: File,
      category = 'general',
      patientId?: string
    ): Promise<{
      fileAssetId?: string;
      storagePath: string;
      fileUrl: string;
      fileFormat: 'PNG' | 'JPG' | 'PDF';
      fileSize: string;
      sizeBytes?: number;
      originalName?: string;
    }> => {
      const csrf = await getCsrfToken();
      const form = new FormData();
      form.append('file', file);
      form.append('category', category);
      if (patientId) form.append('patientId', patientId);
      const res = await fetch('/api/v1/files/upload', {
        method: 'POST',
        credentials: 'include',
        headers: { 'x-csrf-token': csrf },
        body: form,
      });
      const json = await res.json();
      if (!res.ok) {
        throw new ApiClientError(
          res.status,
          json.error || { code: 'UPLOAD_FAILED', message: 'Upload failed', requestId: 'unknown' }
        );
      }
      return json.data;
    },
  },

  branches: {
    list: async (activeOnly = false): Promise<Branch[]> => {
      const url = activeOnly ? '/api/v1/branches?activeOnly=true' : '/api/v1/branches';
      const res = await request<Branch[]>(url);
      return res.data;
    },
    getById: async (id: string): Promise<Branch> => {
      const res = await request<Branch>(`/api/v1/branches/${encodeURIComponent(id)}`);
      return res.data;
    },
    create: async (data: Partial<Branch>): Promise<Branch> => {
      const res = await request<Branch>('/api/v1/branches', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    update: async (id: string, data: Partial<Branch>): Promise<Branch> => {
      const res = await request<Branch>(`/api/v1/branches/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    activate: async (id: string): Promise<Branch> => {
      const res = await request<Branch>(`/api/v1/branches/${encodeURIComponent(id)}/activate`, {
        method: 'POST',
      });
      return res.data;
    },
    deactivate: async (id: string): Promise<Branch> => {
      const res = await request<Branch>(`/api/v1/branches/${encodeURIComponent(id)}/deactivate`, {
        method: 'POST',
      });
      return res.data;
    },
    setStatus: async (id: string, isActive: boolean): Promise<Branch> => {
      const res = await request<Branch>(`/api/v1/branches/${encodeURIComponent(id)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive }),
      });
      return res.data;
    },
    toggleStatus: async (id: string): Promise<Branch> => {
      const res = await request<Branch>(`/api/v1/branches/${encodeURIComponent(id)}/toggle-status`, {
        method: 'POST',
      });
      return res.data;
    },
  },

  patients: {
    list: async (searchQuery?: string): Promise<Patient[]> => {
      const url = searchQuery ? `/api/v1/patients?q=${encodeURIComponent(searchQuery)}` : '/api/v1/patients';
      const res = await request<Patient[]>(url);
      return res.data;
    },
    getById: async (id: string): Promise<{
      patient: Patient;
      appointments: Appointment[];
      consultations: Consultation[];
      prescriptions: Prescription[];
      packages: TreatmentPackage[];
      packageDeductions?: PackageDeduction[];
      invoices: Invoice[];
      followUpTasks?: CallCenterTask[];
      documents?: MedicalAttachment[];
    }> => {
      const res = await request<{
        patient: Patient;
        appointments: Appointment[];
        consultations: Consultation[];
        prescriptions: Prescription[];
        packages: TreatmentPackage[];
        packageDeductions?: PackageDeduction[];
        invoices: Invoice[];
        followUpTasks?: CallCenterTask[];
        documents?: MedicalAttachment[];
      }>(`/api/v1/patients/${id}`);
      return res.data;
    },
    create: async (data: Partial<Patient>): Promise<Patient> => {
      const res = await request<Patient>('/api/v1/patients', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    update: async (id: string, data: Partial<Patient>): Promise<Patient> => {
      const res = await request<Patient>(`/api/v1/patients/${id}`, {
        method: 'PUT',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    getPortalAccount: async (patientId: string): Promise<any> => {
      const res = await request<any>(`/api/v1/patients/${patientId}/portal-account`);
      return res.data;
    },
    createPortalAccount: async (patientId: string, loginIdentifier?: string): Promise<any> => {
      const res = await request<any>(`/api/v1/patients/${patientId}/portal-account`, {
        method: 'POST',
        body: JSON.stringify({ loginIdentifier }),
      });
      return res.data;
    },
    sendPortalLink: async (patientId: string, tokenType = 'setup', channel = 'sms'): Promise<any> => {
      const res = await request<any>(`/api/v1/patients/${patientId}/portal-account/send-link`, {
        method: 'POST',
        body: JSON.stringify({ tokenType, channel }),
      });
      return res.data;
    },
    deactivatePortalAccount: async (patientId: string): Promise<any> => {
      const res = await request<any>(`/api/v1/patients/${patientId}/portal-account/deactivate`, {
        method: 'POST',
      });
      return res.data;
    },
  },

  appointments: {
    list: async (params?: { branchId?: string; date?: string; status?: string; doctorId?: string }): Promise<Appointment[]> => {
      const query = new URLSearchParams();
      if (params?.branchId) query.set('branchId', params.branchId);
      if (params?.date) query.set('date', params.date);
      if (params?.status) query.set('status', params.status);
      if (params?.doctorId) query.set('doctorId', params.doctorId);
      const url = `/api/v1/appointments${query.toString() ? `?${query.toString()}` : ''}`;
      const res = await request<any>(url);
      const list = Array.isArray(res.data) ? res.data : (Array.isArray(res) ? res : []);
      return list.map(normalizeAppointment);
    },
    create: async (data: {
      patientId: string;
      patientName?: string;
      patientPhone?: string;
      patientCode?: string;
      doctorId?: string;
      doctorName?: string;
      branchId?: string;
      diseaseName?: string;
      bookingMethod?: string;
      serviceCategory?: string;
      serviceName?: string;
      appointmentDate: string;
      appointmentTime: string;
      durationMinutes?: number;
      notes?: string;
      callReference?: string;
    }): Promise<Appointment> => {
      const payload = {
        patient_id: data.patientId,
        patient_name: data.patientName || null,
        patient_mobile: data.patientPhone || null,
        patient_code: data.patientCode || null,
        provider_id: data.doctorId || 'usr-duty',
        ...(data.branchId ? { branch_id: data.branchId } : {}),
        disease_name: data.diseaseName || null,
        booking_method: data.bookingMethod || null,
        service_name: data.serviceName || (data.diseaseName ? `Consultation: ${data.diseaseName}` : 'General Consultation'),
        service_category: data.serviceCategory || 'Consultation',
        appointment_date: data.appointmentDate,
        start_time: data.appointmentTime,
        ...(data.durationMinutes ? { duration_minutes: data.durationMinutes } : {}),
        appointment_type: 'consultation',
        notes: data.notes || null,
        call_reference: data.callReference || data.bookingMethod || null,
      };
      const res = await request<any>('/api/v1/appointments', {
        method: 'POST',
        idempotent: true,
        body: JSON.stringify(payload),
      });
      return normalizeAppointment(res.data || res);
    },
    updateStatus: async (id: string, status: string, reason?: string): Promise<Appointment> => {
      const res = await request<any>(`/api/v1/appointments/${id}/status`, {
        method: 'POST',
        body: JSON.stringify({ status, reason }),
      });
      return normalizeAppointment(res.data || res);
    },
    update: async (
      id: string,
      data: {
        branchId?: string;
        doctorId?: string;
        doctorName?: string;
        diseaseName?: string;
        serviceCategory?: string;
        serviceName?: string;
        bookingMethod?: string;
        appointmentDate?: string;
        appointmentTime?: string;
        durationMinutes?: number;
        status?: string;
        statusReason?: string;
        notes?: string;
      }
    ): Promise<Appointment> => {
      const payload: Record<string, unknown> = {};
      if (data.branchId !== undefined) payload.branch_id = data.branchId;
      if (data.doctorId !== undefined) payload.provider_id = data.doctorId;
      if (data.doctorName !== undefined) {
        payload.provider_name = data.doctorName;
        payload.doctorName = data.doctorName;
      }
      if (data.diseaseName !== undefined) {
        payload.disease_name = data.diseaseName;
        payload.diseaseName = data.diseaseName;
      }
      if (data.serviceCategory !== undefined) payload.service_category = data.serviceCategory;
      if (data.serviceName !== undefined) payload.service_name = data.serviceName;
      if (data.bookingMethod !== undefined) {
        payload.booking_method = data.bookingMethod;
        payload.bookingMethod = data.bookingMethod;
        payload.call_reference = data.bookingMethod;
      }
      if (data.appointmentDate !== undefined) payload.appointment_date = data.appointmentDate;
      if (data.appointmentTime !== undefined) payload.start_time = data.appointmentTime;
      if (data.durationMinutes !== undefined) payload.duration_minutes = data.durationMinutes;
      if (data.status !== undefined) payload.status = data.status;
      if (data.statusReason !== undefined) payload.statusReason = data.statusReason;
      if (data.notes !== undefined) payload.notes = data.notes;
      const res = await request<any>(`/api/v1/appointments/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      return normalizeAppointment(res.data || res);
    },
    reschedule: async (
      id: string,
      data: { appointmentDate: string; appointmentTime: string; reason?: string }
    ): Promise<Appointment> => {
      const res = await request<any>(`/api/v1/appointments/${id}/reschedule`, {
        method: 'POST',
        idempotent: true,
        body: JSON.stringify({
          appointment_date: data.appointmentDate,
          start_time: data.appointmentTime,
          reason: data.reason,
        }),
      });
      return normalizeAppointment(res.data || res);
    },
    getAvailability: async (
      providerId: string,
      date: string,
      duration?: number
    ): Promise<{
      providerId: string;
      providerName: string;
      date: string;
      blockedByPolicy?: boolean;
      blockReason?: string;
      schedulingRules?: ClinicSchedulingSettings;
      slots: Array<{ time: string; endTime?: string; available: boolean; reason?: string }>;
    }> => {
      const query = new URLSearchParams({
        providerId,
        date,
      });
      if (duration && duration > 0) query.set('duration', String(duration));
      const res = await request<any>(`/api/v1/appointments/availability?${query.toString()}`);
      return res.data || res;
    },
  },

  callCenter: {
    listTomorrowCalls: async (): Promise<CallCenterTask[]> => {
      const res = await request<CallCenterTask[]>('/api/v1/call-center/tomorrow-calls');
      return res.data;
    },
    updateCall: async (
      id: string,
      data: {
        callStatus?: string;
        smsStatus?: string;
        callNotes?: string;
        callOutcome?: string;
        patientIntent?: string;
        followupPurpose?: string;
        nextFollowupDate?: string;
        nextFollowupTime?: string;
        incrementAttempts?: boolean;
      }
    ): Promise<CallCenterTask> => {
      const res = await request<CallCenterTask>(`/api/v1/call-center/calls/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    bookAppointmentFromCall: async (
      taskId: string,
      data: {
        appointmentDate?: string;
        appointmentTime?: string;
        doctorId?: string;
        serviceName?: string;
        notes?: string;
      }
    ): Promise<{ task: CallCenterTask; appointmentId: string }> => {
      const res = await request<{ task: CallCenterTask; appointmentId: string }>(
        `/api/v1/call-center/calls/${encodeURIComponent(taskId)}/book-appointment`,
        {
          method: 'POST',
          body: JSON.stringify(data),
        }
      );
      return res.data;
    },
  },

  consultations: {
    list: async (patientId?: string): Promise<Consultation[]> => {
      const url = patientId ? `/api/v1/consultations?patientId=${patientId}` : '/api/v1/consultations';
      const res = await request<Consultation[]>(url);
      return res.data;
    },
    create: async (data: {
      patientId: string;
      appointmentId?: string;
      visitType?: 'New' | 'Follow-up' | 'Procedure Review';
      previousPrescriptionId?: string;
      chiefComplaints: string;
      examinationNotes: string;
      clinicalDiagnosis: string;
      skinAnalysis?: {
        performed?: boolean;
        hydration: string;
        pigmentation: string;
        elasticity: string;
        sebum: string;
      };
      recommendedProcedures: string[];
      recommendedProcedureItems?: Array<{
        treatmentId?: string;
        name: string;
        category?: string;
        unitPriceBDT?: number;
        sessions: number;
      }>;
      nextSessionDate?: string;
      nextSessionNotes?: string;
    }): Promise<Consultation> => {
      const res = await request<Consultation>('/api/v1/consultations', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
  },

  prescriptions: {
    list: async (patientId?: string): Promise<Prescription[]> => {
      const url = patientId ? `/api/v1/prescriptions?patientId=${patientId}` : '/api/v1/prescriptions';
      const res = await request<Prescription[]>(url);
      return res.data;
    },
    create: async (data: {
      patientId: string;
      consultationId: string;
      visitType?: 'New' | 'Follow-up' | 'Procedure Review';
      previousPrescriptionId?: string;
      diagnosis: string;
      chiefComplaints?: string;
      pastHistory?: string;
      operationHistory?: string;
      investigations?: string;
      recommendedProcedures?: string[];
      recommendedProcedureItems?: Array<{
        treatmentId?: string;
        name: string;
        category?: string;
        unitPriceBDT?: number;
        sessions: number;
      }>;
      adviceList?: string[];
      planNotes?: string;
      skinAnalysis?: {
        performed?: boolean;
        hydration?: string;
        pigmentation?: string;
        elasticity?: string;
        sebum?: string;
        skinType?: string;
      };
      language?: 'en' | 'bn' | 'both';
      nextSessionDate?: string;
      medicines: Array<{
        name: string;
        genericName?: string;
        form: string;
        routinePeriod?: 'day' | 'night' | 'both';
        dosage: string;
        duration: string;
        instructions: string;
        instructionsBn?: string;
      }>;
      lifestyleGuidance: {
        waterIntakeLiters: number;
        sunProtectionInstructions: string;
        sunProtectionInstructionsBn: string;
        recommendedFoods: string[];
        recommendedFoodsBn: string[];
        prohibitedFoods: string[];
        prohibitedFoodsBn: string[];
        lifestylePrecautions: string[];
        lifestylePrecautionsBn: string[];
        skincareRoutineMorning: string[];
        skincareRoutineEvening: string[];
      };
    }): Promise<Prescription> => {
      const res = await request<Prescription>('/api/v1/prescriptions', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
  },

  rxProtocols: {
    list: async (activeOnly = false): Promise<RxProtocol[]> => {
      const url = activeOnly ? '/api/v1/rx-protocols?activeOnly=true' : '/api/v1/rx-protocols';
      const res = await request<RxProtocol[]>(url);
      return res.data;
    },
    create: async (
      data: Omit<RxProtocol, 'id' | 'updatedAt' | 'createdBy'>
    ): Promise<RxProtocol> => {
      const res = await request<RxProtocol>('/api/v1/rx-protocols', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    update: async (id: string, data: Partial<RxProtocol>): Promise<RxProtocol> => {
      const res = await request<RxProtocol>(`/api/v1/rx-protocols/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    remove: async (id: string): Promise<{ deleted: boolean; id: string }> => {
      const res = await request<{ deleted: boolean; id: string }>(
        `/api/v1/rx-protocols/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
        }
      );
      return res.data;
    },
  },

  clinicalPresets: {
    get: async (): Promise<ClinicalDeskPresets> => {
      const res = await request<ClinicalDeskPresets>('/api/v1/clinical-presets');
      return res.data;
    },
    update: async (data: Partial<ClinicalDeskPresets>): Promise<ClinicalDeskPresets> => {
      const res = await request<ClinicalDeskPresets>('/api/v1/clinical-presets', {
        method: 'PUT',
        body: JSON.stringify(data),
      });
      return res.data;
    },
  },

  medicalDocuments: {
    list: async (params?: {
      patientId?: string;
      type?: string;
      category?: string;
      branchId?: string;
    }): Promise<MedicalAttachment[]> => {
      const query = new URLSearchParams();
      if (params?.patientId) query.set('patientId', params.patientId);
      if (params?.type) query.set('type', params.type);
      if (params?.category) query.set('category', params.category);
      if (params?.branchId) query.set('branchId', params.branchId);
      const url = `/api/v1/medical-documents${query.toString() ? `?${query.toString()}` : ''}`;
      const res = await request<MedicalAttachment[]>(url);
      return res.data;
    },
    create: async (
      data: Partial<MedicalAttachment> & { signatureDataUrl?: string }
    ): Promise<MedicalAttachment> => {
      const res = await request<MedicalAttachment>('/api/v1/medical-documents', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    update: async (
      id: string,
      data: Omit<Partial<MedicalAttachment>, 'sessionNumber' | 'photoType' | 'clinicalNotes'> & {
        sessionNumber?: number | null;
        photoType?: MedicalAttachment['photoType'] | null;
        clinicalNotes?: string | null;
        signatureDataUrl?: string;
      }
    ): Promise<MedicalAttachment> => {
      const res = await request<MedicalAttachment>(`/api/v1/medical-documents/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    remove: async (id: string): Promise<{ deleted: boolean; id: string }> => {
      const res = await request<{ deleted: boolean; id: string }>(
        `/api/v1/medical-documents/${encodeURIComponent(id)}`,
        { method: 'DELETE' }
      );
      return res.data;
    },
  },

  packages: {
    list: async (patientId?: string): Promise<TreatmentPackage[]> => {
      const url = patientId ? `/api/v1/packages?patientId=${patientId}` : '/api/v1/packages';
      const res = await request<TreatmentPackage[]>(url);
      return res.data;
    },
    listMaster: async (): Promise<MasterPackage[]> => {
      const res = await request<MasterPackage[]>('/api/v1/packages/master');
      return res.data;
    },
    createMaster: async (data: Partial<MasterPackage>): Promise<MasterPackage> => {
      const res = await request<MasterPackage>('/api/v1/packages/master', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    updateMaster: async (id: string, data: Partial<MasterPackage>): Promise<MasterPackage> => {
      const res = await request<MasterPackage>(`/api/v1/packages/master/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    deleteMaster: async (id: string): Promise<{ deleted: boolean; id: string }> => {
      const res = await request<{ deleted: boolean; id: string }>(`/api/v1/packages/master/${id}`, {
        method: 'DELETE',
      });
      return res.data;
    },
    assignToPatient: async (data: Partial<TreatmentPackage>): Promise<TreatmentPackage> => {
      const res = await request<TreatmentPackage>('/api/v1/packages', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    getDeductions: async (packageId?: string): Promise<PackageDeduction[]> => {
      const url = packageId ? `/api/v1/packages/deductions?packageId=${packageId}` : '/api/v1/packages/deductions';
      const res = await request<PackageDeduction[]>(url);
      return res.data;
    },
    deductSession: async (data: {
      packageId: string;
      treatmentNotes: string;
      machineSettings?: string;
      therapistName?: string;
      nextSessionDate?: string;
      nextSessionNotes?: string;
    }): Promise<{ package: TreatmentPackage; deduction: PackageDeduction }> => {
      const res = await request<{ package: TreatmentPackage; deduction: PackageDeduction }>('/api/v1/packages/deduct-session', {
        method: 'POST',
        idempotent: true,
        body: JSON.stringify(data),
      });
      return res.data;
    },
    recordInstallment: async (
      packageId: string,
      data: {
        amountBDT: number;
        method: 'cash' | 'bangla_qr' | 'card' | 'bkash' | 'nagad' | 'bank_transfer' | 'wallet';
        transactionRef?: string;
      }
    ): Promise<{ package: TreatmentPackage; invoice: Invoice; payment: PaymentRecord }> => {
      const res = await request<{ package: TreatmentPackage; invoice: Invoice; payment: PaymentRecord }>(
        `/api/v1/packages/${packageId}/payments`,
        {
          method: 'POST',
          idempotent: true,
          body: JSON.stringify(data),
        }
      );
      return res.data;
    },
  },

  advanceWallet: {
    getByPatient: async (patientId: string): Promise<PatientAdvanceWalletSummary> => {
      const res = await request<PatientAdvanceWalletSummary>(
        `/api/v1/patients/${encodeURIComponent(patientId)}/advance-wallet`
      );
      return res.data;
    },
    deposit: async (
      patientId: string,
      data: {
        amountBDT: number;
        method: 'cash' | 'bangla_qr' | 'card' | 'bkash' | 'nagad' | 'bank_transfer';
        branchId?: string;
        transactionRef?: string;
        notes?: string;
      }
    ): Promise<{ wallet: PatientAdvanceWalletSummary; transaction: AdvanceWalletTransaction }> => {
      const res = await request<{ wallet: PatientAdvanceWalletSummary; transaction: AdvanceWalletTransaction }>(
        `/api/v1/patients/${encodeURIComponent(patientId)}/advance-wallet/deposit`,
        {
          method: 'POST',
          idempotent: true,
          body: JSON.stringify(data),
        }
      );
      return res.data;
    },
    listTransactions: async (params?: {
      branchId?: string;
      patientId?: string;
    }): Promise<AdvanceWalletTransaction[]> => {
      const query = new URLSearchParams();
      if (params?.branchId && params.branchId !== 'all') query.set('branchId', params.branchId);
      if (params?.patientId) query.set('patientId', params.patientId);
      const url = `/api/v1/advance-wallet/transactions${query.toString() ? `?${query.toString()}` : ''}`;
      const res = await request<AdvanceWalletTransaction[]>(url);
      return res.data || [];
    },
  },

  invoices: {
    list: async (params?: { patientId?: string; status?: string }): Promise<Invoice[]> => {
      const query = new URLSearchParams();
      if (params?.patientId) query.set('patientId', params.patientId);
      if (params?.status) query.set('status', params.status);
      const url = `/api/v1/invoices${query.toString() ? `?${query.toString()}` : ''}`;
      const res = await request<Invoice[]>(url);
      return res.data;
    },
    create: async (data: {
      patientId: string;
      branchId?: string;
      items: Array<{
        description: string;
        quantity: number;
        unitPriceBDT: number;
        discountBDT?: number;
        itemType?: 'procedure' | 'package' | 'product';
        inventoryItemId?: string;
        totalSessions?: number;
        category?: string;
      }>;
      discountBDT?: number;
      vatPercent?: number;
      discountCategory?: StaffDiscountCategory;
      staffEmployeeId?: string;
      discountApprovalToken?: string;
      initialPayments?: Array<{
        amountBDT: number;
        method: PaymentMethod;
        transactionRef?: string;
      }>;
      enforceZeroDue?: boolean;
      createBundleSessions?: boolean;
    }): Promise<Invoice> => {
      const res = await request<Invoice>('/api/v1/invoices', {
        method: 'POST',
        idempotent: true,
        body: JSON.stringify(data),
      });
      return res.data;
    },
    listDiscountApprovers: async (branchId?: string): Promise<
      Array<{
        id: string;
        name: string;
        role: string;
        branchId: string;
        branchName: string;
        maskedPhone: string;
        hasPhone: boolean;
      }>
    > => {
      const url = branchId
        ? `/api/v1/billing/discount-approvers?branchId=${encodeURIComponent(branchId)}`
        : '/api/v1/billing/discount-approvers';
      const res = await request<
        Array<{
          id: string;
          name: string;
          role: string;
          branchId: string;
          branchName: string;
          maskedPhone: string;
          hasPhone: boolean;
        }>
      >(url);
      return res.data || [];
    },
    requestDiscountOtp: async (data: {
      approverUserId: string;
      discountPercent: number;
      discountBDT: number;
      patientName?: string;
    }): Promise<{
      challengeId: string;
      approverId: string;
      approverName: string;
      maskedPhone: string;
      expiresInMinutes: number;
      smsDispatched: boolean;
      previewOtp?: string;
    }> => {
      const res = await request<{
        challengeId: string;
        approverId: string;
        approverName: string;
        maskedPhone: string;
        expiresInMinutes: number;
        smsDispatched: boolean;
        previewOtp?: string;
      }>('/api/v1/billing/discount-otp/request', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    verifyDiscountOtp: async (data: {
      challengeId: string;
      otpCode: string;
    }): Promise<{
      approved: true;
      approvalToken: string;
      approverId: string;
      approverName: string;
      authorizedDiscountPercent: number;
      authorizedDiscountBDT: number;
      expiresAt: string;
    }> => {
      const res = await request<{
        approved: true;
        approvalToken: string;
        approverId: string;
        approverName: string;
        authorizedDiscountPercent: number;
        authorizedDiscountBDT: number;
        expiresAt: string;
      }>('/api/v1/billing/discount-otp/verify', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    recordPayment: async (
      invoiceId: string,
      data: {
        amountBDT: number;
        method: PaymentMethod;
        transactionRef?: string;
      }
    ): Promise<{ invoice: Invoice; payment: PaymentRecord }> => {
      const res = await request<{ invoice: Invoice; payment: PaymentRecord }>(
        `/api/v1/invoices/${invoiceId}/payments`,
        {
          method: 'POST',
          idempotent: true,
          body: JSON.stringify(data),
        }
      );
      return res.data;
    },
    voidInvoice: async (invoiceId: string, reason: string): Promise<Invoice> => {
      const res = await request<Invoice>(`/api/v1/invoices/${invoiceId}/void`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      return res.data;
    },
    listRefunds: async (invoiceId?: string): Promise<InvoiceRefund[]> => {
      const url = invoiceId
        ? `/api/v1/refunds?invoiceId=${encodeURIComponent(invoiceId)}`
        : '/api/v1/refunds';
      const res = await request<InvoiceRefund[]>(url);
      return res.data;
    },
    createRefund: async (data: {
      invoiceId: string;
      paymentId?: string;
      amountBDT: number;
      method?: string;
      transactionRef?: string;
      reason: string;
      refundType?: 'payment_refund' | 'treatment_session' | 'product_return';
      packageId?: string;
      closeUnusedSessions?: boolean;
      returnedItems?: Array<{
        inventoryItemId?: string;
        description: string;
        quantity: number;
        unitPriceBDT: number;
        condition: 'sellable' | 'damaged';
      }>;
      packagingIntact?: boolean;
      policyOverride?: boolean;
      policyOverrideNote?: string;
    }): Promise<InvoiceRefund> => {
      const res = await request<InvoiceRefund>('/api/v1/refunds', {
        method: 'POST',
        idempotent: true,
        body: JSON.stringify(data),
      });
      return res.data;
    },
  },

  dailyClosings: {
    list: async (branchId?: string): Promise<DailyClosingReport[]> => {
      const url =
        branchId && branchId !== 'all'
          ? `/api/v1/daily-closings?branchId=${encodeURIComponent(branchId)}`
          : '/api/v1/daily-closings';
      const res = await request<DailyClosingReport[]>(url);
      return res.data;
    },
    create: async (data: {
      closingDate: string;
      branchId?: string;
      branchName?: string;
      openingCashBDT: number;
      expectedCashBDT: number;
      actualCashCountedBDT: number;
      cashDifferenceBDT: number;
      cardSettlementBDT: number;
      mfsBkashSettlementBDT: number;
      mfsNagadSettlementBDT: number;
      bankTransferBDT: number;
      totalCollectedBDT: number;
      totalInvoicesCount: number;
      notes?: string;
      status?: 'draft' | 'submitted' | 'approved';
    }): Promise<DailyClosingReport> => {
      const res = await request<DailyClosingReport>('/api/v1/daily-closings', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
  },

  expenses: {
    list: async (params?: { branchId?: string; category?: string; fromDate?: string; toDate?: string }): Promise<ClinicExpense[]> => {
      const query = new URLSearchParams();
      if (params?.branchId) query.set('branchId', params.branchId);
      if (params?.category) query.set('category', params.category);
      if (params?.fromDate) query.set('fromDate', params.fromDate);
      if (params?.toDate) query.set('toDate', params.toDate);
      const url = `/api/v1/expenses${query.toString() ? `?${query.toString()}` : ''}`;
      const res = await request<ClinicExpense[]>(url);
      return res.data;
    },
    create: async (data: {
      branchId?: string;
      category: ClinicExpenseCategory;
      title: string;
      amountBDT: number;
      paymentMethod: PaymentMethod;
      expenseDate: string;
      referenceNo?: string;
      notes?: string;
    }): Promise<ClinicExpense> => {
      const res = await request<ClinicExpense>('/api/v1/expenses', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    remove: async (id: string): Promise<{ deleted: boolean; id: string }> => {
      const res = await request<{ deleted: boolean; id: string }>(`/api/v1/expenses/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      return res.data;
    },
  },

  catalog: {
    listCategories: async (): Promise<
      Array<{
        id: string;
        code: string;
        name: string;
        nameBn?: string;
        description?: string;
        isActive: boolean;
      }>
    > => {
      const res = await request<Array<Record<string, unknown>>>('/api/v1/catalog/categories');
      return (res.data || []).map((row) => ({
        id: String(row.id || ''),
        code: String(row.code || ''),
        name: String(row.name || ''),
        nameBn: (row.nameBn || row.name_bn) ? String(row.nameBn || row.name_bn) : undefined,
        description: row.description ? String(row.description) : undefined,
        isActive: row.isActive !== undefined ? Boolean(row.isActive) : Boolean(row.is_active ?? true),
      }));
    },
    createCategory: async (data: {
      name: string;
      nameBn?: string;
      code?: string;
      description?: string;
    }) => {
      const res = await request<Record<string, unknown>>('/api/v1/catalog/categories', {
        method: 'POST',
        body: JSON.stringify({
          name: data.name,
          name_bn: data.nameBn,
          code: data.code,
          description: data.description,
        }),
      });
      return res.data;
    },
    updateCategory: async (
      id: string,
      data: { name?: string; nameBn?: string; description?: string; isActive?: boolean }
    ) => {
      const res = await request<Record<string, unknown>>(`/api/v1/catalog/categories/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: data.name,
          name_bn: data.nameBn,
          description: data.description,
          is_active: data.isActive,
        }),
      });
      return res.data;
    },
    deleteCategory: async (id: string): Promise<{ deleted: boolean; id: string }> => {
      const res = await request<{ deleted: boolean; id: string }>(`/api/v1/catalog/categories/${id}`, {
        method: 'DELETE',
      });
      return res.data;
    },
    listTreatments: async (params?: {
      categoryId?: string;
      activeOnly?: boolean;
      search?: string;
    }): Promise<
      Array<{
        id: string;
        code: string;
        name: string;
        nameBn?: string;
        categoryId: string;
        categoryName: string;
        basePriceBDT: number;
        defaultDurationMinutes: number;
        isActive: boolean;
      }>
    > => {
      const query = new URLSearchParams();
      if (params?.categoryId && params.categoryId !== 'all') query.set('categoryId', params.categoryId);
      if (params?.activeOnly) query.set('activeOnly', 'true');
      if (params?.search) query.set('search', params.search);
      const url = `/api/v1/catalog/treatments${query.toString() ? `?${query.toString()}` : ''}`;
      const res = await request<Array<Record<string, unknown>>>(url);
      return (res.data || []).map((row) => ({
        id: String(row.id || ''),
        code: String(row.code || row.service_code || ''),
        name: String(row.name || ''),
        nameBn: (row.nameBn || row.name_bn) ? String(row.nameBn || row.name_bn) : undefined,
        categoryId: String(row.categoryId || row.category_id || ''),
        categoryName: String(row.categoryName || row.category_name || 'Clinical Procedure'),
        basePriceBDT: Number(row.basePriceBDT ?? row.base_price ?? 0) || 0,
        defaultDurationMinutes: Number(row.defaultDurationMinutes ?? row.default_duration_minutes ?? 30) || 30,
        isActive: row.isActive !== undefined ? Boolean(row.isActive) : Boolean(row.is_active ?? true),
      }));
    },
    updateTreatment: async (id: string, data: Record<string, unknown>) => {
      const res = await request<Record<string, unknown>>(`/api/v1/catalog/treatments/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    deleteTreatment: async (id: string): Promise<{ deleted: boolean; id: string }> => {
      const res = await request<{ deleted: boolean; id: string }>(`/api/v1/catalog/treatments/${id}`, {
        method: 'DELETE',
      });
      return res.data;
    },
    deleteFollowupRule: async (serviceId: string, ruleId: string): Promise<{ deleted: boolean; id: string }> => {
      const res = await request<{ deleted: boolean; id: string }>(
        `/api/v1/catalog/treatments/${serviceId}/followup-rules/${ruleId}`,
        { method: 'DELETE' }
      );
      return res.data;
    },
  },

  resources: {
    list: async (branchId?: string): Promise<
      Array<{
        id: string;
        branch_id?: string;
        name: string;
        resource_type: 'room' | 'device' | string;
        is_active?: boolean;
      }>
    > => {
      const url = branchId ? `/api/v1/resources?branchId=${encodeURIComponent(branchId)}` : '/api/v1/resources';
      const res = await request<Array<{ id: string; branch_id?: string; name: string; resource_type: string; is_active?: boolean }>>(url);
      return res.data || [];
    },
  },

  reception: {
    listQueue: async (params?: { branchId?: string; date?: string }): Promise<ReceptionQueueItem[]> => {
      const sp = new URLSearchParams();
      if (params?.branchId) sp.set('branchId', params.branchId);
      if (params?.date) sp.set('date', params.date);
      const q = sp.toString() ? `?${sp.toString()}` : '';
      const res = await request<ReceptionQueueItem[]>(`/api/v1/reception/queue${q}`);
      return res.data || [];
    },
    checkIn: async (data: {
      branchId?: string;
      patientId: string;
      patientName: string;
      patientPhone?: string;
      appointmentId?: string;
      doctorId?: string;
      doctorName: string;
      roomName: string;
      serviceCategory?: string;
      fitzpatrickScale?: string;
      allergies?: string[];
    }): Promise<ReceptionQueueItem> => {
      const res = await request<ReceptionQueueItem>('/api/v1/reception/queue', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    updateStatus: async (id: string, status: ReceptionQueueStatus): Promise<ReceptionQueueItem> => {
      const res = await request<ReceptionQueueItem>(`/api/v1/reception/queue/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      return res.data;
    },
  },

  inventory: {
    list: async (params?: { branchId?: string; category?: string; productType?: string; status?: string; search?: string }): Promise<InventoryItem[]> => {
      const query = new URLSearchParams();
      if (params?.branchId) query.set('branchId', params.branchId);
      if (params?.category) query.set('category', params.category);
      if (params?.productType) query.set('productType', params.productType);
      if (params?.status) query.set('status', params.status);
      if (params?.search) query.set('search', params.search);
      const url = `/api/v1/inventory${query.toString() ? `?${query.toString()}` : ''}`;
      const res = await request<InventoryItem[]>(url);
      return res.data;
    },
    create: async (data: Partial<InventoryItem>): Promise<InventoryItem> => {
      const res = await request<InventoryItem>('/api/v1/inventory', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    update: async (id: string, data: Partial<InventoryItem>): Promise<InventoryItem> => {
      const res = await request<InventoryItem>(`/api/v1/inventory/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    getCatalogOptions: async (): Promise<ProductCatalogOptions> => {
      const res = await request<ProductCatalogOptions>('/api/v1/inventory/catalog-options');
      return res.data;
    },
    updateCatalogOptions: async (
      data: Partial<ProductCatalogOptions> & { renamedCategories?: Array<{ from: string; to: string }> }
    ): Promise<ProductCatalogOptions> => {
      const res = await request<ProductCatalogOptions>('/api/v1/inventory/catalog-options', {
        method: 'PUT',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    adjust: async (data: {
      itemId: string;
      adjustmentType: 'damaged' | 'expired' | 'clinic_use' | 'restock' | 'tester' | 'audit_correction';
      quantityDelta: number;
      reason: string;
      batchNumber?: string;
    }): Promise<{ item: InventoryItem; adjustment: StockAdjustment }> => {
      const res = await request<{ item: InventoryItem; adjustment: StockAdjustment }>('/api/v1/inventory/adjust', {
        method: 'POST',
        idempotent: true,
        body: JSON.stringify(data),
      });
      return res.data;
    },
    listAdjustments: async (branchId?: string): Promise<StockAdjustment[]> => {
      const url =
        branchId && branchId !== 'all'
          ? `/api/v1/inventory/adjustments?branchId=${encodeURIComponent(branchId)}`
          : '/api/v1/inventory/adjustments';
      const res = await request<StockAdjustment[]>(url);
      return res.data;
    },
    listSuppliers: async (): Promise<Supplier[]> => {
      const res = await request<Supplier[]>('/api/v1/inventory/suppliers');
      return res.data;
    },
    createSupplier: async (data: Partial<Supplier>): Promise<Supplier> => {
      const res = await request<Supplier>('/api/v1/inventory/suppliers', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    updateSupplier: async (id: string, data: Partial<Supplier>): Promise<Supplier> => {
      const res = await request<Supplier>(`/api/v1/inventory/suppliers/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    deleteSupplier: async (id: string): Promise<{ deleted: boolean; id: string }> => {
      const res = await request<{ deleted: boolean; id: string }>(
        `/api/v1/inventory/suppliers/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
        }
      );
      return res.data;
    },
    listSupplierPayments: async (supplierId?: string): Promise<SupplierPayment[]> => {
      const url = supplierId
        ? `/api/v1/inventory/supplier-payments?supplierId=${encodeURIComponent(supplierId)}`
        : '/api/v1/inventory/supplier-payments';
      const res = await request<SupplierPayment[]>(url);
      return res.data;
    },
    paySupplier: async (
      supplierId: string,
      data: {
        amountBDT: number;
        method: PaymentMethod;
        transactionRef?: string;
        paidDate?: string;
        notes?: string;
        branchId?: string;
        recordExpense?: boolean;
      }
    ): Promise<{ supplier: Supplier; payment: SupplierPayment }> => {
      const res = await request<{ supplier: Supplier; payment: SupplierPayment }>(
        `/api/v1/inventory/suppliers/${encodeURIComponent(supplierId)}/payments`,
        {
          method: 'POST',
          idempotent: true,
          body: JSON.stringify(data),
        }
      );
      return res.data;
    },
    listPurchases: async (): Promise<PurchaseOrder[]> => {
      const res = await request<PurchaseOrder[]>('/api/v1/inventory/purchases');
      return res.data;
    },
    listGrns: async (): Promise<GoodsReceivedNote[]> => {
      const res = await request<GoodsReceivedNote[]>('/api/v1/inventory/grns');
      return res.data;
    },
    createPurchase: async (data: {
      supplierId: string;
      expectedDeliveryDate: string;
      invoiceNo?: string;
      items: Array<{ itemId: string; orderedQty: number; unitCostBDT: number }>;
      notes?: string;
    }): Promise<PurchaseOrder> => {
      const res = await request<PurchaseOrder>('/api/v1/inventory/purchases', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    payPurchase: async (
      poId: string,
      data: {
        amountBDT: number;
        method: PaymentMethod;
        transactionRef?: string;
        paidDate?: string;
        notes?: string;
        branchId?: string;
        recordExpense?: boolean;
      }
    ): Promise<{ po: PurchaseOrder; supplier: Supplier; payment: SupplierPayment }> => {
      const res = await request<{ po: PurchaseOrder; supplier: Supplier; payment: SupplierPayment }>(
        `/api/v1/inventory/purchases/${encodeURIComponent(poId)}/payments`,
        {
          method: 'POST',
          idempotent: true,
          body: JSON.stringify(data),
        }
      );
      return res.data;
    },
    returnPurchase: async (
      poId: string,
      data: {
        reason: string;
        items: Array<{ itemId: string; returnQty: number }>;
      }
    ): Promise<{ po: PurchaseOrder; purchaseReturn: PurchaseReturn }> => {
      const res = await request<{ po: PurchaseOrder; purchaseReturn: PurchaseReturn }>(
        `/api/v1/inventory/purchases/${encodeURIComponent(poId)}/return`,
        {
          method: 'POST',
          idempotent: true,
          body: JSON.stringify(data),
        }
      );
      return res.data;
    },
    receiveGRN: async (
      poId: string,
      data: {
        invoiceRefNumber?: string;
        notes?: string;
        items: Array<{
          itemId: string;
          batchNumber: string;
          expiryDate: string;
          receivedQty: number;
          condition?: 'good' | 'damaged';
        }>;
      }
    ): Promise<{ po: PurchaseOrder; grn: GoodsReceivedNote }> => {
      const res = await request<{ po: PurchaseOrder; grn: GoodsReceivedNote }>(`/api/v1/inventory/purchases/${poId}/receive`, {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
  },

  referrals: {
    list: async (params?: {
      search?: string;
      type?: string;
      status?: string;
      page?: number;
      limit?: number;
    }): Promise<{ data: ReferrerDto[]; total: number; page: number; limit: number }> => {
      const query = new URLSearchParams();
      if (params?.search) query.set('search', params.search);
      if (params?.type) query.set('type', params.type);
      if (params?.status) query.set('status', params.status);
      if (params?.page) query.set('page', String(params.page));
      if (params?.limit) query.set('limit', String(params.limit));
      const url = `/api/v1/referrals${query.toString() ? `?${query.toString()}` : ''}`;
      const res = await request<ReferrerDto[]>(url);
      return {
        data: res.data,
        total: (res.meta as any)?.total || res.data.length,
        page: (res.meta as any)?.page || 1,
        limit: (res.meta as any)?.limit || 20,
      };
    },
    get: async (id: string): Promise<ReferrerDto> => {
      const res = await request<ReferrerDto>(`/api/v1/referrals/${id}`);
      return res.data;
    },
    getDetail: async (id: string): Promise<ReferrerDetailSummaryDto> => {
      const res = await request<ReferrerDetailSummaryDto>(`/api/v1/referrals/${id}/detail`);
      return res.data;
    },
    create: async (data: CreateReferrerRequest): Promise<ReferrerDto> => {
      const res = await request<ReferrerDto>('/api/v1/referrals', {
        method: 'POST',
        idempotent: true,
        body: JSON.stringify(data),
      });
      return res.data;
    },
    update: async (id: string, data: UpdateReferrerRequest): Promise<ReferrerDto> => {
      const res = await request<ReferrerDto>(`/api/v1/referrals/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    assignPatientReferrer: async (
      patientId: string,
      data: AssignPatientReferrerRequest
    ): Promise<PatientReferralDto> => {
      const res = await request<PatientReferralDto>(`/api/v1/referrals/patients/${patientId}/assign`, {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    getPatientReferralHistory: async (
      patientId: string
    ): Promise<{ current: PatientReferralDto | null; history: PatientReferralDto[] }> => {
      const res = await request<{ current: PatientReferralDto | null; history: PatientReferralDto[] }>(
        `/api/v1/referrals/patients/${patientId}/history`
      );
      return res.data;
    },
  },

  commissions: {
    list: async (params?: {
      referrerId?: string;
      patientId?: string;
      status?: string;
      kind?: string;
    }): Promise<CommissionDto[]> => {
      const query = new URLSearchParams();
      if (params?.referrerId) query.set('referrerId', params.referrerId);
      if (params?.patientId) query.set('patientId', params.patientId);
      if (params?.status) query.set('status', params.status);
      if (params?.kind) query.set('kind', params.kind);
      const url = `/api/v1/commissions${query.toString() ? `?${query.toString()}` : ''}`;
      const res = await request<CommissionDto[]>(url);
      return res.data;
    },
    approve: async (commissionIds: string[]): Promise<CommissionDto[]> => {
      const res = await request<CommissionDto[]>('/api/v1/commissions/approve', {
        method: 'POST',
        body: JSON.stringify({ commissionIds }),
      });
      return res.data;
    },
    listRules: async (params?: { isActive?: boolean; referrerType?: string }): Promise<CommissionRuleDto[]> => {
      const query = new URLSearchParams();
      if (params?.isActive !== undefined) query.set('isActive', String(params.isActive));
      if (params?.referrerType) query.set('referrerType', params.referrerType);
      const url = `/api/v1/commissions/rules${query.toString() ? `?${query.toString()}` : ''}`;
      const res = await request<CommissionRuleDto[]>(url);
      return res.data;
    },
    createRule: async (data: CreateCommissionRuleRequest): Promise<CommissionRuleDto> => {
      const res = await request<CommissionRuleDto>('/api/v1/commissions/rules', {
        method: 'POST',
        idempotent: true,
        body: JSON.stringify(data),
      });
      return res.data;
    },
    updateRule: async (
      id: string,
      data: Partial<CreateCommissionRuleRequest>
    ): Promise<CommissionRuleDto> => {
      const res = await request<CommissionRuleDto>(`/api/v1/commissions/rules/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    listPayouts: async (params?: { referrerId?: string }): Promise<CommissionPayoutDto[]> => {
      const query = new URLSearchParams();
      if (params?.referrerId) query.set('referrerId', params.referrerId);
      const url = `/api/v1/commissions/payouts${query.toString() ? `?${query.toString()}` : ''}`;
      const res = await request<CommissionPayoutDto[]>(url);
      return res.data;
    },
    createPayout: async (data: CreatePayoutRequest): Promise<CommissionPayoutDto> => {
      const res = await request<CommissionPayoutDto>('/api/v1/commissions/payouts', {
        method: 'POST',
        idempotent: true,
        body: JSON.stringify(data),
      });
      return res.data;
    },
    processOutbox: async (): Promise<{ processed: number; commissionsCreated: number; reversalsCreated: number }> => {
      const res = await request<{ processed: number; commissionsCreated: number; reversalsCreated: number }>(
        '/api/v1/commissions/process-outbox',
        { method: 'POST' }
      );
      return res.data;
    },
  },

  auditEvents: {
    list: async (): Promise<AuditEvent[]> => {
      const res = await request<AuditEvent[]>('/api/v1/audit-events');
      return res.data;
    },
  },

  patientPortal: {
    getPortalData: async (
      patientId: string
    ): Promise<{
      patient: Patient;
      nextAppointment: Appointment | null;
      allAppointments: Appointment[];
      latestPrescription: Prescription | null;
      allPrescriptions: Prescription[];
      activePackages: TreatmentPackage[];
      invoices: Invoice[];
    }> => {
      const res = await request<{
        patient: Patient;
        nextAppointment: Appointment | null;
        allAppointments: Appointment[];
        latestPrescription: Prescription | null;
        allPrescriptions: Prescription[];
        activePackages: TreatmentPackage[];
        invoices: Invoice[];
      }>(`/api/v1/patient-portal/${patientId}`);
      return res.data;
    },
  },

  integration: {
    sms: {
      getConfig: async (): Promise<SmsGatewayConfig> => {
        const res = await request<SmsGatewayConfig>('/api/v1/integration/sms/config');
        return res.data;
      },
      updateConfig: async (data: Partial<SmsGatewayConfig>): Promise<SmsGatewayConfig> => {
        const res = await request<SmsGatewayConfig>('/api/v1/integration/sms/config', {
          method: 'PUT',
          body: JSON.stringify(data),
        });
        return res.data;
      },
      checkBalance: async (): Promise<{ balanceBDT: number; balanceCredits: number; lastCheckedAt: string }> => {
        const res = await request<{ balanceBDT: number; balanceCredits: number; lastCheckedAt: string }>('/api/v1/integration/sms/balance');
        return res.data;
      },
      getServerIp: async (): Promise<{ serverIp: string }> => {
        const res = await request<{ serverIp: string }>('/api/v1/integration/sms/server-ip');
        return res.data;
      },
      send: async (data: {
        recipientPhone: string;
        messageContent: string;
        messageType?: 'text' | 'unicode';
        label?: 'transactional' | 'promotional';
        senderId?: string;
        recipientName?: string;
        triggerEvent?: string;
        callTaskId?: string;
      }): Promise<{
        success: boolean;
        shootId: string;
        smsCount: number;
        charsCount: number;
        costBDT: number;
        remainingCredits: number;
        remainingBDT: number;
        gatewayResponse: string;
        errorCode?: string;
        errorTitle?: string;
        errorMessage?: string;
        fixInstruction?: string;
        serverIp?: string;
        log: SmsLogRecord;
      }> => {
        const res = await request<any>('/api/v1/integration/sms/send', {
          method: 'POST',
          body: JSON.stringify(data),
        });
        return res.data;
      },
      getLogs: async (): Promise<SmsLogRecord[]> => {
        const res = await request<SmsLogRecord[]>('/api/v1/integration/sms/logs');
        return res.data;
      },
      getTemplates: async (): Promise<SmsTemplate[]> => {
        const res = await request<SmsTemplate[]>('/api/v1/integration/sms/templates');
        return res.data;
      },
      updateTemplate: async (id: string, data: Partial<SmsTemplate>): Promise<SmsTemplate> => {
        const res = await request<SmsTemplate>(`/api/v1/integration/sms/templates/${id}`, {
          method: 'PUT',
          body: JSON.stringify(data),
        });
        return res.data;
      },
      createTemplate: async (data: Partial<SmsTemplate>): Promise<SmsTemplate> => {
        const res = await request<SmsTemplate>('/api/v1/integration/sms/templates', {
          method: 'POST',
          body: JSON.stringify(data),
        });
        return res.data;
      },
      deleteTemplate: async (id: string): Promise<{ deleted: boolean; id: string }> => {
        const res = await request<{ deleted: boolean; id: string }>(`/api/v1/integration/sms/templates/${id}`, {
          method: 'DELETE',
        });
        return res.data;
      },
    },
    email: {
      getConfig: async (): Promise<EmailGatewayConfig> => {
        const res = await request<EmailGatewayConfig>('/api/v1/integration/email/config');
        return res.data;
      },
      updateConfig: async (data: Partial<EmailGatewayConfig>): Promise<EmailGatewayConfig> => {
        const res = await request<EmailGatewayConfig>('/api/v1/integration/email/config', {
          method: 'PUT',
          body: JSON.stringify(data),
        });
        return res.data;
      },
      sendTest: async (data: { recipientEmail: string; subject?: string; content?: string }): Promise<{ success: boolean; message: string; diagnosticSteps: string[]; log: EmailLogRecord }> => {
        const res = await request<any>('/api/v1/integration/email/send-test', {
          method: 'POST',
          body: JSON.stringify(data),
        });
        return res.data;
      },
      getLogs: async (): Promise<EmailLogRecord[]> => {
        const res = await request<EmailLogRecord[]>('/api/v1/integration/email/logs');
        return res.data;
      },
      getTemplates: async (): Promise<EmailTemplate[]> => {
        const res = await request<EmailTemplate[]>('/api/v1/integration/email/templates');
        return res.data;
      },
      updateTemplate: async (id: string, data: Partial<EmailTemplate>): Promise<EmailTemplate> => {
        const res = await request<EmailTemplate>(`/api/v1/integration/email/templates/${id}`, {
          method: 'PUT',
          body: JSON.stringify(data),
        });
        return res.data;
      },
    },
  },
  users: {
    list: async (params?: {
      branchId?: string;
      role?: string;
      status?: string;
      search?: string;
      evaluationAssistant?: boolean;
    }): Promise<User[]> => {
      const searchParams = new URLSearchParams();
      if (params?.branchId) searchParams.set('branchId', params.branchId);
      if (params?.role) searchParams.set('role', params.role);
      if (params?.status) searchParams.set('status', params.status);
      if (params?.search) searchParams.set('search', params.search);
      if (params?.evaluationAssistant !== undefined) {
        searchParams.set('evaluationAssistant', params.evaluationAssistant ? 'true' : 'false');
      }
      const query = searchParams.toString() ? `?${searchParams.toString()}` : '';
      const res = await request<User[]>(`/api/v1/users${query}`);
      return res.data;
    },
    get: async (id: string): Promise<User> => {
      const res = await request<User>(`/api/v1/users/${id}`);
      return res.data;
    },
    create: async (data: Partial<User> & { password?: string }): Promise<User> => {
      const res = await request<User>('/api/v1/users', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    update: async (id: string, data: Partial<User>): Promise<User> => {
      const res = await request<User>(`/api/v1/users/${id}`, {
        method: 'PUT',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    toggleStatus: async (id: string, status: 'active' | 'inactive' | 'suspended', reason?: string): Promise<User> => {
      const res = await request<User>(`/api/v1/users/${id}/toggle-status`, {
        method: 'POST',
        body: JSON.stringify({ status, reason }),
      });
      return res.data;
    },
    resetPassword: async (id: string, tempPassword?: string): Promise<{ success: boolean; message: string; tempPassword: string; expiresInHours: number }> => {
      const res = await request<any>(`/api/v1/users/${id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ tempPassword }),
      });
      return res.data;
    },
    listRoles: async (): Promise<ClinicRoleDefinition[]> => {
      const res = await request<ClinicRoleDefinition[]>('/api/v1/users-roles');
      return res.data;
    },
    createRole: async (data: {
      id?: string;
      name: string;
      nameBn?: string;
      description?: string;
      permissions?: string[];
    }): Promise<ClinicRoleDefinition> => {
      const res = await request<ClinicRoleDefinition>('/api/v1/users-roles', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    updateRole: async (id: string, data: Partial<ClinicRoleDefinition>): Promise<ClinicRoleDefinition> => {
      const res = await request<ClinicRoleDefinition>(`/api/v1/users-roles/${id}`, {
        method: 'PUT',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    deleteRole: async (id: string): Promise<{ deleted: boolean; id: string }> => {
      const res = await request<{ deleted: boolean; id: string }>(`/api/v1/users-roles/${id}`, {
        method: 'DELETE',
      });
      return res.data;
    },
    getUserPermissions: async (userId: string): Promise<UserPermissionOverrides> => {
      const res = await request<UserPermissionOverrides>(`/api/v1/users/${userId}/permissions`);
      return res.data;
    },
    updateUserPermissions: async (
      userId: string,
      data: { allow: string[]; deny: string[]; reason?: string }
    ): Promise<UserPermissionOverrides> => {
      const res = await request<UserPermissionOverrides>(`/api/v1/users/${userId}/permissions`, {
        method: 'PUT',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    listRosters: async (params?: { branchId?: string; date?: string; role?: string }): Promise<StaffDutyRoster[]> => {
      const searchParams = new URLSearchParams();
      if (params?.branchId) searchParams.set('branchId', params.branchId);
      if (params?.date) searchParams.set('date', params.date);
      if (params?.role) searchParams.set('role', params.role);
      const query = searchParams.toString() ? `?${searchParams.toString()}` : '';
      const res = await request<StaffDutyRoster[]>(`/api/v1/users-rosters${query}`);
      return res.data;
    },
    saveRoster: async (data: Partial<StaffDutyRoster>): Promise<StaffDutyRoster> => {
      const res = await request<StaffDutyRoster>('/api/v1/users-rosters', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    listSecurityLogs: async (params?: { action?: string; status?: string; search?: string }): Promise<UserSecurityLog[]> => {
      const searchParams = new URLSearchParams();
      if (params?.action) searchParams.set('action', params.action);
      if (params?.status) searchParams.set('status', params.status);
      if (params?.search) searchParams.set('search', params.search);
      const query = searchParams.toString() ? `?${searchParams.toString()}` : '';
      const res = await request<UserSecurityLog[]>(`/api/v1/users-security-logs${query}`);
      return res.data;
    },
  },

  settings: {
    getGeneral: async (): Promise<ClinicGeneralSettings> => {
      const res = await request<ClinicGeneralSettings>('/api/v1/settings/general');
      return res.data;
    },
    updateGeneral: async (data: Partial<ClinicGeneralSettings>): Promise<ClinicGeneralSettings> => {
      const res = await request<ClinicGeneralSettings>('/api/v1/settings/general', {
        method: 'PUT',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    getScheduling: async (): Promise<ClinicSchedulingSettings> => {
      const res = await request<ClinicSchedulingSettings>('/api/v1/settings/scheduling');
      return res.data;
    },
    updateScheduling: async (data: Partial<ClinicSchedulingSettings>): Promise<ClinicSchedulingSettings> => {
      const res = await request<ClinicSchedulingSettings>('/api/v1/settings/scheduling', {
        method: 'PUT',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    getSecurity: async (): Promise<ClinicSecuritySettings> => {
      const res = await request<ClinicSecuritySettings>('/api/v1/settings/security');
      return res.data;
    },
    getPolicySummary: async (): Promise<ClinicPolicySummary> => {
      const res = await request<ClinicPolicySummary>('/api/v1/settings/policy-summary');
      return res.data;
    },
    getSystemHealth: async (): Promise<SystemHealthStatus> => {
      const res = await request<SystemHealthStatus>('/api/v1/settings/system-health');
      return res.data;
    },
    updateSecurity: async (data: Partial<ClinicSecuritySettings>): Promise<ClinicSecuritySettings> => {
      const res = await request<ClinicSecuritySettings>('/api/v1/settings/security', {
        method: 'PUT',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    listBackups: async (): Promise<BackupRecord[]> => {
      const res = await request<BackupRecord[]>('/api/v1/settings/backups');
      return res.data;
    },
    createBackup: async (backupType: 'manual' | 'auto_daily' = 'manual'): Promise<BackupRecord> => {
      const res = await request<BackupRecord>('/api/v1/settings/backups/create', {
        method: 'POST',
        body: JSON.stringify({ backupType }),
      });
      return res.data;
    },
    restoreBackup: async (id: string): Promise<{ success: boolean; message: string; recordsRestored: number; restoredAt: string }> => {
      const res = await request<any>(`/api/v1/settings/backups/restore/${id}`, {
        method: 'POST',
      });
      return res.data;
    },
    listSessions: async (): Promise<ActiveSessionRecord[]> => {
      const res = await request<ActiveSessionRecord[]>('/api/v1/settings/sessions');
      return res.data;
    },
    revokeSession: async (id: string): Promise<{ success: boolean; message: string }> => {
      const res = await request<any>(`/api/v1/settings/sessions/revoke/${id}`, {
        method: 'POST',
      });
      return res.data;
    },
    revokeAllSessions: async (): Promise<{ success: boolean; message: string }> => {
      const res = await request<any>('/api/v1/settings/sessions/revoke-all', {
        method: 'POST',
      });
      return res.data;
    },
  },

  staffDirectory: {
    list: async (params?: { search?: string; status?: string }): Promise<StaffDirectoryEmployee[]> => {
      const q = new URLSearchParams();
      if (params?.search) q.set('search', params.search);
      if (params?.status) q.set('status', params.status);
      const url = `/api/v1/staff-directory${q.toString() ? `?${q.toString()}` : ''}`;
      const res = await request<StaffDirectoryEmployee[]>(url);
      return res.data || [];
    },
    upsert: async (data: {
      id?: string;
      employeeId: string;
      fullName: string;
      department?: string;
      designation?: string;
      phone?: string;
      branchName?: string;
      status?: 'active' | 'inactive';
      notes?: string;
    }): Promise<StaffDirectoryEmployee> => {
      const res = await request<StaffDirectoryEmployee>('/api/v1/staff-directory', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    bulkImport: async (
      rows: Array<{
        employeeId: string;
        fullName: string;
        department?: string;
        designation?: string;
        phone?: string;
        branchName?: string;
        status?: 'active' | 'inactive';
      }>
    ): Promise<{ totalProcessed: number; inserted: number; updated: number; skipped: number }> => {
      const res = await request<{
        totalProcessed: number;
        inserted: number;
        updated: number;
        skipped: number;
      }>('/api/v1/staff-directory/bulk-import', {
        method: 'POST',
        body: JSON.stringify({ rows }),
      });
      return res.data;
    },
    toggleStatus: async (id: string, status: 'active' | 'inactive'): Promise<StaffDirectoryEmployee> => {
      const res = await request<StaffDirectoryEmployee>(`/api/v1/staff-directory/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      return res.data;
    },
    remove: async (id: string): Promise<{ deleted: boolean; id: string }> => {
      const res = await request<{ deleted: boolean; id: string }>(`/api/v1/staff-directory/${id}`, {
        method: 'DELETE',
      });
      return res.data;
    },
    verifyForDiscount: async (
      employeeId: string,
      discountType: 'staff_own' | 'staff_refer'
    ): Promise<StaffDiscountVerifyResult> => {
      const q = new URLSearchParams({
        employeeId: employeeId.trim(),
        discountType,
      });
      const res = await request<StaffDiscountVerifyResult>(`/api/v1/staff-directory/verify?${q.toString()}`);
      return res.data;
    },
  },

  store: {
    listItems: async (params?: {
      branchId?: string;
      category?: string;
      status?: string;
      search?: string;
    }): Promise<StoreItem[]> => {
      const sp = new URLSearchParams();
      if (params?.branchId) sp.set('branchId', params.branchId);
      if (params?.category) sp.set('category', params.category);
      if (params?.status) sp.set('status', params.status);
      if (params?.search) sp.set('search', params.search);
      const q = sp.toString() ? `?${sp.toString()}` : '';
      const res = await request<StoreItem[]>(`/api/v1/store/items${q}`);
      return res.data;
    },
    createItem: async (data: {
      name: string;
      category: StoreItemCategory;
      subCategory?: string;
      unit: StoreItemUnit;
      currentStock: number;
      reorderLevel: number;
      unitCostBDT: number;
      vendorName?: string;
      storageLocation?: string;
      expiryDate?: string;
      branchId?: string;
    }): Promise<StoreItem> => {
      const res = await request<StoreItem>('/api/v1/store/items', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    updateItem: async (
      id: string,
      data: Partial<
        Pick<
          StoreItem,
          'name' | 'category' | 'subCategory' | 'unit' | 'reorderLevel' | 'unitCostBDT' | 'vendorName' | 'storageLocation' | 'expiryDate' | 'isActive'
        >
      >
    ): Promise<StoreItem> => {
      const res = await request<StoreItem>(`/api/v1/store/items/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    stockIn: async (
      id: string,
      data: {
        quantity: number;
        unitCostBDT?: number;
        vendorName?: string;
        referenceNo?: string;
        notes?: string;
        recordExpense?: boolean;
        paymentMethod?: PaymentMethod;
      }
    ): Promise<{ item: StoreItem; ledgerEntry: StoreLedgerEntry }> => {
      const res = await request<{ item: StoreItem; ledgerEntry: StoreLedgerEntry }>(
        `/api/v1/store/items/${id}/stock-in`,
        {
          method: 'POST',
          idempotent: true,
          body: JSON.stringify(data),
        }
      );
      return res.data;
    },
    adjustItem: async (
      id: string,
      data: {
        adjustmentType: 'damaged' | 'expired' | 'wastage' | 'audit_correction';
        quantityDelta: number;
        reason: string;
      }
    ): Promise<{ item: StoreItem; ledgerEntry: StoreLedgerEntry }> => {
      const res = await request<{ item: StoreItem; ledgerEntry: StoreLedgerEntry }>(
        `/api/v1/store/items/${id}/adjust`,
        {
          method: 'POST',
          idempotent: true,
          body: JSON.stringify(data),
        }
      );
      return res.data;
    },
    listRequisitions: async (params?: {
      branchId?: string;
      status?: string;
    }): Promise<StoreRequisition[]> => {
      const sp = new URLSearchParams();
      if (params?.branchId) sp.set('branchId', params.branchId);
      if (params?.status) sp.set('status', params.status);
      const q = sp.toString() ? `?${sp.toString()}` : '';
      const res = await request<StoreRequisition[]>(`/api/v1/store/requisitions${q}`);
      return res.data;
    },
    createRequisition: async (data: {
      department: string;
      roomNumber?: string;
      priority: 'normal' | 'urgent';
      notes?: string;
      branchId?: string;
      items: Array<{ itemId: string; requestedQty: number }>;
    }): Promise<StoreRequisition> => {
      const res = await request<StoreRequisition>('/api/v1/store/requisitions', {
        method: 'POST',
        idempotent: true,
        body: JSON.stringify(data),
      });
      return res.data;
    },
    approveRequisition: async (
      id: string,
      data: {
        decision: 'approve' | 'reject';
        rejectionReason?: string;
        approvedQuantities?: Record<string, number>;
      }
    ): Promise<StoreRequisition> => {
      const res = await request<StoreRequisition>(`/api/v1/store/requisitions/${id}/approve`, {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    issueRequisition: async (
      id: string,
      data: {
        issueQuantities?: Record<string, number>;
        notes?: string;
      }
    ): Promise<StoreRequisition> => {
      const res = await request<StoreRequisition>(`/api/v1/store/requisitions/${id}/issue`, {
        method: 'POST',
        idempotent: true,
        body: JSON.stringify(data),
      });
      return res.data;
    },
    confirmReceipt: async (id: string): Promise<StoreRequisition> => {
      const res = await request<StoreRequisition>(`/api/v1/store/requisitions/${id}/confirm-receipt`, {
        method: 'POST',
      });
      return res.data;
    },
    listInstruments: async (params?: {
      branchId?: string;
      custodyStatus?: string;
      condition?: string;
      search?: string;
    }): Promise<StoreInstrument[]> => {
      const sp = new URLSearchParams();
      if (params?.branchId) sp.set('branchId', params.branchId);
      if (params?.custodyStatus) sp.set('custodyStatus', params.custodyStatus);
      if (params?.condition) sp.set('condition', params.condition);
      if (params?.search) sp.set('search', params.search);
      const q = sp.toString() ? `?${sp.toString()}` : '';
      const res = await request<StoreInstrument[]>(`/api/v1/store/instruments${q}`);
      return res.data;
    },
    createInstrument: async (data: {
      name: string;
      category?: string;
      serialNumber?: string;
      purchaseCostBDT: number;
      assignedRoom?: string;
      assignedToUserName?: string;
      notes?: string;
      branchId?: string;
    }): Promise<StoreInstrument> => {
      const res = await request<StoreInstrument>('/api/v1/store/instruments', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    assignInstrument: async (
      id: string,
      data: {
        assignedRoom: string;
        assignedToUserId?: string;
        assignedToUserName: string;
        notes?: string;
      }
    ): Promise<StoreInstrument> => {
      const res = await request<StoreInstrument>(`/api/v1/store/instruments/${id}/assign`, {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    returnInstrument: async (
      id: string,
      data: {
        condition: 'good' | 'under_repair' | 'damaged';
        notes?: string;
      }
    ): Promise<StoreInstrument> => {
      const res = await request<StoreInstrument>(`/api/v1/store/instruments/${id}/return`, {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    updateInstrumentStatus: async (
      id: string,
      data: {
        condition: InstrumentCondition;
        notes?: string;
      }
    ): Promise<StoreInstrument> => {
      const res = await request<StoreInstrument>(`/api/v1/store/instruments/${id}/status`, {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.data;
    },
    getLedger: async (params?: {
      branchId?: string;
      movementType?: string;
      search?: string;
    }): Promise<{ entries: StoreLedgerEntry[]; summary: StoreLedgerSummary }> => {
      const sp = new URLSearchParams();
      if (params?.branchId) sp.set('branchId', params.branchId);
      if (params?.movementType) sp.set('movementType', params.movementType);
      if (params?.search) sp.set('search', params.search);
      const q = sp.toString() ? `?${sp.toString()}` : '';
      const res = await request<{ entries: StoreLedgerEntry[]; summary: StoreLedgerSummary }>(
        `/api/v1/store/ledger${q}`
      );
      return res.data;
    },
  },
  assistantEvaluations: {
    list: async (params?: {
      branchId?: string;
      assistantId?: string;
      doctorId?: string;
      patientId?: string;
      fromDate?: string;
      toDate?: string;
      onlyCritical?: boolean;
      search?: string;
    }): Promise<AssistantEvaluation[]> => {
      const sp = new URLSearchParams();
      if (params?.branchId) sp.set('branchId', params.branchId);
      if (params?.assistantId) sp.set('assistantId', params.assistantId);
      if (params?.doctorId) sp.set('doctorId', params.doctorId);
      if (params?.patientId) sp.set('patientId', params.patientId);
      if (params?.fromDate) sp.set('fromDate', params.fromDate);
      if (params?.toDate) sp.set('toDate', params.toDate);
      if (params?.onlyCritical) sp.set('onlyCritical', 'true');
      if (params?.search) sp.set('search', params.search);
      const q = sp.toString() ? `?${sp.toString()}` : '';
      const res = await request<AssistantEvaluation[]>(`/api/v1/assistant-evaluations${q}`);
      return res.data;
    },
    summary: async (params?: {
      branchId?: string;
      assistantId?: string;
      fromDate?: string;
      toDate?: string;
    }): Promise<AssistantEvaluationSummaryItem[]> => {
      const sp = new URLSearchParams();
      if (params?.branchId) sp.set('branchId', params.branchId);
      if (params?.assistantId) sp.set('assistantId', params.assistantId);
      if (params?.fromDate) sp.set('fromDate', params.fromDate);
      if (params?.toDate) sp.set('toDate', params.toDate);
      const q = sp.toString() ? `?${sp.toString()}` : '';
      const res = await request<AssistantEvaluationSummaryItem[]>(
        `/api/v1/assistant-evaluations/summary${q}`
      );
      return res.data;
    },
    create: async (data: {
      branchId?: string;
      assistantId: string;
      assistantName: string;
      assistantNameBn?: string;
      assistantDesignation?: string;
      patientId: string;
      patientCode?: string;
      patientName: string;
      consultationId?: string;
      packageDeductionId?: string;
      treatmentName?: string;
      evaluationDate: string;
      scores: AssistantEvaluationScores;
      comments?: string;
      hasCriticalIncident: boolean;
      incidentCategory?: CriticalIncidentCategory;
      incidentSeverity?: CriticalIncidentSeverity;
      criticalIncidentReport?: string;
      incidentEscalatedToAdmin?: boolean;
    }): Promise<AssistantEvaluation> => {
      const res = await request<AssistantEvaluation>('/api/v1/assistant-evaluations', {
        method: 'POST',
        idempotent: true,
        body: JSON.stringify(data),
      });
      return res.data;
    },
    resolveIncident: async (
      id: string,
      data: { status: 'acknowledged' | 'resolved'; resolutionNote?: string }
    ): Promise<AssistantEvaluation> => {
      const res = await request<AssistantEvaluation>(
        `/api/v1/assistant-evaluations/${id}/resolve-incident`,
        {
          method: 'POST',
          body: JSON.stringify(data),
        }
      );
      return res.data;
    },
  },
};
