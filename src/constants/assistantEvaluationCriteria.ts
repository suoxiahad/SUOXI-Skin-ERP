import type {
  CriticalIncidentCategory,
  EvaluationCriterionKey,
  EvaluationGroupKey,
} from '../types/index.ts';

export interface EvaluationCriterionDef {
  key: EvaluationCriterionKey;
  group: EvaluationGroupKey;
  order: number;
  labelBn: string;
  labelEn: string;
  maxMarks: 5 | 10;
  rubricHintBn: string;
}

export interface EvaluationGroupDef {
  key: EvaluationGroupKey;
  titleBn: string;
  titleEn: string;
  totalMarks: number;
}

export const EVALUATION_GROUPS: EvaluationGroupDef[] = [
  {
    key: 'preparation_environment',
    titleBn: 'প্রস্তুতি ও পরিবেশ',
    titleEn: 'Preparation & Room Readiness',
    totalMarks: 20,
  },
  {
    key: 'clinical_safety',
    titleBn: 'ক্লিনিক্যাল ও নিরাপত্তা',
    titleEn: 'Clinical Support & Infection Control',
    totalMarks: 30,
  },
  {
    key: 'behavior_instruction',
    titleBn: 'আচরণ ও নির্দেশনা পালন',
    titleEn: 'Conduct & Communication',
    totalMarks: 35,
  },
  {
    key: 'mindset_skills',
    titleBn: 'দায়িত্বশীলতা ও দক্ষতা',
    titleEn: 'Accountability & Growth',
    totalMarks: 15,
  },
];

