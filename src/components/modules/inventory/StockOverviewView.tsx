import React, { useState, useEffect, useMemo } from 'react';
import {
  Boxes,
  Search,
  RefreshCw,
  Plus,
  Calendar,
  Printer,
  Download,
  AlertTriangle,
  Sliders,
  X,
} from 'lucide-react';
import { useApp } from '../../../context/AppContext.tsx';
import { api } from '../../../api/client.ts';
import type { InventoryItem, PurchaseOrder, StockAdjustment } from '../../../types/index.ts';
import { formatBDT, formatDateDhaka, getDhakaDateOffsetISO } from '../../../utils/format.ts';
import { TableSkeleton } from '../../common/Skeleton.tsx';
import { EmptyState } from '../../common/EmptyState.tsx';
import { ReportPrintHeader, ReportPrintFooter } from '../../common/ReportPrintHeader.tsx';

interface ComputedStockRow {
  item: InventoryItem;
  purchasedQty: number;
  purchaseReturnQty: number;
  damageQty: number;
  soldQty: number;
  saleReturnQty: number;
  currentStock: number;
  rate: number;
  stockValue: number;
  isLowStock: boolean;
  isExpiringSoon: boolean;
  isExpired: boolean;
}

export const StockOverviewView: React.FC = () => {
  const { addToast, navigate, language, activeBranchId, branches, currentUser } = useApp();
  const isBn = language === 'bn';

  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);
  const [adjustments, setAdjustments] = useState<StockAdjustment[]>([]);
  const [purchases, setPurchases] = useState<PurchaseOrder[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [allowDataExport, setAllowDataExport] = useState(true);

  // Filtering States
  const [dateFilter, setDateFilter] = useState<'today' | 'yesterday' | 'week' | 'month' | 'all' | 'custom'>('all');
  const [customFrom, setCustomFrom] = useState<string>(() => getDhakaDateOffsetISO(-30));
  const [customTo, setCustomTo] = useState<string>(() => getDhakaDateOffsetISO(0));
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [alertFilter, setAlertFilter] = useState<'all' | 'low_stock' | 'expiring'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Quick Stock Adjustment Modal State
  const [adjustModalItem, setAdjustModalItem] = useState<InventoryItem | null>(null);
  const [adjustType, setAdjustType] = useState<
    'restock' | 'clinic_use' | 'tester' | 'damaged' | 'expired' | 'audit_correction'
  >('clinic_use');
  const [adjustQty, setAdjustQty] = useState<string>('1');
  const [adjustReason, setAdjustReason] = useState<string>('');
  const [isSubmittingAdjust, setIsSubmittingAdjust] = useState(false);

  const branchParam = activeBranchId && activeBranchId !== 'all' ? activeBranchId : undefined;

  const fetchStockData = async () => {
    setIsLoading(true);
    try {
      const [itemsRes, adjRes, poRes] = await Promise.all([
        api.inventory.list({ branchId: branchParam }),
        api.inventory.listAdjustments(activeBranchId),
        api.inventory.listPurchases().catch(() => [] as PurchaseOrder[]),
      ]);
      setInventoryItems(itemsRes.filter((it) => it.isActive !== false));
      setAdjustments(adjRes);
      setPurchases(poRes);
    } catch (err: unknown) {
      addToast({
        type: 'error',
        title: isBn ? 'স্টক ডাটা লোড ব্যর্থ' : 'Failed to load stock overview',
        description: (err as Error).message,
      });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void fetchStockData();
  }, [activeBranchId]);

  useEffect(() => {
    api.settings
      .getPolicySummary()
      .then((p) => setAllowDataExport(p.allowDataExport))
      .catch(() => undefined);
  }, []);

  const todayDhaka = getDhakaDateOffsetISO(0);
  const yesterdayDhaka = getDhakaDateOffsetISO(-1);
  const weekAgoDhaka = getDhakaDateOffsetISO(-6);
  const monthPrefix = todayDhaka.slice(0, 7);
  const expiryWarningCutoff = getDhakaDateOffsetISO(30);

  const isDateInRange = (isoDate: string | undefined): boolean => {
    if (dateFilter === 'all') return true;
    const day = (isoDate || '').slice(0, 10);
    if (!day) return false;
    if (dateFilter === 'today') return day === todayDhaka;
    if (dateFilter === 'yesterday') return day === yesterdayDhaka;
    if (dateFilter === 'week') return day >= weekAgoDhaka && day <= todayDhaka;
    if (dateFilter === 'month') return day.startsWith(monthPrefix);
    if (dateFilter === 'custom') {
      if (customFrom && day < customFrom) return false;
      if (customTo && day > customTo) return false;
      return true;
    }
    return true;
  };

  const categories = useMemo(() => {
    const set = new Set<string>();
    inventoryItems.forEach((it) => {
      if (it.category) set.add(it.category);
    });
    return ['all', ...Array.from(set)];
  }, [inventoryItems]);

  // Compute real per-item metrics from live InventoryItem, StockAdjustments & POs
  const stockRows = useMemo<ComputedStockRow[]>(() => {
    const periodAdjustments = adjustments.filter((adj) => isDateInRange(adj.adjustedAt));

    return inventoryItems.map((item) => {
      const itemAdj = periodAdjustments.filter((a) => a.itemId === item.id);
      let restockQty = 0;
      let damageQty = 0;
      let soldQty = 0;
      let saleReturnQty = 0;
      let purchaseReturnQty = 0;

      itemAdj.forEach((adj) => {
        const delta = Number(adj.quantityDelta || 0);
        if (adj.adjustmentType === 'restock' && delta > 0) {
          restockQty += delta;
        } else if (
          (adj.adjustmentType === 'damaged' ||
            adj.adjustmentType === 'expired' ||
            adj.adjustmentType === 'clinic_use' ||
            adj.adjustmentType === 'tester') &&
          delta < 0
        ) {
          damageQty += Math.abs(delta);
        } else if (adj.adjustmentType === 'sale') {
          if (delta < 0) soldQty += Math.abs(delta);
          else if (delta > 0) saleReturnQty += delta;
        } else if (adj.adjustmentType === 'sale_return' && delta > 0) {
          saleReturnQty += delta;
        } else if (adj.adjustmentType === 'audit_correction') {
          if (delta > 0) restockQty += delta;
          else if (delta < 0) purchaseReturnQty += Math.abs(delta);
        }
      });

      // Also track received PO qty in period if adjustments had no restock logs for a seeded PO
      if (restockQty === 0 && dateFilter === 'all') {
        const poReceivedSum = purchases.reduce((sum, po) => {
          const line = (po.items || []).find((li) => li.itemId === item.id);
          return sum + Number(line?.receivedQty || 0);
        }, 0);
        const impliedOpening = Math.max(
          poReceivedSum,
          item.currentStock + purchaseReturnQty + damageQty + Math.max(0, soldQty - saleReturnQty)
        );
        restockQty = impliedOpening;
      }

      const expDate = (item.expiryDate || '').slice(0, 10);
      const isExpired = Boolean(expDate && expDate < todayDhaka) || item.status === 'expired';
      const isExpiringSoon = Boolean(expDate && expDate >= todayDhaka && expDate <= expiryWarningCutoff);
      const isLowStock = item.currentStock <= item.reorderLevel;

      return {
        item,
        purchasedQty: restockQty,
        purchaseReturnQty,
        damageQty,
        soldQty,
        saleReturnQty,
        currentStock: item.currentStock,
        rate: item.unitCostBDT,
        stockValue: item.currentStock * item.unitCostBDT,
        isLowStock,
        isExpiringSoon,
        isExpired,
      };
    });
  }, [inventoryItems, adjustments, purchases, dateFilter, customFrom, customTo, todayDhaka, expiryWarningCutoff]);

  const alertCounts = useMemo(() => {
    let lowStock = 0;
    let expiring = 0;
    stockRows.forEach((r) => {
      if (r.isLowStock) lowStock++;
      if (r.isExpiringSoon || r.isExpired) expiring++;
    });
    return { lowStock, expiring };
  }, [stockRows]);

  const filteredRows = useMemo(() => {
    return stockRows.filter((row) => {
      if (categoryFilter !== 'all' && row.item.category !== categoryFilter) return false;
      if (alertFilter === 'low_stock' && !row.isLowStock) return false;
      if (alertFilter === 'expiring' && !row.isExpiringSoon && !row.isExpired) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesCode = (row.item.itemCode || '').toLowerCase().includes(q);
        const matchesName = row.item.name.toLowerCase().includes(q);
        const matchesBrand = (row.item.brand || '').toLowerCase().includes(q);
        const matchesCat = (row.item.category || '').toLowerCase().includes(q);
        const matchesBatch = (row.item.batchNumber || '').toLowerCase().includes(q);
        const matchesBarcode = (row.item.barcode || '').toLowerCase().includes(q);
        const matchesSku = (row.item.sku || '').toLowerCase().includes(q);
        if (
          !matchesCode &&
          !matchesName &&
          !matchesBrand &&
          !matchesCat &&
          !matchesBatch &&
          !matchesBarcode &&
          !matchesSku
        ) {
          return false;
        }
      }
      return true;
    });
  }, [stockRows, categoryFilter, alertFilter, searchQuery]);

  const grandTotals = useMemo(() => {
    return filteredRows.reduce(
      (acc, r) => ({
        totalPurchases: acc.totalPurchases + r.purchasedQty,
        totalPurchaseReturns: acc.totalPurchaseReturns + r.purchaseReturnQty,
        totalDamages: acc.totalDamages + r.damageQty,
        totalSold: acc.totalSold + r.soldQty,
        totalSalesReturns: acc.totalSalesReturns + r.saleReturnQty,
        totalStockQty: acc.totalStockQty + r.currentStock,
        totalStockValue: acc.totalStockValue + r.stockValue,
      }),
      {
        totalPurchases: 0,
        totalPurchaseReturns: 0,
        totalDamages: 0,
        totalSold: 0,
        totalSalesReturns: 0,
        totalStockQty: 0,
        totalStockValue: 0,
      }
    );
  }, [filteredRows]);

  const formatNumber = (num: number) => Number(num).toLocaleString('en-US');

  const handleExportCSV = () => {
    if (!allowDataExport) {
      addToast({
        type: 'error',
        title: isBn ? 'এক্সপোর্ট নিষ্ক্রিয়' : 'Export Restricted',
        description: 'Data export is disabled by clinic security policy.',
      });
      return;
    }
    const headers = [
      'Product ID',
      'Product Name',
      'Category',
      'Batch No',
      'Expiry Date',
      'In / Restock',
      'Out / Audit (-)',
      'Clinic Use / Damage',
      'Sale (Sold)',
      'Sale (Return)',
      'Current Stock Qty',
      'Unit Cost Rate (BDT)',
      'Stock Value (BDT)',
    ];

    const rows = filteredRows.map((r) =>
      [
        `"${r.item.itemCode}"`,
        `"${r.item.name.replace(/"/g, '""')}"`,
        `"${r.item.category}"`,
        `"${r.item.batchNumber || ''}"`,
        `"${r.item.expiryDate || ''}"`,
        r.purchasedQty,
        r.purchaseReturnQty,
        r.damageQty,
        r.soldQty,
        r.saleReturnQty,
        `"${r.currentStock} ${r.item.unit}"`,
        r.rate,
        r.stockValue,
      ].join(',')
    );

    rows.push(
      [
        '"GRAND TOTAL SUMMARY"',
        '""',
        '""',
        '""',
        '""',
        grandTotals.totalPurchases,
        grandTotals.totalPurchaseReturns,
        grandTotals.totalDamages,
        grandTotals.totalSold,
        grandTotals.totalSalesReturns,
        `"${grandTotals.totalStockQty}"`,
        '""',
        grandTotals.totalStockValue,
      ].join(',')
    );

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Stock_Report_${todayDhaka}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    addToast({
      type: 'success',
      title: isBn ? 'রিপোর্ট ডাউনলোড সম্পন্ন' : 'Report Exported',
      description: 'Live stock report CSV has been downloaded.',
    });
  };

  const openAdjustModal = (item: InventoryItem) => {
    setAdjustModalItem(item);
    setAdjustType('clinic_use');
    setAdjustQty('1');
    setAdjustReason('');
  };

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustModalItem) return;
    const rawNum = parseInt(adjustQty, 10);
    if (!Number.isFinite(rawNum) || rawNum === 0) {
      addToast({ type: 'error', title: 'Invalid Quantity', description: 'Enter a non-zero quantity.' });
      return;
    }
    if (!adjustReason.trim()) {
      addToast({ type: 'error', title: 'Reason Required', description: 'Provide an audit reason for this stock movement.' });
      return;
    }

    const signedDelta =
      adjustType === 'restock'
        ? Math.abs(rawNum)
        : adjustType === 'audit_correction'
        ? rawNum
        : -Math.abs(rawNum);

    setIsSubmittingAdjust(true);
    try {
      const res = await api.inventory.adjust({
        itemId: adjustModalItem.id,
        adjustmentType: adjustType,
        quantityDelta: signedDelta,
        reason: adjustReason.trim(),
        batchNumber: adjustModalItem.batchNumber,
      });

      setInventoryItems((prev) => prev.map((it) => (it.id === res.item.id ? res.item : it)));
      setAdjustments((prev) => [res.adjustment, ...prev]);

      addToast({
        type: 'success',
        title: isBn ? 'স্টক সমন্বয় সম্পন্ন' : 'Stock Adjusted',
        description: `${res.item.name}: new balance ${res.item.currentStock} ${res.item.unit}.`,
      });
      setAdjustModalItem(null);
    } catch (err: unknown) {
      addToast({
        type: 'error',
        title: 'Adjustment Failed',
        description: (err as Error).message,
      });
    } finally {
      setIsSubmittingAdjust(false);
    }
  };

  const printDateRangeLabel = useMemo(() => {
    if (dateFilter === 'today') return `Today (${todayDhaka})`;
    if (dateFilter === 'yesterday') return `Yesterday (${yesterdayDhaka})`;
    if (dateFilter === 'week') return `${weekAgoDhaka} to ${todayDhaka}`;
    if (dateFilter === 'month') return `This Month (${monthPrefix})`;
    if (dateFilter === 'custom') return `${customFrom || 'Start'} to ${customTo || 'Today'}`;
    return 'All Time';
  }, [dateFilter, todayDhaka, yesterdayDhaka, weekAgoDhaka, monthPrefix, customFrom, customTo]);

  const printBranchName = useMemo(() => {
    if (!activeBranchId || activeBranchId === 'all') return 'All Branches';
    return branches.find((b) => b.id === activeBranchId)?.name || activeBranchId;
  }, [activeBranchId, branches]);

  const printFilterSummary = useMemo(() => {
    const parts: string[] = [];
    if (categoryFilter !== 'all') parts.push(`Category: ${categoryFilter}`);
    if (alertFilter === 'low_stock') parts.push('Low Stock Only');
    if (alertFilter === 'expiring') parts.push('Expiring Soon Only');
    if (searchQuery.trim()) parts.push(`Search: "${searchQuery.trim()}"`);
    return parts.length > 0 ? parts.join(' • ') : undefined;
  }, [categoryFilter, alertFilter, searchQuery]);

  return (
    <div className="w-full space-y-5 animate-in fade-in duration-200">
      <div className="space-y-5 no-print print:hidden">
      {/* Top Header Card */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-amber-500 to-orange-400 flex items-center justify-center text-white shadow-xs shrink-0">
            <Boxes className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">
              {isBn ? 'ইনভেন্টরি ও ওয়্যারহাউজ স্টক রিপোর্ট' : 'Inventory & Warehouse Stock Report'}
            </h1>
            <p className="text-xs text-slate-500">
              {isBn
                ? 'লাইভ স্টক ব্যালেন্স, ব্যাচ মেয়াদ, বিক্রয় ও ক্রয় মুভমেন্ট'
                : 'Real-time branch stock valuation, batch expiry tracking & period movements'}
            </p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={fetchStockData}
            className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl flex items-center gap-1.5 transition-colors cursor-pointer"
            title="Refresh Stock"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>{isBn ? 'রিফ্রেশ' : 'Refresh'}</span>
          </button>

          <button
            onClick={() => window.print()}
            className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Printer className="w-4 h-4 text-slate-600" />
            <span>{isBn ? 'প্রিন্ট রিপোর্ট' : 'Print Report'}</span>
          </button>

          <button
            onClick={handleExportCSV}
            disabled={!allowDataExport}
            className={`px-3.5 py-2 text-xs font-semibold rounded-xl flex items-center gap-1.5 transition-colors ${
              allowDataExport
                ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer'
                : 'bg-slate-100 text-slate-400 cursor-not-allowed opacity-70'
            }`}
            title={allowDataExport ? 'Export CSV' : 'CSV export disabled by Clinic Security Policy'}
          >
            <Download className="w-4 h-4 text-slate-600" />
            <span>{isBn ? 'এক্সপোর্ট CSV' : 'Export CSV'}</span>
          </button>

          <button
            onClick={() => navigate('/inventory/purchases')}
            className="px-3.5 py-2 bg-[#0DA54F] hover:bg-[#0a8740] text-white text-xs font-semibold rounded-xl flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{isBn ? 'নতুন পারচেজ' : 'New Purchase'}</span>
          </button>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
        <div className="bg-white p-4 rounded-xl border border-slate-200/90 shadow-2xs">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
            Total SKUs
          </span>
          <div className="text-2xl font-mono font-bold text-slate-900">{filteredRows.length}</div>
          <span className="text-[11px] text-slate-400 mt-1 block">Active catalog items</span>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200/90 shadow-2xs">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
            Stock Inflow
          </span>
          <div className="text-2xl font-mono font-bold text-blue-600">
            {formatNumber(grandTotals.totalPurchases)}
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">
            {dateFilter === 'all' ? 'Cumulative intake units' : 'Units in selected period'}
          </span>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200/90 shadow-2xs">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
            POS Sold Units
          </span>
          <div className="text-2xl font-mono font-bold text-purple-600">
            {formatNumber(grandTotals.totalSold)}
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">Retail counter dispensed</span>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200/90 shadow-2xs">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
            Current Stock
          </span>
          <div className="text-2xl font-mono font-bold text-emerald-600">
            {formatNumber(grandTotals.totalStockQty)} units
          </div>
          <span className="text-[11px] text-amber-600 mt-1 block font-medium">
            {alertCounts.lowStock} low stock • {alertCounts.expiring} expiry alerts
          </span>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200/90 shadow-2xs col-span-2 sm:col-span-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
            Total Stock Value
          </span>
          <div className="text-2xl font-mono font-bold text-slate-900">
            {formatBDT(grandTotals.totalStockValue)}
          </div>
          <span className="text-[11px] text-slate-400 mt-1 block">Valuation at unit cost</span>
        </div>
      </div>

      {/* Filter Toolbar: Date Filters, Alert Filters, Category, Search */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          {/* Date Filter Tabs */}
          <div className="flex items-center gap-1.5 flex-wrap text-xs">
            <span className="font-semibold text-slate-700 flex items-center gap-1.5 mr-1 text-xs">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <span>Date Filter:</span>
            </span>

            {[
              { id: 'today', label: "Today's Report" },
              { id: 'yesterday', label: 'Yesterday' },
              { id: 'week', label: 'This Week' },
              { id: 'month', label: 'This Month' },
              { id: 'all', label: 'All Time' },
              { id: 'custom', label: 'Custom Date' },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setDateFilter(tab.id as any)}
                className={`px-3 py-1.5 rounded-lg font-medium transition-all cursor-pointer ${
                  dateFilter === tab.id
                    ? 'bg-[#0DA54F] text-white shadow-2xs font-semibold'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="text-xs text-slate-500 shrink-0">
            Records count: <strong className="text-slate-800">{filteredRows.length}</strong>
          </div>
        </div>

        {dateFilter === 'custom' && (
          <div className="flex flex-wrap items-center gap-3 p-2.5 bg-slate-50 rounded-lg border border-slate-200 text-xs">
            <span className="font-semibold text-slate-700">Movement Date Range:</span>
            <input
              type="date"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="px-2.5 py-1 bg-white border border-slate-200 rounded-md font-mono text-xs"
            />
            <span className="text-slate-400">to</span>
            <input
              type="date"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              className="px-2.5 py-1 bg-white border border-slate-200 rounded-md font-mono text-xs"
            />
          </div>
        )}

        {/* Secondary Row: Category Selector, Alert Filter & Search */}
        <div className="flex flex-col sm:flex-row items-center gap-3 pt-2 border-t border-slate-100">
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <label className="text-xs font-semibold text-slate-700 shrink-0">Category:</label>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-800 focus:outline-none focus:border-[#0DA54F] w-full sm:w-48"
            >
              <option value="all">All Categories</option>
              {categories
                .filter((c) => c !== 'all')
                .map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5 text-xs shrink-0">
            <button
              onClick={() => setAlertFilter('all')}
              className={`px-2.5 py-1.5 rounded-lg font-medium cursor-pointer ${
                alertFilter === 'all' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
              }`}
            >
              All Items
            </button>
            <button
              onClick={() => setAlertFilter('low_stock')}
              className={`px-2.5 py-1.5 rounded-lg font-medium cursor-pointer flex items-center gap-1 ${
                alertFilter === 'low_stock'
                  ? 'bg-amber-600 text-white'
                  : 'bg-amber-50 text-amber-800 border border-amber-200'
              }`}
            >
              <AlertTriangle className="w-3 h-3" />
              <span>Low Stock ({alertCounts.lowStock})</span>
            </button>
            <button
              onClick={() => setAlertFilter('expiring')}
              className={`px-2.5 py-1.5 rounded-lg font-medium cursor-pointer ${
                alertFilter === 'expiring'
                  ? 'bg-rose-600 text-white'
                  : 'bg-rose-50 text-rose-700 border border-rose-200'
              }`}
            >
              Expiring Soon ({alertCounts.expiring})
            </button>
          </div>

          <div className="relative flex-1 w-full">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search Product Code, Name, Brand, Batch..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs focus:bg-white focus:outline-none focus:border-[#0DA54F]"
            />
          </div>

          {(categoryFilter !== 'all' || alertFilter !== 'all' || searchQuery) && (
            <button
              onClick={() => {
                setCategoryFilter('all');
                setAlertFilter('all');
                setSearchQuery('');
              }}
              className="text-xs text-slate-500 hover:text-slate-800 underline cursor-pointer shrink-0"
            >
              Clear filters
            </button>
          )}
        </div>
      </div>

      {/* Main Live Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
        {isLoading ? (
          <div className="p-4">
            <TableSkeleton cols={10} rows={6} />
          </div>
        ) : filteredRows.length === 0 ? (
          <EmptyState
            title={isBn ? 'কোনো স্টক আইটেম পাওয়া যায়নি' : 'No Inventory Stock Found'}
            description={
              isBn
                ? 'ফিল্টার পরিবর্তন করুন অথবা প্রডাক্ট ক্যাটালগ থেকে নতুন পণ্য যোগ করুন।'
                : 'Adjust filters or add products in Product Catalog.'
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200 font-bold uppercase text-[11px]">
                  <th
                    rowSpan={2}
                    className="py-3 px-3 text-left border-r border-slate-200 font-bold text-slate-900 tracking-wider whitespace-nowrap"
                  >
                    Code
                  </th>
                  <th
                    rowSpan={2}
                    className="py-3 px-3 text-left border-r border-slate-200 font-bold text-slate-900 tracking-wider min-w-[240px]"
                  >
                    Product Name & Batch
                  </th>
                  <th
                    rowSpan={2}
                    className="py-3 px-3 text-left border-r border-slate-200 font-bold text-slate-900 tracking-wider min-w-[130px]"
                  >
                    Category
                  </th>
                  <th
                    colSpan={3}
                    className="py-2 px-3 text-center border-r border-slate-200 bg-amber-50 text-amber-900 tracking-wider font-bold"
                  >
                    Inflow & Clinic Usage
                  </th>
                  <th
                    colSpan={2}
                    className="py-2 px-3 text-center border-r border-slate-200 bg-emerald-50 text-emerald-900 tracking-wider font-bold"
                  >
                    POS Sale
                  </th>
                  <th
                    rowSpan={2}
                    className="py-3 px-3 text-center border-r border-slate-200 font-bold text-slate-900 tracking-wider whitespace-nowrap"
                  >
                    Stock Qty
                  </th>
                  <th
                    rowSpan={2}
                    className="py-3 px-3 text-right border-r border-slate-200 font-bold text-slate-900 tracking-wider whitespace-nowrap"
                  >
                    Cost Rate
                  </th>
                  <th
                    rowSpan={2}
                    className="py-3 px-3 text-right border-r border-slate-200 font-bold text-slate-900 tracking-wider whitespace-nowrap"
                  >
                    Stock Value
                  </th>
                  <th
                    rowSpan={2}
                    className="py-3 px-3 text-center font-bold text-slate-900 tracking-wider whitespace-nowrap no-print"
                  >
                    Adjust
                  </th>
                </tr>
                <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-600">
                  <th className="py-2 px-2.5 text-center border-r border-slate-200 bg-amber-50/50">In/Restock</th>
                  <th className="py-2 px-2.5 text-center border-r border-slate-200 bg-amber-50/50">Audit (-)</th>
                  <th className="py-2 px-2.5 text-center border-r border-slate-200 bg-amber-50/50">Use/Dmg</th>
                  <th className="py-2 px-2.5 text-center border-r border-slate-200 bg-emerald-50/50">Sold</th>
                  <th className="py-2 px-2.5 text-center border-r border-slate-200 bg-emerald-50/50">Return</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100 font-normal">
                {filteredRows.map((row) => {
                  const { item } = row;
                  const isZeroStock = row.currentStock === 0;

                  return (
                    <tr
                      key={item.id}
                      className="hover:bg-slate-50/80 transition-colors border-b border-slate-100"
                    >
                      <td className="py-3 px-3 border-r border-slate-100 font-mono font-bold text-slate-800 whitespace-nowrap">
                        {item.itemCode}
                      </td>

                      <td className="py-3 px-3 border-r border-slate-100">
                        <div className="font-medium text-slate-900">{item.name}</div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px]">
                          <span className="font-mono text-slate-400">
                            Lot: {item.batchNumber || '—'}
                          </span>
                          {item.expiryDate && (
                            <span
                              className={`px-1.5 py-0.5 rounded font-mono font-semibold ${
                                row.isExpired
                                  ? 'bg-rose-100 text-rose-800'
                                  : row.isExpiringSoon
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              Exp: {formatDateDhaka(item.expiryDate)}
                            </span>
                          )}
                          {row.isLowStock && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 font-semibold">
                              Low Stock (Min {item.reorderLevel})
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-3 border-r border-slate-100 text-slate-600 whitespace-nowrap">
                        {item.category}
                      </td>

                      <td className="py-3 px-2.5 border-r border-slate-100 text-center font-mono font-semibold text-slate-700 bg-amber-50/20">
                        {row.purchasedQty}
                      </td>
                      <td className="py-3 px-2.5 border-r border-slate-100 text-center font-mono text-slate-500 bg-amber-50/20">
                        {row.purchaseReturnQty}
                      </td>
                      <td className="py-3 px-2.5 border-r border-slate-100 text-center font-mono text-slate-500 bg-amber-50/20">
                        {row.damageQty}
                      </td>

                      <td className="py-3 px-2.5 border-r border-slate-100 text-center font-mono font-semibold text-slate-800 bg-emerald-50/20">
                        {row.soldQty}
                      </td>
                      <td className="py-3 px-2.5 border-r border-slate-100 text-center font-mono text-slate-500 bg-emerald-50/20">
                        {row.saleReturnQty}
                      </td>

                      <td className="py-3 px-3 border-r border-slate-100 text-center font-mono whitespace-nowrap">
                        <span
                          className={`font-bold ${
                            isZeroStock
                              ? 'text-rose-600'
                              : row.isLowStock
                              ? 'text-amber-600'
                              : 'text-slate-900'
                          }`}
                        >
                          {row.currentStock} {item.unit}
                        </span>
                      </td>

                      <td className="py-3 px-3 border-r border-slate-100 text-right font-mono text-slate-700 whitespace-nowrap">
                        {formatNumber(row.rate)}
                      </td>

                      <td className="py-3 px-3 border-r border-slate-100 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                        {formatNumber(row.stockValue)}
                      </td>

                      <td className="py-3 px-3 text-center no-print">
                        <button
                          onClick={() => openAdjustModal(item)}
                          className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-emerald-50 hover:text-[#0DA54F] text-slate-700 font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors"
                          title="Quick Stock Adjustment"
                        >
                          <Sliders className="w-3 h-3" />
                          <span>Adjust</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>

              <tfoot>
                <tr className="bg-slate-100/95 border-t-2 border-slate-300 font-bold text-slate-900">
                  <td
                    colSpan={3}
                    className="py-3 px-3 text-right uppercase tracking-wider font-bold text-slate-800 border-r border-slate-200"
                  >
                    GRAND TOTAL SUMMARY:
                  </td>
                  <td className="py-3 px-2.5 text-center font-mono text-blue-700 border-r border-slate-200">
                    {formatNumber(grandTotals.totalPurchases)}
                  </td>
                  <td className="py-3 px-2.5 text-center font-mono text-slate-600 border-r border-slate-200">
                    {formatNumber(grandTotals.totalPurchaseReturns)}
                  </td>
                  <td className="py-3 px-2.5 text-center font-mono text-slate-600 border-r border-slate-200">
                    {formatNumber(grandTotals.totalDamages)}
                  </td>
                  <td className="py-3 px-2.5 text-center font-mono text-purple-700 border-r border-slate-200">
                    {formatNumber(grandTotals.totalSold)}
                  </td>
                  <td className="py-3 px-2.5 text-center font-mono text-slate-600 border-r border-slate-200">
                    {formatNumber(grandTotals.totalSalesReturns)}
                  </td>
                  <td className="py-3 px-3 text-center font-mono text-emerald-700 font-bold border-r border-slate-200 whitespace-nowrap">
                    {formatNumber(grandTotals.totalStockQty)} units
                  </td>
                  <td className="py-3 px-3 text-right font-mono text-slate-400 border-r border-slate-200">
                    —
                  </td>
                  <td className="py-3 px-3 text-right font-mono text-slate-900 font-bold border-r border-slate-200 whitespace-nowrap text-sm">
                    {formatBDT(grandTotals.totalStockValue)}
                  </td>
                  <td className="no-print" />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Quick Stock Adjustment Modal */}
      {adjustModalItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-md w-full border border-slate-200 shadow-xl overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="font-bold text-sm text-slate-900">Quick Stock Adjustment</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {adjustModalItem.name} • Current: <strong className="font-mono">{adjustModalItem.currentStock} {adjustModalItem.unit}</strong>
                </p>
              </div>
              <button
                onClick={() => setAdjustModalItem(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAdjustSubmit} className="p-5 space-y-4 text-xs">
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">Movement Type *</label>
                <select
                  value={adjustType}
                  onChange={(e) => setAdjustType(e.target.value as any)}
                  className="w-full p-2.5 border border-slate-200 rounded-lg bg-white font-medium"
                >
                  <option value="clinic_use">In-Clinic Procedure Usage (-)</option>
                  <option value="tester">Tester / Display Sample (-)</option>
                  <option value="damaged">Damaged / Broken Seal (-)</option>
                  <option value="expired">Expired Write-Off (-)</option>
                  <option value="restock">Manual Restock (+)</option>
                  <option value="audit_correction">Audit Correction (+/-)</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700">
                  {adjustType === 'audit_correction' ? 'Delta (+/- Units) *' : 'Quantity (Units) *'}
                </label>
                <input
                  type="number"
                  required
                  min={adjustType === 'audit_correction' ? undefined : 1}
                  value={adjustQty}
                  onChange={(e) => setAdjustQty(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-lg font-mono font-bold"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700">Reason / Audit Notes *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Consumed in HydraFacial session / broken dropper"
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-lg"
                />
              </div>

              <div className="pt-2 border-t border-slate-100 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAdjustModalItem(null)}
                  className="px-4 py-2 rounded-xl text-slate-600 hover:bg-slate-100 font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingAdjust}
                  className="px-5 py-2 rounded-xl bg-[#0DA54F] hover:bg-[#0a8740] text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  {isSubmittingAdjust ? 'Saving...' : 'Apply Adjustment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      </div>

      {/* Dedicated Official A4 Print View (Hidden on screen, visible on print) */}
      <div className="hidden print:block print-page bg-white text-black">
        <ReportPrintHeader
          title="Inventory & Warehouse Management Report"
          dateRangeLabel={printDateRangeLabel}
          branchName={printBranchName}
          filterSummary={printFilterSummary}
        />

        <table className="w-full border-collapse border border-slate-900 text-[10px]">
          <thead>
            <tr className="bg-[#C9C9C9] text-black font-bold text-center">
              <th rowSpan={2} className="py-2 px-1.5 border border-slate-900 whitespace-nowrap">
                Product ID
              </th>
              <th rowSpan={2} className="py-2 px-2 border border-slate-900 text-center">
                Product Name
              </th>
              <th rowSpan={2} className="py-2 px-1.5 border border-slate-900 text-center">
                Category
              </th>
              <th colSpan={3} className="py-1.5 px-1.5 border border-slate-900 text-center">
                Purchases
              </th>
              <th colSpan={2} className="py-1.5 px-1.5 border border-slate-900 text-center">
                Sale
              </th>
              <th rowSpan={2} className="py-2 px-1.5 border border-slate-900 whitespace-nowrap">
                Stock Qty
              </th>
              <th rowSpan={2} className="py-2 px-1.5 border border-slate-900 whitespace-nowrap">
                Rate
              </th>
              <th rowSpan={2} className="py-2 px-1.5 border border-slate-900 whitespace-nowrap">
                Stock Value
              </th>
            </tr>
            <tr className="bg-[#C9C9C9] text-black font-bold text-center">
              <th className="py-1.5 px-1.5 border border-slate-900 whitespace-nowrap">Purchase</th>
              <th className="py-1.5 px-1.5 border border-slate-900 whitespace-nowrap">Return</th>
              <th className="py-1.5 px-1.5 border border-slate-900 whitespace-nowrap">Damage</th>
              <th className="py-1.5 px-1.5 border border-slate-900 whitespace-nowrap">Sold</th>
              <th className="py-1.5 px-1.5 border border-slate-900 whitespace-nowrap">Return</th>
            </tr>
          </thead>
          <tbody>
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={11} className="py-6 text-center border border-slate-900 text-slate-600">
                  No inventory stock records found.
                </td>
              </tr>
            ) : (
              filteredRows.map((row) => {
                const { item } = row;
                return (
                  <tr key={item.id} className="text-black">
                    <td className="py-1.5 px-1.5 border border-slate-900 font-mono text-center whitespace-nowrap">
                      {item.itemCode}
                    </td>
                    <td className="py-1.5 px-2 border border-slate-900 text-left font-medium">
                      {item.name}
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-900 text-center">
                      {item.category}
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-900 text-right font-mono tabular-nums">
                      {row.purchasedQty}
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-900 text-right font-mono tabular-nums">
                      {row.purchaseReturnQty}
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-900 text-right font-mono tabular-nums">
                      {row.damageQty}
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-900 text-right font-mono tabular-nums">
                      {row.soldQty}
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-900 text-right font-mono tabular-nums">
                      {row.saleReturnQty}
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-900 text-center font-mono whitespace-nowrap">
                      {row.currentStock} {item.unit || 'Pcs'}
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-900 text-right font-mono tabular-nums">
                      {formatNumber(row.rate)}
                    </td>
                    <td className="py-1.5 px-1.5 border border-slate-900 text-right font-mono tabular-nums font-semibold">
                      {formatNumber(row.stockValue)}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
          {filteredRows.length > 0 && (
            <tfoot>
              <tr className="font-bold text-black bg-slate-50">
                <td colSpan={3} className="py-2 px-2 border border-slate-900 text-center">
                  Grand Total
                </td>
                <td className="py-2 px-1.5 border border-slate-900 text-right font-mono tabular-nums">
                  {formatNumber(grandTotals.totalPurchases)}
                </td>
                <td className="py-2 px-1.5 border border-slate-900 text-right font-mono tabular-nums">
                  {formatNumber(grandTotals.totalPurchaseReturns)}
                </td>
                <td className="py-2 px-1.5 border border-slate-900 text-right font-mono tabular-nums">
                  {formatNumber(grandTotals.totalDamages)}
                </td>
                <td className="py-2 px-1.5 border border-slate-900 text-right font-mono tabular-nums">
                  {formatNumber(grandTotals.totalSold)}
                </td>
                <td className="py-2 px-1.5 border border-slate-900 text-right font-mono tabular-nums">
                  {formatNumber(grandTotals.totalSalesReturns)}
                </td>
                <td className="py-2 px-1.5 border border-slate-900 text-center font-mono tabular-nums whitespace-nowrap">
                  {formatNumber(grandTotals.totalStockQty)} units
                </td>
                <td className="py-2 px-1.5 border border-slate-900 text-right font-mono">
                  —
                </td>
                <td className="py-2 px-1.5 border border-slate-900 text-right font-mono tabular-nums">
                  {formatNumber(grandTotals.totalStockValue)}
                </td>
              </tr>
            </tfoot>
          )}
        </table>

        <ReportPrintFooter preparedBy={currentUser?.name} />
      </div>
    </div>
  );
};
