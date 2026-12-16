import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  RotateCcw,
  ShieldAlert,
  UserCheck,
  Search,
  Minus,
  Plus,
} from 'lucide-react';
import { api } from '../../../api/client.ts';
import { useApp } from '../../../context/AppContext.tsx';
import type {
  AssistantEvaluation,
  AssistantEvaluationScores,
  CriticalIncidentCategory,
  CriticalIncidentSeverity,
  EvaluationCriterionKey,
  Patient,
  User,
} from '../../../types/index.ts';
import {
  computeEvaluationTotals,
  CRITICAL_INCIDENT_CATEGORIES,
  EVALUATION_CRITERIA,
  EVALUATION_GROUPS,
  EVALUATION_QUICK_COMMENT_CHIPS,
  getEvaluationGradeInfo,
} from '../../../constants/assistantEvaluationCriteria.ts';
import { formatDateDhaka } from '../../../utils/format.ts';

export interface AssistantEvaluationDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  patient?: Patient | null;
  consultationId?: string;
  packageDeductionId?: string;
  treatmentName?: string;
  preselectedAssistantId?: string;
  preselectedAssistantName?: string;
  onSubmitted?: (evaluation: AssistantEvaluation) => void;
}

function buildFullMarksScores(): AssistantEvaluationScores {
  const next: AssistantEvaluationScores = {};
  for (const c of EVALUATION_CRITERIA) {
    next[c.key] = c.maxMarks;
  }
  return next;
}

