import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  LayoutDashboard,
  Users,
  Stethoscope,
  Sparkles,
  Package,
  PhoneCall,
  CheckCircle,
  AlertCircle,
  Eye,
  EyeOff,
  RefreshCw,
  Wallet,
  Building2,
  Receipt,
  Tag,
  Share2,
  Globe,
  MessageCircle,
  Award,
  Activity,
  ArrowRight,
  Plus,
  Trash2,
  X,
  Boxes,
  Calendar,
} from 'lucide-react';
import { useApp } from '../../../context/AppContext.tsx';
import { api } from '../../../api/client.ts';
import type {
  Appointment,
  Patient,
  Invoice,
  InvoiceRefund,
  InventoryItem,
  StoreLedgerSummary,
  TreatmentPackage,
  PackageDeduction,
  Consultation,
  CallCenterTask,
  User,
  StaffDutyRoster,
  ClinicExpense,
  ClinicExpenseCategory,
  PaymentMethod,
  PurchaseOrder,
  AdvanceWalletTransaction,
} from '../../../types/index.ts';
import type { CommissionPayoutDto } from '@suoxi/shared-types';
import { formatBDT, formatDateDhaka, formatTime12h } from '../../../utils/format.ts';
import { hasAnyPermission } from '../../../utils/rbac.ts';

type DashboardMode = 'general' | 'private';
type TimeRange = 'today' | 'month' | 'year' | 'all';
type BranchScope = 'branch' | 'all';
type InvoiceStatusFilter = 'all' | 'paid' | 'partial' | 'pending' | 'refunded' | 'void';

const BdtSymbol: React.FC<{ className?: string }> = ({ className = 'text-sm' }) => (
  <span className={`inline-flex items-center justify-center font-black leading-none select-none ${className}`} aria-hidden="true">
    ৳
  </span>
);

const EXPENSE_CATEGORIES: ClinicExpenseCategory[] = [
  'Rent & Utilities',
  'Staff Salary & Allowance',
  'Clinical Supplies & Consumables',
  'Equipment & Maintenance',
  'Marketing & Ads',
  'Petty Cash & Misc',
];

const PAYMENT_METHODS: Array<{ value: PaymentMethod; label: string }> = [
  { value: 'cash', label: 'Cash Counter' },
  { value: 'bangla_qr', label: 'Bangla QR' },
  { value: 'card', label: 'Card / POS' },
  { value: 'bkash', label: 'bKash Merchant' },
  { value: 'nagad', label: 'Nagad Business' },
  { value: 'bank_transfer', label: 'Bank Transfer' },
];

