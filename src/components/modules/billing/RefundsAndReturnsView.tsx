import React, { useEffect, useMemo, useState } from 'react';
import {
  RotateCcw,
  Plus,
  Search,
  RefreshCw,
  Package,
  Stethoscope,
  Banknote,
  Wallet,
  X,
  AlertTriangle,
  CheckCircle2,
  Receipt,
} from 'lucide-react';
import { useApp } from '../../../context/AppContext.tsx';
import { api } from '../../../api/client.ts';
import type { Invoice, InvoiceRefund } from '../../../types/index.ts';
import { formatBDT, formatDateDhaka } from '../../../utils/format.ts';
import { TableSkeleton } from '../../common/Skeleton.tsx';
import { EmptyState } from '../../common/EmptyState.tsx';
import { RefundReturnModal } from './RefundReturnModal.tsx';

export const RefundsAndReturnsView: React.FC = () => {
  const { addToast, language, activeBranchId, branches } = useApp();
  const isBn = language === 'bn';

  const [refunds, setRefunds] = useState<InvoiceRefund[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'product_return' | 'treatment_session' | 'payment_refund'>('all');
  const [methodFilter, setMethodFilter] = useState<'all' | 'cash' | 'wallet'>('all');

  // New Return / Refund Invoice Picker
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);

  const loadData = async () => {
    setIsLoading(true);
    try {
      const [refList, invList] = await Promise.all([
        api.invoices.listRefunds().catch(() => [] as InvoiceRefund[]),
        api.invoices.list().catch(() => [] as Invoice[]),
      ]);
      setRefunds(refList);
      setInvoices(invList);
    } catch (err: unknown) {
      addToast({
        type: 'error',
        title: isBn ? 'রিফান্ড তালিকা লোড ব্যর্থ' : 'Failed to load refunds',
        description: (err as Error).message,
      });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const invoiceById = useMemo(() => {
    const map = new Map<string, Invoice>();
    for (const inv of invoices) map.set(inv.id, inv);
    return map;
  }, [invoices]);

  const activeBranchName = useMemo(() => {
    if (!activeBranchId || activeBranchId === 'all') return '';
    return branches.find((b) => b.id === activeBranchId)?.name || activeBranchId;
  }, [activeBranchId, branches]);

  const branchRefunds = useMemo(() => {
    if (!activeBranchId || activeBranchId === 'all') return refunds;
    return refunds.filter((r) => {
      const inv = invoiceById.get(r.invoiceId);
      if (!inv) return true;
      return inv.branchId === activeBranchId || inv.branchName === activeBranchName;
    });
  }, [refunds, invoiceById, activeBranchId, activeBranchName]);

  const filteredRefunds = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return branchRefunds.filter((r) => {
      const rType = r.refundType || 'payment_refund';
      if (typeFilter !== 'all' && rType !== typeFilter) return false;
      if (methodFilter !== 'all' && r.method !== methodFilter) return false;
      if (!q) return true;
      const itemsText = (r.returnedItems || []).map((it) => it.description).join(' ').toLowerCase();
      return (
        r.refundNumber.toLowerCase().includes(q) ||
        (r.invoiceNumber || '').toLowerCase().includes(q) ||
        r.invoiceId.toLowerCase().includes(q) ||
        (r.patientName || '').toLowerCase().includes(q) ||
        r.reason.toLowerCase().includes(q) ||
        itemsText.includes(q)
      );
    });
  }, [branchRefunds, typeFilter, methodFilter, searchQuery]);

  const stats = useMemo(() => {
    let totalAmount = 0;
    let cashAmount = 0;
    let walletAmount = 0;
    let productCount = 0;
    let sessionCount = 0;
    for (const r of branchRefunds) {
      if (r.status !== 'approved' && r.status !== 'completed') continue;
      const amt = Number(r.amountBDT || 0);
      totalAmount += amt;
      if (r.method === 'cash') cashAmount += amt;
      else if (r.method === 'wallet') walletAmount += amt;
      if (r.refundType === 'product_return') productCount += 1;
      else if (r.refundType === 'treatment_session') sessionCount += 1;
    }
    return { totalAmount, cashAmount, walletAmount, productCount, sessionCount };
  }, [branchRefunds]);

  const getInvoiceRefunded = (invoiceId: string): number =>
    refunds
      .filter((r) => r.invoiceId === invoiceId && (r.status === 'approved' || r.status === 'completed'))
      .reduce((sum, r) => sum + Number(r.amountBDT || 0), 0);

  // Invoices eligible for Product Return / Session Refund / Payment Refund
  const pickerInvoices = useMemo(() => {
    const q = invoiceSearch.trim().toLowerCase();
    const digits = invoiceSearch.replace(/\D/g, '');
    return invoices
      .filter((inv) => {
        if (inv.status === 'void') return false;
        const totalPaid = (inv.payments || [])
          .filter((p) => p.status === 'valid')
          .reduce((sum, p) => sum + Number(p.amountBDT || 0), 0);
        const hasRefundablePayment = totalPaid - getInvoiceRefunded(inv.id) > 0.01;
        if (!hasRefundablePayment) return false;
        if (!q) return true;
        const itemText = (inv.items || []).map((i) => i.description).join(' ').toLowerCase();
        const phoneDigits = (inv.patientPhone || '').replace(/\D/g, '');
        return (
          inv.invoiceNumber.toLowerCase().includes(q) ||
          inv.patientName.toLowerCase().includes(q) ||
          (inv.patientCode || '').toLowerCase().includes(q) ||
          (inv.patientPhone || '').toLowerCase().includes(q) ||
          (digits.length >= 3 && phoneDigits.includes(digits)) ||
          itemText.includes(q)
        );
      })
      .slice(0, 30);
  }, [invoices, invoiceSearch, refunds]);

  const getTypeBadge = (type?: string) => {
    if (type === 'product_return') {
      return {
        label: isBn ? 'পণ্য রিটার্ন' : 'Product Return',
        cls: 'bg-indigo-50 text-indigo-700 border-indigo-200',
        Icon: Package,
      };
    }
    if (type === 'treatment_session') {
      return {
        label: isBn ? 'ট্রিটমেন্ট সেশন' : 'Treatment Session',
        cls: 'bg-purple-50 text-purple-700 border-purple-200',
        Icon: Stethoscope,
      };
    }
    return {
      label: isBn ? 'পেমেন্ট রিফান্ড' : 'Payment Refund',
      cls: 'bg-slate-100 text-slate-700 border-slate-200',
      Icon: RotateCcw,
    };
  };

  return (
    <div className="w-full space-y-6 animate-in fade-in duration-150">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-purple-600 text-white flex items-center justify-center shadow-sm shrink-0">
            <RotateCcw className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              {isBn ? 'রিফান্ড ও পণ্য রিটার্ন' : 'Refunds & Product Returns'}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {isBn
                ? 'ট্রিটমেন্ট সেশন রিফান্ড ও ৩ দিনের পলিসিসহ পণ্য রিটার্ন (Cash / Advance Wallet)'
                : 'Process product returns (3-day policy & auto restock) and treatment session refunds via Cash or Advance Wallet.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={loadData}
            className="p-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 cursor-pointer transition-colors"
            title={isBn ? 'রিফ্রেশ' : 'Refresh'}
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => {
              setInvoiceSearch('');
              setIsPickerOpen(true);
            }}
            className="px-4 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold flex items-center gap-2 shadow-sm cursor-pointer transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>{isBn ? 'নতুন রিফান্ড / পণ্য রিটার্ন' : 'New Return / Refund'}</span>
          </button>
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white p-4 rounded-2xl border border-purple-200/80 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-semibold text-purple-700">
            <span>{isBn ? 'মোট রিফান্ড' : 'Total Refunded'}</span>
            <RotateCcw className="w-4 h-4" />
          </div>
          <p className="text-xl font-black font-mono text-slate-900 mt-1.5">
            {formatBDT(stats.totalAmount)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {branchRefunds.length} {isBn ? 'টি রেকর্ড' : 'record(s)'}
          </p>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-emerald-200/80 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-semibold text-emerald-700">
            <span>{isBn ? 'Cash রিফান্ড' : 'Cash Refunds'}</span>
            <Banknote className="w-4 h-4" />
          </div>
          <p className="text-xl font-black font-mono text-emerald-800 mt-1.5">
            {formatBDT(stats.cashAmount)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {isBn ? 'ক্যাশ ড্রয়ার থেকে সমন্বয়কৃত' : 'Deducted from Cash Drawer'}
          </p>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-indigo-200/80 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-semibold text-indigo-700">
            <span>{isBn ? 'Advance Wallet জমা' : 'Wallet Credits'}</span>
            <Wallet className="w-4 h-4" />
          </div>
          <p className="text-xl font-black font-mono text-indigo-800 mt-1.5">
            {formatBDT(stats.walletAmount)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {isBn ? 'পরবর্তী ভিজিটের ক্রেডিট' : 'Retained as Patient Credit'}
          </p>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
            <span>{isBn ? 'রিটার্ন সংখ্যা' : 'Returns Breakdown'}</span>
            <Package className="w-4 h-4 text-slate-500" />
          </div>
          <p className="text-xl font-black font-mono text-slate-900 mt-1.5">
            {stats.productCount} / {stats.sessionCount}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {isBn ? 'পণ্য রিটার্ন / ট্রিটমেন্ট সেশন' : 'Product Returns / Sessions'}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative w-full lg:w-96">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              isBn
                ? 'Refund #, ইনভয়েস, রোগী, পণ্য বা কারণ দিয়ে খুঁজুন...'
                : 'Search Refund #, invoice, patient, product, reason...'
            }
            className="w-full pl-10 pr-8 py-2 text-xs rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:border-purple-500"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
            {(
              [
                { id: 'all', label: isBn ? 'সব ধরন' : 'All Types' },
                { id: 'product_return', label: isBn ? 'পণ্য রিটার্ন' : 'Product Returns' },
                { id: 'treatment_session', label: isBn ? 'সেশন রিফান্ড' : 'Session Refunds' },
                { id: 'payment_refund', label: isBn ? 'সাধারণ' : 'Payment' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTypeFilter(t.id)}
                className={`px-2.5 py-1 rounded-lg font-semibold transition-all cursor-pointer ${
                  typeFilter === t.id ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <select
            value={methodFilter}
            onChange={(e) => setMethodFilter(e.target.value as 'all' | 'cash' | 'wallet')}
            className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700"
          >
            <option value="all">{isBn ? 'সব মাধ্যম' : 'All Methods'}</option>
            <option value="cash">Cash</option>
            <option value="wallet">Advance Wallet</option>
          </select>
        </div>
      </div>

      {/* Ledger Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
        {isLoading ? (
          <div className="p-4">
            <TableSkeleton cols={7} rows={5} />
          </div>
        ) : filteredRefunds.length === 0 ? (
          <EmptyState
            icon={RotateCcw}
            title={isBn ? 'কোনো রিফান্ড বা রিটার্ন রেকর্ড পাওয়া যায়নি' : 'No refunds or returns found'}
            description={
              isBn
                ? 'উপরে "নতুন রিফান্ড / পণ্য রিটার্ন" বাটনে ক্লিক করে ইনভয়েস বেছে নিয়ে শুরু করুন।'
                : 'Click "New Return / Refund" above to search an invoice and process a product return or treatment refund.'
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                <tr>
                  <th className="py-3 px-4 whitespace-nowrap">{isBn ? 'তারিখ ও নং' : 'Date & Ref #'}</th>
                  <th className="py-3 px-4 whitespace-nowrap">{isBn ? 'ইনভয়েস ও রোগী' : 'Invoice & Patient'}</th>
                  <th className="py-3 px-4 whitespace-nowrap">{isBn ? 'ধরন' : 'Type'}</th>
                  <th className="py-3 px-4">{isBn ? 'ফেরত পণ্য / বিবরণ' : 'Returned Items / Details'}</th>
                  <th className="py-3 px-4 whitespace-nowrap">{isBn ? 'মাধ্যম' : 'Payout Method'}</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">{isBn ? 'পরিমাণ' : 'Amount'}</th>
                  <th className="py-3 px-4">{isBn ? 'কারণ' : 'Reason'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRefunds.map((r) => {
                  const badge = getTypeBadge(r.refundType);
                  const BadgeIcon = badge.Icon;
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 align-top whitespace-nowrap">
                        <div className="font-mono font-bold text-slate-900">{r.refundNumber}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {formatDateDhaka(r.paidAt || r.createdAt)}
                        </div>
                      </td>
                      <td className="py-3 px-4 align-top whitespace-nowrap">
                        <div className="font-bold text-slate-900">{r.patientName || '—'}</div>
                        <div className="font-mono text-[11px] text-slate-500 mt-0.5">
                          {r.invoiceNumber || r.invoiceId}
                        </div>
                      </td>
                      <td className="py-3 px-4 align-top whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${badge.cls}`}
                        >
                          <BadgeIcon className="w-3 h-3" />
                          {badge.label}
                        </span>
                        {r.policyOverride && (
                          <div className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                            <AlertTriangle className="w-2.5 h-2.5" />
                            Override
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 align-top min-w-[200px]">
                        {Array.isArray(r.returnedItems) && r.returnedItems.length > 0 ? (
                          <div className="space-y-1">
                            {r.returnedItems.map((it, i) => (
                              <div key={i} className="text-[11px] flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-slate-800">
                                  {it.quantity}× {it.description}
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${
                                    it.condition === 'sellable'
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : 'bg-rose-50 text-rose-700 border-rose-200'
                                  }`}
                                >
                                  {it.condition === 'sellable'
                                    ? isBn
                                      ? 'স্টকে যুক্ত'
                                      : 'Restocked'
                                    : isBn
                                    ? 'ক্ষতিগ্রস্ত'
                                    : 'Damaged'}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : r.refundType === 'treatment_session' ? (
                          <span className="text-[11px] text-purple-700 font-medium inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" />
                            {isBn ? 'অব্যবহৃত সেশন সমন্বয়' : 'Unused session balance refund'}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 align-top whitespace-nowrap">
                        {r.method === 'wallet' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                            <Wallet className="w-3 h-3" />
                            Advance Wallet
                          </span>
                        ) : r.method === 'cash' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <Banknote className="w-3 h-3" />
                            Cash
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200 uppercase">
                            {r.method}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 align-top text-right whitespace-nowrap font-mono font-bold text-purple-700">
                        {formatBDT(r.amountBDT)}
                      </td>
                      <td className="py-3 px-4 align-top max-w-[240px]">
                        <div className="text-[11px] text-slate-700 leading-snug">{r.reason}</div>
                        {r.policyOverrideNote && (
                          <div className="text-[10px] text-amber-700 mt-0.5">
                            Override: {r.policyOverrideNote}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Quick Invoice Finder Modal for New Product Return / Refund */}
      {isPickerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
          <div className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[85vh] flex flex-col">
            <div className="px-5 py-3.5 border-b border-slate-100 bg-slate-50 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <Receipt className="w-4 h-4 text-purple-600" />
                <h3 className="font-bold text-slate-900 text-sm">
                  {isBn
                    ? 'রিফান্ড বা পণ্য রিটার্নের জন্য ইনভয়েস খুঁজুন'
                    : 'Find Invoice for Product Return / Refund'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsPickerOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 border-b border-slate-100 shrink-0">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  autoFocus
                  value={invoiceSearch}
                  onChange={(e) => setInvoiceSearch(e.target.value)}
                  placeholder={
                    isBn
                      ? 'ইনভয়েস নং (বারকোড), রোগীর নাম, ফোন বা পণ্যের নাম লিখুন...'
                      : 'Scan/type Invoice #, patient name, phone, or product name...'
                  }
                  className="w-full pl-10 pr-4 py-2.5 text-xs rounded-xl border border-slate-300 bg-slate-50 focus:bg-white focus:outline-none focus:border-purple-500"
                />
              </div>
            </div>

            <div className="overflow-y-auto flex-1 divide-y divide-slate-100">
              {pickerInvoices.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  {isBn
                    ? 'রিফান্ডযোগ্য কোনো পেইড ইনভয়েস পাওয়া যায়নি।'
                    : 'No refundable paid invoices matched your search.'}
                </div>
              ) : (
                pickerInvoices.map((inv) => {
                  const hasProd = (inv.items || []).some(
                    (it) => it.itemType === 'product' || Boolean(it.inventoryItemId)
                  );
                  const refundable = Math.max(
                    0,
                    (inv.payments || [])
                      .filter((p) => p.status === 'valid')
                      .reduce((sum, p) => sum + Number(p.amountBDT || 0), 0) - getInvoiceRefunded(inv.id)
                  );
                  return (
                    <button
                      key={inv.id}
                      type="button"
                      onClick={() => {
                        setIsPickerOpen(false);
                        setSelectedInvoice(inv);
                      }}
                      className="w-full px-5 py-3.5 text-left hover:bg-purple-50/60 flex items-center justify-between gap-4 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-bold text-xs text-slate-900">
                            {inv.invoiceNumber}
                          </span>
                          <span className="font-bold text-xs text-slate-800">{inv.patientName}</span>
                          {hasProd && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold">
                              <Package className="w-2.5 h-2.5" />
                              {isBn ? 'পণ্য' : 'Product'}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                          {formatDateDhaka(inv.createdAt)} •{' '}
                          {(inv.items || []).map((it) => it.description).join(', ')}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono font-bold text-xs text-emerald-700">
                          {formatBDT(refundable)}
                        </div>
                        <div className="text-[10px] text-purple-700 font-semibold">
                          {isBn ? 'রিটার্ন / রিফান্ড →' : 'Return / Refund →'}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Unified Return & Refund Modal */}
      {selectedInvoice && (
        <RefundReturnModal
          invoice={selectedInvoice}
          existingRefunds={refunds}
          onClose={() => setSelectedInvoice(null)}
          onSuccess={loadData}
        />
      )}
    </div>
  );
};
