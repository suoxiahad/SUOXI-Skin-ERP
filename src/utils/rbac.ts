/**
 * SUOXI Skin Care & Aesthetic Center CRM
 * Client-side RBAC helpers aligned with server/auth/rbacMiddleware.ts
 */

import type { User, UserRole } from '../types/index.ts';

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

  switch (viewId) {
    case 'dashboard':
      return user.role !== 'patient' && hasAnyPermission(user, ['reports:read', 'reports:*']);

    case 'reception-checkin':
    case 'reception':
      return hasPermission(user, 'patients:create') && hasPermission(user, 'appointments:update');

    case 'appointments':
    case 'calendar':
      return hasAnyPermission(user, ['appointments:read', 'appointments:create', 'appointments:update']);

    case 'call-center':
      return hasAnyPermission(user, ['call_center:read', 'call_center:update', 'call_center:*']);

    case 'patients':
      return hasPermission(user, 'patients:read');

    case 'treatments':
    case 'treatment-list':
    case 'guidance':
    case 'lifestyle':
      return hasAnyPermission(user, ['catalog:read', 'catalog:create', 'catalog:*']);

    case 'add-treatment':
    case 'add-category':
      return hasAnyPermission(user, ['catalog:create', 'catalog:*']);

    case 'sessions':
    case 'packages':
      return hasAnyPermission(user, ['packages:read', 'packages:create', 'packages:*', 'sessions:*']);

    case 'package-list':
      return hasAnyPermission(user, ['packages:read', 'packages:create', 'packages:*']);

    case 'patient-sessions':
      return hasAnyPermission(user, ['sessions:*', 'sessions:create', 'sessions:update', 'packages:deduct']);

    case 'add-package':
      return hasAnyPermission(user, ['packages:create', 'packages:*']);

    case 'consultation-desk':
    case 'doctor':
    case 'consultations':
      return hasAnyPermission(user, ['consultations:read', 'consultations:create', 'consultations:*']);

    case 'prescription-list':
    case 'prescriptions':
      return hasAnyPermission(user, ['prescriptions:read', 'prescriptions:create', 'prescriptions:*']);

    case 'medical-documents':
    case 'documents':
      return hasAnyPermission(user, ['files:read', 'files:upload', 'files:*']);

    case 'rx-protocols':
      return hasAnyPermission(user, ['rx_protocols:*', 'rx_protocols:read', 'rx_protocols:create']);

    case 'billing-counter':
    case 'billing':
    case 'billing-closing':
    case 'billing-sales-report':
    case 'sales-report':
      return hasAnyPermission(user, [
        'billing:*',
        'billing:read',
        'billing:create',
        'payments:create',
        'daily_closing:manage',
        'daily_closing:*',
      ]);

    case 'billing-invoices':
    case 'invoices':
      return hasAnyPermission(user, ['invoices:read', 'invoices:void', 'invoices:*', 'billing:*']);

    case 'inventory-stock':
    case 'inventory':
      return hasAnyPermission(user, ['inventory:read', 'inventory:*']);

    case 'inventory-products':
    case 'inventory-purchases':
    case 'inventory-adjustments':
    case 'inventory-suppliers':
      return hasAnyPermission(user, [
        'inventory:create',
        'inventory:adjust',
        'inventory:*',
        'suppliers:manage',
        'suppliers:*',
        'purchase_orders:manage',
        'purchase_orders:*',
      ]);

    case 'store-stock':
    case 'store':
      return hasAnyPermission(user, ['store:manage', 'store:*']);

    case 'store-requisitions':
      return hasAnyPermission(user, ['store:request', 'store:manage', 'store:*']);

    case 'store-instruments':
      return hasAnyPermission(user, ['store:read', 'store:manage', 'store:*']);

    case 'store-ledger':
      return hasAnyPermission(user, ['store:reports', 'store:manage', 'store:*']);

    case 'referrals':
    case 'referrals-directory':
    case 'referrals-commissions':
      return hasAnyPermission(user, ['referrals:read', 'referrals:*']);

    case 'referrals-rules':
      return hasAnyPermission(user, ['referrals:*', 'referrals:update']);

    case 'referrals-payouts':
      return hasAnyPermission(user, ['referrals:payout', 'referrals:*']);

    case 'integration-sms':
      return hasAnyPermission(user, [
        'notifications:read',
        'notifications:send',
        'notifications:manage',
        'notifications:*',
      ]);

    case 'integration-email':
      return hasAnyPermission(user, ['notifications:manage', 'notifications:*']);

    case 'users-staff':
    case 'users':
      return hasAnyPermission(user, ['users:read', 'users:create', 'users:update', 'users:roles', 'users:*']);

    case 'users-roles':
      return hasAnyPermission(user, ['users:roles', 'users:*']);

    case 'users-security':
      return hasAnyPermission(user, ['users:security', 'users:roles', 'users:*']);

    case 'users-doctors':
    case 'users-roster':
      return hasAnyPermission(user, ['users:read', 'users:create', 'users:update', 'users:*']);

    case 'audit':
      return hasAnyPermission(user, ['audit:read', 'audit:*', 'settings:read', 'settings:*']);

    case 'settings-general':
    case 'settings-access-control':
    case 'settings-security':
    case 'settings-scheduling':
    case 'settings-backup':
    case 'settings':
      return hasAnyPermission(user, ['settings:read', 'settings:update', 'settings:*']);

    case 'portal':
      return user.role === 'patient' || hasAnyPermission(user, ['portal_accounts:*', 'portal_accounts:read']);

    default:
      return false;
  }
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
    { view: 'appointments', path: '/crm/appointments' },
    { view: 'patients', path: '/patients' },
    { view: 'consultation-desk', path: '/consultation/desk' },
    { view: 'patient-sessions', path: '/packages/sessions' },
    { view: 'billing-counter', path: '/billing/counter' },
    { view: 'inventory-stock', path: '/inventory/stock' },
    { view: 'store-requisitions', path: '/store/requisitions' },
    { view: 'store-stock', path: '/store/stock' },
    { view: 'call-center', path: '/crm/followups' },
    { view: 'referrals-directory', path: '/referrals/directory' },
    { view: 'users-staff', path: '/users/staff' },
    { view: 'settings-general', path: '/settings/general' },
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

