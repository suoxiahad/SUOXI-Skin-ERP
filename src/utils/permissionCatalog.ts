/**
 * SUOXI Skin Care & Aesthetic Center CRM
 * Single Master Permission Catalog & Wildcard Helpers
 * Shared across frontend RBAC UI, route guards, and backend authorization.
 */

export interface PermissionItem {
  key: string;
  label: string;
  description?: string;
}

export interface PermissionModuleGroup {
  id: string;
  category: string;
  domain: string;
  items: PermissionItem[];
}

export const PERMISSION_CATALOG: PermissionModuleGroup[] = [
  {
    id: 'dashboard',
    category: 'Dashboard & Executive Reports',
    domain: 'reports',
    items: [
      { key: 'reports:read', label: 'View Clinic Dashboard, KPIs & Analytics' },
    ],
  },
  {
    id: 'patients',
    category: 'Patients & CRM Directory',
    domain: 'patients',
    items: [
      { key: 'patients:read', label: 'View Patient Directory, Profiles & History' },
      { key: 'patients:create', label: 'Register New Patients' },
      { key: 'patients:update', label: 'Update Contact, Allergies & Skin Profile' },
      { key: 'patients:delete', label: 'Flag & Archive Patient Records' },
      { key: 'patients:export', label: 'Export Patient Data (CSV / Excel)' },
    ],
  },
  {
    id: 'appointments',
    category: 'Appointments, Reception & Calendar',
    domain: 'appointments',
    items: [
      { key: 'appointments:read', label: 'View Appointment Pipeline & Clinic Calendar' },
      { key: 'appointments:create', label: 'Book New Appointments & Quick Slots' },
      { key: 'appointments:update', label: 'Perform Walk-In Check-In & Rescheduling' },
      { key: 'appointments:cancel', label: 'Cancel Confirmed Appointments' },
    ],
  },
  {
    id: 'call_center',
    category: 'Call Center & Follow-ups',
    domain: 'call_center',
    items: [
      { key: 'call_center:read', label: 'View Tomorrow Call List & Follow-up Queue' },
      { key: 'call_center:update', label: 'Log Call Outcomes, Intent & Next Follow-up' },
    ],
  },
  {
    id: 'clinical',
    category: 'Clinical Desk, EMR, Rx & Documents',
    domain: 'clinical',
    items: [
      { key: 'consultations:read', label: 'View Consultation History (Read-Only)' },
      { key: 'consultations:create', label: 'Conduct Doctor OPD Consultations' },
      { key: 'consultations:update', label: 'Update & Finalize Consultation Notes' },
      { key: 'prescriptions:read', label: 'View Patient Prescriptions' },
      { key: 'prescriptions:create', label: 'Issue & Sign Digital Prescriptions (BMDC)' },
      { key: 'rx_protocols:read', label: 'View Clinical Rx Protocols' },
      { key: 'rx_protocols:create', label: 'Create, Edit & Delete Rx Protocols, Quick Chips & Investigation Categories' },
      { key: 'files:read', label: 'View Medical Photos & Consent Forms' },
      { key: 'files:upload', label: 'Upload Clinical Photos & Documents' },
      { key: 'files:delete', label: 'Archive / Delete Clinical Photos & Documents' },
      { key: 'evaluations:read', label: 'View Assistant Evaluation Reports & Scores' },
      { key: 'evaluations:create', label: 'Evaluate Assistant After Treatment' },
      { key: 'evaluations:manage', label: 'Resolve Critical Incidents & Manage Evaluations' },
      { key: 'evaluations:own', label: 'View Own Evaluation Feedback Summary' },
    ],
  },
  {
    id: 'catalog',
    category: 'Treatments & Service Catalog',
    domain: 'catalog',
    items: [
      { key: 'catalog:read', label: 'View Treatments, Services & Guidance Catalog' },
      { key: 'catalog:create', label: 'Create & Manage Treatments and Categories' },
    ],
  },
  {
    id: 'packages',
    category: 'Treatment Packages & Laser Sessions',
    domain: 'packages',
    items: [
      { key: 'packages:read', label: 'View Patient Package Cards & Session History' },
      { key: 'packages:create', label: 'Enroll Patients & Create Master Packages' },
      { key: 'packages:payment', label: 'Collect Package Installment Payments' },
      { key: 'packages:deduct', label: 'Perform Package Session Punch / Deduction' },
      { key: 'sessions:create', label: 'Log Laser & Aesthetic Device Executions' },
      { key: 'sessions:update', label: 'Modify Session Machine Parameters' },
    ],
  },
  {
    id: 'billing',
    category: 'Billing, POS Cashier & Financials',
    domain: 'billing',
    items: [
      { key: 'billing:read', label: 'View Billing Counter & Sales Summary' },
      { key: 'billing:create', label: 'Generate New POS Invoices' },
      { key: 'billing:discount_unlimited', label: 'Override Discount Cap (> 5%)' },
      { key: 'invoices:read', label: 'View Invoices & Print / Download Receipts' },
      { key: 'invoices:void', label: 'Void Issued Invoices' },
      { key: 'payments:create', label: 'Collect Cash, Card & bKash / Nagad Payments' },
      { key: 'refunds:request', label: 'Submit Refund Requests' },
      { key: 'refunds:approve', label: 'Approve & Process Billing Refunds' },
      { key: 'daily_closing:manage', label: 'Perform Daily Evening Cash Closing' },
    ],
  },
  {
    id: 'inventory',
    category: 'Retail Inventory & Procurement',
    domain: 'inventory',
    items: [
      { key: 'inventory:read', label: 'View Retail Stock Balances & Batches' },
      { key: 'inventory:create', label: 'Add New Retail Products & SKUs' },
      { key: 'inventory:adjust', label: 'Log Stock Adjustments (Damage, Tester, Audit)' },
      { key: 'suppliers:manage', label: 'Manage Product Suppliers & Vendors' },
      { key: 'purchase_orders:manage', label: 'Create Purchase Orders (PO) & Receive GRN' },
    ],
  },
  {
    id: 'store',
    category: 'Clinic Store (Supplies & Instruments)',
    domain: 'store',
    items: [
      { key: 'store:read', label: 'View Clinic Store Items & Instrument Custody' },
      { key: 'store:request', label: 'Submit Supply Requisitions & Confirm Receipt' },
      { key: 'store:manage', label: 'Manage Store Catalog, Stock-In, Issue & Custody' },
      { key: 'store:reports', label: 'View Store Unit Costs, OPEX & Valuation Ledger' },
    ],
  },
  {
    id: 'referrals',
    category: 'Referrals & Commission Ledger',
    domain: 'referrals',
    items: [
      { key: 'referrals:read', label: 'View Referrers Directory & Commission Ledger' },
      { key: 'referrals:create', label: 'Register New Referrers' },
      { key: 'referrals:update', label: 'Manage Commission Rules & Approve Commissions' },
      { key: 'referrals:payout', label: 'Process & Disburse Referrer Payouts' },
    ],
  },
  {
    id: 'notifications',
    category: 'SMS, Email & Patient Portal',
    domain: 'notifications',
    items: [
      { key: 'notifications:read', label: 'View SMS Templates & Delivery Reports' },
      { key: 'notifications:send', label: 'Dispatch SMS Reminders to Patients' },
      { key: 'notifications:manage', label: 'Configure SMS / Email Gateways & Manage Templates' },
      { key: 'portal_accounts:read', label: 'View Patient Portal Access Status' },
      { key: 'portal_accounts:create', label: 'Provision & Reset Patient Portal Accounts' },
    ],
  },
  {
    id: 'users',
    category: 'Users, Roles & Security Governance',
    domain: 'users',
    items: [
      { key: 'users:read', label: 'View Staff Directory, Doctors & Duty Rosters' },
      { key: 'users:create', label: 'Register New Staff & Specialist Accounts' },
      { key: 'users:update', label: 'Edit Staff Profiles, Status & Reset Passwords' },
      { key: 'users:roles', label: 'Create Custom Roles & Edit Permissions Matrix' },
      { key: 'users:security', label: 'View Login & Security Audit Logs' },
    ],
  },
  {
    id: 'settings',
    category: 'Clinic Settings, Backups & Audit Trail',
    domain: 'settings',
    items: [
      { key: 'settings:read', label: 'View Clinic General, Scheduling & Security Settings' },
      { key: 'settings:update', label: 'Modify Clinic Settings & Manage Backups' },
      { key: 'audit:read', label: 'View System-Wide Audit Trail' },
    ],
  },
];

