import React, { useState, useEffect, useMemo } from 'react';
import {
  CreditCard,
  Search,
  Plus,
  Trash2,
  Printer,
  Receipt,
  User,
  CheckCircle,
  AlertCircle,
  Sparkles,
  ShoppingBag,
  DollarSign,
  Smartphone,
  ShieldCheck,
  Package,
  Layers,
  ArrowRight,
  Clock,
  X,
  FileText,
  BadgePercent,
  Check,
  Minus,
  Percent,
  Users,
  Tag,
  RefreshCw,
} from 'lucide-react';
import { useApp } from '../../../context/AppContext.tsx';
import { api } from '../../../api/client.ts';
import type { Patient, Invoice, PaymentMethod } from '../../../types/index.ts';
import type { CommissionRuleDto, ReferrerDto } from '@suoxi/shared-types';
import { formatBDT } from '../../../utils/format.ts';
import { A4InvoiceModal } from './A4InvoiceModal.tsx';
import { canApproveUnlimitedDiscount } from '../../../utils/rbac.ts';

interface CartItem {
  id: string;
  type: 'procedure' | 'package' | 'product';
  name: string;
  nameBn?: string;
  category: string;
  price: number;
  quantity: number;
  totalSessions?: number;
  maxStock?: number;
}

interface ProcedureCatalogItem {
  id: string;
  code: string;
  name: string;
  nameBn?: string;
  category: string;
  price: number;
}

interface PackageCatalogItem {
  id: string;
  code: string;
  name: string;
  nameBn?: string;
  category: string;
  totalSessions: number;
  price: number;
}

interface ProductCatalogItem {
  id: string;
  name: string;
  brand?: string;
  category: string;
  barcode?: string;
  sku?: string;
  itemCode?: string;
  price: number;
  currentStock: number;
  unit: string;
  status: string;
  expiryDate?: string;
  isExpired?: boolean;
}

