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
  BadgeCheck,
  Wallet,
  Banknote,
  Lock,
  AlertTriangle,
} from 'lucide-react';
import { useApp } from '../../../context/AppContext.tsx';
import { api } from '../../../api/client.ts';
import type {
  Patient,
  Invoice,
  PaymentMethod,
  StaffDiscountCategory,
  StaffDiscountVerifyResult,
  PatientAdvanceWalletSummary,
  AdvanceWalletTransaction,
  TreatmentPackage,
} from '../../../types/index.ts';
import type { CommissionRuleDto, ReferrerDto } from '@suoxi/shared-types';
import { formatBDT, formatDateDhaka } from '../../../utils/format.ts';
import { A4InvoiceModal } from './A4InvoiceModal.tsx';
import { canApproveUnlimitedDiscount } from '../../../utils/rbac.ts';
import { GlassyOtpPanel, type GlassyOtpPhase } from '../../common/GlassyOtpPanel.tsx';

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
  const [discountType, setDiscountType] = useState<'percentage' | 'amount'>('percentage');
  const [discountValue, setDiscountValue] = useState<number>(0);
  const [vatPercent, setVatPercent] = useState<number>(0); // 0% standard for medical services

  // Split payment & Advance Wallet state
  const [walletAmount, setWalletAmount] = useState<number>(0);
  const [cashAmount, setCashAmount] = useState<number>(0);
  const [banglaQrAmount, setBanglaQrAmount] = useState<number>(0);
  const [banglaQrRef, setBanglaQrRef] = useState<string>('');
  const [cardAmount, setCardAmount] = useState<number>(0);
  const [cardRef, setCardRef] = useState<string>('');
  const [bkashAmount, setBkashAmount] = useState<number>(0);
  const [bkashRef, setBkashRef] = useState<string>('');
  const [nagadAmount, setNagadAmount] = useState<number>(0);
  const [nagadRef, setNagadRef] = useState<string>('');

  // Patient Advance Wallet & Session Plans
  const [patientWallet, setPatientWallet] = useState<PatientAdvanceWalletSummary | null>(null);
  const [patientPackages, setPatientPackages] = useState<TreatmentPackage[]>([]);
  const [isLoadingWallet, setIsLoadingWallet] = useState(false);
  const [createBundleSessions, setCreateBundleSessions] = useState(false);

  // Collect Advance Deposit Modal
  const [isDepositModalOpen, setIsDepositModalOpen] = useState(false);
  const [depositAmount, setDepositAmount] = useState<string>('');
  const [depositMethod, setDepositMethod] = useState<'cash' | 'bangla_qr' | 'card' | 'bkash' | 'nagad' | 'bank_transfer'>('cash');
  const [depositRef, setDepositRef] = useState('');
  const [depositNotes, setDepositNotes] = useState('');
  const [isSubmittingDeposit, setIsSubmittingDeposit] = useState(false);
  const [latestDepositReceipt, setLatestDepositReceipt] = useState<AdvanceWalletTransaction | null>(null);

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
  const [staffOwnMaxPct, setStaffOwnMaxPct] = useState<number>(25);
  const [staffReferMaxPct, setStaffReferMaxPct] = useState<number>(10);
  const [staffOwnMonthlyLimit, setStaffOwnMonthlyLimit] = useState<number>(2);
  const [staffReferMonthlyLimit, setStaffReferMonthlyLimit] = useState<number>(5);

  // Staff Discount (Own / Refer) + Employee ID Verification State
  const [discountCategory, setDiscountCategory] = useState<StaffDiscountCategory>('general');
  const [staffEmployeeIdInput, setStaffEmployeeIdInput] = useState('');
  const [verifiedStaffInfo, setVerifiedStaffInfo] = useState<StaffDiscountVerifyResult | null>(null);
  const [isVerifyingStaff, setIsVerifyingStaff] = useState(false);
  const [staffVerifyError, setStaffVerifyError] = useState<string | null>(null);

  // Manager OTP Clearance State (for discounts exceeding cashier threshold)
  const [discountApprovers, setDiscountApprovers] = useState<
    Array<{
      id: string;
      name: string;
      role: string;
      branchId: string;
      branchName: string;
      maskedPhone: string;
      hasPhone: boolean;
    }>
  >([]);
  const [isLoadingApprovers, setIsLoadingApprovers] = useState(false);
  const [selectedApproverId, setSelectedApproverId] = useState('');
  const [otpChallenge, setOtpChallenge] = useState<{
    challengeId: string;
    approverId: string;
    approverName: string;
    maskedPhone: string;
    expiresInMinutes: number;
    smsDispatched: boolean;
    previewOtp?: string;
  } | null>(null);
  const [managerOtpCode, setManagerOtpCode] = useState('');
  const [isRequestingOtp, setIsRequestingOtp] = useState(false);
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false);
  const [otpPhase, setOtpPhase] = useState<GlassyOtpPhase>('idle');
  const [otpError, setOtpError] = useState<string | null>(null);
  const otpTimersRef = React.useRef<number[]>([]);

  useEffect(() => {
    return () => {
      otpTimersRef.current.forEach((id) => window.clearTimeout(id));
      otpTimersRef.current = [];
    };
  }, []);
  const [discountApproval, setDiscountApproval] = useState<{
    approvalToken: string;
    approverId: string;
    approverName: string;
    authorizedDiscountPercent: number;
    authorizedDiscountBDT: number;
  } | null>(null);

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

  const loadPatientFinancials = async (patientId: string) => {
    setIsLoadingWallet(true);
    try {
      const [walletRes, pkgList] = await Promise.all([
        api.advanceWallet.getByPatient(patientId).catch(() => ({
          patientId,
          balanceBDT: 0,
          totalDepositedBDT: 0,
          totalDeductedBDT: 0,
          transactions: [],
        })),
        api.packages.list(patientId).catch(() => [] as TreatmentPackage[]),
      ]);
      setPatientWallet(walletRes);
      setPatientPackages(pkgList || []);
    } finally {
      setIsLoadingWallet(false);
    }
  };

  useEffect(() => {
    setWalletAmount(0);
    if (!selectedPatient) {
      setPatientWallet(null);
      setPatientPackages([]);
      return;
    }
    void loadPatientFinancials(selectedPatient.id);
  }, [selectedPatient?.id]);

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
        if (policy) {
          if (typeof policy.maxDiscountPercentWithoutApproval === 'number') {
            setMaxDiscountPct(policy.maxDiscountPercentWithoutApproval);
          }
          if (typeof policy.staffOwnMaxDiscountPercent === 'number') {
            setStaffOwnMaxPct(policy.staffOwnMaxDiscountPercent);
          }
          if (typeof policy.staffReferMaxDiscountPercent === 'number') {
            setStaffReferMaxPct(policy.staffReferMaxDiscountPercent);
          }
          if (typeof policy.staffOwnMonthlyUsageLimit === 'number') {
            setStaffOwnMonthlyLimit(policy.staffOwnMonthlyUsageLimit);
          }
          if (typeof policy.staffReferMonthlyUsageLimit === 'number') {
            setStaffReferMonthlyLimit(policy.staffReferMonthlyUsageLimit);
          }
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
            return newQ > 0
              ? {
                  ...i,
                  quantity: newQ,
                  totalSessions: i.type === 'procedure' ? newQ : i.totalSessions,
                }
              : null;
          }
          return i;
        })
        .filter(Boolean) as CartItem[]
    );
  };

  const setExactQuantity = (id: string, rawQty: number) => {
    const parsed = Math.max(1, Math.min(99, Math.round(Number(rawQty) || 1)));
    setCart((prev) =>
      prev.map((i) => {
        if (i.id !== id) return i;
        const clamped =
          i.type === 'product' && typeof i.maxStock === 'number'
            ? Math.max(1, Math.min(i.maxStock, parsed))
            : parsed;
        return {
          ...i,
          quantity: clamped,
          totalSessions: i.type === 'procedure' ? clamped : i.totalSessions,
        };
      })
    );
  };

  const removeFromCart = (id: string) => {
    setCart((prev) => prev.filter((i) => i.id !== id));
  };

  // Financial calculations
  const subtotal = useMemo(() => {
    return cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  }, [cart]);

  const discountAmount = useMemo(() => {
    const cleanVal = Math.max(0, Number(discountValue) || 0);
    if (subtotal <= 0 || cleanVal <= 0) return 0;
    if (discountType === 'percentage') {
      const clampedPct = Math.min(100, cleanVal);
      return Number(((subtotal * clampedPct) / 100).toFixed(2));
    }
    return Number(Math.min(subtotal, cleanVal).toFixed(2));
  }, [subtotal, discountType, discountValue]);

  const handleDiscountTypeChange = (nextType: 'percentage' | 'amount') => {
    if (nextType === discountType) return;
    if (subtotal > 0 && discountValue > 0) {
      if (nextType === 'amount') {
        const computedAmt = Number(
          Math.min(subtotal, (subtotal * Math.min(100, discountValue)) / 100).toFixed(2)
        );
        setDiscountValue(computedAmt);
      } else {
        const computedPct = Number(
          Math.min(100, (Math.min(subtotal, discountValue) / subtotal) * 100).toFixed(2)
        );
        setDiscountValue(computedPct);
      }
    }
    setDiscountType(nextType);
  };

  const vatAmount = useMemo(() => {
    const afterDiscount = Math.max(0, subtotal - discountAmount);
    return (afterDiscount * vatPercent) / 100;
  }, [subtotal, discountAmount, vatPercent]);

  const netPayable = useMemo(() => {
    return Math.max(0, subtotal - discountAmount + vatAmount);
  }, [subtotal, discountAmount, vatAmount]);

  const discountPercent = useMemo(() => {
    if (subtotal <= 0 || discountAmount <= 0) return 0;
    if (discountType === 'percentage') {
      return Number(Math.min(100, Math.max(0, discountValue)).toFixed(2));
    }
    return Number(((discountAmount / subtotal) * 100).toFixed(2));
  }, [subtotal, discountAmount, discountType, discountValue]);

  const isDiscountApprover = useMemo(() => {
    return canApproveUnlimitedDiscount(currentUser);
  }, [currentUser]);

  const activeDiscountCapPct = useMemo(() => {
    if (discountCategory === 'staff_own') {
      return verifiedStaffInfo ? verifiedStaffInfo.maxAllowedPercent : staffOwnMaxPct;
    }
    if (discountCategory === 'staff_refer') {
      return verifiedStaffInfo ? verifiedStaffInfo.maxAllowedPercent : staffReferMaxPct;
    }
    return maxDiscountPct;
  }, [discountCategory, verifiedStaffInfo, staffOwnMaxPct, staffReferMaxPct, maxDiscountPct]);

  const activeMonthlyLimit = useMemo(() => {
    if (discountCategory === 'staff_own') {
      return verifiedStaffInfo ? verifiedStaffInfo.monthlyLimit : staffOwnMonthlyLimit;
    }
    if (discountCategory === 'staff_refer') {
      return verifiedStaffInfo ? verifiedStaffInfo.monthlyLimit : staffReferMonthlyLimit;
    }
    return 0;
  }, [discountCategory, verifiedStaffInfo, staffOwnMonthlyLimit, staffReferMonthlyLimit]);

  const isStaffDiscountMode = discountCategory === 'staff_own' || discountCategory === 'staff_refer';
  const missingStaffVerification = isStaffDiscountMode && !verifiedStaffInfo;
  const staffMonthlyQuotaBlocked = Boolean(!isDiscountApprover && isStaffDiscountMode && verifiedStaffInfo?.monthlyLimitExceeded);

  const exceedsDiscountLimit = !isDiscountApprover && subtotal > 0 && discountPercent > activeDiscountCapPct;
  const requiresManagerClearance = exceedsDiscountLimit || staffMonthlyQuotaBlocked;

  const hasValidOtpApproval = Boolean(
    discountApproval &&
      discountPercent <= discountApproval.authorizedDiscountPercent + 0.05 &&
      discountAmount <= discountApproval.authorizedDiscountBDT + 1
  );

  const requiresDiscountOtp = requiresManagerClearance && !hasValidOtpApproval;

  const handleVerifyStaffId = async (overrideCategory?: 'staff_own' | 'staff_refer') => {
    const targetCategory =
      overrideCategory || (discountCategory === 'staff_refer' ? 'staff_refer' : 'staff_own');
    const cleanedId = staffEmployeeIdInput.trim().toUpperCase();
    if (!cleanedId) {
      setStaffVerifyError(isBn ? 'অনুগ্রহ করে Staff Employee ID লিখুন।' : 'Please enter a Staff Employee ID.');
      return;
    }
    setStaffVerifyError(null);
    setDiscountApproval(null);
    setOtpChallenge(null);
    setManagerOtpCode('');
    setOtpError(null);
    setIsVerifyingStaff(true);
    try {
      const result = await api.staffDirectory.verifyForDiscount(cleanedId, targetCategory);
      setVerifiedStaffInfo(result);
      setStaffEmployeeIdInput(result.employeeId);
      addToast({
        type: result.monthlyLimitExceeded ? 'warning' : 'success',
        title: isBn ? 'Employee ID যাচাই সম্পন্ন' : 'Employee ID Verified',
        description: result.monthlyLimitExceeded
          ? `${result.fullName} (${result.employeeId}) verified — monthly limit reached (${result.usedThisMonth}/${result.monthlyLimit}); Manager OTP required.`
          : `${result.fullName} (${result.employeeId}) verified. Max ${result.maxAllowedPercent}% allowed.`,
      });
    } catch (err: any) {
      setVerifiedStaffInfo(null);
      setStaffVerifyError(err?.message || 'Employee ID not found or inactive.');
    } finally {
      setIsVerifyingStaff(false);
    }
  };

  const handleDiscountCategoryChange = (nextCategory: StaffDiscountCategory) => {
    setDiscountCategory(nextCategory);
    setStaffVerifyError(null);
    setDiscountApproval(null);
    setOtpChallenge(null);
    setManagerOtpCode('');
    setOtpError(null);
    if (nextCategory === 'general') {
      setVerifiedStaffInfo(null);
      return;
    }
    if (staffEmployeeIdInput.trim() && verifiedStaffInfo) {
      void handleVerifyStaffId(nextCategory);
    } else {
      setVerifiedStaffInfo(null);
    }
  };

  // Load eligible Managers/Approvers when discount exceeds threshold or monthly quota is reached
  useEffect(() => {
    if (!requiresManagerClearance || discountApprovers.length > 0 || isLoadingApprovers) return;
    let mounted = true;
    setIsLoadingApprovers(true);
    api.invoices
      .listDiscountApprovers(activeBranchId || undefined)
      .then((list) => {
        if (!mounted) return;
        setDiscountApprovers(list);
        const preferred = list.find((a) => a.hasPhone) || list[0];
        if (preferred && !selectedApproverId) {
          setSelectedApproverId(preferred.id);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (mounted) setIsLoadingApprovers(false);
      });
    return () => {
      mounted = false;
    };
  }, [requiresManagerClearance, activeBranchId, discountApprovers.length, isLoadingApprovers, selectedApproverId]);

  // Clear OTP state if discount/quota falls back within allowed cap or exceeds approved amount
  useEffect(() => {
    if (!requiresManagerClearance) {
      if (otpChallenge) setOtpChallenge(null);
      if (managerOtpCode) setManagerOtpCode('');
      if (otpError) setOtpError(null);
      if (discountApproval) setDiscountApproval(null);
      return;
    }
    if (
      discountApproval &&
      (discountPercent > discountApproval.authorizedDiscountPercent + 0.05 ||
        discountAmount > discountApproval.authorizedDiscountBDT + 1)
    ) {
      setDiscountApproval(null);
      setOtpChallenge(null);
      setManagerOtpCode('');
    }
  }, [requiresManagerClearance, discountPercent, discountAmount, discountApproval, otpChallenge, managerOtpCode, otpError]);

  const handleRequestManagerOtp = async () => {
    if (!selectedApproverId) {
      setOtpError(isBn ? 'অনুগ্রহ করে একজন ম্যানেজার নির্বাচন করুন।' : 'Please select a Manager first.');
      return;
    }
    setOtpError(null);
    setIsRequestingOtp(true);
    try {
      const challenge = await api.invoices.requestDiscountOtp({
        approverUserId: selectedApproverId,
        discountPercent,
        discountBDT: discountAmount,
        patientName: selectedPatient?.name,
      });
      setOtpChallenge(challenge);
      setManagerOtpCode('');
      setOtpPhase('idle');
      addToast({
        type: 'info',
        title: isBn ? 'ম্যানেজার OTP পাঠানো হয়েছে' : 'Manager OTP Sent',
        description: challenge.smsDispatched
          ? `6-digit approval OTP sent via SMS to ${challenge.approverName} (${challenge.maskedPhone}).`
          : `6-digit approval OTP generated for ${challenge.approverName} (${challenge.maskedPhone}).`,
      });
    } catch (err: any) {
      setOtpError(err?.message || 'Failed to send Manager OTP.');
    } finally {
      setIsRequestingOtp(false);
    }
  };

  const handleVerifyManagerOtp = async (submittedCode?: string) => {
    if (!otpChallenge || otpPhase !== 'idle') return;
    const cleaned = (submittedCode ?? managerOtpCode).replace(/\D/g, '').slice(0, 6);
    if (cleaned.length !== 6) {
      setOtpError(isBn ? '৬ সংখ্যার সঠিক OTP দিন।' : 'Enter the 6-digit Manager OTP.');
      return;
    }
    otpTimersRef.current.forEach((id) => window.clearTimeout(id));
    otpTimersRef.current = [];
    setOtpError(null);
    setIsVerifyingOtp(true);
    setOtpPhase('verifying');
    try {
      const verified = await api.invoices.verifyDiscountOtp({
        challengeId: otpChallenge.challengeId,
        otpCode: cleaned,
      });
      setOtpPhase('connected');
      const t1 = window.setTimeout(() => {
        setOtpPhase('merging');
        const t2 = window.setTimeout(() => {
          setDiscountApproval({
            approvalToken: verified.approvalToken,
            approverId: verified.approverId,
            approverName: verified.approverName,
            authorizedDiscountPercent: verified.authorizedDiscountPercent,
            authorizedDiscountBDT: verified.authorizedDiscountBDT,
          });
          setOtpChallenge(null);
          setManagerOtpCode('');
          setOtpPhase('idle');
          setIsVerifyingOtp(false);
          addToast({
            type: 'success',
            title: isBn ? 'ডিসকাউন্ট অনুমোদিত হয়েছে' : 'Discount Approved via Manager OTP',
            description: `${verified.approverName} approved up to ${verified.authorizedDiscountPercent}% (${formatBDT(
              verified.authorizedDiscountBDT
            )}).`,
          });
        }, 360);
        otpTimersRef.current.push(t2);
      }, 360);
      otpTimersRef.current.push(t1);
    } catch (err: any) {
      setOtpPhase('error');
      setOtpError(err?.message || 'Invalid or expired Manager OTP.');
      setIsVerifyingOtp(false);
      const tReset = window.setTimeout(() => {
        setOtpPhase('idle');
      }, 720);
      otpTimersRef.current.push(tReset);
    }
  };

  const hasPackageItems = useMemo(() => cart.some((c) => c.type === 'package'), [cart]);
  const totalProcedureSessions = useMemo(
    () => cart.filter((c) => c.type === 'procedure').reduce((sum, c) => sum + c.quantity, 0),
    [cart]
  );
  const showBundleOption = totalProcedureSessions >= 2;
  const prevShowBundleOptionRef = React.useRef(false);

  useEffect(() => {
    if (showBundleOption && !prevShowBundleOptionRef.current) {
      setCreateBundleSessions(true);
    } else if (!showBundleOption && createBundleSessions) {
      setCreateBundleSessions(false);
    }
    prevShowBundleOptionRef.current = showBundleOption;
  }, [showBundleOption, createBundleSessions]);

  const isBundleOrPackageOrder = hasPackageItems || (showBundleOption && createBundleSessions);
  const enforceZeroDue = !isBundleOrPackageOrder;

  const availableWalletBDT = Number(patientWallet?.balanceBDT || 0);
  const appliedWalletBDT = useMemo(() => {
    const requested = Math.max(0, Number(walletAmount) || 0);
    return Number(Math.min(requested, availableWalletBDT, netPayable).toFixed(2));
  }, [walletAmount, availableWalletBDT, netPayable]);

  const nonWalletTendered = useMemo(() => {
    return (
      (Number(cashAmount) || 0) +
      (Number(banglaQrAmount) || 0) +
      (Number(cardAmount) || 0) +
      (Number(bkashAmount) || 0) +
      (Number(nagadAmount) || 0)
    );
  }, [cashAmount, banglaQrAmount, cardAmount, bkashAmount, nagadAmount]);

  const totalTendered = useMemo(() => {
    return Number((appliedWalletBDT + nonWalletTendered).toFixed(2));
  }, [appliedWalletBDT, nonWalletTendered]);

  const remainingDue = useMemo(() => {
    return Math.max(0, Number((netPayable - totalTendered).toFixed(2)));
  }, [netPayable, totalTendered]);

  const changeDue = useMemo(() => {
    return Math.max(0, Number((totalTendered - netPayable).toFixed(2)));
  }, [netPayable, totalTendered]);

  const isDueBlocked = enforceZeroDue && subtotal > 0 && remainingDue > 0.01;

  const activePatientPlans = useMemo(
    () => patientPackages.filter((p) => p.status === 'active' && p.remainingSessions > 0),
    [patientPackages]
  );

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

  const handleUseMaxWallet = () => {
    const maxUse = Math.min(availableWalletBDT, netPayable);
    setWalletAmount(Number(maxUse.toFixed(2)));
    const remainingAfterWallet = Math.max(0, Number((netPayable - maxUse).toFixed(2)));
    if (cashAmount > remainingAfterWallet) {
      setCashAmount(remainingAfterWallet);
    }
  };

  // Quick fill payment (never invent fake Auth/TrxID strings)
  const handleQuickPayFull = (method: 'cash' | 'bangla_qr' | 'card' | 'bkash' | 'nagad') => {
    setWalletAmount(0);
    setCashAmount(0);
    setBanglaQrAmount(0);
    setCardAmount(0);
    setBkashAmount(0);
    setNagadAmount(0);

    if (method === 'cash') setCashAmount(netPayable);
    if (method === 'bangla_qr') setBanglaQrAmount(netPayable);
    if (method === 'card') setCardAmount(netPayable);
    if (method === 'bkash') setBkashAmount(netPayable);
    if (method === 'nagad') setNagadAmount(netPayable);
  };

  const handleCollectAdvanceDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatient) return;
    const amt = Number(depositAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      addToast({
        type: 'warning',
        title: isBn ? 'সঠিক পরিমাণ লিখুন' : 'Invalid Advance Amount',
        description: isBn ? 'অনুগ্রহ করে ০ টাকার বেশি পরিমাণ লিখুন।' : 'Advance deposit must be greater than ৳ 0.',
      });
      return;
    }
    setIsSubmittingDeposit(true);
    try {
      const res = await api.advanceWallet.deposit(selectedPatient.id, {
        amountBDT: amt,
        method: depositMethod,
        branchId: activeBranchId || selectedPatient.branchId || undefined,
        transactionRef: depositRef.trim() || undefined,
        notes: depositNotes.trim() || undefined,
      });
      setPatientWallet(res.wallet);
      setLatestDepositReceipt(res.transaction);
      setIsDepositModalOpen(false);
      setDepositAmount('');
      setDepositRef('');
      setDepositNotes('');
      addToast({
        type: 'success',
        title: isBn ? 'অগ্রিম জমা সফল হয়েছে!' : 'Advance Deposit Collected!',
        description: `${res.transaction.receiptNumber}: ${formatBDT(amt)} added. Available Advance: ${formatBDT(res.wallet.balanceBDT)}`,
      });
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Advance Deposit Failed',
        description: err?.message || 'Could not collect advance deposit.',
      });
    } finally {
      setIsSubmittingDeposit(false);
    }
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

      const findCatalogProcedure = (opts: {
        treatmentId?: string;
        name: string;
        category?: string;
        unitPriceBDT?: number;
      }) => {
        if (opts.treatmentId) {
          const byId = procedureCatalog.find((p) => p.id === opts.treatmentId);
          if (byId) return byId;
        }
        const needle = opts.name.trim().toLowerCase();
        if (!needle) return undefined;

        const catNeedle = (opts.category || '').trim().toLowerCase();
        if (catNeedle) {
          const exactWithCat = procedureCatalog.find(
            (p) => p.name.toLowerCase() === needle && p.category.toLowerCase() === catNeedle
          );
          if (exactWithCat) return exactWithCat;
        }

        if (typeof opts.unitPriceBDT === 'number' && opts.unitPriceBDT > 0) {
          const exactWithPrice = procedureCatalog.find(
            (p) => p.name.toLowerCase() === needle && Math.abs(p.price - opts.unitPriceBDT!) < 0.01
          );
          if (exactWithPrice) return exactWithPrice;
        }

        return (
          procedureCatalog.find((p) => p.name.toLowerCase() === needle) ||
          procedureCatalog.find(
            (p) => p.name.toLowerCase().includes(needle) || needle.includes(p.name.toLowerCase())
          )
        );
      };

      const structuredProcs = latestRx.recommendedProcedureItems || [];
      if (structuredProcs.length > 0) {
        for (const item of structuredProcs) {
          const sessions = Math.max(1, Math.min(99, Math.round(Number(item.sessions || 1))));
          const match = findCatalogProcedure({
            treatmentId: item.treatmentId,
            name: item.name,
            category: item.category,
            unitPriceBDT: item.unitPriceBDT,
          });
          if (match) {
            if (!seenIds.has(match.id)) {
              seenIds.add(match.id);
              matchedCart.push({
                id: match.id,
                type: 'procedure',
                name: match.name,
                nameBn: match.nameBn,
                category: match.category,
                price: match.price,
                quantity: sessions,
                totalSessions: sessions,
              });
            }
          } else if (Number(item.unitPriceBDT || 0) > 0) {
            const fallbackId = item.treatmentId || `custom-rx:${item.name.trim().toLowerCase()}`;
            if (!seenIds.has(fallbackId)) {
              seenIds.add(fallbackId);
              matchedCart.push({
                id: fallbackId,
                type: 'procedure',
                name: item.name.trim(),
                category: item.category || 'Clinical Procedure',
                price: Number(item.unitPriceBDT),
                quantity: sessions,
                totalSessions: sessions,
              });
            }
          }
        }
      } else {
        for (const rawProc of latestRx.recommendedProcedures || []) {
          let cleanName = rawProc.trim();
          let parsedSessions = 1;
          const multiMatch = cleanName.match(/^(.*?)\s*\((\d+)\s*Sessions?\)\s*$/i);
          const singleMatch = cleanName.match(/^(.*?)\s*\(Session\s*(\d+)\)\s*$/i);
          if (multiMatch) {
            cleanName = multiMatch[1].trim();
            parsedSessions = Math.max(1, Math.min(99, parseInt(multiMatch[2], 10) || 1));
          } else if (singleMatch) {
            cleanName = singleMatch[1].trim();
            parsedSessions = Math.max(1, Math.min(99, parseInt(singleMatch[2], 10) || 1));
          }
          if (!cleanName) continue;
          const match = findCatalogProcedure({ name: cleanName });
          if (match && !seenIds.has(match.id)) {
            seenIds.add(match.id);
            matchedCart.push({
              id: match.id,
              type: 'procedure',
              name: match.name,
              nameBn: match.nameBn,
              category: match.category,
              price: match.price,
              quantity: parsedSessions,
              totalSessions: parsedSessions,
            });
          }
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
    if (missingStaffVerification) {
      addToast({
        type: 'warning',
        title: isBn ? 'স্টাফ এমপ্লয়ি আইডি যাচাই করুন' : 'Verify Staff Employee ID',
        description: isBn
          ? 'Staff Own বা Refer ডিসকাউন্ট দিতে আগে Employee ID যাচাই করুন।'
          : 'Please enter and verify the Staff Employee ID before completing checkout.',
      });
      return;
    }
    if (requiresDiscountOtp) {
      addToast({
        type: 'error',
        title: isBn ? 'ম্যানেজার OTP অনুমোদন প্রয়োজন' : 'Manager OTP Clearance Required',
        description: staffMonthlyQuotaBlocked
          ? `Monthly staff discount quota reached (${verifiedStaffInfo?.usedThisMonth}/${verifiedStaffInfo?.monthlyLimit}). Verify Manager OTP before checkout.`
          : `Discount (${discountPercent.toFixed(1)}%) exceeds ${activeDiscountCapPct}% limit. Verify Manager OTP before checkout.`,
      });
      return;
    }

    if (isDueBlocked) {
      addToast({
        type: 'warning',
        title: isBn ? 'বাকি রেখে চিকিৎসা শুরু করা যাবে না' : 'Full Settlement Required (No-Due Rule)',
        description: isBn
          ? `আরো ${formatBDT(remainingDue)} Advance Wallet অথবা Cash/Card/bKash-এ পরিশোধ করুন।`
          : `Remaining due of ${formatBDT(remainingDue)} must be paid via Advance Wallet or Cash/Card/MFS before starting treatment.`,
      });
      return;
    }

    try {
      setIsProcessing(true);

      // Build atomic initialPayments (Wallet applied first, then Cash / Card / bKash / Nagad capped at remaining balance)
      const initialPayments: Array<{ amountBDT: number; method: PaymentMethod; transactionRef?: string }> = [];
      let remainingToAllocate = Number(netPayable.toFixed(2));

      if (appliedWalletBDT > 0 && remainingToAllocate > 0) {
        const walletPortion = Number(Math.min(appliedWalletBDT, remainingToAllocate).toFixed(2));
        if (walletPortion > 0) {
          initialPayments.push({
            amountBDT: walletPortion,
            method: 'wallet',
            transactionRef: 'ADVANCE-WALLET',
          });
          remainingToAllocate = Number((remainingToAllocate - walletPortion).toFixed(2));
        }
      }

      const externalTenders: Array<{ amount: number; method: PaymentMethod; ref?: string }> = [
        { amount: Number(cashAmount) || 0, method: 'cash', ref: 'CASH-COUNTER-POS' },
        { amount: Number(banglaQrAmount) || 0, method: 'bangla_qr', ref: banglaQrRef.trim() || undefined },
        { amount: Number(cardAmount) || 0, method: 'card', ref: cardRef.trim() || undefined },
        { amount: Number(bkashAmount) || 0, method: 'bkash', ref: bkashRef.trim() || undefined },
        { amount: Number(nagadAmount) || 0, method: 'nagad', ref: nagadRef.trim() || undefined },
      ];

      for (const tender of externalTenders) {
        if (tender.amount > 0 && remainingToAllocate > 0) {
          const applied = Number(Math.min(tender.amount, remainingToAllocate).toFixed(2));
          if (applied > 0) {
            initialPayments.push({
              amountBDT: applied,
              method: tender.method,
              transactionRef: tender.ref,
            });
            remainingToAllocate = Number((remainingToAllocate - applied).toFixed(2));
          }
        }
      }

      // 1. Atomic Invoice Creation + Advance Wallet Deduction + Payments + Bundle Session Wallets
      const invoicePayload = {
        patientId: selectedPatient.id,
        branchId: activeBranchId || selectedPatient.branchId || undefined,
        items: cart.map((i) => ({
          description: i.name,
          itemType: i.type,
          inventoryItemId: i.type === 'product' ? i.id : undefined,
          totalSessions: i.totalSessions,
          category: i.category,
          quantity: i.quantity,
          unitPriceBDT: i.price,
        })),
        discountBDT: discountAmount,
        vatPercent: vatPercent,
        discountCategory,
        staffEmployeeId: isStaffDiscountMode ? verifiedStaffInfo?.employeeId : undefined,
        discountApprovalToken:
          requiresManagerClearance && discountApproval ? discountApproval.approvalToken : undefined,
        initialPayments,
        enforceZeroDue,
        createBundleSessions: isBundleOrPackageOrder,
      };

      const updatedInv = await api.invoices.create(invoicePayload);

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

      // Reset cart and tender & refresh live stock counts + patient wallet/sessions
      setCart([]);
      setSelectedReferrerId('');
      setWalletAmount(0);
      setCashAmount(0);
      setBanglaQrAmount(0);
      setBanglaQrRef('');
      setCardAmount(0);
      setCardRef('');
      setBkashAmount(0);
      setBkashRef('');
      setNagadAmount(0);
      setNagadRef('');
      setCreateBundleSessions(false);
      setDiscountValue(0);
      setDiscountType('percentage');
      setDiscountCategory('general');
      setStaffEmployeeIdInput('');
      setVerifiedStaffInfo(null);
      setStaffVerifyError(null);
      setDiscountApproval(null);
      setOtpChallenge(null);
      setManagerOtpCode('');
      setOtpError(null);
      void loadLiveCatalogs();
      void loadPatientFinancials(selectedPatient.id);

      const bundleCount = updatedInv.bundlePackageIds?.length || 0;
      addToast({
        type: 'success',
        title: isBn ? 'বিলিং ও পেমেন্ট সম্পন্ন!' : 'Billing & Payment Completed!',
        description:
          bundleCount > 0
            ? `Invoice #${updatedInv.invoiceNumber} saved. Paid: ${formatBDT(updatedInv.paidAmountBDT)}. Created ${bundleCount} Session Wallet(s).`
            : `Invoice #${updatedInv.invoiceNumber} recorded. Total Paid: ${formatBDT(updatedInv.paidAmountBDT)}`,
      });
    } catch (err: any) {
      if (err?.code === 'DISCOUNT_APPROVAL_REQUIRED') {
        setDiscountApproval(null);
      }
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
              {isBn ? 'বিলিং কাউন্টার' : 'Billing Counter'}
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

            {/* Selected Patient Card + Advance Wallet Strip */}
            {selectedPatient ? (
              <div className="space-y-2.5">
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

                {/* Advance Wallet & Active Session Plans Bar */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                        <Wallet className="w-3.5 h-3.5 text-[#0DA54F]" />
                        <span>{isBn ? 'অ্যাডভান্স ওয়ালেট ব্যালেন্স' : 'Available Advance Wallet'}</span>
                      </span>
                      <p className="text-base font-black text-slate-900 font-mono tabular-nums mt-0.5">
                        {isLoadingWallet ? '...' : formatBDT(availableWalletBDT)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setDepositAmount(remainingDue > 0 ? String(Math.ceil(remainingDue)) : '');
                        setIsDepositModalOpen(true);
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-[#0DA54F] hover:bg-[#0b8841] text-white text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" />
                      <span>{isBn ? 'অ্যাডভান্স জমা' : 'Deposit Advance'}</span>
                    </button>
                  </div>

                  <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col justify-between gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                          <Layers className="w-3.5 h-3.5 text-slate-600" />
                          <span>{isBn ? 'সক্রিয় সেশন প্ল্যান' : 'Active Session Plans'}</span>
                        </span>
                        <p className="text-xs font-semibold text-slate-800 mt-1 truncate">
                          {activePatientPlans.length > 0
                            ? `${activePatientPlans.length} Plan(s) · ${activePatientPlans.reduce(
                                (s, p) => s + Math.max(0, (p.unlockedSessions || 0) - p.completedSessions),
                                0
                              )} Unlocked Session(s)`
                            : isBn
                            ? 'কোনো সক্রিয় সেশন প্ল্যান নেই'
                            : 'No active session plans'}
                        </p>
                      </div>
                      {activePatientPlans.length > 0 && (
                        <button
                          type="button"
                          onClick={() => navigate('/packages/sessions')}
                          className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {isBn ? 'বিস্তারিত / পেমেন্ট' : 'View / Deduct'}
                        </button>
                      )}
                    </div>

                    {activePatientPlans.length > 0 && (
                      <div className="space-y-1.5 pt-2 border-t border-slate-200/80 max-h-[128px] overflow-y-auto pr-0.5">
                        {activePatientPlans.map((plan) => {
                          const dueAmt = Math.max(0, Number(plan.dueAmountBDT || 0));
                          return (
                            <div
                              key={plan.id}
                              className="p-2 rounded-lg bg-white border border-slate-200/90 flex items-center justify-between gap-2 text-[11px]"
                            >
                              <div className="min-w-0">
                                <p className="font-bold text-slate-800 truncate">{plan.packageName}</p>
                                <p className="text-[10px] text-slate-500 font-mono">
                                  {isBn
                                    ? `${plan.completedSessions}/${plan.totalSessions} সম্পন্ন · বাকি ${plan.remainingSessions}`
                                    : `${plan.completedSessions}/${plan.totalSessions} done · ${plan.remainingSessions} left`}
                                  {dueAmt > 0 ? ` · Due ${formatBDT(dueAmt)}` : ' · Paid'}
                                </p>
                              </div>
                              <div className="shrink-0 text-right">
                                {plan.nextSessionDate ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold text-[10px]">
                                    <Clock className="w-3 h-3 text-[#0DA54F]" />
                                    <span>
                                      {isBn ? 'পরের সেশন: ' : 'Next: '}
                                      {formatDateDhaka(plan.nextSessionDate)}
                                    </span>
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 text-slate-500 border border-slate-200 text-[10px]">
                                    {isBn ? 'তারিখ নির্ধারিত নয়' : 'Date not set'}
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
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
                      <div className="flex items-center gap-1.5 text-[10px] text-slate-400 font-mono truncate">
                        <span>
                          {formatBDT(item.price)} × {item.quantity}
                          {item.type === 'procedure' ? (isBn ? ' সেশন' : ' session(s)') : ''}
                        </span>
                        {item.category && (
                          <span className="font-sans text-[10px] text-slate-500 truncate">
                            • {item.category}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateQuantity(item.id, -1)}
                        className="w-5 h-5 rounded bg-white border border-slate-200 flex items-center justify-center font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
                        title={isBn ? 'কমান' : 'Decrease'}
                      >
                        -
                      </button>
                      <input
                        type="number"
                        min={1}
                        max={item.type === 'product' && typeof item.maxStock === 'number' ? item.maxStock : 99}
                        value={item.quantity}
                        onChange={(e) => setExactQuantity(item.id, parseInt(e.target.value, 10))}
                        aria-label={`${item.name} quantity`}
                        className="w-9 h-5 font-mono font-bold text-xs text-slate-800 text-center bg-white border border-slate-200 rounded focus:outline-none focus:ring-1 focus:ring-[#0DA54F]"
                      />
                      <button
                        type="button"
                        onClick={() => updateQuantity(item.id, 1)}
                        className="w-5 h-5 rounded bg-white border border-slate-200 flex items-center justify-center font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
                        title={isBn ? 'বাড়ান' : 'Increase'}
                      >
                        +
                      </button>
                      <button
                        type="button"
                        onClick={() => removeFromCart(item.id)}
                        className="p-1 text-slate-400 hover:text-rose-600 ml-0.5 cursor-pointer"
                        title={isBn ? 'মুছে ফেলুন' : 'Remove'}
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

              {/* Discount Category (General vs Staff Own vs Staff Refer) & Input */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-slate-600">
                  <span className="text-[11px] font-semibold text-slate-700 shrink-0">
                    {isBn ? 'ডিসকাউন্ট ধরন:' : 'Discount Mode:'}
                  </span>
                  <select
                    aria-label="Discount category"
                    value={discountCategory}
                    onChange={(e) => handleDiscountCategoryChange(e.target.value as StaffDiscountCategory)}
                    className="px-2 py-1 rounded border border-slate-200 bg-white text-slate-700 text-[11px] font-semibold focus:outline-none focus:ring-1 focus:ring-[#0DA54F] cursor-pointer"
                  >
                    <option value="general">{isBn ? 'সাধারণ ডিসকাউন্ট' : 'General Discount'}</option>
                    <option value="staff_own">{isBn ? 'স্টাফ ডিসকাউন্ট — Own' : 'Staff Discount — Own'}</option>
                    <option value="staff_refer">{isBn ? 'স্টাফ ডিসকাউন্ট — Refer' : 'Staff Discount — Refer'}</option>
                  </select>
                </div>

                {/* Employee ID Verification Panel when Staff Own or Staff Refer is selected */}
                {isStaffDiscountMode && (
                  <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/90 space-y-2">
                    <div className="flex items-center justify-between text-[10px] text-slate-500">
                      <span className="font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1">
                        <BadgeCheck className="w-3.5 h-3.5 text-[#0DA54F]" />
                        <span>
                          {discountCategory === 'staff_own' ? 'Staff Own Verification' : 'Staff Refer Verification'}
                        </span>
                      </span>
                      <span className="font-mono">
                        Cap {activeDiscountCapPct}% · Quota {activeMonthlyLimit === 0 ? '∞' : `${activeMonthlyLimit}/mo`}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={staffEmployeeIdInput}
                        onChange={(e) => {
                          const val = e.target.value;
                          setStaffEmployeeIdInput(val);
                          setStaffVerifyError(null);
                          if (verifiedStaffInfo && val.trim().toUpperCase() !== verifiedStaffInfo.employeeId.toUpperCase()) {
                            setVerifiedStaffInfo(null);
                            setDiscountApproval(null);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleVerifyStaffId();
                          }
                        }}
                        placeholder={isBn ? 'Employee ID দিন (যেমন EMP-1001)' : 'Enter Staff Employee ID (e.g. EMP-1001)'}
                        className="flex-1 px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg font-mono text-xs uppercase text-slate-900 focus:outline-none focus:ring-1 focus:ring-[#0DA54F]"
                      />
                      <button
                        type="button"
                        onClick={() => void handleVerifyStaffId()}
                        disabled={isVerifyingStaff || !staffEmployeeIdInput.trim()}
                        className="px-3 py-1.5 rounded-lg bg-[#0DA54F] hover:bg-[#0b8841] disabled:bg-slate-300 text-white text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {isVerifyingStaff ? 'Checking...' : isBn ? 'যাচাই' : 'Verify ID'}
                      </button>
                    </div>

                    {staffVerifyError && (
                      <p className="text-[10px] font-semibold text-rose-700 flex items-center gap-1">
                        <AlertCircle className="w-3 h-3 shrink-0" />
                        <span>{staffVerifyError}</span>
                      </p>
                    )}

                    {verifiedStaffInfo && (
                      <div
                        className={`px-2.5 py-1.5 rounded-lg border text-[11px] flex items-center justify-between gap-2 ${
                          verifiedStaffInfo.monthlyLimitExceeded
                            ? 'bg-amber-50 border-amber-200 text-amber-900'
                            : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="font-bold truncate">
                            {verifiedStaffInfo.fullName}{' '}
                            <span className="font-mono text-[10px] font-semibold">({verifiedStaffInfo.employeeId})</span>
                          </p>
                          <p className="text-[10px] opacity-80 truncate">
                            {verifiedStaffInfo.department || verifiedStaffInfo.designation || verifiedStaffInfo.branchName || 'Verified Staff'}
                          </p>
                        </div>
                        <div className="text-right shrink-0 font-mono text-[10px]">
                          <span className={verifiedStaffInfo.monthlyLimitExceeded ? 'font-bold text-rose-700' : 'font-bold text-emerald-800'}>
                            {verifiedStaffInfo.monthlyLimit > 0
                              ? `${verifiedStaffInfo.usedThisMonth}/${verifiedStaffInfo.monthlyLimit} used`
                              : `${verifiedStaffInfo.usedThisMonth} used`}
                          </span>
                          <span className="block opacity-75">this month</span>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 text-slate-600">
                  <span className="flex items-center gap-1 shrink-0">
                    <BadgePercent className="w-3.5 h-3.5 text-amber-600" />
                    <span>{isBn ? 'ডিসকাউন্ট:' : 'Discount:'}</span>
                    {!isDiscountApprover && (
                      <span className="text-[10px] text-slate-400">(Max {activeDiscountCapPct}%)</span>
                    )}
                  </span>

                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Discount type"
                      value={discountType}
                      onChange={(e) => handleDiscountTypeChange(e.target.value as 'percentage' | 'amount')}
                      className="px-2 py-1 rounded border border-slate-200 bg-white text-slate-700 text-[11px] font-semibold focus:outline-none focus:ring-1 focus:ring-[#0DA54F] cursor-pointer"
                    >
                      <option value="percentage">Percentage (%)</option>
                      <option value="amount">Amount (৳)</option>
                    </select>

                    <div className="relative flex items-center">
                      <input
                        type="number"
                        min="0"
                        max={discountType === 'percentage' ? 100 : undefined}
                        step="any"
                        value={discountValue || ''}
                        onChange={(e) => {
                          const raw = Math.max(0, Number(e.target.value) || 0);
                          setDiscountValue(discountType === 'percentage' ? Math.min(100, raw) : raw);
                        }}
                        placeholder="0"
                        className={`w-20 text-right pl-2 pr-5 py-1 rounded border font-mono text-xs focus:outline-none focus:ring-1 ${
                          exceedsDiscountLimit
                            ? 'border-rose-400 bg-rose-50 text-rose-700 focus:ring-rose-500'
                            : 'border-slate-200 focus:ring-[#0DA54F]'
                        }`}
                      />
                      <span className="absolute right-1.5 text-[10px] font-bold text-slate-400 pointer-events-none">
                        {discountType === 'percentage' ? '%' : '৳'}
                      </span>
                    </div>
                  </div>
                </div>

                {discountAmount > 0 && subtotal > 0 && (
                  <p className="text-[10px] text-slate-500 text-right font-mono">
                    {discountType === 'percentage'
                      ? `= -${formatBDT(discountAmount)} (${discountPercent}%)`
                      : `= -${formatBDT(discountAmount)} (${discountPercent.toFixed(2)}%)`}
                  </p>
                )}

                {requiresManagerClearance && !hasValidOtpApproval && (
                  <div className="mt-2 p-3 rounded-xl border border-amber-200 bg-amber-50/80 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2">
                        <ShieldCheck className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                        <div>
                          <p className="text-[11px] font-bold text-slate-900">
                            {isBn ? 'ম্যানেজার OTP অনুমোদন প্রয়োজন' : 'Manager OTP Clearance Required'}
                          </p>
                          <p className="text-[10px] text-amber-800">
                            {exceedsDiscountLimit
                              ? `${discountPercent.toFixed(1)}% ${
                                  isBn ? `ডিসকাউন্ট আপনার ${activeDiscountCapPct}% সীমার বেশি।` : `exceeds ${activeDiscountCapPct}% limit.`
                                }`
                              : `Monthly ${discountCategory === 'staff_own' ? 'Staff Own' : 'Staff Refer'} quota (${verifiedStaffInfo?.usedThisMonth}/${verifiedStaffInfo?.monthlyLimit}) reached for ${verifiedStaffInfo?.employeeId}.`}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label="Select Manager for OTP Approval"
                        value={selectedApproverId}
                        onChange={(e) => {
                          setSelectedApproverId(e.target.value);
                          setOtpError(null);
                        }}
                        disabled={isLoadingApprovers || isRequestingOtp}
                        className="flex-1 min-w-0 px-2 py-1.5 text-[11px] font-medium text-slate-700 bg-white border border-amber-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-amber-500"
                      >
                        {isLoadingApprovers ? (
                          <option value="">Loading managers...</option>
                        ) : discountApprovers.length === 0 ? (
                          <option value="">No active managers found</option>
                        ) : (
                          discountApprovers.map((mgr) => (
                            <option key={mgr.id} value={mgr.id}>
                              {mgr.name} ({mgr.role.replace('_', ' ')}) · {mgr.maskedPhone}
                            </option>
                          ))
                        )}
                      </select>
                      <button
                        type="button"
                        onClick={handleRequestManagerOtp}
                        disabled={isRequestingOtp || !selectedApproverId}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:bg-slate-300 text-white text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                      >
                        {isRequestingOtp
                          ? 'Sending...'
                          : otpChallenge
                          ? isBn
                            ? 'পুনরায় OTP'
                            : 'Resend OTP'
                          : isBn
                          ? 'OTP পাঠান'
                          : 'Send OTP'}
                      </button>
                    </div>

                    {otpChallenge && (
                      <div className="space-y-2 pt-1.5 border-t border-amber-200/80">
                        <div className="flex items-center justify-between text-[10px] text-slate-600">
                          <span>
                            Sent to <strong className="text-slate-800">{otpChallenge.approverName}</strong> ({otpChallenge.maskedPhone})
                          </span>
                          <span className="font-mono text-slate-500">Valid {otpChallenge.expiresInMinutes}m</span>
                        </div>

                        <GlassyOtpPanel
                          variant="compact"
                          value={managerOtpCode}
                          onChange={setManagerOtpCode}
                          phase={otpPhase}
                          errorMessage={otpError}
                          onClearError={() => setOtpError(null)}
                          onSubmit={handleVerifyManagerOtp}
                          previewOtp={otpChallenge.previewOtp}
                          submitLabel="Verify OTP"
                          verifyingLabel="Verifying..."
                          disabled={isVerifyingOtp && otpPhase === 'idle'}
                          isBn={isBn}
                        />
                      </div>
                    )}

                    {!otpChallenge && otpError && (
                      <p className="text-[10px] font-semibold text-rose-700 flex items-center gap-1">
                        <AlertCircle className="w-3 h-3 shrink-0" />
                        <span>{otpError}</span>
                      </p>
                    )}
                  </div>
                )}

                {requiresManagerClearance && hasValidOtpApproval && discountApproval && (
                  <div className="mt-2 px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50 flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-1.5 text-emerald-800">
                      <CheckCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>
                        OTP Approved by <strong>{discountApproval.approverName}</strong> (up to{' '}
                        <span className="font-mono">{discountApproval.authorizedDiscountPercent}%</span>)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDiscountApproval(null)}
                      className="text-[10px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer shrink-0"
                    >
                      Reset
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between text-slate-900 font-bold text-sm pt-1 border-t border-slate-100">
                <span>Net Payable:</span>
                <span className="font-mono text-[#0DA54F]">{formatBDT(netPayable)}</span>
              </div>
            </div>

            {/* Multi-Treatment Session Plan Option */}
            {showBundleOption && (
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/80 space-y-1.5">
                <label className="flex items-start gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={createBundleSessions}
                    onChange={(e) => setCreateBundleSessions(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-[#0DA54F] rounded cursor-pointer"
                  />
                  <div className="text-xs leading-snug">
                    <span className="font-bold text-slate-900 block">
                      {isBn
                        ? 'মাল্টি-ট্রিটমেন্ট সেশন প্ল্যান হিসেবে সংরক্ষণ করুন'
                        : 'Save Treatments as Multi-Treatment Session Plan'}
                    </span>
                    <span className="text-[11px] text-slate-600">
                      {isBn
                        ? `মোট ${totalProcedureSessions}টি সেশনের জন্য আলাদা Session Wallet তৈরি হবে ও জমা করা Advance অনুযায়ী সেশন আনলক হবে।`
                        : `Creates proportional Session Wallets for all ${totalProcedureSessions} treatment sessions; partial advance payment allowed.`}
                    </span>
                  </div>
                </label>
              </div>
            )}

            {/* Split Payment Form */}
            <div className="pt-2 border-t border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                  Split Payment Methods:
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleQuickPayFull('cash')}
                    className="text-[10px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 px-1.5 py-0.5 rounded cursor-pointer"
                  >
                    All Cash
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickPayFull('bkash')}
                    className="text-[10px] font-bold bg-rose-50 hover:bg-rose-100 text-rose-700 px-1.5 py-0.5 rounded cursor-pointer"
                  >
                    All bKash
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickPayFull('card')}
                    className="text-[10px] font-bold bg-blue-50 hover:bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded cursor-pointer"
                  >
                    All Card
                  </button>
                </div>
              </div>

              {/* Advance Wallet Input */}
              {selectedPatient && (
                <div className="p-2.5 rounded-lg border border-emerald-200 bg-emerald-50/50 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-emerald-900 flex items-center gap-1">
                      <Wallet className="w-3.5 h-3.5 text-[#0DA54F]" />
                      <span>{isBn ? 'অ্যাডভান্স ওয়ালেট থেকে কাটুন:' : 'Advance Wallet:'}</span>
                    </span>
                    <span className="font-mono font-bold text-emerald-800 tabular-nums">
                      Avail: {formatBDT(availableWalletBDT)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min="0"
                      max={Math.min(availableWalletBDT, netPayable)}
                      step="any"
                      disabled={availableWalletBDT <= 0 || netPayable <= 0}
                      value={walletAmount || ''}
                      onChange={(e) => {
                        const raw = Math.max(0, Number(e.target.value) || 0);
                        setWalletAmount(Math.min(raw, availableWalletBDT, netPayable));
                      }}
                      placeholder={availableWalletBDT > 0 ? '৳ 0' : isBn ? 'ব্যালেন্স নেই' : 'No Advance Balance'}
                      className="flex-1 px-2.5 py-1.5 bg-white border border-emerald-200 rounded-lg font-mono text-xs tabular-nums disabled:bg-slate-100 disabled:text-slate-400"
                    />
                    {availableWalletBDT > 0 && netPayable > 0 && (
                      <button
                        type="button"
                        onClick={handleUseMaxWallet}
                        className="px-2.5 py-1.5 rounded-lg bg-[#0DA54F] hover:bg-[#0b8841] text-white text-[11px] font-bold whitespace-nowrap cursor-pointer"
                      >
                        {isBn ? 'সর্বোচ্চ ব্যবহার' : 'Use Max'}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Cash Input */}
              <div className="flex items-center gap-2 text-xs">
                <span className="w-[74px] shrink-0 font-medium text-slate-600">Cash:</span>
                <input
                  type="number"
                  min="0"
                  value={cashAmount || ''}
                  onChange={(e) => setCashAmount(Number(e.target.value) || 0)}
                  placeholder="৳ 0"
                  className="flex-1 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-mono text-xs tabular-nums"
                />
              </div>

              {/* Bangla QR Input & Ref */}
              <div className="flex items-center gap-2 text-xs">
                <span className="w-[74px] shrink-0 text-emerald-700 font-bold">Bangla QR:</span>
                <input
                  type="number"
                  min="0"
                  value={banglaQrAmount || ''}
                  onChange={(e) => setBanglaQrAmount(Number(e.target.value) || 0)}
                  placeholder="৳ 0"
                  className="flex-1 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-mono text-xs tabular-nums"
                />
                <input
                  type="text"
                  value={banglaQrRef}
                  onChange={(e) => setBanglaQrRef(e.target.value)}
                  placeholder="TrxID #"
                  className="w-24 px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] font-mono"
                />
              </div>

              {/* Card Input & Auth Code */}
              <div className="flex items-center gap-2 text-xs">
                <span className="w-[74px] shrink-0 font-medium text-slate-600">Card:</span>
                <input
                  type="number"
                  min="0"
                  value={cardAmount || ''}
                  onChange={(e) => setCardAmount(Number(e.target.value) || 0)}
                  placeholder="৳ 0"
                  className="flex-1 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-mono text-xs tabular-nums"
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
                <span className="w-[74px] shrink-0 text-rose-600 font-bold">bKash:</span>
                <input
                  type="number"
                  min="0"
                  value={bkashAmount || ''}
                  onChange={(e) => setBkashAmount(Number(e.target.value) || 0)}
                  placeholder="৳ 0"
                  className="flex-1 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-mono text-xs tabular-nums"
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
                <span className="w-[74px] shrink-0 text-amber-600 font-bold">Nagad:</span>
                <input
                  type="number"
                  min="0"
                  value={nagadAmount || ''}
                  onChange={(e) => setNagadAmount(Number(e.target.value) || 0)}
                  placeholder="৳ 0"
                  className="flex-1 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-mono text-xs tabular-nums"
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
                {appliedWalletBDT > 0 && (
                  <div className="flex items-center justify-between text-emerald-700 font-medium">
                    <span>Advance Wallet Deducted:</span>
                    <span className="font-mono font-bold tabular-nums">{formatBDT(appliedWalletBDT)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between text-slate-600">
                  <span>Total Settled (Wallet + Cash/MFS):</span>
                  <span className="font-mono font-bold text-slate-800 tabular-nums">{formatBDT(totalTendered)}</span>
                </div>
                {remainingDue > 0 && (
                  <div
                    className={`flex items-center justify-between font-semibold ${
                      isDueBlocked ? 'text-rose-700' : 'text-amber-700'
                    }`}
                  >
                    <span>
                      {isDueBlocked
                        ? isBn
                          ? 'বাকি (অনুমোদিত নয়):'
                          : 'Remaining Shortfall (Required Now):'
                        : isBn
                        ? 'সেশন প্ল্যানে বকেয়া:'
                        : 'Session Plan Due Balance:'}
                    </span>
                    <span className="font-mono tabular-nums">{formatBDT(remainingDue)}</span>
                  </div>
                )}
                {changeDue > 0 && (
                  <div className="flex items-center justify-between text-emerald-700 font-semibold">
                    <span>Cash Change to Return:</span>
                    <span className="font-mono tabular-nums">{formatBDT(changeDue)}</span>
                  </div>
                )}
              </div>

              {isDueBlocked && (
                <div className="p-2.5 rounded-xl border border-rose-200 bg-rose-50 text-[11px] text-rose-900 flex items-start gap-2">
                  <Lock className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">
                      {isBn
                        ? 'বাকি (Due) রেখে চিকিৎসা শুরু করা যাবে না'
                        : 'Strict No-Due Rule: Full Payment Required'}
                    </p>
                    <p className="text-rose-800 mt-0.5">
                      {isBn
                        ? `অনুগ্রহ করে অবশিষ্ট ${formatBDT(remainingDue)} Advance Wallet অথবা Cash/Card/bKash-এ পরিশোধ করুন${
                            showBundleOption ? ' অথবা Multi-Treatment Session Plan চালু করুন' : ''
                          }।`
                        : `Collect the remaining ${formatBDT(remainingDue)} via Advance Wallet or Cash/Card/MFS${
                            showBundleOption ? ', or enable Multi-Treatment Session Plan above' : ''
                          } to proceed.`}
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Complete Checkout Button */}
            <button
              onClick={handleCompleteCheckout}
              disabled={
                isProcessing ||
                cart.length === 0 ||
                requiresDiscountOtp ||
                missingStaffVerification ||
                isDueBlocked
              }
              className={`w-full py-3 px-4 rounded-xl text-xs font-bold text-white flex items-center justify-center gap-2 transition-all shadow-sm ${
                isProcessing ||
                cart.length === 0 ||
                requiresDiscountOtp ||
                missingStaffVerification ||
                isDueBlocked
                  ? 'bg-slate-300 cursor-not-allowed'
                  : 'bg-[#0DA54F] hover:bg-[#0b8841] cursor-pointer'
              }`}
            >
              <Receipt className="w-4 h-4" />
              <span>
                {isProcessing
                  ? 'Processing Payments...'
                  : missingStaffVerification
                  ? isBn
                    ? 'স্টাফ Employee ID যাচাই করুন'
                    : 'Verify Staff Employee ID to Continue'
                  : requiresDiscountOtp
                  ? isBn
                    ? 'চেকআউট করতে ম্যানেজার OTP যাচাই করুন'
                    : 'Verify Manager OTP to Checkout'
                  : isDueBlocked
                  ? isBn
                    ? `সম্পূর্ণ ${formatBDT(remainingDue)} পরিশোধ করুন`
                    : `Pay Remaining ${formatBDT(remainingDue)} to Start`
                  : isBn
                  ? 'বিল সম্পন্ন করুন ও রসিদ প্রিন্ট'
                  : 'Complete Checkout & Print Receipt'}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Collect Advance Deposit Modal */}
      {isDepositModalOpen && selectedPatient && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="p-4 border-b border-slate-100 bg-slate-50 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Wallet className="w-4 h-4 text-[#0DA54F]" />
                <h3 className="text-sm font-bold text-slate-900">
                  {isBn ? 'অ্যাডভান্স ওয়ালেট জমা (Prepaid Advance)' : 'Collect Patient Advance Deposit'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsDepositModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCollectAdvanceDeposit} className="p-5 space-y-4 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                <div>
                  <p className="font-bold text-slate-900">{selectedPatient.name}</p>
                  <p className="text-[11px] text-slate-500 font-mono">{selectedPatient.phone}</p>
                </div>
                <div className="text-right">
                  <span className="text-[10px] text-slate-500 block">Current Balance</span>
                  <span className="font-mono font-bold text-[#0DA54F] tabular-nums">
                    {formatBDT(availableWalletBDT)}
                  </span>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isBn ? 'জমার পরিমাণ (৳ BDT) *' : 'Advance Deposit Amount (৳ BDT) *'}
                </label>
                <input
                  type="number"
                  min="1"
                  step="any"
                  required
                  value={depositAmount}
                  onChange={(e) => setDepositAmount(e.target.value)}
                  placeholder="e.g. 10000"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono text-sm font-bold text-slate-900 focus:outline-none focus:border-[#0DA54F]"
                  autoFocus
                />
                <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                  {[2000, 5000, 10000, 20000].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setDepositAmount(String(preset))}
                      className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 hover:bg-emerald-50 hover:border-emerald-200 font-mono text-[11px] font-semibold text-slate-700 cursor-pointer"
                    >
                      ৳ {preset.toLocaleString('en-US')}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isBn ? 'পেমেন্ট মাধ্যম' : 'Collection Method'}
                </label>
                <select
                  value={depositMethod}
                  onChange={(e) => setDepositMethod(e.target.value as any)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-medium text-slate-800"
                >
                  <option value="cash">Cash (Counter Drawer)</option>
                  <option value="bangla_qr">Bangla QR</option>
                  <option value="card">Card (POS Terminal)</option>
                  <option value="bkash">bKash Merchant</option>
                  <option value="nagad">Nagad</option>
                  <option value="bank_transfer">Bank Transfer (EFT)</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isBn ? 'ট্রানজেকশন রেফারেন্স (ঐচ্ছিক)' : 'Transaction Reference (Optional)'}
                </label>
                <input
                  type="text"
                  value={depositRef}
                  onChange={(e) => setDepositRef(e.target.value)}
                  placeholder="TrxID / POS Auth #"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-mono text-slate-800"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isBn ? 'নোট (ঐচ্ছিক)' : 'Notes (Optional)'}
                </label>
                <input
                  type="text"
                  value={depositNotes}
                  onChange={(e) => setDepositNotes(e.target.value)}
                  placeholder="e.g. Advance booking for multi-session skin treatment"
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-slate-800"
                />
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsDepositModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 text-slate-600 font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  {isBn ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingDeposit}
                  className="px-4 py-2 rounded-lg bg-[#0DA54F] hover:bg-[#0b8841] disabled:bg-slate-300 text-white font-bold cursor-pointer"
                >
                  {isSubmittingDeposit ? 'Saving...' : isBn ? 'জমা করুন ও রসিদ দেখুন' : 'Collect Advance & Print Receipt'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Advance Deposit Receipt Modal */}
      {latestDepositReceipt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between no-print">
              <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                Advance Wallet Receipt • {latestDepositReceipt.receiptNumber}
              </span>
              <button
                type="button"
                onClick={() => setLatestDepositReceipt(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs text-slate-800">
              <div className="text-center border-b border-slate-200 pb-3">
                <h3 className="text-base font-black text-slate-900">SUO XI Hospital (Skin Care)</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">Patient Prepaid Advance Deposit Receipt</p>
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-500">Receipt No:</span>
                  <span className="font-mono font-bold text-slate-900">{latestDepositReceipt.receiptNumber}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Date:</span>
                  <span className="font-mono">{formatDateDhaka(latestDepositReceipt.createdAt)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Patient:</span>
                  <span className="font-bold text-slate-900">{latestDepositReceipt.patientName || selectedPatient?.name}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Mobile:</span>
                  <span className="font-mono">{latestDepositReceipt.patientPhone || selectedPatient?.phone}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Method:</span>
                  <span className="font-semibold uppercase">{latestDepositReceipt.method.replace('_', ' ')}</span>
                </div>
                {latestDepositReceipt.transactionRef && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">Reference:</span>
                    <span className="font-mono">{latestDepositReceipt.transactionRef}</span>
                  </div>
                )}
              </div>

              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 space-y-1">
                <div className="flex justify-between text-xs font-bold text-emerald-900">
                  <span>Advance Deposited:</span>
                  <span className="font-mono tabular-nums">{formatBDT(latestDepositReceipt.amountBDT)}</span>
                </div>
                <div className="flex justify-between text-sm font-black text-[#0DA54F] pt-1 border-t border-emerald-200/80">
                  <span>Total Available Advance:</span>
                  <span className="font-mono tabular-nums">{formatBDT(latestDepositReceipt.balanceAfterBDT)}</span>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 no-print">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLatestDepositReceipt(null)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 text-slate-700 font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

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
