import React, { useEffect, useMemo, useState } from 'react';
import {
  RotateCcw,
  Package,
  Stethoscope,
  Wallet,
  Banknote,
  AlertTriangle,
  CheckCircle2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { api } from '../../../api/client.ts';
import { useApp } from '../../../context/AppContext.tsx';
import type {
  Invoice,
  InvoiceRefund,
  ReturnedProductLine,
  TreatmentPackage,
} from '../../../types/index.ts';
import { formatBDT, formatDateDhaka } from '../../../utils/format.ts';

interface RefundReturnModalProps {
  invoice?: Invoice | null;
  pkg?: TreatmentPackage | null;
  existingRefunds?: InvoiceRefund[];
  onClose: () => void;
  onSuccess: () => Promise<void> | void;
}

type ReturnDraftRow = {
  key: string;
  inventoryItemId?: string;
  description: string;
  soldQty: number;
  alreadyReturnedQty: number;
  maxQty: number;
  unitPriceBDT: number;
  selected: boolean;
  returnQty: number;
  condition: 'sellable' | 'damaged';
};

const RETURN_POLICY_DAYS = 3;

function daysSinceInvoiceDhaka(createdAt?: string): number {
  if (!createdAt) return 0;
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const invDay = fmt.format(new Date(createdAt));
  const today = fmt.format(new Date());
  const diffMs =
    new Date(`${today}T00:00:00Z`).getTime() - new Date(`${invDay}T00:00:00Z`).getTime();
  return Math.max(0, Math.floor(diffMs / (24 * 60 * 60 * 1000)));
}

export const RefundReturnModal: React.FC<RefundReturnModalProps> = ({
  invoice: invoiceProp,
  pkg: pkgProp,
  existingRefunds: existingRefundsProp,
  onClose,
  onSuccess,
}) => {
  const { addToast, language } = useApp();
  const isBn = language === 'bn';

  const [fetchedInvoice, setFetchedInvoice] = useState<Invoice | null>(null);
  const [fetchedRefunds, setFetchedRefunds] = useState<InvoiceRefund[]>([]);
  const [fetchedPackages, setFetchedPackages] = useState<TreatmentPackage[]>([]);
  const [isLoadingMeta, setIsLoadingMeta] = useState(false);

  const activeInvoice = invoiceProp || fetchedInvoice;
  const refundsPool = useMemo(() => {
    const src = existingRefundsProp && existingRefundsProp.length > 0 ? existingRefundsProp : fetchedRefunds;
    return activeInvoice ? src.filter((r) => r.invoiceId === activeInvoice.id) : src;
  }, [existingRefundsProp, fetchedRefunds, activeInvoice]);

  // Fetch invoice / refunds / packages when launched from PackageManagement or InvoiceList
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setIsLoadingMeta(true);
      try {
        if (!invoiceProp && pkgProp?.patientId) {
          const list = await api.invoices.list({ patientId: pkgProp.patientId });
          const matched = list.find((inv) => inv.id === pkgProp.invoiceId) || null;
          if (!cancelled) setFetchedInvoice(matched);
          if (matched && (!existingRefundsProp || existingRefundsProp.length === 0)) {
            const refs = await api.invoices.listRefunds(matched.id).catch(() => [] as InvoiceRefund[]);
            if (!cancelled) setFetchedRefunds(refs);
          }
        } else if (invoiceProp) {
          const [refs, pkgs] = await Promise.all([
            !existingRefundsProp || existingRefundsProp.length === 0
              ? api.invoices.listRefunds(invoiceProp.id).catch(() => [] as InvoiceRefund[])
              : Promise.resolve(existingRefundsProp),
            !pkgProp && invoiceProp.patientId
              ? api.packages.list(invoiceProp.patientId).catch(() => [] as TreatmentPackage[])
              : Promise.resolve([] as TreatmentPackage[]),
          ]);
          if (!cancelled) {
            setFetchedRefunds(refs);
            setFetchedPackages(pkgs.filter((p) => p.invoiceId === invoiceProp.id));
          }
        }
      } catch {
        // Non-fatal
      } finally {
        if (!cancelled) setIsLoadingMeta(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [invoiceProp, pkgProp, existingRefundsProp]);

  const invoiceProductItems = useMemo(() => {
    if (!activeInvoice || !Array.isArray(activeInvoice.items)) return [];
    return activeInvoice.items.filter(
      (it) => it.itemType === 'product' || Boolean(it.inventoryItemId)
    );
  }, [activeInvoice]);

  const relatedPackages = useMemo(() => {
    if (pkgProp) return [pkgProp];
    return fetchedPackages;
  }, [pkgProp, fetchedPackages]);

  const hasProducts = invoiceProductItems.length > 0;
  const hasPackages = relatedPackages.length > 0;

  const [refundType, setRefundType] = useState<'treatment_session' | 'product_return' | 'payment_refund'>(
    pkgProp ? 'treatment_session' : 'payment_refund'
  );
  const [selectedPackageId, setSelectedPackageId] = useState<string>(pkgProp?.id || '');
  const [closeUnusedSessions, setCloseUnusedSessions] = useState(true);
  const [returnRows, setReturnRows] = useState<ReturnDraftRow[]>([]);
  const [packagingIntact, setPackagingIntact] = useState(true);
  const [policyOverride, setPolicyOverride] = useState(false);
  const [policyOverrideNote, setPolicyOverrideNote] = useState('');

  const [amountBDT, setAmountBDT] = useState<number>(0);
  const [payoutMethod, setPayoutMethod] = useState<'cash' | 'wallet'>('cash');
  const [transactionRef, setTransactionRef] = useState('');
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Sync default mode when invoice/packages finish loading
  useEffect(() => {
    if (pkgProp) {
      setRefundType('treatment_session');
      setSelectedPackageId(pkgProp.id);
    } else if (hasProducts) {
      setRefundType('product_return');
    } else if (hasPackages) {
      setRefundType('treatment_session');
      setSelectedPackageId((prev) => prev || relatedPackages[0].id);
    } else {
      setRefundType('payment_refund');
    }
  }, [pkgProp, hasProducts, hasPackages, relatedPackages]);

  // Build product return draft rows from invoice items minus previously returned quantities
  useEffect(() => {
    if (!activeInvoice) {
      setReturnRows([]);
      return;
    }
    const alreadyMap = new Map<string, number>();
    refundsPool
      .filter((r) => r.refundType === 'product_return' && (r.status === 'approved' || r.status === 'completed'))
      .forEach((r) => {
        (r.returnedItems || []).forEach((it) => {
          const key = String(it.inventoryItemId || it.description || '').toLowerCase();
          alreadyMap.set(key, (alreadyMap.get(key) || 0) + Number(it.quantity || 0));
        });
      });

    const rows: ReturnDraftRow[] = invoiceProductItems.map((item, idx) => {
      const key = String(item.inventoryItemId || item.description || idx).toLowerCase();
      const soldQty = Number(item.quantity || 0);
      const alreadyReturnedQty = alreadyMap.get(key) || 0;
      const maxQty = Math.max(0, soldQty - alreadyReturnedQty);
      const effectiveUnitPrice =
        soldQty > 0 ? Number((Number(item.totalBDT || 0) / soldQty).toFixed(2)) : Number(item.unitPriceBDT || 0);
      return {
        key: `${key}-${idx}`,
        inventoryItemId: item.inventoryItemId,
        description: item.description,
        soldQty,
        alreadyReturnedQty,
        maxQty,
        unitPriceBDT: effectiveUnitPrice,
        selected: false,
        returnQty: maxQty > 0 ? 1 : 0,
        condition: 'sellable',
      };
    });
    setReturnRows(rows);
  }, [activeInvoice, invoiceProductItems, refundsPool]);

  const validPayments = useMemo(
    () => (activeInvoice?.payments || []).filter((p) => p.status === 'valid'),
    [activeInvoice]
  );

  const totalPaidOnInvoice = useMemo(
    () => Number(validPayments.reduce((sum, p) => sum + Number(p.amountBDT || 0), 0).toFixed(2)),
    [validPayments]
  );

  const totalRefundedOnInvoice = useMemo(
    () =>
      Number(
        refundsPool
          .filter((r) => r.status === 'approved' || r.status === 'completed')
          .reduce((sum, r) => sum + Number(r.amountBDT || 0), 0)
          .toFixed(2)
      ),
    [refundsPool]
  );

  const maxRefundableOnInvoice = Math.max(
    0,
    Number((totalPaidOnInvoice - totalRefundedOnInvoice).toFixed(2))
  );

  // Set default refund amount when opening a plain payment refund
  useEffect(() => {
    if (refundType === 'payment_refund' && maxRefundableOnInvoice > 0) {
      setAmountBDT(maxRefundableOnInvoice);
    }
  }, [refundType, maxRefundableOnInvoice]);

  const selectedPkg = relatedPackages.find((p) => p.id === selectedPackageId) || pkgProp || null;
  const pkgPerSession = selectedPkg
    ? selectedPkg.perSessionPriceBDT ||
      (selectedPkg.totalSessions > 0 ? selectedPkg.priceBDT / selectedPkg.totalSessions : 0)
    : 0;
  const pkgUsedValue = selectedPkg
    ? Math.round(selectedPkg.completedSessions * pkgPerSession * 100) / 100
    : 0;
  const pkgPaidNet = selectedPkg ? Number(selectedPkg.paidAmountBDT ?? 0) : 0;
  const pkgRemainingValue = Math.max(0, Number((pkgPaidNet - pkgUsedValue).toFixed(2)));
  const pkgSuggestedRefund =
    maxRefundableOnInvoice > 0
      ? Math.max(0, Math.min(maxRefundableOnInvoice, pkgRemainingValue))
      : pkgRemainingValue;

  // Auto-suggest treatment session refund when package selected
  useEffect(() => {
    if (refundType === 'treatment_session' && selectedPkg) {
      setAmountBDT(pkgSuggestedRefund);
      if (!reason) {
        setReason(
          isBn
            ? 'পেশেন্ট সুস্থ হওয়ায় অব্যবহৃত সেশনের টাকা রিফান্ড'
            : 'Patient recovered; refund for unused treatment sessions'
        );
      }
    }
  }, [refundType, selectedPkg?.id, pkgSuggestedRefund]);

  // Auto-calculate product return refund from selected rows
  const selectedReturnTotal = useMemo(
    () =>
      Number(
        returnRows
          .filter((r) => r.selected && r.returnQty > 0)
          .reduce((sum, r) => sum + r.returnQty * r.unitPriceBDT, 0)
          .toFixed(2)
      ),
    [returnRows]
  );

  useEffect(() => {
    if (refundType === 'product_return') {
      setAmountBDT(Math.min(maxRefundableOnInvoice || selectedReturnTotal, selectedReturnTotal));
    }
  }, [refundType, selectedReturnTotal, maxRefundableOnInvoice]);

  const daysSincePurchase = daysSinceInvoiceDhaka(activeInvoice?.createdAt);
  const isWithinPolicyWindow = daysSincePurchase <= RETURN_POLICY_DAYS;
  const hasSellableSelection = returnRows.some((r) => r.selected && r.condition === 'sellable');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeInvoice) {
      addToast({
        type: 'error',
        title: isBn ? 'ইনভয়েস পাওয়া যায়নি' : 'Invoice Not Found',
        description: isBn
          ? 'এই রিফান্ডের জন্য বৈধ ইনভয়েস ও পেমেন্ট রেকর্ড পাওয়া যায়নি।'
          : 'No valid invoice/payment record found for this refund.',
      });
      return;
    }
    if (amountBDT <= 0) {
      addToast({
        type: 'error',
        title: isBn ? 'সঠিক পরিমাণ দিন' : 'Invalid Refund Amount',
        description: isBn ? 'রিফান্ডের পরিমাণ ৳ 0 এর বেশি হতে হবে।' : 'Refund amount must be greater than ৳ 0.',
      });
      return;
    }
    if (amountBDT > maxRefundableOnInvoice + 0.01) {
      addToast({
        type: 'error',
        title: isBn ? 'পরিমাণ সীমা ছাড়িয়েছে' : 'Amount Exceeds Paid Balance',
        description: isBn
          ? `এই ইনভয়েস থেকে সর্বোচ্চ ${formatBDT(maxRefundableOnInvoice)} রিফান্ড দেওয়া যাবে।`
          : `Maximum refundable on this invoice is ${formatBDT(maxRefundableOnInvoice)}.`,
      });
      return;
    }
    if (reason.trim().length < 3) {
      addToast({
        type: 'error',
        title: isBn ? 'কারণ আবশ্যক' : 'Reason Required',
        description: isBn ? 'রিফান্ডের কারণ লিখুন।' : 'Please enter a clear reason for this refund.',
      });
      return;
    }

    let returnedItemsPayload: ReturnedProductLine[] | undefined;
    if (refundType === 'product_return') {
      const picked = returnRows.filter((r) => r.selected && r.returnQty > 0);
      if (picked.length === 0) {
        addToast({
          type: 'error',
          title: isBn ? 'পণ্য নির্বাচন করুন' : 'Select Product(s)',
          description: isBn
            ? 'ফেরত নেওয়ার জন্য অন্তত একটি পণ্য সিলেক্ট করুন।'
            : 'Please check at least one product to return.',
        });
        return;
      }
      if (!isWithinPolicyWindow && !policyOverride) {
        addToast({
          type: 'error',
          title: isBn ? '৩ দিনের সময়সীমা শেষ' : '3-Day Policy Expired',
          description: isBn
            ? 'সময়সীমা পার হয়েছে। অনুমোদন করে এগোতে Policy Override চালু করুন।'
            : 'Return window has expired. Enable policy override with a note to continue.',
        });
        return;
      }
      if (hasSellableSelection && !packagingIntact && !policyOverride) {
        addToast({
          type: 'error',
          title: isBn ? 'মোড়ক অক্ষত নিশ্চিত করুন' : 'Confirm Intact Packaging',
          description: isBn
            ? 'পণ্য পুনরায় স্টকে তুলতে মোড়ক অক্ষত আছে তা নিশ্চিত করুন।'
            : 'Confirm packaging is intact to restock items as sellable.',
        });
        return;
      }
      if (policyOverride && policyOverrideNote.trim().length < 3) {
        addToast({
          type: 'error',
          title: isBn ? 'Override নোট দিন' : 'Override Note Required',
          description: isBn ? 'Policy Override করার কারণ লিখুন।' : 'Explain why the return policy is overridden.',
        });
        return;
      }
      returnedItemsPayload = picked.map((r) => ({
        inventoryItemId: r.inventoryItemId,
        description: r.description,
        quantity: r.returnQty,
        unitPriceBDT: r.unitPriceBDT,
        condition: r.condition,
      }));
    }

    setIsSubmitting(true);
    try {
      const created = await api.invoices.createRefund({
        invoiceId: activeInvoice.id,
        amountBDT,
        method: payoutMethod,
        transactionRef: transactionRef.trim() || undefined,
        reason: reason.trim(),
        refundType,
        packageId: refundType === 'treatment_session' ? selectedPkg?.id : undefined,
        closeUnusedSessions: refundType === 'treatment_session' ? closeUnusedSessions : undefined,
        returnedItems: returnedItemsPayload,
        packagingIntact: refundType === 'product_return' ? packagingIntact : undefined,
        policyOverride: refundType === 'product_return' ? policyOverride : undefined,
        policyOverrideNote:
          refundType === 'product_return' && policyOverride ? policyOverrideNote.trim() : undefined,
      });

      const methodLabel =
        payoutMethod === 'wallet'
          ? isBn
            ? 'Advance Wallet-এ জমা হয়েছে'
            : 'Credited to Advance Wallet'
          : isBn
          ? 'Cash রিফান্ড সম্পন্ন হয়েছে'
          : 'Cash Refund Issued';

      addToast({
        type: 'success',
        title: methodLabel,
        description: `${created.refundNumber} • ${formatBDT(created.amountBDT)}${
          refundType === 'product_return'
            ? isBn
              ? ' (স্টক আপডেট হয়েছে)'
              : ' (Inventory updated)'
            : refundType === 'treatment_session' && closeUnusedSessions
            ? isBn
              ? ' (অব্যবহৃত সেশন বন্ধ হয়েছে)'
              : ' (Unused sessions closed)'
            : ''
        }`,
      });
      await onSuccess();
      onClose();
    } catch (err: unknown) {
      addToast({
        type: 'error',
        title: isBn ? 'রিফান্ড ব্যর্থ হয়েছে' : 'Refund Failed',
        description: (err as Error).message,
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
      <div className="w-full max-w-xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-100 bg-purple-50/70 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-purple-600 text-white flex items-center justify-center">
              <RotateCcw className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-slate-900 text-sm">
                {refundType === 'product_return'
                  ? isBn
                    ? 'পণ্য রিটার্ন ও রিফান্ড'
                    : 'Product Return & Refund'
                  : refundType === 'treatment_session'
                  ? isBn
                    ? 'ট্রিটমেন্ট সেশন রিফান্ড'
                    : 'Treatment Session Refund'
                  : isBn
                  ? 'পেমেন্ট রিফান্ড'
                  : 'Issue Refund'}
              </h3>
              <p className="text-[11px] text-slate-500">
                {activeInvoice ? `${activeInvoice.invoiceNumber} • ${activeInvoice.patientName}` : pkgProp?.patientName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white/70 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switcher Tabs when invoice supports multiple refund types */}
        {(hasProducts || hasPackages) && (
          <div className="px-5 pt-3 pb-2 bg-slate-50 border-b border-slate-100 flex items-center gap-2 shrink-0 flex-wrap">
            {hasProducts && (
              <button
                type="button"
                onClick={() => setRefundType('product_return')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-colors cursor-pointer ${
                  refundType === 'product_return'
                    ? 'bg-purple-600 text-white border-purple-600'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <Package className="w-3.5 h-3.5" />
                {isBn ? 'পণ্য রিটার্ন' : 'Product Return'}
              </button>
            )}
            {hasPackages && (
              <button
                type="button"
                onClick={() => {
                  setRefundType('treatment_session');
                  if (!selectedPackageId && relatedPackages[0]) {
                    setSelectedPackageId(relatedPackages[0].id);
                  }
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-colors cursor-pointer ${
                  refundType === 'treatment_session'
                    ? 'bg-purple-600 text-white border-purple-600'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <Stethoscope className="w-3.5 h-3.5" />
                {isBn ? 'ট্রিটমেন্ট সেশন রিফান্ড' : 'Treatment Session'}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setRefundType('payment_refund');
                setAmountBDT(maxRefundableOnInvoice);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-colors cursor-pointer ${
                refundType === 'payment_refund'
                  ? 'bg-purple-600 text-white border-purple-600'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {isBn ? 'সাধারণ রিফান্ড' : 'Payment Refund'}
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs overflow-y-auto flex-1">
          {isLoadingMeta && (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-500 text-center">
              {isBn ? 'ইনভয়েস ও পেমেন্ট তথ্য লোড হচ্ছে...' : 'Loading invoice & payment details...'}
            </div>
          )}

          {!isLoadingMeta && !activeInvoice && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {isBn
                  ? 'এই প্যাকেজের সাথে যুক্ত কোনো ইনভয়েস পাওয়া যায়নি। রিফান্ড দেওয়ার জন্য ইনভয়েস থাকা প্রয়োজন।'
                  : 'No linked invoice found for this package. A valid invoice & payment record is required for refunds.'}
              </span>
            </div>
          )}

          {/* TREATMENT SESSION REFUND CALCULATOR */}
          {refundType === 'treatment_session' && selectedPkg && (
            <div className="space-y-3">
              {relatedPackages.length > 1 && (
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isBn ? 'ট্রিটমেন্ট / প্যাকেজ নির্বাচন করুন' : 'Select Treatment Package'}
                  </label>
                  <select
                    value={selectedPackageId}
                    onChange={(e) => setSelectedPackageId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 p-2 bg-white font-semibold"
                  >
                    {relatedPackages.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.packageName} ({p.completedSessions}/{p.totalSessions} used)
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="p-3.5 rounded-xl bg-emerald-50/60 border border-emerald-200 space-y-1.5">
                <div className="font-bold text-slate-800">{selectedPkg.packageName}</div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] pt-1">
                  <div className="flex justify-between">
                    <span className="text-slate-600">{isBn ? 'মোট মূল্য:' : 'Total Price:'}</span>
                    <span className="font-mono font-semibold">{formatBDT(selectedPkg.priceBDT)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">{isBn ? 'মোট জমা:' : 'Net Paid:'}</span>
                    <span className="font-mono font-bold text-emerald-700">{formatBDT(pkgPaidNet)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">
                      {isBn ? 'ব্যবহৃত সেশন:' : 'Used Sessions:'}
                    </span>
                    <span className="font-mono font-semibold">
                      {selectedPkg.completedSessions} / {selectedPkg.totalSessions}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">
                      {isBn ? 'ব্যবহৃত মূল্য:' : 'Used Value:'}
                    </span>
                    <span className="font-mono font-semibold text-amber-700">
                      {formatBDT(pkgUsedValue)}
                    </span>
                  </div>
                </div>
                <div className="flex items-center justify-between pt-2 mt-1 border-t border-emerald-200">
                  <span className="font-bold text-slate-800">
                    {isBn ? 'প্রস্তাবিত রিফান্ডযোগ্য:' : 'Suggested Refundable:'}
                  </span>
                  <span className="font-mono font-black text-sm text-purple-700">
                    {formatBDT(pkgSuggestedRefund)}
                  </span>
                </div>
              </div>

              <label className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={closeUnusedSessions}
                  onChange={(e) => setCloseUnusedSessions(e.target.checked)}
                  className="w-4 h-4 accent-purple-600 rounded"
                />
                <span className="font-semibold text-slate-700">
                  {isBn
                    ? `বাকি অব্যবহৃত ${selectedPkg.remainingSessions}টি সেশন বন্ধ (লক) করে দাও`
                    : `Close & lock remaining ${selectedPkg.remainingSessions} unused session(s)`}
                </span>
              </label>
            </div>
          )}

          {/* PRODUCT RETURN & 3-DAY POLICY CHECKLIST */}
          {refundType === 'product_return' && activeInvoice && (
            <div className="space-y-3">
              {/* 3-Day Policy Window Banner */}
              <div
                className={`p-3 rounded-xl border flex items-start gap-2.5 ${
                  isWithinPolicyWindow
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-amber-50 border-amber-300 text-amber-900'
                }`}
              >
                {isWithinPolicyWindow ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                )}
                <div className="space-y-0.5">
                  <div className="font-bold">
                    {isWithinPolicyWindow
                      ? isBn
                        ? `রিটার্ন পলিসির মধ্যে আছে (${daysSincePurchase} দিন / সর্বোচ্চ ৩ দিন)`
                        : `Within 3-Day Return Policy (${daysSincePurchase} day(s) since purchase)`
                      : isBn
                      ? `৩ দিনের রিটার্ন সময়সীমা শেষ (${daysSincePurchase} দিন অতিবাহিত)`
                      : `3-Day Return Window Expired (${daysSincePurchase} day(s) elapsed)`}
                  </div>
                  <div className="text-[11px] opacity-85">
                    {isBn
                      ? `ক্রয়ের তারিখ: ${formatDateDhaka(activeInvoice.createdAt)} • মোড়ক অক্ষত ও অব্যবহৃত হলে মূল স্টকে যোগ হবে।`
                      : `Purchased: ${formatDateDhaka(activeInvoice.createdAt)} • Intact/sealed returns restock automatically.`}
                  </div>
                </div>
              </div>

              {/* Product Items Checklist */}
              <div className="space-y-2">
                <div className="font-bold text-slate-700">
                  {isBn ? 'ফেরতযোগ্য পণ্য নির্বাচন করুন *' : 'Select Product(s) to Return *'}
                </div>
                {returnRows.map((row, idx) => (
                  <div
                    key={row.key}
                    className={`p-3 rounded-xl border transition-colors ${
                      row.selected ? 'border-purple-300 bg-purple-50/40' : 'border-slate-200 bg-white'
                    } ${row.maxQty <= 0 ? 'opacity-50' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <label className="flex items-start gap-2.5 cursor-pointer flex-1">
                        <input
                          type="checkbox"
                          disabled={row.maxQty <= 0}
                          checked={row.selected}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setReturnRows((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, selected: checked } : r))
                            );
                          }}
                          className="w-4 h-4 mt-0.5 accent-purple-600 rounded"
                        />
                        <div>
                          <div className="font-bold text-slate-800">{row.description}</div>
                          <div className="text-[11px] text-slate-500">
                            {isBn
                              ? `বিক্রি: ${row.soldQty} • পূর্বে ফেরত: ${row.alreadyReturnedQty} • ফেরতযোগ্য: ${row.maxQty}`
                              : `Sold: ${row.soldQty} • Returned: ${row.alreadyReturnedQty} • Available: ${row.maxQty}`}
                            {' • '}
                            <span className="font-mono">{formatBDT(row.unitPriceBDT)}/pc</span>
                          </div>
                        </div>
                      </label>
                    </div>

                    {row.selected && (
                      <div className="mt-2.5 pt-2.5 border-t border-purple-200/70 flex flex-wrap items-center gap-3 pl-6">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] font-semibold text-slate-600">
                            {isBn ? 'পরিমাণ:' : 'Qty:'}
                          </span>
                          <input
                            type="number"
                            min={1}
                            max={row.maxQty}
                            value={row.returnQty}
                            onChange={(e) => {
                              const val = Math.min(row.maxQty, Math.max(1, parseInt(e.target.value, 10) || 1));
                              setReturnRows((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, returnQty: val } : r))
                              );
                            }}
                            className="w-16 rounded-lg border border-slate-300 px-2 py-1 font-mono font-bold text-center bg-white"
                          />
                        </div>

                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] font-semibold text-slate-600">
                            {isBn ? 'অবস্থা:' : 'Condition:'}
                          </span>
                          <select
                            value={row.condition}
                            onChange={(e) => {
                              const cond = e.target.value as 'sellable' | 'damaged';
                              setReturnRows((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, condition: cond } : r))
                              );
                            }}
                            className="rounded-lg border border-slate-300 px-2 py-1 bg-white font-semibold text-[11px]"
                          >
                            <option value="sellable">
                              {isBn ? 'ভালো / অক্ষত (স্টকে যোগ হবে)' : 'Sellable (Restock)'}
                            </option>
                            <option value="damaged">
                              {isBn ? 'ক্ষতিগ্রস্ত (স্টকে যোগ হবে না)' : 'Damaged (No Restock)'}
                            </option>
                          </select>
                        </div>

                        <span className="ml-auto font-mono font-bold text-purple-700">
                          {formatBDT(row.returnQty * row.unitPriceBDT)}
                        </span>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Packaging Intact Checklist */}
              {hasSellableSelection && (
                <label className="flex items-start gap-2.5 p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={packagingIntact}
                    onChange={(e) => setPackagingIntact(e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-[#0DA54F] rounded"
                  />
                  <div>
                    <div className="font-bold text-emerald-900 flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      {isBn
                        ? 'পণ্যের মোড়ক অক্ষত ও সিল করা আছে (যাচাইকৃত)'
                        : 'Confirmed: Packaging is intact, unopened & sealed'}
                    </div>
                    <div className="text-[11px] text-emerald-800">
                      {isBn
                        ? 'রিফান্ড সম্পন্ন হলে এই পণ্যগুলো স্বয়ংক্রিয়ভাবে ইনভেন্টরিতে যোগ হবে।'
                        : 'Sellable items will be automatically restocked into inventory.'}
                    </div>
                  </div>
                </label>
              )}

              {/* Policy Override Option when >3 days or packaging unconfirmed */}
              {(!isWithinPolicyWindow || (hasSellableSelection && !packagingIntact)) && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
                  <label className="flex items-center gap-2 cursor-pointer font-bold text-amber-900">
                    <input
                      type="checkbox"
                      checked={policyOverride}
                      onChange={(e) => setPolicyOverride(e.target.checked)}
                      className="w-4 h-4 accent-amber-600 rounded"
                    />
                    <span>
                      {isBn
                        ? 'বিশেষ বিবেচনায় রিটার্ন পলিসি Override করুন'
                        : 'Override return policy (special approval)'}
                    </span>
                  </label>
                  {policyOverride && (
                    <input
                      type="text"
                      required
                      value={policyOverrideNote}
                      onChange={(e) => setPolicyOverrideNote(e.target.value)}
                      placeholder={isBn ? 'Override করার কারণ লিখুন...' : 'Reason for policy override...'}
                      className="w-full rounded-lg border border-amber-300 bg-white px-2.5 py-1.5"
                    />
                  )}
                </div>
              )}
            </div>
          )}

          {/* REFUND AMOUNT, PAYOUT METHOD & REASON */}
          {activeInvoice && (
            <div className="space-y-3 pt-1">
              {/* Refund Amount + Payout Method (Cash / Advance Wallet ONLY) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isBn ? 'রিফান্ড পরিমাণ (৳) *' : 'Refund Amount (৳) *'}
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    value={amountBDT || ''}
                    onChange={(e) => setAmountBDT(parseFloat(e.target.value) || 0)}
                    className="w-full rounded-xl border border-slate-300 p-2 font-mono font-bold text-right text-sm"
                  />
                  <div className="text-[10px] text-slate-500 mt-0.5 text-right">
                    {isBn ? 'মোট রিফান্ডযোগ্য:' : 'Max refundable:'} {formatBDT(maxRefundableOnInvoice)}
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isBn ? 'ফেরত পাওয়ার মাধ্যম *' : 'Refund Payout Method *'}
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setPayoutMethod('cash')}
                      className={`px-2.5 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                        payoutMethod === 'cash'
                          ? 'bg-[#0DA54F] text-white border-[#0DA54F] shadow-xs'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <Banknote className="w-3.5 h-3.5" />
                      <span>{isBn ? 'Cash' : 'Cash'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPayoutMethod('wallet')}
                      className={`px-2.5 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                        payoutMethod === 'wallet'
                          ? 'bg-purple-600 text-white border-purple-600 shadow-xs'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <Wallet className="w-3.5 h-3.5" />
                      <span>{isBn ? 'Advance Wallet' : 'Advance Wallet'}</span>
                    </button>
                  </div>
                  <div className="text-[10px] text-slate-500 mt-1">
                    {payoutMethod === 'wallet'
                      ? isBn
                        ? 'টাকা রোগীর অ্যাডভান্স ওয়ালেটে জমা হবে।'
                        : 'Credited to patient wallet for future visits.'
                      : isBn
                      ? 'ক্যাশ ড্রয়ার থেকে নগদ টাকা ফেরত দেওয়া হবে।'
                      : 'Paid out in cash from counter drawer.'}
                  </div>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isBn ? 'ভাউচার / রেফারেন্স নং (ঐচ্ছিক)' : 'Voucher / Reference # (Optional)'}
                </label>
                <input
                  type="text"
                  value={transactionRef}
                  onChange={(e) => setTransactionRef(e.target.value)}
                  placeholder={isBn ? 'ঐচ্ছিক ভাউচার নম্বর' : 'Optional voucher or slip number'}
                  className="w-full rounded-xl border border-slate-300 p-2 font-mono"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isBn ? 'রিফান্ডের কারণ *' : 'Mandatory Refund Reason *'}
                </label>
                <textarea
                  rows={2}
                  required
                  minLength={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={
                    refundType === 'product_return'
                      ? isBn
                        ? 'যেমন: পণ্য ক্রয়ের ২ দিনের মধ্যে অক্ষত অবস্থায় ফেরত দিয়েছেন'
                        : 'e.g. Unopened product returned within 3-day window'
                      : isBn
                      ? 'যেমন: ১৫,০০০ টাকার ট্রিটমেন্টের পর সুস্থ হয়েছেন, বাকি ৫,০০০ টাকা রিফান্ড'
                      : 'e.g. Patient recovered after ৳15,000 sessions; refunding unused ৳5,000'
                  }
                  className="w-full rounded-xl border border-slate-300 p-2"
                />
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 font-semibold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
            >
              {isBn ? 'বাতিল' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !activeInvoice || maxRefundableOnInvoice <= 0.01}
              className="px-5 py-2 font-bold text-white bg-purple-600 hover:bg-purple-700 disabled:opacity-50 rounded-xl shadow-xs cursor-pointer transition-colors"
            >
              {isSubmitting
                ? isBn
                  ? 'প্রসেস হচ্ছে...'
                  : 'Processing...'
                : payoutMethod === 'wallet'
                ? isBn
                  ? `Wallet-এ ${formatBDT(amountBDT)} জমা করুন`
                  : `Credit ${formatBDT(amountBDT)} to Wallet`
                : isBn
                ? `${formatBDT(amountBDT)} Cash রিফান্ড দিন`
                : `Refund ${formatBDT(amountBDT)} Cash`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
