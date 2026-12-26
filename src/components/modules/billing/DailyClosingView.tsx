import React, { useState, useEffect, useMemo } from 'react';
import {
  Clock,
  CreditCard,
  Smartphone,
  ShieldCheck,
  CheckCircle,
  AlertTriangle,
  Receipt,
  Lock,
  Download,
  Calendar,
  Building2,
  RefreshCw,
  Banknote,
} from 'lucide-react';
import { useApp } from '../../../context/AppContext.tsx';
import { api } from '../../../api/client.ts';
import type { AdvanceWalletTransaction, ClinicExpense, DailyClosingReport, Invoice, InvoiceRefund } from '../../../types/index.ts';
import { formatBDT, formatDateDhaka, getDhakaDateOffsetISO } from '../../../utils/format.ts';
import { TableSkeleton } from '../../common/Skeleton.tsx';

export const DailyClosingView: React.FC = () => {
  const { language, addToast, currentUser, navigate, branches, activeBranchId } = useApp();
  const isBn = language === 'bn';

  const [closingDate, setClosingDate] = useState<string>(() => getDhakaDateOffsetISO(0));
  const [selectedBranchId, setSelectedBranchId] = useState<string>(
    activeBranchId && activeBranchId !== 'all' ? activeBranchId : currentUser?.branchId || branches[0]?.id || 'br-shantinagar'
  );

  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [refunds, setRefunds] = useState<InvoiceRefund[]>([]);
  const [advanceTransactions, setAdvanceTransactions] = useState<AdvanceWalletTransaction[]>([]);
  const [expenses, setExpenses] = useState<ClinicExpense[]>([]);
  const [closingHistory, setClosingHistory] = useState<DailyClosingReport[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Blind Cashier Count inputs (intentionally NOT prefilled with expected cash)
  const [openingCashBDT, setOpeningCashBDT] = useState<string>('0');
  const [physicalCashCount, setPhysicalCashCount] = useState<string>('');
  const [cardBatchTerminalTotal, setCardBatchTerminalTotal] = useState<string>('');
  const [bkashStatementTotal, setBkashStatementTotal] = useState<string>('');
  const [nagadStatementTotal, setNagadStatementTotal] = useState<string>('');
  const [bankTransferTotal, setBankTransferTotal] = useState<string>('');
  const [handoverNotes, setHandoverNotes] = useState<string>('');

  useEffect(() => {
    if (activeBranchId && activeBranchId !== 'all') {
      setSelectedBranchId(activeBranchId);
    }
  }, [activeBranchId]);

  const loadData = async () => {
    setIsLoading(true);
    try {
      const [invList, refList, advList, expList, clsList] = await Promise.all([
        api.invoices.list().catch(() => [] as Invoice[]),
        api.invoices.listRefunds().catch(() => [] as InvoiceRefund[]),
        api.advanceWallet.listTransactions({ branchId: selectedBranchId }).catch(() => [] as AdvanceWalletTransaction[]),
        api.expenses.list({ branchId: selectedBranchId }).catch(() => [] as ClinicExpense[]),
        api.dailyClosings.list(selectedBranchId).catch(() => [] as DailyClosingReport[]),
      ]);
      setInvoices(invList);
      setRefunds(refList);
      setAdvanceTransactions(advList);
      setExpenses(expList);
      setClosingHistory(clsList);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [selectedBranchId]);

  // Compute day's reconciliation strictly for selectedDate + selectedBranchId (excluding voided invoices)
  const toDhakaDateStr = (iso?: string): string => {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso.slice(0, 10);
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(d);
  };

  const summary = useMemo(() => {
    const validBranchInvoices = invoices.filter(
      (inv) => inv.status !== 'void' && (!selectedBranchId || selectedBranchId === 'all' || inv.branchId === selectedBranchId)
    );
    const branchInvoiceMap = new Map(validBranchInvoices.map((inv) => [inv.id, inv]));

    let cashIn = 0;
    let cardIn = 0;
    let bkashIn = 0;
    let nagadIn = 0;
    let bankIn = 0;
    let advanceDepositTotal = 0;
    let walletRedeemedTotal = 0;
    const processedInvoiceIds = new Set<string>();

    validBranchInvoices.forEach((inv) => {
      if (toDhakaDateStr(inv.createdAt) === closingDate) {
        processedInvoiceIds.add(inv.id);
      }
      (inv.payments || []).forEach((p) => {
        if (p.status !== 'valid') return;
        const paidDay = toDhakaDateStr(p.paidAt || inv.createdAt);
        if (paidDay !== closingDate) return;
        processedInvoiceIds.add(inv.id);
        const amt = Number(p.amountBDT || 0);
        if (p.method === 'wallet') {
          walletRedeemedTotal += amt;
          return;
        }
        if (p.method === 'cash') cashIn += amt;
        else if (p.method === 'card') cardIn += amt;
        else if (p.method === 'bkash') bkashIn += amt;
        else if (p.method === 'nagad') nagadIn += amt;
        else if (p.method === 'bank_transfer' || p.method === 'bangla_qr') bankIn += amt;
      });
    });

    // Include Prepaid Advance Wallet Deposits collected on closingDate into respective channel drawers
    advanceTransactions.forEach((tx) => {
      if (selectedBranchId && selectedBranchId !== 'all' && tx.branchId !== selectedBranchId) return;
      if (toDhakaDateStr(tx.createdAt) !== closingDate) return;
      const amt = Number(tx.amountBDT || 0);
      if (tx.type === 'deposit') {
        advanceDepositTotal += amt;
        if (tx.method === 'cash') cashIn += amt;
        else if (tx.method === 'card') cardIn += amt;
        else if (tx.method === 'bkash') bkashIn += amt;
        else if (tx.method === 'nagad') nagadIn += amt;
        else if (tx.method === 'bank_transfer' || tx.method === 'bangla_qr') bankIn += amt;
      }
    });

    // Deduct completed/approved refunds on closingDate
    let cashRefunds = 0;
    let walletRefunds = 0;
    let totalRefunds = 0;
    refunds.forEach((r) => {
      if (r.status !== 'approved' && r.status !== 'completed') return;
      if (!branchInvoiceMap.has(r.invoiceId)) return;
      const refDay = toDhakaDateStr(r.paidAt || r.createdAt);
      if (refDay !== closingDate) return;
      const amt = Number(r.amountBDT || 0);
      totalRefunds += amt;
      if (r.method === 'cash') cashRefunds += amt;
      else if (r.method === 'wallet') walletRefunds += amt;
      else if (r.method === 'card') cardIn = Math.max(0, cardIn - amt);
      else if (r.method === 'bkash') bkashIn = Math.max(0, bkashIn - amt);
      else if (r.method === 'nagad') nagadIn = Math.max(0, nagadIn - amt);
      else if (r.method === 'bank_transfer' || r.method === 'bangla_qr') bankIn = Math.max(0, bankIn - amt);
    });

    // Cash drawer disbursements (cash expenses paid out on closingDate)
    const cashExpensesOut = expenses
      .filter((e) => e.expenseDate === closingDate && e.paymentMethod === 'cash')
      .reduce((sum, e) => sum + Number(e.amountBDT || 0), 0);

    const opening = Math.max(0, Number(openingCashBDT) || 0);
    const netCashCollected = Math.max(0, cashIn - cashRefunds);
    const expectedDrawerCash = Math.max(0, opening + netCashCollected - cashExpensesOut);
    const totalCollected = Math.max(0, netCashCollected + cardIn + bkashIn + nagadIn + bankIn);

    return {
      invoicesCount: processedInvoiceIds.size,
      opening,
      cashIn: netCashCollected,
      cashRefunds,
      walletRefunds,
      cashExpensesOut,
      expectedDrawerCash,
      systemCard: cardIn,
      systemBkash: bkashIn,
      systemNagad: nagadIn,
      systemBank: bankIn,
      advanceDepositTotal,
      walletRedeemedTotal,
      totalRefunds,
      totalCollected,
    };
  }, [invoices, refunds, advanceTransactions, expenses, closingDate, selectedBranchId, openingCashBDT]);

  const existingSubmissionForDate = useMemo(
    () => closingHistory.find((c) => c.closingDate === closingDate && c.branchId === selectedBranchId),
    [closingHistory, closingDate, selectedBranchId]
  );

  const countedCashNum = physicalCashCount === '' ? null : Number(physicalCashCount) || 0;
  const cashDiscrepancy = countedCashNum === null ? 0 : countedCashNum - summary.expectedDrawerCash;
  const isBalanced = countedCashNum !== null && Math.abs(cashDiscrepancy) < 0.01;

  const handleSubmitShiftReport = async () => {
    if (countedCashNum === null || countedCashNum < 0) {
      addToast({
        type: 'warning',
        title: isBn ? 'ফিজিক্যাল ক্যাশ কাউন্ট দিন' : 'Physical Cash Count Required',
        description: isBn
          ? 'শিফট ক্লোজ করার আগে ড্রয়ারে থাকা নগদ টাকার পরিমাণ লিখুন।'
          : 'Please count and enter the physical cash in drawer before locking the shift.',
      });
      return;
    }

    const branchObj = branches.find((b) => b.id === selectedBranchId);
    setIsSubmitting(true);
    try {
      const created = await api.dailyClosings.create({
        closingDate,
        branchId: selectedBranchId,
        branchName: branchObj?.name,
        openingCashBDT: summary.opening,
        expectedCashBDT: summary.expectedDrawerCash,
        actualCashCountedBDT: countedCashNum,
        cashDifferenceBDT: Number(cashDiscrepancy.toFixed(2)),
        cardSettlementBDT: Number(cardBatchTerminalTotal) || summary.systemCard,
        mfsBkashSettlementBDT: Number(bkashStatementTotal) || summary.systemBkash,
        mfsNagadSettlementBDT: Number(nagadStatementTotal) || summary.systemNagad,
        bankTransferBDT: Number(bankTransferTotal) || summary.systemBank,
        totalCollectedBDT: summary.totalCollected,
        totalInvoicesCount: summary.invoicesCount,
        notes: handoverNotes.trim() || undefined,
        status: 'submitted',
      });
      setClosingHistory((prev) => [created, ...prev]);
      addToast({
        type: 'success',
        title: isBn ? 'দৈনিক শিফট ক্লোজিং সংরক্ষিত হয়েছে!' : 'Daily Shift Closing Saved!',
        description: `${closingDate} (${branchObj?.name || selectedBranchId}) — Collected: ${formatBDT(summary.totalCollected)}`,
      });
    } catch (err: unknown) {
      addToast({
        type: 'error',
        title: 'Failed to submit closing report',
        description: (err as Error).message,
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      {/* Top Header Card */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#0DA54F] to-[#0a8740] flex items-center justify-center text-white shadow-sm shrink-0">
            <Clock className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">
              {isBn ? 'দৈনিক শিফট ক্লোজিং ও ক্যাশ ড্রয়ার হিসাব' : 'Daily Shift Closing & Drawer Reconciliation'}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {isBn
                ? 'সঠিক তারিখ ও ব্রাঞ্চ অনুযায়ী সিস্টেম আদায়, রিফান্ড ও নগদ ড্রয়ারের হিসাব মিলিয়ে নিন।'
                : 'Blind cash drawer verification, channel settlement & persistent daily audit lock.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs">
            <Calendar className="w-3.5 h-3.5 text-[#0DA54F]" />
            <input
              type="date"
              value={closingDate}
              onChange={(e) => setClosingDate(e.target.value || getDhakaDateOffsetISO(0))}
              className="bg-transparent font-mono font-semibold text-slate-800 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs">
            <Building2 className="w-3.5 h-3.5 text-[#0DA54F]" />
            <select
              value={selectedBranchId}
              onChange={(e) => setSelectedBranchId(e.target.value)}
              className="bg-transparent font-semibold text-slate-800 focus:outline-none cursor-pointer"
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={loadData}
            className="p-2 border border-slate-200 bg-white hover:bg-slate-50 rounded-xl text-slate-600 cursor-pointer"
            title="Refresh"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin text-[#0DA54F]' : ''}`} />
          </button>

          <button
            onClick={() => navigate('/billing/counter')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0DA54F] hover:bg-[#0b8841] text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer"
          >
            <Receipt className="w-3.5 h-3.5" />
            <span>{isBn ? 'পিওএস কাউন্টার' : 'POS Counter'}</span>
          </button>
        </div>
      </div>

      {/* Metrics Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-2xl bg-gradient-to-br from-white via-slate-50/50 to-slate-100/70 border border-slate-200 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Net Collection ({closingDate})</span>
            <div className="w-8 h-8 rounded-xl bg-emerald-100/80 text-[#0DA54F] flex items-center justify-center">
              <Banknote className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-mono font-black text-slate-900 mt-2.5">{formatBDT(summary.totalCollected)}</p>
          <div className="mt-2 pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-500">
            <span>{summary.invoicesCount} Active Invoices</span>
            {summary.advanceDepositTotal > 0 && (
              <span className="text-[#0DA54F] font-semibold">+{formatBDT(summary.advanceDepositTotal)} Adv</span>
            )}
            {summary.walletRedeemedTotal > 0 && (
              <span className="text-slate-600 font-medium">Wallet Used: {formatBDT(summary.walletRedeemedTotal)}</span>
            )}
            {summary.totalRefunds > 0 && (
              <span className="text-purple-700 font-semibold">
                {summary.cashRefunds > 0 && `-${formatBDT(summary.cashRefunds)} Cash Ref`}
                {summary.cashRefunds > 0 && summary.walletRefunds > 0 && ' · '}
                {summary.walletRefunds > 0 && `${formatBDT(summary.walletRefunds)} Wallet Ref`}
                {summary.cashRefunds === 0 && summary.walletRefunds === 0 && `-${formatBDT(summary.totalRefunds)} Refunded`}
              </span>
            )}
          </div>
        </div>

        <div className="p-5 rounded-2xl bg-gradient-to-br from-white via-emerald-50/30 to-emerald-50/60 border border-emerald-200/80 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-emerald-800 uppercase tracking-wider">Expected Drawer Cash</span>
            <span className="text-[10px] font-bold text-emerald-800 bg-emerald-100/80 border border-emerald-200 px-2 py-0.5 rounded-full">
              Cashier Safe
            </span>
          </div>
          <p className="text-2xl font-mono font-black text-emerald-800 mt-2.5">{formatBDT(summary.expectedDrawerCash)}</p>
          <div className="mt-2 pt-2 border-t border-emerald-100/60 text-[11px] text-emerald-700">
            Cash In: {formatBDT(summary.cashIn)} • Cash Out: {formatBDT(summary.cashExpensesOut)}
          </div>
        </div>

        <div className="p-5 rounded-2xl bg-gradient-to-br from-white via-blue-50/30 to-blue-50/60 border border-blue-200/80 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-blue-800 uppercase tracking-wider">Card & Bank EFT</span>
            <div className="w-8 h-8 rounded-xl bg-blue-100 text-blue-600 flex items-center justify-center">
              <CreditCard className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-mono font-black text-blue-900 mt-2.5">
            {formatBDT(summary.systemCard + summary.systemBank)}
          </p>
          <div className="mt-2 pt-2 border-t border-blue-100/60 text-[11px] text-blue-700">
            Card: {formatBDT(summary.systemCard)} • Bank: {formatBDT(summary.systemBank)}
          </div>
        </div>

        <div className="p-5 rounded-2xl bg-gradient-to-br from-white via-rose-50/30 to-rose-50/60 border border-rose-200/80 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-rose-800 uppercase tracking-wider">bKash & Nagad MFS</span>
            <div className="w-8 h-8 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center">
              <Smartphone className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-mono font-black text-rose-700 mt-2.5">
            {formatBDT(summary.systemBkash + summary.systemNagad)}
          </p>
          <div className="mt-2 pt-2 border-t border-rose-100/60 text-[11px] text-rose-600">
            bKash: {formatBDT(summary.systemBkash)} • Nagad: {formatBDT(summary.systemNagad)}
          </div>
        </div>
      </div>

      {/* Blind Cash & Channel Reconciliation Form */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-2xs p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div>
            <h3 className="font-bold text-sm text-slate-900">
              {isBn ? 'শিফট ব্যালেন্সিং ও ফিজিক্যাল ক্যাশ কাউন্ট' : 'Blind Physical Cash & Channel Reconciliation'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Count physical notes in drawer and enter terminal batch totals to verify variance before locking the shift.
            </p>
          </div>

          <div
            className={`px-3 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 ${
              countedCashNum === null
                ? 'bg-slate-100 text-slate-600 border border-slate-200'
                : isBalanced
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-rose-50 text-rose-800 border border-rose-200'
            }`}
          >
            {countedCashNum === null ? (
              <span>Awaiting Blind Count</span>
            ) : isBalanced ? (
              <>
                <CheckCircle className="w-4 h-4 text-[#0DA54F]" />
                <span>Balanced (৳ 0 Variance)</span>
              </>
            ) : (
              <>
                <AlertTriangle className="w-4 h-4 text-rose-600" />
                <span>Variance: {formatBDT(cashDiscrepancy)}</span>
              </>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5">
            <label className="block text-xs font-bold text-slate-800">1. Opening Drawer Float (৳)</label>
            <input
              type="number"
              min="0"
              value={openingCashBDT}
              onChange={(e) => setOpeningCashBDT(e.target.value)}
              disabled={Boolean(existingSubmissionForDate)}
              className="w-full p-2.5 bg-white border border-slate-300 rounded-lg font-mono font-bold text-slate-900"
            />
            <p className="text-[11px] text-slate-500">Cash float at start of shift</p>
          </div>

          <div className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/40 space-y-1.5">
            <label className="block text-xs font-bold text-emerald-950">2. Physical Cash Counted in Safe (৳) *</label>
            <input
              type="number"
              min="0"
              value={physicalCashCount}
              onChange={(e) => setPhysicalCashCount(e.target.value)}
              placeholder="Enter counted notes total"
              disabled={Boolean(existingSubmissionForDate)}
              className="w-full p-2.5 bg-white border border-emerald-300 rounded-lg font-mono font-bold text-slate-900 focus:ring-2 focus:ring-[#0DA54F]/20"
            />
            <div className="flex justify-between text-[11px] text-slate-500">
              <span>Expected Cash in Safe:</span>
              <span className="font-mono font-bold text-slate-700">{formatBDT(summary.expectedDrawerCash)}</span>
            </div>
          </div>

          <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5">
            <label className="block text-xs font-bold text-slate-800">3. POS Card Machine Batch (৳)</label>
            <input
              type="number"
              min="0"
              value={cardBatchTerminalTotal}
              onChange={(e) => setCardBatchTerminalTotal(e.target.value)}
              placeholder={String(Math.round(summary.systemCard))}
              disabled={Boolean(existingSubmissionForDate)}
              className="w-full p-2.5 bg-white border border-slate-300 rounded-lg font-mono font-bold text-slate-900"
            />
            <div className="flex justify-between text-[11px] text-slate-500">
              <span>System Card Total:</span>
              <span className="font-mono font-bold text-slate-700">{formatBDT(summary.systemCard)}</span>
            </div>
          </div>

          <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5">
            <label className="block text-xs font-bold text-slate-800">4. bKash Merchant Settlement (৳)</label>
            <input
              type="number"
              min="0"
              value={bkashStatementTotal}
              onChange={(e) => setBkashStatementTotal(e.target.value)}
              placeholder={String(Math.round(summary.systemBkash))}
              disabled={Boolean(existingSubmissionForDate)}
              className="w-full p-2.5 bg-white border border-slate-300 rounded-lg font-mono font-bold text-slate-900"
            />
            <div className="flex justify-between text-[11px] text-slate-500">
              <span>System bKash Total:</span>
              <span className="font-mono font-bold text-slate-700">{formatBDT(summary.systemBkash)}</span>
            </div>
          </div>

          <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5">
            <label className="block text-xs font-bold text-slate-800">5. Nagad Merchant Settlement (৳)</label>
            <input
              type="number"
              min="0"
              value={nagadStatementTotal}
              onChange={(e) => setNagadStatementTotal(e.target.value)}
              placeholder={String(Math.round(summary.systemNagad))}
              disabled={Boolean(existingSubmissionForDate)}
              className="w-full p-2.5 bg-white border border-slate-300 rounded-lg font-mono font-bold text-slate-900"
            />
            <div className="flex justify-between text-[11px] text-slate-500">
              <span>System Nagad Total:</span>
              <span className="font-mono font-bold text-slate-700">{formatBDT(summary.systemNagad)}</span>
            </div>
          </div>

          <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5">
            <label className="block text-xs font-bold text-slate-800">6. Bank Transfer / Bangla QR (৳)</label>
            <input
              type="number"
              min="0"
              value={bankTransferTotal}
              onChange={(e) => setBankTransferTotal(e.target.value)}
              placeholder={String(Math.round(summary.systemBank))}
              disabled={Boolean(existingSubmissionForDate)}
              className="w-full p-2.5 bg-white border border-slate-300 rounded-lg font-mono font-bold text-slate-900"
            />
            <div className="flex justify-between text-[11px] text-slate-500">
              <span>System Bank / Bangla QR:</span>
              <span className="font-mono font-bold text-slate-700">{formatBDT(summary.systemBank)}</span>
            </div>
          </div>
        </div>

        {/* Handover notes */}
        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">
            Cashier Shift Handover Notes & Cash Bag Seal #
          </label>
          <textarea
            rows={2}
            value={handoverNotes}
            onChange={(e) => setHandoverNotes(e.target.value)}
            disabled={Boolean(existingSubmissionForDate)}
            placeholder="e.g. Cash counted and sealed in safe envelope. Note any variance reason if applicable."
            className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800"
          />
        </div>

        {/* Action bar */}
        <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-slate-200">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <ShieldCheck className="w-4 h-4 text-[#0DA54F]" />
            <span>Persisted to database with cashier identity ({currentUser?.name || 'Cashier'}) and immutable audit event.</span>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <button
              onClick={() => window.print()}
              className="px-4 py-2 border border-slate-300 rounded-lg text-xs font-bold text-slate-700 hover:bg-slate-100 flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Print Shift PDF</span>
            </button>

            <button
              onClick={handleSubmitShiftReport}
              disabled={Boolean(existingSubmissionForDate) || isSubmitting}
              className={`px-5 py-2.5 rounded-lg text-xs font-bold text-white flex items-center gap-2 shadow-xs transition-all ${
                existingSubmissionForDate || isSubmitting
                  ? 'bg-slate-400 cursor-not-allowed'
                  : 'bg-[#0DA54F] hover:bg-[#0b8841] cursor-pointer'
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              <span>
                {existingSubmissionForDate
                  ? 'Shift Already Closed for This Date'
                  : isSubmitting
                  ? 'Saving Shift Report...'
                  : 'Close Shift & Submit Report'}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Persisted Closing History Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
          <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
            {isBn ? 'পূর্ববর্তী ডেইলি ক্লোজিং ইতিহাস' : 'Submitted Daily Closing History'}
          </h3>
          <span className="text-xs font-mono text-slate-500">{closingHistory.length} records</span>
        </div>

        {isLoading ? (
          <div className="p-4">
            <TableSkeleton rows={3} cols={6} />
          </div>
        ) : closingHistory.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No closing reports submitted yet for this branch.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4">Closing Date</th>
                  <th className="py-2.5 px-4">Branch</th>
                  <th className="py-2.5 px-4">Cashier</th>
                  <th className="py-2.5 px-4 text-right">Expected Cash</th>
                  <th className="py-2.5 px-4 text-right">Counted Cash</th>
                  <th className="py-2.5 px-4 text-right">Variance</th>
                  <th className="py-2.5 px-4 text-right">Total Collected</th>
                  <th className="py-2.5 px-4 text-center">Invoices</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {closingHistory.map((rep) => (
                  <tr key={rep.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-mono font-semibold text-slate-900">{formatDateDhaka(rep.closingDate)}</td>
                    <td className="py-2.5 px-4 text-slate-700">{rep.branchName}</td>
                    <td className="py-2.5 px-4 text-slate-700">{rep.cashierName}</td>
                    <td className="py-2.5 px-4 text-right font-mono">{formatBDT(rep.expectedCashBDT)}</td>
                    <td className="py-2.5 px-4 text-right font-mono font-semibold">{formatBDT(rep.actualCashCountedBDT)}</td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono font-bold ${
                        Math.abs(rep.cashDifferenceBDT) < 0.01 ? 'text-[#0DA54F]' : 'text-rose-600'
                      }`}
                    >
                      {formatBDT(rep.cashDifferenceBDT)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-900">{formatBDT(rep.totalCollectedBDT)}</td>
                    <td className="py-2.5 px-4 text-center font-mono">{rep.totalInvoicesCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
