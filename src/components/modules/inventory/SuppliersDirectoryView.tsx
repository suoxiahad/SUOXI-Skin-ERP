import React, { useState, useEffect } from 'react';
import {
  Building2,
  Plus,
  Search,
  RefreshCw,
  Phone,
  Mail,
  MapPin,
  CreditCard,
  Truck,
  Edit3,
  Archive,
  RotateCcw,
  FileText,
  X,
  Banknote,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../../context/AppContext.tsx';
import { api } from '../../../api/client.ts';
import type { Supplier, SupplierPayment, PurchaseOrder, PaymentMethod } from '../../../types/index.ts';
import { formatBDT, formatDateDhaka, getDhakaDateOffsetISO } from '../../../utils/format.ts';
import { TableSkeleton } from '../../common/Skeleton.tsx';
import { EmptyState } from '../../common/EmptyState.tsx';

export const SuppliersDirectoryView: React.FC = () => {
  const { addToast, language, navigate, activeBranchId } = useApp();
  const isBn = language === 'bn';

  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [showAddSupplier, setShowAddSupplier] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);

  const emptyForm = {
    name: '',
    contactPerson: '',
    phone: '',
    email: '',
    address: '',
    brandsSupplied: 'Mesoestetic, SkinCeuticals',
    paymentTerms: 'Net 30' as Supplier['paymentTerms'],
    balanceDueBDT: 0,
  };
  const [formData, setFormData] = useState(emptyForm);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Pay Supplier Modal State
  const [payingSupplier, setPayingSupplier] = useState<Supplier | null>(null);
  const [payAmount, setPayAmount] = useState<string>('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('bank_transfer');
  const [payRef, setPayRef] = useState('');
  const [payDate, setPayDate] = useState(() => getDhakaDateOffsetISO(0));
  const [payNotes, setPayNotes] = useState('');
  const [recordExpense, setRecordExpense] = useState(true);
  const [isPaying, setIsPaying] = useState(false);

  // Supplier Ledger History Modal
  const [ledgerSupplier, setLedgerSupplier] = useState<Supplier | null>(null);
  const [ledgerPayments, setLedgerPayments] = useState<SupplierPayment[]>([]);
  const [ledgerPos, setLedgerPos] = useState<PurchaseOrder[]>([]);
  const [isLoadingLedger, setIsLoadingLedger] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [isDeletingId, setIsDeletingId] = useState<string | null>(null);

  const fetchSuppliers = async () => {
    setIsLoading(true);
    try {
      const list = await api.inventory.listSuppliers();
      setSuppliers(list);
    } catch (err: unknown) {
      addToast({
        type: 'error',
        title: isBn ? 'সাপ্লায়ার লোড ব্যর্থ' : 'Failed to load suppliers',
        description: (err as Error).message,
      });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchSuppliers();
  }, []);

  const filteredSuppliers = suppliers.filter((s) => {
    if (!showArchived && s.isActive === false) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        s.name.toLowerCase().includes(q) ||
        s.code.toLowerCase().includes(q) ||
        s.contactPerson.toLowerCase().includes(q) ||
        s.brandsSupplied.some((b) => b.toLowerCase().includes(q))
      );
    }
    return true;
  });

  const startEdit = (sup: Supplier) => {
    setEditingSupplier(sup);
    setShowAddSupplier(true);
    setFormData({
      name: sup.name,
      contactPerson: sup.contactPerson || '',
      phone: sup.phone || '',
      email: sup.email || '',
      address: sup.address || '',
      brandsSupplied: (sup.brandsSupplied || []).join(', '),
      paymentTerms: sup.paymentTerms,
      balanceDueBDT: sup.balanceDueBDT || 0,
    });
  };

  const handleToggleActive = async (sup: Supplier) => {
    const nextActive = sup.isActive === false;
    try {
      const updated = await api.inventory.updateSupplier(sup.id, { isActive: nextActive });
      setSuppliers((prev) => prev.map((s) => (s.id === sup.id ? updated : s)));
      addToast({
        type: 'success',
        title: nextActive ? 'Supplier Restored' : 'Supplier Deactivated',
        description: `${sup.name} status updated.`,
      });
    } catch (err: unknown) {
      addToast({ type: 'error', title: 'Update Failed', description: (err as Error).message });
    }
  };

  const handleDeleteSupplier = async (sup: Supplier) => {
    setIsDeletingId(sup.id);
    try {
      await api.inventory.deleteSupplier(sup.id);
      setSuppliers((prev) => prev.filter((s) => s.id !== sup.id));
      setConfirmDeleteId(null);
      addToast({
        type: 'success',
        title: isBn ? 'সাপ্লায়ার স্থায়ীভাবে মুছে ফেলা হয়েছে' : 'Supplier Permanently Deleted',
        description: `${sup.name} has been removed from the directory.`,
      });
    } catch (err: unknown) {
      setConfirmDeleteId(null);
      addToast({
        type: 'error',
        title: isBn ? 'ডিলিট করা যায়নি' : 'Cannot Delete Supplier',
        description: (err as Error).message,
      });
    } finally {
      setIsDeletingId(null);
    }
  };

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name.trim() || !formData.phone.trim()) {
      addToast({
        type: 'error',
        title: 'Required Fields',
        description: 'Supplier name and phone number are required.',
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const brandsArray = formData.brandsSupplied
        .split(',')
        .map((b) => b.trim())
        .filter(Boolean);

      if (editingSupplier) {
        const updated = await api.inventory.updateSupplier(editingSupplier.id, {
          name: formData.name.trim(),
          contactPerson: formData.contactPerson.trim(),
          phone: formData.phone.trim(),
          email: formData.email.trim(),
          address: formData.address.trim(),
          brandsSupplied: brandsArray,
          paymentTerms: formData.paymentTerms,
        });
        setSuppliers((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
        addToast({
          type: 'success',
          title: isBn ? 'সাপ্লায়ার আপডেট হয়েছে' : 'Supplier Updated',
          description: `${updated.name} changes saved.`,
        });
      } else {
        const created = await api.inventory.createSupplier({
          name: formData.name.trim(),
          contactPerson: formData.contactPerson.trim(),
          phone: formData.phone.trim(),
          email: formData.email.trim(),
          address: formData.address.trim(),
          brandsSupplied: brandsArray,
          paymentTerms: formData.paymentTerms,
          balanceDueBDT: formData.balanceDueBDT,
        });
        setSuppliers([created, ...suppliers]);
        addToast({
          type: 'success',
          title: isBn ? 'সাপ্লায়ার নিবন্ধিত হয়েছে' : 'Supplier Registered',
          description: `${created.name} (${created.code}) saved.`,
        });
      }

      setShowAddSupplier(false);
      setEditingSupplier(null);
      setFormData(emptyForm);
    } catch (err: unknown) {
      addToast({
        type: 'error',
        title: isBn ? 'সংরক্ষণ ব্যর্থ' : 'Save Failed',
        description: (err as Error).message,
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const openPayModal = (sup: Supplier) => {
    setPayingSupplier(sup);
    setPayAmount(sup.balanceDueBDT > 0 ? String(sup.balanceDueBDT) : '');
    setPayMethod('bank_transfer');
    setPayRef('');
    setPayDate(getDhakaDateOffsetISO(0));
    setPayNotes('');
    setRecordExpense(true);
  };

  const handlePaySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingSupplier) return;
    const amt = Number(payAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      addToast({ type: 'error', title: 'Invalid Amount', description: 'Enter a positive payment amount.' });
      return;
    }

    setIsPaying(true);
    try {
      const res = await api.inventory.paySupplier(payingSupplier.id, {
        amountBDT: amt,
        method: payMethod,
        transactionRef: payRef.trim() || undefined,
        paidDate: payDate,
        notes: payNotes.trim() || undefined,
        branchId: activeBranchId && activeBranchId !== 'all' ? activeBranchId : undefined,
        recordExpense,
      });
      setSuppliers((prev) => prev.map((s) => (s.id === res.supplier.id ? res.supplier : s)));
      addToast({
        type: 'success',
        title: isBn ? 'সাপ্লায়ার পেমেন্ট সম্পন্ন' : 'Vendor Payment Recorded',
        description: `${formatBDT(amt)} paid to ${res.supplier.name} (${res.payment.paymentNumber}).`,
      });
      setPayingSupplier(null);
    } catch (err: unknown) {
      addToast({ type: 'error', title: 'Payment Failed', description: (err as Error).message });
    } finally {
      setIsPaying(false);
    }
  };

  const openLedgerModal = async (sup: Supplier) => {
    setLedgerSupplier(sup);
    setIsLoadingLedger(true);
    try {
      const [pmts, pos] = await Promise.all([
        api.inventory.listSupplierPayments(sup.id),
        api.inventory.listPurchases(),
      ]);
      setLedgerPayments(pmts);
      setLedgerPos(pos.filter((p) => p.supplierId === sup.id));
    } catch (err: unknown) {
      addToast({ type: 'error', title: 'Ledger Load Failed', description: (err as Error).message });
    } finally {
      setIsLoadingLedger(false);
    }
  };

  return (
    <div className="w-full space-y-6 animate-in fade-in duration-150">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#0DA54F]" />
            <span className="text-xs font-bold uppercase tracking-wider text-[#0DA54F]">
              {isBn ? 'ভেন্ডর ও ডিস্ট্রিবিউটর ডিরেক্টরি' : 'Suppliers & Vendor Directory'}
            </span>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">
            {isBn ? 'অনুমোদিত এস্থেটিক সাপ্লায়ার্স' : 'Aesthetic Distributors & Suppliers'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {isBn
              ? 'স্কিনকেয়ার প্রোডাক্ট, লেজার কনজুমেবলস ও ডার্মাল ইনজেকশনের অনুমোদিত ডিস্ট্রিবিউটর তালিকা ও লেজার'
              : 'Master listing of pharmaceutical importers, medical device agents, and vendor payable ledgers.'}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={() => navigate('/inventory/purchases')}
            className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Truck className="w-4 h-4 text-slate-600" />
            <span>{isBn ? 'পারচেজ অর্ডার্স' : 'Purchase Orders'}</span>
          </button>
          <button
            onClick={() => {
              if (!showAddSupplier) {
                setEditingSupplier(null);
                setFormData(emptyForm);
              } else {
                setEditingSupplier(null);
              }
              setShowAddSupplier(!showAddSupplier);
            }}
            className="px-3.5 py-2 rounded-xl bg-[#0DA54F] hover:bg-[#0a8740] text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{showAddSupplier ? (isBn ? 'ফর্ম বন্ধ করুন' : 'Close Form') : (isBn ? 'নতুন সাপ্লায়ার যোগ করুন' : 'Add New Supplier')}</span>
          </button>
        </div>
      </div>

      {/* Add / Edit Supplier Inline Form */}
      {showAddSupplier && (
        <div className="bg-white rounded-2xl border border-emerald-300 shadow-md p-6 space-y-4 animate-in slide-in-from-top-2 duration-200">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-emerald-50 text-[#0DA54F] flex items-center justify-center font-bold">
                <Building2 className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-sm">
                  {editingSupplier
                    ? isBn
                      ? `সাপ্লায়ার সম্পাদনা: ${editingSupplier.name}`
                      : `Edit Supplier: ${editingSupplier.name}`
                    : isBn
                    ? 'নতুন সাপ্লায়ার বা ডিস্ট্রিবিউটর নিবন্ধন'
                    : 'Register New Aesthetic Vendor'}
                </h3>
                <span className="text-[11px] text-slate-400">
                  {isBn ? 'ব্র্যান্ড, পেমেন্ট টার্মস ও যোগাযোগের তথ্য দিন' : 'Enter company credentials, contact person, and payment terms'}
                </span>
              </div>
            </div>
            <button
              onClick={() => {
                setShowAddSupplier(false);
                setEditingSupplier(null);
              }}
              className="text-slate-400 hover:text-slate-600 text-xs cursor-pointer"
            >
              ✕
            </button>
          </div>

          <form onSubmit={handleSaveSupplier} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">{isBn ? 'কোম্পানি / এজেন্সির নাম *' : 'Company / Agency Name *'}</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. BioAesthetic Solutions BD Ltd."
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full p-2.5 border border-slate-200 rounded-lg focus:outline-none focus:border-[#0DA54F]"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700">{isBn ? 'দায়িত্বপ্রাপ্ত কর্মকর্তা (Contact Person) *' : 'Contact Person *'}</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Tanvir Ahmed (Key Accounts)"
                  value={formData.contactPerson}
                  onChange={(e) => setFormData({ ...formData, contactPerson: e.target.value })}
                  className="w-full p-2.5 border border-slate-200 rounded-lg focus:outline-none focus:border-[#0DA54F]"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700">{isBn ? 'ফোন নম্বর *' : 'Phone Number *'}</label>
                <input
                  type="text"
                  required
                  placeholder="+880 1711-000000"
                  value={formData.phone}
                  onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                  className="w-full p-2.5 border border-slate-200 rounded-lg"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700">{isBn ? 'ইমেইল এড্রেস' : 'Email Address'}</label>
                <input
                  type="email"
                  placeholder="orders@vendor.com"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  className="w-full p-2.5 border border-slate-200 rounded-lg"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700">{isBn ? 'পেমেন্ট টার্মস' : 'Payment Terms'}</label>
                <select
                  value={formData.paymentTerms}
                  onChange={(e) => setFormData({ ...formData, paymentTerms: e.target.value as any })}
                  className="w-full p-2.5 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="Net 15">Net 15 Days</option>
                  <option value="Net 30">Net 30 Days</option>
                  <option value="Cash on Delivery">Cash on Delivery (COD)</option>
                  <option value="Advance">100% Advance Payment</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700">
                  {editingSupplier
                    ? isBn
                      ? 'বর্তমান বকেয়া (পেমেন্ট বাটন দিয়ে পরিশোধ করুন)'
                      : 'Balance Due (Use Pay button to settle)'
                    : isBn
                    ? 'প্রারম্ভিক বকেয়া (Balance Due BDT)'
                    : 'Opening Balance Due (BDT)'}
                </label>
                <input
                  type="number"
                  min="0"
                  disabled={Boolean(editingSupplier)}
                  value={formData.balanceDueBDT}
                  onChange={(e) => setFormData({ ...formData, balanceDueBDT: parseFloat(e.target.value) || 0 })}
                  className="w-full p-2.5 border border-slate-200 rounded-lg font-mono disabled:bg-slate-100"
                />
              </div>

              <div className="md:col-span-2 space-y-1">
                <label className="font-semibold text-slate-700">
                  {isBn ? 'সরবরাহকৃত ব্র্যান্ডসমূহ (কমা দিয়ে আলাদা করুন)' : 'Supplied Brands (comma-separated)'}
                </label>
                <input
                  type="text"
                  placeholder="e.g. Edge Systems, HydraFacial, LaserTech, Mesoestetic"
                  value={formData.brandsSupplied}
                  onChange={(e) => setFormData({ ...formData, brandsSupplied: e.target.value })}
                  className="w-full p-2.5 border border-slate-200 rounded-lg"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700">{isBn ? 'অফিস ঠিকানা' : 'Office Address'}</label>
                <input
                  type="text"
                  placeholder="e.g. House 14, Road 11, Banani, Dhaka"
                  value={formData.address}
                  onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                  className="w-full p-2.5 border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setShowAddSupplier(false);
                  setEditingSupplier(null);
                }}
                className="px-4 py-2 rounded-xl text-slate-600 hover:bg-slate-100 font-semibold cursor-pointer"
              >
                {isBn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-5 py-2 rounded-xl bg-[#0DA54F] hover:bg-[#0a8740] text-white font-semibold shadow-xs transition-all cursor-pointer disabled:opacity-50"
              >
                {isSubmitting ? 'Saving...' : editingSupplier ? 'Save Changes' : isBn ? 'সাপ্লায়ার সেভ করুন' : 'Register Supplier'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Search & Actions */}
      <div className="bg-white p-4 rounded-xl border border-slate-200/90 shadow-2xs flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder={isBn ? 'কোম্পানি, কোড, ব্যক্তি বা ব্র্যান্ড দিয়ে সার্চ...' : 'Search supplier by company, brand, contact...'}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-[#0DA54F] focus:bg-white"
          />
        </div>

        <div className="flex items-center gap-3">
          <label className="inline-flex items-center gap-1.5 text-slate-600 font-medium cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
              className="rounded border-slate-300 text-[#0DA54F]"
            />
            <span>{isBn ? 'নিষ্ক্রিয় ভেন্ডর দেখুন' : 'Show Inactive'}</span>
          </label>
          <button
            onClick={fetchSuppliers}
            className="p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg cursor-pointer"
            title="Refresh suppliers list"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Suppliers Grid Cards */}
      {isLoading ? (
        <div className="p-4 bg-white rounded-xl border border-slate-200">
          <TableSkeleton cols={4} rows={4} />
        </div>
      ) : filteredSuppliers.length === 0 ? (
        <EmptyState
          title={isBn ? 'কোনো সাপ্লায়ার পাওয়া যায়নি' : 'No Suppliers Found'}
          description={isBn ? 'নতুন ভেন্ডর নিবন্ধন করতে উপরের বাটনে ক্লিক করুন' : 'Click Add New Supplier to register distributor credentials.'}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredSuppliers.map((sup) => {
            const isInactive = sup.isActive === false;
            return (
              <div
                key={sup.id}
                className={`bg-white rounded-xl border shadow-2xs p-5 flex flex-col justify-between transition-all space-y-4 ${
                  isInactive ? 'border-slate-200 opacity-65 bg-slate-50/60' : 'border-slate-200/90 hover:border-emerald-300'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[10px] font-mono font-bold text-slate-400 uppercase">
                        {sup.code}
                      </span>
                      <h3 className="font-bold text-base text-slate-900 mt-0.5">{sup.name}</h3>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {isInactive && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-200 text-slate-700">
                          Inactive
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                        {sup.paymentTerms}
                      </span>
                    </div>
                  </div>

                  {/* Contact Person & Details */}
                  <div className="mt-3 space-y-1.5 text-xs text-slate-600">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-800">{sup.contactPerson}</span>
                    </div>
                    <div className="flex items-center gap-2 text-slate-500">
                      <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>{sup.phone}</span>
                    </div>
                    <div className="flex items-center gap-2 text-slate-500">
                      <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>{sup.email || '—'}</span>
                    </div>
                    <div className="flex items-center gap-2 text-slate-500">
                      <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">{sup.address || '—'}</span>
                    </div>
                  </div>

                  {/* Brands Supplied */}
                  {sup.brandsSupplied && sup.brandsSupplied.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-slate-100 space-y-1">
                      <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                        Supplied Brands:
                      </span>
                      <div className="flex flex-wrap gap-1.5 mt-1">
                        {sup.brandsSupplied.map((b, idx) => (
                          <span
                            key={idx}
                            className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-medium"
                          >
                            {b}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Bottom Financial & Action Bar */}
                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="text-[10px] text-slate-400 uppercase font-semibold">Ledger Payable:</span>
                    <div className={`font-mono font-bold ${sup.balanceDueBDT > 0 ? 'text-rose-700' : 'text-slate-900'}`}>
                      {formatBDT(sup.balanceDueBDT)}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      onClick={() => openLedgerModal(sup)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-[11px] flex items-center gap-1 cursor-pointer"
                    >
                      <FileText className="w-3 h-3" />
                      <span>Ledger</span>
                    </button>
                    <button
                      onClick={() => openPayModal(sup)}
                      className="px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 font-semibold text-[11px] flex items-center gap-1 cursor-pointer"
                    >
                      <Banknote className="w-3 h-3" />
                      <span>Pay</span>
                    </button>
                    <button
                      onClick={() => startEdit(sup)}
                      className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                      title="Edit Supplier"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => handleToggleActive(sup)}
                      className={`p-1.5 rounded-lg cursor-pointer ${
                        isInactive
                          ? 'bg-emerald-50 hover:bg-emerald-100 text-[#0DA54F]'
                          : 'bg-amber-50 hover:bg-amber-100 text-amber-700'
                      }`}
                      title={isInactive ? 'Restore Supplier' : 'Deactivate / Archive Supplier'}
                    >
                      {isInactive ? <RotateCcw className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                    </button>
                    {confirmDeleteId === sup.id ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={isDeletingId === sup.id}
                          onClick={() => handleDeleteSupplier(sup)}
                          className="px-2 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold cursor-pointer disabled:opacity-50"
                        >
                          {isDeletingId === sup.id ? '...' : isBn ? 'মুছুন' : 'Delete'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-1.5 py-1 rounded-md bg-slate-100 text-slate-600 text-[10px] font-semibold cursor-pointer"
                        >
                          {isBn ? 'না' : 'Cancel'}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(sup.id)}
                        className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer"
                        title={isBn ? 'স্থায়ীভাবে মুছুন' : 'Permanently Delete Supplier'}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      onClick={() => navigate('/inventory/purchases')}
                      className="px-3 py-1.5 rounded-lg bg-[#0DA54F] hover:bg-[#0a8740] text-white font-semibold text-xs shadow-2xs flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Truck className="w-3.5 h-3.5" />
                      <span>{isBn ? 'অর্ডার তৈরি' : 'Issue PO'}</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pay Supplier Modal */}
      {payingSupplier && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-md w-full border border-slate-200 shadow-xl overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-[#0DA54F]" />
                <div>
                  <h3 className="font-bold text-sm text-slate-900">Record Supplier Payment</h3>
                  <p className="text-[11px] text-slate-500">
                    {payingSupplier.name} • Due: <strong className="font-mono text-rose-700">{formatBDT(payingSupplier.balanceDueBDT)}</strong>
                  </p>
                </div>
              </div>
              <button onClick={() => setPayingSupplier(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handlePaySubmit} className="p-5 space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700">Payment Amount (BDT) *</label>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    className="w-full p-2 border border-slate-200 rounded-lg font-mono font-bold"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700">Payment Method *</label>
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="bank_transfer">Bank Transfer / EFT</option>
                    <option value="cash">Cash</option>
                    <option value="bkash">bKash</option>
                    <option value="nagad">Nagad</option>
                    <option value="card">Corporate Card</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700">Payment Date *</label>
                  <input
                    type="date"
                    required
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full p-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-slate-700">Reference / TrxID</label>
                  <input
                    type="text"
                    placeholder="e.g. EFT-90412"
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value)}
                    className="w-full p-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700">Notes</label>
                <input
                  type="text"
                  placeholder="Optional settlement remarks"
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  className="w-full p-2 border border-slate-200 rounded-lg"
                />
              </div>

              <label className="flex items-center gap-2 p-2.5 rounded-lg bg-emerald-50/70 border border-emerald-200 text-emerald-900 font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={recordExpense}
                  onChange={(e) => setRecordExpense(e.target.checked)}
                  className="rounded border-emerald-400 text-[#0DA54F]"
                />
                <span>Also record in Clinic Expenses ledger (Cash / Bank Outflow)</span>
              </label>

              <div className="pt-2 border-t border-slate-100 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPayingSupplier(null)}
                  className="px-4 py-2 rounded-xl text-slate-600 hover:bg-slate-100 font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPaying}
                  className="px-5 py-2 rounded-xl bg-[#0DA54F] hover:bg-[#0a8740] text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  {isPaying ? 'Recording...' : 'Confirm Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Supplier Ledger & History Modal */}
      {ledgerSupplier && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-2xl w-full border border-slate-200 shadow-xl overflow-hidden max-h-[88vh] flex flex-col">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="font-bold text-sm text-slate-900">Vendor Ledger — {ledgerSupplier.name}</h3>
                <p className="text-[11px] text-slate-500">
                  {ledgerSupplier.code} • Outstanding Balance:{' '}
                  <strong className="font-mono text-rose-700">{formatBDT(ledgerSupplier.balanceDueBDT)}</strong>
                </p>
              </div>
              <button onClick={() => setLedgerSupplier(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 text-xs">
              {isLoadingLedger ? (
                <TableSkeleton cols={4} rows={4} />
              ) : (
                <>
                  <div className="space-y-2">
                    <h4 className="font-bold text-slate-800 uppercase tracking-wider text-[11px]">
                      Purchase Orders ({ledgerPos.length})
                    </h4>
                    {ledgerPos.length === 0 ? (
                      <p className="text-slate-400 italic">No purchase orders recorded for this vendor.</p>
                    ) : (
                      <div className="border border-slate-200 rounded-xl overflow-hidden">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase font-semibold">
                            <tr>
                              <th className="py-2 px-3">Invoice / PO</th>
                              <th className="py-2 px-3">Date</th>
                              <th className="py-2 px-3 text-right">Total</th>
                              <th className="py-2 px-3 text-right">Paid</th>
                              <th className="py-2 px-3 text-right">Due</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {ledgerPos.map((po) => (
                              <tr key={po.id}>
                                <td className="py-2 px-3 font-mono font-bold text-slate-800">
                                  {po.invoiceNo || po.poNumber}
                                </td>
                                <td className="py-2 px-3 text-slate-600">{formatDateDhaka(po.orderDate)}</td>
                                <td className="py-2 px-3 text-right font-mono">{formatBDT(po.totalBDT)}</td>
                                <td className="py-2 px-3 text-right font-mono text-emerald-700">
                                  {formatBDT(po.paidBDT || 0)}
                                </td>
                                <td className="py-2 px-3 text-right font-mono font-bold text-rose-700">
                                  {formatBDT(po.dueBDT ?? Math.max(0, po.totalBDT - (po.paidBDT || 0)))}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <h4 className="font-bold text-slate-800 uppercase tracking-wider text-[11px]">
                      Payment Settlements ({ledgerPayments.length})
                    </h4>
                    {ledgerPayments.length === 0 ? (
                      <p className="text-slate-400 italic">No supplier payments logged yet.</p>
                    ) : (
                      <div className="border border-slate-200 rounded-xl overflow-hidden">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase font-semibold">
                            <tr>
                              <th className="py-2 px-3">Receipt #</th>
                              <th className="py-2 px-3">Date</th>
                              <th className="py-2 px-3">Method & Ref</th>
                              <th className="py-2 px-3 text-right">Amount</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {ledgerPayments.map((pmt) => (
                              <tr key={pmt.id}>
                                <td className="py-2 px-3 font-mono font-bold text-slate-800">{pmt.paymentNumber}</td>
                                <td className="py-2 px-3 text-slate-600">{formatDateDhaka(pmt.paidDate)}</td>
                                <td className="py-2 px-3 text-slate-600 uppercase">
                                  {pmt.method} {pmt.transactionRef ? `• ${pmt.transactionRef}` : ''}
                                </td>
                                <td className="py-2 px-3 text-right font-mono font-bold text-emerald-700">
                                  {formatBDT(pmt.amountBDT)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