export const EVALUATION_CRITERIA: EvaluationCriterionDef[] = [
  {
    key: 'punctuality_preparation',
    group: 'preparation_environment',
    order: 1,
    labelBn: 'সময়ানুবর্তিতা ও প্রস্তুতি',
    labelEn: 'Punctuality & Preparation',
    maxMarks: 5,
    rubricHintBn: 'রোগী আসার আগেই সময়মতো উপস্থিত থাকা ও প্রয়োজনীয় প্রস্তুতি সম্পন্ন করা',
  },
  {
    key: 'hygiene_uniform',
    group: 'preparation_environment',
    order: 2,
    labelBn: 'পরিচ্ছন্নতা ও ইউনিফর্ম',
    labelEn: 'Cleanliness & Uniform',
    maxMarks: 5,
    rubricHintBn: 'পরিষ্কার এপ্রোন/ইউনিফর্ম, গ্লাভস, মাস্ক ও ব্যক্তিগত পরিচ্ছন্নতা বজায় রাখা',
  },
  {
    key: 'behavior_doctor',
    group: 'behavior_instruction',
    order: 3,
    labelBn: 'ডাক্তারের প্রতি আচরণ',
    labelEn: 'Behavior Toward Doctor',
    maxMarks: 10,
    rubricHintBn: 'পেশাদারিত্ব, সম্মানজনক আচরণ ও চিকিৎসকের সাথে সমন্বয়',
  },
  {
    key: 'behavior_patient',
    group: 'behavior_instruction',
    order: 4,
    labelBn: 'রোগীর প্রতি আচরণ',
    labelEn: 'Behavior Toward Patient',
    maxMarks: 10,
    rubricHintBn: 'সৌজন্যমূলক, সহানুভূতিশীল ও আশ্বস্তকারী আচরণ',
  },
  {
    key: 'following_instructions',
    group: 'behavior_instruction',
    order: 5,
    labelBn: 'নির্দেশনা পালন',
    labelEn: 'Following Instructions',
    maxMarks: 10,
    rubricHintBn: 'ডাক্তারের ক্লিনিক্যাল নির্দেশনা নির্ভুল ও দ্রুতভাবে অনুসরণ করা',
  },
  {
    key: 'procedure_assistance',
    group: 'clinical_safety',
    order: 6,
    labelBn: 'প্রসিডিউরে সহযোগিতা',
    labelEn: 'Procedure Assistance',
    maxMarks: 10,
    rubricHintBn: 'ট্রিটমেন্ট চলাকালীন সঠিক সময়ে সক্রিয় ও দক্ষ সহায়তা প্রদান',
  },
  {
    key: 'equipment_preparation',
    group: 'preparation_environment',
    order: 7,
    labelBn: 'যন্ত্রপাতি প্রস্তুতি',
    labelEn: 'Equipment Preparation',
    maxMarks: 5,
    rubricHintBn: 'ডিভাইস, হ্যান্ডপিস, কনজিউমেবলস ও ট্রে আগে থেকেই প্রস্তুত রাখা',
  },
  {
    key: 'sterilization_infection_control',
    group: 'clinical_safety',
    order: 8,
    labelBn: 'জীবাণুমুক্তকরণ ও সংক্রমণ প্রতিরোধ',
    labelEn: 'Sterilization & Infection Control',
    maxMarks: 10,
    rubricHintBn: 'অটোক্লেভ, স্যানিটাইজেশন ও অ্যাসেপটিক প্রোটোকল কঠোরভাবে মেনে চলা',
  },
  {
    key: 'speed_accuracy',
    group: 'clinical_safety',
    order: 9,
    labelBn: 'কাজের গতি ও নির্ভুলতা',
    labelEn: 'Work Speed & Accuracy',
    maxMarks: 5,
    rubricHintBn: 'তাড়াহুড়ো না করে দ্রুত ও নির্ভুলভাবে কাজ সম্পন্ন করা',
  },
  {
    key: 'responsibility_focus',
    group: 'mindset_skills',
    order: 10,
    labelBn: 'দায়িত্বশীলতা ও মনোযোগ',
    labelEn: 'Responsibility & Focus',
    maxMarks: 5,
    rubricHintBn: 'কাজের প্রতি পূর্ণ মনোযোগ ও নিজ দায়িত্ব সচেতনতা',
  },
  {
    key: 'patient_safety_privacy',
    group: 'clinical_safety',
    order: 11,
    labelBn: 'রোগীর নিরাপত্তা ও গোপনীয়তা',
    labelEn: 'Patient Safety & Privacy',
    maxMarks: 5,
    rubricHintBn: 'পর্দা/প্রাইভেসি রক্ষা, রোগীর আরাম এবং তথ্যের গোপনীয়তা নিশ্চিত করা',
  },
  {
    key: 'teamwork_colleagues',
    group: 'behavior_instruction',
    order: 12,
    labelBn: 'সহকর্মীদের সঙ্গে আচরণ ও টিমওয়ার্ক',
    labelEn: 'Teamwork & Colleague Conduct',
    maxMarks: 5,
    rubricHintBn: 'রিসেপশন ও অন্যান্য সহকর্মীদের সাথে সহযোগিতাপূর্ণ মনোভাব',
  },
  {
    key: 'willingness_to_learn',
    group: 'mindset_skills',
    order: 13,
    labelBn: 'শেখার আগ্রহ',
    labelEn: 'Willingness to Learn',
    maxMarks: 5,
    rubricHintBn: 'নতুন প্রসিডিউর, গাইডলাইন ও সংশোধনী আগ্রহের সাথে গ্রহণ করা',
  },
  {
    key: 'room_organization',
    group: 'preparation_environment',
    order: 14,
    labelBn: 'চিকিৎসাকক্ষ গোছানো',
    labelEn: 'Treatment Room Organization',
    maxMarks: 5,
    rubricHintBn: 'ট্রিটমেন্টের আগে ও পরে কক্ষ পরিষ্কার এবং গুছিয়ে রাখা',
  },
  {
    key: 'problem_solving',
    group: 'mindset_skills',
    order: 15,
    labelBn: 'সমস্যা সমাধানের দক্ষতা',
    labelEn: 'Problem-Solving Skills',
    maxMarks: 5,
    rubricHintBn: 'জরুরি বা অনাকাঙ্ক্ষিত পরিস্থিতিতে শান্ত থেকে সমাধান করা',
  },
];

export const EVALUATION_CRITERION_BY_KEY: Record<EvaluationCriterionKey, EvaluationCriterionDef> =
  Object.fromEntries(EVALUATION_CRITERIA.map((item) => [item.key, item])) as Record<
    EvaluationCriterionKey,
    EvaluationCriterionDef
  >;

