import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, MapPin, Search, X } from 'lucide-react';
import {
  BD_DISTRICTS,
  DEFAULT_BD_DISTRICT,
  getAreaGroupsForDistrict,
  type LocationOptionGroup,
} from '../../data/bdLocations.ts';

interface SearchableLocationDropdownProps {
  label: string;
  value: string;
  placeholder: string;
  searchPlaceholder: string;
  groups: LocationOptionGroup[];
  onChange: (value: string) => void;
  allowClear?: boolean;
  disabled?: boolean;
  compact?: boolean;
  required?: boolean;
}

const SearchableLocationDropdown: React.FC<SearchableLocationDropdownProps> = ({
  label,
  value,
  placeholder,
  searchPlaceholder,
  groups,
  onChange,
  allowClear = false,
  disabled = false,
  compact = false,
  required = false,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setTimeout(() => searchInputRef.current?.focus(), 0);
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setQuery('');
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return groups;
    return groups
      .map((group) => ({
        label: group.label,
        options: group.options.filter((opt) => opt.toLowerCase().includes(q)),
      }))
      .filter((group) => group.options.length > 0);
  }, [groups, query]);

  const totalMatches = useMemo(
    () => filteredGroups.reduce((sum, g) => sum + g.options.length, 0),
    [filteredGroups]
  );

  const handleSelect = (opt: string) => {
    onChange(opt);
    setIsOpen(false);
    setQuery('');
  };

  return (
    <div ref={containerRef} className="relative">
      <label
        className={`block mb-1 ${
          compact ? 'font-bold text-slate-700 text-xs' : 'font-semibold text-slate-700 text-xs'
        }`}
      >
        {label}
        {required && <span className="text-rose-500 ml-0.5">*</span>}
      </label>

      <div className="relative flex items-center">
        <button
          type="button"
          disabled={disabled}
          onClick={() => setIsOpen((prev) => !prev)}
          className={`w-full flex items-center justify-between gap-2 text-left transition-colors cursor-pointer disabled:opacity-50 ${
            compact
              ? 'px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs hover:border-slate-300 focus:bg-white focus:outline-none focus:border-[#0DA54F]'
              : 'px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0DA54F]/20 focus:border-[#0DA54F]'
          } ${isOpen ? 'border-[#0DA54F] ring-2 ring-[#0DA54F]/15 bg-white' : ''}`}
        >
          <span className={`truncate ${value ? 'text-slate-900 font-medium' : 'text-slate-400'}`}>
            {value || placeholder}
          </span>
          <span className="flex items-center gap-1 shrink-0">
            {allowClear && value && (
              <span
                role="button"
                tabIndex={0}
                aria-label={`Clear ${label}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onChange('');
                  setQuery('');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.stopPropagation();
                    e.preventDefault();
                    onChange('');
                    setQuery('');
                  }
                }}
                className="p-0.5 rounded hover:bg-slate-200/70 text-slate-400 hover:text-slate-700"
              >
                <X className="w-3.5 h-3.5" />
              </span>
            )}
            <ChevronDown
              className={`w-3.5 h-3.5 text-slate-400 transition-transform ${isOpen ? 'rotate-180' : ''}`}
            />
          </span>
        </button>
      </div>

      {isOpen && (
        <div className="absolute left-0 right-0 z-50 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
          <div className="p-2 border-b border-slate-100 bg-slate-50/80">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchPlaceholder}
                className="w-full pl-8 pr-7 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#0DA54F]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  aria-label="Clear search"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          <div className="max-h-56 overflow-y-auto py-1">
            {totalMatches === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-slate-400">
                No matching location found.
              </div>
            ) : (
              filteredGroups.map((group) => (
                <div key={group.label}>
                  {group.label && (filteredGroups.length > 1 || group.label !== 'Districts') && (
                    <div className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 bg-slate-50/90 sticky top-0 border-y border-slate-100/80">
                      {group.label}
                    </div>
                  )}
                  {group.options.map((opt) => {
                    const selected = value.toLowerCase() === opt.toLowerCase();
                    return (
                      <button
                        key={`${group.label}-${opt}`}
                        type="button"
                        onClick={() => handleSelect(opt)}
                        className={`w-full px-3 py-1.5 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          selected
                            ? 'bg-emerald-50 text-[#0DA54F] font-semibold'
                            : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <span className="truncate">{opt}</span>
                        {selected && <Check className="w-3.5 h-3.5 text-[#0DA54F] shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};

interface BangladeshAddressFieldsProps {
  district: string;
  area: string;
  street: string;
  onDistrictChange: (district: string) => void;
  onAreaChange: (area: string) => void;
  onStreetChange: (street: string) => void;
  compact?: boolean;
  showHeader?: boolean;
}

export const BangladeshAddressFields: React.FC<BangladeshAddressFieldsProps> = ({
  district,
  area,
  street,
  onDistrictChange,
  onAreaChange,
  onStreetChange,
  compact = false,
  showHeader = true,
}) => {
  const effectiveDistrict = district || DEFAULT_BD_DISTRICT;
  const isDhaka = effectiveDistrict.toLowerCase() === 'dhaka';

  const districtGroups = useMemo<LocationOptionGroup[]>(
    () => [{ label: 'Districts', options: BD_DISTRICTS }],
    []
  );

  const areaGroups = useMemo<LocationOptionGroup[]>(
    () => getAreaGroupsForDistrict(effectiveDistrict),
    [effectiveDistrict]
  );

  const handleDistrictSelect = (nextDistrict: string) => {
    if (nextDistrict === effectiveDistrict) return;
    onDistrictChange(nextDistrict);
    onAreaChange('');
  };

  return (
    <div className={compact ? 'space-y-2' : 'space-y-2.5'}>
      {showHeader && (
        <div className="flex items-center gap-1.5 font-semibold text-slate-700 text-xs">
          <MapPin className="w-3.5 h-3.5 text-[#0DA54F]" />
          <span>Address</span>
        </div>
      )}

      <div className={`grid grid-cols-1 sm:grid-cols-2 ${compact ? 'gap-2' : 'gap-3'}`}>
        <SearchableLocationDropdown
          label="District"
          value={effectiveDistrict}
          placeholder="Select District"
          searchPlaceholder="Search district..."
          groups={districtGroups}
          onChange={handleDistrictSelect}
          compact={compact}
        />

        <SearchableLocationDropdown
          label={isDhaka ? 'Upazila / Dhaka City Area' : 'Upazila'}
          value={area}
          placeholder={isDhaka ? 'Search area or upazila...' : 'Select upazila...'}
          searchPlaceholder={isDhaka ? 'Search Dhanmondi, Gulshan, Savar...' : 'Search upazila...'}
          groups={areaGroups}
          onChange={onAreaChange}
          allowClear
          compact={compact}
        />
      </div>

      <div>
        <label className="block font-medium text-slate-600 text-[11px] mb-1">
          House / Road / Sector (Optional)
        </label>
        <input
          type="text"
          value={street}
          onChange={(e) => onStreetChange(e.target.value)}
          placeholder={
            isDhaka
              ? 'e.g. House 12, Road 9/A'
              : 'e.g. Village / Ward / Road / House No.'
          }
          className={
            compact
              ? 'w-full p-2 bg-slate-50 border border-slate-200 rounded-lg text-xs focus:bg-white focus:outline-none focus:border-[#0DA54F]'
              : 'w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-[#0DA54F]/20 focus:border-[#0DA54F]'
          }
        />
      </div>
    </div>
  );
};