export const POSBillingCounterView: React.FC = () => {
  const { language, addToast, currentUser, navigate, branches, activeBranchId } = useApp();
  const isBn = language === 'bn';

  const [patients, setPatients] = useState<Patient[]>([]);
  const [selectedPatient, setSelectedPatient] = useState<Patient | null>(null);
  const [patientSearch, setPatientSearch] = useState('');
  const [isLoadingPatients, setIsLoadingPatients] = useState(false);

  // Referral Attribution State
  const [referrers, setReferrers] = useState<ReferrerDto[]>([]);
  const [commissionRules, setCommissionRules] = useState<CommissionRuleDto[]>([]);
  const [selectedReferrerId, setSelectedReferrerId] = useState<string>('');
  const [isLoadingReferrers, setIsLoadingReferrers] = useState(false);

  // Cart state
  const [cart, setCart] = useState<CartItem[]>([]);
  const [catalogTab, setCatalogTab] = useState<'procedures' | 'packages' | 'products'>('procedures');
  const [discountAmount, setDiscountAmount] = useState<number>(0);
  const [vatPercent, setVatPercent] = useState<number>(0); // 0% standard for medical services

  // Split payment state
  const [cashAmount, setCashAmount] = useState<number>(0);
  const [cardAmount, setCardAmount] = useState<number>(0);
  const [cardRef, setCardRef] = useState<string>('');
  const [bkashAmount, setBkashAmount] = useState<number>(0);
  const [bkashRef, setBkashRef] = useState<string>('');
  const [nagadAmount, setNagadAmount] = useState<number>(0);
  const [nagadRef, setNagadRef] = useState<string>('');

  const [isProcessing, setIsProcessing] = useState(false);
  const [isPullingRx, setIsPullingRx] = useState(false);
  const [completedInvoice, setCompletedInvoice] = useState<Invoice | null>(null);
  const [receiptModalType, setReceiptModalType] = useState<'thermal' | 'a4' | null>(null);

  // Live Real-Time Catalogs (Fetched from DB / Backend)
  const [procedureCatalog, setProcedureCatalog] = useState<ProcedureCatalogItem[]>([]);
  const [packageCatalog, setPackageCatalog] = useState<PackageCatalogItem[]>([]);
  const [productCatalog, setProductCatalog] = useState<ProductCatalogItem[]>([]);
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(true);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [maxDiscountPct, setMaxDiscountPct] = useState<number>(5);

  const loadLiveCatalogs = async () => {
    setIsLoadingCatalog(true);
    try {
      const [treatmentsRes, masterPackagesRes, inventoryRes] = await Promise.all([
        api.catalog.listTreatments({ activeOnly: true }).catch(() => []),
        api.packages.listMaster().catch(() => []),
        api.inventory.list({ branchId: activeBranchId || undefined }).catch(() => []),
      ]);

      setProcedureCatalog(
        (treatmentsRes || [])
          .filter((t) => t.isActive !== false)
          .map((t) => ({
            id: t.id,
            code: t.code,
            name: t.name,
            nameBn: t.nameBn,
            category: t.categoryName || 'Clinical Procedure',
            price: Number(t.basePriceBDT || 0),
          }))
      );

      setPackageCatalog(
        (masterPackagesRes || [])
          .filter((pkg) => pkg.isActive !== false)
          .map((pkg) => ({
            id: pkg.id,
            code: pkg.code,
            name: pkg.name,
            nameBn: pkg.nameBn,
            category: pkg.serviceCategory || 'Packages',
            totalSessions: Number(pkg.totalSessions || 4),
            price: Number(pkg.packagePriceBDT || 0),
          }))
      );

      const todayDhaka = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
      setProductCatalog(
        (inventoryRes || [])
          .filter(
            (item) =>
              item.isActive !== false &&
              item.productType !== 'consumable' &&
              Number(item.sellingPriceBDT || 0) > 0
          )
          .map((item) => {
            const isExpired =
              item.status === 'expired' || (Boolean(item.expiryDate) && item.expiryDate < todayDhaka);
            return {
              id: item.id,
              name: item.name,
              brand: item.brand,
              category: item.category,
              barcode: item.barcode,
              sku: item.sku,
              itemCode: item.itemCode,
              price: Number(item.sellingPriceBDT || 0),
              currentStock: Number(item.currentStock || 0),
              unit: item.unit || 'units',
              status: item.status,
              expiryDate: item.expiryDate,
              isExpired,
            };
          })
      );
    } finally {
      setIsLoadingCatalog(false);
    }
  };

  useEffect(() => {
    loadLiveCatalogs();
  }, [activeBranchId]);

  // Fetch patients
  useEffect(() => {
    let isMounted = true;
    setIsLoadingPatients(true);
    api.patients
      .list()
      .then((data) => {
        if (isMounted) {
          setPatients(data || []);
        }
      })
      .finally(() => {
        if (isMounted) setIsLoadingPatients(false);
      });

    return () => {
      isMounted = false;
    };
  }, []);

  // Fetch active referrers & live commission rules
  useEffect(() => {
    let isMounted = true;
    setIsLoadingReferrers(true);
    Promise.all([
      api.referrals.list({ limit: 50, status: 'active' }).catch(() => ({ data: [] as ReferrerDto[] })),
      api.commissions.listRules({ isActive: true }).catch(() => [] as CommissionRuleDto[]),
      api.settings.getPolicySummary().catch(() => null),
    ])
      .then(([refRes, rules, policy]) => {
        if (!isMounted) return;
        setReferrers(refRes.data || []);
        setCommissionRules(rules || []);
        if (policy && typeof policy.maxDiscountPercentWithoutApproval === 'number') {
          setMaxDiscountPct(policy.maxDiscountPercentWithoutApproval);
        }
      })
      .finally(() => {
        if (isMounted) setIsLoadingReferrers(false);
      });

    return () => {
      isMounted = false;
    };
  }, []);

  // Filter patients strictly by search query (only when user enters a phone number or query)
  const filteredPatients = useMemo(() => {
    const q = patientSearch.toLowerCase().trim();
    if (!q) return [];
    return patients.filter(
      (p) =>
        p.phone.includes(q) ||
        p.name.toLowerCase().includes(q) ||
        (p.patientIdCode && p.patientIdCode.toLowerCase().includes(q))
    ).slice(0, 8);
  }, [patients, patientSearch]);

  const selectedReferrer = useMemo(() => {
    return referrers.find((r) => r.id === selectedReferrerId) || null;
  }, [referrers, selectedReferrerId]);

  const filteredProcedures = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    if (!q) return procedureCatalog;
    return procedureCatalog.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q)
    );
  }, [procedureCatalog, catalogSearch]);

  const filteredPackages = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    if (!q) return packageCatalog;
    return packageCatalog.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q)
    );
  }, [packageCatalog, catalogSearch]);

  const filteredProducts = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    if (!q) return productCatalog;
    return productCatalog.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (p.brand && p.brand.toLowerCase().includes(q)) ||
        (p.barcode && p.barcode.toLowerCase().includes(q)) ||
        (p.sku && p.sku.toLowerCase().includes(q)) ||
        (p.itemCode && p.itemCode.toLowerCase().includes(q))
    );
  }, [productCatalog, catalogSearch]);

  // Cart operations
  const addToCart = (
    item: {
      id: string;
      name: string;
      nameBn?: string;
      category: string;
      price: number;
      totalSessions?: number;
      currentStock?: number;
      isExpired?: boolean;
      expiryDate?: string;
    },
    type: 'procedure' | 'package' | 'product'
  ) => {
    if (type === 'product' && item.isExpired) {
      addToast({
        type: 'error',
        title: isBn ? 'মেয়াদোত্তীর্ণ পণ্য' : 'Expired Product Blocked',
        description: `${item.name} expired on ${item.expiryDate || 'record'} and cannot be sold.`,
      });
      return;
    }
    if (type === 'product' && typeof item.currentStock === 'number') {
      if (item.currentStock <= 0) {
        addToast({
          type: 'warning',
          title: isBn ? 'স্টক নেই' : 'Out of Stock',
          description: `${item.name} currently has 0 available stock in this branch.`,
        });
        return;
      }
    }

    setCart((prev) => {
      const existing = prev.find((i) => i.id === item.id);
      if (existing) {
        if (type === 'product' && typeof item.currentStock === 'number' && existing.quantity >= item.currentStock) {
          addToast({
            type: 'warning',
            title: isBn ? 'স্টক সীমা পূর্ণ' : 'Stock Limit Reached',
            description: `Only ${item.currentStock} unit(s) of ${item.name} available.`,
          });
          return prev;
        }
        return prev.map((i) => (i.id === item.id ? { ...i, quantity: i.quantity + 1 } : i));
      }
      return [
        ...prev,
        {
          id: item.id,
          type,
          name: item.name,
          nameBn: item.nameBn,
          category: item.category,
          price: item.price,
          quantity: 1,
          totalSessions: item.totalSessions,
          maxStock: item.currentStock,
        },
      ];
    });
  };

  const updateQuantity = (id: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((i) => {
          if (i.id === id) {
            const newQ = i.quantity + delta;
            if (delta > 0 && i.type === 'product' && typeof i.maxStock === 'number' && newQ > i.maxStock) {
              return i;
            }
            return newQ > 0 ? { ...i, quantity: newQ } : null;
          }
          return i;
        })
        .filter(Boolean) as CartItem[]
    );
  };

  const removeFromCart = (id: string) => {
    setCart((prev) => prev.filter((i) => i.id !== id));
  };

  // Financial calculations
  const subtotal = useMemo(() => {
    return cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  }, [cart]);

  const vatAmount = useMemo(() => {
    const afterDiscount = Math.max(0, subtotal - discountAmount);
    return (afterDiscount * vatPercent) / 100;
  }, [subtotal, discountAmount, vatPercent]);

  const netPayable = useMemo(() => {
    return Math.max(0, subtotal - discountAmount + vatAmount);
  }, [subtotal, discountAmount, vatAmount]);

  const discountPercent = useMemo(() => {
    if (subtotal <= 0 || discountAmount <= 0) return 0;
    return Number(((discountAmount / subtotal) * 100).toFixed(2));
  }, [subtotal, discountAmount]);

  const isDiscountApprover = useMemo(() => {
    return canApproveUnlimitedDiscount(currentUser);
  }, [currentUser]);

  const exceedsDiscountLimit = !isDiscountApprover && discountPercent > maxDiscountPct;

  const totalTendered = useMemo(() => {
    return (Number(cashAmount) || 0) + (Number(cardAmount) || 0) + (Number(bkashAmount) || 0) + (Number(nagadAmount) || 0);
  }, [cashAmount, cardAmount, bkashAmount, nagadAmount]);

  const remainingDue = useMemo(() => {
    return Math.max(0, netPayable - totalTendered);
  }, [netPayable, totalTendered]);

  const changeDue = useMemo(() => {
    return Math.max(0, totalTendered - netPayable);
  }, [netPayable, totalTendered]);

  const estimatedCommission = useMemo(() => {
    if (!selectedReferrer || netPayable <= 0) return 0;
    const rule =
      commissionRules.find((r) => r.isActive && r.referrerType === selectedReferrer.referrerType) ||
      commissionRules.find((r) => r.isActive && r.referrerType === 'all');
    if (!rule) return 0;
    if (rule.minBaseAmount && netPayable < rule.minBaseAmount) return 0;
    let raw =
      rule.calculationType === 'fixed'
        ? Number(rule.rateValue || 0)
        : Math.round((netPayable * Number(rule.rateValue || 0)) / 100);
    if (rule.maxCommissionAmount && raw > rule.maxCommissionAmount) {
      raw = rule.maxCommissionAmount;
    }
    return Math.max(0, raw);
  }, [selectedReferrer, netPayable, commissionRules]);

  // Quick fill payment (never invent fake Auth/TrxID strings)
  const handleQuickPayFull = (method: 'cash' | 'card' | 'bkash' | 'nagad') => {
    setCashAmount(0);
    setCardAmount(0);
    setBkashAmount(0);
    setNagadAmount(0);

    if (method === 'cash') setCashAmount(netPayable);
    if (method === 'card') setCardAmount(netPayable);
    if (method === 'bkash') setBkashAmount(netPayable);
    if (method === 'nagad') setNagadAmount(netPayable);
  };

  // Pull doctor's real prescribed cart from patient's latest prescription
  const handlePullDoctorPrescription = async () => {
    if (!selectedPatient) return;
    setIsPullingRx(true);
    try {
      const profile = await api.patients.getById(selectedPatient.id);
      const rxs = [...(profile.prescriptions || [])].sort((a, b) =>
        (b.createdAt || '').localeCompare(a.createdAt || '')
      );
      const latestRx = rxs[0];

      if (!latestRx) {
        addToast({
          type: 'info',
          title: isBn ? 'কোনো প্রেসক্রিপশন পাওয়া যায়নি' : 'No Doctor Prescription Found',
          description: isBn
            ? 'এই পেশেন্টের কোনো সংরক্ষিত প্রেসক্রিপশন পাওয়া যায়নি।'
            : 'No saved clinical prescription exists yet for this patient.',
        });
        return;
      }

      const matchedCart: CartItem[] = [];
      const seenIds = new Set<string>();

      for (const procName of latestRx.recommendedProcedures || []) {
        const needle = procName.trim().toLowerCase();
        if (!needle) continue;
        const match = procedureCatalog.find(
          (p) =>
            p.name.toLowerCase() === needle ||
            p.name.toLowerCase().includes(needle) ||
            needle.includes(p.name.toLowerCase())
        );
        if (match && !seenIds.has(match.id)) {
          seenIds.add(match.id);
          matchedCart.push({
            id: match.id,
            type: 'procedure',
            name: match.name,
            nameBn: match.nameBn,
            category: match.category,
            price: match.price,
            quantity: 1,
          });
        }
      }

      for (const med of latestRx.medicines || []) {
        const needle = (med.name || '').trim().toLowerCase();
        if (!needle) continue;
        const match = productCatalog.find(
          (p) =>
            p.currentStock > 0 &&
            (p.name.toLowerCase() === needle ||
              p.name.toLowerCase().includes(needle) ||
              needle.includes(p.name.toLowerCase()))
        );
        if (match && !seenIds.has(match.id)) {
          seenIds.add(match.id);
          matchedCart.push({
            id: match.id,
            type: 'product',
            name: match.name,
            category: match.category,
            price: match.price,
            quantity: 1,
            maxStock: match.currentStock,
          });
        }
      }

      if (matchedCart.length === 0) {
        addToast({
          type: 'info',
          title: isBn ? 'ক্যাটালগে ম্যাচ পাওয়া যায়নি' : 'No Matching Catalog Items',
          description: isBn
            ? 'সর্বশেষ আরএক্স-এর আইটেমগুলোর সাথে ক্লিনিক ক্যাটালগের মিল পাওয়া যায়নি; অনুগ্রহ করে ক্যাটালগ থেকে নির্বাচন করুন।'
            : 'Latest Rx items do not match active billable procedures/products. Please select items from the catalog.',
        });
        return;
      }

      setCart(matchedCart);
      addToast({
        type: 'success',
        title: isBn ? 'ডাক্তারের আরএক্স কার্টে লোড হয়েছে' : 'Doctor Prescribed Items Loaded',
        description: isBn
          ? `${latestRx.doctorName || 'ডাক্তার'} কর্তৃক প্রস্তাবিত ${matchedCart.length}টি আইটেম বিলিং কার্টে যুক্ত হয়েছে।`
          : `Loaded ${matchedCart.length} item(s) from ${latestRx.doctorName || 'Doctor'}'s latest Rx.`,
      });
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Failed to load prescription',
        description: err?.message || 'Could not retrieve patient prescription.',
      });
    } finally {
      setIsPullingRx(false);
    }
  };

  // Complete checkout & process payments
  const handleCompleteCheckout = async () => {
    if (!selectedPatient) {
      addToast({ type: 'warning', title: 'Select Patient', description: 'Please select a patient for this invoice.' });
      return;
    }
    if (cart.length === 0) {
      addToast({ type: 'warning', title: 'Empty Cart', description: 'Please add at least one procedure or product.' });
      return;
    }
    if (exceedsDiscountLimit) {
      addToast({
        type: 'error',
        title: isBn ? 'ডিসকাউন্ট অনুমোদন প্রয়োজন' : 'Discount Approval Required',
        description: `Discount (${discountPercent.toFixed(1)}%) exceeds your ${maxDiscountPct}% self-approval limit. Ask an Admin Manager to approve.`,
      });
      return;
    }

    try {
      setIsProcessing(true);

      // 1. Create Invoice (includes itemType & inventoryItemId for atomic retail stock deduction)
      const invoicePayload = {
        patientId: selectedPatient.id,
        branchId: activeBranchId || selectedPatient.branchId || undefined,
        items: cart.map((i) => ({
          description: i.name,
          itemType: i.type,
          inventoryItemId: i.type === 'product' ? i.id : undefined,
          quantity: i.quantity,
          unitPriceBDT: i.price,
        })),
        discountBDT: discountAmount,
        vatPercent: vatPercent,
      };

      const newInv = await api.invoices.create(invoicePayload);

      // 2. Record individual split payments if tendered
      let updatedInv = newInv;

      if (cashAmount > 0) {
        const res = await api.invoices.recordPayment(newInv.id, {
          amountBDT: Math.min(cashAmount, netPayable),
          method: 'cash',
          transactionRef: 'CASH-COUNTER-POS',
        });
        updatedInv = res.invoice;
      }

      if (cardAmount > 0) {
        const res = await api.invoices.recordPayment(newInv.id, {
          amountBDT: cardAmount,
          method: 'card',
          transactionRef: cardRef.trim() || undefined,
        });
        updatedInv = res.invoice;
      }

      if (bkashAmount > 0) {
        const res = await api.invoices.recordPayment(newInv.id, {
          amountBDT: bkashAmount,
          method: 'bkash',
          transactionRef: bkashRef.trim() || undefined,
        });
        updatedInv = res.invoice;
      }

      if (nagadAmount > 0) {
        const res = await api.invoices.recordPayment(newInv.id, {
          amountBDT: nagadAmount,
          method: 'nagad',
          transactionRef: nagadRef.trim() || undefined,
        });
        updatedInv = res.invoice;
      }

      setCompletedInvoice(updatedInv);
      setReceiptModalType('thermal');

      // Attribute Referral if selected
      if (selectedReferrerId && selectedPatient) {
        try {
          await api.referrals.assignPatientReferrer(selectedPatient.id, {
            referrerId: selectedReferrerId,
            attributionReason: `POS Billing Checkout Invoice #${updatedInv.invoiceNumber}`,
          });
          await api.commissions.processOutbox();
          addToast({
            type: 'info',
            title: isBn ? 'রেফারাল কমিশন অ্যাক্রুড' : 'Commission Accrued',
            description: isBn
              ? `${selectedReferrer?.fullName} (${selectedReferrer?.referrerCode}) এর জন্য কমিশন যুক্ত হয়েছে।`
              : `Commission auto-accrued for ${selectedReferrer?.fullName} (${selectedReferrer?.referrerCode}).`,
          });
        } catch (refErr) {
          console.warn('Referral attribution recording notice:', refErr);
        }
      }

      // Auto-register package balance if cart included packages
      for (const item of cart) {
        if (item.type === 'package') {
          let totalSessions = item.totalSessions || 4;
          if (!item.totalSessions) {
            const match = item.name.match(/(\d+)\s*Session/i);
            if (match) {
              totalSessions = parseInt(match[1], 10);
            }
          }
          try {
            await api.packages.assignToPatient({
              patientId: selectedPatient.id,
              patientName: selectedPatient.name,
              packageName: item.name,
              serviceCategory: item.category || 'Packages',
              totalSessions: totalSessions * item.quantity,
              priceBDT: item.price * item.quantity,
              invoiceId: newInv.id,
            });
          } catch (pkgErr) {
            console.warn('Package auto-assignment note:', pkgErr);
          }
        }
      }

      // Reset cart and tender & refresh live stock counts
      setCart([]);
      setSelectedReferrerId('');
      setCashAmount(0);
      setCardAmount(0);
      setBkashAmount(0);
      setNagadAmount(0);
      setDiscountAmount(0);
      void loadLiveCatalogs();

      addToast({
        type: 'success',
        title: isBn ? 'বিলিং ও পেমেন্ট সম্পন্ন!' : 'Billing & Payment Completed!',
        description: `Invoice #${updatedInv.invoiceNumber} recorded. Total Paid: ${formatBDT(updatedInv.paidAmountBDT)}`,
      });
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Checkout Failed',
        description: err.message || 'Server error while creating invoice.',
      });
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      {/* Top Header Card */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#0DA54F] to-[#0a8740] flex items-center justify-center text-white shadow-sm shrink-0">
            <CreditCard className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">
              {isBn ? 'পিওএস বিলিং কাউন্টার ও ক্যাশিয়ার ডেস্ক' : 'POS Billing Counter & Cashier Desk'}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => navigate('/billing/closing')}
            className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Clock className="w-3.5 h-3.5 text-slate-600" />
            <span>{isBn ? 'ডেইলি ক্লোজিং' : 'Daily Shift Closing'}</span>
          </button>

          <button
            onClick={() => navigate('/billing/invoices')}
            className="px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-[#0DA54F] border border-emerald-200 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>{isBn ? 'সকল ইনভয়েস' : 'All Invoices'}</span>
          </button>
        </div>
      </div>

      {/* Main Grid: Left Catalog & Patient, Right Cart & Tender */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Column: Patient Picker & Catalog (7 cols) */}
        <div className="lg:col-span-7 space-y-4">
          {/* Patient Selection Card */}
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                <User className="w-4 h-4 text-[#0DA54F]" />
                <span>{isBn ? 'বিলিং রোগী নির্বাচন' : 'Customer / Patient Selection'}</span>
              </span>

              {selectedPatient && (
                <button
                  onClick={handlePullDoctorPrescription}
                  disabled={isPullingRx}
                  className="text-[11px] font-bold text-[#0DA54F] hover:text-[#0a853f] bg-emerald-50 hover:bg-emerald-100 px-2.5 py-1 rounded-lg border border-emerald-200 transition-colors flex items-center gap-1 cursor-pointer disabled:opacity-60"
                >
                  <Sparkles className="w-3 h-3 text-[#0DA54F]" />
                  <span>
                    {isPullingRx
                      ? isBn
                        ? 'লোড হচ্ছে...'
                        : 'Loading Rx...'
                      : isBn
                      ? 'ডাক্তারের আরএক্স থেকে কার্টে আনুন'
                      : 'Pull Prescribed Rx Cart'}
                  </span>
                </button>
              )}
            </div>

            {/* Selected Patient Card */}
            {selectedPatient ? (
              <div className="p-3.5 bg-emerald-50/70 rounded-xl border border-emerald-200 flex items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-full bg-[#0DA54F] text-white flex items-center justify-center font-bold text-sm shrink-0 shadow-2xs">
                    {selectedPatient.name.charAt(0).toUpperCase()}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900 text-sm">{selectedPatient.name}</span>
                      <span className="px-2 py-0.5 rounded-full bg-white text-emerald-800 font-mono text-[10px] font-bold border border-emerald-200">
                        {selectedPatient.patientIdCode || selectedPatient.id}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-slate-600 text-xs mt-1">
                      <span className="flex items-center gap-1 font-semibold text-slate-800">
                        <Smartphone className="w-3.5 h-3.5 text-[#0DA54F]" />
                        <span>{selectedPatient.phone}</span>
                      </span>
                      <span>•</span>
                      <span className="capitalize">{selectedPatient.gender || 'Female'}</span>
                      {selectedPatient.age && <span>• {selectedPatient.age} yrs</span>}
                      <span>•</span>
                      <span className="text-slate-500 text-[11px]">
                        {branches.find((b) => b.id === (selectedPatient.branchId || activeBranchId))?.name ||
                          currentUser?.branchName ||
                          'Clinic Branch'}
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setSelectedPatient(null);
                    setPatientSearch('');
                  }}
                  className="px-2.5 py-1.5 text-xs text-slate-500 hover:text-rose-600 bg-white hover:bg-rose-50 border border-slate-200 hover:border-rose-200 rounded-lg transition-colors cursor-pointer flex items-center gap-1 font-medium"
                  title="Change patient"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>{isBn ? 'পরিবর্তন' : 'Change'}</span>
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={patientSearch}
                    onChange={(e) => setPatientSearch(e.target.value)}
                    placeholder={
                      isBn
                        ? 'মোবাইল নম্বর (+8801...) দিয়ে পেশেন্ট খুঁজুন...'
                        : 'Search patient by mobile number (+8801...), name, or SX ID...'
                    }
                    className="w-full pl-9 pr-8 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 focus:bg-white focus:ring-2 focus:ring-[#0DA54F]/20 focus:border-[#0DA54F] transition-all"
                    autoFocus
                  />
                  {patientSearch && (
                    <button
                      type="button"
                      onClick={() => setPatientSearch('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Search Results Dropdown/List */}
                {patientSearch.trim().length > 0 ? (
                  <div className="space-y-1.5 max-h-56 overflow-y-auto pt-1">
                    {filteredPatients.length > 0 ? (
                      filteredPatients.map((pt) => (
                        <div
                          key={pt.id}
                          onClick={() => {
                            setSelectedPatient(pt);
                            setPatientSearch('');
                          }}
                          className="p-2.5 bg-slate-50 hover:bg-emerald-50/80 border border-slate-200 hover:border-emerald-300 rounded-lg flex items-center justify-between cursor-pointer transition-colors group"
                        >
                          <div className="flex items-center gap-2.5">
                            <div className="w-7 h-7 rounded-full bg-emerald-100 group-hover:bg-[#0DA54F] text-[#0DA54F] group-hover:text-white flex items-center justify-center font-bold text-xs shrink-0 transition-colors">
                              {pt.name.charAt(0).toUpperCase()}
                            </div>
                            <div>
                              <p className="font-semibold text-xs text-slate-900 group-hover:text-emerald-950">
                                {pt.name}
                              </p>
                              <div className="text-[11px] text-slate-600 flex items-center gap-1.5 font-mono">
                                <span className="font-semibold text-emerald-700 flex items-center gap-0.5">
                                  <Smartphone className="w-3 h-3 text-emerald-600" />
                                  {pt.phone}
                                </span>
                                <span>•</span>
                                <span>{pt.patientIdCode || pt.id}</span>
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            className="text-[11px] font-bold text-[#0DA54F] group-hover:bg-[#0DA54F] group-hover:text-white px-2.5 py-1 bg-white rounded-md border border-emerald-200 transition-colors"
                          >
                            {isBn ? 'নির্বাচন' : 'Select'}
                          </button>
                        </div>
                      ))
                    ) : (
                      <div className="py-4 text-center text-xs text-slate-500 bg-slate-50 rounded-lg border border-dashed border-slate-200">
                        {isBn
                          ? 'এই ফোন নম্বরে কোনো নিবন্ধিত পেশেন্ট পাওয়া যায়নি।'
                          : 'No patient found with this phone number or query.'}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="py-3 px-4 bg-slate-50/70 rounded-lg border border-dashed border-slate-200 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                    <Smartphone className="w-4 h-4 text-slate-400" />
                    <span>
                      {isBn
                        ? 'পেশেন্ট নির্বাচন করতে উপরে মোবাইল নম্বর লিখুন।'
                        : 'Enter mobile phone number (+8801...) above to search and select patient.'}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Live Real-Time Item Catalog */}
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs space-y-3">
            {/* Catalog Tabs + Search + Refresh */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  onClick={() => setCatalogTab('procedures')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                    catalogTab === 'procedures'
                      ? 'bg-[#0DA54F] text-white shadow-2xs'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  1. Clinical Procedures ({procedureCatalog.length})
                </button>
                <button
                  onClick={() => setCatalogTab('packages')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                    catalogTab === 'packages'
                      ? 'bg-[#0DA54F] text-white shadow-2xs'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  2. Master Packages ({packageCatalog.length})
                </button>
                <button
                  onClick={() => setCatalogTab('products')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                    catalogTab === 'products'
                      ? 'bg-[#0DA54F] text-white shadow-2xs'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  3. Retail Skincare Products ({productCatalog.length})
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <div className="relative flex-1 sm:w-44">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={catalogSearch}
                    onChange={(e) => setCatalogSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const q = catalogSearch.trim().toLowerCase();
                        if (!q) return;
                        const matched = productCatalog.find(
                          (p) =>
                            (p.barcode && p.barcode.trim().toLowerCase() === q) ||
                            (p.itemCode && p.itemCode.trim().toLowerCase() === q) ||
                            (p.sku && p.sku.trim().toLowerCase() === q)
                        );
                        if (matched) {
                          e.preventDefault();
                          setCatalogTab('products');
                          addToCart(matched, 'product');
                          setCatalogSearch('');
                        }
                      }
                    }}
                    placeholder={isBn ? 'খুঁজুন বা বারকোড স্ক্যান করুন...' : 'Filter or scan barcode...'}
                    className="w-full pl-7 pr-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-[#0DA54F] focus:bg-white"
                  />
                </div>
                <button
                  type="button"
                  onClick={loadLiveCatalogs}
                  disabled={isLoadingCatalog}
                  className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-500 hover:text-slate-800 cursor-pointer shrink-0"
                  title="Refresh live catalog"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingCatalog ? 'animate-spin text-[#0DA54F]' : ''}`} />
                </button>
              </div>
            </div>

            {/* Catalog Items Grid */}
            {isLoadingCatalog ? (
              <div className="py-12 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
                <RefreshCw className="w-5 h-5 animate-spin text-[#0DA54F]" />
                <span>{isBn ? 'লাইভ ক্যাটালগ লোড হচ্ছে...' : 'Loading live clinic catalog...'}</span>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[380px] overflow-y-auto pr-1">
                {catalogTab === 'procedures' &&
                  (filteredProcedures.length === 0 ? (
                    <div className="col-span-full py-10 text-center text-xs text-slate-400">
                      {isBn ? 'কোনো সক্রিয় ট্রিটমেন্ট পাওয়া যায়নি।' : 'No active clinical procedures found.'}
                    </div>
                  ) : (
                    filteredProcedures.map((proc) => {
                      const cartItem = cart.find((c) => c.id === proc.id);
                      const inCart = Boolean(cartItem);
                      const qty = cartItem?.quantity || 0;

                      return (
                        <div
                          key={proc.id}
                          onClick={() => addToCart(proc, 'procedure')}
                          className={`p-3 rounded-xl border text-left transition-all group flex flex-col justify-between cursor-pointer relative ${
                            inCart
                              ? 'border-[#0DA54F] bg-emerald-50/50 shadow-xs ring-2 ring-[#0DA54F]/20'
                              : 'border-slate-200 hover:border-emerald-300 bg-white hover:bg-emerald-50/30 shadow-2xs'
                          }`}
                        >
                          <div>
                            <div className="flex items-center justify-between gap-1">
                              <span className={`text-[10px] font-bold uppercase tracking-wider truncate ${inCart ? 'text-[#0DA54F]' : 'text-slate-400'}`}>
                                {proc.category}
                              </span>
                              {inCart ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#0DA54F] text-white shadow-2xs shrink-0 animate-in zoom-in-95 duration-100">
                                  <Check className="w-3 h-3 stroke-[3]" />
                                  <span>{isBn ? 'কার্টে যুক্ত' : 'In Cart'} ({qty})</span>
                                </span>
                              ) : (
                                <div className="w-6 h-6 rounded-md bg-slate-100 group-hover:bg-emerald-100 flex items-center justify-center transition-colors shrink-0">
                                  <Plus className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#0DA54F] group-hover:scale-110 transition-all" />
                                </div>
                              )}
                            </div>
                            <h4 className={`font-semibold text-xs line-clamp-1 mt-1 ${inCart ? 'text-slate-900 font-bold' : 'text-slate-800'}`}>
                              {proc.name}
                            </h4>
                          </div>

                          <div className="pt-2 flex items-center justify-between border-t border-slate-100 mt-2">
                            <div className="font-mono font-bold text-xs text-[#0DA54F]">
                              {formatBDT(proc.price)}
                            </div>

                            {inCart ? (
                              <div
                                className="flex items-center gap-1 bg-white border border-emerald-300 rounded-lg p-0.5 shadow-2xs"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  onClick={() => updateQuantity(proc.id, -1)}
                                  className="w-5 h-5 flex items-center justify-center rounded hover:bg-rose-50 text-slate-500 hover:text-rose-600 transition-colors"
                                  title="Decrease"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <span className="font-mono font-bold text-xs px-1 text-emerald-800 min-w-[16px] text-center">
                                  {qty}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => addToCart(proc, 'procedure')}
                                  className="w-5 h-5 flex items-center justify-center rounded bg-emerald-100 hover:bg-[#0DA54F] text-[#0DA54F] hover:text-white transition-colors"
                                  title="Increase"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              </div>
                            ) : (
                              <span className="text-[10px] text-slate-400 group-hover:text-[#0DA54F] font-medium">
                                + {isBn ? 'যোগ করুন' : 'Add'}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })
                  ))}

                {catalogTab === 'packages' &&
                  (filteredPackages.length === 0 ? (
                    <div className="col-span-full py-10 text-center text-xs text-slate-400">
                      {isBn ? 'কোনো সক্রিয় মাস্টার প্যাকেজ পাওয়া যায়নি।' : 'No active master packages found.'}
                    </div>
                  ) : (
                    filteredPackages.map((pkg) => {
                      const cartItem = cart.find((c) => c.id === pkg.id);
                      const inCart = Boolean(cartItem);
                      const qty = cartItem?.quantity || 0;

                      return (
                        <div
                          key={pkg.id}
                          onClick={() => addToCart(pkg, 'package')}
                          className={`p-3 rounded-xl border text-left transition-all group flex flex-col justify-between cursor-pointer relative ${
                            inCart
                              ? 'border-purple-600 bg-purple-50/60 shadow-xs ring-2 ring-purple-500/20'
                              : 'border-purple-200 hover:border-purple-300 bg-purple-50/20 hover:bg-purple-50/50 shadow-2xs'
                          }`}
                        >
                          <div>
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[10px] font-bold text-purple-600 uppercase tracking-wider truncate">
                                {pkg.totalSessions} Sessions · {pkg.category}
                              </span>
                              {inCart ? (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-600 text-white shadow-2xs shrink-0 animate-in zoom-in-95 duration-100">
                                  <Check className="w-3 h-3 stroke-[3]" />
                                  <span>{isBn ? 'কার্টে যুক্ত' : 'In Cart'} ({qty})</span>
                                </span>
                              ) : (
                                <div className="w-6 h-6 rounded-md bg-purple-100/70 group-hover:bg-purple-200 flex items-center justify-center transition-colors shrink-0">
                                  <Plus className="w-3.5 h-3.5 text-purple-500 group-hover:text-purple-700 group-hover:scale-110 transition-all" />
                                </div>
                              )}
                            </div>
                            <h4 className="font-semibold text-xs text-slate-900 line-clamp-1 mt-1">
                              {pkg.name}
                            </h4>
                          </div>

                          <div className="pt-2 flex items-center justify-between border-t border-purple-100 mt-2">
                            <div className="font-mono font-bold text-xs text-purple-700">
                              {formatBDT(pkg.price)}
                            </div>

                            {inCart ? (
                              <div
                                className="flex items-center gap-1 bg-white border border-purple-300 rounded-lg p-0.5 shadow-2xs"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  onClick={() => updateQuantity(pkg.id, -1)}
                                  className="w-5 h-5 flex items-center justify-center rounded hover:bg-rose-50 text-slate-500 hover:text-rose-600 transition-colors"
                                  title="Decrease"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <span className="font-mono font-bold text-xs px-1 text-purple-900 min-w-[16px] text-center">
                                  {qty}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => addToCart(pkg, 'package')}
                                  className="w-5 h-5 flex items-center justify-center rounded bg-purple-100 hover:bg-purple-600 text-purple-700 hover:text-white transition-colors"
                                  title="Increase"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              </div>
                            ) : (
                              <span className="text-[10px] text-purple-500 group-hover:text-purple-700 font-medium">
                                + {isBn ? 'যোগ করুন' : 'Add'}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })
                  ))}

                {catalogTab === 'products' &&
                  (filteredProducts.length === 0 ? (
                    <div className="col-span-full py-10 text-center text-xs text-slate-400">
                      {isBn ? 'এই ব্রাঞ্চে বিক্রয়যোগ্য কোনো প্রোডাক্ট পাওয়া যায়নি।' : 'No sellable retail products found in this branch.'}
                    </div>
                  ) : (
                    filteredProducts.map((prd) => {
                      const cartItem = cart.find((c) => c.id === prd.id);
                      const inCart = Boolean(cartItem);
                      const qty = cartItem?.quantity || 0;
                      const outOfStock = prd.currentStock <= 0;
                      const blocked = outOfStock || Boolean(prd.isExpired);

                      return (
                        <div
                          key={prd.id}
                          onClick={() => addToCart(prd, 'product')}
                          className={`p-3 rounded-xl border text-left transition-all group flex flex-col justify-between relative ${
                            blocked
                              ? 'border-slate-200 bg-slate-50/70 opacity-70 cursor-not-allowed'
                              : inCart
                              ? 'border-blue-600 bg-blue-50/60 shadow-xs ring-2 ring-blue-500/20 cursor-pointer'
                              : 'border-blue-200 hover:border-blue-300 bg-blue-50/20 hover:bg-blue-50/50 shadow-2xs cursor-pointer'
                          }`}
                        >
                          <div>
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[10px] font-bold text-blue-600 uppercase tracking-wider truncate">
                                {prd.category}
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span
                                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md tabular-nums ${
                                    prd.isExpired
                                      ? 'bg-rose-100 text-rose-800'
                                      : outOfStock
                                      ? 'bg-rose-100 text-rose-700'
                                      : prd.status === 'low_stock'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-slate-100 text-slate-600'
                                  }`}
                                >
                                  {prd.isExpired ? 'Expired' : outOfStock ? 'Out of Stock' : `${prd.currentStock} ${prd.unit}`}
                                </span>
                                {inCart ? (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-600 text-white shadow-2xs shrink-0 animate-in zoom-in-95 duration-100">
                                    <Check className="w-3 h-3 stroke-[3]" />
                                    <span>({qty})</span>
                                  </span>
                                ) : !blocked ? (
                                  <div className="w-6 h-6 rounded-md bg-blue-100/70 group-hover:bg-blue-200 flex items-center justify-center transition-colors shrink-0">
                                    <Plus className="w-3.5 h-3.5 text-blue-500 group-hover:text-blue-700 group-hover:scale-110 transition-all" />
                                  </div>
                                ) : null}
                              </div>
                            </div>
                            <h4 className="font-semibold text-xs text-slate-900 line-clamp-1 mt-1">
                              {prd.name}
                            </h4>
                          </div>

                          <div className="pt-2 flex items-center justify-between border-t border-blue-100 mt-2">
                            <div className="font-mono font-bold text-xs text-blue-700">
                              {formatBDT(prd.price)}
                            </div>

                            {inCart ? (
                              <div
                                className="flex items-center gap-1 bg-white border border-blue-300 rounded-lg p-0.5 shadow-2xs"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  onClick={() => updateQuantity(prd.id, -1)}
                                  className="w-5 h-5 flex items-center justify-center rounded hover:bg-rose-50 text-slate-500 hover:text-rose-600 transition-colors"
                                  title="Decrease"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <span className="font-mono font-bold text-xs px-1 text-blue-900 min-w-[16px] text-center">
                                  {qty}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => addToCart(prd, 'product')}
                                  className="w-5 h-5 flex items-center justify-center rounded bg-blue-100 hover:bg-blue-600 text-blue-700 hover:text-white transition-colors"
                                  title="Increase"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              </div>
                            ) : (
                              <span className="text-[10px] text-blue-500 group-hover:text-blue-700 font-medium">
                                {prd.isExpired
                                  ? (isBn ? 'মেয়াদোত্তীর্ণ' : 'Expired')
                                  : outOfStock
                                  ? (isBn ? 'স্টক শেষ' : 'Unavailable')
                                  : `+ ${isBn ? 'যোগ করুন' : 'Add'}`}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })
                  ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: POS Cart, Summary & Split Tender (5 cols) */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs space-y-4">
            {/* Cart Header */}
            <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
              <span className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                <ShoppingBag className="w-4 h-4 text-[#0DA54F]" />
                <span>{isBn ? 'বিলিং কার্ট' : 'Checkout Cart'}</span>
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-slate-100 font-mono text-slate-600">
                  {cart.length}
                </span>
              </span>

              {cart.length > 0 && (
                <button
                  onClick={() => setCart([])}
                  className="text-[11px] text-rose-600 hover:text-rose-800 font-medium cursor-pointer"
                >
                  {isBn ? 'কার্ট খালি করুন' : 'Clear Cart'}
                </button>
              )}
            </div>

            {/* Cart Items List */}
            {cart.length === 0 ? (
              <div className="py-8 text-center text-slate-400 space-y-1">
                <ShoppingBag className="w-8 h-8 mx-auto opacity-30" />
                <p className="text-xs font-medium">Cart is currently empty</p>
                <p className="text-[11px] text-slate-400">Click items from catalog or pull from doctor Rx.</p>
              </div>
            ) : (
              <div className="space-y-2 max-h-[220px] overflow-y-auto pr-1">
                {cart.map((item) => (
                  <div
                    key={item.id}
                    className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/80 flex items-center justify-between text-xs gap-2"
                  >
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold text-slate-800 truncate">{item.name}</p>
                      <span className="text-[10px] text-slate-400 font-mono">
                        {formatBDT(item.price)} × {item.quantity}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => updateQuantity(item.id, -1)}
                        className="w-5 h-5 rounded bg-white border border-slate-200 flex items-center justify-center font-bold text-slate-600 hover:bg-slate-100"
                      >
                        -
                      </button>
                      <span className="font-mono font-bold text-slate-800 w-4 text-center">
                        {item.quantity}
                      </span>
                      <button
                        onClick={() => updateQuantity(item.id, 1)}
                        className="w-5 h-5 rounded bg-white border border-slate-200 flex items-center justify-center font-bold text-slate-600 hover:bg-slate-100"
                      >
                        +
                      </button>
                      <button
                        onClick={() => removeFromCart(item.id)}
                        className="p-1 text-slate-400 hover:text-rose-600 ml-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Referral Partner / Doctor Attribution */}
            <div className="p-2.5 rounded-xl bg-gradient-to-br from-emerald-50/80 via-teal-50/40 to-slate-50 border border-emerald-100 shadow-2xs space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <div className="w-5 h-5 rounded-md bg-gradient-to-tr from-emerald-600 to-teal-500 text-white flex items-center justify-center shadow-2xs">
                    <Percent className="w-3 h-3 stroke-[2.5]" />
                  </div>
                  <span className="text-[11px] font-bold text-slate-800 uppercase tracking-wider">
                    {isBn ? 'রেফারাল পার্টনার / কমিশন' : 'Referral Partner / Doctor'}
                  </span>
                </div>
                {selectedReferrer && (
                  <button
                    type="button"
                    onClick={() => setSelectedReferrerId('')}
                    className="text-[10px] text-slate-400 hover:text-rose-600 font-medium cursor-pointer"
                  >
                    {isBn ? 'রিমুভ' : 'Remove'}
                  </button>
                )}
              </div>

              <div>
                <select
                  value={selectedReferrerId}
                  onChange={(e) => setSelectedReferrerId(e.target.value)}
                  className="w-full text-xs bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800 focus:outline-none focus:ring-1.5 focus:ring-emerald-500 focus:border-emerald-500 font-medium shadow-2xs cursor-pointer"
                >
                  <option value="">
                    {isLoadingReferrers
                      ? 'Loading referrals directory...'
                      : isBn
                      ? '— সরাসরি ওয়াক-ইন (কোনো রেফারাল নেই) —'
                      : '— Direct Walk-in (No Referral Partner) —'}
                  </option>
                  {referrers.map((ref) => (
                    <option key={ref.id} value={ref.id}>
                      {ref.fullName} ({ref.referrerCode}) • {ref.referrerType.toUpperCase()}{ref.organizationName ? ` - ${ref.organizationName}` : ''}
                    </option>
                  ))}
                </select>
              </div>

              {selectedReferrer && (
                <div className="flex items-center justify-between px-2 py-1.5 rounded-lg bg-emerald-100/70 border border-emerald-200/80 text-[11px] animate-in fade-in duration-200">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <CheckCircle className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span className="text-emerald-900 font-medium truncate">
                      {selectedReferrer.fullName}
                      <span className="text-emerald-700 ml-1">({selectedReferrer.referrerType})</span>
                    </span>
                  </div>
                  <div className="text-right shrink-0 font-mono font-bold text-emerald-800">
                    {estimatedCommission > 0 ? (
                      <span title="Auto-accrues upon payment settlement">
                        Est. {formatBDT(estimatedCommission)}
                      </span>
                    ) : (
                      <span className="text-[10px] text-emerald-600 font-normal">Active Attribution</span>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Calculation summary */}
            <div className="pt-2 border-t border-slate-200 space-y-1.5 text-xs">
              <div className="flex items-center justify-between text-slate-600">
                <span>Subtotal:</span>
                <span className="font-mono font-medium">{formatBDT(subtotal)}</span>
              </div>

              {/* Discount Input */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-slate-600">
                  <span className="flex items-center gap-1">
                    <BadgePercent className="w-3.5 h-3.5 text-amber-600" />
                    <span>Discount (৳):</span>
                    {!isDiscountApprover && (
                      <span className="text-[10px] text-slate-400">(Max {maxDiscountPct}%)</span>
                    )}
                  </span>
                  <input
                    type="number"
                    min="0"
                    value={discountAmount || ''}
                    onChange={(e) => setDiscountAmount(Math.max(0, Number(e.target.value) || 0))}
                    placeholder="0"
                    className={`w-24 text-right px-2 py-0.5 rounded border font-mono text-xs focus:ring-1 ${
                      exceedsDiscountLimit
                        ? 'border-rose-400 bg-rose-50 text-rose-700 focus:ring-rose-500'
                        : 'border-slate-200 focus:ring-[#0DA54F]'
                    }`}
                  />
                </div>
                {exceedsDiscountLimit && (
                  <p className="text-[10px] font-semibold text-rose-600 text-right">
                    {discountPercent.toFixed(1)}% exceeds {maxDiscountPct}% self-approval limit — Manager approval required.
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between text-slate-900 font-bold text-sm pt-1 border-t border-slate-100">
                <span>Net Payable:</span>
                <span className="font-mono text-[#0DA54F]">{formatBDT(netPayable)}</span>
              </div>
            </div>

            {/* Split Tender Payment Form */}
            <div className="pt-2 border-t border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                  Split Tender Payment Methods:
                </span>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => handleQuickPayFull('cash')}
                    className="text-[10px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 px-1.5 py-0.5 rounded cursor-pointer"
                  >
                    All Cash
                  </button>
                  <button
                    onClick={() => handleQuickPayFull('bkash')}
                    className="text-[10px] font-bold bg-rose-50 hover:bg-rose-100 text-rose-700 px-1.5 py-0.5 rounded cursor-pointer"
                  >
                    All bKash
                  </button>
                  <button
                    onClick={() => handleQuickPayFull('card')}
                    className="text-[10px] font-bold bg-blue-50 hover:bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded cursor-pointer"
                  >
                    All Card
                  </button>
                </div>
              </div>

              {/* Cash Input */}
              <div className="flex items-center gap-2 text-xs">
                <span className="w-16 font-medium text-slate-600">💵 Cash:</span>
                <input
                  type="number"
                  min="0"
                  value={cashAmount || ''}
                  onChange={(e) => setCashAmount(Number(e.target.value) || 0)}
                  placeholder="৳ 0"
                  className="flex-1 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-mono text-xs"
                />
              </div>

              {/* Card Input & Auth Code */}
              <div className="flex items-center gap-2 text-xs">
                <span className="w-16 font-medium text-slate-600">💳 Card:</span>
                <input
                  type="number"
                  min="0"
                  value={cardAmount || ''}
                  onChange={(e) => setCardAmount(Number(e.target.value) || 0)}
                  placeholder="৳ 0"
                  className="flex-1 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-mono text-xs"
                />
                <input
                  type="text"
                  value={cardRef}
                  onChange={(e) => setCardRef(e.target.value)}
                  placeholder="Auth Ref #"
                  className="w-24 px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] font-mono"
                />
              </div>

              {/* bKash Input & TrxID */}
              <div className="flex items-center gap-2 text-xs">
                <span className="w-16 font-medium text-rose-600 font-bold">📱 bKash:</span>
                <input
                  type="number"
                  min="0"
                  value={bkashAmount || ''}
                  onChange={(e) => setBkashAmount(Number(e.target.value) || 0)}
                  placeholder="৳ 0"
                  className="flex-1 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-mono text-xs"
                />
                <input
                  type="text"
                  value={bkashRef}
                  onChange={(e) => setBkashRef(e.target.value)}
                  placeholder="TrxID #"
                  className="w-24 px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] font-mono"
                />
              </div>

              {/* Nagad Input */}
              <div className="flex items-center gap-2 text-xs">
                <span className="w-16 font-medium text-amber-600 font-bold">📱 Nagad:</span>
                <input
                  type="number"
                  min="0"
                  value={nagadAmount || ''}
                  onChange={(e) => setNagadAmount(Number(e.target.value) || 0)}
                  placeholder="৳ 0"
                  className="flex-1 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-mono text-xs"
                />
                <input
                  type="text"
                  value={nagadRef}
                  onChange={(e) => setNagadRef(e.target.value)}
                  placeholder="TrxID #"
                  className="w-24 px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] font-mono"
                />
              </div>

              {/* Tender Balances */}
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1 text-xs">
                <div className="flex items-center justify-between text-slate-600">
                  <span>Total Tendered:</span>
                  <span className="font-mono font-bold text-slate-800">{formatBDT(totalTendered)}</span>
                </div>
                {remainingDue > 0 && (
                  <div className="flex items-center justify-between text-amber-700 font-semibold">
                    <span>Remaining Due (Pay Later):</span>
                    <span className="font-mono">{formatBDT(remainingDue)}</span>
                  </div>
                )}
                {changeDue > 0 && (
                  <div className="flex items-center justify-between text-emerald-700 font-semibold">
                    <span>Cash Change to Return:</span>
                    <span className="font-mono">{formatBDT(changeDue)}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Complete Checkout Button */}
            <button
              onClick={handleCompleteCheckout}
              disabled={isProcessing || cart.length === 0 || exceedsDiscountLimit}
              className={`w-full py-3 px-4 rounded-xl text-xs font-bold text-white flex items-center justify-center gap-2 transition-all shadow-sm ${
                isProcessing || cart.length === 0 || exceedsDiscountLimit
                  ? 'bg-slate-300 cursor-not-allowed'
                  : 'bg-[#0DA54F] hover:bg-[#0b8841] cursor-pointer'
              }`}
            >
              <Receipt className="w-4 h-4" />
              <span>
                {isProcessing
                  ? 'Processing Payments...'
                  : isBn
                  ? 'বিল সম্পন্ন করুন ও রসিদ প্রিন্ট'
                  : 'Complete Checkout & Print Receipt'}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Clinical A4 Invoice Modal */}
      {receiptModalType && completedInvoice && (
        <A4InvoiceModal
          invoice={completedInvoice}
          onClose={() => {
            setReceiptModalType(null);
            setCompletedInvoice(null);
          }}
        />
      )}
    </div>
  );
};