export const EVALUATION_QUICK_COMMENT_CHIPS: string[] = [
  'রোগীর সাথে ব্যবহার অত্যন্ত প্রশংসনীয় ছিল',
  'যন্ত্রপাতি ও ট্রে সময়মতো প্রস্তুত ছিল',
  'প্রসিডিউরে চমৎকার ও দ্রুত সহযোগিতা করেছে',
  'জীবাণুমুক্তকরণ (Sterilization) প্রোটোকল আরও সতর্কভাবে মানতে হবে',
  'ডাক্তারের নির্দেশনা আরও মনোযোগ দিয়ে শুনতে হবে',
  'ট্রিটমেন্ট শেষে রুম দ্রুত ও পরিপাটিভাবে গুছিয়েছে',
  'কাজের গতি আরেকটু বাড়ানো প্রয়োজন',
];

export const CRITICAL_INCIDENT_CATEGORIES: Array<{
  value: CriticalIncidentCategory;
  labelBn: string;
  labelEn: string;
}> = [
  { value: 'hygiene_breach', labelBn: 'জীবাণুমুক্তকরণ / হাইজিন ত্রুটি', labelEn: 'Sterilization / Hygiene Breach' },
  { value: 'patient_safety', labelBn: 'রোগীর নিরাপত্তা বা ইনজুরি ঝুঁকি', labelEn: 'Patient Safety Incident' },
  { value: 'equipment_error', labelBn: 'যন্ত্রপাতি বা সেটিংস ভুল', labelEn: 'Equipment Handling Error' },
  { value: 'professional_conduct', labelBn: 'অসদাচরণ বা শৃঙ্খলা ভঙ্গ', labelEn: 'Professional Conduct Issue' },
  { value: 'other', labelBn: 'অন্যান্য গুরুতর বিষয়', labelEn: 'Other Critical Issue' },
];

export function computeEvaluationTotals(
  scores: Partial<Record<EvaluationCriterionKey, number | null>>
): { totalObtained: number; applicableMax: number; percentageScore: number } {
  let totalObtained = 0;
  let applicableMax = 0;

  for (const def of EVALUATION_CRITERIA) {
    const val = scores[def.key];
    if (val === null || val === undefined) {
      continue; // Marked N/A or skipped
    }
    const clamped = Math.max(0, Math.min(def.maxMarks, Number(val)));
    totalObtained += clamped;
    applicableMax += def.maxMarks;
  }

  const percentageScore =
    applicableMax > 0 ? Number(((totalObtained / applicableMax) * 100).toFixed(1)) : 0;

  return {
    totalObtained: Number(totalObtained.toFixed(1)),
    applicableMax,
    percentageScore,
  };
}

export function getEvaluationGradeInfo(percentage: number): {
  labelBn: string;
  labelEn: string;
  textColor: string;
  bgColor: string;
  barColor: string;
} {
  if (percentage >= 90) {
    return {
      labelBn: 'অসাধারণ (Excellent)',
      labelEn: 'Excellent',
      textColor: 'text-[#0a8740]',
      bgColor: 'bg-emerald-50 border-emerald-200',
      barColor: 'bg-[#0DA54F]',
    };
  }
  if (percentage >= 75) {
    return {
      labelBn: 'ভালো (Good)',
      labelEn: 'Good',
      textColor: 'text-sky-700',
      bgColor: 'bg-sky-50 border-sky-200',
      barColor: 'bg-sky-600',
    };
  }
  if (percentage >= 60) {
    return {
      labelBn: 'সন্তোষজনক (Needs Improvement)',
      labelEn: 'Needs Improvement',
      textColor: 'text-amber-700',
      bgColor: 'bg-amber-50 border-amber-200',
      barColor: 'bg-amber-500',
    };
  }
  return {
    labelBn: 'সতর্কতা প্রয়োজন (Critical Attention)',
    labelEn: 'Critical Attention',
    textColor: 'text-rose-700',
    bgColor: 'bg-rose-50 border-rose-200',
    barColor: 'bg-rose-600',
  };
}