function getDhakaTodayStr(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function toDhakaDateStr(value?: string | null): string {
  if (!value) return '';
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return trimmed.slice(0, 10);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(parsed);
}

function matchesTimeRange(dateValue: string | undefined | null, range: TimeRange, todayStr: string): boolean {
  if (range === 'all') return true;
  const dateStr = toDhakaDateStr(dateValue);
  if (!dateStr) return false;
  if (range === 'today') return dateStr === todayStr;
  if (range === 'month') return dateStr.slice(0, 7) === todayStr.slice(0, 7);
  if (range === 'year') return dateStr.slice(0, 4) === todayStr.slice(0, 4);
  return true;
}

function normalizeLeadChannel(bookingMethod?: string, callReference?: string, referredBy?: string): {
  label: string;
  color: string;
  kind: 'social' | 'web' | 'whatsapp' | 'referral' | 'walkin' | 'phone';
} {
  const raw = `${bookingMethod || ''} ${callReference || ''} ${referredBy || ''}`.toLowerCase();
  if (raw.includes('facebook') || raw.includes('instagram') || raw.includes('fb') || raw.includes('ig') || raw.includes('social')) {
    return { label: 'Facebook & Instagram', color: 'bg-indigo-600', kind: 'social' };
  }
  if (raw.includes('whatsapp') || raw.includes('wa')) {
    return { label: 'WhatsApp Helpline', color: 'bg-emerald-600', kind: 'whatsapp' };
  }
  if (raw.includes('web') || raw.includes('online') || raw.includes('portal')) {
    return { label: 'Website & Online Portal', color: 'bg-cyan-600', kind: 'web' };
  }
  if (raw.includes('walk')) {
    return { label: 'Walk-in / Reception', color: 'bg-amber-600', kind: 'walkin' };
  }
  if (raw.includes('refer') || raw.includes('dr.') || raw.includes('partner') || referredBy) {
    return { label: 'Doctor & Patient Referrals', color: 'bg-rose-600', kind: 'referral' };
  }
  return { label: 'Phone / Call Center', color: 'bg-slate-700', kind: 'phone' };
}

function getMonthDayBadge(dateStr: string): { day: string; month: string } {
  const clean = toDhakaDateStr(dateStr);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return { day: '--', month: '---' };
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const [, m, d] = clean.split('-');
  return {
    day: d,
    month: months[Math.max(0, parseInt(m, 10) - 1)] || m,
  };
}

export const ExecutiveDashboardView: React.FC = () => {
  const {
    currentUser,
    navigate,
    addToast,
    branches,
    activeBranchId,
  } = useApp();

  const canViewPrivate = useMemo(
    () =>
      hasAnyPermission(currentUser, [
        'billing:read',
        'billing:*',
        'invoices:read',
        'payments:read',
        'daily_closing:*',
        '*',
      ]),
    [currentUser]
  );

  const canRecordExpense = useMemo(
    () => hasAnyPermission(currentUser, ['billing:create', 'billing:*', 'daily_closing:*', '*']),
    [currentUser]
  );

  const [mode, setMode] = useState<DashboardMode>('general');
  const [timeRange, setTimeRange] = useState<TimeRange>('today');
  const [branchScope, setBranchScope] = useState<BranchScope>('branch');
  const [invoiceFilter, setInvoiceFilter] = useState<InvoiceStatusFilter>('all');
  const [showWalletBalances, setShowWalletBalances] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  // Live API Data States (Zero Mock Fallbacks)
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [packages, setPackages] = useState<TreatmentPackage[]>([]);
  const [deductions, setDeductions] = useState<PackageDeduction[]>([]);
  const [consultations, setConsultations] = useState<Consultation[]>([]);
  const [callTasks, setCallTasks] = useState<CallCenterTask[]>([]);
  const [staffUsers, setStaffUsers] = useState<User[]>([]);
  const [rosters, setRosters] = useState<StaffDutyRoster[]>([]);
  const [expenses, setExpenses] = useState<ClinicExpense[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [refunds, setRefunds] = useState<InvoiceRefund[]>([]);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);
  const [commissionPayouts, setCommissionPayouts] = useState<CommissionPayoutDto[]>([]);
  const [storeSummary, setStoreSummary] = useState<StoreLedgerSummary | null>(null);
  const [advanceWalletTxns, setAdvanceWalletTxns] = useState<AdvanceWalletTransaction[]>([]);

  // Log Expense Modal State
  const [isExpenseModalOpen, setIsExpenseModalOpen] = useState(false);
  const [isExpenseListOpen, setIsExpenseListOpen] = useState(false);
  const [isSavingExpense, setIsSavingExpense] = useState(false);
  const [expCategory, setExpCategory] = useState<ClinicExpenseCategory>('Clinical Supplies & Consumables');
  const [expTitle, setExpTitle] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expMethod, setExpMethod] = useState<PaymentMethod>('cash');
  const [expDate, setExpDate] = useState(() => getDhakaTodayStr());
  const [expRef, setExpRef] = useState('');
  const [expNotes, setExpNotes] = useState('');

  useEffect(() => {
    if (mode === 'private' && !canViewPrivate) {
      setMode('general');
    }
  }, [mode, canViewPrivate]);

  const activeBranch = useMemo(
    () => branches.find((b) => b.id === activeBranchId) || branches[0],
    [branches, activeBranchId]
  );
  const activeBranchLabel = branchScope === 'all' ? 'All Branches' : activeBranch?.name || 'All Branches';
  const effectiveBranchId = branchScope === 'branch' && activeBranch?.id ? activeBranch.id : 'all';

  const loadDashboardData = useCallback(async () => {
    setIsLoading(true);
    try {
      const storeBranchParam = effectiveBranchId !== 'all' ? effectiveBranchId : undefined;
      const [
        apts,
        pts,
        invs,
        pkgs,
        deducts,
        consults,
        calls,
        usersList,
        rostersList,
        expensesList,
        posList,
        refundsList,
        invItemsList,
        payoutsList,
        storeLedgerRes,
        advTxList,
      ] = await Promise.all([
        api.appointments.list().catch(() => [] as Appointment[]),
        api.patients.list().catch(() => [] as Patient[]),
        api.invoices.list().catch(() => [] as Invoice[]),
        api.packages.list().catch(() => [] as TreatmentPackage[]),
        api.packages.getDeductions().catch(() => [] as PackageDeduction[]),
        api.consultations.list().catch(() => [] as Consultation[]),
        api.callCenter.listTomorrowCalls().catch(() => [] as CallCenterTask[]),
        api.users.list().catch(() => [] as User[]),
        api.users.listRosters().catch(() => [] as StaffDutyRoster[]),
        canViewPrivate ? api.expenses.list().catch(() => [] as ClinicExpense[]) : Promise.resolve([] as ClinicExpense[]),
        api.inventory.listPurchases().catch(() => [] as PurchaseOrder[]),
        canViewPrivate ? api.invoices.listRefunds().catch(() => [] as InvoiceRefund[]) : Promise.resolve([] as InvoiceRefund[]),
        api.inventory.list().catch(() => [] as InventoryItem[]),
        canViewPrivate ? api.commissions.listPayouts().catch(() => [] as CommissionPayoutDto[]) : Promise.resolve([] as CommissionPayoutDto[]),
        api.store.getLedger({ branchId: storeBranchParam }).catch(() => null),
        canViewPrivate
          ? api.advanceWallet.listTransactions({ branchId: storeBranchParam }).catch(() => [] as AdvanceWalletTransaction[])
          : Promise.resolve([] as AdvanceWalletTransaction[]),
      ]);

      setAppointments(apts);
      setPatients(pts);
      setInvoices(invs);
      setPackages(pkgs);
      setDeductions(deducts);
      setConsultations(consults);
      setCallTasks(calls);
      setStaffUsers(usersList);
      setRosters(rostersList);
      setExpenses(expensesList);
      setPurchaseOrders(posList);
      setRefunds(refundsList);
      setInventoryItems(invItemsList);
      setCommissionPayouts(payoutsList);
      setStoreSummary(storeLedgerRes?.summary ?? null);
      setAdvanceWalletTxns(advTxList);
    } catch (err) {
      console.error('Error loading dashboard data:', err);
    } finally {
      setIsLoading(false);
    }
  }, [canViewPrivate, effectiveBranchId]);

  useEffect(() => {
    loadDashboardData();
  }, [loadDashboardData]);

  const todayStr = useMemo(() => getDhakaTodayStr(), []);

  // Lookup maps for branch filtering on patient-linked models
  const patientMap = useMemo(() => {
    const map = new Map<string, Patient>();
    for (const p of patients) map.set(p.id, p);
    return map;
  }, [patients]);

  const matchesBranch = useCallback(
    (recordBranchId?: string | null, patientId?: string | null, branchName?: string | null): boolean => {
      if (effectiveBranchId === 'all') return true;
      if (recordBranchId) return recordBranchId === effectiveBranchId;
      if (patientId && patientMap.has(patientId)) {
        return patientMap.get(patientId)!.branchId === effectiveBranchId;
      }
      if (branchName && activeBranch?.name) {
        return branchName.toLowerCase() === activeBranch.name.toLowerCase();
      }
      return true;
    },
    [effectiveBranchId, patientMap, activeBranch]
  );

  // ---------------------------------------------------------------------------
  // Branch & Period Filtered Datasets
  // ---------------------------------------------------------------------------
  const branchPatients = useMemo(
    () => patients.filter((p) => matchesBranch(p.branchId)),
    [patients, matchesBranch]
  );

  const periodPatients = useMemo(
    () => branchPatients.filter((p) => matchesTimeRange(p.createdAt, timeRange, todayStr)),
    [branchPatients, timeRange, todayStr]
  );

  const branchAppointments = useMemo(
    () => appointments.filter((a) => matchesBranch(a.branchId, a.patientId, a.branchName)),
    [appointments, matchesBranch]
  );

  const periodAppointments = useMemo(
    () => branchAppointments.filter((a) => matchesTimeRange(a.appointmentDate, timeRange, todayStr)),
    [branchAppointments, timeRange, todayStr]
  );

  const periodConsultations = useMemo(
    () =>
      consultations.filter(
        (c) =>
          matchesBranch(undefined, c.patientId) &&
          matchesTimeRange(c.consultationDate || c.createdAt, timeRange, todayStr)
      ),
    [consultations, matchesBranch, timeRange, todayStr]
  );

  const branchPackages = useMemo(
    () => packages.filter((pkg) => matchesBranch(undefined, pkg.patientId)),
    [packages, matchesBranch]
  );

  const periodDeductions = useMemo(
    () =>
      deductions.filter(
        (d) =>
          matchesBranch(undefined, d.patientId) &&
          matchesTimeRange(d.deductedAt, timeRange, todayStr)
      ),
    [deductions, matchesBranch, timeRange, todayStr]
  );

  const branchCallTasks = useMemo(
    () => callTasks.filter((t) => matchesBranch(t.branchId, t.patientId, t.branchName)),
    [callTasks, matchesBranch]
  );

  const branchInvoices = useMemo(
    () => invoices.filter((inv) => matchesBranch(inv.branchId, inv.patientId, inv.branchName)),
    [invoices, matchesBranch]
  );

  const periodInvoices = useMemo(
    () => branchInvoices.filter((inv) => matchesTimeRange(inv.createdAt, timeRange, todayStr)),
    [branchInvoices, timeRange, todayStr]
  );

  const periodExpenses = useMemo(
    () =>
      expenses.filter(
        (e) =>
          matchesBranch(e.branchId, undefined, e.branchName) &&
          matchesTimeRange(e.expenseDate, timeRange, todayStr)
      ),
    [expenses, matchesBranch, timeRange, todayStr]
  );

  // ---------------------------------------------------------------------------
  // General Mode Calculations (100% Real Data)
  // ---------------------------------------------------------------------------
  const generalMetrics = useMemo(() => {
    const activeApts = periodAppointments.filter((a) => a.status !== 'cancelled');
    const activePackages = branchPackages.filter((p) => p.status === 'active');
    const remainingSessions = activePackages.reduce((sum, p) => sum + (p.remainingSessions || 0), 0);
    const pendingFollowups = branchCallTasks.filter(
      (t) => t.callStatus !== 'confirmed' && t.callStatus !== 'cancelled'
    );
    const visitedApts = periodAppointments.filter((a) => a.status === 'visited');

    return {
      appointmentsCount: activeApts.length,
      confirmedCount: periodAppointments.filter((a) => a.status === 'confirmed').length,
      bookedCount: periodAppointments.filter((a) => a.status === 'booked' || a.status === 'rescheduled').length,
      consultationsCount: periodConsultations.length,
      followUpRxCount: periodConsultations.filter((c) => c.visitType === 'Follow-up').length,
      newClientsCount: periodPatients.length,
      totalClientsCount: branchPatients.length,
      treatmentsCount: periodDeductions.length + visitedApts.length,
      sessionsDoneCount: periodDeductions.length,
      activePackagesCount: activePackages.length,
      remainingSessions,
      followupsDueCount: pendingFollowups.length,
    };
  }, [
    periodAppointments,
    branchPackages,
    branchCallTasks,
    periodConsultations,
    periodPatients,
    branchPatients,
    periodDeductions,
  ]);

  const pipelineMetrics = useMemo(() => {
    const bookedStage = periodAppointments.filter((a) => a.status === 'booked' || a.status === 'rescheduled').length;
    const confirmedStage = periodAppointments.filter((a) => a.status === 'confirmed').length;
    const consultedStage = periodConsultations.length;
    const retainedStage =
      periodAppointments.filter((a) => a.status === 'visited').length + periodDeductions.length;

    const total = bookedStage + confirmedStage + consultedStage + retainedStage;
    const pct = (val: number) => (total > 0 ? Math.round((val / total) * 100) : 0);

    const visitedCount = periodAppointments.filter((a) => a.status === 'visited').length;
    const activeNonCancelled = periodAppointments.filter((a) => a.status !== 'cancelled').length;
    const conversionPct = activeNonCancelled > 0 ? Math.round((visitedCount / activeNonCancelled) * 100) : 0;

    return {
      stages: [
        { key: 'booked', label: '1. Booked', count: bookedStage, pct: pct(bookedStage), dot: 'bg-blue-500', bar: 'bg-blue-500' },
        { key: 'confirmed', label: '2. Confirmed', count: confirmedStage, pct: pct(confirmedStage), dot: 'bg-purple-500', bar: 'bg-purple-500' },
        { key: 'consulted', label: '3. Consulted', count: consultedStage, pct: pct(consultedStage), dot: 'bg-pink-500', bar: 'bg-pink-500' },
        { key: 'completed', label: '4. Care Done', count: retainedStage, pct: pct(retainedStage), dot: 'bg-emerald-500', bar: 'bg-emerald-500' },
      ],
      total,
      visitedCount,
      inSessionPackages: branchPackages.filter((p) => p.status === 'active').length,
      conversionPct,
    };
  }, [periodAppointments, periodConsultations, periodDeductions, branchPackages]);

  const leadChannels = useMemo(() => {
    const counts = new Map<
      string,
      { name: string; count: number; color: string; kind: 'social' | 'web' | 'whatsapp' | 'referral' | 'walkin' | 'phone' }
    >();

    for (const apt of periodAppointments) {
      const pt = patientMap.get(apt.patientId);
      const norm = normalizeLeadChannel(apt.bookingMethod, apt.callReference, pt?.referredBy);
      const existing = counts.get(norm.label);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(norm.label, { name: norm.label, count: 1, color: norm.color, kind: norm.kind });
      }
    }

    const total = periodAppointments.length;
    return Array.from(counts.values())
      .sort((a, b) => b.count - a.count)
      .map((item) => ({
        ...item,
        pct: total > 0 ? Math.round((item.count / total) * 100) : 0,
      }));
  }, [periodAppointments, patientMap]);

  const clinicDeskMetrics = useMemo(() => {
    const todayRosters = rosters.filter(
      (r) =>
        matchesBranch(r.branchId, undefined, r.branchName) &&
        toDhakaDateStr(r.date) === todayStr
    );
    const branchStaff = staffUsers.filter(
      (u) => u.role !== 'patient' && u.status !== 'inactive' && u.status !== 'suspended' && matchesBranch(u.branchId, undefined, u.branchName)
    );
    const waitingToday = branchAppointments.filter(
      (a) => toDhakaDateStr(a.appointmentDate) === todayStr && a.status === 'confirmed'
    ).length;
    const whatsappLeads = periodAppointments.filter((a) => {
      const text = `${a.bookingMethod || ''} ${a.callReference || ''}`.toLowerCase();
      return text.includes('whatsapp');
    }).length;

    return {
      rosteredToday: todayRosters.length,
      morningOrFullShift: todayRosters.filter((r) => r.shift === 'morning' || r.shift === 'full_day').length,
      eveningShift: todayRosters.filter((r) => r.shift === 'evening').length,
      activeStaffCount: branchStaff.length,
      waitingToday,
      whatsappLeads,
    };
  }, [rosters, staffUsers, branchAppointments, periodAppointments, matchesBranch, todayStr]);

  const upcomingClinicalTasks = useMemo(() => {
    return branchCallTasks
      .filter((t) => t.callStatus !== 'cancelled')
      .map((t) => {
        const targetDate = toDhakaDateStr(t.nextFollowupDate || t.appointmentDate);
        const isOverdue = Boolean(targetDate && targetDate < todayStr && t.callStatus !== 'confirmed');
        const badge =
          t.callStatus === 'confirmed'
            ? 'Confirmed'
            : isOverdue
            ? 'Overdue'
            : t.callStatus === 'rescheduled'
            ? 'Rescheduled'
            : 'Pending';
        const badgeColor =
          badge === 'Confirmed'
            ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
            : badge === 'Overdue'
            ? 'bg-rose-100 text-rose-700 border-rose-200'
            : 'bg-amber-100 text-amber-700 border-amber-200';
        const sourceTag =
          t.sourceType === 'prescription'
            ? 'Doctor Rx'
            : t.sourceType === 'consultation'
            ? 'Consult Follow-up'
            : t.sourceType === 'package_session'
            ? 'Therapy Session'
            : 'Appointment';
        return {
          ...t,
          targetDate,
          isOverdue,
          badge,
          badgeColor,
          sourceTag,
          dateBadge: getMonthDayBadge(targetDate),
        };
      })
      .sort((a, b) => {
        if (a.callStatus === 'confirmed' && b.callStatus !== 'confirmed') return 1;
        if (a.callStatus !== 'confirmed' && b.callStatus === 'confirmed') return -1;
        return (a.targetDate || '9999-99-99').localeCompare(b.targetDate || '9999-99-99');
      })
      .slice(0, 5);
  }, [branchCallTasks, todayStr]);

  // ---------------------------------------------------------------------------
  // Private Financial Mode Calculations (100% Real Data)
  // ---------------------------------------------------------------------------
  const financialMetrics = useMemo(() => {
    const nonVoidPeriodInvoices = periodInvoices.filter((inv) => inv.status !== 'void');
    const branchInvoiceIdSet = new Set(branchInvoices.map((inv) => inv.id));

    // Collect valid payments matching timeRange by paidAt, plus legacy paidAmountBDT if payments[] empty
    const walletTotals: Record<PaymentMethod, { amount: number; txCount: number }> = {
      cash: { amount: 0, txCount: 0 },
      bangla_qr: { amount: 0, txCount: 0 },
      card: { amount: 0, txCount: 0 },
      bkash: { amount: 0, txCount: 0 },
      nagad: { amount: 0, txCount: 0 },
      bank_transfer: { amount: 0, txCount: 0 },
      wallet: { amount: 0, txCount: 0 },
    };

    let grossCollected = 0;
    const payingPatientSet = new Set<string>();

    for (const inv of branchInvoices) {
      if (inv.status === 'void') continue;
      const validPayments = (inv.payments || []).filter((p) => p.status === 'valid');
      if (validPayments.length > 0) {
        let matchedInvPaid = 0;
        for (const p of validPayments) {
          if (matchesTimeRange(p.paidAt, timeRange, todayStr)) {
            const method: PaymentMethod = walletTotals[p.method] ? p.method : 'cash';
            walletTotals[method].amount += p.amountBDT || 0;
            walletTotals[method].txCount += 1;
            if (method !== 'wallet') {
              grossCollected += p.amountBDT || 0;
            }
            matchedInvPaid += p.amountBDT || 0;
          }
        }
        if (matchedInvPaid > 0 && inv.patientId) {
          payingPatientSet.add(inv.patientId);
        }
      } else if ((inv.paidAmountBDT || 0) > 0 && matchesTimeRange(inv.createdAt, timeRange, todayStr)) {
        const fallbackMethod = (inv.paymentMethod as PaymentMethod) || 'cash';
        const method: PaymentMethod = walletTotals[fallbackMethod] ? fallbackMethod : 'cash';
        walletTotals[method].amount += inv.paidAmountBDT || 0;
        walletTotals[method].txCount += 1;
        if (method !== 'wallet') {
          grossCollected += inv.paidAmountBDT || 0;
        }
        if (inv.patientId) payingPatientSet.add(inv.patientId);
      }
    }

    // Include physical Advance Wallet deposits by deposit date (avoids double counting when redeemed via method='wallet')
    for (const tx of advanceWalletTxns) {
      if (!matchesBranch(tx.branchId, tx.patientId)) continue;
      if (!matchesTimeRange(tx.createdAt, timeRange, todayStr)) continue;
      if (tx.type === 'deposit' && tx.amountBDT > 0) {
        const txMethod: PaymentMethod = tx.method && walletTotals[tx.method] && tx.method !== 'wallet'
          ? tx.method
          : 'cash';
        walletTotals[txMethod].amount += tx.amountBDT;
        walletTotals[txMethod].txCount += 1;
        grossCollected += tx.amountBDT;
        if (tx.patientId) payingPatientSet.add(tx.patientId);
      }
    }

    // Deduct completed/approved invoice refunds from realized revenue & payment channels
    const periodRefunds = refunds.filter(
      (r) =>
        (r.status === 'completed' || r.status === 'approved') &&
        branchInvoiceIdSet.has(r.invoiceId) &&
        matchesTimeRange(r.paidAt || r.createdAt, timeRange, todayStr)
    );
    let totalRefunded = 0;
    for (const r of periodRefunds) {
      const amt = r.amountBDT || 0;
      totalRefunded += amt;
      const rMethod: PaymentMethod = walletTotals[r.method as PaymentMethod] ? (r.method as PaymentMethod) : 'cash';
      walletTotals[rMethod].amount = Math.max(0, walletTotals[rMethod].amount - amt);
    }
    const totalCollected = Math.max(0, grossCollected - totalRefunded);

    const paidInvoicesCount = nonVoidPeriodInvoices.filter((i) => i.status === 'paid').length;
    const partialInvoicesCount = nonVoidPeriodInvoices.filter((i) => i.status === 'partially_paid').length;
    const unpaidInvoicesCount = nonVoidPeriodInvoices.filter((i) => i.status === 'unpaid').length;
    const refundedInvoicesCount = nonVoidPeriodInvoices.filter((i) => i.status === 'refunded').length;
    const voidInvoicesCount = periodInvoices.filter((i) => i.status === 'void').length;

    const totalDueBDT = nonVoidPeriodInvoices.reduce((sum, inv) => sum + (inv.dueAmountBDT || 0), 0);
    const dueInvoicesCount = nonVoidPeriodInvoices.filter((inv) => (inv.dueAmountBDT || 0) > 0).length;

    const itemsSoldCount = nonVoidPeriodInvoices.reduce(
      (sum, inv) => sum + (inv.items || []).reduce((s, it) => s + (it.quantity || 1), 0),
      0
    );

    const loggedExpensesTotal = periodExpenses.reduce((sum, e) => sum + (e.amountBDT || 0), 0);
    const periodPayouts = commissionPayouts.filter((p) =>
      matchesTimeRange(p.paidDate || p.createdAt, timeRange, todayStr)
    );
    const commissionPayoutsTotal = periodPayouts.reduce((sum, p) => sum + (p.netPayoutAmount || 0), 0);
    const totalMoneyOut = loggedExpensesTotal + commissionPayoutsTotal;

    const periodPOsTotal = purchaseOrders
      .filter((po) => po.status !== 'cancelled' && matchesTimeRange(po.orderDate || po.createdAt, timeRange, todayStr))
      .reduce((sum, po) => sum + (po.paidBDT ?? (po.paymentStatus === 'paid' ? po.totalBDT : 0)), 0);

    const netCashFlow = totalCollected - totalMoneyOut;

    // Top Treatments & Products from real non-void invoice line items
    const itemStats = new Map<string, { name: string; count: number; revenueBDT: number }>();
    for (const inv of nonVoidPeriodInvoices) {
      if (inv.status === 'refunded') continue;
      for (const item of inv.items || []) {
        const key = item.description.trim();
        if (!key) continue;
        const curr = itemStats.get(key) || { name: key, count: 0, revenueBDT: 0 };
        curr.count += item.quantity || 1;
        curr.revenueBDT += item.totalBDT || 0;
        itemStats.set(key, curr);
      }
    }
    const topItems = Array.from(itemStats.values())
      .sort((a, b) => b.revenueBDT - a.revenueBDT)
      .slice(0, 4);

    return {
      grossCollected,
      totalRefunded,
      totalCollected,
      paidInvoicesCount,
      totalInvoicesCount: periodInvoices.length,
      nonVoidCount: nonVoidPeriodInvoices.length,
      partialInvoicesCount,
      unpaidInvoicesCount,
      refundedInvoicesCount,
      voidInvoicesCount,
      payingPatientsCount: payingPatientSet.size,
      itemsAndProceduresCount: itemsSoldCount + periodDeductions.length,
      totalDueBDT,
      dueInvoicesCount,
      loggedExpensesTotal,
      commissionPayoutsTotal,
      commissionPayoutsCount: periodPayouts.length,
      totalMoneyOut,
      periodPOsTotal,
      netCashFlow,
      walletTotals,
      topItems,
    };
  }, [branchInvoices, periodInvoices, periodExpenses, refunds, commissionPayouts, purchaseOrders, periodDeductions, advanceWalletTxns, matchesBranch, timeRange, todayStr]);

  const inventoryStoreMetrics = useMemo(() => {
    const activeInv = inventoryItems.filter(
      (it) => it.isActive !== false && matchesBranch(it.branchId, undefined, it.branchName)
    );
    const retailStockValueCost = activeInv.reduce(
      (sum, it) => sum + Math.max(0, it.currentStock || 0) * Math.max(0, it.unitCostBDT || 0),
      0
    );
    const retailLowStockCount = activeInv.filter(
      (it) => it.status === 'low_stock' || (it.currentStock || 0) <= (it.reorderLevel || 0)
    ).length;

    const nowMs = Date.now();
    let retailExpiringSoonCount = 0;
    let retailExpiredCount = 0;
    for (const it of activeInv) {
      if (!it.expiryDate || (it.currentStock || 0) <= 0) {
        if (it.status === 'expired' && (it.currentStock || 0) > 0) retailExpiredCount += 1;
        continue;
      }
      const days = Math.ceil((new Date(it.expiryDate).getTime() - nowMs) / (1000 * 60 * 60 * 24));
      if (days <= 0 || it.status === 'expired') {
        retailExpiredCount += 1;
      } else if (days <= 30) {
        retailExpiringSoonCount += 1;
      }
    }

    return {
      totalRetailSkus: activeInv.length,
      retailStockValueCost,
      retailLowStockCount,
      retailExpiringSoonCount,
      retailExpiredCount,
      storeStockValue: storeSummary?.totalStockValuationBDT ?? 0,
      storeMonthlyConsumption: storeSummary?.monthlyConsumptionBDT ?? 0,
      storeLowOrOutCount: (storeSummary?.lowStockCount ?? 0) + (storeSummary?.outOfStockCount ?? 0),
      storePendingReqs: storeSummary?.pendingRequisitionsCount ?? 0,
      storeInstrumentsRepair: storeSummary?.instrumentsUnderRepairCount ?? 0,
    };
  }, [inventoryItems, storeSummary, matchesBranch]);

  const wallets = useMemo(() => {
    const wt = financialMetrics.walletTotals;
    return [
      {
        id: 'cash',
        name: `Cash Counter (${activeBranch?.name || 'All'})`,
        subtitle: `${wt.cash.txCount} cash payment${wt.cash.txCount === 1 ? '' : 's'}`,
        balance: wt.cash.amount,
        gradient: 'from-violet-600 via-indigo-600 to-indigo-800',
        badge: 'CASH',
        footerLeft: 'POS Drawer Collections',
        onClick: () => navigate('/billing/counter'),
      },
      {
        id: 'card',
        name: 'Card / Merchant POS',
        subtitle: `${wt.card.txCount} card settlement${wt.card.txCount === 1 ? '' : 's'}`,
        balance: wt.card.amount,
        gradient: 'from-sky-500 via-blue-600 to-blue-700',
        badge: 'POS CARD',
        footerLeft: 'Visa / MasterCard / Amex',
        onClick: () => navigate('/billing/counter'),
      },
      {
        id: 'bangla_qr',
        name: 'Bangla QR',
        subtitle: `${wt.bangla_qr.txCount} QR payment${wt.bangla_qr.txCount === 1 ? '' : 's'}`,
        balance: wt.bangla_qr.amount,
        gradient: 'from-emerald-600 via-green-600 to-teal-700',
        badge: 'QR',
        footerLeft: 'Interoperable Bangla QR',
        onClick: () => navigate('/billing/counter'),
      },
      {
        id: 'bkash',
        name: 'bKash Merchant',
        subtitle: `${wt.bkash.txCount} MFS payment${wt.bkash.txCount === 1 ? '' : 's'}`,
        balance: wt.bkash.amount,
        gradient: 'from-rose-500 via-pink-600 to-rose-700',
        badge: 'bKash',
        footerLeft: 'Merchant QR & Payment',
        onClick: () => navigate('/billing/counter'),
      },
      {
        id: 'nagad',
        name: 'Nagad Business',
        subtitle: `${wt.nagad.txCount} MFS payment${wt.nagad.txCount === 1 ? '' : 's'}`,
        balance: wt.nagad.amount,
        gradient: 'from-amber-500 via-orange-600 to-red-600',
        badge: 'NAGAD',
        footerLeft: 'Mobile Wallet Gateway',
        onClick: () => navigate('/billing/counter'),
      },
      {
        id: 'bank_transfer',
        name: 'Bank Transfers',
        subtitle: `${wt.bank_transfer.txCount} bank deposit${wt.bank_transfer.txCount === 1 ? '' : 's'}`,
        balance: wt.bank_transfer.amount,
        gradient: 'from-emerald-500 via-teal-600 to-cyan-700',
        badge: 'BANK',
        footerLeft: 'Corporate & EFT Settlement',
        onClick: () => navigate('/billing/counter'),
      },
      {
        id: 'receivables',
        name: 'Pending Receivables (Due)',
        subtitle: `${financialMetrics.dueInvoicesCount} unpaid/partial invoice${financialMetrics.dueInvoicesCount === 1 ? '' : 's'}`,
        balance: financialMetrics.totalDueBDT,
        gradient: 'from-slate-700 via-slate-800 to-slate-900',
        badge: 'DUE',
        footerLeft: 'Filter due invoices below',
        onClick: () => setInvoiceFilter('pending'),
      },
    ];
  }, [financialMetrics, activeBranch, navigate]);

  const filteredInvoices = useMemo(() => {
    const sorted = [...periodInvoices].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    if (invoiceFilter === 'paid') return sorted.filter((i) => i.status === 'paid');
    if (invoiceFilter === 'partial') return sorted.filter((i) => i.status === 'partially_paid');
    if (invoiceFilter === 'pending') return sorted.filter((i) => i.status === 'unpaid');
    if (invoiceFilter === 'refunded') return sorted.filter((i) => i.status === 'refunded');
    if (invoiceFilter === 'void') return sorted.filter((i) => i.status === 'void');
    return sorted;
  }, [periodInvoices, invoiceFilter]);

  // Dynamic Donut Chart Segments
  const donutSegments = useMemo(() => {
    const total = financialMetrics.totalInvoicesCount;
    const raw = [
      { label: 'Paid', count: financialMetrics.paidInvoicesCount, color: '#10B981', dot: 'bg-emerald-500' },
      { label: 'Partial', count: financialMetrics.partialInvoicesCount, color: '#6366F1', dot: 'bg-indigo-500' },
      { label: 'Unpaid', count: financialMetrics.unpaidInvoicesCount, color: '#F59E0B', dot: 'bg-amber-500' },
      ...(financialMetrics.refundedInvoicesCount > 0
        ? [{ label: 'Refunded', count: financialMetrics.refundedInvoicesCount, color: '#EC4899', dot: 'bg-pink-500' }]
        : []),
      { label: 'Void', count: financialMetrics.voidInvoicesCount, color: '#EF4444', dot: 'bg-rose-500' },
    ];
    let offset = 0;
    const segments = raw.map((seg) => {
      const pct = total > 0 ? (seg.count / total) * 100 : 0;
      const item = { ...seg, pct, offset };
      offset -= pct;
      return item;
    });
    const paidPct = total > 0 ? Math.round((financialMetrics.paidInvoicesCount / total) * 100) : 0;
    return { total, paidPct, segments };
  }, [financialMetrics]);

  // Handle Expense Submit
  const handleCreateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = parseFloat(expAmount);
    if (!expTitle.trim() || Number.isNaN(numericAmount) || numericAmount <= 0) {
      addToast({ title: 'Please enter a valid expense title and positive amount.', type: 'error' });
      return;
    }

    setIsSavingExpense(true);
    try {
      const created = await api.expenses.create({
        branchId: effectiveBranchId !== 'all' ? effectiveBranchId : activeBranch?.id,
        category: expCategory,
        title: expTitle.trim(),
        amountBDT: numericAmount,
        paymentMethod: expMethod,
        expenseDate: expDate || todayStr,
        referenceNo: expRef.trim() || undefined,
        notes: expNotes.trim() || undefined,
      });
      setExpenses((prev) => [created, ...prev]);
      addToast({ title: `Expense "${created.title}" (${formatBDT(created.amountBDT)}) recorded.`, type: 'success' });
      setExpTitle('');
      setExpAmount('');
      setExpRef('');
      setExpNotes('');
      setIsExpenseModalOpen(false);
    } catch (err) {
      addToast({ title: err instanceof Error ? err.message : 'Failed to save expense', type: 'error' });
    } finally {
      setIsSavingExpense(false);
    }
  };

  const handleDeleteExpense = async (id: string) => {
    try {
      await api.expenses.remove(id);
      setExpenses((prev) => prev.filter((e) => e.id !== id));
      addToast({ title: 'Expense entry removed.', type: 'success' });
    } catch (err) {
      addToast({ title: err instanceof Error ? err.message : 'Failed to delete expense', type: 'error' });
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in-50 duration-200">
      {/* ======================================================== */}
      {/* 1. TOP HEADER & FILTER CONTROLS                          */}
      {/* ======================================================== */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/90 shadow-xs flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-600 to-[#0DA54F] flex items-center justify-center text-white shrink-0">
            <LayoutDashboard className="w-5 h-5 text-white" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-extrabold text-slate-900 tracking-tight">
                {mode === 'general' ? 'Clinic Executive Dashboard' : 'Private Financial Dashboard'}
              </h1>
              <span className="text-xs font-medium text-slate-500">
                · {activeBranchLabel}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {mode === 'general'
                ? 'Live overview of appointments, consultations, packages, staff roster, and CRM follow-ups'
                : 'Live collections by channel, receivables, operational expenses, and billing distribution'}
            </p>
          </div>
        </div>

        {/* Right Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {/* General / Private Switcher */}
          {canViewPrivate && (
            <div className="flex items-center p-1 bg-slate-100 rounded-xl border border-slate-200">
              <button
                onClick={() => setMode('general')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === 'general' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <LayoutDashboard className="w-3.5 h-3.5" />
                <span>General</span>
              </button>
              <button
                onClick={() => setMode('private')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all duration-200 whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === 'private' ? 'bg-rose-600 text-white shadow-xs' : 'text-slate-600 hover:text-rose-600'
                }`}
              >
                <BdtSymbol className="text-[13px]" />
                <span>Private</span>
              </button>
            </div>
          )}

          {/* Branch Scope Toggle */}
          <div className="flex items-center p-1 bg-slate-100 rounded-xl border border-slate-200">
            <button
              onClick={() => setBranchScope('branch')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                branchScope === 'branch' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {activeBranch?.code || 'Branch'}
            </button>
            <button
              onClick={() => setBranchScope('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                branchScope === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Branches
            </button>
          </div>

          {/* Time Range Buttons */}
          <div className="flex items-center p-1 bg-slate-100 rounded-xl border border-slate-200">
            {(['today', 'month', 'year', 'all'] as TimeRange[]).map((range) => {
              const labelMap: Record<TimeRange, string> = {
                today: 'Today',
                month: 'This Month',
                year: 'This Year',
                all: 'All Time',
              };
              const isActive = timeRange === range;
              return (
                <button
                  key={range}
                  onClick={() => setTimeRange(range)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {labelMap[range]}
                </button>
              );
            })}
          </div>

          {/* Refresh Button */}
          <button
            onClick={loadDashboardData}
            disabled={isLoading}
            className="p-2 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-600 hover:text-slate-900 transition-colors cursor-pointer shrink-0"
            title="Refresh Live Data"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin text-indigo-600' : ''}`} />
          </button>
        </div>
      </div>

      {/* ======================================================== */}
      {/* 2. MODE: GENERAL DASHBOARD (CLINICAL & CRM OPERATIONS)   */}
      {/* ======================================================== */}
      {mode === 'general' && (
        <div className="space-y-6">
          {/* Row 1: 6 Live KPI Cards with Motion & Tinted Icon Badges */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3.5">
            <div
              onClick={() => navigate('/crm/appointments')}
              style={{ animationDelay: '0ms' }}
              className="relative overflow-hidden bg-white p-4 rounded-2xl border border-slate-200/90 shadow-xs hover:shadow-md hover:border-purple-300 hover:-translate-y-1 transition-all duration-300 cursor-pointer group animate-suoxi-stagger"
            >
              <div className="absolute top-0 right-0 w-20 h-20 bg-gradient-to-br from-purple-200/30 to-transparent rounded-full blur-xl -mr-4 -mt-4 pointer-events-none group-hover:scale-125 transition-transform duration-500" />
              <div className="relative z-10 flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Appointments</span>
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center shrink-0 group-hover:bg-purple-100 group-hover:scale-110 transition-all duration-300 shadow-2xs">
                  <Calendar className="w-4 h-4" />
                </div>
              </div>
              <div className="relative z-10 mt-2.5 flex items-center justify-between gap-2">
                <span className="text-2xl font-black text-slate-900 tabular-nums">
                  {generalMetrics.appointmentsCount}
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-purple-50 text-purple-700 border border-purple-200/70 whitespace-nowrap shrink-0 tabular-nums">
                  {generalMetrics.confirmedCount} Conf
                </span>
              </div>
              <p className="relative z-10 text-[11px] text-slate-500 mt-1.5 truncate tabular-nums">
                {generalMetrics.confirmedCount} confirmed · {generalMetrics.bookedCount} booked
              </p>
            </div>

            <div
              onClick={() => navigate('/consultation/desk')}
              style={{ animationDelay: '45ms' }}
              className="relative overflow-hidden bg-white p-4 rounded-2xl border border-slate-200/90 shadow-xs hover:shadow-md hover:border-blue-300 hover:-translate-y-1 transition-all duration-300 cursor-pointer group animate-suoxi-stagger"
            >
              <div className="absolute top-0 right-0 w-20 h-20 bg-gradient-to-br from-blue-200/30 to-transparent rounded-full blur-xl -mr-4 -mt-4 pointer-events-none group-hover:scale-125 transition-transform duration-500" />
              <div className="relative z-10 flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Consultations</span>
                <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0 group-hover:bg-blue-100 group-hover:scale-110 transition-all duration-300 shadow-2xs">
                  <Stethoscope className="w-4 h-4" />
                </div>
              </div>
              <div className="relative z-10 mt-2.5 flex items-center justify-between gap-2">
                <span className="text-2xl font-black text-slate-900 tabular-nums">
                  {generalMetrics.consultationsCount}
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200/70 whitespace-nowrap shrink-0">
                  Live
                </span>
              </div>
              <p className="relative z-10 text-[11px] text-slate-500 mt-1.5 truncate tabular-nums">
                {generalMetrics.followUpRxCount} follow-up visits
              </p>
            </div>

            <div
              onClick={() => navigate('/crm/patients')}
              style={{ animationDelay: '90ms' }}
              className="relative overflow-hidden bg-white p-4 rounded-2xl border border-slate-200/90 shadow-xs hover:shadow-md hover:border-cyan-300 hover:-translate-y-1 transition-all duration-300 cursor-pointer group animate-suoxi-stagger"
            >
              <div className="absolute top-0 right-0 w-20 h-20 bg-gradient-to-br from-cyan-200/30 to-transparent rounded-full blur-xl -mr-4 -mt-4 pointer-events-none group-hover:scale-125 transition-transform duration-500" />
              <div className="relative z-10 flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Patients</span>
                <div className="w-9 h-9 rounded-xl bg-cyan-50 text-cyan-600 flex items-center justify-center shrink-0 group-hover:bg-cyan-100 group-hover:scale-110 transition-all duration-300 shadow-2xs">
                  <Users className="w-4 h-4" />
                </div>
              </div>
              <div className="relative z-10 mt-2.5 flex items-center justify-between gap-2">
                <span className="text-2xl font-black text-slate-900 tabular-nums">
                  {generalMetrics.newClientsCount}
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-cyan-50 text-cyan-700 border border-cyan-200/70 whitespace-nowrap shrink-0 tabular-nums">
                  {generalMetrics.totalClientsCount} Total
                </span>
              </div>
              <p className="relative z-10 text-[11px] text-slate-500 mt-1.5 truncate tabular-nums">
                {generalMetrics.totalClientsCount} total in {activeBranchLabel}
              </p>
            </div>

            <div
              onClick={() => navigate('/packages')}
              style={{ animationDelay: '135ms' }}
              className="relative overflow-hidden bg-white p-4 rounded-2xl border border-slate-200/90 shadow-xs hover:shadow-md hover:border-rose-300 hover:-translate-y-1 transition-all duration-300 cursor-pointer group animate-suoxi-stagger"
            >
              <div className="absolute top-0 right-0 w-20 h-20 bg-gradient-to-br from-rose-200/30 to-transparent rounded-full blur-xl -mr-4 -mt-4 pointer-events-none group-hover:scale-125 transition-transform duration-500" />
              <div className="relative z-10 flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Treatments</span>
                <div className="w-9 h-9 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0 group-hover:bg-rose-100 group-hover:scale-110 transition-all duration-300 shadow-2xs">
                  <Sparkles className="w-4 h-4" />
                </div>
              </div>
              <div className="relative z-10 mt-2.5 flex items-center justify-between gap-2">
                <span className="text-2xl font-black text-slate-900 tabular-nums">
                  {generalMetrics.treatmentsCount}
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200/70 whitespace-nowrap shrink-0">
                  In-Clinic
                </span>
              </div>
              <p className="relative z-10 text-[11px] text-slate-500 mt-1.5 truncate tabular-nums">
                {generalMetrics.sessionsDoneCount} package sessions logged
              </p>
            </div>

            <div
              onClick={() => navigate('/packages')}
              style={{ animationDelay: '180ms' }}
              className="relative overflow-hidden bg-white p-4 rounded-2xl border border-slate-200/90 shadow-xs hover:shadow-md hover:border-amber-300 hover:-translate-y-1 transition-all duration-300 cursor-pointer group animate-suoxi-stagger"
            >
              <div className="absolute top-0 right-0 w-20 h-20 bg-gradient-to-br from-amber-200/30 to-transparent rounded-full blur-xl -mr-4 -mt-4 pointer-events-none group-hover:scale-125 transition-transform duration-500" />
              <div className="relative z-10 flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Active Packages</span>
                <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0 group-hover:bg-amber-100 group-hover:scale-110 transition-all duration-300 shadow-2xs">
                  <Package className="w-4 h-4" />
                </div>
              </div>
              <div className="relative z-10 mt-2.5 flex items-center justify-between gap-2">
                <span className="text-2xl font-black text-slate-900 tabular-nums">
                  {generalMetrics.activePackagesCount}
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 border border-amber-200/70 whitespace-nowrap shrink-0">
                  Bundles
                </span>
              </div>
              <p className="relative z-10 text-[11px] text-slate-500 mt-1.5 truncate tabular-nums">
                {generalMetrics.remainingSessions} sessions remaining
              </p>
            </div>

            <div
              onClick={() => navigate('/crm/followups')}
              style={{ animationDelay: '225ms' }}
              className="relative overflow-hidden bg-white p-4 rounded-2xl border border-slate-200/90 shadow-xs hover:shadow-md hover:border-emerald-300 hover:-translate-y-1 transition-all duration-300 cursor-pointer group animate-suoxi-stagger"
            >
              <div className="absolute top-0 right-0 w-20 h-20 bg-gradient-to-br from-emerald-200/30 to-transparent rounded-full blur-xl -mr-4 -mt-4 pointer-events-none group-hover:scale-125 transition-transform duration-500" />
              <div className="relative z-10 flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Follow-ups Due</span>
                <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0 group-hover:bg-emerald-100 group-hover:scale-110 transition-all duration-300 shadow-2xs">
                  <PhoneCall className="w-4 h-4" />
                </div>
              </div>
              <div className="relative z-10 mt-2.5 flex items-center justify-between gap-2">
                <span className="text-2xl font-black text-slate-900 tabular-nums">
                  {generalMetrics.followupsDueCount}
                </span>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap shrink-0 ${
                    generalMetrics.followupsDueCount > 0
                      ? 'bg-rose-50 text-rose-700 border-rose-200/80'
                      : 'bg-emerald-50 text-emerald-700 border-emerald-200/70'
                  }`}
                >
                  {generalMetrics.followupsDueCount > 0 ? 'Action Req' : 'Clear'}
                </span>
              </div>
              <p className="relative z-10 text-[11px] text-slate-500 mt-1.5 truncate">
                Pending CRM &amp; Rx calls
              </p>
            </div>
          </div>

          {/* Row 2: Patient Treatment Pipeline & Acquisition Channels */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* Left: Patient Treatment Pipeline */}
            <div className="lg:col-span-7 bg-white p-5 rounded-2xl border border-slate-200/90 shadow-xs flex flex-col justify-between space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">Patient Treatment Pipeline</h3>
                  <p className="text-xs text-slate-500">Live progression across booking, check-in, consultation & care</p>
                </div>
                <button
                  onClick={() => navigate('/crm/appointments')}
                  className="text-xs font-bold text-indigo-600 hover:text-indigo-800 transition-colors flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  View all <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Multi-color connected progress bar */}
              <div className="h-3 w-full rounded-full bg-slate-100 flex overflow-hidden p-0.5 gap-0.5">
                {pipelineMetrics.total === 0 ? (
                  <div className="h-full w-full bg-slate-200 rounded-full" />
                ) : (
                  pipelineMetrics.stages.map((st) =>
                    st.pct > 0 ? (
                      <div
                        key={st.key}
                        className={`h-full ${st.bar} first:rounded-l-full last:rounded-r-full transition-all duration-500`}
                        style={{ width: `${st.pct}%` }}
                        title={`${st.label}: ${st.count} (${st.pct}%)`}
                      />
                    ) : null
                  )
                )}
              </div>

              {/* 4 Pipeline Stage Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                {pipelineMetrics.stages.map((st) => (
                  <div
                    key={st.key}
                    className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 hover:bg-white hover:shadow-xs hover:-translate-y-0.5 transition-all duration-200"
                  >
                    <div className="flex items-center gap-1.5 mb-1">
                      <span className={`w-2 h-2 rounded-full ${st.dot}`} />
                      <span className="text-[11px] font-bold text-slate-600">{st.label}</span>
                    </div>
                    <p className="text-lg font-black text-slate-900 tabular-nums">{st.count}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">{st.pct}% of pipeline</p>
                  </div>
                ))}
              </div>

              <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <div className="flex items-center gap-4 tabular-nums">
                  <span>
                    <strong className="text-slate-900">{pipelineMetrics.visitedCount}</strong> Visited
                  </span>
                  <span>
                    <strong className="text-slate-900">{pipelineMetrics.inSessionPackages}</strong> Active Plans
                  </span>
                </div>
                <span className="font-semibold text-emerald-700 tabular-nums">
                  {pipelineMetrics.conversionPct}% Visit Completion
                </span>
              </div>
            </div>

            {/* Right: Where Leads Come From */}
            <div className="lg:col-span-5 bg-white p-5 rounded-2xl border border-slate-200/90 shadow-xs space-y-3.5">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">Where Leads Come From</h3>
                  <p className="text-xs text-slate-500">Live acquisition breakdown from appointment bookings</p>
                </div>
              </div>

              {leadChannels.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500 space-y-2">
                  <p>No bookings recorded in this period.</p>
                  {timeRange !== 'all' && (
                    <button
                      onClick={() => setTimeRange('all')}
                      className="text-indigo-600 font-semibold hover:underline cursor-pointer"
                    >
                      View All Time
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {leadChannels.map((channel) => {
                    const Icon =
                      channel.kind === 'social'
                        ? Share2
                        : channel.kind === 'web'
                        ? Globe
                        : channel.kind === 'whatsapp'
                        ? MessageCircle
                        : channel.kind === 'referral'
                        ? Award
                        : channel.kind === 'walkin'
                        ? Building2
                        : PhoneCall;
                    return (
                      <div key={channel.name} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <Icon className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="font-semibold text-slate-700 truncate">{channel.name}</span>
                          </div>
                          <span className="font-bold text-slate-900 tabular-nums shrink-0">
                            {channel.count} ({channel.pct}%)
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full ${channel.color} rounded-full transition-all duration-500`}
                            style={{ width: `${Math.max(4, channel.pct)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Row 3: Today's Clinic Desk & Due Clinical Follow-ups */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* Left: Today's Clinic Desk & Staff */}
            <div className="lg:col-span-5 bg-white p-5 rounded-2xl border border-slate-200/90 shadow-xs space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">Today&apos;s Clinic Desk &amp; Staff</h3>
                  <p className="text-xs text-slate-500">{formatDateDhaka(todayStr)}</p>
                </div>
                <button
                  onClick={() => navigate('/users/roster')}
                  className="text-xs font-bold text-indigo-600 hover:text-indigo-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Roster →
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200/70 text-center hover:-translate-y-0.5 hover:shadow-xs transition-all duration-200">
                  <p className="text-xl font-black text-emerald-800 tabular-nums">{clinicDeskMetrics.rosteredToday}</p>
                  <p className="text-[11px] font-semibold text-emerald-700 mt-0.5">On Roster</p>
                </div>
                <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200/70 text-center hover:-translate-y-0.5 hover:shadow-xs transition-all duration-200">
                  <p className="text-xl font-black text-indigo-800 tabular-nums">{clinicDeskMetrics.morningOrFullShift}</p>
                  <p className="text-[11px] font-semibold text-indigo-700 mt-0.5">Day Shift</p>
                </div>
                <div className="p-3 rounded-xl bg-slate-100 border border-slate-200/70 text-center hover:-translate-y-0.5 hover:shadow-xs transition-all duration-200">
                  <p className="text-xl font-black text-slate-800 tabular-nums">{clinicDeskMetrics.activeStaffCount}</p>
                  <p className="text-[11px] font-semibold text-slate-600 mt-0.5">Active Staff</p>
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <div
                  onClick={() => navigate('/crm/reception')}
                  className="p-3 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200/80 flex items-center justify-between cursor-pointer transition-colors"
                >
                  <span className="text-xs font-semibold text-slate-700">Waiting in Reception Queue</span>
                  <span className="text-xs font-extrabold text-emerald-700 tabular-nums">
                    {clinicDeskMetrics.waitingToday} Patients
                  </span>
                </div>

                <div
                  onClick={() => navigate('/crm/appointments')}
                  className="p-3 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200/80 flex items-center justify-between cursor-pointer transition-colors"
                >
                  <span className="text-xs font-semibold text-slate-700">WhatsApp Inquiries in Period</span>
                  <span className="text-xs font-extrabold text-slate-700 tabular-nums">
                    {clinicDeskMetrics.whatsappLeads} Bookings
                  </span>
                </div>

                <div
                  onClick={() => navigate('/crm/followups')}
                  className="p-3 rounded-xl bg-rose-50/70 hover:bg-rose-50 border border-rose-200/80 flex items-center justify-between cursor-pointer transition-colors"
                >
                  <span className="text-xs font-semibold text-rose-900">Post-Treatment &amp; Rx Follow-ups Due</span>
                  <span className="text-xs font-extrabold text-rose-800 tabular-nums">
                    {generalMetrics.followupsDueCount} Pending
                  </span>
                </div>
              </div>
            </div>

            {/* Right: Due This Week & Clinical Tasks */}
            <div className="lg:col-span-7 bg-white p-5 rounded-2xl border border-slate-200/90 shadow-xs space-y-3.5">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">Upcoming &amp; Overdue Follow-ups</h3>
                  <p className="text-xs text-slate-500">Live CRM calls synced from Doctors, Therapists &amp; Appointments</p>
                </div>
                <button
                  onClick={() => navigate('/crm/followups')}
                  className="text-xs font-bold text-indigo-600 hover:text-indigo-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  All Tasks →
                </button>
              </div>

              {upcomingClinicalTasks.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500 space-y-2">
                  <p>No pending follow-up calls for {activeBranchLabel}.</p>
                  <button
                    onClick={() => navigate('/crm/followups')}
                    className="text-indigo-600 font-semibold hover:underline cursor-pointer"
                  >
                    Open CRM Follow-ups
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {upcomingClinicalTasks.map((item) => (
                    <div
                      key={item.id}
                      onClick={() => navigate('/crm/followups')}
                      className="p-2.5 rounded-xl border border-slate-200/80 hover:border-indigo-300 hover:bg-slate-50/70 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-11 h-11 rounded-xl flex flex-col items-center justify-center font-bold shrink-0 tabular-nums ${
                            item.isOverdue ? 'bg-rose-600 text-white' : 'bg-slate-800 text-white'
                          }`}
                        >
                          <span className="text-sm leading-none">{item.dateBadge.day}</span>
                          <span className="text-[9px] uppercase tracking-wider opacity-90">{item.dateBadge.month}</span>
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-800 truncate">
                            {item.serviceName} — {item.patientName}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                            {item.sourceTag} · {item.doctorName || item.agentName || 'Follow-up Desk'}
                            {item.nextFollowupTime || item.appointmentTime
                              ? ` · ${formatTime12h(item.nextFollowupTime || item.appointmentTime)}`
                              : ''}
                          </p>
                        </div>
                      </div>
                      <span className={`text-[11px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap shrink-0 ${item.badgeColor}`}>
                        {item.badge}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Row 4: Operational Stock & Clinic Store Health Alerts */}
          <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/90 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Boxes className="w-4 h-4 text-[#0DA54F]" />
                <h3 className="font-bold text-slate-900 text-sm">Inventory &amp; Clinic Store Health</h3>
                <span className="text-xs text-slate-400">· {activeBranchLabel}</span>
              </div>
              <div className="flex items-center gap-3 text-xs font-semibold">
                <button
                  onClick={() => navigate('/inventory/stock')}
                  className="text-[#0DA54F] hover:text-emerald-700 cursor-pointer"
                >
                  Inventory Stock →
                </button>
                <button
                  onClick={() => navigate('/store/requisitions')}
                  className="text-teal-600 hover:text-teal-800 cursor-pointer"
                >
                  Clinic Store →
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-3.5">
              <div
                onClick={() => navigate('/inventory/stock')}
                className="p-3 rounded-xl border border-slate-200/80 bg-slate-50/70 hover:bg-white hover:border-amber-300 cursor-pointer transition-colors"
              >
                <p className="text-[11px] font-bold text-slate-500 uppercase">Retail Low Stock</p>
                <p className={`text-xl font-black mt-1 tabular-nums ${inventoryStoreMetrics.retailLowStockCount > 0 ? 'text-amber-600' : 'text-slate-900'}`}>
                  {inventoryStoreMetrics.retailLowStockCount}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">of {inventoryStoreMetrics.totalRetailSkus} active SKUs</p>
              </div>

              <div
                onClick={() => navigate('/inventory/stock')}
                className="p-3 rounded-xl border border-slate-200/80 bg-slate-50/70 hover:bg-white hover:border-rose-300 cursor-pointer transition-colors"
              >
                <p className="text-[11px] font-bold text-slate-500 uppercase">Expiring / Expired</p>
                <p className={`text-xl font-black mt-1 tabular-nums ${inventoryStoreMetrics.retailExpiringSoonCount + inventoryStoreMetrics.retailExpiredCount > 0 ? 'text-rose-600' : 'text-slate-900'}`}>
                  {inventoryStoreMetrics.retailExpiringSoonCount + inventoryStoreMetrics.retailExpiredCount}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {inventoryStoreMetrics.retailExpiredCount} expired · {inventoryStoreMetrics.retailExpiringSoonCount} within 30d
                </p>
              </div>

              <div
                onClick={() => navigate('/store/requisitions')}
                className="p-3 rounded-xl border border-slate-200/80 bg-slate-50/70 hover:bg-white hover:border-teal-300 cursor-pointer transition-colors"
              >
                <p className="text-[11px] font-bold text-slate-500 uppercase">Pending Store Reqs</p>
                <p className={`text-xl font-black mt-1 tabular-nums ${inventoryStoreMetrics.storePendingReqs > 0 ? 'text-teal-700' : 'text-slate-900'}`}>
                  {inventoryStoreMetrics.storePendingReqs}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {inventoryStoreMetrics.storeLowOrOutCount} low/out store items
                </p>
              </div>

              <div
                onClick={() => navigate('/store/instruments')}
                className="p-3 rounded-xl border border-slate-200/80 bg-slate-50/70 hover:bg-white hover:border-indigo-300 cursor-pointer transition-colors"
              >
                <p className="text-[11px] font-bold text-slate-500 uppercase">Instruments Repair</p>
                <p className={`text-xl font-black mt-1 tabular-nums ${inventoryStoreMetrics.storeInstrumentsRepair > 0 ? 'text-amber-600' : 'text-slate-900'}`}>
                  {inventoryStoreMetrics.storeInstrumentsRepair}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">Active maintenance alerts</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* 3. MODE: PRIVATE FINANCIAL DASHBOARD                     */}
      {/* ======================================================== */}
      {mode === 'private' && canViewPrivate && (
        <div className="space-y-6">
          {/* Row 1: 4 Real Financial KPI Cards with Motion & Tinted Icon Badges */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div
              style={{ animationDelay: '0ms' }}
              className="relative overflow-hidden bg-white p-5 rounded-2xl border border-slate-200/90 shadow-xs hover:shadow-md hover:border-emerald-300 hover:-translate-y-1 transition-all duration-300 group animate-suoxi-stagger"
            >
              <div className="absolute top-0 right-0 w-24 h-24 bg-gradient-to-br from-emerald-200/30 to-transparent rounded-full blur-xl -mr-6 -mt-6 pointer-events-none group-hover:scale-125 transition-transform duration-500" />
              <div className="relative z-10 flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Collected Revenue</span>
                <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0 group-hover:bg-emerald-100 group-hover:scale-110 transition-all duration-300 shadow-2xs">
                  <BdtSymbol className="text-[17px]" />
                </div>
              </div>
              <div className="relative z-10 mt-3 flex items-center justify-between gap-2">
                <span className="text-2xl font-black text-slate-900 tabular-nums">
                  {formatBDT(financialMetrics.totalCollected)}
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200/70 whitespace-nowrap shrink-0">
                  Net Realized
                </span>
              </div>
              <p className="relative z-10 text-xs text-slate-500 mt-1.5 tabular-nums">
                {financialMetrics.totalRefunded > 0
                  ? `Net of ${formatBDT(financialMetrics.totalRefunded)} refunds`
                  : 'Cash, Card, bKash, Nagad & Bank receipts'}
              </p>
            </div>

            <div
              style={{ animationDelay: '50ms' }}
              className="relative overflow-hidden bg-white p-5 rounded-2xl border border-slate-200/90 shadow-xs hover:shadow-md hover:border-indigo-300 hover:-translate-y-1 transition-all duration-300 group animate-suoxi-stagger"
            >
              <div className="absolute top-0 right-0 w-24 h-24 bg-gradient-to-br from-indigo-200/30 to-transparent rounded-full blur-xl -mr-6 -mt-6 pointer-events-none group-hover:scale-125 transition-transform duration-500" />
              <div className="relative z-10 flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Paid Invoices</span>
                <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0 group-hover:bg-indigo-100 group-hover:scale-110 transition-all duration-300 shadow-2xs">
                  <Receipt className="w-4 h-4" />
                </div>
              </div>
              <div className="relative z-10 mt-3 flex items-center justify-between gap-2">
                <span className="text-2xl font-black text-slate-900 tabular-nums">
                  {financialMetrics.paidInvoicesCount}
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200/70 whitespace-nowrap shrink-0">
                  Settled
                </span>
              </div>
              <p className="relative z-10 text-xs text-slate-500 mt-1.5 tabular-nums">
                Out of {financialMetrics.nonVoidCount} active invoices
              </p>
            </div>

            <div
              style={{ animationDelay: '100ms' }}
              className="relative overflow-hidden bg-white p-5 rounded-2xl border border-slate-200/90 shadow-xs hover:shadow-md hover:border-purple-300 hover:-translate-y-1 transition-all duration-300 group animate-suoxi-stagger"
            >
              <div className="absolute top-0 right-0 w-24 h-24 bg-gradient-to-br from-purple-200/30 to-transparent rounded-full blur-xl -mr-6 -mt-6 pointer-events-none group-hover:scale-125 transition-transform duration-500" />
              <div className="relative z-10 flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Paying Patients</span>
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center shrink-0 group-hover:bg-purple-100 group-hover:scale-110 transition-all duration-300 shadow-2xs">
                  <Users className="w-4 h-4" />
                </div>
              </div>
              <div className="relative z-10 mt-3 flex items-center justify-between gap-2">
                <span className="text-2xl font-black text-slate-900 tabular-nums">
                  {financialMetrics.payingPatientsCount}
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-purple-50 text-purple-700 border border-purple-200/70 whitespace-nowrap shrink-0">
                  Active Base
                </span>
              </div>
              <p className="relative z-10 text-xs text-slate-500 mt-1.5">Unique patients with payments in period</p>
            </div>

            <div
              style={{ animationDelay: '150ms' }}
              className="relative overflow-hidden bg-white p-5 rounded-2xl border border-slate-200/90 shadow-xs hover:shadow-md hover:border-rose-300 hover:-translate-y-1 transition-all duration-300 group animate-suoxi-stagger"
            >
              <div className="absolute top-0 right-0 w-24 h-24 bg-gradient-to-br from-rose-200/30 to-transparent rounded-full blur-xl -mr-6 -mt-6 pointer-events-none group-hover:scale-125 transition-transform duration-500" />
              <div className="relative z-10 flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Items &amp; Procedures</span>
                <div className="w-9 h-9 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0 group-hover:bg-rose-100 group-hover:scale-110 transition-all duration-300 shadow-2xs">
                  <Tag className="w-4 h-4" />
                </div>
              </div>
              <div className="relative z-10 mt-3 flex items-center justify-between gap-2">
                <span className="text-2xl font-black text-slate-900 tabular-nums">
                  {financialMetrics.itemsAndProceduresCount}
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200/70 whitespace-nowrap shrink-0">
                  Billed
                </span>
              </div>
              <p className="relative z-10 text-xs text-slate-500 mt-1.5">Billed items &amp; package sessions completed</p>
            </div>
          </div>

          {/* Row 2: Accounts & Wallets (Real Channel Sums) & Money In & Out */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <div className="lg:col-span-8 bg-white p-5 rounded-2xl border border-slate-200/90 shadow-xs space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <Wallet className="w-4 h-4 text-indigo-600" />
                  <h3 className="font-bold text-slate-900 text-sm">Accounts &amp; Payment Channels</h3>
                  <span className="text-xs text-slate-400 font-medium hidden sm:inline">(6 active channels)</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setShowWalletBalances(!showWalletBalances)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600 text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                  >
                    {showWalletBalances ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    <span>{showWalletBalances ? 'Hide' : 'Show'}</span>
                  </button>
                  <button
                    onClick={() => navigate('/billing/counter')}
                    className="text-xs font-bold text-indigo-600 hover:text-indigo-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    POS Counter →
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3.5">
                {wallets.map((wallet, idx) => {
                  const sharePct =
                    wallet.id !== 'receivables' && financialMetrics.totalCollected > 0
                      ? Math.round((wallet.balance / financialMetrics.totalCollected) * 100)
                      : null;
                  return (
                    <div
                      key={wallet.id}
                      onClick={wallet.onClick}
                      style={{ animationDelay: `${idx * 45}ms` }}
                      className={`p-4 rounded-2xl bg-gradient-to-br ${wallet.gradient} text-white shadow-sm hover:shadow-xl hover:-translate-y-1 transition-all duration-300 relative overflow-hidden group cursor-pointer animate-suoxi-stagger`}
                    >
                      {/* Soft Glossy Orbs */}
                      <div className="absolute -top-6 -right-6 w-24 h-24 rounded-full bg-white/15 blur-lg pointer-events-none group-hover:scale-125 transition-transform duration-500" />
                      <div className="absolute -bottom-8 -left-6 w-20 h-20 rounded-full bg-white/10 blur-md pointer-events-none group-hover:scale-110 transition-transform duration-500" />

                      <div className="relative z-10 flex flex-col justify-between h-full space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="px-2 py-0.5 rounded-full bg-white/20 backdrop-blur-xs text-[10px] font-bold uppercase tracking-wider text-white">
                            {wallet.badge}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-white/15 text-[10px] font-bold text-white/95 tabular-nums whitespace-nowrap shrink-0">
                            {sharePct !== null ? `${sharePct}% share` : wallet.subtitle}
                          </span>
                        </div>

                        <div>
                          <p className="text-xs font-medium text-white/90 truncate">{wallet.name}</p>
                          <p className="text-xl font-black tracking-tight text-white mt-0.5 tabular-nums">
                            {showWalletBalances ? formatBDT(wallet.balance) : '••••••••'}
                          </p>
                        </div>

                        <div className="pt-1.5 border-t border-white/20 flex items-center justify-between text-[11px] text-white/85">
                          <span className="truncate">{wallet.footerLeft}</span>
                          <span className="group-hover:translate-x-1 transition-transform duration-300 shrink-0 ml-2">→</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right: Real Money In & Out */}
            <div className="lg:col-span-4 bg-white p-5 rounded-2xl border border-slate-200/90 shadow-xs flex flex-col justify-between space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h3 className="font-bold text-slate-900 text-sm">Money In &amp; Out</h3>
                {canRecordExpense && (
                  <button
                    onClick={() => setIsExpenseModalOpen(true)}
                    className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Log Expense
                  </button>
                )}
              </div>

              <div className="space-y-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-slate-700">Total Collected Income</span>
                    <span className="font-black text-emerald-700 tabular-nums">
                      {formatBDT(financialMetrics.totalCollected)}
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 rounded-full transition-all duration-500"
                      style={{
                        width:
                          financialMetrics.totalCollected + financialMetrics.totalMoneyOut > 0
                            ? `${Math.round(
                                (financialMetrics.totalCollected /
                                  (financialMetrics.totalCollected + financialMetrics.totalMoneyOut)) *
                                  100
                              )}%`
                            : '0%',
                      }}
                    />
                  </div>
                  {financialMetrics.totalRefunded > 0 && (
                    <p className="text-[11px] text-rose-600 tabular-nums">
                      Gross {formatBDT(financialMetrics.grossCollected)} minus {formatBDT(financialMetrics.totalRefunded)} refunds
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <button
                      onClick={() => setIsExpenseListOpen(true)}
                      className="font-bold text-slate-700 hover:text-indigo-600 underline-offset-2 hover:underline cursor-pointer text-left"
                    >
                      Logged Expenses ({periodExpenses.length})
                    </button>
                    <span className="font-black text-rose-600 tabular-nums">
                      {formatBDT(financialMetrics.loggedExpensesTotal)}
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-rose-500 rounded-full transition-all duration-500"
                      style={{
                        width:
                          financialMetrics.totalCollected + financialMetrics.totalMoneyOut > 0
                            ? `${Math.round(
                                (financialMetrics.totalMoneyOut /
                                  (financialMetrics.totalCollected + financialMetrics.totalMoneyOut)) *
                                  100
                              )}%`
                            : '0%',
                      }}
                    />
                  </div>
                  {financialMetrics.commissionPayoutsTotal > 0 && (
                    <div className="flex items-center justify-between text-[11px] text-slate-600 tabular-nums pt-0.5">
                      <span>Referrer Commission Payouts ({financialMetrics.commissionPayoutsCount}):</span>
                      <span className="font-bold text-rose-600">{formatBDT(financialMetrics.commissionPayoutsTotal)}</span>
                    </div>
                  )}
                  {financialMetrics.periodPOsTotal > 0 && (
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      Inventory Purchase Orders (All branches): {formatBDT(financialMetrics.periodPOsTotal)}
                    </p>
                  )}
                </div>

                <div
                  onClick={() => setInvoiceFilter('pending')}
                  className="p-3.5 rounded-xl bg-amber-50/80 border border-amber-200 space-y-1 cursor-pointer hover:bg-amber-50 hover:-translate-y-0.5 transition-all duration-200"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-amber-900">Bills Still To Collect / Due</span>
                    <span className="font-black text-amber-900 tabular-nums">
                      {formatBDT(financialMetrics.totalDueBDT)}
                    </span>
                  </div>
                  <p className="text-[11px] text-amber-800 tabular-nums">
                    {financialMetrics.dueInvoicesCount} invoice{financialMetrics.dueInvoicesCount === 1 ? '' : 's'} with unpaid balance
                  </p>
                </div>

                <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-600">Net Operating Cash Flow</span>
                  <span
                    className={`text-sm font-black tabular-nums ${
                      financialMetrics.netCashFlow >= 0 ? 'text-[#0DA54F]' : 'text-rose-600'
                    }`}
                  >
                    {formatBDT(financialMetrics.netCashFlow)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Row 3: Live Invoices Table & Dynamic Donut Chart */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* Left: Invoices Table */}
            <div className="lg:col-span-8 bg-white p-5 rounded-2xl border border-slate-200/90 shadow-xs space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">Recent Billing &amp; Orders</h3>
                  <p className="text-xs text-slate-500">Live invoices for {activeBranchLabel}</p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { id: 'all', label: 'All', count: financialMetrics.totalInvoicesCount },
                    { id: 'paid', label: 'Paid', count: financialMetrics.paidInvoicesCount },
                    { id: 'partial', label: 'Partial', count: financialMetrics.partialInvoicesCount },
                    { id: 'pending', label: 'Unpaid', count: financialMetrics.unpaidInvoicesCount },
                    ...(financialMetrics.refundedInvoicesCount > 0
                      ? [{ id: 'refunded', label: 'Refunded', count: financialMetrics.refundedInvoicesCount }]
                      : []),
                    { id: 'void', label: 'Void', count: financialMetrics.voidInvoicesCount },
                  ].map((tab) => {
                    const isActive = invoiceFilter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        onClick={() => setInvoiceFilter(tab.id as InvoiceStatusFilter)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                          isActive ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span className="opacity-80">({tab.count})</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {filteredInvoices.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500 space-y-2">
                  <p>No invoices found for the selected branch and period.</p>
                  {timeRange !== 'all' && (
                    <button
                      onClick={() => setTimeRange('all')}
                      className="text-indigo-600 font-semibold hover:underline cursor-pointer"
                    >
                      Switch to All Time
                    </button>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead>
                      <tr className="border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                        <th className="py-2.5 px-3">Invoice</th>
                        <th className="py-2.5 px-3">Patient</th>
                        <th className="py-2.5 px-3">Date</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3 text-right">Paid / Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredInvoices.slice(0, 8).map((inv) => (
                        <tr key={inv.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-2.5 px-3 font-mono font-bold text-indigo-600 whitespace-nowrap">
                            {inv.invoiceNumber}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-slate-800">{inv.patientName}</td>
                          <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">
                            {formatDateDhaka(inv.createdAt)}
                          </td>
                          <td className="py-2.5 px-3">
                            <span
                              className={`px-2 py-0.5 rounded-md font-bold text-[10px] uppercase whitespace-nowrap ${
                                inv.status === 'paid'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : inv.status === 'partially_paid'
                                  ? 'bg-indigo-100 text-indigo-800'
                                  : inv.status === 'void'
                                  ? 'bg-slate-200 text-slate-600 line-through'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {inv.status === 'partially_paid' ? 'Partial' : inv.status}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-slate-900 tabular-nums whitespace-nowrap">
                            {formatBDT(inv.paidAmountBDT)} / {formatBDT(inv.totalAmountBDT)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Right: Dynamic Donut Chart & Top Billed Items */}
            <div className="lg:col-span-4 bg-white p-5 rounded-2xl border border-slate-200/90 shadow-xs space-y-4">
              <div className="border-b border-slate-100 pb-3">
                <h3 className="font-bold text-slate-900 text-sm">Invoices by Status</h3>
                <p className="text-xs text-slate-500">Live distribution for {activeBranchLabel}</p>
              </div>

              <div className="flex items-center justify-center py-2">
                <div className="relative w-40 h-40">
                  <svg viewBox="0 0 36 36" className="w-full h-full -rotate-90">
                    <circle cx="18" cy="18" r="14" fill="none" stroke="#F1F5F9" strokeWidth="4" />
                    {donutSegments.total > 0 &&
                      donutSegments.segments.map((seg) =>
                        seg.pct > 0 ? (
                          <circle
                            key={seg.label}
                            cx="18"
                            cy="18"
                            r="14"
                            fill="none"
                            stroke={seg.color}
                            strokeWidth="4"
                            strokeDasharray={`${seg.pct} ${100 - seg.pct}`}
                            strokeDashoffset={seg.offset}
                            className="transition-all duration-500"
                          />
                        ) : null
                      )}
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                    <span className="text-xs font-semibold text-slate-400">Total</span>
                    <span className="text-xl font-black text-slate-900 tabular-nums">{donutSegments.total}</span>
                    <span className="text-[11px] text-emerald-700 font-bold tabular-nums">
                      {donutSegments.paidPct}% Paid
                    </span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs pt-1 border-t border-slate-100 tabular-nums">
                {donutSegments.segments.map((seg) => (
                  <div key={seg.label} className="flex items-center gap-2">
                    <span className={`w-2.5 h-2.5 rounded-full ${seg.dot}`} />
                    <span className="text-slate-600">
                      {seg.label} ({seg.count})
                    </span>
                  </div>
                ))}
              </div>

              {/* Top Billed Treatments & Products */}
              <div className="pt-2 border-t border-slate-100 space-y-2">
                <h4 className="text-xs font-bold text-slate-700">Top Billed Treatments &amp; Products</h4>
                {financialMetrics.topItems.length === 0 ? (
                  <p className="text-xs text-slate-400 py-2">No billed items in this period.</p>
                ) : (
                  financialMetrics.topItems.map((item) => (
                    <div key={item.name} className="flex items-center justify-between gap-2 text-xs p-2 rounded-lg bg-slate-50">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-800 truncate">{item.name}</p>
                        <p className="text-[11px] text-slate-500 tabular-nums">{item.count} units billed</p>
                      </div>
                      <span className="font-bold text-slate-900 tabular-nums shrink-0">
                        {formatBDT(item.revenueBDT)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Row 4: Inventory Valuation & Clinic Store OPEX Asset Summary */}
          <div className="bg-white p-5 rounded-2xl border border-slate-200/90 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Boxes className="w-4 h-4 text-[#0DA54F]" />
                <h3 className="font-bold text-slate-900 text-sm">Inventory &amp; Clinic Store Valuation</h3>
                <span className="text-xs text-slate-400">· {activeBranchLabel}</span>
              </div>
              <div className="flex items-center gap-3 text-xs font-semibold">
                <button
                  onClick={() => navigate('/inventory/stock')}
                  className="text-[#0DA54F] hover:text-emerald-700 cursor-pointer"
                >
                  Open Inventory →
                </button>
                <button
                  onClick={() => navigate('/store/ledger')}
                  className="text-teal-600 hover:text-teal-800 cursor-pointer"
                >
                  Open Store Ledger →
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 pt-4">
              <div
                onClick={() => navigate('/inventory/stock')}
                className="p-3.5 rounded-xl border border-slate-200/80 bg-emerald-50/40 hover:bg-emerald-50/70 cursor-pointer transition-colors"
              >
                <p className="text-[11px] font-bold text-slate-500 uppercase">Retail Stock Asset (Cost)</p>
                <p className="text-xl font-black text-emerald-800 mt-1 tabular-nums">
                  {formatBDT(inventoryStoreMetrics.retailStockValueCost)}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                  {inventoryStoreMetrics.totalRetailSkus} active SKUs in stock
                </p>
              </div>

              <div
                onClick={() => navigate('/inventory/stock')}
                className="p-3.5 rounded-xl border border-slate-200/80 bg-amber-50/40 hover:bg-amber-50/70 cursor-pointer transition-colors"
              >
                <p className="text-[11px] font-bold text-slate-500 uppercase">Stock Alerts &amp; Expiry</p>
                <p className={`text-xl font-black mt-1 tabular-nums ${inventoryStoreMetrics.retailLowStockCount + inventoryStoreMetrics.retailExpiredCount > 0 ? 'text-amber-700' : 'text-slate-900'}`}>
                  {inventoryStoreMetrics.retailLowStockCount} Low · {inventoryStoreMetrics.retailExpiringSoonCount + inventoryStoreMetrics.retailExpiredCount} Exp
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {inventoryStoreMetrics.retailExpiredCount} expired · {inventoryStoreMetrics.retailExpiringSoonCount} expiring ≤30d
                </p>
              </div>

              <div
                onClick={() => navigate('/store/stock')}
                className="p-3.5 rounded-xl border border-slate-200/80 bg-teal-50/40 hover:bg-teal-50/70 cursor-pointer transition-colors"
              >
                <p className="text-[11px] font-bold text-slate-500 uppercase">Clinic Store Valuation</p>
                <p className="text-xl font-black text-teal-800 mt-1 tabular-nums">
                  {formatBDT(inventoryStoreMetrics.storeStockValue)}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                  {inventoryStoreMetrics.storeLowOrOutCount} low/out-of-stock supplies
                </p>
              </div>

              <div
                onClick={() => navigate('/store/ledger')}
                className="p-3.5 rounded-xl border border-slate-200/80 bg-indigo-50/40 hover:bg-indigo-50/70 cursor-pointer transition-colors"
              >
                <p className="text-[11px] font-bold text-slate-500 uppercase">Store Monthly Issued</p>
                <p className="text-xl font-black text-indigo-800 mt-1 tabular-nums">
                  {formatBDT(inventoryStoreMetrics.storeMonthlyConsumption)}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                  Internal OPEX consumption · {inventoryStoreMetrics.storePendingReqs} pending reqs
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* 4. MODAL: LOG CLINIC EXPENSE                             */}
      {/* ======================================================== */}
      {isExpenseModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900">Record Clinic Expense</h3>
                <p className="text-xs text-slate-500">Branch: {activeBranch?.name || 'Main'}</p>
              </div>
              <button
                onClick={() => setIsExpenseModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateExpense} className="p-5 space-y-3.5 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Category *</label>
                <select
                  value={expCategory}
                  onChange={(e) => setExpCategory(e.target.value as ClinicExpenseCategory)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-800"
                >
                  {EXPENSE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Expense Title *</label>
                <input
                  type="text"
                  required
                  value={expTitle}
                  onChange={(e) => setExpTitle(e.target.value)}
                  placeholder="e.g. Monthly Electricity Bill / Laser Gel Purchase"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-slate-800"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Amount (BDT) *</label>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    value={expAmount}
                    onChange={(e) => setExpAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-slate-800 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Date *</label>
                  <input
                    type="date"
                    required
                    value={expDate}
                    onChange={(e) => setExpDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-slate-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Paid From</label>
                  <select
                    value={expMethod}
                    onChange={(e) => setExpMethod(e.target.value as PaymentMethod)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-800"
                  >
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Voucher / Ref</label>
                  <input
                    type="text"
                    value={expRef}
                    onChange={(e) => setExpRef(e.target.value)}
                    placeholder="Optional"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={expNotes}
                  onChange={(e) => setExpNotes(e.target.value)}
                  placeholder="Optional details"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-slate-800"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsExpenseModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingExpense}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {isSavingExpense ? 'Saving...' : 'Save Expense'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* 5. MODAL: LOGGED EXPENSES LEDGER                         */}
      {/* ======================================================== */}
      {isExpenseListOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900">Logged Clinic Expenses</h3>
                <p className="text-xs text-slate-500">
                  {activeBranchLabel} · Total {formatBDT(financialMetrics.loggedExpensesTotal)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {canRecordExpense && (
                  <button
                    onClick={() => {
                      setIsExpenseListOpen(false);
                      setIsExpenseModalOpen(true);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    + Log Expense
                  </button>
                )}
                <button
                  onClick={() => setIsExpenseListOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-5 max-h-[65vh] overflow-y-auto">
              {periodExpenses.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-8">
                  No expenses logged for this branch and period yet.
                </p>
              ) : (
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase">
                      <th className="py-2 px-2">Date</th>
                      <th className="py-2 px-2">Title &amp; Category</th>
                      <th className="py-2 px-2">Channel</th>
                      <th className="py-2 px-2 text-right">Amount</th>
                      {canRecordExpense && <th className="py-2 px-2 text-right">Action</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {periodExpenses.map((exp) => (
                      <tr key={exp.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-2 text-slate-500 whitespace-nowrap">
                          {formatDateDhaka(exp.expenseDate)}
                        </td>
                        <td className="py-2.5 px-2">
                          <p className="font-semibold text-slate-800">{exp.title}</p>
                          <p className="text-[11px] text-slate-500">{exp.category}</p>
                        </td>
                        <td className="py-2.5 px-2 text-slate-600 uppercase text-[11px]">{exp.paymentMethod}</td>
                        <td className="py-2.5 px-2 text-right font-bold text-rose-600 tabular-nums whitespace-nowrap">
                          {formatBDT(exp.amountBDT)}
                        </td>
                        {canRecordExpense && (
                          <td className="py-2.5 px-2 text-right">
                            <button
                              onClick={() => handleDeleteExpense(exp.id)}
                              className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                              title="Delete expense"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
