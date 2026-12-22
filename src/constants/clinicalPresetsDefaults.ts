import type { ClinicalDeskPresets, InvestigationPresetItem } from '../types/index.ts';

export const DEFAULT_INVESTIGATION_CATEGORY = 'General';

export const DEFAULT_INVESTIGATION_ITEMS: InvestigationPresetItem[] = [
  { label: 'CBC', category: 'Blood & Metabolic' },
  { label: 'HbA1c / FBS', category: 'Blood & Metabolic' },
  { label: 'Serum IgE', category: 'Blood & Metabolic' },
  { label: 'TSH / Thyroid Profile', category: 'Hormonal & Endocrine' },
  { label: 'LH / FSH / Testosterone (PCOS Panel)', category: 'Hormonal & Endocrine' },
  { label: 'Serum Ferritin', category: 'Vitamins & Minerals' },
  { label: 'Vitamin D3', category: 'Vitamins & Minerals' },
  { label: 'KOH / Skin Scraping', category: 'Skin & Screening' },
  { label: "Wood's Lamp / Dermoscopy", category: 'Skin & Screening' },
];

const DEFAULT_CATEGORY_BY_LABEL = new Map<string, string>(
  DEFAULT_INVESTIGATION_ITEMS.map((item) => [item.label.toLowerCase(), item.category])
);

export function resolveInvestigationCategoryForLabel(label: string): string {
  const trimmed = label.trim().toLowerCase();
  return DEFAULT_CATEGORY_BY_LABEL.get(trimmed) || DEFAULT_INVESTIGATION_CATEGORY;
}

export function resolveInvestigationItems(
  presets?: Partial<ClinicalDeskPresets> | null
): InvestigationPresetItem[] {
  if (presets && Array.isArray(presets.investigationItems)) {
    return presets.investigationItems
      .map((item) => ({
        label: String(item?.label || '').trim(),
        category: String(item?.category || '').trim() || resolveInvestigationCategoryForLabel(String(item?.label || '')),
      }))
      .filter((item) => item.label.length > 0);
  }
  const legacyList = Array.isArray(presets?.investigationChips)
    ? presets.investigationChips
    : DEFAULT_INVESTIGATION_ITEMS.map((i) => i.label);
  return legacyList
    .map((label) => String(label || '').trim())
    .filter(Boolean)
    .map((label) => ({
      label,
      category: resolveInvestigationCategoryForLabel(label),
    }));
}

export function groupInvestigationCategories(
  items: InvestigationPresetItem[]
): Array<{ name: string; count: number }> {
  const counts = new Map<string, number>();
  for (const item of items) {
    const cat = (item.category || '').trim() || DEFAULT_INVESTIGATION_CATEGORY;
    counts.set(cat, (counts.get(cat) || 0) + 1);
  }
  return Array.from(counts.entries()).map(([name, count]) => ({ name, count }));
}

export const DEFAULT_CLINICAL_PRESETS: ClinicalDeskPresets = {
  complaintChips: [
    'Active breakouts & comedones',
    'Dark patches on cheeks',
    'Uneven skin tone & dullness',
    'Post-acne marks & scarring',
    'Hair thinning & shedding',
    'Open pores & excess oil',
    'Dryness & barrier sensitivity',
  ],
  pastHistoryChips: [
    { label: 'No significant past history', critical: false },
    { label: 'Pregnancy / Lactation', critical: true },
    { label: 'Recent Isotretinoin (<6 mo)', critical: true },
    { label: 'Keloid Tendency', critical: true },
    { label: 'Active Herpes / Infection', critical: true },
    { label: 'Drug / Cosmetic Allergy', critical: true },
    { label: 'Topical Steroid Cream Use', critical: false },
    { label: 'PCOS / Hormonal Imbalance', critical: false },
    { label: 'Thyroid Disorder', critical: false },
    { label: 'Diabetes / HTN', critical: false },
  ],
  operationHistoryChips: [
    'No H/O Operation',
    'C-Section',
    'Appendectomy / General Surgery',
    'Previous Facial / Rhinoplasty Surgery',
    'Previous Laser / Chemical Peel',
    'Hair Transplant',
    'Post-op Keloid Scar',
  ],
  investigationChips: DEFAULT_INVESTIGATION_ITEMS.map((item) => item.label),
  investigationItems: DEFAULT_INVESTIGATION_ITEMS.map((item) => ({ ...item })),
  diagnosisPresets: [
    'Acne Vulgaris (Grade II)',
    'Epidermal Melasma',
    'Post-Inflammatory Hyperpigmentation (PIH)',
    'Atrophic Acne Scars',
    'Androgenetic Alopecia',
    'Rosacea / Facial Erythema',
    'Photoaging & Fine Lines',
    'Seborrheic Dermatitis',
  ],
  targetZones: [
    'Forehead & Glabella',
    'Periorbital',
    'Malar Cheeks',
    'Nose & T-Zone',
    'Perioral & Chin',
    'Jawline & Submental',
    'Neck & Décolletage',
    'Scalp',
  ],
  examFindingChips: [
    'Skin barrier intact',
    'No active erythema',
    'Open & closed comedones',
    'Inflammatory papules',
    'Epidermal melanin patch',
    'Boxcar / Ice-pick scars',
    'Diffuse scalp thinning',
    'Mild barrier dehydration',
  ],
  adviceChips: [
    'বাইরে বের হওয়ার ২০ মিনিট আগে সানস্ক্রিন SPF 50+ ব্যবহার করুন (প্রতি ৩ ঘণ্টা পর পর)',
    'দৈনিক কমপক্ষে ২.৫–৩ লিটার বিশুদ্ধ পানি পান করুন',
    'লেজার/পিলের পর ৪৮ ঘণ্টা সরাসরি রোদ, গরম ভাপ ও চুলার তাপ এড়িয়ে চলুন',
    'মুখ ঘষে মুছবেন না; নরম তোয়ালে দিয়ে হালকাভাবে মুছুন',
    'অতিরিক্ত চিনি, দুধের মিষ্টি ও ভাজাপোড়া খাবার এড়িয়ে চলুন',
    'চিকিৎসকের পরামর্শ ছাড়া কোনো স্টেরয়েড বা ফার্মেসি ক্রিম ব্যবহার করবেন না',
    'Reapply broad-spectrum SPF 50+ every 3 hours during daytime',
    'Minimum 7–8 hours restful sleep nightly for dermal repair',
  ],
};
