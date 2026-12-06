import React, { useState, useEffect, useCallback } from 'react';
import {
  Boxes,
  Plus,
  Search,
  RefreshCw,
  Check,
  Barcode,
  Sparkles,
  SlidersHorizontal,
  Edit3,
  Archive,
  RotateCcw,
  AlertTriangle,
  Trash2,
  X,
} from 'lucide-react';
import { useApp } from '../../../context/AppContext.tsx';
import { api } from '../../../api/client.ts';
import { DEFAULT_PRODUCT_CATALOG_OPTIONS } from '../../../constants/productCatalogDefaults.ts';
import type {
  InventoryItem,
  ProductCatalogOptions,
  ProductOptionItem,
  ProductType,
} from '../../../types/index.ts';
import { formatBDT, formatDateDhaka, getDhakaDateOffsetISO } from '../../../utils/format.ts';
import { TableSkeleton } from '../../common/Skeleton.tsx';
import { EmptyState } from '../../common/EmptyState.tsx';

type OptionsTab = 'categories' | 'classifications' | 'units';

function toOptionSlug(label: string, existingValues: Set<string>, fallbackPrefix: string): string {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32) || fallbackPrefix;
  let candidate = base;
  let suffix = 2;
  while (existingValues.has(candidate.toLowerCase())) {
    candidate = `${base}_${suffix}`;
    suffix++;
  }
  return candidate;
}

