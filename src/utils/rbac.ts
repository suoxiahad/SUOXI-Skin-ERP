/**
 * SUOXI Skin Care & Aesthetic Center CRM
 * Client-side RBAC helpers aligned with server/auth/rbacMiddleware.ts
 */

import type { User, UserRole } from '../types/index.ts';
import { isMenuViewGranted } from './permissionCatalog.ts';

export const CLIENT_ROLE_DEFAULT_PERMISSIONS: Record<string, string[]> = {
  super_admin: ['*'],
  admin_manager: [
    'patients:*',
    'appointments:*',
    'catalog:*',
    'consultations:read',
    'prescriptions:read',
    'sessions:*',
    'billing:*',
    'invoices:*',
    'payments:*',
    'refunds:*',
    'packages:*',
    'inventory:*',
    'suppliers:*',
    'purchase_orders:*',
    'referrals:*',
    'call_center:*',
    'notifications:*',
    'reports:*',
    'users:read',
    'users:create',
    'users:update',
    'users:roles',
    'users:security',
    'settings:read',
    'settings:update',
    'audit:read',
    'files:*',
    'portal_accounts:*',
    'store:*',
    'evaluations:*',
  ],
  doctor: [
    'patients:read',
    'patients:update',
    'appointments:read',
    'appointments:update',
    'catalog:read',
    'consultations:*',
    'prescriptions:*',
    'rx_protocols:*',
    'sessions:*',
    'packages:read',
    'files:read',
    'files:upload',
    'reports:read',
    'store:read',
    'store:request',
    'evaluations:read',
    'evaluations:create',
  ],
  receptionist: [
    'patients:read',
    'patients:create',
    'patients:update',
    'appointments:*',
    'catalog:read',
    'packages:read',
    'invoices:read',
    'call_center:read',
    'call_center:update',
    'files:read',
    'files:upload',
    'portal_accounts:*',
    'store:request',
  ],
  therapist: [
    'patients:read',
    'appointments:read',
    'catalog:read',
    'sessions:*',
    'packages:read',
    'packages:deduct',
    'inventory:read',
    'files:read',
    'files:upload',
    'store:read',
    'store:request',
    'evaluations:own',
  ],
  cashier: [
    'patients:read',
    'appointments:read',
    'catalog:read',
    'billing:*',
    'invoices:*',
    'payments:*',
    'refunds:request',
    'packages:read',
    'packages:create',
    'packages:payment',
    'daily_closing:*',
    'referrals:read',
    'referrals:payout',
    'reports:read',
    'store:request',
  ],
  inventory_manager: [
    'inventory:*',
    'suppliers:*',
    'purchase_orders:*',
    'reports:read',
    'store:*',
  ],
  call_center: [
    'patients:read',
    'appointments:read',
    'appointments:create',
    'appointments:update',
    'call_center:*',
    'notifications:read',
    'notifications:send',
    'store:request',
  ],
  patient: [],
};

export function getEffectivePermissions(user: User | null | undefined): string[] {
  if (!user) return [];
  if (user.role === 'super_admin') return ['*'];
  if (Array.isArray(user.permissions)) {
    return user.permissions;
  }
  return CLIENT_ROLE_DEFAULT_PERMISSIONS[user.role] || [];
}

export function hasPermission(user: User | null | undefined, required: string): boolean {
  if (!user) return false;
  const granted = getEffectivePermissions(user);
  if (granted.includes('*')) return true;
  if (granted.includes(required)) return true;
  const [domain] = required.split(':');
  if (domain && granted.includes(`${domain}:*`)) return true;
  return false;
}

export function hasAnyPermission(user: User | null | undefined, codes: string[]): boolean {
  if (!user) return false;
  return codes.some((code) => hasPermission(user, code));
}

export function canAccessView(user: User | null | undefined, viewId: string): boolean {
  if (viewId === 'login') return true;
  if (!user) return false;
  if (user.role === 'super_admin') return true;
  return isMenuViewGranted(getEffectivePermissions(user), viewId, user.role);
}

export function resolveEffectiveViewId(params: {
  view: string;
  packageTab?: 'list' | 'sessions' | 'create';
  addTreatment?: boolean;
  addCategory?: boolean;
  addPackage?: boolean;
}): string {
  if (params.view === 'treatments') {
    if (params.addTreatment) return 'add-treatment';
    if (params.addCategory) return 'add-category';
    return 'treatment-list';
  }
  if (params.view === 'sessions') {
    if (params.addPackage || params.packageTab === 'create') return 'add-package';
    if (params.packageTab === 'sessions') return 'patient-sessions';
    return 'package-list';
  }
  return params.view;
}

