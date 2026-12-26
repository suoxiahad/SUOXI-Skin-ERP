import React, { useState, useEffect, useMemo } from 'react';
import {
  Calendar,
  Search,
  RefreshCw,
  Printer,
  Download,
  Filter,
  DollarSign,
  TrendingUp,
  Receipt,
  Sparkles,
  ShoppingBag,
  Stethoscope,
  CheckCircle2,
  Clock,
  ArrowRight,
  Eye,
  Building2,
  FileSpreadsheet,
  Layers,
  BadgeCheck,
  Wallet,
  RotateCcw,
} from 'lucide-react';
import { useApp } from '../../../context/AppContext.tsx';
import { api } from '../../../api/client.ts';
import type { AdvanceWalletTransaction, InventoryItem, Invoice, InvoiceRefund } from '../../../types/index.ts';
import { formatDateDhaka } from '../../../utils/format.ts';
import { TableSkeleton } from '../../common/Skeleton.tsx';
import { A4InvoiceModal } from './A4InvoiceModal.tsx';
import { ReportPrintHeader, ReportPrintFooter } from '../../common/ReportPrintHeader.tsx';

type DateFilterPreset = 'today' | 'yesterday' | 'this_week' | 'this_month' | 'all' | 'custom';
type ActiveTab = 'summary' | 'treatment_wise' | 'product_wise' | 'staff_discounts' | 'cash_ledger';

export const formatTableNumber = (val: number | undefined | null): string => {
  if (val === undefined || val === null || isNaN(val)) return '0';
  return Math.round(val).toLocaleString('en-US');
};

interface TreatmentReportRow {
  slNo: number;
  treatmentName: string;
  pricePerSession: number;
  totalSessionSales: number;
  totalValue: number;
  discount: number;
  netRevenue: number;
}

interface ProductReportRow {
  slNo: number;
  productName: string;
  pricePerQty: number;
  totalSaleQty: number;
  totalValue: number;
  discount: number;
  netRevenue: number;
}

