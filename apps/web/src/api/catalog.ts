import { api } from './client.js';
import type {
  TreatmentCategoryDto,
  TreatmentServiceDto,
  TreatmentFollowupRuleDto,
  FoodLifestyleGuidanceDto,
  CreateTreatmentServiceRequest,
  UpdateTreatmentServiceRequest,
  CreateFollowupRuleRequest,
  CreateGuidanceRequest,
  UpdateGuidanceRequest,
} from '@suoxi/shared-types';

function normalizeCategory(raw: any): TreatmentCategoryDto {
  return {
    id: String(raw?.id || ''),
    code: String(raw?.code || ''),
    name: String(raw?.name || ''),
    name_bn: raw?.name_bn ?? raw?.nameBn ?? undefined,
    description: raw?.description ?? '',
    sort_order: Number(raw?.sort_order ?? raw?.sortOrder ?? 0),
    is_active:
      raw?.is_active !== undefined
        ? Boolean(raw.is_active)
        : raw?.isActive !== undefined
        ? Boolean(raw.isActive)
        : true,
    created_at: raw?.created_at ?? raw?.createdAt,
  };
}

function normalizeFollowupRule(raw: any): TreatmentFollowupRuleDto {
  return {
    id: String(raw?.id || ''),
    service_id: String(raw?.service_id ?? raw?.treatmentId ?? raw?.treatment_id ?? ''),
    interval_days: Number(raw?.interval_days ?? raw?.delayDays ?? raw?.delay_days ?? 14),
    max_followups: Number(raw?.max_followups ?? raw?.maxFollowups ?? 1),
    instructions: raw?.instructions || undefined,
    instructions_bn: raw?.instructions_bn ?? raw?.instructionsBn ?? undefined,
    needs_clinical_approval: Boolean(raw?.needs_clinical_approval ?? raw?.needsClinicalApproval ?? false),
    approved_by: raw?.approved_by ?? raw?.approvedBy,
    approver_name: raw?.approver_name ?? raw?.approverName,
    created_at: raw?.created_at ?? raw?.createdAt ?? new Date().toISOString(),
    updated_at: raw?.updated_at ?? raw?.updatedAt,
  };
}

function normalizeTreatment(raw: any): TreatmentServiceDto {
  const meta = raw?.metadata && typeof raw.metadata === 'object' ? raw.metadata : {};
  const rawPrice = raw?.base_price ?? raw?.basePriceBDT ?? 0;
  return {
    id: String(raw?.id || ''),
    service_code: String(raw?.service_code ?? raw?.code ?? ''),
    category_id: String(raw?.category_id ?? raw?.categoryId ?? ''),
    category_code: raw?.category_code ?? raw?.categoryCode ?? undefined,
    category_name: raw?.category_name ?? raw?.categoryName ?? undefined,
    name: String(raw?.name || ''),
    name_bn: raw?.name_bn ?? raw?.nameBn ?? undefined,
    description: raw?.description ?? undefined,
    base_price: String(rawPrice),
    default_duration_minutes: Number(raw?.default_duration_minutes ?? raw?.defaultDurationMinutes ?? 30),
    default_followup_days: Number(raw?.default_followup_days ?? raw?.defaultFollowupDays ?? meta?.defaultFollowupDays ?? 14),
    requires_clinical_approval: Boolean(raw?.requires_clinical_approval ?? raw?.requiresDoctor ?? false),
    is_active:
      raw?.is_active !== undefined
        ? Boolean(raw.is_active)
        : raw?.isActive !== undefined
        ? Boolean(raw.isActive)
        : true,
    allowed_resource_ids: Array.isArray(raw?.allowed_resource_ids)
      ? raw.allowed_resource_ids
      : Array.isArray(raw?.allowedResourceIds)
      ? raw.allowedResourceIds
      : Array.isArray(meta?.allowedResourceIds)
      ? meta.allowedResourceIds
      : [],
    allowed_resources: raw?.allowed_resources,
    followup_rules: Array.isArray(raw?.followup_rules)
      ? raw.followup_rules.map(normalizeFollowupRule)
      : undefined,
    created_at: raw?.created_at ?? raw?.createdAt ?? new Date().toISOString(),
    updated_at: raw?.updated_at ?? raw?.updatedAt,
  };
}

