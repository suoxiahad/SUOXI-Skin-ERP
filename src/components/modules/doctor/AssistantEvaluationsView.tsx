import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  Plus,
  Search,
  AlertTriangle,
  CheckCircle2,
  Printer,
  X,
  BarChart3,
  ClipboardList,
  ShieldAlert,
  Lock,
} from 'lucide-react';
import { api } from '../../../api/client.ts';
import { useApp } from '../../../context/AppContext.tsx';
import type {
  AssistantEvaluation,
  AssistantEvaluationSummaryItem,
} from '../../../types/index.ts';
import {
  CRITICAL_INCIDENT_CATEGORIES,
  EVALUATION_CRITERIA,
  getEvaluationGradeInfo,
} from '../../../constants/assistantEvaluationCriteria.ts';
import {
  canCreateAssistantEvaluation,
  canManageAssistantEvaluations,
  canViewAllAssistantEvaluations,
} from '../../../utils/rbac.ts';
import { formatDateDhaka } from '../../../utils/format.ts';
import { TableSkeleton } from '../../common/Skeleton.tsx';
import { EmptyState } from '../../common/EmptyState.tsx';
import { AssistantEvaluationDrawer } from './AssistantEvaluationDrawer.tsx';

type ActiveTab = 'log' | 'performance' | 'incidents';

