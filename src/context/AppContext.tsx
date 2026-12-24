/**
 * SUOXI Skin Care & Aesthetic Center CRM
 * Global Application Context & State Provider
 */

import React, { createContext, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import { api, ApiClientError } from '../api/client.ts';
import type { User, UserRole, Branch } from '../types/index.ts';
import {
  canAccessRouteState,
  canAccessView,
  canSearchPatients,
  getDefaultHomePathForUser,
} from '../utils/rbac.ts';

export type Language = 'en' | 'bn';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  description?: string;
  message?: string;
}

interface AppContextType {
  currentUser: User | null;
  setCurrentUser: (u: User) => void;
  userRole: UserRole;
  isAuthChecking: boolean;
  authRequired: boolean;
  mustChangePassword: boolean;
  clearMustChangePassword: () => void;
  login: (
    identifier: string,
    password: string
  ) => Promise<{
    requires2FA?: boolean;
    challengeId?: string;
    maskedPhone?: string;
    expiresInMinutes?: number;
    previewOtp?: string;
    mustChangePassword?: boolean;
  }>;
  verifyTwoFactor: (
    challengeId: string,
    otpCode: string,
    options?: { deferCommit?: boolean }
  ) => Promise<{
    mustChangePassword?: boolean;
    commitSession?: () => Promise<{ mustChangePassword: boolean }>;
  }>;
  logout: () => Promise<void>;
  branches: Branch[];
  activeBranchId: string;
  setActiveBranchId: (id: string) => void;
  refreshBranches: () => Promise<void>;
  refreshCurrentUser: (force?: boolean) => Promise<User | null>;
  language: Language;
  setLanguage: (lang: Language) => void;
  toasts: ToastMessage[];
  addToast: (toast: Omit<ToastMessage, 'id'>) => void;
  removeToast: (id: string) => void;
  isQuickBookOpen: boolean;
  setIsQuickBookOpen: (open: boolean) => void;
  isPatientRegistrationOpen: boolean;
  setIsPatientRegistrationOpen: (open: boolean) => void;
  isSearchOpen: boolean;
  setIsSearchOpen: (open: boolean) => void;
  currentView: string;
  setCurrentView: (view: string) => void;
  selectedPatientId: string | null;
  setSelectedPatientId: (id: string | null) => void;
  activePrescriptionPrintId: string | null;
  setActivePrescriptionPrintId: (id: string | null) => void;
  currentPath: string;
  navigate: (path: string, replace?: boolean) => void;
  isAddTreatmentOpen: boolean;
  setIsAddTreatmentOpen: (open: boolean) => void;
  isAddCategoryOpen: boolean;
  setIsAddCategoryOpen: (open: boolean) => void;
  packageActiveTab: 'list' | 'sessions' | 'create';
  setPackageActiveTab: (tab: 'list' | 'sessions' | 'create') => void;
  isAddPackageOpen: boolean;
  setIsAddPackageOpen: (open: boolean) => void;
}