export const ALL_PERMISSION_KEYS: string[] = PERMISSION_CATALOG.flatMap((group) =>
  group.items.map((item) => item.key)
);

export const MENU_CONFIGURED_KEY = 'menu:configured';

export interface MenuSubItemDefinition {
  key: string;
  viewId: string;
  label: string;
  labelBn: string;
  requiredReadPermissions: string[];
}

export interface MenuGroupDefinition {
  id: string;
  title: string;
  titleBn: string;
  items: MenuSubItemDefinition[];
}

export const MENU_PERMISSION_TREE: MenuGroupDefinition[] = [
  {
    id: 'dashboard',
    title: 'Dashboard',
    titleBn: 'ড্যাশবোর্ড',
    items: [
      {
        key: 'menu:dashboard',
        viewId: 'dashboard',
        label: 'Dashboard Overview',
        labelBn: 'ড্যাশবোর্ড ওভারভিউ',
        requiredReadPermissions: ['reports:read'],
      },
    ],
  },
  {
    id: 'crm',
    title: 'CRM',
    titleBn: 'সিআরএম',
    items: [
      {
        key: 'menu:reception-checkin',
        viewId: 'reception-checkin',
        label: 'Reception Check-In',
        labelBn: 'রিসেপশন চেক-ইন',
        requiredReadPermissions: ['patients:read', 'patients:create', 'appointments:read', 'appointments:update'],
      },
      {
        key: 'menu:appointments',
        viewId: 'appointments',
        label: 'Appointments',
        labelBn: 'অ্যাপয়েন্টমেন্টস',
        requiredReadPermissions: ['appointments:read'],
      },
      {
        key: 'menu:call-center',
        viewId: 'call-center',
        label: 'Patient Follow-up',
        labelBn: 'পেশেন্ট ফলো-আপ',
        requiredReadPermissions: ['call_center:read'],
      },
      {
        key: 'menu:patients',
        viewId: 'patients',
        label: 'Patient Directory',
        labelBn: 'রোগীর ডিরেক্টরি',
        requiredReadPermissions: ['patients:read'],
      },
    ],
  },
  {
    id: 'treatment',
    title: 'Treatment',
    titleBn: 'ট্রিটমেন্ট',
    items: [
      {
        key: 'menu:treatment-list',
        viewId: 'treatment-list',
        label: 'Treatment List',
        labelBn: 'ট্রিটমেন্ট তালিকা',
        requiredReadPermissions: ['catalog:read'],
      },
      {
        key: 'menu:add-treatment',
        viewId: 'add-treatment',
        label: 'Add Treatment',
        labelBn: 'নতুন ট্রিটমেন্ট',
        requiredReadPermissions: ['catalog:read', 'catalog:create'],
      },
      {
        key: 'menu:add-category',
        viewId: 'add-category',
        label: 'Add Category',
        labelBn: 'নতুন ক্যাটাগরি',
        requiredReadPermissions: ['catalog:read', 'catalog:create'],
      },
    ],
  },
  {
    id: 'package',
    title: 'Package',
    titleBn: 'প্যাকেজ',
    items: [
      {
        key: 'menu:package-list',
        viewId: 'package-list',
        label: 'Package List',
        labelBn: 'প্যাকেজ তালিকা',
        requiredReadPermissions: ['packages:read'],
      },
      {
        key: 'menu:patient-sessions',
        viewId: 'patient-sessions',
        label: 'Patient Sessions',
        labelBn: 'পেশেন্ট সেশনস',
        requiredReadPermissions: ['packages:read', 'sessions:create'],
      },
      {
        key: 'menu:add-package',
        viewId: 'add-package',
        label: 'Add Package',
        labelBn: 'নতুন প্যাকেজ',
        requiredReadPermissions: ['packages:read', 'packages:create'],
      },
    ],
  },
  {
    id: 'consultation',
    title: 'Consultation',
    titleBn: 'কনসালটেশন',
    items: [
      {
        key: 'menu:consultation-desk',
        viewId: 'consultation-desk',
        label: 'Consultation Desk',
        labelBn: 'কনসালটেশন ডেস্ক',
        requiredReadPermissions: ['consultations:read'],
      },
      {
        key: 'menu:prescription-list',
        viewId: 'prescription-list',
        label: 'Prescription List',
        labelBn: 'প্রেসক্রিপশন তালিকা',
        requiredReadPermissions: ['prescriptions:read'],
      },
      {
        key: 'menu:medical-documents',
        viewId: 'medical-documents',
        label: 'Medical Documents',
        labelBn: 'মেডিকেল ডকুমেন্টস',
        requiredReadPermissions: ['files:read'],
      },
      {
        key: 'menu:rx-protocols',
        viewId: 'rx-protocols',
        label: 'Rx Protocols',
        labelBn: 'আরএক্স প্রোটোকল',
        requiredReadPermissions: ['rx_protocols:read'],
      },
      {
        key: 'menu:assistant-evaluations',
        viewId: 'assistant-evaluations',
        label: 'Assistant Evaluations',
        labelBn: 'অ্যাসিস্ট্যান্ট মূল্যায়ন',
        requiredReadPermissions: ['evaluations:read', 'evaluations:create', 'evaluations:manage', 'evaluations:own'],
      },
    ],
  },
  {
    id: 'billing',
    title: 'Billing & Cashier',
    titleBn: 'বিলিং ও ক্যাশিয়ার',
    items: [
      {
        key: 'menu:billing-counter',
        viewId: 'billing-counter',
        label: 'Billing Counter',
        labelBn: 'বিলিং কাউন্টার',
        requiredReadPermissions: ['billing:read'],
      },
      {
        key: 'menu:billing-invoices',
        viewId: 'billing-invoices',
        label: 'Invoices & Receipts',
        labelBn: 'ইনভয়েস ও রসিদ',
        requiredReadPermissions: ['invoices:read'],
      },
      {
        key: 'menu:billing-refunds',
        viewId: 'billing-refunds',
        label: 'Refunds & Returns',
        labelBn: 'রিফান্ড ও পণ্য রিটার্ন',
        requiredReadPermissions: ['invoices:read', 'billing:read', 'packages:read'],
      },
      {
        key: 'menu:billing-closing',
        viewId: 'billing-closing',
        label: 'Daily Shift Closing',
        labelBn: 'দৈনিক শিফট ক্লোজিং',
        requiredReadPermissions: ['billing:read', 'daily_closing:manage'],
      },
      {
        key: 'menu:billing-sales-report',
        viewId: 'billing-sales-report',
        label: 'Sales Report',
        labelBn: 'সেলস রিপোর্ট',
        requiredReadPermissions: ['billing:read', 'reports:read'],
      },
    ],
  },
  {
    id: 'inventory',
    title: 'Inventory & Stock',
    titleBn: 'ইনভেন্টরি ও স্টক',
    items: [
      {
        key: 'menu:inventory-stock',
        viewId: 'inventory-stock',
        label: 'Stock Report',
        labelBn: 'স্টক রিপোর্ট',
        requiredReadPermissions: ['inventory:read'],
      },
      {
        key: 'menu:inventory-products',
        viewId: 'inventory-products',
        label: 'Product Catalog',
        labelBn: 'প্রডাক্ট ক্যাটালগ',
        requiredReadPermissions: ['inventory:read', 'inventory:create'],
      },
      {
        key: 'menu:inventory-purchases',
        viewId: 'inventory-purchases',
        label: 'Purchase Report',
        labelBn: 'ক্রয় রিপোর্ট',
        requiredReadPermissions: ['inventory:read', 'purchase_orders:manage'],
      },
      {
        key: 'menu:inventory-adjustments',
        viewId: 'inventory-adjustments',
        label: 'Stock Movements',
        labelBn: 'স্টক মুভমেন্টস',
        requiredReadPermissions: ['inventory:read', 'inventory:adjust'],
      },
      {
        key: 'menu:inventory-suppliers',
        viewId: 'inventory-suppliers',
        label: 'Suppliers & Vendors',
        labelBn: 'সাপ্লায়ার ও ভেন্ডর',
        requiredReadPermissions: ['inventory:read', 'suppliers:manage'],
      },
    ],
  },
  {
    id: 'store',
    title: 'Clinic Store',
    titleBn: 'ক্লিনিক স্টোর',
    items: [
      {
        key: 'menu:store-stock',
        viewId: 'store-stock',
        label: 'Store Stock & Catalog',
        labelBn: 'স্টোর স্টক ও ক্যাটালগ',
        requiredReadPermissions: ['store:read', 'store:manage'],
      },
      {
        key: 'menu:store-requisitions',
        viewId: 'store-requisitions',
        label: 'Requisitions & Issue',
        labelBn: 'রিকুইজিশন ও ইস্যু',
        requiredReadPermissions: ['store:request'],
      },
      {
        key: 'menu:store-instruments',
        viewId: 'store-instruments',
        label: 'Instruments & Custody',
        labelBn: 'যন্ত্রপাতি ও কাস্টডি',
        requiredReadPermissions: ['store:read'],
      },
      {
        key: 'menu:store-ledger',
        viewId: 'store-ledger',
        label: 'Store Ledger & Reports',
        labelBn: 'স্টোর লেজার ও রিপোর্ট',
        requiredReadPermissions: ['store:reports'],
      },
    ],
  },
  {
    id: 'referrals',
    title: 'Referrals & Commissions',
    titleBn: 'রেফারেল ও কমিশন',
    items: [
      {
        key: 'menu:referrals-directory',
        viewId: 'referrals-directory',
        label: 'Referrers Directory',
        labelBn: 'রেফারার ডিরেক্টরি',
        requiredReadPermissions: ['referrals:read'],
      },
      {
        key: 'menu:referrals-commissions',
        viewId: 'referrals-commissions',
        label: 'Commissions Ledger',
        labelBn: 'কমিশন লেজার',
        requiredReadPermissions: ['referrals:read'],
      },
      {
        key: 'menu:referrals-rules',
        viewId: 'referrals-rules',
        label: 'Commission Rules',
        labelBn: 'কমিশন রুলস',
        requiredReadPermissions: ['referrals:read', 'referrals:update'],
      },
      {
        key: 'menu:referrals-payouts',
        viewId: 'referrals-payouts',
        label: 'Payouts & Settlement',
        labelBn: 'পে-আউট ও সেটেলমেন্ট',
        requiredReadPermissions: ['referrals:read', 'referrals:payout'],
      },
    ],
  },
  {
    id: 'integration',
    title: 'Integration',
    titleBn: 'ইন্টিগ্রেশন',
    items: [
      {
        key: 'menu:integration-sms',
        viewId: 'integration-sms',
        label: 'SMS Gateway',
        labelBn: 'এসএমএস গেটওয়ে',
        requiredReadPermissions: ['notifications:read'],
      },
      {
        key: 'menu:integration-email',
        viewId: 'integration-email',
        label: 'Email Gateway',
        labelBn: 'ইমেইল গেটওয়ে',
        requiredReadPermissions: ['notifications:manage'],
      },
    ],
  },
  {
    id: 'users',
    title: 'User Management',
    titleBn: 'ইউজার ম্যানেজমেন্ট',
    items: [
      {
        key: 'menu:users-staff',
        viewId: 'users-staff',
        label: 'Staff Directory',
        labelBn: 'স্টাফ ডিরেক্টরি',
        requiredReadPermissions: ['users:read'],
      },
      {
        key: 'menu:users-roles',
        viewId: 'users-roles',
        label: 'Roles & Permissions',
        labelBn: 'রোলস ও পারমিশন',
        requiredReadPermissions: ['users:read', 'users:roles'],
      },
      {
        key: 'menu:users-doctors',
        viewId: 'users-doctors',
        label: 'Doctors & Specialists',
        labelBn: 'ডাক্তার ও বিশেষজ্ঞ',
        requiredReadPermissions: ['users:read'],
      },
      {
        key: 'menu:users-roster',
        viewId: 'users-roster',
        label: 'Therapists & Duty Roster',
        labelBn: 'থেরাপিস্ট ও ডিউটি রোস্টার',
        requiredReadPermissions: ['users:read'],
      },
      {
        key: 'menu:users-security',
        viewId: 'users-security',
        label: 'Login & Security Audit',
        labelBn: 'লগইন ও সিকিউরিটি অডিট',
        requiredReadPermissions: ['users:security'],
      },
    ],
  },
  {
    id: 'settings',
    title: 'Security & System Settings',
    titleBn: 'সিকিউরিটি ও সিস্টেম সেটিংস',
    items: [
      {
        key: 'menu:settings-general',
        viewId: 'settings-general',
        label: 'General & Branch Setup',
        labelBn: 'জেনারেল ও ব্রাঞ্চ সেটআপ',
        requiredReadPermissions: ['settings:read'],
      },
      {
        key: 'menu:settings-access-control',
        viewId: 'settings-access-control',
        label: 'Access Control & RBAC',
        labelBn: 'অ্যাক্সেস কন্ট্রোল ও আরব্যাক',
        requiredReadPermissions: ['settings:read'],
      },
      {
        key: 'menu:settings-security',
        viewId: 'settings-security',
        label: 'Authentication & Security',
        labelBn: 'অথেনটিকেশন ও সিকিউরিটি',
        requiredReadPermissions: ['settings:read'],
      },
      {
        key: 'menu:settings-scheduling',
        viewId: 'settings-scheduling',
        label: 'Booking & Clinical Rules',
        labelBn: 'বুকিং ও ক্লিনিক্যাল রুলস',
        requiredReadPermissions: ['settings:read'],
      },
      {
        key: 'menu:settings-backup',
        viewId: 'settings-backup',
        label: 'Backup & System Audit',
        labelBn: 'ব্যাকআপ ও সিস্টেম অডিট',
        requiredReadPermissions: ['settings:read'],
      },
    ],
  },
];

