import type { ProductCatalogOptions, ProductOptionItem } from '../types/index.ts';

export const DEFAULT_PRODUCT_CATALOG_OPTIONS: ProductCatalogOptions = {
  categories: [
    'Serums & Peels',
    'Laser Consumables',
    'Injectables',
    'Post-Care Creams',
    'Disposables',
  ],
  classifications: [
    { value: 'retail', label: 'Retail Skincare (কাউন্টারে বিক্রয়)' },
    { value: 'consumable', label: 'Clinic Backbar Consumable (রুমের ট্রিটমেন্টে খরচ)' },
    { value: 'dual_use', label: 'Dual-Use (ট্রিটমেন্ট ও বিক্রয় উভয় কাজে)' },
  ],
  units: [
    { value: 'bottles', label: 'Bottles (বোতল)' },
    { value: 'tubes', label: 'Tubes (টিউব)' },
    { value: 'vials', label: 'Vials / Ampoules (ভায়াল)' },
    { value: 'boxes', label: 'Boxes (বক্স)' },
    { value: 'pieces', label: 'Pieces (পিস)' },
  ],
};

function sanitizeStringList(raw: unknown, fallback: string[]): string[] {
  if (!Array.isArray(raw)) return [...fallback];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const clean = typeof item === 'string' ? item.trim() : '';
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

function sanitizeOptionItems(raw: unknown, fallback: ProductOptionItem[]): ProductOptionItem[] {
  if (!Array.isArray(raw)) return fallback.map((it) => ({ ...it }));
  const seen = new Set<string>();
  const out: ProductOptionItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<ProductOptionItem>;
    const value = typeof obj.value === 'string' ? obj.value.trim() : '';
    const label = typeof obj.label === 'string' ? obj.label.trim() : '';
    if (!value || !label) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ value, label });
  }
  return out;
}

export function normalizeProductCatalogOptions(raw: unknown): ProductCatalogOptions {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Partial<ProductCatalogOptions>;
  return {
    categories: sanitizeStringList(input.categories, DEFAULT_PRODUCT_CATALOG_OPTIONS.categories),
    classifications: sanitizeOptionItems(
      input.classifications,
      DEFAULT_PRODUCT_CATALOG_OPTIONS.classifications
    ),
    units: sanitizeOptionItems(input.units, DEFAULT_PRODUCT_CATALOG_OPTIONS.units),
    updatedAt: typeof input.updatedAt === 'string' ? input.updatedAt : undefined,
    updatedBy: typeof input.updatedBy === 'string' ? input.updatedBy : undefined,
  };
}