export function canAccessRouteState(
  user: User | null | undefined,
  params: {
    view: string;
    packageTab?: 'list' | 'sessions' | 'create';
    addTreatment?: boolean;
    addCategory?: boolean;
    addPackage?: boolean;
  }
): boolean {
  return canAccessView(user, resolveEffectiveViewId(params));
}

export function getDefaultHomePathForUser(user: User | null | undefined): string {
  if (!user) return '/login';
  if (user.role === 'patient') return '/portal';

  const preferredByRole: Record<string, string> = {
    super_admin: '/dashboard',
    admin_manager: '/dashboard',
    doctor: '/consultation/desk',
    receptionist: '/crm/reception',
    therapist: '/packages/sessions',
    cashier: '/billing/counter',
    inventory_manager: '/inventory/stock',
    call_center: '/crm/followups',
  };

  const preferred = preferredByRole[user.role];
  if (preferred) {
    const viewMap: Record<string, string> = {
      '/dashboard': 'dashboard',
      '/consultation/desk': 'consultation-desk',
      '/crm/reception': 'reception-checkin',
      '/packages/sessions': 'patient-sessions',
      '/billing/counter': 'billing-counter',
      '/inventory/stock': 'inventory-stock',
      '/crm/followups': 'call-center',
    };
    if (canAccessView(user, viewMap[preferred] || 'dashboard')) {
      return preferred;
    }
  }

  const fallbackCandidates: Array<{ view: string; path: string }> = [
    { view: 'dashboard', path: '/dashboard' },
    { view: 'reception-checkin', path: '/crm/reception' },
    { view: 'appointments', path: '/crm/appointments' },
    { view: 'call-center', path: '/crm/followups' },
    { view: 'patients', path: '/crm/patients' },
    { view: 'treatment-list', path: '/treatments' },
    { view: 'add-treatment', path: '/treatments/new' },
    { view: 'add-category', path: '/treatments/categories' },
    { view: 'package-list', path: '/packages' },
    { view: 'patient-sessions', path: '/packages/sessions' },
    { view: 'add-package', path: '/packages/new' },
    { view: 'consultation-desk', path: '/consultation/desk' },
    { view: 'prescription-list', path: '/consultation/prescriptions' },
    { view: 'medical-documents', path: '/consultation/documents' },
    { view: 'rx-protocols', path: '/consultation/protocols' },
    { view: 'assistant-evaluations', path: '/consultation/assistant-evaluations' },
    { view: 'billing-counter', path: '/billing/counter' },
    { view: 'billing-invoices', path: '/billing/invoices' },
    { view: 'billing-refunds', path: '/billing/refunds' },
    { view: 'billing-closing', path: '/billing/closing' },
    { view: 'billing-sales-report', path: '/billing/sales-report' },
    { view: 'inventory-stock', path: '/inventory/stock' },
    { view: 'inventory-products', path: '/inventory/products' },
    { view: 'inventory-purchases', path: '/inventory/purchases' },
    { view: 'inventory-adjustments', path: '/inventory/adjustments' },
    { view: 'inventory-suppliers', path: '/inventory/suppliers' },
    { view: 'store-stock', path: '/store/stock' },
    { view: 'store-requisitions', path: '/store/requisitions' },
    { view: 'store-instruments', path: '/store/instruments' },
    { view: 'store-ledger', path: '/store/ledger' },
    { view: 'referrals-directory', path: '/referrals/directory' },
    { view: 'referrals-commissions', path: '/referrals/commissions' },
    { view: 'referrals-rules', path: '/referrals/rules' },
    { view: 'referrals-payouts', path: '/referrals/payouts' },
    { view: 'integration-sms', path: '/integration/sms' },
    { view: 'integration-email', path: '/integration/email' },
    { view: 'users-staff', path: '/users/staff' },
    { view: 'users-roles', path: '/users/roles' },
    { view: 'users-doctors', path: '/users/doctors' },
    { view: 'users-roster', path: '/users/roster' },
    { view: 'users-security', path: '/users/security' },
    { view: 'settings-general', path: '/settings/general' },
    { view: 'settings-access-control', path: '/settings/access-control' },
    { view: 'settings-security', path: '/settings/security' },
    { view: 'settings-scheduling', path: '/settings/scheduling' },
    { view: 'settings-backup', path: '/settings/backup' },
  ];

  for (const candidate of fallbackCandidates) {
    if (canAccessView(user, candidate.view)) {
      return candidate.path;
    }
  }

  return '/crm/appointments';
}