export const ALL_MENU_ITEMS: MenuSubItemDefinition[] = MENU_PERMISSION_TREE.flatMap(
  (group) => group.items
);

export const ALL_MENU_PERMISSION_KEYS: string[] = ALL_MENU_ITEMS.map((item) => item.key);

export const MENU_ITEM_BY_KEY: Record<string, MenuSubItemDefinition> = Object.fromEntries(
  ALL_MENU_ITEMS.map((item) => [item.key, item])
);

export const MENU_VIEW_ALIASES: Record<string, string> = {
  reception: 'reception-checkin',
  calendar: 'appointments',
  treatments: 'treatment-list',
  guidance: 'treatment-list',
  lifestyle: 'treatment-list',
  packages: 'package-list',
  sessions: 'package-list',
  doctor: 'consultation-desk',
  consultations: 'consultation-desk',
  prescriptions: 'prescription-list',
  documents: 'medical-documents',
  billing: 'billing-counter',
  invoices: 'billing-invoices',
  refunds: 'billing-refunds',
  'sales-report': 'billing-sales-report',
  inventory: 'inventory-stock',
  store: 'store-stock',
  referrals: 'referrals-directory',
  users: 'users-staff',
  settings: 'settings-general',
};

export function canonicalizeMenuViewId(viewId: string): string {
  return MENU_VIEW_ALIASES[viewId] || viewId;
}

