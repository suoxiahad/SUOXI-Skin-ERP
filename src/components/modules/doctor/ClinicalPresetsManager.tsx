import React, { useState, useEffect, useMemo } from 'react';
import {
  Plus,
  Pencil,
  Trash2,
  Check,
  X,
  ArrowUp,
  ArrowDown,
  Search,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import { useApp } from '../../../context/AppContext.tsx';
import { api } from '../../../api/client.ts';
import { canManageClinicalPresets } from '../../../utils/rbac.ts';
import type {
  ClinicalDeskPresets,
  InvestigationPresetItem,
  PastHistoryPresetItem,
} from '../../../types/index.ts';
import {
  DEFAULT_CLINICAL_PRESETS,
  DEFAULT_INVESTIGATION_CATEGORY,
  DEFAULT_INVESTIGATION_ITEMS,
  groupInvestigationCategories,
  resolveInvestigationItems,
} from '../../../constants/clinicalPresetsDefaults.ts';

export type PresetSectionKey =
  | 'complaintChips'
  | 'pastHistoryChips'
  | 'operationHistoryChips'
  | 'investigationChips'
  | 'diagnosisPresets'
  | 'targetZones'
  | 'examFindingChips'
  | 'adviceChips';

interface SectionMeta {
  key: PresetSectionKey;
  title: string;
  subtitle: string;
  placeholder: string;
}

export const PRESET_SECTIONS: SectionMeta[] = [
  {
    key: 'complaintChips',
    title: '1. Chief Complaints',
    subtitle: 'Quick presenting skin/hair complaint chips',
    placeholder: 'e.g. Melasma flare after sun exposure...',
  },
  {
    key: 'pastHistoryChips',
    title: '2. Past History',
    subtitle: 'Medical history & clinical safety alert flags',
    placeholder: 'e.g. Thyroid / Autoimmune history...',
  },
  {
    key: 'operationHistoryChips',
    title: '3. History Of Operation',
    subtitle: 'Surgical & prior aesthetic procedure chips',
    placeholder: 'e.g. Prior rhinoplasty / facial implant...',
  },
  {
    key: 'investigationChips',
    title: '4. Investigation',
    subtitle: 'Lab tests & skin screening chips',
    placeholder: 'e.g. Serum Zinc / ANA Profile...',
  },
  {
    key: 'diagnosisPresets',
    title: '5. Provisional Diagnosis',
    subtitle: 'Diagnosis quick-select chips',
    placeholder: 'e.g. Dermal Melasma (Mixed Type)...',
  },
  {
    key: 'targetZones',
    title: 'Skin Profile · Target Zones',
    subtitle: 'Anatomical treatment mapping zones',
    placeholder: 'e.g. Under-arm / Back / Chest...',
  },
  {
    key: 'examFindingChips',
    title: 'Skin Profile · Clinical Findings',
    subtitle: 'Dermoscopy & physical examination findings',
    placeholder: 'e.g. Telangiectasia present...',
  },
  {
    key: 'adviceChips',
    title: 'Advice (Bilingual EN / BN)',
    subtitle: 'Reusable bilingual consultation advice chips',
    placeholder: 'Type advice chip in English or বাংলা...',
  },
];

interface ClinicalPresetsManagerProps {
  initialSection?: PresetSectionKey;
  compact?: boolean;
  onClose?: () => void;
}

export const ClinicalPresetsManager: React.FC<ClinicalPresetsManagerProps> = ({
  initialSection = 'complaintChips',
  compact = false,
  onClose,
}) => {
  const { currentUser, addToast } = useApp();
  const canEdit = canManageClinicalPresets(currentUser);

  const [presets, setPresets] = useState<ClinicalDeskPresets>(DEFAULT_CLINICAL_PRESETS);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [activeSection, setActiveSection] = useState<PresetSectionKey>(initialSection);
  const [searchQuery, setSearchQuery] = useState('');

  // Add New State
  const [newItemText, setNewItemText] = useState('');
  const [newItemCritical, setNewItemCritical] = useState(false);
  const [newInvestigationCategory, setNewInvestigationCategory] = useState<string>(
    DEFAULT_INVESTIGATION_ITEMS[0]?.category || DEFAULT_INVESTIGATION_CATEGORY
  );
  const [isAddingNewCategory, setIsAddingNewCategory] = useState(false);
  const [customCategoryInput, setCustomCategoryInput] = useState('');
  const [investigationFilterCategory, setInvestigationFilterCategory] = useState<string>('');

  // Inline Edit State
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editText, setEditText] = useState('');
  const [editCritical, setEditCritical] = useState(false);
  const [editCategory, setEditCategory] = useState('');

  // Reset confirmation
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    setActiveSection(initialSection);
    setEditingIndex(null);
    setConfirmReset(false);
    setIsAddingNewCategory(false);
    setCustomCategoryInput('');
  }, [initialSection]);

  useEffect(() => {
    let mounted = true;
    setIsLoading(true);
    api.clinicalPresets
      .get()
      .then((data) => {
        if (mounted) setPresets(data);
      })
      .catch((err: unknown) => {
        if (mounted) {
          addToast({
            type: 'error',
            title: 'Failed to load clinical presets',
            description: (err as Error).message,
          });
        }
      })
      .finally(() => {
        if (mounted) setIsLoading(false);
      });

    const handleSync = (e: Event) => {
      const detail = (e as CustomEvent<ClinicalDeskPresets>).detail;
      if (detail) {
        setPresets(detail);
      } else {
        api.clinicalPresets.get().then((d) => setPresets(d)).catch(() => {});
      }
    };
    window.addEventListener('clinical-presets-updated', handleSync);
    return () => {
      mounted = false;
      window.removeEventListener('clinical-presets-updated', handleSync);
    };
  }, [addToast]);

  const activeMeta = useMemo(
    () => PRESET_SECTIONS.find((s) => s.key === activeSection) || PRESET_SECTIONS[0],
    [activeSection]
  );

  const persistPatch = async (patch: Partial<ClinicalDeskPresets>, successMsg?: string) => {
    if (!canEdit) return;
    setIsSaving(true);
    try {
      const saved = await api.clinicalPresets.update(patch);
      setPresets(saved);
      window.dispatchEvent(new CustomEvent('clinical-presets-updated', { detail: saved }));
      if (successMsg) {
        addToast({ type: 'success', title: successMsg });
      }
    } catch (err: unknown) {
      addToast({
        type: 'error',
        title: 'Save Failed',
        description: (err as Error).message,
      });
    } finally {
      setIsSaving(false);
    }
  };

  const investigationItems = useMemo(() => resolveInvestigationItems(presets), [presets]);
  const investigationCategories = useMemo(
    () => groupInvestigationCategories(investigationItems),
    [investigationItems]
  );

  // Keep selected investigation category valid when categories change
  useEffect(() => {
    if (investigationCategories.length === 0) {
      if (investigationFilterCategory) setInvestigationFilterCategory('');
      return;
    }
    const stillExists = investigationCategories.some((c) => c.name === investigationFilterCategory);
    if (!investigationFilterCategory || !stillExists) {
      setInvestigationFilterCategory(investigationCategories[0].name);
    }
    const addStillExists = investigationCategories.some((c) => c.name === newInvestigationCategory);
    if (!isAddingNewCategory && (!newInvestigationCategory || !addStillExists)) {
      setNewInvestigationCategory(investigationCategories[0].name);
    }
  }, [
    investigationCategories,
    investigationFilterCategory,
    newInvestigationCategory,
    isAddingNewCategory,
  ]);

  const getSectionCount = (key: PresetSectionKey): number => {
    if (key === 'investigationChips') return investigationItems.length;
    return presets[key]?.length || 0;
  };

  const currentItems = useMemo(() => {
    if (activeSection === 'pastHistoryChips') {
      return presets.pastHistoryChips.map((item, idx) => ({
        index: idx,
        label: item.label,
        critical: item.critical,
        category: '',
      }));
    }
    if (activeSection === 'investigationChips') {
      return investigationItems.map((item, idx) => ({
        index: idx,
        label: item.label,
        critical: false,
        category: item.category,
      }));
    }
    const arr = presets[activeSection] as string[];
    return arr.map((label, idx) => ({
      index: idx,
      label,
      critical: false,
      category: '',
    }));
  }, [presets, activeSection, investigationItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return currentItems.filter((item) => {
      if (
        activeSection === 'investigationChips' &&
        investigationFilterCategory &&
        item.category !== investigationFilterCategory
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        (item.category || '').toLowerCase().includes(q)
      );
    });
  }, [currentItems, searchQuery, activeSection, investigationFilterCategory]);

  const persistInvestigationItems = async (
    nextItems: InvestigationPresetItem[],
    successMsg?: string
  ) => {
    await persistPatch(
      {
        investigationItems: nextItems,
        investigationChips: Array.from(new Set(nextItems.map((i) => i.label))),
      },
      successMsg
    );
  };

  const handleAddItem = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!canEdit) return;
    const trimmed = newItemText.trim();
    if (!trimmed) return;

    if (activeSection === 'pastHistoryChips') {
      if (presets.pastHistoryChips.some((p) => p.label.toLowerCase() === trimmed.toLowerCase())) {
        addToast({ type: 'info', title: 'Item already exists in this section' });
        return;
      }
      const next: PastHistoryPresetItem[] = [
        ...presets.pastHistoryChips,
        { label: trimmed, critical: newItemCritical },
      ];
      setNewItemText('');
      setNewItemCritical(false);
      await persistPatch({ pastHistoryChips: next }, 'Added quick chip');
      return;
    }

    if (activeSection === 'investigationChips') {
      const targetCategory = isAddingNewCategory
        ? customCategoryInput.trim()
        : newInvestigationCategory.trim() || DEFAULT_INVESTIGATION_CATEGORY;
      if (!targetCategory) {
        addToast({ type: 'warning', title: 'Enter a category name first' });
        return;
      }
      const duplicate = investigationItems.some(
        (item) =>
          item.category.toLowerCase() === targetCategory.toLowerCase() &&
          item.label.toLowerCase() === trimmed.toLowerCase()
      );
      if (duplicate) {
        addToast({ type: 'info', title: 'This investigation already exists in that category' });
        return;
      }
      const next: InvestigationPresetItem[] = [
        ...investigationItems,
        { label: trimmed, category: targetCategory },
      ];
      setNewItemText('');
      setIsAddingNewCategory(false);
      setCustomCategoryInput('');
      setNewInvestigationCategory(targetCategory);
      setInvestigationFilterCategory(targetCategory);
      await persistInvestigationItems(next, `Added to ${targetCategory}`);
      return;
    }

    const existing = presets[activeSection] as string[];
    if (existing.some((x) => x.toLowerCase() === trimmed.toLowerCase())) {
      addToast({ type: 'info', title: 'Item already exists in this section' });
      return;
    }
    const next = [...existing, trimmed];
    setNewItemText('');
    await persistPatch({ [activeSection]: next } as Partial<ClinicalDeskPresets>, 'Added quick chip');
  };

  const startEdit = (index: number, label: string, critical: boolean, category = '') => {
    setEditingIndex(index);
    setEditText(label);
    setEditCritical(critical);
    setEditCategory(category || DEFAULT_INVESTIGATION_CATEGORY);
  };

  const handleSaveEdit = async () => {
    if (!canEdit || editingIndex === null) return;
    const trimmed = editText.trim();
    if (!trimmed) return;

    if (activeSection === 'pastHistoryChips') {
      const next = presets.pastHistoryChips.map((item, idx) =>
        idx === editingIndex ? { label: trimmed, critical: editCritical } : item
      );
      setEditingIndex(null);
      await persistPatch({ pastHistoryChips: next }, 'Updated quick chip');
      return;
    }

    if (activeSection === 'investigationChips') {
      const nextCategory = editCategory.trim() || DEFAULT_INVESTIGATION_CATEGORY;
      const next = investigationItems.map((item, idx) =>
        idx === editingIndex ? { label: trimmed, category: nextCategory } : item
      );
      setEditingIndex(null);
      setInvestigationFilterCategory(nextCategory);
      await persistInvestigationItems(next, 'Updated investigation');
      return;
    }

    const existing = presets[activeSection] as string[];
    const next = existing.map((item, idx) => (idx === editingIndex ? trimmed : item));
    setEditingIndex(null);
    await persistPatch({ [activeSection]: next } as Partial<ClinicalDeskPresets>, 'Updated quick chip');
  };

  const handleToggleCritical = async (index: number) => {
    if (!canEdit || activeSection !== 'pastHistoryChips') return;
    const next = presets.pastHistoryChips.map((item, idx) =>
      idx === index ? { ...item, critical: !item.critical } : item
    );
    await persistPatch({ pastHistoryChips: next });
  };

  const handleDeleteItem = async (index: number) => {
    if (!canEdit) return;
    if (editingIndex === index) setEditingIndex(null);
    if (activeSection === 'pastHistoryChips') {
      const next = presets.pastHistoryChips.filter((_, idx) => idx !== index);
      await persistPatch({ pastHistoryChips: next }, 'Deleted quick chip');
      return;
    }
    if (activeSection === 'investigationChips') {
      const next = investigationItems.filter((_, idx) => idx !== index);
      await persistInvestigationItems(next, 'Deleted investigation');
      return;
    }
    const existing = presets[activeSection] as string[];
    const next = existing.filter((_, idx) => idx !== index);
    await persistPatch({ [activeSection]: next } as Partial<ClinicalDeskPresets>, 'Deleted quick chip');
  };

  const handleMoveItem = async (index: number, dir: -1 | 1) => {
    if (!canEdit || searchQuery.trim()) return;
    const target = index + dir;
    if (activeSection === 'pastHistoryChips') {
      const arr = [...presets.pastHistoryChips];
      if (target < 0 || target >= arr.length) return;
      [arr[index], arr[target]] = [arr[target], arr[index]];
      await persistPatch({ pastHistoryChips: arr });
      return;
    }
    if (activeSection === 'investigationChips') {
      const arr = [...investigationItems];
      if (target < 0 || target >= arr.length) return;
      [arr[index], arr[target]] = [arr[target], arr[index]];
      await persistInvestigationItems(arr);
      return;
    }
    const arr = [...(presets[activeSection] as string[])];
    if (target < 0 || target >= arr.length) return;
    [arr[index], arr[target]] = [arr[target], arr[index]];
    await persistPatch({ [activeSection]: arr } as Partial<ClinicalDeskPresets>);
  };

  const handleResetSection = async () => {
    if (!canEdit) return;
    setConfirmReset(false);
    setEditingIndex(null);
    if (activeSection === 'pastHistoryChips') {
      await persistPatch(
        { pastHistoryChips: DEFAULT_CLINICAL_PRESETS.pastHistoryChips.map((x) => ({ ...x })) },
        'Restored default Past History chips'
      );
      return;
    }
    if (activeSection === 'investigationChips') {
      const defaults = DEFAULT_INVESTIGATION_ITEMS.map((x) => ({ ...x }));
      setInvestigationFilterCategory(defaults[0]?.category || DEFAULT_INVESTIGATION_CATEGORY);
      setNewInvestigationCategory(defaults[0]?.category || DEFAULT_INVESTIGATION_CATEGORY);
      await persistInvestigationItems(defaults, 'Restored default categorized Investigations');
      return;
    }
    await persistPatch(
      { [activeSection]: [...(DEFAULT_CLINICAL_PRESETS[activeSection] as string[])] } as Partial<ClinicalDeskPresets>,
      `Restored defaults for ${activeMeta.title}`
    );
  };

  return (
    <div className={`grid grid-cols-1 lg:grid-cols-12 gap-5 items-start ${compact ? '' : 'pb-4'}`}>
      {/* LEFT SECTION SIDEBAR */}
      <aside className="lg:col-span-4 bg-white rounded-2xl border border-slate-200 p-3 space-y-1">
        <div className="px-2 py-2 flex items-center justify-between border-b border-slate-100 mb-1">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-[#0DA54F]" />
            <span className="text-xs font-bold text-slate-900">
              Consultation Sections
            </span>
          </div>
          <span className="text-[11px] font-mono text-slate-400 tabular-nums">
            {PRESET_SECTIONS.length} groups
          </span>
        </div>

        <div className="space-y-0.5">
          {PRESET_SECTIONS.map((sec) => {
            const isActive = activeSection === sec.key;
            const count = getSectionCount(sec.key);
            return (
              <button
                key={sec.key}
                type="button"
                onClick={() => {
                  setActiveSection(sec.key);
                  setSearchQuery('');
                  setEditingIndex(null);
                  setConfirmReset(false);
                }}
                className={`w-full text-left px-3 py-2.5 rounded-xl flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-emerald-50/90 text-[#0DA54F]'
                    : 'hover:bg-slate-50 text-slate-700'
                }`}
              >
                <div className="min-w-0">
                  <p className={`text-xs truncate ${isActive ? 'font-bold' : 'font-semibold'}`}>
                    {sec.title}
                  </p>
                  <p className="text-[11px] text-slate-500 truncate mt-0.5">{sec.subtitle}</p>
                </div>
                <span
                  className={`text-xs font-mono tabular-nums shrink-0 ${
                    isActive ? 'text-[#0DA54F] font-bold' : 'text-slate-400'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </aside>

      {/* RIGHT ITEMS EDITOR */}
      <section className="lg:col-span-8 bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-slate-100">
          <div>
            <h2 className="text-sm font-bold text-slate-900">{activeMeta.title}</h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {activeMeta.subtitle} · Changes sync immediately to Consultation Desk &amp; Rx Protocols.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {canEdit && (
              confirmReset ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={handleResetSection}
                    className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                  >
                    Confirm Reset
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-600 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset defaults</span>
                </button>
              )
            )}
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                Done
              </button>
            )}
          </div>
        </div>

        {/* Add New Item Form */}
        {canEdit && (
          <form onSubmit={handleAddItem} className="space-y-2.5">
            {activeSection === 'investigationChips' && (
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <label className="text-[11px] font-bold text-slate-700 shrink-0">
                  Category:
                </label>
                {!isAddingNewCategory ? (
                  <div className="flex flex-1 flex-wrap items-center gap-2">
                    <select
                      value={newInvestigationCategory}
                      onChange={(e) => {
                        if (e.target.value === '__new__') {
                          setIsAddingNewCategory(true);
                          setCustomCategoryInput('');
                        } else {
                          setNewInvestigationCategory(e.target.value);
                          setInvestigationFilterCategory(e.target.value);
                        }
                      }}
                      className="flex-1 min-w-[180px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-[#0DA54F] outline-none"
                    >
                      {investigationCategories.map((cat) => (
                        <option key={cat.name} value={cat.name}>
                          {cat.name} ({cat.count})
                        </option>
                      ))}
                      {investigationCategories.length === 0 && (
                        <option value={DEFAULT_INVESTIGATION_CATEGORY}>
                          {DEFAULT_INVESTIGATION_CATEGORY}
                        </option>
                      )}
                      <option value="__new__">+ Create New Category...</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        setIsAddingNewCategory(true);
                        setCustomCategoryInput('');
                      }}
                      className="px-2.5 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-[#0DA54F] flex items-center gap-1 cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>New Category</span>
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-1 items-center gap-2">
                    <input
                      type="text"
                      autoFocus
                      value={customCategoryInput}
                      onChange={(e) => setCustomCategoryInput(e.target.value)}
                      placeholder="e.g. Hormone Panel, Allergy Tests, Hair Profile..."
                      className="flex-1 rounded-xl border border-[#0DA54F] bg-white px-3 py-2 text-xs text-slate-900 outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setIsAddingNewCategory(false);
                        setCustomCategoryInput('');
                      }}
                      className="px-2.5 py-2 rounded-xl border border-slate-200 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={newItemText}
                onChange={(e) => setNewItemText(e.target.value)}
                placeholder={activeMeta.placeholder}
                className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs font-bengali text-slate-900 focus:border-[#0DA54F] outline-none"
              />
              <button
                type="submit"
                disabled={
                  isSaving ||
                  !newItemText.trim() ||
                  (activeSection === 'investigationChips' &&
                    isAddingNewCategory &&
                    !customCategoryInput.trim())
                }
                className="px-4 py-2 rounded-xl bg-[#0DA54F] hover:bg-[#0a8740] disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{activeSection === 'investigationChips' ? 'Add Investigation' : 'Add Chip'}</span>
              </button>
            </div>

            {activeSection === 'pastHistoryChips' && (
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={newItemCritical}
                  onChange={(e) => setNewItemCritical(e.target.checked)}
                  className="accent-rose-600 w-3.5 h-3.5"
                />
                <ShieldAlert className="w-3.5 h-3.5 text-rose-500" />
                <span>Mark as Critical Safety Alert flag (highlights red when selected)</span>
              </label>
            )}
          </form>
        )}

        {/* Investigation Category Filter Bar (No "All" filter) */}
        {activeSection === 'investigationChips' && investigationCategories.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {investigationCategories.map((cat) => {
              const isSelected = investigationFilterCategory === cat.name;
              return (
                <button
                  key={cat.name}
                  type="button"
                  onClick={() => {
                    setInvestigationFilterCategory(cat.name);
                    setNewInvestigationCategory(cat.name);
                    setIsAddingNewCategory(false);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#0DA54F] text-white border-[#0DA54F]'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {cat.name}{' '}
                  <span className="opacity-75 tabular-nums ml-0.5">({cat.count})</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Search Filter */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={`Search ${currentItems.length} items in ${activeMeta.title}...`}
            className="w-full pl-8 pr-3 py-2 text-xs rounded-xl border border-slate-200 bg-slate-50/60 focus:bg-white focus:border-[#0DA54F] outline-none"
          />
        </div>

        {/* Item List */}
        {isLoading ? (
          <div className="space-y-2 py-2">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-10 rounded-xl bg-slate-100 animate-pulse" />
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="py-10 text-center rounded-xl border border-dashed border-slate-200 space-y-1.5">
            <p className="text-xs font-semibold text-slate-700">
              {searchQuery.trim()
                ? 'No presets match your search'
                : 'No quick chips configured in this section'}
            </p>
            <p className="text-[11px] text-slate-500">
              {searchQuery.trim()
                ? 'Try clearing the filter or add a new chip above.'
                : 'Use the input above to add your first quick chip, or click Reset defaults.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-xl overflow-hidden max-h-[460px] overflow-y-auto">
            {filteredItems.map((item, displayIdx) => {
              const isEditing = editingIndex === item.index;
              return (
                <div
                  key={`${item.index}-${item.label}`}
                  className="px-3.5 py-2.5 bg-white hover:bg-slate-50/70 flex items-center justify-between gap-2 text-xs transition-colors"
                >
                  {isEditing ? (
                    <div className="flex-1 flex flex-col sm:flex-row sm:items-center gap-2">
                      <input
                        type="text"
                        autoFocus
                        value={editText}
                        onChange={(e) => setEditText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleSaveEdit();
                          } else if (e.key === 'Escape') {
                            setEditingIndex(null);
                          }
                        }}
                        className="flex-1 rounded-lg border border-[#0DA54F] bg-white px-2.5 py-1.5 text-xs font-bengali text-slate-900 outline-none"
                      />
                      {activeSection === 'investigationChips' && (
                        <input
                          type="text"
                          value={editCategory}
                          onChange={(e) => setEditCategory(e.target.value)}
                          placeholder="Category"
                          list="investigation-category-options"
                          className="sm:w-44 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-[#0DA54F] outline-none"
                        />
                      )}
                      {activeSection === 'pastHistoryChips' && (
                        <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-rose-700 cursor-pointer shrink-0">
                          <input
                            type="checkbox"
                            checked={editCritical}
                            onChange={(e) => setEditCritical(e.target.checked)}
                            className="accent-rose-600 w-3.5 h-3.5"
                          />
                          <span>Critical Flag</span>
                        </label>
                      )}
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={isSaving || !editText.trim()}
                          onClick={handleSaveEdit}
                          className="p-1.5 rounded-lg bg-[#0DA54F] text-white hover:bg-[#0a8740] cursor-pointer"
                          title="Save"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingIndex(null)}
                          className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-slate-800 cursor-pointer"
                          title="Cancel"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <span className="text-[11px] font-mono text-slate-400 tabular-nums w-5 shrink-0">
                          {displayIdx + 1}.
                        </span>
                        <span className="font-bengali text-slate-800 break-words flex-1">
                          {item.label}
                        </span>
                        {activeSection === 'investigationChips' && item.category && (
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-600 text-[10.5px] font-medium shrink-0">
                            {item.category}
                          </span>
                        )}
                        {activeSection === 'pastHistoryChips' && item.critical && (
                          <button
                            type="button"
                            disabled={!canEdit || isSaving}
                            onClick={() => handleToggleCritical(item.index)}
                            className="px-2 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-rose-700 text-[10.5px] font-semibold shrink-0 cursor-pointer"
                            title="Click to toggle critical safety flag"
                          >
                            Safety Alert
                          </button>
                        )}
                        {activeSection === 'pastHistoryChips' && !item.critical && canEdit && (
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => handleToggleCritical(item.index)}
                            className="px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200 text-slate-500 hover:text-rose-600 text-[10.5px] font-medium shrink-0 cursor-pointer"
                            title="Click to mark as critical safety alert"
                          >
                            Standard
                          </button>
                        )}
                      </div>

                      {canEdit && (
                        <div className="flex items-center gap-1 shrink-0">
                          {!searchQuery.trim() && (
                            <>
                              <button
                                type="button"
                                disabled={isSaving || item.index === 0}
                                onClick={() => handleMoveItem(item.index, -1)}
                                className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 cursor-pointer"
                                title="Move up"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={isSaving || item.index === currentItems.length - 1}
                                onClick={() => handleMoveItem(item.index, 1)}
                                className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 cursor-pointer"
                                title="Move down"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => startEdit(item.index, item.label, item.critical, item.category)}
                            className="p-1 text-slate-400 hover:text-[#0DA54F] cursor-pointer"
                            title="Edit chip"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => handleDeleteItem(item.index)}
                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                            title="Delete chip"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {activeSection === 'investigationChips' && (
          <datalist id="investigation-category-options">
            {investigationCategories.map((cat) => (
              <option key={cat.name} value={cat.name} />
            ))}
          </datalist>
        )}
      </section>
    </div>
  );
};
