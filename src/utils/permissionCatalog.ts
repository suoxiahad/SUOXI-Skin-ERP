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
      { key: 'rx_protocols:create', label: 'Create, Edit & Delete Rx Protocols' },
      { key: 'files:read', label: 'View Medical Photos & Consent Forms' },
      { key: 'files:upload', label: 'Upload Clinical Photos & Documents' },
      { key: 'files:delete', label: 'Archive / Delete Clinical Photos & Documents' },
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

/**
 * Expands wildcards (`*` or `domain:*`) into concrete permission keys from PERMISSION_CATALOG.
 */
export function expandPermissionsToKeys(granted: string[]): string[] {
  if (granted.includes('*')) {
    return [...ALL_PERMISSION_KEYS];
  }
  const out = new Set<string>();
  for (const perm of granted) {
    if (perm.endsWith(':*')) {
      const domain = perm.slice(0, -2);
      const matching = ALL_PERMISSION_KEYS.filter((k) => k.startsWith(`${domain}:`));
      for (const k of matching) out.add(k);
    } else if (ALL_PERMISSION_KEYS.includes(perm)) {
      out.add(perm);
    } else {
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