/**
 * Checks whether a single permission key is covered by a granted list (handling `*` and `domain:*`).
 */
export function isPermissionKeyGranted(granted: string[], key: string): boolean {
  if (granted.includes('*')) return true;
  if (granted.includes(key)) return true;
  const [domain] = key.split(':');
  if (domain && granted.includes(`${domain}:*`)) return true;
  return false;
}

export function isAnyPermissionKeyGranted(granted: string[], keys: string[]): boolean {
  return keys.some((k) => isPermissionKeyGranted(granted, k));
}

export function hasMenuAccessConfigured(granted: string[]): boolean {
  return granted.includes(MENU_CONFIGURED_KEY);
}

/**
 * Backward-compatible action-derived view access check used only for roles
 * that have not yet saved explicit `menu:*` entries (`menu:configured`).
 */
export function legacyCanAccessViewByPermissions(
  granted: string[],
  viewId: string,
  role?: string
): boolean {
  if (viewId === 'login') return true;
  if (role === 'super_admin' || granted.includes('*')) return true;

  switch (canonicalizeMenuViewId(viewId)) {
    case 'dashboard':
      return role !== 'patient' && isAnyPermissionKeyGranted(granted, ['reports:read', 'reports:*']);
    case 'reception-checkin':
      return isPermissionKeyGranted(granted, 'patients:create') && isPermissionKeyGranted(granted, 'appointments:update');
    case 'appointments':
      return isAnyPermissionKeyGranted(granted, ['appointments:read', 'appointments:create', 'appointments:update']);
    case 'call-center':
      return isAnyPermissionKeyGranted(granted, ['call_center:read', 'call_center:update', 'call_center:*']);
    case 'patients':
      return isPermissionKeyGranted(granted, 'patients:read');
    case 'treatment-list':
      return isAnyPermissionKeyGranted(granted, ['catalog:read', 'catalog:create', 'catalog:*']);
    case 'add-treatment':
    case 'add-category':
      return isAnyPermissionKeyGranted(granted, ['catalog:create', 'catalog:*']);
    case 'package-list':
      return isAnyPermissionKeyGranted(granted, ['packages:read', 'packages:create', 'packages:*']);
    case 'patient-sessions':
      return isAnyPermissionKeyGranted(granted, ['sessions:*', 'sessions:create', 'sessions:update', 'packages:deduct']);
    case 'add-package':
      return isAnyPermissionKeyGranted(granted, ['packages:create', 'packages:*']);
    case 'consultation-desk':
      return isAnyPermissionKeyGranted(granted, ['consultations:read', 'consultations:create', 'consultations:*']);
    case 'prescription-list':
      return isAnyPermissionKeyGranted(granted, ['prescriptions:read', 'prescriptions:create', 'prescriptions:*']);
    case 'medical-documents':
      return isAnyPermissionKeyGranted(granted, ['files:read', 'files:upload', 'files:*']);
    case 'rx-protocols':
      return isAnyPermissionKeyGranted(granted, ['rx_protocols:*', 'rx_protocols:read', 'rx_protocols:create']);
    case 'assistant-evaluations':
      return isAnyPermissionKeyGranted(granted, [
        'evaluations:*',
        'evaluations:read',
        'evaluations:create',
        'evaluations:manage',
        'evaluations:own',
      ]);
    case 'billing-counter':
    case 'billing-closing':
    case 'billing-sales-report':
      return isAnyPermissionKeyGranted(granted, [
        'billing:*',
        'billing:read',
        'billing:create',
        'payments:create',
        'daily_closing:manage',
        'daily_closing:*',
      ]);
    case 'billing-invoices':
      return isAnyPermissionKeyGranted(granted, ['invoices:read', 'invoices:void', 'invoices:*', 'billing:*']);
    case 'billing-refunds':
      return isAnyPermissionKeyGranted(granted, [
        'refunds:request',
        'refunds:approve',
        'refunds:*',
        'invoices:read',
        'invoices:create',
        'invoices:*',
        'payments:*',
        'billing:read',
        'billing:create',
        'billing:*',
        'packages:read',
        'packages:payment',
        'packages:*',
        'sessions:*',
      ]);
    case 'inventory-stock':
      return isAnyPermissionKeyGranted(granted, ['inventory:read', 'inventory:*']);
    case 'inventory-products':
    case 'inventory-purchases':
    case 'inventory-adjustments':
    case 'inventory-suppliers':
      return isAnyPermissionKeyGranted(granted, [
        'inventory:create',
        'inventory:adjust',
        'inventory:*',
        'suppliers:manage',
        'suppliers:*',
        'purchase_orders:manage',
        'purchase_orders:*',
      ]);
    case 'store-stock':
      return isAnyPermissionKeyGranted(granted, ['store:manage', 'store:*']);
    case 'store-requisitions':
      return isAnyPermissionKeyGranted(granted, ['store:request', 'store:manage', 'store:*']);
    case 'store-instruments':
      return isAnyPermissionKeyGranted(granted, ['store:read', 'store:manage', 'store:*']);
    case 'store-ledger':
      return isAnyPermissionKeyGranted(granted, ['store:reports', 'store:manage', 'store:*']);
    case 'referrals-directory':
    case 'referrals-commissions':
      return isAnyPermissionKeyGranted(granted, ['referrals:read', 'referrals:*']);
    case 'referrals-rules':
      return isAnyPermissionKeyGranted(granted, ['referrals:*', 'referrals:update']);
    case 'referrals-payouts':
      return isAnyPermissionKeyGranted(granted, ['referrals:payout', 'referrals:*']);
    case 'integration-sms':
      return isAnyPermissionKeyGranted(granted, [
        'notifications:read',
        'notifications:send',
        'notifications:manage',
        'notifications:*',
      ]);
    case 'integration-email':
      return isAnyPermissionKeyGranted(granted, ['notifications:manage', 'notifications:*']);
    case 'users-staff':
      return isAnyPermissionKeyGranted(granted, ['users:read', 'users:create', 'users:update', 'users:roles', 'users:*']);
    case 'users-roles':
      return isAnyPermissionKeyGranted(granted, ['users:roles', 'users:*']);
    case 'users-security':
      return isAnyPermissionKeyGranted(granted, ['users:security', 'users:roles', 'users:*']);
    case 'users-doctors':
    case 'users-roster':
      return isAnyPermissionKeyGranted(granted, ['users:read', 'users:create', 'users:update', 'users:*']);
    case 'audit':
      return isAnyPermissionKeyGranted(granted, ['audit:read', 'audit:*', 'settings:read', 'settings:*']);
    case 'settings-general':
    case 'settings-access-control':
    case 'settings-security':
    case 'settings-scheduling':
    case 'settings-backup':
      return isAnyPermissionKeyGranted(granted, ['settings:read', 'settings:update', 'settings:*']);
    case 'portal':
      return role === 'patient' || isAnyPermissionKeyGranted(granted, ['portal_accounts:*', 'portal_accounts:read']);
    default:
      return false;
  }
}