export const SalesReportView: React.FC = () => {
  const { addToast, language, branches, activeBranchId, currentUser, setCurrentView } = useApp();
  const isBn = language === 'bn';

  const [activeTab, setActiveTab] = useState<ActiveTab>('summary');
  const [printMode, setPrintMode] = useState<'active_tab' | 'invoices_only'>('active_tab');
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [refunds, setRefunds] = useState<InvoiceRefund[]>([]);
  const [advanceTransactions, setAdvanceTransactions] = useState<AdvanceWalletTransaction[]>([]);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [allowDataExport, setAllowDataExport] = useState(true);

  // Date Filter State
  const [datePreset, setDatePreset] = useState<DateFilterPreset>('all');
  const [customStartDate, setCustomStartDate] = useState<string>('');
  const [customEndDate, setCustomEndDate] = useState<string>('');

  // Search & Branch Filter
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedBranch, setSelectedBranch] = useState(activeBranchId && activeBranchId !== 'all' ? activeBranchId : 'all');
  const [staffDiscountTypeFilter, setStaffDiscountTypeFilter] = useState<'all' | 'staff_own' | 'staff_refer'>('all');

  useEffect(() => {
    if (activeBranchId && activeBranchId !== 'all') {
      setSelectedBranch(activeBranchId);
    }
  }, [activeBranchId]);

  // Selected Invoice for A4 Preview Modal
  const [selectedInvoiceForA4, setSelectedInvoiceForA4] = useState<Invoice | null>(null);

  // Dhaka Timezone Date Calculations
  const now = new Date();
  const todayDhakaStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(now);

  const yest = new Date(now);
  yest.setDate(yest.getDate() - 1);
  const yesterdayDhakaStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(yest);

  const weekAgo = new Date(now);
  weekAgo.setDate(weekAgo.getDate() - 6);
  const weekAgoDhakaStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(weekAgo);

  const currentMonthPrefix = todayDhakaStr.slice(0, 7);

  const fetchInvoices = async () => {
    setIsLoading(true);
    try {
      const [list, refList, invList, advList] = await Promise.all([
        api.invoices.list(),
        api.invoices.listRefunds().catch(() => [] as InvoiceRefund[]),
        api.inventory.list().catch(() => [] as InventoryItem[]),
        api.advanceWallet.listTransactions().catch(() => [] as AdvanceWalletTransaction[]),
      ]);
      setInvoices(list);
      setRefunds(refList);
      setInventoryItems(invList);
      setAdvanceTransactions(advList);
    } catch (err: unknown) {
      addToast({
        type: 'error',
        title: isBn ? 'ইনভয়েস লোড ব্যর্থ' : 'Failed to load invoices',
        description: (err as Error).message,
      });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchInvoices();
    api.settings
      .getPolicySummary()
      .then((p) => setAllowDataExport(p.allowDataExport))
      .catch(() => undefined);
  }, []);

  const matchesDateRange = (isoDateTime?: string): boolean => {
    const d = isoDateTime ? isoDateTime.slice(0, 10) : '';
    if (!d) return datePreset === 'all';
    if (datePreset === 'today') return d === todayDhakaStr;
    if (datePreset === 'yesterday') return d === yesterdayDhakaStr;
    if (datePreset === 'this_week') return d >= weekAgoDhakaStr && d <= todayDhakaStr;
    if (datePreset === 'this_month') return d.startsWith(currentMonthPrefix);
    if (datePreset === 'custom') {
      if (customStartDate && d < customStartDate) return false;
      if (customEndDate && d > customEndDate) return false;
      return true;
    }
    return true;
  };

  // Non-void invoices filtered by Branch (all dates, used for Payment-Date cash collection tracking)
  const branchValidInvoices = useMemo(() => {
    return invoices.filter((inv) => {
      if (inv.status === 'void') return false;
      if (selectedBranch !== 'all' && inv.branchId !== selectedBranch && inv.branchName !== selectedBranch) {
        return false;
      }
      return true;
    });
  }, [invoices, selectedBranch]);

  // Filter invoices by Date Range & Branch (Invoice Booked Date)
  const filteredInvoices = useMemo(() => {
    return branchValidInvoices.filter((inv) => {
      if (!inv.createdAt) return true;
      return matchesDateRange(inv.createdAt);
    });
  }, [branchValidInvoices, datePreset, todayDhakaStr, yesterdayDhakaStr, weekAgoDhakaStr, currentMonthPrefix, customStartDate, customEndDate]);

  // Classification Helper: Trust explicit itemType first, then fallback to description keywords for legacy rows
  const classifyInvoiceItem = (it: Invoice['items'][number]): 'product' | 'package' | 'procedure' => {
    if (it.itemType === 'product' || it.inventoryItemId) return 'product';
    if (it.itemType === 'package') return 'package';
    if (it.itemType === 'procedure') return 'procedure';
    const d = (it.description || '').toLowerCase().trim();
    if (d.includes('package') || d.includes('session pack')) return 'package';
    if (
      (d === 'hair remover' && it.unitPriceBDT < 3500) ||
      d.includes('sunscreen') ||
      d.includes('cream') ||
      d.includes('serum') ||
      d.includes('gel') ||
      d.includes('cleanser') ||
      d.includes('balm') ||
      d.includes('lotion') ||
      d.includes('wash') ||
      d.includes('cosmelan') ||
      d.includes('sku') ||
      d.includes('ampoule') ||
      d.includes('mask') ||
      d.includes('moisturizer') ||
      d.includes('solution') ||
      d.includes('powder')
    ) {
      return 'product';
    }
    return 'procedure';
  };

  const inventoryCostById = useMemo(() => {
    const map = new Map<string, number>();
    inventoryItems.forEach((it) => map.set(it.id, Number(it.unitCostBDT || 0)));
    return map;
  }, [inventoryItems]);

  const inventoryCostByName = useMemo(() => {
    const map = new Map<string, number>();
    inventoryItems.forEach((it) => map.set(it.name.trim().toLowerCase(), Number(it.unitCostBDT || 0)));
    return map;
  }, [inventoryItems]);

  // 1. Sales Report Summary + Payment-Date Cash Collection & Advance Ledger
  const { salesSummary, cashLedgerRows, periodRefunds } = useMemo(() => {
    let totalAestheticIncome = 0;
    let packageSales = 0;
    let totalDiscount = 0;
    let netPatientRevenue = 0;
    let productSales = 0;
    let retailCogs = 0;
    let totalDue = 0;

    // Booked revenue metrics from invoices created in selected date range
    filteredInvoices.forEach((inv) => {
      let invAestheticGross = 0;
      let invAestheticDiscount = 0;
      let invProductTotal = 0;

      inv.items.forEach((it) => {
        const itemGross = it.quantity * it.unitPriceBDT;
        const itemDisc = it.discountBDT || 0;
        const kind = classifyInvoiceItem(it);

        if (kind === 'product') {
          invProductTotal += itemGross - itemDisc;
          const unitCost =
            (it.inventoryItemId ? inventoryCostById.get(it.inventoryItemId) : undefined) ??
            inventoryCostByName.get(it.description.trim().toLowerCase()) ??
            0;
          retailCogs += unitCost * it.quantity;
        } else {
          if (kind === 'package') {
            packageSales += Math.max(0, itemGross - itemDisc);
          }
          invAestheticGross += itemGross;
          invAestheticDiscount += itemDisc;
        }
      });

      const overallInvDiscount = inv.discountBDT || 0;
      const extraDiscount = Math.max(0, overallInvDiscount - invAestheticDiscount);

      totalAestheticIncome += invAestheticGross;
      totalDiscount += invAestheticDiscount + extraDiscount;
      productSales += invProductTotal;
      totalDue += inv.dueAmountBDT || 0;
    });

    // Payment-Date Cash / Bank / MFS Collection across ALL branch invoices (captures prior-day Due Received today!)
    let sameDayCashReceived = 0;
    let dueReceived = 0;
    let advanceDeposits = 0;
    let advanceRedeemed = 0;
    const channelTotals = {
      cash: 0,
      bangla_qr: 0,
      card: 0,
      bkash: 0,
      nagad: 0,
      bank_transfer: 0,
    };

    const ledger: Array<{
      id: string;
      paidAt: string;
      receiptNumber: string;
      entryType: 'same_day_sale' | 'due_recovery' | 'advance_deposit' | 'wallet_redemption';
      invoice?: Invoice;
      referenceLabel: string;
      patientName: string;
      method: string;
      amountBDT: number;
      isCashInflow: boolean;
    }> = [];

    const branchInvIds = new Set(branchValidInvoices.map((i) => i.id));
    branchValidInvoices.forEach((inv) => {
      const invDate = (inv.createdAt || '').slice(0, 10);
      (inv.payments || []).forEach((p) => {
        if (p.status !== 'valid') return;
        const payTimestamp = p.paidAt || inv.createdAt;
        if (!matchesDateRange(payTimestamp)) return;
        const payDate = (payTimestamp || '').slice(0, 10);
        const amt = Number(p.amountBDT || 0);

        if (p.method === 'wallet') {
          advanceRedeemed += amt;
          ledger.push({
            id: p.id,
            paidAt: payTimestamp,
            receiptNumber: p.receiptNumber,
            entryType: 'wallet_redemption',
            invoice: inv,
            referenceLabel: inv.invoiceNumber,
            patientName: inv.patientName,
            method: 'wallet',
            amountBDT: amt,
            isCashInflow: false,
          });
          return;
        }

        const isDueRecovery = Boolean(payDate && invDate && payDate > invDate);
        if (isDueRecovery) {
          dueReceived += amt;
        } else {
          sameDayCashReceived += amt;
        }

        if (p.method === 'cash') channelTotals.cash += amt;
        else if (p.method === 'bangla_qr') channelTotals.bangla_qr += amt;
        else if (p.method === 'card') channelTotals.card += amt;
        else if (p.method === 'bkash') channelTotals.bkash += amt;
        else if (p.method === 'nagad') channelTotals.nagad += amt;
        else if (p.method === 'bank_transfer') channelTotals.bank_transfer += amt;

        ledger.push({
          id: p.id,
          paidAt: payTimestamp,
          receiptNumber: p.receiptNumber,
          entryType: isDueRecovery ? 'due_recovery' : 'same_day_sale',
          invoice: inv,
          referenceLabel: inv.invoiceNumber,
          patientName: inv.patientName,
          method: p.method,
          amountBDT: amt,
          isCashInflow: true,
        });
      });
    });

    // Advance Wallet Deposits collected in date range & branch (real cash/bank inflow on deposit date)
    advanceTransactions.forEach((tx) => {
      if (selectedBranch !== 'all' && tx.branchId !== selectedBranch && tx.branchName !== selectedBranch) {
        return;
      }
      if (!matchesDateRange(tx.createdAt)) return;
      const amt = Number(tx.amountBDT || 0);
      if (tx.type === 'deposit') {
        advanceDeposits += amt;
        if (tx.method === 'cash') channelTotals.cash += amt;
        else if (tx.method === 'bangla_qr') channelTotals.bangla_qr += amt;
        else if (tx.method === 'card') channelTotals.card += amt;
        else if (tx.method === 'bkash') channelTotals.bkash += amt;
        else if (tx.method === 'nagad') channelTotals.nagad += amt;
        else if (tx.method === 'bank_transfer') channelTotals.bank_transfer += amt;

        ledger.push({
          id: tx.id,
          paidAt: tx.createdAt,
          receiptNumber: tx.receiptNumber,
          entryType: 'advance_deposit',
          referenceLabel: tx.notes || 'Prepaid Advance Wallet',
          patientName: tx.patientName || tx.patientId,
          method: tx.method,
          amountBDT: amt,
          isCashInflow: true,
        });
      }
    });

    // Refunds processed on Payment Date (within branch invoices)
    let cashRefunded = 0;
    let walletRefunded = 0;
    let otherRefunded = 0;
    const invoiceById = new Map<string, Invoice>();
    branchValidInvoices.forEach((inv) => invoiceById.set(inv.id, inv));

    const matchedRefunds = refunds
      .filter((r) => {
        if (!branchInvIds.has(r.invoiceId)) return false;
        if (r.status !== 'approved' && r.status !== 'completed') return false;
        return matchesDateRange(r.paidAt || r.createdAt);
      })
      .map((r) => {
        const inv = invoiceById.get(r.invoiceId);
        return {
          ...r,
          invoiceNumber: r.invoiceNumber || inv?.invoiceNumber || r.invoiceId,
          patientName: r.patientName || inv?.patientName || '—',
        };
      })
      .sort((a, b) => new Date(b.paidAt || b.createdAt).getTime() - new Date(a.paidAt || a.createdAt).getTime());

    matchedRefunds.forEach((r) => {
      const amt = Number(r.amountBDT || 0);
      if (r.method === 'wallet') {
        walletRefunded += amt;
      } else if (r.method === 'cash') {
        cashRefunded += amt;
        channelTotals.cash = Math.max(0, channelTotals.cash - amt);
      } else if (r.method === 'bangla_qr') {
        otherRefunded += amt;
        channelTotals.bangla_qr = Math.max(0, channelTotals.bangla_qr - amt);
      } else if (r.method === 'card') {
        otherRefunded += amt;
        channelTotals.card = Math.max(0, channelTotals.card - amt);
      } else if (r.method === 'bkash') {
        otherRefunded += amt;
        channelTotals.bkash = Math.max(0, channelTotals.bkash - amt);
      } else if (r.method === 'nagad') {
        otherRefunded += amt;
        channelTotals.nagad = Math.max(0, channelTotals.nagad - amt);
      } else if (r.method === 'bank_transfer') {
        otherRefunded += amt;
        channelTotals.bank_transfer = Math.max(0, channelTotals.bank_transfer - amt);
      } else {
        otherRefunded += amt;
      }
    });

    const totalCashOutRefunds = cashRefunded + otherRefunded;
    const totalRefunded = totalCashOutRefunds + walletRefunded;

    ledger.sort((a, b) => new Date(b.paidAt).getTime() - new Date(a.paidAt).getTime());

    netPatientRevenue = Math.max(0, totalAestheticIncome - totalDiscount);
    const totalRevenue = netPatientRevenue + productSales;
    const retailGrossMargin = productSales - retailCogs;
    const totalCollection = Math.max(0, sameDayCashReceived + dueReceived + advanceDeposits - totalCashOutRefunds);

    return {
      cashLedgerRows: ledger,
      periodRefunds: matchedRefunds,
      salesSummary: {
        totalInvoice: filteredInvoices.length,
        totalAestheticIncome,
        packageSales,
        discount: totalDiscount,
        netPatientRevenue,
        productSales,
        retailCogs,
        retailGrossMargin,
        totalRevenue,
        due: totalDue,
        sameDayCashReceived,
        dueReceived,
        advanceDeposits,
        advanceRedeemed,
        cashRefunded,
        walletRefunded,
        totalRefunded,
        totalCollection,
        channelTotals,
      },
    };
  }, [
    filteredInvoices,
    branchValidInvoices,
    advanceTransactions,
    refunds,
    inventoryCostById,
    inventoryCostByName,
    selectedBranch,
    datePreset,
    todayDhakaStr,
    yesterdayDhakaStr,
    weekAgoDhakaStr,
    currentMonthPrefix,
    customStartDate,
    customEndDate,
  ]);

  // 2. Item-Wise Treatment Sales Report Data (Matching Image 2)
  const treatmentWiseData = useMemo<TreatmentReportRow[]>(() => {
    const map = new Map<
      string,
      {
        treatmentName: string;
        pricePerSession: number;
        totalSessionSales: number;
        totalValue: number;
        discount: number;
      }
    >();

    filteredInvoices.forEach((inv) => {
      inv.items.forEach((it) => {
        if (classifyInvoiceItem(it) !== 'product') {
          const key = it.description.trim();
          const existing = map.get(key) || {
            treatmentName: key,
            pricePerSession: it.unitPriceBDT,
            totalSessionSales: 0,
            totalValue: 0,
            discount: 0,
          };

          existing.totalSessionSales += it.quantity;
          existing.totalValue += it.quantity * it.unitPriceBDT;
          existing.discount += it.discountBDT || 0;
          map.set(key, existing);
        }
      });
    });

    // Convert to sorted rows
    let rows: TreatmentReportRow[] = Array.from(map.values()).map((item, idx) => ({
      slNo: idx + 1,
      treatmentName: item.treatmentName,
      pricePerSession: item.pricePerSession,
      totalSessionSales: item.totalSessionSales,
      totalValue: item.totalValue,
      discount: item.discount,
      netRevenue: Math.max(0, item.totalValue - item.discount),
    }));

    // Filter by search query if present
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      rows = rows.filter((r) => r.treatmentName.toLowerCase().includes(q));
    }

    // Re-index SL. No.
    return rows.map((r, i) => ({ ...r, slNo: i + 1 }));
  }, [filteredInvoices, searchQuery]);

  const treatmentWiseTotals = useMemo(() => {
    return {
      totalSessionSales: treatmentWiseData.reduce((s, r) => s + r.totalSessionSales, 0),
      totalValue: treatmentWiseData.reduce((s, r) => s + r.totalValue, 0),
      discount: treatmentWiseData.reduce((s, r) => s + r.discount, 0),
      netRevenue: treatmentWiseData.reduce((s, r) => s + r.netRevenue, 0),
    };
  }, [treatmentWiseData]);

  // 3. Item-Wise Product Sales Report Data (Matching Image 3)
  const productWiseData = useMemo<ProductReportRow[]>(() => {
    const map = new Map<
      string,
      {
        productName: string;
        pricePerQty: number;
        totalSaleQty: number;
        totalValue: number;
        discount: number;
      }
    >();

    filteredInvoices.forEach((inv) => {
      inv.items.forEach((it) => {
        if (classifyInvoiceItem(it) === 'product') {
          const key = it.description.trim();
          const existing = map.get(key) || {
            productName: key,
            pricePerQty: it.unitPriceBDT,
            totalSaleQty: 0,
            totalValue: 0,
            discount: 0,
          };

          existing.totalSaleQty += it.quantity;
          existing.totalValue += it.quantity * it.unitPriceBDT;
          existing.discount += it.discountBDT || 0;
          map.set(key, existing);
        }
      });
    });

    // Convert to sorted rows
    let rows: ProductReportRow[] = Array.from(map.values()).map((item, idx) => ({
      slNo: idx + 1,
      productName: item.productName,
      pricePerQty: item.pricePerQty,
      totalSaleQty: item.totalSaleQty,
      totalValue: item.totalValue,
      discount: item.discount,
      netRevenue: Math.max(0, item.totalValue - item.discount),
    }));

    // Filter by search query if present
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      rows = rows.filter((r) => r.productName.toLowerCase().includes(q));
    }

    // Re-index SL. No.
    return rows.map((r, i) => ({ ...r, slNo: i + 1 }));
  }, [filteredInvoices, searchQuery]);

  const productWiseTotals = useMemo(() => {
    return {
      totalSaleQty: productWiseData.reduce((s, r) => s + r.totalSaleQty, 0),
      totalValue: productWiseData.reduce((s, r) => s + r.totalValue, 0),
      discount: productWiseData.reduce((s, r) => s + r.discount, 0),
      netRevenue: productWiseData.reduce((s, r) => s + r.netRevenue, 0),
    };
  }, [productWiseData]);

  // 4. Staff Discount (Own & Refer) Audit Data
  const staffDiscountRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return filteredInvoices
      .filter((inv) => {
        if (inv.discountCategory !== 'staff_own' && inv.discountCategory !== 'staff_refer') return false;
        if (staffDiscountTypeFilter !== 'all' && inv.discountCategory !== staffDiscountTypeFilter) return false;
        if (!q) return true;
        return (
          (inv.staffEmployeeId && inv.staffEmployeeId.toLowerCase().includes(q)) ||
          (inv.staffEmployeeName && inv.staffEmployeeName.toLowerCase().includes(q)) ||
          (inv.staffDepartment && inv.staffDepartment.toLowerCase().includes(q)) ||
          inv.invoiceNumber.toLowerCase().includes(q) ||
          inv.patientName.toLowerCase().includes(q)
        );
      })
      .map((inv, idx) => ({
        slNo: idx + 1,
        invoice: inv,
        discountCategory: inv.discountCategory as 'staff_own' | 'staff_refer',
        employeeId: inv.staffEmployeeId || '—',
        employeeName: inv.staffEmployeeName || '—',
        department: inv.staffDepartment || '—',
        authorizedBy: inv.discountAuthorizedBy || 'Within Limit',
        subtotalBDT: Number(inv.subtotalBDT || 0),
        discountBDT: Number(inv.discountBDT || 0),
        netTotalBDT: Number(inv.totalAmountBDT || 0),
      }));
  }, [filteredInvoices, staffDiscountTypeFilter, searchQuery]);

  const staffEmployeeSummary = useMemo(() => {
    const map = new Map<
      string,
      {
        employeeId: string;
        employeeName: string;
        department: string;
        ownCount: number;
        referCount: number;
        ownDiscountBDT: number;
        referDiscountBDT: number;
        totalDiscountBDT: number;
        totalNetBillBDT: number;
      }
    >();

    staffDiscountRows.forEach((row) => {
      const key = row.employeeId !== '—' ? row.employeeId : `${row.employeeName}-${row.slNo}`;
      const existing = map.get(key) || {
        employeeId: row.employeeId,
        employeeName: row.employeeName,
        department: row.department,
        ownCount: 0,
        referCount: 0,
        ownDiscountBDT: 0,
        referDiscountBDT: 0,
        totalDiscountBDT: 0,
        totalNetBillBDT: 0,
      };
      if (row.discountCategory === 'staff_own') {
        existing.ownCount += 1;
        existing.ownDiscountBDT += row.discountBDT;
      } else {
        existing.referCount += 1;
        existing.referDiscountBDT += row.discountBDT;
      }
      existing.totalDiscountBDT += row.discountBDT;
      existing.totalNetBillBDT += row.netTotalBDT;
      map.set(key, existing);
    });

    return Array.from(map.values()).sort((a, b) => b.totalDiscountBDT - a.totalDiscountBDT);
  }, [staffDiscountRows]);

  const staffDiscountTotals = useMemo(() => {
    const ownRows = staffDiscountRows.filter((r) => r.discountCategory === 'staff_own');
    const referRows = staffDiscountRows.filter((r) => r.discountCategory === 'staff_refer');
    const ownDiscountBDT = ownRows.reduce((s, r) => s + r.discountBDT, 0);
    const referDiscountBDT = referRows.reduce((s, r) => s + r.discountBDT, 0);
    const totalNetBillBDT = staffDiscountRows.reduce((s, r) => s + r.netTotalBDT, 0);
    return {
      totalInvoices: staffDiscountRows.length,
      ownCount: ownRows.length,
      referCount: referRows.length,
      ownDiscountBDT,
      referDiscountBDT,
      totalDiscountBDT: ownDiscountBDT + referDiscountBDT,
      totalNetBillBDT,
      uniqueStaffCount: staffEmployeeSummary.length,
    };
  }, [staffDiscountRows, staffEmployeeSummary]);

  const filteredCashLedgerRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return cashLedgerRows;
    return cashLedgerRows.filter(
      (row) =>
        row.receiptNumber.toLowerCase().includes(q) ||
        row.patientName.toLowerCase().includes(q) ||
        row.referenceLabel.toLowerCase().includes(q) ||
        row.method.toLowerCase().includes(q)
    );
  }, [cashLedgerRows, searchQuery]);

  // CSV Export for Sales Reports
  const handleExportCSV = () => {
    if (!allowDataExport) {
      addToast({
        type: 'error',
        title: isBn ? 'এক্সপোর্ট নিষ্ক্রিয়' : 'Export Restricted',
        description: 'Data export is disabled by clinic security policy.',
      });
      return;
    }
    let headers: string[] = [];
    let rows: (string | number)[][] = [];
    let fileName = `Sales_Report_${activeTab}_${todayDhakaStr}.csv`;

    if (activeTab === 'summary') {
      headers = [
        'Total Invoice',
        'Total Aesthetic Income (BDT)',
        'Discount (BDT)',
        'Net Patient Revenue (BDT)',
        'Product Sales (BDT)',
        'Total Revenue (BDT)',
        'Due (BDT)',
        'Due Received by Payment Date (BDT)',
        'Advance Wallet Deposits (BDT)',
        'Advance Wallet Redeemed Non-Cash (BDT)',
        'Total Cash Collection (BDT)',
      ];
      rows = [
        [
          salesSummary.totalInvoice,
          salesSummary.totalAestheticIncome,
          salesSummary.discount,
          salesSummary.netPatientRevenue,
          salesSummary.productSales,
          salesSummary.totalRevenue,
          salesSummary.due,
          salesSummary.dueReceived,
          salesSummary.advanceDeposits,
          salesSummary.advanceRedeemed,
          salesSummary.totalCollection,
        ],
      ];
    } else if (activeTab === 'treatment_wise') {
      headers = [
        'SL. No.',
        'Treatment Name',
        'Treatment Prices Per Session (BDT)',
        'Total Session Sales',
        'Total Value (BDT)',
        'Discount (BDT)',
        'Net Revenue (BDT)',
      ];
      rows = treatmentWiseData.map((r) => [
        r.slNo,
        `"${r.treatmentName.replace(/"/g, '""')}"`,
        r.pricePerSession,
        r.totalSessionSales,
        r.totalValue,
        r.discount,
        r.netRevenue,
      ]);
    } else if (activeTab === 'product_wise') {
      headers = [
        'SL. No.',
        'Product Name',
        'Product Price Per Quantity (BDT)',
        'Total Sale Quantity',
        'Total Value (BDT)',
        'Discount (BDT)',
        'Net Revenue (BDT)',
      ];
      rows = productWiseData.map((r) => [
        r.slNo,
        `"${r.productName.replace(/"/g, '""')}"`,
        r.pricePerQty,
        r.totalSaleQty,
        r.totalValue,
        r.discount,
        r.netRevenue,
      ]);
    } else if (activeTab === 'cash_ledger') {
      headers = ['Payment Date', 'Receipt #', 'Entry Type', 'Patient', 'Reference / Invoice', 'Method', 'Amount (BDT)', 'Cash Inflow?'];
      rows = filteredCashLedgerRows.map((r) => [
        formatDateDhaka(r.paidAt),
        r.receiptNumber,
        r.entryType,
        `"${r.patientName.replace(/"/g, '""')}"`,
        `"${r.referenceLabel.replace(/"/g, '""')}"`,
        r.method.toUpperCase(),
        r.amountBDT,
        r.isCashInflow ? 'YES' : 'NO (Advance Redemption)',
      ]);
    } else {
      headers = [
        'SL. No.',
        'Invoice No.',
        'Date',
        'Discount Type',
        'Employee ID',
        'Staff Name',
        'Department',
        'Patient Name',
        'Subtotal (BDT)',
        'Staff Discount (BDT)',
        'Net Bill (BDT)',
        'Authorized By',
      ];
      rows = staffDiscountRows.map((r) => [
        r.slNo,
        r.invoice.invoiceNumber,
        formatDateDhaka(r.invoice.createdAt),
        r.discountCategory === 'staff_own' ? 'Staff Own' : 'Staff Refer',
        `"${r.employeeId.replace(/"/g, '""')}"`,
        `"${r.employeeName.replace(/"/g, '""')}"`,
        `"${r.department.replace(/"/g, '""')}"`,
        `"${r.invoice.patientName.replace(/"/g, '""')}"`,
        r.subtotalBDT,
        r.discountBDT,
        r.netTotalBDT,
        `"${r.authorizedBy.replace(/"/g, '""')}"`,
      ]);
    }

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', fileName);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    addToast({
      type: 'success',
      title: isBn ? 'রিপোর্ট ডাউনলোড সফল' : 'CSV Exported',
      description: `Downloaded ${activeTab} data for ${datePreset} period.`,
    });
  };

  const printDateRangeLabel = useMemo(() => {
    if (datePreset === 'today') return `Today (${todayDhakaStr})`;
    if (datePreset === 'yesterday') return `Yesterday (${yesterdayDhakaStr})`;
    if (datePreset === 'this_week') return `${weekAgoDhakaStr} to ${todayDhakaStr}`;
    if (datePreset === 'this_month') return `This Month (${currentMonthPrefix})`;
    if (datePreset === 'custom') {
      return `${customStartDate || 'Start'} to ${customEndDate || 'Today'}`;
    }
    return 'All Time';
  }, [datePreset, todayDhakaStr, yesterdayDhakaStr, weekAgoDhakaStr, currentMonthPrefix, customStartDate, customEndDate]);

  const printBranchName = useMemo(() => {
    if (selectedBranch === 'all') return 'All Branches';
    return branches.find((b) => b.id === selectedBranch)?.name || selectedBranch;
  }, [selectedBranch, branches]);

  useEffect(() => {
    const handleAfterPrint = () => setPrintMode('active_tab');
    window.addEventListener('afterprint', handleAfterPrint);
    return () => window.removeEventListener('afterprint', handleAfterPrint);
  }, []);

  const triggerPrint = (mode: 'active_tab' | 'invoices_only') => {
    setPrintMode(mode);
    setTimeout(() => window.print(), 60);
  };

  const printTitle =
    printMode === 'invoices_only'
      ? 'Invoices Contributing to Summary Report'
      : activeTab === 'summary'
      ? 'Sales Report Summary'
      : activeTab === 'treatment_wise'
      ? 'Item-Wise Treatment Sales Report'
      : activeTab === 'product_wise'
      ? 'Item-Wise Product Sales Report'
      : activeTab === 'cash_ledger'
      ? 'Cash Collection & Advance Wallet Ledger (By Payment Date)'
      : 'Staff Discount (Own & Refer) Audit Report';

  return (
    <div className="w-full space-y-5 animate-in fade-in duration-150">
      <div className="space-y-5 no-print print:hidden">
      {/* Top Header Card */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            {isBn ? 'সেলস রিপোর্ট (Sales Report)' : 'Sales Report'}
          </h1>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2 flex-wrap no-print">
          <button
            onClick={() => triggerPrint('active_tab')}
            className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all duration-200 hover:-translate-y-0.5 active:scale-95 shadow-2xs cursor-pointer"
            title="Print Clinical Sales Report (A4)"
          >
            <Printer className="w-4 h-4 text-slate-600" />
            <span>{isBn ? 'প্রিন্ট রিপোর্ট (A4)' : 'Print Report (A4)'}</span>
          </button>

          <button
            onClick={handleExportCSV}
            disabled={!allowDataExport}
            className={`px-3.5 py-2 border rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all duration-200 shadow-2xs ${
              allowDataExport
                ? 'bg-emerald-50 hover:bg-emerald-100 text-[#0DA54F] border-emerald-200 hover:-translate-y-0.5 active:scale-95 cursor-pointer'
                : 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed opacity-70'
            }`}
            title={allowDataExport ? 'Download CSV' : 'CSV export disabled by Clinic Security Policy'}
          >
            <Download className="w-4 h-4" />
            <span>{isBn ? 'এক্সপোর্ট CSV' : 'Export CSV'}</span>
          </button>

          <button
            onClick={fetchInvoices}
            className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all duration-200 hover:-translate-y-0.5 active:scale-95 shadow-2xs cursor-pointer"
            title="Reload Data"
          >
            <RefreshCw className={`w-4 h-4 text-slate-600 ${isLoading ? 'animate-spin' : ''}`} />
            <span>{isBn ? 'রিফ্রেশ' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Dynamic KPI Cards Overview */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {/* Card 1: Aesthetic Income */}
        <div className="group p-5 rounded-2xl bg-gradient-to-br from-white via-slate-50/50 to-slate-100/70 border border-slate-200 shadow-2xs hover:shadow-md hover:-translate-y-1 transition-all duration-300 relative overflow-hidden">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
              {isBn ? 'ট্রিটমেন্ট ও প্যাকেজ আয়' : 'Aesthetic & Packages'}
            </span>
            <div className="w-8 h-8 rounded-xl bg-emerald-100 text-[#0DA54F] flex items-center justify-center transition-transform group-hover:scale-105 shadow-2xs">
              <Stethoscope className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-black text-slate-900 mt-2.5 tabular-nums font-mono tracking-tight">
            {formatTableNumber(salesSummary.totalAestheticIncome)}
          </p>
          <span className="text-[11px] text-slate-500 block mt-1">
            {isBn
              ? `প্যাকেজ: ${formatTableNumber(salesSummary.packageSales)}`
              : `Master Packages: ${formatTableNumber(salesSummary.packageSales)}`}
          </span>
        </div>

        {/* Card 2: Product Sales & Margin */}
        <div className="group p-5 rounded-2xl bg-gradient-to-br from-white via-blue-50/30 to-blue-50/60 border border-blue-200/80 shadow-2xs hover:shadow-md hover:-translate-y-1 transition-all duration-300 relative overflow-hidden">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-blue-800 uppercase tracking-wider">
              {isBn ? 'প্রডাক্ট বিক্রয়' : 'Product Sales'}
            </span>
            <div className="w-8 h-8 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center transition-transform group-hover:scale-105 shadow-2xs">
              <ShoppingBag className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-black text-blue-700 mt-2.5 tabular-nums font-mono tracking-tight">
            {formatTableNumber(salesSummary.productSales)}
          </p>
          <span className="text-[11px] text-blue-700 block mt-1">
            COGS: {formatTableNumber(salesSummary.retailCogs)} · Margin: {formatTableNumber(salesSummary.retailGrossMargin)}
          </span>
        </div>

        {/* Card 3: Total Revenue */}
        <div className="group p-5 rounded-2xl bg-gradient-to-br from-white via-emerald-50/30 to-emerald-50/60 border border-emerald-200/80 shadow-2xs hover:shadow-md hover:-translate-y-1 transition-all duration-300 relative overflow-hidden">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-emerald-800 uppercase tracking-wider">
              {isBn ? 'মোট রেভিনিউ' : 'Total Revenue'}
            </span>
            <div className="w-8 h-8 rounded-xl bg-emerald-100 text-[#0DA54F] flex items-center justify-center transition-transform group-hover:scale-105 shadow-2xs">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-black text-emerald-700 mt-2.5 tabular-nums font-mono tracking-tight">
            {formatTableNumber(salesSummary.totalRevenue)}
          </p>
          <span className="text-[11px] text-emerald-600 block mt-1">
            {isBn ? 'নিট সেবা + প্রডাক্ট বিক্রয়' : 'Net Aesthetic + Products'}
          </span>
        </div>

        {/* Card 4: Net Collection (Payment Date Cash + MFS + Card + Advance Deposits) */}
        <div className="group p-5 rounded-2xl bg-gradient-to-br from-white via-slate-50/50 to-slate-100/70 border border-slate-200 shadow-2xs hover:shadow-md hover:-translate-y-1 transition-all duration-300 relative overflow-hidden">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
              {isBn ? 'নগদ ও ব্যাংক আদায়' : 'Cash & Bank Collection'}
            </span>
            <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center transition-transform group-hover:scale-105 shadow-2xs">
              <Receipt className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-black text-slate-900 mt-2.5 tabular-nums font-mono tracking-tight">
            {formatTableNumber(salesSummary.totalCollection)}
          </p>
          <span className="text-[11px] text-slate-500 block mt-1">
            {isBn
              ? `ডিউ আদায়: ${formatTableNumber(salesSummary.dueReceived)} · অ্যাডভান্স: ${formatTableNumber(salesSummary.advanceDeposits)}`
              : `Due Rec: ${formatTableNumber(salesSummary.dueReceived)} · Adv Dep: ${formatTableNumber(salesSummary.advanceDeposits)}`}
          </span>
        </div>

        {/* Card 5: Refunds & Margin */}
        <div className="group p-5 rounded-2xl bg-gradient-to-br from-white via-purple-50/30 to-purple-50/60 border border-purple-200/80 shadow-2xs hover:shadow-md hover:-translate-y-1 transition-all duration-300 relative overflow-hidden">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-purple-800 uppercase tracking-wider">
              {isBn ? 'রিফান্ডকৃত অর্থ' : 'Refunds Issued'}
            </span>
            <div className="w-8 h-8 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center">
              <Layers className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl font-black text-purple-700 mt-2.5 tabular-nums font-mono tracking-tight">
            {formatTableNumber(salesSummary.totalRefunded)}
          </p>
          <span className="text-[11px] text-purple-700 block mt-1">
            {salesSummary.cashRefunded > 0 || salesSummary.walletRefunded > 0
              ? isBn
                ? `নগদ: ${formatTableNumber(salesSummary.cashRefunded)} · Wallet: ${formatTableNumber(salesSummary.walletRefunded)}`
                : `Cash: ${formatTableNumber(salesSummary.cashRefunded)} · Wallet: ${formatTableNumber(salesSummary.walletRefunded)}`
              : salesSummary.advanceRedeemed > 0
              ? `Wallet Used (Non-Cash): ${formatTableNumber(salesSummary.advanceRedeemed)}`
              : isBn
              ? 'নিট আদায় থেকে সমন্বয়কৃত'
              : 'Deducted from Net Collection'}
          </span>
        </div>
      </div>

      {/* Tabs Container */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
        {/* Navigation Tabs Bar */}
        <div className="border-b border-slate-200 bg-slate-50/70 p-2.5 flex items-center gap-2 flex-wrap">
          <button
            onClick={() => setActiveTab('summary')}
            className={`flex-1 sm:flex-none px-4 py-2.5 rounded-xl text-xs font-bold transition-all duration-200 flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap ${
              activeTab === 'summary'
                ? 'bg-gradient-to-r from-[#0DA54F] to-[#0a8740] text-white shadow-sm -translate-y-0.5'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 active:scale-95'
            }`}
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Sales Summary</span>
          </button>

          <button
            onClick={() => setActiveTab('cash_ledger')}
            className={`flex-1 sm:flex-none px-4 py-2.5 rounded-xl text-xs font-bold transition-all duration-200 flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap ${
              activeTab === 'cash_ledger'
                ? 'bg-gradient-to-r from-[#0DA54F] to-[#0a8740] text-white shadow-sm -translate-y-0.5'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 active:scale-95'
            }`}
          >
            <Wallet className="w-4 h-4" />
            <span>{isBn ? 'ক্যাশ ও অ্যাডভান্স লেজার' : 'Cash & Advance Ledger'}</span>
          </button>

          <button
            onClick={() => setActiveTab('treatment_wise')}
            className={`flex-1 sm:flex-none px-4 py-2.5 rounded-xl text-xs font-bold transition-all duration-200 flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap ${
              activeTab === 'treatment_wise'
                ? 'bg-gradient-to-r from-[#0DA54F] to-[#0a8740] text-white shadow-sm -translate-y-0.5'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 active:scale-95'
            }`}
          >
            <Stethoscope className="w-4 h-4" />
            <span>Treatment Sales</span>
          </button>

          <button
            onClick={() => setActiveTab('product_wise')}
            className={`flex-1 sm:flex-none px-4 py-2.5 rounded-xl text-xs font-bold transition-all duration-200 flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap ${
              activeTab === 'product_wise'
                ? 'bg-gradient-to-r from-[#0DA54F] to-[#0a8740] text-white shadow-sm -translate-y-0.5'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 active:scale-95'
            }`}
          >
            <ShoppingBag className="w-4 h-4" />
            <span>Product Sales</span>
          </button>

          <button
            onClick={() => setActiveTab('staff_discounts')}
            className={`flex-1 sm:flex-none px-4 py-2.5 rounded-xl text-xs font-bold transition-all duration-200 flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap ${
              activeTab === 'staff_discounts'
                ? 'bg-gradient-to-r from-[#0DA54F] to-[#0a8740] text-white shadow-sm -translate-y-0.5'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 active:scale-95'
            }`}
          >
            <BadgeCheck className="w-4 h-4" />
            <span>{isBn ? 'স্টাফ ডিসকাউন্ট অডিট' : 'Staff Discount Audit'}</span>
          </button>
        </div>

        {/* Date Filter & Search Control Bar */}
        <div className="p-4 border-b border-slate-100 space-y-3.5 bg-white no-print">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            {/* Quick Presets */}
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5 mr-1">
                <Calendar className="w-3.5 h-3.5 text-[#0DA54F]" />
                <span>{isBn ? 'তারিখ ফিল্টার:' : 'Date Filter:'}</span>
              </span>

              {[
                { id: 'today', labelBn: 'আজকের রিপোর্ট', labelEn: "Today's Report" },
                { id: 'yesterday', labelBn: 'গতকাল', labelEn: 'Yesterday' },
                { id: 'this_week', labelBn: 'এই সপ্তাহ', labelEn: 'This Week' },
                { id: 'this_month', labelBn: 'এই মাস', labelEn: 'This Month' },
                { id: 'all', labelBn: 'সব সময়', labelEn: 'All Time' },
                { id: 'custom', labelBn: 'কাস্টম তারিখ', labelEn: 'Custom Date' },
              ].map((preset) => {
                const active = datePreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    onClick={() => setDatePreset(preset.id as DateFilterPreset)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      active
                        ? 'bg-[#0DA54F] text-white shadow-2xs font-bold'
                        : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                    }`}
                  >
                    {isBn ? preset.labelBn : preset.labelEn}
                  </button>
                );
              })}
            </div>

            <div className="text-xs text-slate-500 shrink-0">
              {isBn ? 'ফিল্টারকৃত ইনভয়েস: ' : 'Filtered Invoices: '}
              <span className="font-bold text-slate-900 font-mono">{filteredInvoices.length}</span>
            </div>
          </div>

          {/* Custom Date Pickers */}
          {datePreset === 'custom' && (
            <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200 flex flex-wrap items-center gap-3 text-xs animate-in fade-in duration-150">
              <span className="font-semibold text-slate-700">{isBn ? 'তারিখ নির্বাচন:' : 'Select Range:'}</span>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500">{isBn ? 'হতে:' : 'From:'}</span>
                <input
                  type="date"
                  value={customStartDate}
                  onChange={(e) => setCustomStartDate(e.target.value)}
                  className="px-2.5 py-1 bg-white border border-slate-300 rounded-md text-xs font-mono text-slate-800"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-slate-500">{isBn ? 'পর্যন্ত:' : 'To:'}</span>
                <input
                  type="date"
                  value={customEndDate}
                  onChange={(e) => setCustomEndDate(e.target.value)}
                  className="px-2.5 py-1 bg-white border border-slate-300 rounded-md text-xs font-mono text-slate-800"
                />
              </div>
              {(customStartDate || customEndDate) && (
                <button
                  onClick={() => {
                    setCustomStartDate('');
                    setCustomEndDate('');
                  }}
                  className="text-[11px] text-rose-600 hover:text-rose-700 font-semibold cursor-pointer ml-2"
                >
                  {isBn ? 'তারিখ রিসেট' : 'Reset Dates'}
                </button>
              )}
            </div>
          )}

          {/* Search & Branch Filter Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs text-slate-500 font-medium">{isBn ? 'ব্রাঞ্চ:' : 'Branch:'}</span>
              <select
                value={selectedBranch}
                onChange={(e) => setSelectedBranch(e.target.value)}
                className="text-xs rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 cursor-pointer"
              >
                <option value="all">{isBn ? 'সকল শাখা (All Branches)' : 'All Branches'}</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Keyword Search & Category Filter */}
            {(activeTab === 'treatment_wise' ||
              activeTab === 'product_wise' ||
              activeTab === 'staff_discounts' ||
              activeTab === 'cash_ledger') && (
              <div className="flex flex-wrap items-center gap-2">
                {activeTab === 'staff_discounts' && (
                  <select
                    value={staffDiscountTypeFilter}
                    onChange={(e) => setStaffDiscountTypeFilter(e.target.value as 'all' | 'staff_own' | 'staff_refer')}
                    className="text-xs rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-semibold text-slate-700 cursor-pointer"
                  >
                    <option value="all">All Staff Discounts</option>
                    <option value="staff_own">Staff Own Only</option>
                    <option value="staff_refer">Staff Refer Only</option>
                  </select>
                )}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      activeTab === 'treatment_wise'
                        ? isBn
                          ? 'ট্রিটমেন্টের নাম দিয়ে অনুসন্ধান...'
                          : 'Search Treatment Name...'
                        : activeTab === 'product_wise'
                        ? isBn
                          ? 'প্রডাক্টের নাম দিয়ে অনুসন্ধান...'
                          : 'Search Product Name...'
                        : activeTab === 'cash_ledger'
                        ? isBn
                          ? 'রসিদ নং, পেশেন্ট বা মাধ্যম খুঁজুন...'
                          : 'Search Receipt #, Patient, or Method...'
                        : isBn
                        ? 'Employee ID, স্টাফ নাম বা ইনভয়েস খুঁজুন...'
                        : 'Search Employee ID, Staff, or Invoice...'
                    }
                    className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 bg-white text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#0DA54F] w-56 sm:w-72"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Tab 1: Sales Report Summary Table (Exact columns matching Image 1) */}
        {activeTab === 'summary' && (
          <div className="p-4 sm:p-6 space-y-6">

            {isLoading ? (
              <TableSkeleton cols={10} rows={3} />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-center text-xs border-collapse border border-slate-300">
                  <thead className="bg-white text-slate-900 font-bold border-b border-slate-300">
                    <tr>
                      <th className="py-3 px-3.5 border border-slate-300 whitespace-nowrap">Total Invoice</th>
                      <th className="py-3 px-3.5 border border-slate-300 whitespace-nowrap">Total Aesthetic Income</th>
                      <th className="py-3 px-3.5 border border-slate-300 whitespace-nowrap">Discount</th>
                      <th className="py-3 px-3.5 border border-slate-300 whitespace-nowrap">Net Patient Revenue</th>
                      <th className="py-3 px-3.5 border border-slate-300 whitespace-nowrap">Product Sales</th>
                      <th className="py-3 px-3.5 border border-slate-300 whitespace-nowrap">Total Revenue</th>
                      <th className="py-3 px-3.5 border border-slate-300 whitespace-nowrap">Due</th>
                      <th className="py-3 px-3.5 border border-slate-300 whitespace-nowrap">Due Received</th>
                      <th className="py-3 px-3.5 border border-slate-300 whitespace-nowrap text-purple-800 bg-purple-50/40">
                        {isBn ? 'রিফান্ড / রিটার্ন' : 'Refund / Return'}
                      </th>
                      <th className="py-3 px-3.5 border border-slate-300 whitespace-nowrap">Total Collection</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="hover:bg-slate-50 transition-colors font-mono font-semibold text-slate-900">
                      <td className="py-3 px-3.5 border border-slate-300 tabular-nums font-bold">
                        {salesSummary.totalInvoice}
                      </td>
                      <td className="py-3 px-3.5 border border-slate-300 tabular-nums">
                        {formatTableNumber(salesSummary.totalAestheticIncome)}
                      </td>
                      <td className="py-3 px-3.5 border border-slate-300 tabular-nums text-slate-600">
                        {formatTableNumber(salesSummary.discount)}
                      </td>
                      <td className="py-3 px-3.5 border border-slate-300 tabular-nums font-bold text-slate-900 bg-slate-50/50">
                        {formatTableNumber(salesSummary.netPatientRevenue)}
                      </td>
                      <td className="py-3 px-3.5 border border-slate-300 tabular-nums text-blue-700 font-bold">
                        {formatTableNumber(salesSummary.productSales)}
                      </td>
                      <td className="py-3 px-3.5 border border-slate-300 tabular-nums font-bold text-emerald-800 bg-emerald-50/40">
                        {formatTableNumber(salesSummary.totalRevenue)}
                      </td>
                      <td className="py-3 px-3.5 border border-slate-300 tabular-nums text-rose-700 font-bold">
                        {formatTableNumber(salesSummary.due)}
                      </td>
                      <td className="py-3 px-3.5 border border-slate-300 tabular-nums text-emerald-700">
                        {formatTableNumber(salesSummary.dueReceived)}
                      </td>
                      <td className="py-3 px-3.5 border border-slate-300 tabular-nums text-purple-700 bg-purple-50/40 font-bold">
                        <div>{formatTableNumber(salesSummary.totalRefunded)}</div>
                        {salesSummary.totalRefunded > 0 && (
                          <div className="text-[10px] font-sans font-semibold text-purple-600/90 mt-0.5 whitespace-nowrap">
                            Cash: {formatTableNumber(salesSummary.cashRefunded)} • Wallet: {formatTableNumber(salesSummary.walletRefunded)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3.5 border border-slate-300 tabular-nums font-bold text-[#0DA54F] bg-emerald-50/60">
                        {formatTableNumber(salesSummary.totalCollection)}
                      </td>
                    </tr>
                  </tbody>
                </table>

                {/* Payment-Date Cash Collection & Advance Reconciliation Breakdown */}
                <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70">
                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                      Same-Day Invoice Cash
                    </span>
                    <span className="text-sm font-black font-mono tabular-nums text-slate-900 mt-1 block">
                      {formatTableNumber(salesSummary.sameDayCashReceived)} BDT
                    </span>
                  </div>
                  <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70">
                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                      Due Received (Pay Date)
                    </span>
                    <span className="text-sm font-black font-mono tabular-nums text-emerald-700 mt-1 block">
                      {formatTableNumber(salesSummary.dueReceived)} BDT
                    </span>
                  </div>
                  <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70">
                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                      Advance Deposits In
                    </span>
                    <span className="text-sm font-black font-mono tabular-nums text-[#0DA54F] mt-1 block">
                      {formatTableNumber(salesSummary.advanceDeposits)} BDT
                    </span>
                  </div>
                  <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70">
                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                      Wallet Redeemed (Non-Cash)
                    </span>
                    <span className="text-sm font-black font-mono tabular-nums text-slate-700 mt-1 block">
                      {formatTableNumber(salesSummary.advanceRedeemed)} BDT
                    </span>
                  </div>
                  <div className="p-3 rounded-xl border border-purple-200 bg-purple-50/60">
                    <span className="text-[10px] font-bold text-purple-800 uppercase tracking-wider block">
                      {isBn ? 'রিফান্ড ও রিটার্ন' : 'Refunds & Returns'}
                    </span>
                    <span className="text-sm font-black font-mono tabular-nums text-purple-700 mt-1 block">
                      {formatTableNumber(salesSummary.totalRefunded)} BDT
                    </span>
                    <span className="text-[10px] text-purple-700/80 font-medium block mt-0.5">
                      Cash {formatTableNumber(salesSummary.cashRefunded)} / Wallet {formatTableNumber(salesSummary.walletRefunded)}
                    </span>
                  </div>
                  <div className="p-3 rounded-xl border border-slate-200 bg-emerald-50/60">
                    <span className="text-[10px] font-bold text-emerald-800 uppercase tracking-wider block">
                      Net Cash / Bank Inflow
                    </span>
                    <span className="text-sm font-black font-mono tabular-nums text-[#0DA54F] mt-1 block">
                      {formatTableNumber(salesSummary.totalCollection)} BDT
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Refunds & Product Returns Ledger inside Sales Summary */}
            <div className="pt-4 border-t border-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 className="font-bold text-xs uppercase tracking-wider text-purple-800 flex items-center gap-1.5">
                  <RotateCcw className="w-3.5 h-3.5 text-purple-600" />
                  <span>{isBn ? 'রিফান্ড ও পণ্য রিটার্ন বিবরণী (Refunds & Product Returns)' : 'Refunds & Product Returns'}</span>
                  <span className="ml-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-700">
                    {periodRefunds.length}
                  </span>
                </h3>
                <div className="flex items-center gap-3 text-[11px] font-semibold">
                  <span className="text-slate-600">
                    Cash: <strong className="font-mono text-rose-700">{formatTableNumber(salesSummary.cashRefunded)}</strong> •{' '}
                    Wallet: <strong className="font-mono text-indigo-700">{formatTableNumber(salesSummary.walletRefunded)}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setCurrentView('billing-refunds')}
                    className="px-2.5 py-1 rounded-lg border border-purple-200 bg-purple-50 hover:bg-purple-100 text-purple-700 text-[11px] font-bold transition-colors cursor-pointer print:hidden"
                  >
                    {isBn ? 'সব দেখুন / নতুন রিটার্ন' : 'Manage Returns'}
                  </button>
                </div>
              </div>

              {periodRefunds.length === 0 ? (
                <div className="p-4 rounded-xl border border-dashed border-slate-200 bg-slate-50/50 text-center text-xs text-slate-500">
                  {isBn ? 'এই সময়কালে কোনো রিফান্ড বা পণ্য রিটার্ন নেই।' : 'No refunds or product returns recorded in this period.'}
                </div>
              ) : (
                <div className="overflow-x-auto border border-purple-200/80 rounded-xl">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-purple-50/70 text-purple-900 font-bold border-b border-purple-200/80 text-[11px]">
                      <tr>
                        <th className="py-2.5 px-3 whitespace-nowrap">Date / Ref #</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Invoice #</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Patient</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Type</th>
                        <th className="py-2.5 px-3">Returned Items / Condition</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Payout Method</th>
                        <th className="py-2.5 px-3 text-right whitespace-nowrap">Amount (BDT)</th>
                        <th className="py-2.5 px-3">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {periodRefunds.map((ref) => {
                        const rType = ref.refundType || 'payment_refund';
                        const typeLabel =
                          rType === 'product_return'
                            ? isBn ? 'পণ্য রিটার্ন' : 'Product Return'
                            : rType === 'treatment_session'
                            ? isBn ? 'ট্রিটমেন্ট সেশন' : 'Treatment Session'
                            : isBn ? 'পেমেন্ট রিফান্ড' : 'Payment Refund';
                        const typeCls =
                          rType === 'product_return'
                            ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                            : rType === 'treatment_session'
                            ? 'bg-purple-50 text-purple-700 border-purple-200'
                            : 'bg-slate-100 text-slate-700 border-slate-200';
                        return (
                          <tr key={ref.id} className="hover:bg-purple-50/20 transition-colors">
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <div className="font-mono font-bold text-slate-800">{ref.refundNumber}</div>
                              <div className="text-[10px] text-slate-500">{formatDateDhaka(ref.paidAt || ref.createdAt)}</div>
                            </td>
                            <td className="py-2.5 px-3 font-mono font-semibold text-slate-700 whitespace-nowrap">
                              {ref.invoiceNumber}
                            </td>
                            <td className="py-2.5 px-3 font-medium text-slate-800 whitespace-nowrap">
                              {ref.patientName}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${typeCls}`}>
                                {typeLabel}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 max-w-xs">
                              {ref.returnedItems && ref.returnedItems.length > 0 ? (
                                <div className="space-y-1">
                                  {ref.returnedItems.map((it, idx) => (
                                    <div key={idx} className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                      <span className="text-slate-700 font-medium">
                                        {it.description} × {it.quantity}
                                      </span>
                                      <span
                                        className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${
                                          it.condition === 'damaged'
                                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                                            : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                        }`}
                                      >
                                        {it.condition === 'damaged' ? (isBn ? 'ক্ষতিগ্রস্ত' : 'Damaged') : (isBn ? 'রিস্টকড' : 'Restocked')}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-slate-400 text-[11px]">—</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                  ref.method === 'wallet'
                                    ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                }`}
                              >
                                {ref.method === 'wallet' ? 'Advance Wallet' : ref.method === 'cash' ? 'Cash' : ref.method}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-bold text-purple-700 whitespace-nowrap tabular-nums">
                              {formatTableNumber(ref.amountBDT)}
                            </td>
                            <td className="py-2.5 px-3 text-slate-600 text-[11px] max-w-[200px] truncate" title={ref.reason}>
                              {ref.reason || '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Contributing Invoices Drilldown Table */}
            <div className="pt-4 border-t border-slate-200">
              <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
                <h3 className="font-bold text-xs uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                  <Receipt className="w-3.5 h-3.5 text-[#0DA54F]" />
                  <span>{isBn ? 'ইনভয়েস অডিট বিবরণী (Invoices Contributing to this Summary)' : 'Invoices Contributing to this Summary'}</span>
                </h3>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => triggerPrint('invoices_only')}
                    className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer no-print"
                    title={isBn ? 'শুধু ইনভয়েস তালিকা প্রিন্ট করুন' : 'Print Invoices Report Only'}
                  >
                    <Printer className="w-3.5 h-3.5 text-slate-600" />
                    <span>{isBn ? 'প্রিন্ট রিপোর্ট' : 'Print Report'}</span>
                  </button>
                  <span className="text-[11px] text-slate-500 font-mono">
                    {filteredInvoices.length} invoices
                  </span>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200 text-[11px]">
                    <tr>
                      <th className="py-2.5 px-3">Invoice No.</th>
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3">Patient</th>
                      <th className="py-2.5 px-3">Branch</th>
                      <th className="py-2.5 px-3 text-right">Total Amount</th>
                      <th className="py-2.5 px-3 text-right">Discount</th>
                      <th className="py-2.5 px-3 text-right">Paid</th>
                      <th className="py-2.5 px-3 text-right">Due</th>
                      <th className="py-2.5 px-3 text-center">Status</th>
                      <th className="py-2.5 px-3 text-center no-print">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredInvoices.map((inv) => (
                      <tr key={inv.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-2 px-3 font-mono font-bold text-slate-900">{inv.invoiceNumber}</td>
                        <td className="py-2 px-3 text-slate-600 font-mono">{formatDateDhaka(inv.createdAt)}</td>
                        <td className="py-2 px-3 font-semibold text-slate-800">{inv.patientName}</td>
                        <td className="py-2 px-3 text-slate-500 text-[11px]">{inv.branchName}</td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-slate-900">{formatTableNumber(inv.totalAmountBDT)}</td>
                        <td className="py-2 px-3 text-right font-mono text-slate-500">{formatTableNumber(inv.discountBDT)}</td>
                        <td className="py-2 px-3 text-right font-mono font-semibold text-emerald-700">{formatTableNumber(inv.paidAmountBDT)}</td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-rose-700">{formatTableNumber(inv.dueAmountBDT)}</td>
                        <td className="py-2 px-3 text-center">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                              inv.status === 'paid'
                                ? 'bg-emerald-100 text-emerald-800'
                                : inv.status === 'partially_paid'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-rose-100 text-rose-800'
                            }`}
                          >
                            {inv.status.replace('_', ' ')}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-center no-print">
                          <button
                            onClick={() => setSelectedInvoiceForA4(inv)}
                            className="p-1 text-slate-400 hover:text-slate-800 hover:bg-slate-100 rounded transition-colors cursor-pointer"
                            title="View A4 Invoice"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Item-Wise Treatment Sales Report (Exact columns matching Image 2) */}
        {activeTab === 'treatment_wise' && (
          <div className="p-4 sm:p-6 space-y-4">

            {isLoading ? (
              <TableSkeleton cols={7} rows={5} />
            ) : treatmentWiseData.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <Stethoscope className="w-10 h-10 text-slate-300 mx-auto" />
                <h4 className="text-sm font-bold text-slate-800">
                  {isBn ? 'কোনো ট্রিটমেন্ট সেলস রেকর্ড মেলেনি' : 'No Treatment Sales Records Found'}
                </h4>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  {isBn ? 'নির্বাচিত ফিল্টার বা সময়সীমায় কোনো ট্রিটমেন্ট বিক্রয় হয়নি।' : 'No treatments sold in the selected date range.'}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse border border-slate-300">
                  <thead className="bg-white text-slate-900 font-bold border-b border-slate-300">
                    <tr>
                      <th className="py-3 px-3.5 border border-slate-300 text-center w-16">SL. No.</th>
                      <th className="py-3 px-3.5 border border-slate-300">Treatment Name</th>
                      <th className="py-3 px-3.5 text-center border border-slate-300">Treatment Prices Per Session</th>
                      <th className="py-3 px-3 text-center border border-slate-300">Total Session Sales</th>
                      <th className="py-3 px-3.5 text-center border border-slate-300">Total Value</th>
                      <th className="py-3 px-3.5 text-center border border-slate-300">Discount</th>
                      <th className="py-3 px-3.5 text-center border border-slate-300">Net Revenue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {treatmentWiseData.map((row) => (
                      <tr key={row.slNo} className="hover:bg-slate-50 transition-colors font-mono">
                        <td className="py-2.5 px-3.5 text-center font-bold text-slate-900 border border-slate-300">
                          {row.slNo}
                        </td>
                        <td className="py-2.5 px-3.5 font-sans font-semibold text-slate-800 border border-slate-300">
                          {row.treatmentName}
                        </td>
                        <td className="py-2.5 px-3.5 text-center font-semibold text-slate-800 border border-slate-300 tabular-nums">
                          {formatTableNumber(row.pricePerSession)}
                        </td>
                        <td className="py-2.5 px-3 text-center font-bold text-slate-900 border border-slate-300 tabular-nums">
                          {row.totalSessionSales}
                        </td>
                        <td className="py-2.5 px-3.5 text-center font-semibold text-slate-900 border border-slate-300 tabular-nums">
                          {formatTableNumber(row.totalValue)}
                        </td>
                        <td className="py-2.5 px-3.5 text-center text-slate-600 border border-slate-300 tabular-nums">
                          {formatTableNumber(row.discount)}
                        </td>
                        <td className="py-2.5 px-3.5 text-center font-bold text-slate-900 border border-slate-300 tabular-nums bg-slate-50/50">
                          {formatTableNumber(row.netRevenue)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  {/* Grand Total Footer Row matching Image 2 */}
                  <tfoot className="bg-white font-bold border-t-2 border-slate-400 text-slate-900 text-xs">
                    <tr>
                      <td colSpan={3} className="py-3 px-3.5 text-center border border-slate-300 uppercase tracking-wider">
                        Grand Total
                      </td>
                      <td className="py-3 px-3 text-center font-mono border border-slate-300 font-bold tabular-nums">
                        {treatmentWiseTotals.totalSessionSales}
                      </td>
                      <td className="py-3 px-3.5 text-center font-mono border border-slate-300 font-bold tabular-nums">
                        {formatTableNumber(treatmentWiseTotals.totalValue)}
                      </td>
                      <td className="py-3 px-3.5 text-center font-mono border border-slate-300 font-bold tabular-nums">
                        {formatTableNumber(treatmentWiseTotals.discount)}
                      </td>
                      <td className="py-3 px-3.5 text-center font-mono font-bold border border-slate-300 tabular-nums text-slate-900">
                        {formatTableNumber(treatmentWiseTotals.netRevenue)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Item-Wise Product Sales Report (Exact columns matching Image 3) */}
        {activeTab === 'product_wise' && (
          <div className="p-4 sm:p-6 space-y-4">

            {isLoading ? (
              <TableSkeleton cols={7} rows={5} />
            ) : productWiseData.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <ShoppingBag className="w-10 h-10 text-slate-300 mx-auto" />
                <h4 className="text-sm font-bold text-slate-800">
                  {isBn ? 'কোনো প্রডাক্ট সেলস রেকর্ড মেলেনি' : 'No Product Sales Records Found'}
                </h4>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  {isBn ? 'নির্বাচিত ফিল্টার বা সময়সীমায় কোনো স্কিনকেয়ার প্রডাক্ট বিক্রয় হয়নি।' : 'No skincare products sold in the selected date range.'}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse border border-slate-300">
                  <thead className="bg-white text-slate-900 font-bold border-b border-slate-300">
                    <tr>
                      <th className="py-3 px-3.5 border border-slate-300 text-center w-16">SL. No.</th>
                      <th className="py-3 px-3.5 border border-slate-300">Product Name</th>
                      <th className="py-3 px-3.5 text-center border border-slate-300">Product Price Per Quantity</th>
                      <th className="py-3 px-3 text-center border border-slate-300">Total Sale Quantity</th>
                      <th className="py-3 px-3.5 text-center border border-slate-300">Total value</th>
                      <th className="py-3 px-3.5 text-center border border-slate-300">Discount</th>
                      <th className="py-3 px-3.5 text-center border border-slate-300">Net Revenue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {productWiseData.map((row) => (
                      <tr key={row.slNo} className="hover:bg-slate-50 transition-colors font-mono">
                        <td className="py-2.5 px-3.5 text-center font-bold text-slate-900 border border-slate-300">
                          {row.slNo}
                        </td>
                        <td className="py-2.5 px-3.5 font-sans font-semibold text-slate-800 border border-slate-300">
                          {row.productName}
                        </td>
                        <td className="py-2.5 px-3.5 text-center font-semibold text-slate-800 border border-slate-300 tabular-nums">
                          {formatTableNumber(row.pricePerQty)}
                        </td>
                        <td className="py-2.5 px-3 text-center font-bold text-slate-900 border border-slate-300 tabular-nums">
                          {row.totalSaleQty}
                        </td>
                        <td className="py-2.5 px-3.5 text-center font-semibold text-slate-900 border border-slate-300 tabular-nums">
                          {formatTableNumber(row.totalValue)}
                        </td>
                        <td className="py-2.5 px-3.5 text-center text-slate-600 border border-slate-300 tabular-nums">
                          {formatTableNumber(row.discount)}
                        </td>
                        <td className="py-2.5 px-3.5 text-center font-bold text-slate-900 border border-slate-300 tabular-nums bg-slate-50/50">
                          {formatTableNumber(row.netRevenue)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  {/* Grand Total Footer Row matching Image 3 */}
                  <tfoot className="bg-white font-bold border-t-2 border-slate-400 text-slate-900 text-xs">
                    <tr>
                      <td colSpan={3} className="py-3 px-3.5 text-center border border-slate-300 uppercase tracking-wider">
                        Grand Total
                      </td>
                      <td className="py-3 px-3 text-center font-mono border border-slate-300 font-bold tabular-nums">
                        {productWiseTotals.totalSaleQty}
                      </td>
                      <td className="py-3 px-3.5 text-center font-mono border border-slate-300 font-bold tabular-nums">
                        {formatTableNumber(productWiseTotals.totalValue)}
                      </td>
                      <td className="py-3 px-3.5 text-center font-mono border border-slate-300 font-bold tabular-nums">
                        {formatTableNumber(productWiseTotals.discount)}
                      </td>
                      <td className="py-3 px-3.5 text-center font-mono font-bold border border-slate-300 tabular-nums text-slate-900">
                        {formatTableNumber(productWiseTotals.netRevenue)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Tab 4: Staff Discount Audit (Staff Own & Staff Refer by Employee ID) */}
        {activeTab === 'staff_discounts' && (
          <div className="p-4 sm:p-6 space-y-6">
            {/* Staff Discount Summary Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Staff Own Discount</p>
                <p className="text-xl font-bold text-emerald-700 font-mono tabular-nums mt-1">
                  {formatTableNumber(staffDiscountTotals.ownDiscountBDT)} BDT
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">{staffDiscountTotals.ownCount} bills</p>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Staff Refer Discount</p>
                <p className="text-xl font-bold text-blue-700 font-mono tabular-nums mt-1">
                  {formatTableNumber(staffDiscountTotals.referDiscountBDT)} BDT
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">{staffDiscountTotals.referCount} bills</p>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Total Staff Discount</p>
                <p className="text-xl font-bold text-slate-900 font-mono tabular-nums mt-1">
                  {formatTableNumber(staffDiscountTotals.totalDiscountBDT)} BDT
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">{staffDiscountTotals.totalInvoices} total bills</p>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Unique Employee IDs</p>
                <p className="text-xl font-bold text-slate-900 font-mono tabular-nums mt-1">
                  {staffDiscountTotals.uniqueStaffCount}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Net billed: {formatTableNumber(staffDiscountTotals.totalNetBillBDT)} BDT
                </p>
              </div>
            </div>

            {isLoading ? (
              <TableSkeleton cols={8} rows={4} />
            ) : staffDiscountRows.length === 0 ? (
              <div className="p-10 text-center space-y-2 border border-dashed border-slate-200 rounded-xl">
                <BadgeCheck className="w-10 h-10 text-slate-300 mx-auto" />
                <h4 className="text-sm font-bold text-slate-800">
                  {isBn ? 'কোনো স্টাফ ডিসকাউন্ট বিল পাওয়া যায়নি' : 'No Staff Own / Refer Discount Invoices Found'}
                </h4>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Invoices issued using Staff Own or Staff Refer verification will appear here with Employee ID totals.
                </p>
              </div>
            ) : (
              <>
                {/* Employee-Wise Monthly/Period Breakdown */}
                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    Employee-Wise Discount Summary
                  </h3>
                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200 text-[11px]">
                        <tr>
                          <th className="py-2.5 px-3">Employee ID</th>
                          <th className="py-2.5 px-3">Staff Name</th>
                          <th className="py-2.5 px-3">Department</th>
                          <th className="py-2.5 px-3 text-center">Own Bills</th>
                          <th className="py-2.5 px-3 text-right">Own Discount</th>
                          <th className="py-2.5 px-3 text-center">Refer Bills</th>
                          <th className="py-2.5 px-3 text-right">Refer Discount</th>
                          <th className="py-2.5 px-3 text-right">Total Discount</th>
                          <th className="py-2.5 px-3 text-right">Total Net Billed</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {staffEmployeeSummary.map((emp) => (
                          <tr key={emp.employeeId} className="hover:bg-slate-50/80">
                            <td className="py-2.5 px-3 font-mono font-bold text-slate-900">{emp.employeeId}</td>
                            <td className="py-2.5 px-3 font-semibold text-slate-800">{emp.employeeName}</td>
                            <td className="py-2.5 px-3 text-slate-500">{emp.department}</td>
                            <td className="py-2.5 px-3 text-center font-mono tabular-nums">{emp.ownCount}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 font-semibold">
                              {formatTableNumber(emp.ownDiscountBDT)}
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono tabular-nums">{emp.referCount}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-blue-700 font-semibold">
                              {formatTableNumber(emp.referDiscountBDT)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                              {formatTableNumber(emp.totalDiscountBDT)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                              {formatTableNumber(emp.totalNetBillBDT)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Invoice-by-Invoice Staff Discount Audit Log */}
                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    Invoice-Wise Staff Discount Ledger
                  </h3>
                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200 text-[11px]">
                        <tr>
                          <th className="py-2.5 px-3">SL.</th>
                          <th className="py-2.5 px-3">Invoice #</th>
                          <th className="py-2.5 px-3">Date</th>
                          <th className="py-2.5 px-3">Type</th>
                          <th className="py-2.5 px-3">Employee ID & Name</th>
                          <th className="py-2.5 px-3">Patient</th>
                          <th className="py-2.5 px-3 text-right">Subtotal</th>
                          <th className="py-2.5 px-3 text-right">Discount</th>
                          <th className="py-2.5 px-3 text-right">Net Payable</th>
                          <th className="py-2.5 px-3">Authorized By</th>
                          <th className="py-2.5 px-3 text-center no-print">View</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {staffDiscountRows.map((row) => (
                          <tr key={row.invoice.id} className="hover:bg-slate-50/70">
                            <td className="py-2 px-3 font-mono text-slate-500">{row.slNo}</td>
                            <td className="py-2 px-3 font-mono font-bold text-slate-900">{row.invoice.invoiceNumber}</td>
                            <td className="py-2 px-3 font-mono text-slate-600">{formatDateDhaka(row.invoice.createdAt)}</td>
                            <td className="py-2 px-3 font-semibold">
                              <span
                                className={
                                  row.discountCategory === 'staff_own' ? 'text-emerald-700' : 'text-blue-700'
                                }
                              >
                                {row.discountCategory === 'staff_own' ? 'Staff Own' : 'Staff Refer'}
                              </span>
                            </td>
                            <td className="py-2 px-3">
                              <span className="font-mono font-bold text-slate-900">{row.employeeId}</span>
                              <span className="text-slate-600 ml-1.5">{row.employeeName}</span>
                            </td>
                            <td className="py-2 px-3 text-slate-700">{row.invoice.patientName}</td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums">{formatTableNumber(row.subtotalBDT)}</td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-rose-700">
                              {formatTableNumber(row.discountBDT)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                              {formatTableNumber(row.netTotalBDT)}
                            </td>
                            <td className="py-2 px-3 text-slate-600">{row.authorizedBy}</td>
                            <td className="py-2 px-3 text-center no-print">
                              <button
                                type="button"
                                onClick={() => setSelectedInvoiceForA4(row.invoice)}
                                className="p-1 text-slate-400 hover:text-slate-800 hover:bg-slate-100 rounded cursor-pointer"
                                title="View A4 Invoice"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* Tab 5: Payment-Date Cash Collection & Advance Wallet Ledger */}
        {activeTab === 'cash_ledger' && (
          <div className="p-4 sm:p-6 space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {[
                { label: 'Cash Drawer', val: salesSummary.channelTotals.cash },
                { label: 'Bangla QR', val: salesSummary.channelTotals.bangla_qr },
                { label: 'Card POS', val: salesSummary.channelTotals.card },
                { label: 'bKash MFS', val: salesSummary.channelTotals.bkash },
                { label: 'Nagad MFS', val: salesSummary.channelTotals.nagad },
                { label: 'Bank EFT', val: salesSummary.channelTotals.bank_transfer },
              ].map((ch) => (
                <div key={ch.label} className="p-3 rounded-xl border border-slate-200 bg-slate-50/70">
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">{ch.label}</span>
                  <span className="text-base font-black font-mono tabular-nums text-slate-900 mt-1 block">
                    {formatTableNumber(ch.val)} BDT
                  </span>
                </div>
              ))}
            </div>

            {isLoading ? (
              <TableSkeleton cols={7} rows={4} />
            ) : filteredCashLedgerRows.length === 0 ? (
              <div className="p-10 text-center space-y-2 border border-dashed border-slate-200 rounded-xl">
                <Wallet className="w-10 h-10 text-slate-300 mx-auto" />
                <h4 className="text-sm font-bold text-slate-800">
                  {isBn ? 'এই সময়সীমায় কোনো পেমেন্ট রসিদ পাওয়া যায়নি' : 'No Payment Receipts Found'}
                </h4>
                <p className="text-xs text-slate-500">
                  Cash collections, due recoveries, and advance wallet deposits matching the Payment Date filter appear here.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200 text-[11px]">
                    <tr>
                      <th className="py-2.5 px-3">Payment Date</th>
                      <th className="py-2.5 px-3">Receipt #</th>
                      <th className="py-2.5 px-3">Type</th>
                      <th className="py-2.5 px-3">Patient</th>
                      <th className="py-2.5 px-3">Invoice / Source</th>
                      <th className="py-2.5 px-3">Method</th>
                      <th className="py-2.5 px-3 text-right">Amount (BDT)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredCashLedgerRows.map((row) => (
                      <tr key={`${row.entryType}-${row.id}`} className="hover:bg-slate-50/70">
                        <td className="py-2 px-3 font-mono text-slate-700">{formatDateDhaka(row.paidAt)}</td>
                        <td className="py-2 px-3 font-mono font-bold text-slate-900">{row.receiptNumber}</td>
                        <td className="py-2 px-3 font-semibold">
                          <span
                            className={
                              row.entryType === 'advance_deposit'
                                ? 'text-[#0DA54F]'
                                : row.entryType === 'due_recovery'
                                ? 'text-blue-700'
                                : row.entryType === 'wallet_redemption'
                                ? 'text-slate-500'
                                : 'text-slate-800'
                            }
                          >
                            {row.entryType === 'advance_deposit'
                              ? 'Advance Deposit'
                              : row.entryType === 'due_recovery'
                              ? 'Due Received'
                              : row.entryType === 'wallet_redemption'
                              ? 'Advance Redeemed (Non-Cash)'
                              : 'Invoice Settlement'}
                          </span>
                        </td>
                        <td className="py-2 px-3 font-semibold text-slate-800">{row.patientName}</td>
                        <td className="py-2 px-3 text-slate-600 font-mono">
                          {row.invoice ? (
                            <button
                              type="button"
                              onClick={() => setSelectedInvoiceForA4(row.invoice || null)}
                              className="text-[#0DA54F] hover:underline font-bold cursor-pointer"
                            >
                              {row.referenceLabel}
                            </button>
                          ) : (
                            <span>{row.referenceLabel}</span>
                          )}
                        </td>
                        <td className="py-2 px-3 font-mono uppercase text-slate-700">{row.method.replace('_', ' ')}</td>
                        <td
                          className={`py-2 px-3 text-right font-mono font-bold tabular-nums ${
                            row.isCashInflow ? 'text-[#0DA54F]' : 'text-slate-500'
                          }`}
                        >
                          {formatTableNumber(row.amountBDT)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* A4 Invoice Preview Modal when clicking any invoice */}
      {selectedInvoiceForA4 && (
        <A4InvoiceModal
          invoice={selectedInvoiceForA4}
          onClose={() => setSelectedInvoiceForA4(null)}
        />
      )}
      </div>

      {/* Dedicated Official A4 Print View (Hidden on screen, visible on print) */}
      <div className="hidden print:block print-page bg-white text-black">
        <ReportPrintHeader
          title={printTitle}
          dateRangeLabel={printDateRangeLabel}
          branchName={printBranchName}
          filterSummary={searchQuery.trim() ? `Search: "${searchQuery.trim()}"` : undefined}
        />

        {printMode === 'active_tab' && activeTab === 'summary' && (
          <div className="space-y-4">
            <table className="w-full border-collapse border border-slate-900 text-[10.5px] text-center">
              <thead>
                <tr className="bg-[#C9C9C9] text-black font-bold">
                  <th className="py-2 px-1 border border-slate-900 leading-tight">Total Invoice</th>
                  <th className="py-2 px-1 border border-slate-900 leading-tight">Total Aesthetic Income</th>
                  <th className="py-2 px-1 border border-slate-900 leading-tight whitespace-nowrap">Discount</th>
                  <th className="py-2 px-1 border border-slate-900 leading-tight">Net Patient Revenue</th>
                  <th className="py-2 px-1 border border-slate-900 leading-tight">Product Sales</th>
                  <th className="py-2 px-1 border border-slate-900 leading-tight">Total Revenue</th>
                  <th className="py-2 px-1 border border-slate-900 leading-tight whitespace-nowrap">Due</th>
                  <th className="py-2 px-1 border border-slate-900 leading-tight">Due Received</th>
                  <th className="py-2 px-1 border border-slate-900 leading-tight">Refund / Return</th>
                  <th className="py-2 px-1 border border-slate-900 leading-tight">Total Collection</th>
                </tr>
              </thead>
              <tbody>
                <tr className="font-mono text-black">
                  <td className="py-2.5 px-1 border border-slate-900 tabular-nums font-semibold">
                    {salesSummary.totalInvoice}
                  </td>
                  <td className="py-2.5 px-1 border border-slate-900 tabular-nums">
                    {formatTableNumber(salesSummary.totalAestheticIncome)}
                  </td>
                  <td className="py-2.5 px-1 border border-slate-900 tabular-nums">
                    {formatTableNumber(salesSummary.discount)}
                  </td>
                  <td className="py-2.5 px-1 border border-slate-900 tabular-nums font-semibold">
                    {formatTableNumber(salesSummary.netPatientRevenue)}
                  </td>
                  <td className="py-2.5 px-1 border border-slate-900 tabular-nums">
                    {formatTableNumber(salesSummary.productSales)}
                  </td>
                  <td className="py-2.5 px-1 border border-slate-900 tabular-nums font-semibold">
                    {formatTableNumber(salesSummary.totalRevenue)}
                  </td>
                  <td className="py-2.5 px-1 border border-slate-900 tabular-nums">
                    {formatTableNumber(salesSummary.due)}
                  </td>
                  <td className="py-2.5 px-1 border border-slate-900 tabular-nums">
                    {formatTableNumber(salesSummary.dueReceived)}
                  </td>
                  <td className="py-2.5 px-1 border border-slate-900 tabular-nums font-semibold">
                    <div>{formatTableNumber(salesSummary.totalRefunded)}</div>
                    {salesSummary.totalRefunded > 0 && (
                      <div className="text-[8.5px] font-sans font-normal text-slate-700 leading-tight mt-0.5 whitespace-nowrap">
                        C: {formatTableNumber(salesSummary.cashRefunded)} / W: {formatTableNumber(salesSummary.walletRefunded)}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 px-1 border border-slate-900 tabular-nums font-bold">
                    {formatTableNumber(salesSummary.totalCollection)}
                  </td>
                </tr>
              </tbody>
            </table>

            {periodRefunds.length > 0 && (
              <div className="break-inside-avoid">
                <div className="flex items-center justify-between mb-1.5 text-[11px] font-bold text-black">
                  <span>Refunds &amp; Product Returns ({periodRefunds.length})</span>
                  <span className="font-mono text-[10px]">
                    Cash: {formatTableNumber(salesSummary.cashRefunded)} BDT | Advance Wallet: {formatTableNumber(salesSummary.walletRefunded)} BDT | Total: {formatTableNumber(salesSummary.totalRefunded)} BDT
                  </span>
                </div>
                <table className="w-full border-collapse border border-slate-900 text-[10px]">
                  <thead>
                    <tr className="bg-[#C9C9C9] text-black font-bold text-center">
                      <th className="py-1.5 px-1.5 border border-slate-900 whitespace-nowrap">Ref # / Date</th>
                      <th className="py-1.5 px-1.5 border border-slate-900 whitespace-nowrap">Invoice #</th>
                      <th className="py-1.5 px-1.5 border border-slate-900 text-left">Patient</th>
                      <th className="py-1.5 px-1.5 border border-slate-900 whitespace-nowrap">Type</th>
                      <th className="py-1.5 px-1.5 border border-slate-900 text-left">Returned Items</th>
                      <th className="py-1.5 px-1.5 border border-slate-900 whitespace-nowrap">Method</th>
                      <th className="py-1.5 px-1.5 border border-slate-900 text-right whitespace-nowrap">Amount (BDT)</th>
                      <th className="py-1.5 px-1.5 border border-slate-900 text-left">Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {periodRefunds.map((ref) => {
                      const rType = ref.refundType || 'payment_refund';
                      const typeLabel =
                        rType === 'product_return'
                          ? 'Product Return'
                          : rType === 'treatment_session'
                          ? 'Treatment Session'
                          : 'Payment Refund';
                      const itemsLabel =
                        ref.returnedItems && ref.returnedItems.length > 0
                          ? ref.returnedItems
                              .map(
                                (it) =>
                                  `${it.description} × ${it.quantity} (${it.condition === 'damaged' ? 'Damaged' : 'Restocked'})`
                              )
                              .join(', ')
                          : '—';
                      return (
                        <tr key={ref.id} className="text-black">
                          <td className="py-1.5 px-1.5 border border-slate-900 whitespace-nowrap">
                            <div className="font-mono font-semibold">{ref.refundNumber}</div>
                            <div className="text-[9px] text-slate-700">{formatDateDhaka(ref.paidAt || ref.createdAt)}</div>
                          </td>
                          <td className="py-1.5 px-1.5 border border-slate-900 font-mono whitespace-nowrap">
                            {ref.invoiceNumber}
                          </td>
                          <td className="py-1.5 px-1.5 border border-slate-900 text-left">
                            {ref.patientName}
                          </td>
                          <td className="py-1.5 px-1.5 border border-slate-900 text-center whitespace-nowrap">
                            {typeLabel}
                          </td>
                          <td className="py-1.5 px-1.5 border border-slate-900 text-left">
                            {itemsLabel}
                          </td>
                          <td className="py-1.5 px-1.5 border border-slate-900 text-center whitespace-nowrap">
                            {ref.method === 'wallet' ? 'Advance Wallet' : ref.method === 'cash' ? 'Cash' : ref.method}
                          </td>
                          <td className="py-1.5 px-1.5 border border-slate-900 text-right font-mono tabular-nums font-semibold">
                            {formatTableNumber(ref.amountBDT)}
                          </td>
                          <td className="py-1.5 px-1.5 border border-slate-900 text-left">
                            {ref.reason || '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="font-bold text-black bg-slate-50">
                      <td colSpan={6} className="py-1.5 px-1.5 border border-slate-900 text-right">
                        Total Refunds &amp; Returns
                      </td>
                      <td className="py-1.5 px-1.5 border border-slate-900 text-right font-mono tabular-nums">
                        {formatTableNumber(salesSummary.totalRefunded)}
                      </td>
                      <td className="py-1.5 px-1.5 border border-slate-900 text-[9px] font-normal">
                        Cash: {formatTableNumber(salesSummary.cashRefunded)} | Wallet: {formatTableNumber(salesSummary.walletRefunded)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        )}

        {printMode === 'invoices_only' && (
          <div>
            <div className="flex items-center justify-between mb-2 text-[11px] font-bold text-black">
              <span>Invoices Contributing to this Summary ({filteredInvoices.length})</span>
              <span className="font-mono text-[10px]">
                {filteredInvoices.length} invoice(s)
              </span>
            </div>
            <table className="w-full border-collapse border border-slate-900 text-[10px]">
              <thead>
                <tr className="bg-[#C9C9C9] text-black font-bold text-center">
                  <th className="py-1.5 px-1.5 border border-slate-900 whitespace-nowrap">Invoice No.</th>
                  <th className="py-1.5 px-1.5 border border-slate-900 whitespace-nowrap">Date</th>
                  <th className="py-1.5 px-1.5 border border-slate-900 text-left">Patient</th>
                  <th className="py-1.5 px-1.5 border border-slate-900 text-left">Branch</th>
                  <th className="py-1.5 px-1.5 border border-slate-900 text-right whitespace-nowrap">Total Amount</th>
                  <th className="py-1.5 px-1.5 border border-slate-900 text-right whitespace-nowrap">Discount</th>
                  <th className="py-1.5 px-1.5 border border-slate-900 text-right whitespace-nowrap">Paid</th>
                  <th className="py-1.5 px-1.5 border border-slate-900 text-right whitespace-nowrap">Due</th>
                  <th className="py-1.5 px-1.5 border border-slate-900 text-center whitespace-nowrap">Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredInvoices.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-4 text-center border border-slate-900 text-slate-600">
                      No invoices found for this period.
                    </td>
                  </tr>
                ) : (
                  filteredInvoices.map((inv) => (
                    <tr key={inv.id} className="text-black">
                      <td className="py-1.5 px-1.5 border border-slate-900 font-mono font-semibold whitespace-nowrap">
                        {inv.invoiceNumber}
                      </td>
                      <td className="py-1.5 px-1.5 border border-slate-900 font-mono whitespace-nowrap">
                        {formatDateDhaka(inv.createdAt)}
                      </td>
                      <td className="py-1.5 px-1.5 border border-slate-900 text-left font-medium">
                        {inv.patientName}
                      </td>
                      <td className="py-1.5 px-1.5 border border-slate-900 text-left">
                        {inv.branchName}
                      </td>
                      <td className="py-1.5 px-1.5 border border-slate-900 text-right font-mono tabular-nums font-semibold">
                        {formatTableNumber(inv.totalAmountBDT)}
                      </td>
                      <td className="py-1.5 px-1.5 border border-slate-900 text-right font-mono tabular-nums">
                        {formatTableNumber(inv.discountBDT)}
                      </td>
                      <td className="py-1.5 px-1.5 border border-slate-900 text-right font-mono tabular-nums font-semibold">
                        {formatTableNumber(inv.paidAmountBDT)}
                      </td>
                      <td className="py-1.5 px-1.5 border border-slate-900 text-right font-mono tabular-nums font-semibold">
                        {formatTableNumber(inv.dueAmountBDT)}
                      </td>
                      <td className="py-1.5 px-1.5 border border-slate-900 text-center uppercase text-[8.5px] font-bold whitespace-nowrap">
                        {inv.status.replace('_', ' ')}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {filteredInvoices.length > 0 && (
                <tfoot>
                  <tr className="font-bold text-black bg-slate-50">
                    <td colSpan={4} className="py-1.5 px-1.5 border border-slate-900 text-right">
                      Grand Total
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-900 text-right font-mono tabular-nums">
                      {formatTableNumber(filteredInvoices.reduce((s, i) => s + Number(i.totalAmountBDT || 0), 0))}
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-900 text-right font-mono tabular-nums">
                      {formatTableNumber(filteredInvoices.reduce((s, i) => s + Number(i.discountBDT || 0), 0))}
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-900 text-right font-mono tabular-nums">
                      {formatTableNumber(filteredInvoices.reduce((s, i) => s + Number(i.paidAmountBDT || 0), 0))}
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-900 text-right font-mono tabular-nums">
                      {formatTableNumber(filteredInvoices.reduce((s, i) => s + Number(i.dueAmountBDT || 0), 0))}
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-900" />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}

        {printMode === 'active_tab' && activeTab === 'treatment_wise' && (
          <table className="w-full border-collapse border border-slate-900 text-[11px]">
            <thead>
              <tr className="bg-[#C9C9C9] text-black font-bold text-center">
                <th className="py-2 px-2 border border-slate-900 whitespace-nowrap w-14">SL. No.</th>
                <th className="py-2 px-2 border border-slate-900 text-center">Treatment Name</th>
                <th className="py-2 px-2 border border-slate-900 leading-tight">Treatment Prices Per Session</th>
                <th className="py-2 px-2 border border-slate-900 leading-tight">Total Session Sales</th>
                <th className="py-2 px-2 border border-slate-900 leading-tight">Total Value</th>
                <th className="py-2 px-2 border border-slate-900 whitespace-nowrap">Discount</th>
                <th className="py-2 px-2 border border-slate-900 leading-tight">Net Revenue</th>
              </tr>
            </thead>
            <tbody>
              {treatmentWiseData.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center border border-slate-900 text-slate-600">
                    No treatment sales records found for this period.
                  </td>
                </tr>
              ) : (
                treatmentWiseData.map((row) => (
                  <tr key={row.slNo} className="text-black">
                    <td className="py-2 px-2 border border-slate-900 text-center font-mono">
                      {row.slNo}
                    </td>
                    <td className="py-2 px-2 border border-slate-900 text-left font-medium">
                      {row.treatmentName}
                    </td>
                    <td className="py-2 px-2 border border-slate-900 text-right font-mono tabular-nums">
                      {formatTableNumber(row.pricePerSession)}
                    </td>
                    <td className="py-2 px-2 border border-slate-900 text-right font-mono tabular-nums">
                      {row.totalSessionSales}
                    </td>
                    <td className="py-2 px-2 border border-slate-900 text-right font-mono tabular-nums">
                      {formatTableNumber(row.totalValue)}
                    </td>
                    <td className="py-2 px-2 border border-slate-900 text-right font-mono tabular-nums">
                      {formatTableNumber(row.discount)}
                    </td>
                    <td className="py-2 px-2 border border-slate-900 text-right font-mono tabular-nums font-semibold">
                      {formatTableNumber(row.netRevenue)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {treatmentWiseData.length > 0 && (
              <tfoot>
                <tr className="font-bold text-black bg-slate-50">
                  <td colSpan={3} className="py-2 px-2 border border-slate-900 text-center">
                    Grand Total
                  </td>
                  <td className="py-2 px-2 border border-slate-900 text-right font-mono tabular-nums">
                    {treatmentWiseTotals.totalSessionSales}
                  </td>
                  <td className="py-2 px-2 border border-slate-900 text-right font-mono tabular-nums">
                    {formatTableNumber(treatmentWiseTotals.totalValue)}
                  </td>
                  <td className="py-2 px-2 border border-slate-900 text-right font-mono tabular-nums">
                    {formatTableNumber(treatmentWiseTotals.discount)}
                  </td>
                  <td className="py-2 px-2 border border-slate-900 text-right font-mono tabular-nums">
                    {formatTableNumber(treatmentWiseTotals.netRevenue)}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        )}

        {printMode === 'active_tab' && activeTab === 'product_wise' && (
          <table className="w-full border-collapse border border-slate-900 text-[11px]">
            <thead>
              <tr className="bg-[#C9C9C9] text-black font-bold text-center">
                <th className="py-2 px-2 border border-slate-900 whitespace-nowrap w-14">SL. No.</th>
                <th className="py-2 px-2 border border-slate-900 text-center">Product Name</th>
                <th className="py-2 px-2 border border-slate-900 leading-tight">Product Price Per Quantity</th>
                <th className="py-2 px-2 border border-slate-900 leading-tight">Total Sale Quantity</th>
                <th className="py-2 px-2 border border-slate-900 leading-tight">Total value</th>
                <th className="py-2 px-2 border border-slate-900 whitespace-nowrap">Discount</th>
                <th className="py-2 px-2 border border-slate-900 leading-tight">Net Revenue</th>
              </tr>
            </thead>
            <tbody>
              {productWiseData.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center border border-slate-900 text-slate-600">
                    No product sales records found for this period.
                  </td>
                </tr>
              ) : (
                productWiseData.map((row) => (
                  <tr key={row.slNo} className="text-black">
                    <td className="py-2 px-2 border border-slate-900 text-center font-mono">
                      {row.slNo}
                    </td>
                    <td className="py-2 px-2 border border-slate-900 text-left font-medium">
                      {row.productName}
                    </td>
                    <td className="py-2 px-2 border border-slate-900 text-right font-mono tabular-nums">
                      {formatTableNumber(row.pricePerQty)}
                    </td>
                    <td className="py-2 px-2 border border-slate-900 text-right font-mono tabular-nums">
                      {row.totalSaleQty}
                    </td>
                    <td className="py-2 px-2 border border-slate-900 text-right font-mono tabular-nums">
                      {formatTableNumber(row.totalValue)}
                    </td>
                    <td className="py-2 px-2 border border-slate-900 text-right font-mono tabular-nums">
                      {formatTableNumber(row.discount)}
                    </td>
                    <td className="py-2 px-2 border border-slate-900 text-right font-mono tabular-nums font-semibold">
                      {formatTableNumber(row.netRevenue)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {productWiseData.length > 0 && (
              <tfoot>
                <tr className="font-bold text-black bg-slate-50">
                  <td colSpan={3} className="py-2 px-2 border border-slate-900 text-center">
                    Grand Total
                  </td>
                  <td className="py-2 px-2 border border-slate-900 text-right font-mono tabular-nums">
                    {productWiseTotals.totalSaleQty}
                  </td>
                  <td className="py-2 px-2 border border-slate-900 text-right font-mono tabular-nums">
                    {formatTableNumber(productWiseTotals.totalValue)}
                  </td>
                  <td className="py-2 px-2 border border-slate-900 text-right font-mono tabular-nums">
                    {formatTableNumber(productWiseTotals.discount)}
                  </td>
                  <td className="py-2 px-2 border border-slate-900 text-right font-mono tabular-nums">
                    {formatTableNumber(productWiseTotals.netRevenue)}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        )}

        {printMode === 'active_tab' && activeTab === 'staff_discounts' && (
          <table className="w-full border-collapse border border-slate-900 text-[11px]">
            <thead>
              <tr className="bg-[#C9C9C9] text-black font-bold text-center">
                <th className="py-2 px-1.5 border border-slate-900 w-10">SL</th>
                <th className="py-2 px-1.5 border border-slate-900">Invoice #</th>
                <th className="py-2 px-1.5 border border-slate-900">Date</th>
                <th className="py-2 px-1.5 border border-slate-900">Type</th>
                <th className="py-2 px-1.5 border border-slate-900">Employee ID</th>
                <th className="py-2 px-1.5 border border-slate-900">Staff Name</th>
                <th className="py-2 px-1.5 border border-slate-900">Patient</th>
                <th className="py-2 px-1.5 border border-slate-900">Discount</th>
                <th className="py-2 px-1.5 border border-slate-900">Net Bill</th>
                <th className="py-2 px-1.5 border border-slate-900">Authorized By</th>
              </tr>
            </thead>
            <tbody>
              {staffDiscountRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-6 text-center border border-slate-900 text-slate-600">
                    No Staff Own or Staff Refer discount invoices recorded in this period.
                  </td>
                </tr>
              ) : (
                staffDiscountRows.map((row) => (
                  <tr key={row.invoice.id} className="text-black">
                    <td className="py-1.5 px-1.5 border border-slate-900 text-center font-mono">{row.slNo}</td>
                    <td className="py-1.5 px-1.5 border border-slate-900 font-mono">{row.invoice.invoiceNumber}</td>
                    <td className="py-1.5 px-1.5 border border-slate-900 font-mono">{formatDateDhaka(row.invoice.createdAt)}</td>
                    <td className="py-1.5 px-1.5 border border-slate-900">
                      {row.discountCategory === 'staff_own' ? 'Staff Own' : 'Staff Refer'}
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-900 font-mono font-semibold">{row.employeeId}</td>
                    <td className="py-1.5 px-1.5 border border-slate-900">{row.employeeName}</td>
                    <td className="py-1.5 px-1.5 border border-slate-900">{row.invoice.patientName}</td>
                    <td className="py-1.5 px-1.5 border border-slate-900 text-right font-mono tabular-nums font-semibold">
                      {formatTableNumber(row.discountBDT)}
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-900 text-right font-mono tabular-nums">
                      {formatTableNumber(row.netTotalBDT)}
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-900">{row.authorizedBy}</td>
                  </tr>
                ))
              )}
            </tbody>
            {staffDiscountRows.length > 0 && (
              <tfoot>
                <tr className="font-bold text-black bg-slate-50">
                  <td colSpan={7} className="py-2 px-2 border border-slate-900 text-center">
                    Grand Total (Own: {formatTableNumber(staffDiscountTotals.ownDiscountBDT)} · Refer: {formatTableNumber(staffDiscountTotals.referDiscountBDT)})
                  </td>
                  <td className="py-2 px-1.5 border border-slate-900 text-right font-mono tabular-nums">
                    {formatTableNumber(staffDiscountTotals.totalDiscountBDT)}
                  </td>
                  <td className="py-2 px-1.5 border border-slate-900 text-right font-mono tabular-nums">
                    {formatTableNumber(staffDiscountTotals.totalNetBillBDT)}
                  </td>
                  <td className="py-2 px-1.5 border border-slate-900 text-center font-mono">
                    {staffDiscountTotals.uniqueStaffCount} Staff
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        )}

        {printMode === 'active_tab' && activeTab === 'cash_ledger' && (
          <table className="w-full border-collapse border border-slate-900 text-[11px]">
            <thead>
              <tr className="bg-[#C9C9C9] text-black font-bold text-center">
                <th className="py-2 px-1.5 border border-slate-900">Payment Date</th>
                <th className="py-2 px-1.5 border border-slate-900">Receipt #</th>
                <th className="py-2 px-1.5 border border-slate-900">Type</th>
                <th className="py-2 px-1.5 border border-slate-900">Patient</th>
                <th className="py-2 px-1.5 border border-slate-900">Invoice / Reference</th>
                <th className="py-2 px-1.5 border border-slate-900">Method</th>
                <th className="py-2 px-1.5 border border-slate-900">Amount</th>
              </tr>
            </thead>
            <tbody>
              {filteredCashLedgerRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center border border-slate-900 text-slate-600">
                    No cash receipts or advance deposits found for this period.
                  </td>
                </tr>
              ) : (
                filteredCashLedgerRows.map((row) => (
                  <tr key={`${row.entryType}-${row.id}`} className="text-black">
                    <td className="py-1.5 px-1.5 border border-slate-900 font-mono">{formatDateDhaka(row.paidAt)}</td>
                    <td className="py-1.5 px-1.5 border border-slate-900 font-mono">{row.receiptNumber}</td>
                    <td className="py-1.5 px-1.5 border border-slate-900">{row.entryType.replace('_', ' ')}</td>
                    <td className="py-1.5 px-1.5 border border-slate-900">{row.patientName}</td>
                    <td className="py-1.5 px-1.5 border border-slate-900 font-mono">{row.referenceLabel}</td>
                    <td className="py-1.5 px-1.5 border border-slate-900 font-mono uppercase">{row.method}</td>
                    <td className="py-1.5 px-1.5 border border-slate-900 text-right font-mono tabular-nums font-semibold">
                      {formatTableNumber(row.amountBDT)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot>
              <tr className="font-bold text-black bg-slate-50">
                <td colSpan={6} className="py-2 px-2 border border-slate-900 text-right">
                  Net Cash / Bank Inflow (Same-Day: {formatTableNumber(salesSummary.sameDayCashReceived)} · Due Rec: {formatTableNumber(salesSummary.dueReceived)} · Adv Dep: {formatTableNumber(salesSummary.advanceDeposits)} · Cash/Bank Ref: -{formatTableNumber(Math.max(0, salesSummary.totalRefunded - salesSummary.walletRefunded))}{salesSummary.walletRefunded > 0 ? ` · Wallet Ref (non-cash): ${formatTableNumber(salesSummary.walletRefunded)}` : ''}):
                </td>
                <td className="py-2 px-1.5 border border-slate-900 text-right font-mono tabular-nums">
                  {formatTableNumber(salesSummary.totalCollection)}
                </td>
              </tr>
            </tfoot>
          </table>
        )}

        <ReportPrintFooter preparedBy={currentUser?.name} />
      </div>
    </div>
  );
};
