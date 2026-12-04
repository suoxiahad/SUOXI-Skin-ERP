import React, { useState, useEffect } from 'react';
import {
  Boxes,
  Plus,
  Search,
  RefreshCw,
  Check,
  AlertCircle,
  Tag,
  Percent,
  Barcode,
  Layers,
  Sparkles,
  ArrowRight,
  ChevronDown,
  Building2,
  FileText,
  SlidersHorizontal,
  Edit3,
  Archive,
  RotateCcw,
  AlertTriangle,
} from 'lucide-react';
import { useApp } from '../../../context/AppContext.tsx';
import { api } from '../../../api/client.ts';
import type { InventoryItem, ProductType } from '../../../types/index.ts';
import { formatBDT, formatDateDhaka, getDhakaDateOffsetISO } from '../../../utils/format.ts';
import { TableSkeleton } from '../../common/Skeleton.tsx';
import { EmptyState } from '../../common/EmptyState.tsx';

export const ProductCatalogView: React.FC = () => {
  const { addToast, language, navigate, activeBranchId } = useApp();
  const isBn = language === 'bn';

  const [products, setProducts] = useState<InventoryItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [brandFilter, setBrandFilter] = useState('all');
  const [showArchived, setShowArchived] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingProduct, setEditingProduct] = useState<InventoryItem | null>(null);

  // Form State for New Product (Empty by default)
  const emptyFormState = {
    name: '',
    brand: '',
    category: 'Serums & Peels' as InventoryItem['category'],
    productType: 'retail' as ProductType,
    unit: 'bottles' as InventoryItem['unit'],
    unitCostBDT: '' as unknown as number,
    sellingPriceBDT: '' as unknown as number,
    currentStock: '' as unknown as number,
    reorderLevel: '' as unknown as number,
    batchNumber: '',
    expiryDate: '',
    barcode: '',
    sku: '',
    usageProtocol: '',
    description: '',
  };

  const [formData, setFormData] = useState(emptyFormState);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const fetchProducts = async () => {
    setIsLoading(true);
    try {
      const list = await api.inventory.list({
        branchId: activeBranchId && activeBranchId !== 'all' ? activeBranchId : undefined,
        category: categoryFilter !== 'all' ? categoryFilter : undefined,
        search: searchQuery.trim() || undefined,
      });
      setProducts(list);
    } catch (err: unknown) {
      addToast({
        type: 'error',
        title: isBn ? 'ক্যাটালগ লোড ব্যর্থ' : 'Failed to load catalog',
        description: (err as Error).message,
      });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchProducts();
  }, [categoryFilter, activeBranchId]);

  const uniqueBrands = Array.from(new Set(products.map((p) => p.brand).filter(Boolean)));

  const filteredProducts = products.filter((p) => {
    if (!showArchived && p.isActive === false) return false;
    if (brandFilter !== 'all' && p.brand !== brandFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      const match =
        p.name.toLowerCase().includes(q) ||
        (p.brand || '').toLowerCase().includes(q) ||
        (p.itemCode || '').toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q);
      if (!match) return false;
    }
    return true;
  });

  // Calculate gross margin %
  const sellingPrice = Number(formData.sellingPriceBDT) || 0;
  const unitCost = Number(formData.unitCostBDT) || 0;
  const grossMarginPercent =
    sellingPrice > 0
      ? Math.round(((sellingPrice - unitCost) / sellingPrice) * 100)
      : 0;

  const startEditProduct = (p: InventoryItem) => {
    setEditingProduct(p);
    setShowAddForm(true);
    setFormData({
      name: p.name,
      brand: p.brand || '',
      category: p.category,
      productType: p.productType || 'retail',
      unit: p.unit,
      unitCostBDT: p.unitCostBDT,
      sellingPriceBDT: p.sellingPriceBDT,
      currentStock: p.currentStock,
      reorderLevel: p.reorderLevel,
      batchNumber: p.batchNumber || '',
      expiryDate: p.expiryDate || '',
      barcode: p.barcode || '',
      sku: p.sku || '',
      usageProtocol: p.usageProtocol || '',
      description: p.description || '',
    });
  };

  const handleToggleArchive = async (p: InventoryItem) => {
    const nextActive = p.isActive === false;
    try {
      const updated = await api.inventory.update(p.id, { isActive: nextActive });
      setProducts((prev) => prev.map((it) => (it.id === p.id ? updated : it)));
      window.dispatchEvent(new CustomEvent('inventory-updated'));
      addToast({
        type: 'success',
        title: nextActive ? 'Product Restored' : 'Product Archived',
        description: `${p.name} has been ${nextActive ? 'restored to active catalog' : 'archived'}.`,
      });
    } catch (err: unknown) {
      addToast({ type: 'error', title: 'Update Failed', description: (err as Error).message });
    }
  };

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name.trim()) {
      addToast({ type: 'error', title: 'Product Name Required', description: 'Please enter a valid product name.' });
      return;
    }

    setIsSubmitting(true);
    try {
      if (editingProduct) {
        const updated = await api.inventory.update(editingProduct.id, {
          name: formData.name.trim(),
          brand: formData.brand.trim() || 'Generic / In-House',
          category: formData.category,
          productType: formData.productType,
          unit: formData.unit,
          unitCostBDT: Number(formData.unitCostBDT) || 0,
          sellingPriceBDT: Number(formData.sellingPriceBDT) || 0,
          reorderLevel: Number(formData.reorderLevel) || 5,
          batchNumber: formData.batchNumber.trim() || undefined,
          expiryDate: formData.expiryDate || undefined,
          barcode: formData.barcode.trim() || undefined,
          sku: formData.sku.trim() || undefined,
          usageProtocol: formData.usageProtocol.trim() || undefined,
        });
        setProducts((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
        addToast({
          type: 'success',
          title: isBn ? 'পণ্য আপডেট হয়েছে' : 'Product Updated',
          description: `${updated.name} changes saved.`,
        });
      } else {
        const created = await api.inventory.create({
          ...formData,
          branchId: activeBranchId && activeBranchId !== 'all' ? activeBranchId : undefined,
          name: formData.name.trim(),
          brand: formData.brand.trim() || 'Generic / In-House',
          unitCostBDT: Number(formData.unitCostBDT) || 0,
          sellingPriceBDT: Number(formData.sellingPriceBDT) || 0,
          currentStock: Number(formData.currentStock) || 0,
          reorderLevel: Number(formData.reorderLevel) || 5,
          batchNumber: formData.batchNumber.trim() || undefined,
          expiryDate: formData.expiryDate || undefined,
        });
        setProducts((prev) => [created, ...prev]);
        addToast({
          type: 'success',
          title: isBn ? 'নতুন পণ্য সফলভাবে যুক্ত হয়েছে' : 'Product Added to Catalog',
          description: `${created.name} (${created.itemCode}) registered.`,
        });
      }

      window.dispatchEvent(new CustomEvent('inventory-updated'));
      setShowAddForm(false);
      setEditingProduct(null);
      setFormData(emptyFormState);
    } catch (err: unknown) {
      addToast({
        type: 'error',
        title: isBn ? 'পণ্য সংরক্ষণ ব্যর্থ' : 'Failed to save product',
        description: (err as Error).message,
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="w-full space-y-6 animate-in fade-in duration-150">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">
            {isBn ? 'ক্লিনিক্যাল প্রডাক্ট ডিরেক্টরি' : 'Aesthetic Product Catalog'}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {isBn
              ? 'স্কিন কেয়ার পণ্য, কেমিক্যাল পিল, ড্রাগস ও ফিলার প্রডাক্টের মাস্টার মূল্যতালিকা ও কনফিগারেশন'
              : 'Master listing of retail skincare formulations, dermal injectables, chemical peels, and clinical supplies.'}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={() => navigate('/inventory/stock')}
            className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Boxes className="w-4 h-4 text-slate-600" />
            <span>{isBn ? 'স্টক ওভারভিউ' : 'Stock Overview'}</span>
          </button>
          <button
            onClick={() => {
              if (!showAddForm) {
                setEditingProduct(null);
                setFormData(emptyFormState);
              } else {
                setEditingProduct(null);
              }
              setShowAddForm(!showAddForm);
            }}
            className="px-3.5 py-2 rounded-xl bg-[#0DA54F] hover:bg-[#0a8740] text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{showAddForm ? (isBn ? 'ফর্ম বন্ধ করুন' : 'Close Form') : (isBn ? 'নতুন পণ্য যুক্ত করুন' : 'Add New Product')}</span>
          </button>
        </div>
      </div>

      {/* Inline Form to Add / Edit Product */}
      {showAddForm && (
        <div className="bg-white rounded-2xl border border-emerald-300 shadow-md p-6 animate-in slide-in-from-top-2 duration-200 space-y-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-emerald-50 text-[#0DA54F] flex items-center justify-center font-bold">
                <Sparkles className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-sm">
                  {editingProduct
                    ? isBn
                      ? `পণ্য সম্পাদনা: ${editingProduct.name}`
                      : `Edit Product: ${editingProduct.name}`
                    : isBn
                    ? 'নতুন ক্লিনিক্যাল পণ্য তৈরি করুন'
                    : 'Configure New Clinical Product'}
                </h3>
                <span className="text-[11px] text-slate-400">
                  {isBn ? 'বারকোড, প্রডাক্ট টাইপ ও কস্টিং মার্জিন সেট করুন' : 'Set SKU, pricing margins, product type & usage protocols'}
                </span>
              </div>
            </div>
            <button
              onClick={() => {
                setShowAddForm(false);
                setEditingProduct(null);
                setFormData(emptyFormState);
              }}
              className="text-slate-400 hover:text-slate-600 text-xs cursor-pointer"
            >
              ✕
            </button>
          </div>

          <form onSubmit={handleCreateProduct} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Product Name */}
              <div className="md:col-span-2 space-y-1">
                <label className="font-semibold text-slate-700">
                  {isBn ? 'পণ্যের নাম ও ফর্মুলেশন *' : 'Product Name & Formulation *'}
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. SkinCeuticals Hyaluronic Acid Intensifier (30ml)"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full p-2.5 border border-slate-200 rounded-lg focus:outline-none focus:border-[#0DA54F]"
                />
              </div>

              {/* Brand */}
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">{isBn ? 'ব্র্যান্ড *' : 'Brand *'}</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Suoxi DermaLab / SkinCeuticals"
                  value={formData.brand}
                  onChange={(e) => setFormData({ ...formData, brand: e.target.value })}
                  className="w-full p-2.5 border border-slate-200 rounded-lg focus:outline-none focus:border-[#0DA54F]"
                />
              </div>

              {/* Category */}
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">{isBn ? 'ক্যাটাগরি' : 'Category'}</label>
                <select
                  value={formData.category}
                  onChange={(e) => setFormData({ ...formData, category: e.target.value as any })}
                  className="w-full p-2.5 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="Serums & Peels">Serums & Peels</option>
                  <option value="Laser Consumables">Laser Consumables</option>
                  <option value="Injectables">Injectables (Botox & Fillers)</option>
                  <option value="Post-Care Creams">Post-Care Creams & Sunscreens</option>
                  <option value="Disposables">Disposables & Consumables</option>
                </select>
              </div>

              {/* Product Type (Retail vs Consumable vs Dual) */}
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">
                  {isBn ? 'প্রডাক্ট ধরন (Type) *' : 'Product Classification *'}
                </label>
                <select
                  value={formData.productType}
                  onChange={(e) => setFormData({ ...formData, productType: e.target.value as any })}
                  className="w-full p-2.5 border border-slate-200 rounded-lg bg-white font-semibold text-slate-800"
                >
                  <option value="retail">Retail Skincare (কাউন্টারে বিক্রয়)</option>
                  <option value="consumable">Clinic Backbar Consumable (রুমের ট্রিটমেন্টে খরচ)</option>
                  <option value="dual_use">Dual-Use (ট্রিটমেন্ট ও বিক্রয় উভয় কাজে)</option>
                </select>
              </div>

              {/* Packaging Unit */}
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">{isBn ? 'প্যাকেজিং ইউনিট' : 'Unit'}</label>
                <select
                  value={formData.unit}
                  onChange={(e) => setFormData({ ...formData, unit: e.target.value as any })}
                  className="w-full p-2.5 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="bottles">Bottles (বোতল)</option>
                  <option value="tubes">Tubes (টিউব)</option>
                  <option value="vials">Vials / Ampoules (ভায়াল)</option>
                  <option value="boxes">Boxes (বক্স)</option>
                  <option value="pieces">Pieces (পিস)</option>
                </select>
              </div>

              {/* Unit Cost BDT */}
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">
                  {isBn ? 'ক্রয় মূল্য (Unit Cost BDT)' : 'Landed Purchase Cost (BDT)'}
                </label>
                <input
                  type="number"
                  min="0"
                  placeholder="e.g. 1500"
                  value={formData.unitCostBDT}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      unitCostBDT: e.target.value === '' ? ('' as any) : parseFloat(e.target.value) || 0,
                    })
                  }
                  className="w-full p-2.5 border border-slate-200 rounded-lg font-mono placeholder:text-slate-400"
                />
              </div>

              {/* Selling Price BDT */}
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">
                  {isBn ? 'বিক্রয় মূল্য (Retail MRP BDT)' : 'Retail Selling Price (BDT)'}
                </label>
                <input
                  type="number"
                  min="0"
                  placeholder="e.g. 2500"
                  value={formData.sellingPriceBDT}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      sellingPriceBDT: e.target.value === '' ? ('' as any) : parseFloat(e.target.value) || 0,
                    })
                  }
                  className="w-full p-2.5 border border-slate-200 rounded-lg font-mono font-bold text-slate-900 placeholder:text-slate-400"
                />
              </div>

              {/* Live Margin Card */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
                <div>
                  <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Gross Margin</span>
                  <div className="font-mono text-base font-bold text-emerald-700">
                    {sellingPrice > 0 ? `${grossMarginPercent}% Profit` : '—'}
                  </div>
                </div>
                <div className="text-[11px] text-right text-slate-500 font-mono">
                  Profit: {formatBDT(Math.max(0, sellingPrice - unitCost))}
                </div>
              </div>

              {/* Initial Stock (locked when editing — use Stock Adjustment or GRN) */}
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">
                  {editingProduct
                    ? isBn
                      ? 'বর্তমান স্টক (সমন্বয়ের জন্য Stock Overview ব্যবহার করুন)'
                      : 'Current Stock (Adjust in Stock Overview)'
                    : isBn
                    ? 'প্রাথমিক স্টক সংখ্যা'
                    : 'Initial Stock'}
                </label>
                <input
                  type="number"
                  min="0"
                  disabled={Boolean(editingProduct)}
                  placeholder="e.g. 10"
                  value={formData.currentStock}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      currentStock: e.target.value === '' ? ('' as any) : parseInt(e.target.value, 10) || 0,
                    })
                  }
                  className="w-full p-2.5 border border-slate-200 rounded-lg font-mono placeholder:text-slate-400 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>

              {/* Reorder Minimum */}
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">
                  {isBn ? 'রিঅর্ডার সতর্কতা লেভেল (Min Alert)' : 'Re-order Safety Point'}
                </label>
                <input
                  type="number"
                  min="1"
                  placeholder="e.g. 5"
                  value={formData.reorderLevel}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      reorderLevel: e.target.value === '' ? ('' as any) : parseInt(e.target.value, 10) || 0,
                    })
                  }
                  className="w-full p-2.5 border border-slate-200 rounded-lg font-mono placeholder:text-slate-400"
                />
              </div>

              {/* Batch No & Expiry */}
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">{isBn ? 'ব্যাচ / লট নম্বর' : 'Batch / Lot No.'}</label>
                <input
                  type="text"
                  placeholder="e.g. SX-2026-A1"
                  value={formData.batchNumber}
                  onChange={(e) => setFormData({ ...formData, batchNumber: e.target.value })}
                  className="w-full p-2.5 border border-slate-200 rounded-lg font-mono uppercase placeholder:text-slate-400"
                />
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-700">{isBn ? 'মেয়াদোত্তীর্ণের তারিখ' : 'Expiry Date'}</label>
                <input
                  type="date"
                  value={formData.expiryDate}
                  onChange={(e) => setFormData({ ...formData, expiryDate: e.target.value })}
                  className="w-full p-2.5 border border-slate-200 rounded-lg font-mono"
                />
              </div>

              {/* Optional Barcode */}
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">{isBn ? 'বারকোড (ঐচ্ছিক)' : 'Barcode / EAN'}</label>
                <input
                  type="text"
                  placeholder="Scan or enter 13-digit EAN"
                  value={formData.barcode}
                  onChange={(e) => setFormData({ ...formData, barcode: e.target.value })}
                  className="w-full p-2.5 border border-slate-200 rounded-lg font-mono placeholder:text-slate-400"
                />
              </div>

              {/* Usage Protocol */}
              <div className="md:col-span-3 space-y-1">
                <label className="font-semibold text-slate-700">
                  {isBn ? 'ক্লিনিক্যাল ব্যবহারের প্রোটোকল ও নির্দেশিকা' : 'In-Clinic Procedural Usage Protocol (Optional)'}
                </label>
                <input
                  type="text"
                  placeholder="e.g. 5ml per HydraFacial deep extraction step or 3 drops morning only"
                  value={formData.usageProtocol}
                  onChange={(e) => setFormData({ ...formData, usageProtocol: e.target.value })}
                  className="w-full p-2.5 border border-slate-200 rounded-lg placeholder:text-slate-400"
                />
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setShowAddForm(false);
                  setEditingProduct(null);
                  setFormData(emptyFormState);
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
                {isSubmitting
                  ? 'Saving...'
                  : editingProduct
                  ? isBn
                    ? 'পরিবর্তন সংরক্ষণ করুন'
                    : 'Save Changes'
                  : isBn
                  ? 'ক্যাটালগে সংরক্ষণ করুন'
                  : 'Save to Master Catalog'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Catalog Filter Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200/90 shadow-2xs space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-1">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder={isBn ? 'পণ্য, ব্র্যান্ড বা SKU দিয়ে খুঁজুন...' : 'Search master catalog by item, brand, SKU...'}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-[#0DA54F] focus:bg-white"
              />
            </div>
            <button
              onClick={fetchProducts}
              className="p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg cursor-pointer"
              title="Refresh catalog"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>

          {/* Brand & Archived Filter */}
          <div className="flex items-center gap-3 text-xs flex-wrap">
            <label className="inline-flex items-center gap-1.5 text-slate-600 font-medium cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => setShowArchived(e.target.checked)}
                className="rounded border-slate-300 text-[#0DA54F]"
              />
              <span>{isBn ? 'আর্কাইভড দেখুন' : 'Show Archived'}</span>
            </label>
            <div className="flex items-center gap-2">
              <span className="text-slate-400 font-medium">Brand:</span>
              <select
                value={brandFilter}
                onChange={(e) => setBrandFilter(e.target.value)}
                className="p-1.5 border border-slate-200 rounded-lg bg-slate-50 text-slate-800 text-xs"
              >
                <option value="all">All Brands ({uniqueBrands.length})</option>
                {uniqueBrands.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Categories Chips */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 text-xs">
          {['all', 'Serums & Peels', 'Laser Consumables', 'Injectables', 'Post-Care Creams', 'Disposables'].map((cat) => (
            <button
              key={cat}
              onClick={() => setCategoryFilter(cat)}
              className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                categoryFilter === cat
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {cat === 'all' ? (isBn ? 'সকল ক্যাটাগরি' : 'All Categories') : cat}
            </button>
          ))}
        </div>
      </div>

      {/* Catalog Cards Grid */}
      {isLoading ? (
        <div className="p-4 bg-white rounded-xl border border-slate-200">
          <TableSkeleton cols={4} rows={6} />
        </div>
      ) : filteredProducts.length === 0 ? (
        <EmptyState
          title={isBn ? 'কোনো পণ্য পাওয়া যায়নি' : 'No products in catalog'}
          description={isBn ? 'নতুন পণ্য যুক্ত করুন' : 'Click Add New Product above to configure a formulation.'}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredProducts.map((p) => {
            const margin = p.sellingPriceBDT > 0
              ? Math.round(((p.sellingPriceBDT - p.unitCostBDT) / p.sellingPriceBDT) * 100)
              : 0;
            const todayDhaka = getDhakaDateOffsetISO(0);
            const expWarn = getDhakaDateOffsetISO(30);
            const expDate = (p.expiryDate || '').slice(0, 10);
            const isExpired = Boolean(expDate && expDate < todayDhaka) || p.status === 'expired';
            const isExpiringSoon = Boolean(expDate && expDate >= todayDhaka && expDate <= expWarn);
            const isLowStock = p.currentStock <= p.reorderLevel;
            const isArchived = p.isActive === false;

            return (
              <div
                key={p.id}
                className={`bg-white rounded-xl border shadow-2xs p-4 flex flex-col justify-between transition-all group ${
                  isArchived
                    ? 'border-slate-200 opacity-65 bg-slate-50/70'
                    : 'border-slate-200/90 hover:border-emerald-300'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                          p.productType === 'retail'
                            ? 'bg-blue-50 text-blue-700 border-blue-200'
                            : p.productType === 'consumable'
                            ? 'bg-purple-50 text-purple-700 border-purple-200'
                            : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        }`}
                      >
                        {p.productType === 'retail'
                          ? 'Retail OTC'
                          : p.productType === 'consumable'
                          ? 'Clinic Consumable'
                          : 'Dual-Use'}
                      </span>
                      {isArchived && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-bold">
                          Archived
                        </span>
                      )}
                      {isExpired && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold">
                          Expired
                        </span>
                      )}
                      {!isExpired && isExpiringSoon && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                          Exp {formatDateDhaka(expDate)}
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] text-slate-400 font-mono shrink-0">{p.itemCode}</span>
                  </div>

                  <h3 className="font-bold text-sm text-slate-900 mt-2 line-clamp-2 group-hover:text-[#0DA54F] transition-colors">
                    {p.name}
                  </h3>
                  <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-500">
                    <span className="font-medium text-slate-700">{p.brand}</span>
                    <span>•</span>
                    <span>{p.category}</span>
                  </div>

                  {p.usageProtocol && (
                    <div className="mt-2.5 p-2 rounded-lg bg-slate-50 border border-slate-100 text-[11px] text-slate-600 line-clamp-2">
                      <span className="font-semibold text-slate-700">Protocol: </span>
                      {p.usageProtocol}
                    </div>
                  )}
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-mono font-bold text-slate-900 text-sm">
                        {formatBDT(p.sellingPriceBDT)}
                      </div>
                      <div className="text-[10px] text-slate-400">Cost: {formatBDT(p.unitCostBDT)}</div>
                    </div>

                    <div className="text-right">
                      <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-mono font-bold text-[10px]">
                        {margin}% Margin
                      </span>
                      <div className="text-[10px] text-slate-500 mt-0.5 flex items-center justify-end gap-1">
                        {isLowStock && <AlertTriangle className="w-3 h-3 text-amber-500" />}
                        <span>Stock:</span>
                        <strong className={`font-mono ${isLowStock ? 'text-amber-700' : 'text-slate-800'}`}>
                          {p.currentStock} {p.unit}
                        </strong>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                    <button
                      onClick={() => startEditProduct(p)}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Edit3 className="w-3 h-3" />
                      <span>{isBn ? 'সম্পাদনা' : 'Edit'}</span>
                    </button>
                    <button
                      onClick={() => handleToggleArchive(p)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 cursor-pointer ${
                        isArchived
                          ? 'bg-emerald-50 hover:bg-emerald-100 text-[#0DA54F]'
                          : 'bg-rose-50 hover:bg-rose-100 text-rose-700'
                      }`}
                    >
                      {isArchived ? <RotateCcw className="w-3 h-3" /> : <Archive className="w-3 h-3" />}
                      <span>{isArchived ? (isBn ? 'সচল করুন' : 'Restore') : (isBn ? 'আর্কাইভ' : 'Archive')}</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