export function isMenuViewGranted(granted: string[], viewId: string, role?: string): boolean {
  if (viewId === 'login') return true;
  if (role === 'super_admin' || granted.includes('*')) return true;

  const canon = canonicalizeMenuViewId(viewId);
  if (canon === 'portal') {
    return role === 'patient' || isAnyPermissionKeyGranted(granted, ['portal_accounts:*', 'portal_accounts:read']);
  }
  if (canon === 'audit') {
    return isAnyPermissionKeyGranted(granted, ['audit:read', 'audit:*', 'settings:read', 'settings:*']);
  }

  const menuKey = `menu:${canon}`;
  if (hasMenuAccessConfigured(granted)) {
    return granted.includes(menuKey) || granted.includes('menu:*');
  }

  return legacyCanAccessViewByPermissions(granted, canon, role);
}

/**
 * Materializes `menu:configured` and legacy-derived `menu:*` keys onto a permission list
 * so any role can be edited cleanly at the individual Menu & Sub-Menu level.
 */
export function materializeMenuPermissionsIfNeeded(perms: string[]): string[] {
  if (perms.includes('*') || hasMenuAccessConfigured(perms)) {
    return [...perms];
  }
  const derivedMenuKeys = ALL_MENU_ITEMS.filter((item) =>
    legacyCanAccessViewByPermissions(perms, item.viewId)
  ).map((item) => item.key);
  return Array.from(new Set([...perms, MENU_CONFIGURED_KEY, ...derivedMenuKeys]));
}