// Canonical Option 'খ' (Standard RESTful Aesthetic CRM Slugs) Resolver
export function resolveRouteFromPath(rawPath: string): {
  view: string;
  packageTab: 'list' | 'sessions' | 'create';
  addTreatment: boolean;
  addCategory: boolean;
  addPackage: boolean;
  canonicalPath: string;
} {
  const clean = (rawPath || '/').toLowerCase().split('?')[0].replace(/\/+$/, '') || '/';

  // Staff Login Route
  if (clean === '/login' || clean === '/auth/login') {
    return { view: 'login', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/login' };
  }

  // 0. Executive Dashboard (SmartDesk styled)
  if (clean === '/dashboard' || clean === '/' || clean === '') {
    return { view: 'dashboard', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/dashboard' };
  }

  // 1. CRM
  if (clean === '/crm/reception' || clean === '/crm/check-in' || clean === '/reception') {
    return { view: 'reception-checkin', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/crm/reception' };
  }
  if (clean === '/crm/appointments') {
    return { view: 'appointments', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/crm/appointments' };
  }
  if (clean === '/crm/followups' || clean === '/crm/followup') {
    return { view: 'call-center', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/crm/followups' };
  }
  if (clean === '/crm/patients' || clean === '/crm/patient-list' || clean === '/patients') {
    return { view: 'patients', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/crm/patients' };
  }

  // 2. Treatment
  if (
    clean === '/treatments/new' ||
    clean === '/treatments/add-new' ||
    clean === '/treatment/add-new' ||
    clean === '/treatments/create'
  ) {
    return { view: 'treatments', packageTab: 'list', addTreatment: true, addCategory: false, addPackage: false, canonicalPath: '/treatments/new' };
  }
  if (
    clean === '/treatments/categories' ||
    clean === '/treatments/category' ||
    clean === '/treatment/category' ||
    clean === '/treatment/categories'
  ) {
    return { view: 'treatments', packageTab: 'list', addTreatment: false, addCategory: true, addPackage: false, canonicalPath: '/treatments/categories' };
  }
  if (clean === '/treatments' || clean === '/treatments/list' || clean === '/treatment/list' || clean === '/treatment') {
    return { view: 'treatments', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/treatments' };
  }

  // 3. Package
  if (
    clean === '/packages/new' ||
    clean === '/packages/add-new' ||
    clean === '/package/add-new' ||
    clean === '/packages/create'
  ) {
    return { view: 'sessions', packageTab: 'create', addTreatment: false, addCategory: false, addPackage: true, canonicalPath: '/packages/new' };
  }
  if (clean === '/packages/sessions' || clean === '/package/sessions') {
    return { view: 'sessions', packageTab: 'sessions', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/packages/sessions' };
  }
  if (clean === '/packages' || clean === '/packages/list' || clean === '/package/list' || clean === '/package') {
    return { view: 'sessions', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/packages' };
  }

  // 4. Consultation & Medical Records (EMR)
  if (
    clean === '/consultation' ||
    clean === '/consultation/desk' ||
    clean === '/doctor' ||
    clean === '/consultations'
  ) {
    return { view: 'consultation-desk', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/consultation/desk' };
  }
  if (
    clean === '/consultation/prescriptions' ||
    clean === '/prescriptions' ||
    clean === '/prescription-list' ||
    clean === '/prescription'
  ) {
    return { view: 'prescription-list', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/consultation/prescriptions' };
  }
  if (
    clean === '/consultation/documents' ||
    clean === '/consultation/attachments' ||
    clean === '/medical-documents' ||
    clean === '/medical-records' ||
    clean === '/documents'
  ) {
    return { view: 'medical-documents', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/consultation/documents' };
  }
  if (
    clean === '/consultation/protocols' ||
    clean === '/rx-protocols' ||
    clean === '/protocols'
  ) {
    return { view: 'rx-protocols', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/consultation/protocols' };
  }
  if (
    clean === '/consultation/assistant-evaluations' ||
    clean === '/assistant-evaluations' ||
    clean === '/evaluations'
  ) {
    return {
      view: 'assistant-evaluations',
      packageTab: 'list',
      addTreatment: false,
      addCategory: false,
      addPackage: false,
      canonicalPath: '/consultation/assistant-evaluations',
    };
  }

  // 5. Clinical & Operations
  if (clean === '/calendar') {
    return { view: 'calendar', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/calendar' };
  }
  if (clean === '/lifestyle' || clean === '/guidance') {
    return { view: 'guidance', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/lifestyle' };
  }
  // 5. Billing & Cashier Counter
  if (clean === '/billing/counter' || clean === '/billing' || clean === '/pos') {
    return { view: 'billing-counter', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/billing/counter' };
  }
  if (clean === '/billing/invoices' || clean === '/invoices') {
    return { view: 'billing-invoices', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/billing/invoices' };
  }
  if (clean === '/billing/refunds' || clean === '/billing/returns' || clean === '/refunds') {
    return { view: 'billing-refunds', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/billing/refunds' };
  }
  if (clean === '/billing/closing' || clean === '/billing/daily-closing') {
    return { view: 'billing-closing', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/billing/closing' };
  }
  if (clean === '/billing/sales-report' || clean === '/billing/sales' || clean === '/sales-report' || clean === '/reports/sales') {
    return { view: 'billing-sales-report', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/billing/sales-report' };
  }
  // 6. Inventory & Pharmacy
  if (clean === '/inventory/stock' || clean === '/inventory') {
    return { view: 'inventory-stock', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/inventory/stock' };
  }
  if (clean === '/inventory/products' || clean === '/inventory/catalog') {
    return { view: 'inventory-products', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/inventory/products' };
  }
  if (clean === '/inventory/purchases' || clean === '/inventory/po' || clean === '/inventory/grn') {
    return { view: 'inventory-purchases', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/inventory/purchases' };
  }
  if (clean === '/inventory/adjustments' || clean === '/inventory/logs' || clean === '/inventory/movements') {
    return { view: 'inventory-adjustments', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/inventory/adjustments' };
  }
  if (clean === '/inventory/suppliers' || clean === '/inventory/vendors') {
    return { view: 'inventory-suppliers', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/inventory/suppliers' };
  }
  // 6.1 Clinic Store (Standalone Internal Supplies & Instruments)
  if (clean === '/store' || clean === '/store/stock' || clean === '/store/catalog') {
    return { view: 'store-stock', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/store/stock' };
  }
  if (clean === '/store/requisitions' || clean === '/store/requests' || clean === '/store/issue') {
    return { view: 'store-requisitions', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/store/requisitions' };
  }
  if (clean === '/store/instruments' || clean === '/store/custody' || clean === '/store/assets') {
    return { view: 'store-instruments', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/store/instruments' };
  }
  if (clean === '/store/ledger' || clean === '/store/reports' || clean === '/store/opex') {
    return { view: 'store-ledger', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/store/ledger' };
  }
  // 6.2 Referrals & Commissions Sub-routes
  if (clean === '/referrals' || clean === '/referrals/directory') {
    return { view: 'referrals-directory', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/referrals/directory' };
  }
  if (clean === '/referrals/commissions' || clean === '/referrals/ledger') {
    return { view: 'referrals-commissions', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/referrals/commissions' };
  }
  if (clean === '/referrals/rules') {
    return { view: 'referrals-rules', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/referrals/rules' };
  }
  if (clean === '/referrals/payouts' || clean === '/referrals/settlements') {
    return { view: 'referrals-payouts', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/referrals/payouts' };
  }
  // 7. Integration: SMS & Email Gateways
  if (clean === '/integration/sms' || clean === '/integration' || clean === '/integrations') {
    return { view: 'integration-sms', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/integration/sms' };
  }
  if (clean === '/integration/email') {
    return { view: 'integration-email', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/integration/email' };
  }
  if (clean.startsWith('/portal')) {
    return { view: 'portal', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/portal' };
  }
  // 8. User Management & Access Control
  if (clean === '/users/staff' || clean === '/users' || clean === '/user' || clean === '/users/directory') {
    return { view: 'users-staff', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/users/staff' };
  }
  if (clean === '/users/roles' || clean === '/users/permissions') {
    return { view: 'users-roles', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/users/roles' };
  }
  if (clean === '/users/doctors' || clean === '/users/specialists') {
    return { view: 'users-doctors', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/users/doctors' };
  }
  if (clean === '/users/roster' || clean === '/users/rosters' || clean === '/users/therapists') {
    return { view: 'users-roster', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/users/roster' };
  }
  if (clean === '/users/security' || clean === '/users/audit' || clean === '/users/logs') {
    return { view: 'users-security', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/users/security' };
  }

  // 9. Security & System Settings
  if (clean === '/settings/general' || clean === '/settings' || clean === '/setting' || clean === '/settings/branches') {
    return { view: 'settings-general', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/settings/general' };
  }
  if (clean === '/settings/access-control' || clean === '/settings/rbac' || clean === '/settings/permissions') {
    return { view: 'settings-access-control', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/settings/access-control' };
  }
  if (clean === '/settings/security' || clean === '/settings/auth' || clean === '/settings/sessions') {
    return { view: 'settings-security', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/settings/security' };
  }
  if (clean === '/settings/scheduling' || clean === '/settings/slots' || clean === '/settings/timing') {
    return { view: 'settings-scheduling', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/settings/scheduling' };
  }
  if (clean === '/settings/backup' || clean === '/settings/backups' || clean === '/settings/recovery') {
    return { view: 'settings-backup', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/settings/backup' };
  }

  // Default to CRM Appointments
  return { view: 'appointments', packageTab: 'list', addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/crm/appointments' };
}

export function getCanonicalPathFromState(
  view: string,
  packageTab: 'list' | 'sessions' | 'create',
  addTreatment: boolean,
  addCategory: boolean,
  addPackage: boolean
): string {
  switch (view) {
    case 'login':
      return '/login';
    case 'dashboard':
      return '/dashboard';
    case 'appointments':
      return '/crm/appointments';
    case 'call-center':
      return '/crm/followups';
    case 'patients':
      return '/crm/patients';
    case 'treatments':
      if (addTreatment) return '/treatments/new';
      if (addCategory) return '/treatments/categories';
      return '/treatments';
    case 'sessions':
      if (addPackage || packageTab === 'create') return '/packages/new';
      if (packageTab === 'sessions') return '/packages/sessions';
      return '/packages';
    case 'calendar':
      return '/calendar';
    case 'guidance':
    case 'lifestyle':
      return '/lifestyle';
    case 'consultation-desk':
    case 'doctor':
      return '/consultation/desk';
    case 'prescription-list':
    case 'prescriptions':
      return '/consultation/prescriptions';
    case 'medical-documents':
    case 'documents':
      return '/consultation/documents';
    case 'rx-protocols':
      return '/consultation/protocols';
    case 'assistant-evaluations':
      return '/consultation/assistant-evaluations';
    case 'reception-checkin':
    case 'reception':
      return '/crm/reception';
    case 'billing-counter':
    case 'billing':
      return '/billing/counter';
    case 'billing-invoices':
    case 'invoices':
      return '/billing/invoices';
    case 'billing-refunds':
    case 'refunds':
      return '/billing/refunds';
    case 'billing-closing':
      return '/billing/closing';
    case 'inventory-stock':
    case 'inventory':
      return '/inventory/stock';
    case 'inventory-products':
      return '/inventory/products';
    case 'inventory-purchases':
      return '/inventory/purchases';
    case 'inventory-adjustments':
      return '/inventory/adjustments';
    case 'inventory-suppliers':
      return '/inventory/suppliers';
    case 'store-stock':
    case 'store':
      return '/store/stock';
    case 'store-requisitions':
      return '/store/requisitions';
    case 'store-instruments':
      return '/store/instruments';
    case 'store-ledger':
      return '/store/ledger';
    case 'referrals-directory':
    case 'referrals':
      return '/referrals/directory';
    case 'referrals-commissions':
      return '/referrals/commissions';
    case 'referrals-rules':
      return '/referrals/rules';
    case 'referrals-payouts':
      return '/referrals/payouts';
    case 'integration-sms':
      return '/integration/sms';
    case 'integration-email':
      return '/integration/email';
    case 'portal':
      return '/portal';
    case 'audit':
      return '/audit';
    case 'users-staff':
    case 'users':
      return '/users/staff';
    case 'users-roles':
      return '/users/roles';
    case 'users-doctors':
      return '/users/doctors';
    case 'users-roster':
      return '/users/roster';
    case 'users-security':
      return '/users/security';
    case 'settings-general':
    case 'settings':
      return '/settings/general';
    case 'settings-access-control':
      return '/settings/access-control';
    case 'settings-security':
      return '/settings/security';
    case 'settings-scheduling':
      return '/settings/scheduling';
    case 'settings-backup':
      return '/settings/backup';
    default:
      return '/crm/appointments';
  }
}

const AppContext = createContext<AppContextType | undefined>(undefined);

export const AppProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isAuthChecking, setIsAuthChecking] = useState<boolean>(true);
  const [authRequired, setAuthRequired] = useState<boolean>(true);
  const [mustChangePassword, setMustChangePassword] = useState<boolean>(false);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [activeBranchId, setActiveBranchId] = useState<string>('');
  const [language, setLanguage] = useState<Language>('en');
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [isQuickBookOpen, setIsQuickBookOpen] = useState(false);
  const [isPatientRegistrationOpen, setIsPatientRegistrationOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);

  // Initialize initial route from browser URL
  const rawInitialPath = typeof window !== 'undefined' ? window.location.pathname : '/';
  const initialResolved = typeof window !== 'undefined'
    ? resolveRouteFromPath(rawInitialPath)
    : { view: 'dashboard', packageTab: 'list' as const, addTreatment: false, addCategory: false, addPackage: false, canonicalPath: '/dashboard' };

  const postLoginPathRef = useRef<string>(
    rawInitialPath &&
      rawInitialPath !== '/' &&
      !rawInitialPath.toLowerCase().startsWith('/login') &&
      !rawInitialPath.toLowerCase().startsWith('/auth/login') &&
      !rawInitialPath.toLowerCase().startsWith('/portal')
      ? initialResolved.canonicalPath
      : '/dashboard'
  );
  const isAuthenticatedRef = useRef<boolean>(false);
  const currentUserRef = useRef<User | null>(null);
  currentUserRef.current = currentUser;

  const [currentView, setCurrentView] = useState<string>(initialResolved.view);
  const [currentPath, setCurrentPath] = useState<string>(initialResolved.canonicalPath);
  const [selectedPatientId, setSelectedPatientId] = useState<string | null>(null);
  const [activePrescriptionPrintId, setActivePrescriptionPrintId] = useState<string | null>(null);
  const [isAddTreatmentOpen, setIsAddTreatmentOpen] = useState(initialResolved.addTreatment);
  const [isAddCategoryOpen, setIsAddCategoryOpen] = useState(initialResolved.addCategory);
  const [packageActiveTab, setPackageActiveTab] = useState<'list' | 'sessions' | 'create'>(initialResolved.packageTab);
  const [isAddPackageOpen, setIsAddPackageOpen] = useState(initialResolved.addPackage);

  // Back/forward browser navigation with auth & RBAC route enforcement
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handlePopState = () => {
      const pathNow = window.location.pathname;
      if (pathNow.toLowerCase().startsWith('/portal')) {
        setCurrentView('portal');
        setCurrentPath('/portal');
        return;
      }

      if (!isAuthenticatedRef.current) {
        if (pathNow !== '/login') {
          window.history.replaceState({ path: '/login' }, '', '/login');
        }
        setCurrentView('login');
        setCurrentPath('/login');
        return;
      }

      const resolved = resolveRouteFromPath(pathNow);
      const user = currentUserRef.current;
      const defaultHome = getDefaultHomePathForUser(user);
      if (resolved.view === 'login' || (user && !canAccessRouteState(user, resolved))) {
        const homeResolved = resolveRouteFromPath(defaultHome);
        window.history.replaceState({ path: homeResolved.canonicalPath }, '', homeResolved.canonicalPath);
        setCurrentView(homeResolved.view);
        setPackageActiveTab(homeResolved.packageTab);
        setIsAddTreatmentOpen(homeResolved.addTreatment);
        setIsAddCategoryOpen(homeResolved.addCategory);
        setIsAddPackageOpen(homeResolved.addPackage);
        setCurrentPath(homeResolved.canonicalPath);
        return;
      }

      if (resolved.view === 'patients' && !pathNow.includes('/patients/')) {
        setSelectedPatientId(null);
      }
      setCurrentView(resolved.view);
      setPackageActiveTab(resolved.packageTab);
      setIsAddTreatmentOpen(resolved.addTreatment);
      setIsAddCategoryOpen(resolved.addCategory);
      setIsAddPackageOpen(resolved.addPackage);
      setCurrentPath(resolved.canonicalPath);
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Central Navigate function for Option 'খ' slugs
  const navigate = (targetPath: string, replace = false) => {
    let resolved = resolveRouteFromPath(targetPath);

    // Block navigating to protected routes while unauthenticated (allow /portal & /login)
    if (!isAuthenticatedRef.current && resolved.view !== 'portal' && resolved.view !== 'login') {
      postLoginPathRef.current = resolved.canonicalPath;
      setCurrentView('login');
      setCurrentPath('/login');
      if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
        window.history.replaceState({ path: '/login' }, '', '/login');
      }
      return;
    }

    const user = currentUserRef.current;
    if (isAuthenticatedRef.current && user) {
      if (resolved.view === 'login' || !canAccessRouteState(user, resolved)) {
        resolved = resolveRouteFromPath(getDefaultHomePathForUser(user));
        replace = true;
      }
    }

    if (resolved.view === 'patients' && !targetPath.includes('/patients/')) {
      setSelectedPatientId(null);
    }
    setCurrentView(resolved.view);
    setPackageActiveTab(resolved.packageTab);
    setIsAddTreatmentOpen(resolved.addTreatment);
    setIsAddCategoryOpen(resolved.addCategory);
    setIsAddPackageOpen(resolved.addPackage);
    setCurrentPath(resolved.canonicalPath);

    if (typeof window !== 'undefined') {
      if (replace) {
        window.history.replaceState({ path: resolved.canonicalPath }, '', resolved.canonicalPath);
      } else {
        window.history.pushState({ path: resolved.canonicalPath }, '', resolved.canonicalPath);
      }
    }
  };

  // Sync URL when direct view setters are called
  const setViewWithSync = (newView: string) => {
    if (!isAuthenticatedRef.current && newView !== 'portal' && newView !== 'login') {
      return;
    }
    if (currentUserRef.current && !canAccessView(currentUserRef.current, newView)) {
      return;
    }
    if (newView === 'patients') {
      setSelectedPatientId(null);
    }
    setCurrentView(newView);
    const newPath = getCanonicalPathFromState(newView, packageActiveTab, false, false, false);
    setIsAddTreatmentOpen(false);
    setIsAddCategoryOpen(false);
    setIsAddPackageOpen(false);
    setCurrentPath(newPath);
    if (typeof window !== 'undefined' && window.location.pathname !== newPath) {
      window.history.pushState({ path: newPath }, '', newPath);
    }
  };

  const setPackageTabWithSync = (tab: 'list' | 'sessions' | 'create') => {
    setPackageActiveTab(tab);
    const addPkg = tab === 'create';
    setIsAddPackageOpen(addPkg);
    const newPath = getCanonicalPathFromState('sessions', tab, false, false, addPkg);
    setCurrentPath(newPath);
    if (typeof window !== 'undefined' && window.location.pathname !== newPath) {
      window.history.pushState({ path: newPath }, '', newPath);
    }
  };

  const setAddTreatmentWithSync = (open: boolean) => {
    setIsAddTreatmentOpen(open);
    if (open) setIsAddCategoryOpen(false);
    const newPath = getCanonicalPathFromState('treatments', packageActiveTab, open, false, false);
    setCurrentPath(newPath);
    if (typeof window !== 'undefined' && window.location.pathname !== newPath) {
      window.history.pushState({ path: newPath }, '', newPath);
    }
  };

  const setAddCategoryWithSync = (open: boolean) => {
    setIsAddCategoryOpen(open);
    if (open) setIsAddTreatmentOpen(false);
    const newPath = getCanonicalPathFromState('treatments', packageActiveTab, false, open, false);
    setCurrentPath(newPath);
    if (typeof window !== 'undefined' && window.location.pathname !== newPath) {
      window.history.pushState({ path: newPath }, '', newPath);
    }
  };

  const setAddPackageWithSync = (open: boolean) => {
    setIsAddPackageOpen(open);
    const tab = open ? 'create' : packageActiveTab === 'create' ? 'list' : packageActiveTab;
    setPackageActiveTab(tab);
    const newPath = getCanonicalPathFromState('sessions', tab, false, false, open);
    setCurrentPath(newPath);
    if (typeof window !== 'undefined' && window.location.pathname !== newPath) {
      window.history.pushState({ path: newPath }, '', newPath);
    }
  };

  const syncBranchesSelection = (branchList: Branch[], preferredBranchId?: string) => {
    setBranches(branchList);
    setActiveBranchId((currentId) => {
      if (currentId && branchList.some((b) => b.id === currentId)) {
        return currentId;
      }
      if (preferredBranchId && branchList.some((b) => b.id === preferredBranchId)) {
        return preferredBranchId;
      }
      const firstActive = branchList.find((b) => b.isActive !== false);
      return firstActive?.id || branchList[0]?.id || preferredBranchId || '';
    });
  };

  const refreshBranches = async () => {
    const branchList = await api.branches.list();
    syncBranchesSelection(branchList, currentUser?.branchId);
  };

  const sessionTimeoutMinutesRef = useRef<number>(60);
  const lastActivityAtRef = useRef<number>(Date.now());
  const lastHeartbeatAtRef = useRef<number>(Date.now());
  const isAutoLoggingOutRef = useRef<boolean>(false);

  const touchUserActivity = (forceSyncStorage = false) => {
    const now = Date.now();
    if (!forceSyncStorage && now - lastActivityAtRef.current < 5_000) return;
    lastActivityAtRef.current = now;
    try {
      window.localStorage.setItem('suoxi_last_activity_at', String(now));
    } catch {
      // ignore storage quota errors
    }
  };

  const syncPolicyTimeout = async () => {
    try {
      const summary = await api.settings.getPolicySummary();
      const mins = Number(summary?.sessionTimeoutMinutes || 60);
      if (Number.isFinite(mins) && mins >= 5) {
        sessionTimeoutMinutesRef.current = Math.min(24 * 60, Math.round(mins));
      }
    } catch {
      // keep existing timeout default (60 mins)
    }
  };

  const loadAuthenticatedContext = async () => {
    const [mePayload, branchList] = await Promise.all([api.auth.meWithMeta(), api.branches.list()]);
    const needsPwdReset = Boolean(mePayload.mustChangePassword);
    isAuthenticatedRef.current = !needsPwdReset;
    currentUserRef.current = mePayload.user;
    setCurrentUser(mePayload.user);
    setMustChangePassword(needsPwdReset);
    setAuthRequired(needsPwdReset);
    syncBranchesSelection(branchList, mePayload.user.branchId);
    touchUserActivity(true);
    void syncPolicyTimeout();
    return { user: mePayload.user, mustChangePassword: needsPwdReset };
  };

  const lastUserRefreshAtRef = useRef<number>(0);

  const refreshCurrentUser = async (force = false): Promise<User | null> => {
    const now = Date.now();
    if (!force && now - lastUserRefreshAtRef.current < 20_000) {
      return currentUserRef.current;
    }
    lastUserRefreshAtRef.current = now;
    try {
      const mePayload = await api.auth.meWithMeta();
      isAuthenticatedRef.current = true;
      currentUserRef.current = mePayload.user;
      setCurrentUser(mePayload.user);
      return mePayload.user;
    } catch {
      return currentUserRef.current;
    }
  };

  const resolveLandingPathForUser = (user: User, preferredPath?: string) => {
    const defaultHome = getDefaultHomePathForUser(user);
    if (!preferredPath || preferredPath === '/' || preferredPath.toLowerCase().startsWith('/login')) {
      return defaultHome;
    }
    const resolvedTarget = resolveRouteFromPath(preferredPath);
    return canAccessRouteState(user, resolvedTarget) ? resolvedTarget.canonicalPath : defaultHome;
  };

  // Initialize initial user and branches before unlocking workspace UI
  useEffect(() => {
    let active = true;
    async function init() {
      const pathNow = typeof window !== 'undefined' ? window.location.pathname : '/';
      if (pathNow.toLowerCase().startsWith('/portal')) {
        if (active) {
          setIsAuthChecking(false);
        }
        return;
      }

      try {
        const { user, mustChangePassword: needsPwdReset } = await loadAuthenticatedContext();
        if (!active) return;

        if (needsPwdReset) {
          setCurrentView('login');
          setCurrentPath('/login');
          if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
            window.history.replaceState({ path: '/login' }, '', '/login');
          }
          return;
        }

        const currentSlug = typeof window !== 'undefined' ? window.location.pathname.toLowerCase().replace(/\/+$/, '') || '/' : '/';
        const resolved = resolveRouteFromPath(currentSlug);
        if (
          currentSlug === '/login' ||
          currentSlug === '/auth/login' ||
          currentSlug === '/' ||
          !canAccessRouteState(user, resolved)
        ) {
          navigate(getDefaultHomePathForUser(user), true);
        } else {
          if (typeof window !== 'undefined' && window.location.pathname !== resolved.canonicalPath) {
            window.history.replaceState({ path: resolved.canonicalPath }, '', resolved.canonicalPath);
          }
          setCurrentView(resolved.view);
          setPackageActiveTab(resolved.packageTab);
          setIsAddTreatmentOpen(resolved.addTreatment);
          setIsAddCategoryOpen(resolved.addCategory);
          setIsAddPackageOpen(resolved.addPackage);
          setCurrentPath(resolved.canonicalPath);
        }
      } catch (err) {
        if (!active) return;
        isAuthenticatedRef.current = false;
        currentUserRef.current = null;
        setAuthRequired(true);
        setCurrentUser(null);
        setCurrentView('login');
        setCurrentPath('/login');
        if (typeof window !== 'undefined' && window.location.pathname !== '/login') {
          window.history.replaceState({ path: '/login' }, '', '/login');
        }
        if (!(err instanceof ApiClientError && err.status === 401)) {
          console.error('Initialization error:', err);
        }
      } finally {
        if (active) {
          setIsAuthChecking(false);
        }
      }
    }
    init();
    return () => {
      active = false;
    };
  }, []);

  const finalizeAuthenticatedSession = async (user: User, mustChangePwd?: boolean) => {
    currentUserRef.current = user;
    setCurrentUser(user);
    const needsPwdReset = Boolean(mustChangePwd);
    isAuthenticatedRef.current = !needsPwdReset;
    setMustChangePassword(needsPwdReset);
    setAuthRequired(needsPwdReset);
    setIsAuthChecking(false);
    try {
      const branchList = await api.branches.list();
      syncBranchesSelection(branchList, user.branchId);
    } catch {
      if (user.branchId) {
        setActiveBranchId(user.branchId);
      }
    }
    touchUserActivity(true);
    void syncPolicyTimeout();
    if (!needsPwdReset) {
      navigate(resolveLandingPathForUser(user, postLoginPathRef.current), true);
    }
    return { mustChangePassword: needsPwdReset };
  };

  const login = async (identifier: string, password: string) => {
    const result = await api.auth.login(identifier, password);
    if (result.requires2FA && result.challengeId) {
      return {
        requires2FA: true,
        challengeId: result.challengeId,
        maskedPhone: result.maskedPhone,
        expiresInMinutes: result.expiresInMinutes,
        previewOtp: result.previewOtp,
      };
    }
    if (!result.user) {
      throw new Error('Authentication session could not be established.');
    }
    return finalizeAuthenticatedSession(result.user, result.mustChangePassword);
  };

  const verifyTwoFactor = async (
    challengeId: string,
    otpCode: string,
    options?: { deferCommit?: boolean }
  ) => {
    const result = await api.auth.verify2FA(challengeId, otpCode);
    if (options?.deferCommit) {
      return {
        mustChangePassword: Boolean(result.mustChangePassword),
        commitSession: () => finalizeAuthenticatedSession(result.user, result.mustChangePassword),
      };
    }
    return finalizeAuthenticatedSession(result.user, result.mustChangePassword);
  };

  const clearMustChangePassword = () => {
    isAuthenticatedRef.current = true;
    setMustChangePassword(false);
    setAuthRequired(false);
    const user = currentUserRef.current;
    navigate(user ? resolveLandingPathForUser(user, postLoginPathRef.current) : '/login', true);
  };

  const logout = async () => {
    try {
      await api.auth.logout();
    } finally {
      isAuthenticatedRef.current = false;
      currentUserRef.current = null;
      postLoginPathRef.current = '';
      setCurrentUser(null);
      setMustChangePassword(false);
      setAuthRequired(true);
      setBranches([]);
      setActiveBranchId('');
      setCurrentView('login');
      setCurrentPath('/login');
      if (typeof window !== 'undefined') {
        window.history.replaceState({ path: '/login' }, '', '/login');
      }
    }
  };

  // Keyboard shortcut Ctrl+K / Cmd+K for patient search
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isAuthenticatedRef.current || !canSearchPatients(currentUserRef.current)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Re-sync role permissions & overrides when user switches back to this tab
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const syncPermissionsOnResume = () => {
      if (!isAuthenticatedRef.current) return;
      if (document.visibilityState === 'hidden') return;
      void refreshCurrentUser(false);
    };
    window.addEventListener('focus', syncPermissionsOnResume);
    document.addEventListener('visibilitychange', syncPermissionsOnResume);
    return () => {
      window.removeEventListener('focus', syncPermissionsOnResume);
      document.removeEventListener('visibilitychange', syncPermissionsOnResume);
    };
  }, []);

  // Real-time Inactivity Auto-Logout (honors Security Settings `sessionTimeoutMinutes`, default 60 mins)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleActivity = () => {
      if (!isAuthenticatedRef.current) return;
      touchUserActivity(false);
    };

    const handlePolicyUpdated = () => {
      if (!isAuthenticatedRef.current) return;
      void syncPolicyTimeout();
    };

    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'suoxi_last_activity_at' && e.newValue) {
        const parsed = Number(e.newValue);
        if (Number.isFinite(parsed) && parsed > lastActivityAtRef.current) {
          lastActivityAtRef.current = parsed;
        }
      }
    };

    const activityEvents: Array<keyof WindowEventMap> = [
      'mousemove',
      'mousedown',
      'keydown',
      'touchstart',
      'scroll',
      'click',
    ];
    for (const ev of activityEvents) {
      window.addEventListener(ev, handleActivity, { passive: true });
    }
    window.addEventListener('suoxi:policy-updated', handlePolicyUpdated);
    window.addEventListener('storage', handleStorage);

    const intervalId = window.setInterval(() => {
      if (!isAuthenticatedRef.current || isAutoLoggingOutRef.current) return;

      let latestActivity = lastActivityAtRef.current;
      try {
        const stored = Number(window.localStorage.getItem('suoxi_last_activity_at') || 0);
        if (Number.isFinite(stored) && stored > latestActivity) {
          latestActivity = stored;
          lastActivityAtRef.current = stored;
        }
      } catch {
        // ignore
      }

      const timeoutMins = Math.max(5, sessionTimeoutMinutesRef.current || 60);
      const idleMs = Date.now() - latestActivity;

      if (idleMs >= timeoutMins * 60_000) {
        isAutoLoggingOutRef.current = true;
        void logout().finally(() => {
          isAutoLoggingOutRef.current = false;
          addToast({
            type: 'warning',
            title: language === 'bn' ? 'নিষ্ক্রিয়তার কারণে লগআউট হয়েছে' : 'Logged Out Due to Inactivity',
            description:
              language === 'bn'
                ? `${timeoutMins} মিনিট কোনো কাজ না করায় নিরাপত্তার জন্য আপনার সেশন লগআউট করা হয়েছে।`
                : `Your session was automatically locked after ${timeoutMins} minutes of inactivity.`,
          });
        });
        return;
      }

      // Keep server sliding session alive if user has been active recently (max once every 5 mins)
      if (idleMs < 180_000 && Date.now() - lastHeartbeatAtRef.current >= 300_000) {
        lastHeartbeatAtRef.current = Date.now();
        void refreshCurrentUser(true);
      }
    }, 15_000);

    return () => {
      for (const ev of activityEvents) {
        window.removeEventListener(ev, handleActivity);
      }
      window.removeEventListener('suoxi:policy-updated', handlePolicyUpdated);
      window.removeEventListener('storage', handleStorage);
      window.clearInterval(intervalId);
    };
  }, [language]);

  const addToast = (toast: Omit<ToastMessage, 'id'>) => {
    const id = `toast-${Date.now()}-${Math.random()}`;
    const description = toast.description || toast.message;
    setToasts((prev) => [...prev, { ...toast, id, description }]);
    setTimeout(() => {
      removeToast(id);
    }, 4500);
  };

  const removeToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  const userRole = currentUser?.role || 'doctor';

  return (
    <AppContext.Provider
      value={{
        currentUser,
        setCurrentUser,
        userRole,
        isAuthChecking,
        authRequired,
        mustChangePassword,
        clearMustChangePassword,
        login,
        verifyTwoFactor,
        logout,
        branches,
        activeBranchId,
        setActiveBranchId,
        refreshBranches,
        refreshCurrentUser,
        language,
        setLanguage,
        toasts,
        addToast,
        removeToast,
        isQuickBookOpen,
        setIsQuickBookOpen,
        isPatientRegistrationOpen,
        setIsPatientRegistrationOpen,
        isSearchOpen,
        setIsSearchOpen,
        currentView,
        setCurrentView: setViewWithSync,
        currentPath,
        navigate,
        selectedPatientId,
        setSelectedPatientId,
        activePrescriptionPrintId,
        setActivePrescriptionPrintId,
        isAddTreatmentOpen,
        setIsAddTreatmentOpen: setAddTreatmentWithSync,
        isAddCategoryOpen,
        setIsAddCategoryOpen: setAddCategoryWithSync,
        packageActiveTab,
        setPackageActiveTab: setPackageTabWithSync,
        isAddPackageOpen,
        setIsAddPackageOpen: setAddPackageWithSync,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp() {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
}