export const AssistantEvaluationDrawer: React.FC<AssistantEvaluationDrawerProps> = ({
  isOpen,
  onClose,
  patient: initialPatient,
  consultationId,
  packageDeductionId,
  treatmentName: initialTreatmentName,
  preselectedAssistantId,
  preselectedAssistantName,
  onSubmitted,
}) => {
  const { currentUser, activeBranchId, branches, addToast } = useApp();

  const [assistants, setAssistants] = useState<User[]>([]);
  const [isLoadingAssistants, setIsLoadingAssistants] = useState(false);
  const [selectedAssistantId, setSelectedAssistantId] = useState<string>('');

  // Optional patient lookup when opened standalone without a preselected patient
  const [patientsList, setPatientsList] = useState<Patient[]>([]);
  const [patientSearchQuery, setPatientSearchQuery] = useState('');
  const [pickedPatient, setPickedPatient] = useState<Patient | null>(initialPatient || null);

  const [treatmentName, setTreatmentName] = useState(initialTreatmentName || '');
  const [evaluationDate, setEvaluationDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [scores, setScores] = useState<AssistantEvaluationScores>(() => buildFullMarksScores());
  const [comments, setComments] = useState('');

  // Critical Incident Report (progressive disclosure)
  const [hasCriticalIncident, setHasCriticalIncident] = useState(false);
  const [incidentCategory, setIncidentCategory] = useState<CriticalIncidentCategory>('hygiene_breach');
  const [incidentSeverity, setIncidentSeverity] = useState<CriticalIncidentSeverity>('high');
  const [criticalIncidentReport, setCriticalIncidentReport] = useState('');
  const [incidentEscalatedToAdmin, setIncidentEscalatedToAdmin] = useState(true);

  const [isSubmitting, setIsSubmitting] = useState(false);

  // Sync props when drawer opens
  useEffect(() => {
    if (!isOpen) return;
    setPickedPatient(initialPatient || null);
    setTreatmentName(initialTreatmentName || '');
    setEvaluationDate(new Date().toISOString().slice(0, 10));
    setScores(buildFullMarksScores());
    setComments('');
    setHasCriticalIncident(false);
    setIncidentCategory('hygiene_breach');
    setIncidentSeverity('high');
    setCriticalIncidentReport('');
    setIncidentEscalatedToAdmin(true);
    setPatientSearchQuery('');
  }, [isOpen, initialPatient, initialTreatmentName]);

  // Escape key closes drawer
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  // Load assistants (therapists) & patients (if needed)
  useEffect(() => {
    if (!isOpen) return;
    let active = true;

    const loadAssistants = async () => {
      setIsLoadingAssistants(true);
      try {
        const users = await api.users.list({ status: 'active', evaluationAssistant: true });
        if (!active) return;
        const list = users.filter(
          (u) => Boolean(u.isEvaluationAssistant) && u.role !== 'patient'
        );
        setAssistants(list);

        if (preselectedAssistantId && list.some((u) => u.id === preselectedAssistantId)) {
          setSelectedAssistantId(preselectedAssistantId);
        } else if (preselectedAssistantName) {
          const matched = list.find(
            (u) => u.name.toLowerCase() === preselectedAssistantName.toLowerCase()
          );
          if (matched) setSelectedAssistantId(matched.id);
        } else {
          const branchMatch = list.find((u) => u.branchId === (activeBranchId || currentUser?.branchId));
          setSelectedAssistantId(branchMatch?.id || list[0]?.id || '');
        }
      } catch {
        if (active) setAssistants([]);
      } finally {
        if (active) setIsLoadingAssistants(false);
      }
    };

    const loadPatientsIfNeeded = async () => {
      if (initialPatient) return;
      try {
        const list = await api.patients.list();
        if (active) setPatientsList(list);
      } catch {
        if (active) setPatientsList([]);
      }
    };

    void loadAssistants();
    void loadPatientsIfNeeded();

    return () => {
      active = false;
    };
  }, [isOpen, activeBranchId, currentUser?.branchId, currentUser?.id, initialPatient, preselectedAssistantId, preselectedAssistantName]);

  const sortedAssistants = useMemo(() => {
    const branchId = activeBranchId || currentUser?.branchId;
    return [...assistants].sort((a, b) => {
      const aMatch = a.branchId === branchId ? 0 : 1;
      const bMatch = b.branchId === branchId ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
      return a.name.localeCompare(b.name);
    });
  }, [assistants, activeBranchId, currentUser?.branchId]);

  const selectedAssistant = useMemo(
    () => assistants.find((a) => a.id === selectedAssistantId) || null,
    [assistants, selectedAssistantId]
  );

  const filteredPatients = useMemo(() => {
    const q = patientSearchQuery.trim().toLowerCase();
    if (!q) return patientsList.slice(0, 8);
    return patientsList
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.nameBn && p.nameBn.includes(q)) ||
          p.patientIdCode.toLowerCase().includes(q) ||
          p.phone.includes(q)
      )
      .slice(0, 8);
  }, [patientsList, patientSearchQuery]);

  const totals = useMemo(() => computeEvaluationTotals(scores), [scores]);
  const grade = useMemo(() => getEvaluationGradeInfo(totals.percentageScore), [totals.percentageScore]);

  if (!isOpen) return null;

  const activeBranch = branches.find((b) => b.id === (activeBranchId || currentUser?.branchId));

  const setCriterionScore = (key: EvaluationCriterionKey, value: number | null) => {
    setScores((prev) => ({ ...prev, [key]: value }));
  };

  const handleMarkAllFull = () => {
    setScores(buildFullMarksScores());
    addToast({
      type: 'info',
      title: 'সকল ক্ষেত্রে পূর্ণমান সেট করা হয়েছে',
      description: 'যে বিষয়গুলোতে নম্বর কমাতে চান শুধু সেগুলোতে ক্লিক করুন।',
    });
  };

  const handleResetScores = () => {
    const cleared: AssistantEvaluationScores = {};
    for (const c of EVALUATION_CRITERIA) {
      cleared[c.key] = 0;
    }
    setScores(cleared);
  };

  const handleAppendQuickComment = (chip: string) => {
    setComments((prev) => {
      const trimmed = prev.trim();
      if (trimmed.includes(chip)) return prev;
      return trimmed ? `${trimmed}। ${chip}` : chip;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAssistant) {
      addToast({
        type: 'warning',
        title: 'অ্যাসিস্ট্যান্ট নির্বাচন করুন',
        description: 'মূল্যায়ন সংরক্ষণ করতে অ্যাসিস্ট্যান্টের নাম সিলেক্ট করুন।',
      });
      return;
    }
    if (!pickedPatient) {
      addToast({
        type: 'warning',
        title: 'পেশেন্ট নির্বাচন করুন',
        description: 'কোন রোগীর ট্রিটমেন্টের জন্য মূল্যায়ন দিচ্ছেন তা নির্বাচন করুন।',
      });
      return;
    }
    if (totals.applicableMax === 0) {
      addToast({
        type: 'warning',
        title: 'অন্তত একটি বিষয়ে নম্বর দিন',
        description: 'সব বিষয় N/A রাখা যাবে না।',
      });
      return;
    }
    if (hasCriticalIncident && !criticalIncidentReport.trim()) {
      addToast({
        type: 'warning',
        title: 'গুরুতর ঘটনার বিবরণ আবশ্যক',
        description: 'অনুগ্রহ করে গুরুতর ঘটনা / রিপোর্টের বিস্তারিত লিখুন।',
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const created = await api.assistantEvaluations.create({
        branchId: selectedAssistant.branchId || activeBranch?.id || currentUser?.branchId,
        assistantId: selectedAssistant.id,
        assistantName: selectedAssistant.name,
        assistantNameBn: selectedAssistant.nameBn,
        assistantDesignation: selectedAssistant.designation,
        patientId: pickedPatient.id,
        patientCode: pickedPatient.patientIdCode,
        patientName: pickedPatient.name,
        consultationId,
        packageDeductionId,
        treatmentName: treatmentName.trim() || undefined,
        evaluationDate,
        scores,
        comments: comments.trim() || undefined,
        hasCriticalIncident,
        incidentCategory: hasCriticalIncident ? incidentCategory : undefined,
        incidentSeverity: hasCriticalIncident ? incidentSeverity : undefined,
        criticalIncidentReport: hasCriticalIncident ? criticalIncidentReport.trim() : undefined,
        incidentEscalatedToAdmin: hasCriticalIncident ? incidentEscalatedToAdmin : false,
      });

      addToast({
        type: 'success',
        title: `মূল্যায়ন সংরক্ষিত (${created.totalObtained}/${created.applicableMax})`,
        description: `${created.assistantNameBn || created.assistantName} — ${created.percentageScore}% (${created.evaluationCode})`,
      });
      onSubmitted?.(created);
      onClose();
    } catch (err) {
      addToast({
        type: 'error',
        title: 'মূল্যায়ন সংরক্ষণ ব্যর্থ হয়েছে',
        description: (err as Error).message,
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/45 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="assistant-eval-drawer-title"
    >
      <div className="flex-1" onClick={onClose} aria-hidden="true" />

      <form
        onSubmit={handleSubmit}
        className="w-full max-w-3xl h-full bg-white border-l border-slate-200 shadow-2xl flex flex-col animate-suoxi-drawer"
      >
        {/* TOP HEADER */}
        <header className="px-6 py-4 border-b border-slate-200 bg-white flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="assistant-eval-drawer-title"
              className="text-lg font-bold text-slate-900 tracking-tight font-bengali"
            >
              অ্যাসিস্ট্যান্ট মূল্যায়ন
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
              <span>ডাক্তার: <strong className="text-slate-800">{currentUser?.nameBn || currentUser?.name}</strong></span>
              <span aria-hidden="true">·</span>
              <span>
                পেশেন্ট:{' '}
                <strong className="text-slate-800">
                  {pickedPatient ? pickedPatient.name : 'নির্বাচিত নয়'}
                </strong>
              </span>
              {pickedPatient?.patientIdCode && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-slate-700">
                    আইডি: {pickedPatient.patientIdCode}
                  </span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">তারিখ: {formatDateDhaka(evaluationDate)}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
            aria-label="Close evaluation drawer"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        {/* SCROLLABLE BODY */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6 bg-[#F5F7FA]">
          {/* SECTION 1: METADATA & ASSISTANT PICKER */}
          <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1 font-bengali">
                  মূল্যায়নের তারিখ
                </label>
                <input
                  type="date"
                  value={evaluationDate}
                  onChange={(e) => setEvaluationDate(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs text-slate-800 tabular-nums focus:border-[#0DA54F] outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1 font-bengali">
                  প্রসিডিউর / ট্রিটমেন্ট (ঐচ্ছিক)
                </label>
                <input
                  type="text"
                  value={treatmentName}
                  onChange={(e) => setTreatmentName(e.target.value)}
                  placeholder="যেমন: HydraFacial MD, Carbon Laser..."
                  className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs text-slate-800 focus:border-[#0DA54F] outline-none"
                />
              </div>
            </div>

            {/* Patient picker if drawer opened without an active patient */}
            {!initialPatient && (
              <div className="pt-2 border-t border-slate-100 space-y-2">
                <label className="block text-xs font-semibold text-slate-700 font-bengali">
                  পেশেন্ট নির্বাচন করুন *
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={patientSearchQuery}
                    onChange={(e) => setPatientSearchQuery(e.target.value)}
                    placeholder="রোগীর নাম, মোবাইল বা SX আইডি লিখে খুঁজুন..."
                    className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-200 text-xs focus:border-[#0DA54F] outline-none"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-36 overflow-y-auto">
                  {filteredPatients.map((p) => {
                    const isSelected = pickedPatient?.id === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setPickedPatient(p)}
                        className={`text-left px-3 py-2 rounded-lg border text-xs transition-colors cursor-pointer ${
                          isSelected
                            ? 'border-[#0DA54F] bg-emerald-50/70 text-slate-900'
                            : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                        }`}
                      >
                        <div className="font-semibold truncate">{p.name}</div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums truncate">
                          {p.patientIdCode} · {p.phone}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Assistant selector */}
            <div className="pt-2 border-t border-slate-100">
              <div className="flex items-center justify-between gap-2 mb-2">
                <label className="text-xs font-semibold text-slate-700 font-bengali">
                  অ্যাসিস্ট্যান্ট / থেরাপিস্ট নির্বাচন করুন *
                </label>
                <span className="text-[11px] text-slate-500">
                  {activeBranch?.name || 'All Branches'}
                </span>
              </div>

              {isLoadingAssistants ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="h-14 rounded-lg bg-slate-100 animate-pulse" />
                  <div className="h-14 rounded-lg bg-slate-100 animate-pulse" />
                </div>
              ) : sortedAssistants.length === 0 ? (
                <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3 leading-relaxed">
                  মূল্যায়নের জন্য কোনো অ্যাসিস্ট্যান্ট সিলেক্ট করা নেই। অনুগ্রহ করে{' '}
                  <span className="font-semibold">User Management → Staff Directory</span> থেকে
                  কাঙ্ক্ষিত স্টাফদের <span className="font-semibold">মূল্যায়ন তালিকা / Eval Assistant</span>{' '}
                  সুইচ চালু করুন।
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {sortedAssistants.map((asst) => {
                    const isSelected = asst.id === selectedAssistantId;
                    const initials = asst.name
                      .split(' ')
                      .map((part) => part[0])
                      .join('')
                      .slice(0, 2)
                      .toUpperCase();
                    return (
                      <button
                        key={asst.id}
                        type="button"
                        onClick={() => setSelectedAssistantId(asst.id)}
                        className={`flex items-center gap-3 px-3 py-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                          isSelected
                            ? 'border-[#0DA54F] bg-emerald-50/70'
                            : 'border-slate-200 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div
                          className={`w-9 h-9 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 ${
                            isSelected
                              ? 'bg-[#0DA54F] text-white'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {initials}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-slate-900 truncate">
                            {asst.nameBn ? `${asst.nameBn} (${asst.name})` : asst.name}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate capitalize">
                            {asst.designation || asst.role.replace(/_/g, ' ')} · {asst.branchName}
                          </div>
                        </div>
                        {isSelected && <UserCheck className="w-4 h-4 text-[#0DA54F] shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {/* SECTION 2: ONE-TAP SHORTCUT TOOLBAR */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="text-xs text-slate-600 font-bengali">
              ডিফল্টভাবে সব বিষয়ে পূর্ণমান দেওয়া আছে — কেবল যেখানে ঘাটতি আছে সেখানে নম্বর পরিবর্তন করুন।
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleResetScores}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>০ সেট করুন</span>
              </button>
              <button
                type="button"
                onClick={handleMarkAllFull}
                className="px-3 py-1.5 rounded-lg bg-[#0DA54F] hover:bg-[#0a8740] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>সব পূর্ণমান (১০০%)</span>
              </button>
            </div>
          </div>

          {/* SECTION 3: 4 LOGICAL SCORING GROUPS (15 CRITERIA = 100 MARKS) */}
          <div className="space-y-4">
            {EVALUATION_GROUPS.map((group) => {
              const items = EVALUATION_CRITERIA.filter((c) => c.group === group.key);
              const groupStats = items.reduce(
                (acc, item) => {
                  const v = scores[item.key];
                  if (v !== null && v !== undefined) {
                    acc.obtained += v;
                    acc.max += item.maxMarks;
                  }
                  return acc;
                },
                { obtained: 0, max: 0 }
              );

              return (
                <section
                  key={group.key}
                  className="bg-white rounded-xl border border-slate-200 overflow-hidden"
                >
                  <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 font-bengali">
                        {group.titleBn}
                      </h3>
                      <p className="text-[11px] text-slate-500">{group.titleEn}</p>
                    </div>
                    <div className="text-xs font-semibold text-slate-700 tabular-nums whitespace-nowrap">
                      {groupStats.obtained} / {groupStats.max}
                    </div>
                  </div>

                  <div className="divide-y divide-slate-100">
                    {items.map((criterion) => {
                      const val = scores[criterion.key];
                      const isNA = val === null || val === undefined;
                      const presets =
                        criterion.maxMarks === 5
                          ? [1, 2, 3, 4, 5]
                          : [2, 4, 6, 8, 9, 10];

                      return (
                        <div
                          key={criterion.key}
                          className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-baseline gap-2">
                              <span className="text-xs font-mono text-slate-400 tabular-nums">
                                {String(criterion.order).padStart(2, '0')}.
                              </span>
                              <span className="text-xs sm:text-sm font-semibold text-slate-900 font-bengali">
                                {criterion.labelBn}
                              </span>
                              <span className="text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                                (পূর্ণমান {criterion.maxMarks})
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-500 mt-0.5 pl-6 font-bengali">
                              {criterion.rubricHintBn}
                            </p>
                          </div>

                          {/* Segmented score control */}
                          <div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap shrink-0 pl-6 sm:pl-0">
                            {criterion.maxMarks === 10 && !isNA && (
                              <button
                                type="button"
                                onClick={() =>
                                  setCriterionScore(
                                    criterion.key,
                                    Math.max(0, Number(val) - 1)
                                  )
                                }
                                className="w-8 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center cursor-pointer"
                                title="১ নম্বর কমান"
                                aria-label={`Decrease ${criterion.labelEn}`}
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                            )}

                            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100">
                              {presets.map((num) => {
                                const active = !isNA && Number(val) === num;
                                const activeClass =
                                  num >= criterion.maxMarks * 0.8
                                    ? 'bg-[#0DA54F] text-white shadow-2xs'
                                    : num >= criterion.maxMarks * 0.6
                                    ? 'bg-sky-600 text-white shadow-2xs'
                                    : 'bg-rose-600 text-white shadow-2xs';

                                return (
                                  <button
                                    key={num}
                                    type="button"
                                    onClick={() => setCriterionScore(criterion.key, num)}
                                    className={`min-w-[32px] h-8 px-2 rounded-md text-xs font-bold tabular-nums transition-colors cursor-pointer ${
                                      active
                                        ? activeClass
                                        : 'text-slate-700 hover:bg-white hover:text-slate-900'
                                    }`}
                                  >
                                    {num}
                                  </button>
                                );
                              })}
                            </div>

                            {criterion.maxMarks === 10 && !isNA && (
                              <button
                                type="button"
                                onClick={() =>
                                  setCriterionScore(
                                    criterion.key,
                                    Math.min(10, Number(val) + 1)
                                  )
                                }
                                className="w-8 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 flex items-center justify-center cursor-pointer"
                                title="১ নম্বর বাড়ান"
                                aria-label={`Increase ${criterion.labelEn}`}
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            )}

                            {!isNA && !presets.includes(Number(val)) && (
                              <span className="px-2 h-8 inline-flex items-center rounded-md bg-slate-900 text-white text-xs font-bold tabular-nums">
                                {val}
                              </span>
                            )}

                            <button
                              type="button"
                              onClick={() =>
                                setCriterionScore(
                                  criterion.key,
                                  isNA ? criterion.maxMarks : null
                                )
                              }
                              className={`h-9 px-2.5 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                                isNA
                                  ? 'border-slate-700 bg-slate-800 text-white'
                                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                              }`}
                              title="এই প্রসিডিউরে প্রযোজ্য নয়"
                            >
                              N/A
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>

          {/* SECTION 4: COMMENTS & QUICK CHIPS */}
          <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <div>
              <label className="block text-xs font-bold text-slate-900 font-bengali">
                মন্তব্য / উন্নতির পরামর্শ
              </label>
              <p className="text-[11px] text-slate-500 mt-0.5 font-bengali">
                নিচের প্রস্তুতকৃত পরামর্শে ক্লিক করে দ্রুত যোগ করুন অথবা নিজ হাতে লিখুন
              </p>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {EVALUATION_QUICK_COMMENT_CHIPS.map((chip) => {
                const isAdded = comments.includes(chip);
                return (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => handleAppendQuickComment(chip)}
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer font-bengali ${
                      isAdded
                        ? 'border-[#0DA54F] bg-emerald-50 text-[#0a8740]'
                        : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700'
                    }`}
                  >
                    + {chip}
                  </button>
                );
              })}
            </div>

            <textarea
              rows={3}
              value={comments}
              onChange={(e) => setComments(e.target.value)}
              placeholder="অ্যাসিস্ট্যান্টের কাজের ভালো দিক ও উন্নতির পরামর্শ লিখুন..."
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-800 focus:border-[#0DA54F] outline-none font-bengali"
            />
          </section>

          {/* SECTION 5: CRITICAL INCIDENT REPORT (PROGRESSIVE DISCLOSURE) */}
          <section
            className={`rounded-xl border p-4 transition-colors ${
              hasCriticalIncident
                ? 'bg-rose-50/70 border-rose-200'
                : 'bg-white border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <ShieldAlert
                  className={`w-4 h-4 mt-0.5 shrink-0 ${
                    hasCriticalIncident ? 'text-rose-600' : 'text-slate-400'
                  }`}
                />
                <div>
                  <div className="text-xs font-bold text-slate-900 font-bengali">
                    গুরুতর ঘটনা / রিপোর্ট (Critical Incident)
                  </div>
                  <p className="text-[11px] text-slate-500 font-bengali">
                    হাইজিন ত্রুটি, রোগীর নিরাপত্তা ঝুঁকি বা অসদাচরণ হলে এটি চালু করে রিপোর্ট দিন
                  </p>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={hasCriticalIncident}
                onClick={() => setHasCriticalIncident((prev) => !prev)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  hasCriticalIncident
                    ? 'bg-rose-600 border-rose-600 text-white'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {hasCriticalIncident ? 'রিপোর্ট চালু আছে' : 'রিপোর্ট যোগ করুন'}
              </button>
            </div>

            {hasCriticalIncident && (
              <div className="mt-4 pt-4 border-t border-rose-200/80 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-rose-950 mb-1 font-bengali">
                      ঘটনার ধরন
                    </label>
                    <select
                      value={incidentCategory}
                      onChange={(e) =>
                        setIncidentCategory(e.target.value as CriticalIncidentCategory)
                      }
                      className="w-full h-10 px-3 rounded-lg border border-rose-200 bg-white text-xs text-slate-900 outline-none focus:border-rose-500 font-bengali"
                    >
                      {CRITICAL_INCIDENT_CATEGORIES.map((cat) => (
                        <option key={cat.value} value={cat.value}>
                          {cat.labelBn}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-rose-950 mb-1 font-bengali">
                      গুরুত্বের মাত্রা (Severity)
                    </label>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { value: 'moderate', label: 'মাঝারি' },
                          { value: 'high', label: 'উচ্চ' },
                          { value: 'critical', label: 'অতি জরুরি' },
                        ] as const
                      ).map((lvl) => (
                        <button
                          key={lvl.value}
                          type="button"
                          onClick={() => setIncidentSeverity(lvl.value)}
                          className={`h-10 rounded-lg border text-xs font-semibold cursor-pointer ${
                            incidentSeverity === lvl.value
                              ? 'bg-rose-600 border-rose-600 text-white'
                              : 'bg-white border-rose-200 text-rose-900 hover:bg-rose-100/50'
                          }`}
                        >
                          {lvl.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-rose-950 mb-1 font-bengali">
                    ঘটনার বিস্তারিত বিবরণ *
                  </label>
                  <textarea
                    rows={3}
                    required={hasCriticalIncident}
                    value={criticalIncidentReport}
                    onChange={(e) => setCriticalIncidentReport(e.target.value)}
                    placeholder="কী ঘটেছে এবং তাৎক্ষণিক কী ব্যবস্থা নেওয়া হয়েছে তা স্পষ্টভাবে লিখুন..."
                    className="w-full rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-rose-500 outline-none font-bengali"
                  />
                </div>

                <label className="flex items-center gap-2 text-xs text-rose-950 cursor-pointer font-bengali">
                  <input
                    type="checkbox"
                    checked={incidentEscalatedToAdmin}
                    onChange={(e) => setIncidentEscalatedToAdmin(e.target.checked)}
                    className="w-4 h-4 accent-rose-600 rounded"
                  />
                  <span>ক্লিনিক ম্যানেজার / অ্যাডমিনের ড্যাশবোর্ডে তাৎক্ষণিক অ্যালার্ট পাঠান</span>
                </label>
              </div>
            )}
          </section>
        </div>

        {/* STICKY LIVE SCORE FOOTER */}
        <footer className="px-6 py-3.5 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-4">
            <div>
              <div className="text-[11px] text-slate-500 font-bengali">প্রাপ্ত নম্বর / {totals.applicableMax}</div>
              <div className="text-xl font-bold text-slate-900 tabular-nums leading-tight">
                {totals.totalObtained} <span className="text-sm font-medium text-slate-400">/ {totals.applicableMax}</span>{' '}
                <span className="text-sm font-bold text-slate-700">({totals.percentageScore}%)</span>
              </div>
            </div>

            <div className={`px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 ${grade.bgColor} ${grade.textColor}`}>
              {totals.percentageScore >= 75 ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="font-bengali whitespace-nowrap">{grade.labelBn}</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap"
            >
              বাতিল
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !selectedAssistant || !pickedPatient}
              className="px-5 py-2 rounded-lg bg-[#0DA54F] hover:bg-[#0a8740] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{isSubmitting ? 'সংরক্ষণ হচ্ছে...' : 'মূল্যায়ন সংরক্ষণ করুন'}</span>
            </button>
          </div>
        </footer>
      </form>
    </div>
  );
};