export function extractConfiguredMenuPermissions(perms: string[]): string[] {
  if (perms.includes('*')) {
    return [MENU_CONFIGURED_KEY, ...ALL_MENU_PERMISSION_KEYS];
  }
  const materialized = materializeMenuPermissionsIfNeeded(perms);
  return materialized.filter((p) => p === MENU_CONFIGURED_KEY || p.startsWith('menu:'));
}

export function toggleMenuPermissionInList(
  current: string[],
  menuKey: string,
  autoGrantReadPermissions = true
): string[] {
  const base = materializeMenuPermissionsIfNeeded(current);
  const next = new Set(base);
  next.add(MENU_CONFIGURED_KEY);

  if (next.has(menuKey)) {
    next.delete(menuKey);
  } else {
    next.add(menuKey);
    if (autoGrantReadPermissions) {
      const def = MENU_ITEM_BY_KEY[menuKey];
      if (def) {
        for (const reqPerm of def.requiredReadPermissions) {
          if (!isPermissionKeyGranted(Array.from(next), reqPerm)) {
            next.add(reqPerm);
          }
        }
      }
    }
  }

  return Array.from(next);
}

export function setMenuGroupPermissionsInList(
  current: string[],
  groupMenuKeys: string[],
  selectAll: boolean,
  autoGrantReadPermissions = true
): string[] {
  const base = materializeMenuPermissionsIfNeeded(current);
  const next = new Set(base);
  next.add(MENU_CONFIGURED_KEY);

  for (const menuKey of groupMenuKeys) {
    if (selectAll) {
      next.add(menuKey);
      if (autoGrantReadPermissions) {
        const def = MENU_ITEM_BY_KEY[menuKey];
        if (def) {
          for (const reqPerm of def.requiredReadPermissions) {
            if (!isPermissionKeyGranted(Array.from(next), reqPerm)) {
              next.add(reqPerm);
            }
          }
        }
      }
    } else {
      next.delete(menuKey);
    }
  }

  return Array.from(next);
}