export function canSearchPatients(user: User | null | undefined): boolean {
  return hasPermission(user, 'patients:read');
}

export function canCreatePatient(user: User | null | undefined): boolean {
  return hasPermission(user, 'patients:create');
}

export function canEditPatient(user: User | null | undefined): boolean {
  return hasPermission(user, 'patients:update');
}

export function canBookAppointment(user: User | null | undefined): boolean {
  return hasPermission(user, 'appointments:create');
}

export function canEditAppointment(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['appointments:create', 'appointments:update', 'appointments:*', 'patients:create']);
}

export function canManageBilling(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['billing:create', 'billing:*']);
}

export function canManageReferrals(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['referrals:update', 'referrals:*']);
}

export function canManagePortalAccount(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['portal_accounts:create', 'portal_accounts:*']);
}

export function canManageClinicStore(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['store:manage', 'store:*']);
}

export function canRequestClinicStore(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['store:request', 'store:manage', 'store:*']);
}

export function canViewClinicStoreCosts(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['store:reports', 'store:manage', 'store:*']);
}

export function canCreateConsultation(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['consultations:create', 'consultations:*']);
}

export function canUpdateConsultation(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['consultations:update', 'consultations:create', 'consultations:*']);
}

export function canCreatePrescription(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['prescriptions:create', 'prescriptions:*']);
}

export function canEditRxProtocols(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['rx_protocols:create', 'rx_protocols:*']);
}

export function canManageClinicalPresets(user: User | null | undefined): boolean {
  return hasAnyPermission(user, [
    'rx_protocols:create',
    'rx_protocols:*',
    'consultations:create',
    'consultations:*',
    'settings:update',
    'settings:*',
  ]);
}

export function canManageCatalog(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['catalog:create', 'catalog:*']);
}

export function canManageFollowUpRules(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['catalog:create', 'catalog:*', 'rx_protocols:create', 'rx_protocols:*']);
}

export function canAuthorGuidance(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['catalog:create', 'catalog:*', 'rx_protocols:create', 'rx_protocols:*']);
}

export function canApproveGuidance(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['rx_protocols:create', 'rx_protocols:*', 'catalog:create', 'catalog:*']);
}

export function canManageMasterPackages(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['packages:create', 'packages:*']);
}

export function canAssignPatientPackage(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['packages:create', 'packages:*', 'billing:create', 'billing:*']);
}

export function canCollectPackagePayment(user: User | null | undefined): boolean {
  return hasAnyPermission(user, [
    'packages:payment',
    'packages:*',
    'payments:create',
    'payments:*',
    'billing:create',
    'billing:*',
  ]);
}

export function canDeductPackageSession(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['packages:deduct', 'packages:*', 'sessions:create', 'sessions:update', 'sessions:*']);
}

export function canApproveUnlimitedDiscount(user: User | null | undefined): boolean {
  const granted = getEffectivePermissions(user);
  return (
    granted.includes('*') ||
    granted.includes('billing:discount_unlimited') ||
    hasAnyPermission(user, ['refunds:approve', 'settings:update'])
  );
}

export function canManageReferralRules(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['referrals:update', 'referrals:*']);
}

export function canApproveCommissions(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['referrals:update', 'referrals:payout', 'referrals:*']);
}

export function canCreateStaffUser(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['users:create', 'users:*']);
}

export function canUpdateStaffUser(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['users:update', 'users:*']);
}

export function canManageUserRoles(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['users:roles', 'users:*']);
}

export function canCreateAssistantEvaluation(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['evaluations:create', 'evaluations:manage', 'evaluations:*']);
}

export function canManageAssistantEvaluations(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['evaluations:manage', 'evaluations:*']);
}

export function canViewAllAssistantEvaluations(user: User | null | undefined): boolean {
  return hasAnyPermission(user, ['evaluations:read', 'evaluations:create', 'evaluations:manage', 'evaluations:*']);
}