export const ProductCatalogView: React.FC = () => {
  const { addToast, language, navigate, activeBranchId } = useApp();
  const isBn = language === 'bn';

  const [products, setProducts] = useState<InventoryItem[]>([]);
  const [catalogOptions, setCatalogOptions] = useState<ProductCatalogOptions>(
    DEFAULT_PRODUCT_CATALOG_OPTIONS
  );
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [brandFilter, setBrandFilter] = useState('all');
  const [showArchived, setShowArchived] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingProduct, setEditingProduct] = useState<InventoryItem | null>(null);

  // Taxonomy Manager Modal State
  const [isOptionsModalOpen, setIsOptionsModalOpen] = useState(false);
  const [optionsTab, setOptionsTab] = useState<OptionsTab>('categories');
  const [isSavingOptions, setIsSavingOptions] = useState(false);

  const [newCategoryInput, setNewCategoryInput] = useState('');
  const [editingCategoryIndex, setEditingCategoryIndex] = useState<number | null>(null);
  const [editingCategoryText, setEditingCategoryText] = useState('');

  const [newClassificationLabel, setNewClassificationLabel] = useState('');
  const [editingClassIndex, setEditingClassIndex] = useState<number | null>(null);
  const [editingClassLabel, setEditingClassLabel] = useState('');

  const [newUnitLabel, setNewUnitLabel] = useState('');
  const [editingUnitIndex, setEditingUnitIndex] = useState<number | null>(null);
  const [editingUnitLabel, setEditingUnitLabel] = useState('');

  const buildEmptyFormState = useCallback(
    (opts: ProductCatalogOptions) => ({
      name: '',
      brand: '',
      category: (opts.categories[0] || 'Serums & Peels') as InventoryItem['category'],
      productType: (opts.classifications[0]?.value || 'retail') as ProductType,
      unit: (opts.units[0]?.value || 'bottles') as InventoryItem['unit'],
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
    }),
    []
  );

  const [formData, setFormData] = useState(() => buildEmptyFormState(DEFAULT_PRODUCT_CATALOG_OPTIONS));
  const [isSubmitting, setIsSubmitting] = useState(false);

  const fetchCatalogOptions = useCallback(async () => {
    try {
      const opts = await api.inventory.getCatalogOptions();
      if (opts && Array.isArray(opts.categories)) {
        setCatalogOptions(opts);
        setFormData((prev) => ({
          ...prev,
          category: opts.categories.includes(prev.category)
            ? prev.category
            : opts.categories[0] || prev.category,
          productType: opts.classifications.some((c) => c.value === prev.productType)
            ? prev.productType
            : opts.classifications[0]?.value || prev.productType,
          unit: opts.units.some((u) => u.value === prev.unit)
            ? prev.unit
            : opts.units[0]?.value || prev.unit,
        }));
      }
    } catch {
      // Keep defaults silently if endpoint unavailable
    }
  }, []);

  const fetchProducts = useCallback(async () => {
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
  }, [activeBranchId, categoryFilter, searchQuery, addToast, isBn]);

  useEffect(() => {
    fetchCatalogOptions();
  }, [fetchCatalogOptions]);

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
        (p.sku || '').toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q);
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

  const openOptionsModal = (tab: OptionsTab) => {
    setOptionsTab(tab);
    setEditingCategoryIndex(null);
    setEditingClassIndex(null);
    setEditingUnitIndex(null);
    setIsOptionsModalOpen(true);
  };

  const persistCatalogOptions = async (
    next: Partial<ProductCatalogOptions> & { renamedCategories?: Array<{ from: string; to: string }> },
    successMsg: string
  ) => {
    setIsSavingOptions(true);
    try {
      const updated = await api.inventory.updateCatalogOptions(next);
      setCatalogOptions(updated);
      if (next.renamedCategories && next.renamedCategories.length > 0) {
        const renameMap = new Map(next.renamedCategories.map((r) => [r.from, r.to]));
        setCategoryFilter((prev) => renameMap.get(prev) || prev);
        setFormData((prev) => ({
          ...prev,
          category: renameMap.get(prev.category) || prev.category,
        }));
        await fetchProducts();
      } else {
        setFormData((prev) => ({
          ...prev,
          category: updated.categories.includes(prev.category)
            ? prev.category
            : updated.categories[0] || prev.category,
          productType: updated.classifications.some((c) => c.value === prev.productType)
            ? prev.productType
            : updated.classifications[0]?.value || prev.productType,
          unit: updated.units.some((u) => u.value === prev.unit)
            ? prev.unit
            : updated.units[0]?.value || prev.unit,
        }));
      }
      addToast({ type: 'success', title: isBn ? 'অপশন সংরক্ষিত' : 'Catalog Options Saved', description: successMsg });
    } catch (err: unknown) {
      addToast({
        type: 'error',
        title: isBn ? 'সংরক্ষণ ব্যর্থ' : 'Failed to update options',
        description: (err as Error).message,
      });
    } finally {
      setIsSavingOptions(false);
    }
  };

  // --- Category CRUD handlers ---
  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newCategoryInput.trim();
    if (!clean) return;
    if (catalogOptions.categories.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      addToast({ type: 'error', title: 'Duplicate Category', description: `"${clean}" already exists.` });
      return;
    }
    const nextCats = [...catalogOptions.categories, clean];
    await persistCatalogOptions({ categories: nextCats }, `Category "${clean}" added.`);
    setNewCategoryInput('');
  };

  const handleSaveEditCategory = async (idx: number) => {
    const oldName = catalogOptions.categories[idx];
    const clean = editingCategoryText.trim();
    if (!clean || !oldName) return;
    if (clean === oldName) {
      setEditingCategoryIndex(null);
      return;
    }
    if (catalogOptions.categories.some((c, i) => i !== idx && c.toLowerCase() === clean.toLowerCase())) {
      addToast({ type: 'error', title: 'Duplicate Category', description: `"${clean}" already exists.` });
      return;
    }
    const nextCats = catalogOptions.categories.map((c, i) => (i === idx ? clean : c));
    await persistCatalogOptions(
      { categories: nextCats, renamedCategories: [{ from: oldName, to: clean }] },
      `Renamed "${oldName}" to "${clean}".`
    );
    setEditingCategoryIndex(null);
  };

  const handleRemoveCategory = async (idx: number) => {
    if (catalogOptions.categories.length <= 1) {
      addToast({ type: 'error', title: 'Cannot Remove', description: 'At least one category must remain.' });
      return;
    }
    const removed = catalogOptions.categories[idx];
    const nextCats = catalogOptions.categories.filter((_, i) => i !== idx);
    if (categoryFilter === removed) setCategoryFilter('all');
    await persistCatalogOptions({ categories: nextCats }, `Removed category "${removed}".`);
  };

  // --- Classification CRUD handlers ---
  const handleAddClassification = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newClassificationLabel.trim();
    if (!clean) return;
    if (catalogOptions.classifications.some((c) => c.label.toLowerCase() === clean.toLowerCase())) {
      addToast({ type: 'error', title: 'Duplicate Classification', description: `"${clean}" already exists.` });
      return;
    }
    const existingValues = new Set(catalogOptions.classifications.map((c) => c.value));
    const value = toOptionSlug(clean, existingValues, 'class');
    const nextList: ProductOptionItem[] = [...catalogOptions.classifications, { value, label: clean }];
    await persistCatalogOptions({ classifications: nextList }, `Classification "${clean}" added.`);
    setNewClassificationLabel('');
  };

  const handleSaveEditClassification = async (idx: number) => {
    const clean = editingClassLabel.trim();
    if (!clean) return;
    const nextList = catalogOptions.classifications.map((c, i) =>
      i === idx ? { ...c, label: clean } : c
    );
    await persistCatalogOptions({ classifications: nextList }, `Classification updated to "${clean}".`);
    setEditingClassIndex(null);
  };

  const handleRemoveClassification = async (idx: number) => {
    if (catalogOptions.classifications.length <= 1) {
      addToast({ type: 'error', title: 'Cannot Remove', description: 'At least one classification must remain.' });
      return;
    }
    const removed = catalogOptions.classifications[idx];
    const nextList = catalogOptions.classifications.filter((_, i) => i !== idx);
    await persistCatalogOptions({ classifications: nextList }, `Removed classification "${removed.label}".`);
  };

  // --- Unit CRUD handlers ---
  const handleAddUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newUnitLabel.trim();
    if (!clean) return;
    if (
      catalogOptions.units.some(
        (u) => u.label.toLowerCase() === clean.toLowerCase() || u.value.toLowerCase() === clean.toLowerCase()
      )
    ) {
      addToast({ type: 'error', title: 'Duplicate Unit', description: `"${clean}" already exists.` });
      return;
    }
    const existingValues = new Set(catalogOptions.units.map((u) => u.value));
    const value = toOptionSlug(clean, existingValues, 'unit');
    const nextList: ProductOptionItem[] = [...catalogOptions.units, { value, label: clean }];
    await persistCatalogOptions({ units: nextList }, `Unit "${clean}" added.`);
    setNewUnitLabel('');
  };

  const handleSaveEditUnit = async (idx: number) => {
    const clean = editingUnitLabel.trim();
    if (!clean) return;
    const nextList = catalogOptions.units.map((u, i) =>
      i === idx ? { ...u, label: clean } : u
    );
    await persistCatalogOptions({ units: nextList }, `Unit updated to "${clean}".`);
    setEditingUnitIndex(null);
  };

  const handleRemoveUnit = async (idx: number) => {
    if (catalogOptions.units.length <= 1) {
      addToast({ type: 'error', title: 'Cannot Remove', description: 'At least one unit must remain.' });
      return;
    }
    const removed = catalogOptions.units[idx];
    const nextList = catalogOptions.units.filter((_, i) => i !== idx);
    await persistCatalogOptions({ units: nextList }, `Removed unit "${removed.label}".`);
  };

  const startEditProduct = (p: InventoryItem) => {
    setEditingProduct(p);
    setShowAddForm(true);
    setFormData({
      name: p.name,
      brand: p.brand || '',
      category: p.category,
      productType: p.productType || catalogOptions.classifications[0]?.value || 'retail',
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
          barcode: formData.barcode.trim() || undefined,
          sku: formData.sku.trim() || undefined,
          usageProtocol: formData.usageProtocol.trim() || undefined,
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
      setFormData(buildEmptyFormState(catalogOptions));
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

  // Ensure current form value always renders cleanly even if previously removed from catalog options
  const categoryOptionsForSelect = catalogOptions.categories.includes(formData.category)
    ? catalogOptions.categories
    : [formData.category, ...catalogOptions.categories].filter(Boolean);

  const classificationOptionsForSelect = catalogOptions.classifications.some(
    (c) => c.value === formData.productType
  )
    ? catalogOptions.classifications
    : formData.productType
    ? [{ value: formData.productType, label: formData.productType }, ...catalogOptions.classifications]
    : catalogOptions.classifications;

  const unitOptionsForSelect = catalogOptions.units.some((u) => u.value === formData.unit)
    ? catalogOptions.units
    : formData.unit
    ? [{ value: formData.unit, label: formData.unit }, ...catalogOptions.units]
    : catalogOptions.units;

  const getClassificationDisplay = (val?: string) => {
    const key = val || 'retail';
    const found = catalogOptions.classifications.find((c) => c.value === key);
    if (key === 'retail') return { label: found?.label || 'Retail OTC', style: 'bg-blue-50 text-blue-700 border-blue-200' };
    if (key === 'consumable')
      return { label: found?.label || 'Clinic Consumable', style: 'bg-purple-50 text-purple-700 border-purple-200' };
    if (key === 'dual_use')
      return { label: found?.label || 'Dual-Use', style: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    return { label: found?.label || key, style: 'bg-teal-50 text-teal-700 border-teal-200' };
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
              : 'Master listing of retail skincare products, dermal injectables, chemical peels, and clinical supplies.'}
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            onClick={() => openOptionsModal('categories')}
            className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
          >
            <SlidersHorizontal className="w-4 h-4 text-slate-600" />
            <span>{isBn ? 'ক্যাটাগরি ও অপশন ম্যানেজ' : 'Manage Options'}</span>
          </button>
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
                setFormData(buildEmptyFormState(catalogOptions));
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
                setFormData(buildEmptyFormState(catalogOptions));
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
                  {isBn ? 'পণ্যের নাম *' : 'Product Name *'}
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
                <div className="flex items-center justify-between">
                  <label className="font-semibold text-slate-700">{isBn ? 'ক্যাটাগরি' : 'Category'}</label>
                  <button
                    type="button"
                    onClick={() => openOptionsModal('categories')}
                    className="text-[11px] font-semibold text-[#0DA54F] hover:underline cursor-pointer"
                  >
                    {isBn ? 'সম্পাদনা / যুক্ত করুন' : 'Edit / Add'}
                  </button>
                </div>
                <select
                  value={formData.category}
                  onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                  className="w-full p-2.5 border border-slate-200 rounded-lg bg-white"
                >
                  {categoryOptionsForSelect.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              {/* Product Classification */}
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="font-semibold text-slate-700">
                    {isBn ? 'প্রডাক্ট ধরন (Type) *' : 'Product Classification *'}
                  </label>
                  <button
                    type="button"
                    onClick={() => openOptionsModal('classifications')}
                    className="text-[11px] font-semibold text-[#0DA54F] hover:underline cursor-pointer"
                  >
                    {isBn ? 'সম্পাদনা / যুক্ত করুন' : 'Edit / Add'}
                  </button>
                </div>
                <select
                  value={formData.productType}
                  onChange={(e) => setFormData({ ...formData, productType: e.target.value })}
                  className="w-full p-2.5 border border-slate-200 rounded-lg bg-white font-semibold text-slate-800"
                >
                  {classificationOptionsForSelect.map((cls) => (
                    <option key={cls.value} value={cls.value}>
                      {cls.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Unit */}
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="font-semibold text-slate-700">{isBn ? 'প্যাকেজিং ইউনিট' : 'Unit'}</label>
                  <button
                    type="button"
                    onClick={() => openOptionsModal('units')}
                    className="text-[11px] font-semibold text-[#0DA54F] hover:underline cursor-pointer"
                  >
                    {isBn ? 'সম্পাদনা / যুক্ত করুন' : 'Edit / Add'}
                  </button>
                </div>
                <select
                  value={formData.unit}
                  onChange={(e) => setFormData({ ...formData, unit: e.target.value })}
                  className="w-full p-2.5 border border-slate-200 rounded-lg bg-white"
                >
                  {unitOptionsForSelect.map((unit) => (
                    <option key={unit.value} value={unit.value}>
                      {unit.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Purchase Cost (BDT) */}
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">
                  {isBn ? 'ক্রয় মূল্য (Unit Cost BDT)' : 'Purchase Cost (BDT)'}
                </label>
                <input
                  type="number"
                  min="0"
                  placeholder="e.g. 1500"
                  value={formData.unitCostBDT}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      unitCostBDT: e.target.value === '' ? ('' as unknown as number) : parseFloat(e.target.value) || 0,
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
                      sellingPriceBDT: e.target.value === '' ? ('' as unknown as number) : parseFloat(e.target.value) || 0,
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
                      currentStock: e.target.value === '' ? ('' as unknown as number) : parseInt(e.target.value, 10) || 0,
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
                      reorderLevel: e.target.value === '' ? ('' as unknown as number) : parseInt(e.target.value, 10) || 0,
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
                  placeholder="Scan with barcode scanner or type EAN"
                  value={formData.barcode}
                  onChange={(e) => setFormData({ ...formData, barcode: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                    }
                  }}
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
                  setFormData(buildEmptyFormState(catalogOptions));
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
                placeholder={
                  isBn
                    ? 'পণ্য, ব্র্যান্ড, SKU বা বারকোড স্ক্যান করুন...'
                    : 'Search product, brand, SKU, or scan barcode...'
                }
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
          {['all', ...catalogOptions.categories].map((cat) => (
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
          description={isBn ? 'নতুন পণ্য যুক্ত করুন' : 'Click Add New Product above to configure a product.'}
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
            const classDisplay = getClassificationDisplay(p.productType);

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
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${classDisplay.style}`}
                      >
                        {classDisplay.label}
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
                  <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-500 flex-wrap">
                    <span className="font-medium text-slate-700">{p.brand}</span>
                    <span>•</span>
                    <span>{p.category}</span>
                    {p.barcode && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono text-[10px]">
                        <Barcode className="w-3 h-3" />
                        {p.barcode}
                      </span>
                    )}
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

      {/* Manage Categories, Classifications & Units Modal */}
      {isOptionsModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-xl max-h-[88vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-emerald-50 text-[#0DA54F] flex items-center justify-center">
                  <SlidersHorizontal className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">
                    {isBn ? 'ক্যাটাগরি, ধরন ও ইউনিট পরিচালনা' : 'Manage Categories, Classifications & Units'}
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    {isBn
                      ? 'প্রডাক্ট ফর্ম ও ফিল্টারের অপশন যোগ, সম্পাদনা বা মুছে ফেলুন'
                      : 'Add, edit, or remove dropdown options used across Product Catalog'}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsOptionsModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Tabs */}
            <div className="px-5 pt-3 border-b border-slate-100 flex items-center gap-2 text-xs">
              {(
                [
                  { id: 'categories', label: isBn ? 'ক্যাটাগরি' : 'Category', count: catalogOptions.categories.length },
                  {
                    id: 'classifications',
                    label: isBn ? 'প্রডাক্ট ধরন' : 'Product Classification',
                    count: catalogOptions.classifications.length,
                  },
                  { id: 'units', label: isBn ? 'ইউনিট' : 'Unit', count: catalogOptions.units.length },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setOptionsTab(tab.id)}
                  className={`px-3 py-2 font-semibold border-b-2 transition-colors cursor-pointer ${
                    optionsTab === tab.id
                      ? 'border-[#0DA54F] text-[#0DA54F]'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {tab.label} ({tab.count})
                </button>
              ))}
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs flex-1">
              {optionsTab === 'categories' && (
                <>
                  <form onSubmit={handleAddCategory} className="flex items-center gap-2">
                    <input
                      type="text"
                      placeholder={isBn ? 'নতুন ক্যাটাগরির নাম লিখুন...' : 'New category name (e.g. Sunscreens)'}
                      value={newCategoryInput}
                      onChange={(e) => setNewCategoryInput(e.target.value)}
                      className="flex-1 p-2.5 border border-slate-200 rounded-lg focus:outline-none focus:border-[#0DA54F]"
                    />
                    <button
                      type="submit"
                      disabled={isSavingOptions || !newCategoryInput.trim()}
                      className="px-4 py-2.5 rounded-lg bg-[#0DA54F] hover:bg-[#0a8740] text-white font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{isBn ? 'যুক্ত করুন' : 'Add'}</span>
                    </button>
                  </form>

                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                    {catalogOptions.categories.map((cat, idx) => (
                      <div key={cat} className="px-3.5 py-2.5 flex items-center justify-between gap-2 bg-white">
                        {editingCategoryIndex === idx ? (
                          <div className="flex items-center gap-2 flex-1">
                            <input
                              type="text"
                              value={editingCategoryText}
                              onChange={(e) => setEditingCategoryText(e.target.value)}
                              className="flex-1 px-2.5 py-1.5 border border-emerald-300 rounded-lg focus:outline-none"
                              autoFocus
                            />
                            <button
                              type="button"
                              disabled={isSavingOptions}
                              onClick={() => handleSaveEditCategory(idx)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#0DA54F] text-white font-semibold cursor-pointer flex items-center gap-1"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingCategoryIndex(null)}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-600 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <>
                            <span className="font-semibold text-slate-800">{cat}</span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCategoryIndex(idx);
                                  setEditingCategoryText(cat);
                                }}
                                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
                                title="Edit category"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={isSavingOptions || catalogOptions.categories.length <= 1}
                                onClick={() => handleRemoveCategory(idx)}
                                className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 disabled:opacity-35 cursor-pointer"
                                title="Remove category"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              )}

              {optionsTab === 'classifications' && (
                <>
                  <form onSubmit={handleAddClassification} className="flex items-center gap-2">
                    <input
                      type="text"
                      placeholder={
                        isBn
                          ? 'নতুন প্রডাক্ট ধরন লিখুন...'
                          : 'New classification (e.g. Clinic Device Kit)'
                      }
                      value={newClassificationLabel}
                      onChange={(e) => setNewClassificationLabel(e.target.value)}
                      className="flex-1 p-2.5 border border-slate-200 rounded-lg focus:outline-none focus:border-[#0DA54F]"
                    />
                    <button
                      type="submit"
                      disabled={isSavingOptions || !newClassificationLabel.trim()}
                      className="px-4 py-2.5 rounded-lg bg-[#0DA54F] hover:bg-[#0a8740] text-white font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{isBn ? 'যুক্ত করুন' : 'Add'}</span>
                    </button>
                  </form>

                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                    {catalogOptions.classifications.map((cls, idx) => (
                      <div key={cls.value} className="px-3.5 py-2.5 flex items-center justify-between gap-2 bg-white">
                        {editingClassIndex === idx ? (
                          <div className="flex items-center gap-2 flex-1">
                            <input
                              type="text"
                              value={editingClassLabel}
                              onChange={(e) => setEditingClassLabel(e.target.value)}
                              className="flex-1 px-2.5 py-1.5 border border-emerald-300 rounded-lg focus:outline-none"
                              autoFocus
                            />
                            <button
                              type="button"
                              disabled={isSavingOptions}
                              onClick={() => handleSaveEditClassification(idx)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#0DA54F] text-white font-semibold cursor-pointer flex items-center gap-1"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingClassIndex(null)}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-600 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <>
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-semibold text-slate-800 truncate">{cls.label}</span>
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                                {cls.value}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingClassIndex(idx);
                                  setEditingClassLabel(cls.label);
                                }}
                                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
                                title="Edit classification"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={isSavingOptions || catalogOptions.classifications.length <= 1}
                                onClick={() => handleRemoveClassification(idx)}
                                className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 disabled:opacity-35 cursor-pointer"
                                title="Remove classification"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              )}

              {optionsTab === 'units' && (
                <>
                  <form onSubmit={handleAddUnit} className="flex items-center gap-2">
                    <input
                      type="text"
                      placeholder={isBn ? 'নতুন ইউনিট লিখুন...' : 'New unit (e.g. Sachets / Kits)'}
                      value={newUnitLabel}
                      onChange={(e) => setNewUnitLabel(e.target.value)}
                      className="flex-1 p-2.5 border border-slate-200 rounded-lg focus:outline-none focus:border-[#0DA54F]"
                    />
                    <button
                      type="submit"
                      disabled={isSavingOptions || !newUnitLabel.trim()}
                      className="px-4 py-2.5 rounded-lg bg-[#0DA54F] hover:bg-[#0a8740] text-white font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{isBn ? 'যুক্ত করুন' : 'Add'}</span>
                    </button>
                  </form>

                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                    {catalogOptions.units.map((unit, idx) => (
                      <div key={unit.value} className="px-3.5 py-2.5 flex items-center justify-between gap-2 bg-white">
                        {editingUnitIndex === idx ? (
                          <div className="flex items-center gap-2 flex-1">
                            <input
                              type="text"
                              value={editingUnitLabel}
                              onChange={(e) => setEditingUnitLabel(e.target.value)}
                              className="flex-1 px-2.5 py-1.5 border border-emerald-300 rounded-lg focus:outline-none"
                              autoFocus
                            />
                            <button
                              type="button"
                              disabled={isSavingOptions}
                              onClick={() => handleSaveEditUnit(idx)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#0DA54F] text-white font-semibold cursor-pointer flex items-center gap-1"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingUnitIndex(null)}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-600 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <>
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-semibold text-slate-800 truncate">{unit.label}</span>
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                                {unit.value}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingUnitIndex(idx);
                                  setEditingUnitLabel(unit.label);
                                }}
                                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
                                title="Edit unit"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={isSavingOptions || catalogOptions.units.length <= 1}
                                onClick={() => handleRemoveUnit(idx)}
                                className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 disabled:opacity-35 cursor-pointer"
                                title="Remove unit"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>

            <div className="px-5 py-3 border-t border-slate-100 bg-slate-50 flex justify-end">
              <button
                type="button"
                onClick={() => setIsOptionsModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
              >
                {isBn ? 'সম্পন্ন' : 'Done'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