export function setAllMenuPermissionsInList(
  current: string[],
  selectAll: boolean,
  autoGrantReadPermissions = true
): string[] {
  return setMenuGroupPermissionsInList(
    current,
    ALL_MENU_PERMISSION_KEYS,
    selectAll,
    autoGrantReadPermissions
  );
}

/**
 * Expands wildcards (`*` or `domain:*`) into concrete feature/action permission keys from PERMISSION_CATALOG.
 */
export function expandPermissionsToKeys(granted: string[]): string[] {
  if (granted.includes('*')) {
    return [...ALL_PERMISSION_KEYS];
  }
  const out = new Set<string>();
  for (const perm of granted) {
    if (perm === MENU_CONFIGURED_KEY || perm.startsWith('menu:')) continue;
    if (perm.endsWith(':*')) {
      const domain = perm.slice(0, -2);
      if (domain === 'menu') continue;
      const matching = ALL_PERMISSION_KEYS.filter((k) => k.startsWith(`${domain}:`));
      for (const k of matching) out.add(k);
    } else if (ALL_PERMISSION_KEYS.includes(perm)) {
      out.add(perm);
    }
  }
  return Array.from(out);
}

/**
 * Toggles a single permission key cleanly, automatically expanding any `domain:*` wildcard
 * if a user unchecks a single permission within a wildcarded domain.
 */