export const AssistantEvaluationsView: React.FC = () => {
  const { currentUser, branches, activeBranchId, addToast } = useApp();

  const allowCreate = canCreateAssistantEvaluation(currentUser);
  const allowManageIncidents = canManageAssistantEvaluations(currentUser);
  const allowViewAll = canViewAllAssistantEvaluations(currentUser);

  const [activeTab, setActiveTab] = useState<ActiveTab>('log');
  const [evaluations, setEvaluations] = useState<AssistantEvaluation[]>([]);
  const [summaries, setSummaries] = useState<AssistantEvaluationSummaryItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [branchFilter, setBranchFilter] = useState<string>(activeBranchId || 'all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [onlyCritical, setOnlyCritical] = useState(false);

  // Drawers & Modals
  const [isEvaluateDrawerOpen, setIsEvaluateDrawerOpen] = useState(false);
  const [selectedEvaluation, setSelectedEvaluation] = useState<AssistantEvaluation | null>(null);
  const [selectedSummary, setSelectedSummary] = useState<AssistantEvaluationSummaryItem | null>(null);

  // Incident resolution form
  const [resolutionNote, setResolutionNote] = useState('');
  const [isResolvingIncident, setIsResolvingIncident] = useState(false);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    try {
      const effectiveBranch = allowViewAll ? branchFilter : undefined;
      const [listRes, summaryRes] = await Promise.all([
        api.assistantEvaluations.list({
          branchId: effectiveBranch,
          fromDate: fromDate || undefined,
          toDate: toDate || undefined,
          onlyCritical: onlyCritical || undefined,
          search: searchQuery.trim() || undefined,
        }),
        api.assistantEvaluations.summary({
          branchId: effectiveBranch,
          fromDate: fromDate || undefined,
          toDate: toDate || undefined,
        }),
      ]);
      setEvaluations(listRes);
      setSummaries(summaryRes);
    } catch (err) {
      addToast({
        type: 'error',
        title: 'মূল্যায়ন ডেটা লোড ব্যর্থ',
        description: (err as Error).message,
      });
    } finally {
      setIsLoading(false);
    }
  }, [allowViewAll, branchFilter, fromDate, toDate, onlyCritical, searchQuery, addToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const kpis = useMemo(() => {
    const totalCount = evaluations.length;
    const avgPct =
      totalCount > 0
        ? Number(
            (evaluations.reduce((s, e) => s + e.percentageScore, 0) / totalCount).toFixed(1)
          )
        : 0;
    const openIncidents = evaluations.filter(
      (e) => e.hasCriticalIncident && e.incidentStatus !== 'resolved'
    ).length;
    const assistantCount = summaries.length;
    return { totalCount, avgPct, openIncidents, assistantCount };
  }, [evaluations, summaries]);

  const incidentEvaluations = useMemo(
    () => evaluations.filter((e) => e.hasCriticalIncident),
    [evaluations]
  );

  const handleResolveIncident = async (status: 'acknowledged' | 'resolved') => {
    if (!selectedEvaluation) return;
    setIsResolvingIncident(true);
    try {
      const updated = await api.assistantEvaluations.resolveIncident(selectedEvaluation.id, {
        status,
        resolutionNote: resolutionNote.trim() || undefined,
      });
      setEvaluations((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
      setSelectedEvaluation(updated);
      setResolutionNote('');
      addToast({
        type: 'success',
        title: status === 'resolved' ? 'ঘটনা সমাধান হিসেবে চিহ্নিত হয়েছে' : 'ঘটনা গ্রহণ করা হয়েছে',
      });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'আপডেট ব্যর্থ হয়েছে',
        description: (err as Error).message,
      });
    } finally {
      setIsResolvingIncident(false);
    }
  };

  const handlePrintSheet = () => {
    window.print();
  };

  return (
    <div className="space-y-5">
      {/* HEADER */}
      <div className="no-print flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight font-bengali">
            অ্যাসিস্ট্যান্ট মূল্যায়ন ও পারফরম্যান্স
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {allowViewAll
              ? 'ট্রিটমেন্ট পরবর্তী ১৫টি ক্লিনিক্যাল মানদণ্ডের মূল্যায়ন, বিশ্লেষণ ও গুরুতর ঘটনা রিপোর্ট'
              : 'আপনার নিজস্ব মূল্যায়ন স্কোর ও উন্নতির পরামর্শ'}
          </p>
        </div>

        {allowCreate && (
          <button
            type="button"
            onClick={() => setIsEvaluateDrawerOpen(true)}
            className="px-4 py-2 rounded-lg bg-[#0DA54F] hover:bg-[#0a8740] text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span className="font-bengali">নতুন মূল্যায়ন দিন</span>
          </button>
        )}
      </div>

      {/* 4-COLUMN KPI STRIP */}
      <div className="no-print grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500 font-bengali">মোট মূল্যায়ন</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
            {kpis.totalCount}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">সঞ্চিত ট্রিটমেন্ট রিভিউ</div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500 font-bengali">গড় পারফরম্যান্স স্কোর</div>
          <div className="mt-1 text-2xl font-bold text-[#0DA54F] tabular-nums">
            {kpis.avgPct}%
          </div>
          <div className="mt-1 text-[11px] text-slate-500">১০০ নম্বরের মানদণ্ডে</div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500 font-bengali">ওপেন গুরুতর রিপোর্ট</div>
          <div
            className={`mt-1 text-2xl font-bold tabular-nums ${
              kpis.openIncidents > 0 ? 'text-rose-600' : 'text-slate-900'
            }`}
          >
            {kpis.openIncidents}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">অ্যাডমিন রিভিউ অপেক্ষমাণ</div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500 font-bengali">মূল্যায়িত অ্যাসিস্ট্যান্ট</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
            {kpis.assistantCount}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">সক্রিয় ক্লিনিক্যাল সহায়ক</div>
        </div>
      </div>

      {/* TABS & FILTERS BAR */}
      <div className="no-print bg-white rounded-xl border border-slate-200 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveTab('log')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'log'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5" />
              <span className="font-bengali">মূল্যায়ন তালিকা ({evaluations.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('performance')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'performance'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span className="font-bengali">পারফরম্যান্স বিশ্লেষণ ({summaries.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('incidents')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'incidents'
                  ? 'bg-white text-rose-700 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span className="font-bengali">গুরুতর ঘটনা ({incidentEvaluations.length})</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="অ্যাসিস্ট্যান্ট, পেশেন্ট, বা কোড..."
                className="h-9 w-56 pl-8 pr-3 rounded-lg border border-slate-200 text-xs focus:border-[#0DA54F] outline-none"
              />
            </div>

            {allowViewAll && (
              <select
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 bg-white outline-none focus:border-[#0DA54F]"
              >
                <option value="all">সকল ব্রাঞ্চ</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}

            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="h-9 px-2.5 rounded-lg border border-slate-200 text-xs text-slate-700 tabular-nums"
              aria-label="From date"
            />
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="h-9 px-2.5 rounded-lg border border-slate-200 text-xs text-slate-700 tabular-nums"
              aria-label="To date"
            />

            {activeTab === 'log' && (
              <label className="flex items-center gap-1.5 px-2.5 h-9 rounded-lg border border-slate-200 text-xs text-slate-700 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={onlyCritical}
                  onChange={(e) => setOnlyCritical(e.target.checked)}
                  className="accent-rose-600"
                />
                <span className="font-bengali">শুধু গুরুতর ঘটনা</span>
              </label>
            )}
          </div>
        </div>

        {/* TAB CONTENT */}
        {isLoading ? (
          <TableSkeleton rows={5} />
        ) : activeTab === 'log' ? (
          evaluations.length === 0 ? (
            <EmptyState
              icon={CheckSquare}
              title="কোনো মূল্যায়ন পাওয়া যায়নি"
              description="ডাক্তার ট্রিটমেন্ট শেষ করার পর অ্যাসিস্ট্যান্টকে মূল্যায়ন করলে তা এখানে দেখাবে।"
              actionLabel={allowCreate ? 'প্রথম মূল্যায়ন দিন' : undefined}
              onAction={allowCreate ? () => setIsEvaluateDrawerOpen(true) : undefined}
            />
          ) : (
            <div className="overflow-x-auto border-t border-slate-100 pt-2">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                    <th className="py-2.5 px-3">তারিখ ও কোড</th>
                    <th className="py-2.5 px-3">অ্যাসিস্ট্যান্ট</th>
                    <th className="py-2.5 px-3">ডাক্তার</th>
                    <th className="py-2.5 px-3">পেশেন্ট ও ট্রিটমেন্ট</th>
                    <th className="py-2.5 px-3 text-right">প্রাপ্ত নম্বর</th>
                    <th className="py-2.5 px-3">গ্রেড ও রিপোর্ট</th>
                    <th className="py-2.5 px-3 text-right">বিস্তারিত</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {evaluations.map((ev) => {
                    const grade = getEvaluationGradeInfo(ev.percentageScore);
                    return (
                      <tr
                        key={ev.id}
                        onClick={() => setSelectedEvaluation(ev)}
                        className="hover:bg-slate-50/80 transition-colors cursor-pointer"
                      >
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="font-medium text-slate-900 tabular-nums">
                            {formatDateDhaka(ev.evaluationDate)}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                            {ev.evaluationCode}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-semibold text-slate-900">
                            {ev.assistantNameBn || ev.assistantName}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {ev.assistantDesignation || ev.branchName}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-slate-700">
                          {ev.doctorNameBn || ev.doctorName}
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-medium text-slate-900">
                            {ev.patientName}{' '}
                            {ev.patientCode && (
                              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                                ({ev.patientCode})
                              </span>
                            )}
                          </div>
                          {ev.treatmentName && (
                            <div className="text-[11px] text-slate-500 truncate max-w-[220px]">
                              {ev.treatmentName}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <div className="font-bold text-slate-900 tabular-nums">
                            {ev.totalObtained} / {ev.applicableMax}
                          </div>
                          <div className={`text-[11px] font-semibold tabular-nums ${grade.textColor}`}>
                            {ev.percentageScore}%
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className={`text-xs font-semibold ${grade.textColor}`}>
                            {grade.labelEn}
                          </div>
                          {ev.hasCriticalIncident && (
                            <div className="text-[11px] font-semibold text-rose-600 flex items-center gap-1 mt-0.5">
                              <AlertTriangle className="w-3 h-3" />
                              <span>
                                Incident ({ev.incidentStatus || 'open'})
                              </span>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedEvaluation(ev);
                            }}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:border-[#0DA54F] text-[11px] font-semibold text-slate-700 cursor-pointer"
                          >
                            দেখুন / প্রিন্ট
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : activeTab === 'performance' ? (
          summaries.length === 0 ? (
            <EmptyState
              icon={BarChart3}
              title="পারফরম্যান্স বিশ্লেষণের ডেটা নেই"
              description="মূল্যায়ন জমা হলে এখানে অ্যাসিস্ট্যান্টদের গড় স্কোর ও ১৫টি বিষয়ের বিশ্লেষণ দেখাবে।"
            />
          ) : (
            <div className="overflow-x-auto border-t border-slate-100 pt-2">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                    <th className="py-2.5 px-3">অ্যাসিস্ট্যান্ট</th>
                    <th className="py-2.5 px-3">ব্রাঞ্চ</th>
                    <th className="py-2.5 px-3 text-right">মোট মূল্যায়ন</th>
                    <th className="py-2.5 px-3 text-right">গড় নম্বর</th>
                    <th className="py-2.5 px-3 w-56">পারফরম্যান্স %</th>
                    <th className="py-2.5 px-3 text-right">গুরুতর ঘটনা</th>
                    <th className="py-2.5 px-3 text-right">১৫ পয়েন্ট বিশ্লেষণ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {summaries.map((item) => {
                    const grade = getEvaluationGradeInfo(item.avgPercentage);
                    return (
                      <tr
                        key={item.assistantId}
                        onClick={() => setSelectedSummary(item)}
                        className="hover:bg-slate-50/80 transition-colors cursor-pointer"
                      >
                        <td className="py-3 px-3">
                          <div className="font-bold text-slate-900">
                            {item.assistantNameBn || item.assistantName}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {item.assistantDesignation || 'Therapist / Assistant'}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-slate-700">{item.branchName}</td>
                        <td className="py-3 px-3 text-right font-semibold tabular-nums">
                          {item.totalEvaluations}
                        </td>
                        <td className="py-3 px-3 text-right font-semibold tabular-nums">
                          {item.avgTotalObtained} / 100
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-2">
                            <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full ${grade.barColor}`}
                                style={{ width: `${Math.min(100, item.avgPercentage)}%` }}
                              />
                            </div>
                            <span className={`font-bold tabular-nums w-12 text-right ${grade.textColor}`}>
                              {item.avgPercentage}%
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums">
                          <span
                            className={`font-semibold ${
                              item.criticalIncidentCount > 0 ? 'text-rose-600' : 'text-slate-500'
                            }`}
                          >
                            {item.criticalIncidentCount}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedSummary(item);
                            }}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:border-[#0DA54F] text-[11px] font-semibold text-slate-700 cursor-pointer"
                          >
                            বিস্তারিত
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : incidentEvaluations.length === 0 ? (
          <EmptyState
            icon={CheckCircle2}
            title="কোনো গুরুতর ঘটনা রিপোর্ট করা হয়নি"
            description="সব প্রসিডিউর নিরাপদ ও প্রোটোকল অনুযায়ী সম্পন্ন হয়েছে।"
          />
        ) : (
          <div className="divide-y divide-slate-100 border-t border-slate-100">
            {incidentEvaluations.map((ev) => {
              const catLabel =
                CRITICAL_INCIDENT_CATEGORIES.find((c) => c.value === ev.incidentCategory)
                  ?.labelBn || 'গুরুতর ঘটনা';
              return (
                <div
                  key={ev.id}
                  onClick={() => setSelectedEvaluation(ev)}
                  className="py-3.5 px-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-rose-50/30 cursor-pointer"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-bold text-rose-700 flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>{catLabel}</span>
                      </span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className="font-semibold text-slate-900">
                        {ev.assistantNameBn || ev.assistantName}
                      </span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className="text-slate-500 tabular-nums">
                        {formatDateDhaka(ev.evaluationDate)} ({ev.evaluationCode})
                      </span>
                    </div>
                    <p className="text-xs text-slate-700 font-bengali">
                      {ev.criticalIncidentReport}
                    </p>
                    <div className="text-[11px] text-slate-500">
                      রিপোর্টকারী: {ev.doctorName} · পেশেন্ট: {ev.patientName} · স্ট্যাটাস:{' '}
                      <strong
                        className={
                          ev.incidentStatus === 'resolved'
                            ? 'text-[#0a8740]'
                            : 'text-rose-700'
                        }
                      >
                        {ev.incidentStatus === 'resolved'
                          ? 'সমাধান হয়েছে'
                          : ev.incidentStatus === 'acknowledged'
                          ? 'গৃহীত (In Review)'
                          : 'অপেক্ষমাণ (Open)'}
                      </strong>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedEvaluation(ev);
                    }}
                    className="px-3 py-1.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-xs font-semibold text-rose-700 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    রিভিউ / সমাধান করুন
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* EVALUATION DETAIL & A4 PRINTABLE MODAL */}
      {selectedEvaluation && (
        <div
          className="print-modal-root fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="print-page w-full max-w-3xl max-h-[92vh] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden animate-suoxi-pop">
            <div className="no-print px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 font-bengali">
                  মূল্যায়ন বিবরণী · {selectedEvaluation.evaluationCode}
                </h3>
                <p className="text-[11px] text-slate-500 flex items-center gap-1.5 mt-0.5">
                  {selectedEvaluation.isLocked && <Lock className="w-3 h-3" />}
                  <span>
                    {selectedEvaluation.isLocked
                      ? '২৪ ঘণ্টা অতিক্রান্ত হওয়ায় স্কোরটি লক করা হয়েছে'
                      : 'মূল্যায়ন সংরক্ষিত'}
                  </span>
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handlePrintSheet}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>প্রিন্ট / PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedEvaluation(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {/* Printable Official Bengali Header */}
              <div className="border-b border-slate-200 pb-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900 font-bengali">
                      অ্যাসিস্ট্যান্ট মূল্যায়ন
                    </h2>
                    <p className="text-xs text-slate-500">
                      SUOXI Skin Care &amp; Aesthetic Center · {selectedEvaluation.branchName}
                    </p>
                  </div>
                  <div className="text-right text-xs tabular-nums text-slate-600">
                    <div>কোড: {selectedEvaluation.evaluationCode}</div>
                    <div>তারিখ: {formatDateDhaka(selectedEvaluation.evaluationDate)}</div>
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-700 font-bengali bg-slate-50 rounded-lg p-3 border border-slate-200/80">
                  <div>
                    <span className="text-slate-500">ডাক্তারের নাম:</span>{' '}
                    <strong>{selectedEvaluation.doctorNameBn || selectedEvaluation.doctorName}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">অ্যাসিস্টান্টের নাম:</span>{' '}
                    <strong>
                      {selectedEvaluation.assistantNameBn || selectedEvaluation.assistantName}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500">পেশেন্টের নাম:</span>{' '}
                    <strong>{selectedEvaluation.patientName}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">পেশেন্ট আইডি:</span>{' '}
                    <strong className="font-mono tabular-nums">
                      {selectedEvaluation.patientCode || selectedEvaluation.patientId}
                    </strong>
                  </div>
                  {selectedEvaluation.treatmentName && (
                    <div className="sm:col-span-2">
                      <span className="text-slate-500">ট্রিটমেন্ট / প্রসিডিউর:</span>{' '}
                      <strong>{selectedEvaluation.treatmentName}</strong>
                    </div>
                  )}
                </div>
              </div>

              {/* 15 Criteria Breakdown Table */}
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b-2 border-slate-200 text-slate-600 font-bengali">
                    <th className="py-2 px-2 w-10">ক্রম</th>
                    <th className="py-2 px-2">মূল্যায়নের বিষয়</th>
                    <th className="py-2 px-2 text-right w-24">পূর্ণমান</th>
                    <th className="py-2 px-2 text-right w-28">প্রাপ্ত নম্বর</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {EVALUATION_CRITERIA.map((c) => {
                    const val = selectedEvaluation.scores[c.key];
                    const isNA = val === null || val === undefined;
                    return (
                      <tr key={c.key}>
                        <td className="py-2 px-2 font-mono text-slate-400 tabular-nums">
                          {c.order}
                        </td>
                        <td className="py-2 px-2 font-medium text-slate-900 font-bengali">
                          {c.labelBn}
                        </td>
                        <td className="py-2 px-2 text-right text-slate-500 tabular-nums">
                          {c.maxMarks}
                        </td>
                        <td className="py-2 px-2 text-right font-bold text-slate-900 tabular-nums">
                          {isNA ? 'N/A' : val}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-300 bg-slate-50 font-bold text-slate-900 font-bengali">
                    <td colSpan={2} className="py-2.5 px-2">
                      মোট পূর্ণমান {selectedEvaluation.applicableMax} · প্রাপ্ত নম্বর /{' '}
                      {selectedEvaluation.applicableMax}
                    </td>
                    <td className="py-2.5 px-2 text-right tabular-nums">
                      {selectedEvaluation.applicableMax}
                    </td>
                    <td className="py-2.5 px-2 text-right tabular-nums text-[#0a8740]">
                      {selectedEvaluation.totalObtained} ({selectedEvaluation.percentageScore}%)
                    </td>
                  </tr>
                </tfoot>
              </table>

              {/* Comments & Critical Incident */}
              <div className="space-y-3 text-xs font-bengali">
                <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                  <div className="font-bold text-slate-800 mb-1">মন্তব্য / উন্নতির পরামর্শ</div>
                  <p className="text-slate-700">
                    {selectedEvaluation.comments || 'কোনো অতিরিক্ত মন্তব্য নেই।'}
                  </p>
                </div>

                {selectedEvaluation.hasCriticalIncident && (
                  <div className="p-3.5 rounded-lg border border-rose-200 bg-rose-50/70 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-rose-800 flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4" />
                        <span>গুরুতর ঘটনা / রিপোর্ট</span>
                      </span>
                      <span className="text-[11px] font-semibold text-rose-700">
                        Status: {selectedEvaluation.incidentStatus || 'open'}
                      </span>
                    </div>
                    <p className="text-rose-950">{selectedEvaluation.criticalIncidentReport}</p>

                    {selectedEvaluation.incidentResolutionNote && (
                      <div className="pt-2 border-t border-rose-200 text-[11px] text-rose-900">
                        <strong>সমাধান নোট:</strong> {selectedEvaluation.incidentResolutionNote} (
                        {selectedEvaluation.incidentResolvedByName})
                      </div>
                    )}

                    {allowManageIncidents && selectedEvaluation.incidentStatus !== 'resolved' && (
                      <div className="no-print pt-2 border-t border-rose-200 space-y-2">
                        <input
                          type="text"
                          value={resolutionNote}
                          onChange={(e) => setResolutionNote(e.target.value)}
                          placeholder="অ্যাডমিন / ম্যানেজারের পদক্ষেপ বা সমাধানের নোট লিখুন..."
                          className="w-full h-9 px-3 rounded-lg border border-rose-200 bg-white text-xs outline-none focus:border-rose-500"
                        />
                        <div className="flex items-center gap-2">
                          {selectedEvaluation.incidentStatus !== 'acknowledged' && (
                            <button
                              type="button"
                              disabled={isResolvingIncident}
                              onClick={() => handleResolveIncident('acknowledged')}
                              className="px-3 py-1.5 rounded-lg border border-rose-300 bg-white hover:bg-rose-100 text-xs font-semibold text-rose-800 cursor-pointer"
                            >
                              Acknowledge
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isResolvingIncident}
                            onClick={() => handleResolveIncident('resolved')}
                            className="px-3 py-1.5 rounded-lg bg-[#0DA54F] hover:bg-[#0a8740] text-white text-xs font-semibold cursor-pointer"
                          >
                            Resolve হিসেবে চিহ্নিত করুন
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 15-CRITERIA ASSISTANT BREAKDOWN DRAWER */}
      {selectedSummary && (
        <div
          className="no-print fixed inset-0 z-50 flex justify-end bg-slate-900/45 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="flex-1" onClick={() => setSelectedSummary(null)} aria-hidden="true" />
          <div className="w-full max-w-xl h-full bg-white border-l border-slate-200 shadow-2xl flex flex-col animate-suoxi-drawer">
            <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {selectedSummary.assistantNameBn || selectedSummary.assistantName}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {selectedSummary.assistantDesignation || 'Therapist / Assistant'} ·{' '}
                  {selectedSummary.branchName} · মোট {selectedSummary.totalEvaluations}টি মূল্যায়ন (গড়{' '}
                  {selectedSummary.avgPercentage}%)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSummary(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-3">
              {EVALUATION_CRITERIA.map((c) => {
                const avgVal = selectedSummary.criterionAverages[c.key];
                const pct =
                  avgVal !== null && avgVal !== undefined
                    ? Math.round((avgVal / c.maxMarks) * 100)
                    : null;
                const barColor =
                  pct === null
                    ? 'bg-slate-200'
                    : pct >= 85
                    ? 'bg-[#0DA54F]'
                    : pct >= 70
                    ? 'bg-sky-600'
                    : 'bg-rose-600';

                return (
                  <div key={c.key} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-800 font-bengali">
                        {c.order}. {c.labelBn}
                      </span>
                      <span className="font-bold text-slate-900 tabular-nums">
                        {avgVal === null ? 'N/A' : `${avgVal} / ${c.maxMarks}`}
                      </span>
                    </div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${barColor}`}
                        style={{ width: `${pct ?? 0}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* NEW EVALUATION SLIDE-OVER DRAWER */}
      <AssistantEvaluationDrawer
        isOpen={isEvaluateDrawerOpen}
        onClose={() => setIsEvaluateDrawerOpen(false)}
        onSubmitted={() => void loadData()}
      />
    </div>
  );
};