export const catalogApi = {
  // Categories
  getCategories: async () => {
    const res = await api.get<any[]>('/catalog/categories');
    return Array.isArray(res) ? res.map(normalizeCategory) : [];
  },

  createCategory: async (data: {
    name: string;
    name_bn?: string;
    code?: string;
    description?: string;
  }) => {
    const res = await api.post<any>('/catalog/categories', data);
    return normalizeCategory(res);
  },

  updateCategory: async (
    id: string,
    data: { name?: string; name_bn?: string; description?: string; is_active?: boolean }
  ) => {
    const res = await api.patch<any>(`/catalog/categories/${id}`, data);
    return normalizeCategory(res);
  },

  deleteCategory: (id: string) =>
    api.delete<{ deleted: boolean; id: string }>(`/catalog/categories/${id}`),

  // Resources (Rooms & Devices)
  getResources: (branchId?: string) =>
    api.get<Array<{ id: string; name: string; resource_type: 'room' | 'device' | string; branch_id?: string }>>(
      branchId ? `/resources?branchId=${encodeURIComponent(branchId)}` : '/resources'
    ),

  // Treatments
  listTreatments: async (params?: { categoryId?: string; activeOnly?: boolean; search?: string }) => {
    const query = new URLSearchParams();
    if (params?.categoryId && params.categoryId !== 'all') query.set('categoryId', params.categoryId);
    if (params?.activeOnly) query.set('activeOnly', 'true');
    if (params?.search) query.set('search', params.search);
    const qs = query.toString();
    const res = await api.get<any[]>(qs ? `/catalog/treatments?${qs}` : '/catalog/treatments');
    return Array.isArray(res) ? res.map(normalizeTreatment) : [];
  },

  getTreatment: async (id: string) => {
    const res = await api.get<any>(`/catalog/treatments/${id}`);
    return normalizeTreatment(res);
  },

  createTreatment: async (data: CreateTreatmentServiceRequest) => {
    const res = await api.post<any>('/catalog/treatments', data);
    return normalizeTreatment(res);
  },

  updateTreatment: async (id: string, data: UpdateTreatmentServiceRequest) => {
    const res = await api.patch<any>(`/catalog/treatments/${id}`, data);
    return normalizeTreatment(res);
  },

  deleteTreatment: (id: string) =>
    api.delete<{ deleted: boolean; id: string }>(`/catalog/treatments/${id}`),

  // Follow-up Rules
  getFollowupRules: async (serviceId: string) => {
    const res = await api.get<any[]>(`/catalog/treatments/${serviceId}/followup-rules`);
    return Array.isArray(res) ? res.map(normalizeFollowupRule) : [];
  },

  createFollowupRule: async (serviceId: string, data: CreateFollowupRuleRequest) => {
    const res = await api.post<any>(`/catalog/treatments/${serviceId}/followup-rules`, data);
    return normalizeFollowupRule(res);
  },

  deleteFollowupRule: (serviceId: string, ruleId: string) =>
    api.delete<{ deleted: boolean; id: string }>(`/catalog/treatments/${serviceId}/followup-rules/${ruleId}`),

  // Guidance Library
  listGuidance: (params?: { serviceId?: string; status?: string }) => {
    const query = new URLSearchParams();
    if (params?.serviceId) query.set('serviceId', params.serviceId);
    if (params?.status && params.status !== 'all') query.set('status', params.status);
    const qs = query.toString();
    return api.get<FoodLifestyleGuidanceDto[]>(qs ? `/catalog/guidance?${qs}` : '/catalog/guidance');
  },

  getGuidance: (id: string) => api.get<FoodLifestyleGuidanceDto>(`/catalog/guidance/${id}`),

  createGuidance: (data: CreateGuidanceRequest) =>
    api.post<FoodLifestyleGuidanceDto>('/catalog/guidance', data),

  updateGuidance: (id: string, data: UpdateGuidanceRequest) =>
    api.patch<FoodLifestyleGuidanceDto>(`/catalog/guidance/${id}`, data),

  submitGuidance: (id: string) =>
    api.post<FoodLifestyleGuidanceDto>(`/catalog/guidance/${id}/submit`, {}),

  approveGuidance: (id: string) =>
    api.post<FoodLifestyleGuidanceDto>(`/catalog/guidance/${id}/approve`, {}),
};