export function togglePermissionInList(current: string[], targetKey: string): string[] {
  const currentlyGranted = isPermissionKeyGranted(current, targetKey);
  const [targetDomain] = targetKey.split(':');

  // Start from expanded keys for the affected domain if wildcard is present
  const next = new Set<string>();
  let expandedAffectedDomain = false;
  for (const perm of current) {
    if (perm === '*') {
      for (const k of ALL_PERMISSION_KEYS) next.add(k);
      next.add(MENU_CONFIGURED_KEY);
      for (const mk of ALL_MENU_PERMISSION_KEYS) next.add(mk);
      expandedAffectedDomain = true;
    } else if (targetDomain && perm === `${targetDomain}:*`) {
      for (const k of ALL_PERMISSION_KEYS) {
        if (k.startsWith(`${targetDomain}:`)) next.add(k);
      }
      expandedAffectedDomain = true;
    } else {
      next.add(perm);
    }
  }

  if (currentlyGranted) {
    next.delete(targetKey);
  } else {
    if (!expandedAffectedDomain || !next.has(targetKey)) {
      next.add(targetKey);
    }
  }

  return Array.from(next);
}

/**
 * Selects or clears all permissions within a module group cleanly.
 */
export function setModulePermissionsInList(
  current: string[],
  moduleKeys: string[],
  selectAll: boolean
): string[] {
  const affectedDomains = new Set(moduleKeys.map((k) => k.split(':')[0]));
  const next = new Set<string>();

  for (const perm of current) {
    if (perm === '*') {
      for (const k of ALL_PERMISSION_KEYS) next.add(k);
      next.add(MENU_CONFIGURED_KEY);
      for (const mk of ALL_MENU_PERMISSION_KEYS) next.add(mk);
    } else if (perm.endsWith(':*') && affectedDomains.has(perm.slice(0, -2))) {
      const dom = perm.slice(0, -2);
      for (const k of ALL_PERMISSION_KEYS) {
        if (k.startsWith(`${dom}:`)) next.add(k);
      }
    } else {
      next.add(perm);
    }
  }

  for (const k of moduleKeys) {
    if (selectAll) {
      next.add(k);
    } else {
      next.delete(k);
    }
  }

  return Array.from(next);
}
