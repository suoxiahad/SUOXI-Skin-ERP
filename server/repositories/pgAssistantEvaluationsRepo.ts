/**
 * SUOXI Skin Care & Aesthetic Center CRM
 * PostgreSQL Repository: Doctor-to-Assistant Post-Treatment Evaluations & Incident Escalations
 */

import crypto from 'node:crypto';
import type {
  AssistantEvaluation,
  AssistantEvaluationScores,
  AssistantEvaluationSummaryItem,
  CriticalIncidentCategory,
  CriticalIncidentSeverity,
  EvaluationCriterionKey,
  User,
} from '../../src/types/index.ts';
import {
  computeEvaluationTotals,
  EVALUATION_CRITERIA,
} from '../../src/constants/assistantEvaluationCriteria.ts';
import { pgQuery, withPgTransaction } from '../db/pgPool.ts';
import {
  generateCode,
  pgLogAuditEvent,
  pgRequireBranch,
  toDateOnly,
  toIsoString,
  toNumber,
} from './pgHelpers.ts';
import { pgCreateStaffAlert } from './pgNotificationsReportsRepo.ts';

let ensuredTable = false;

async function ensureAssistantEvaluationsTable(): Promise<void> {
  if (ensuredTable) return;
  await pgQuery(`
    CREATE TABLE IF NOT EXISTS assistant_evaluations (
      id TEXT PRIMARY KEY,
      evaluation_code VARCHAR(64) NOT NULL UNIQUE,
      branch_id TEXT NOT NULL,
      branch_name VARCHAR(160) NOT NULL DEFAULT '',
      doctor_id TEXT NOT NULL,
      doctor_name VARCHAR(200) NOT NULL,
      doctor_name_bn VARCHAR(200),
      assistant_id TEXT NOT NULL,
      assistant_name VARCHAR(200) NOT NULL,
      assistant_name_bn VARCHAR(200),
      assistant_designation VARCHAR(200),
      patient_id TEXT NOT NULL,
      patient_code VARCHAR(64),
      patient_name VARCHAR(200) NOT NULL,
      consultation_id TEXT,
      package_deduction_id TEXT,
      treatment_name VARCHAR(255),
      evaluation_date DATE NOT NULL,
      scores JSONB NOT NULL DEFAULT '{}'::jsonb,
      total_obtained NUMERIC(6,2) NOT NULL DEFAULT 0,
      applicable_max INT NOT NULL DEFAULT 100,
      percentage_score NUMERIC(5,1) NOT NULL DEFAULT 0,
      comments TEXT,
      has_critical_incident BOOLEAN NOT NULL DEFAULT FALSE,
      incident_category VARCHAR(64),
      incident_severity VARCHAR(32),
      critical_incident_report TEXT,
      incident_escalated_to_admin BOOLEAN NOT NULL DEFAULT FALSE,
      incident_status VARCHAR(32) DEFAULT 'open',
      incident_resolution_note TEXT,
      incident_resolved_by_name VARCHAR(200),
      incident_resolved_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  ensuredTable = true;
}

function mapEvaluationRow(r: Record<string, unknown>): AssistantEvaluation {
  const createdAt = toIsoString(r.created_at);
  const ageMs = Date.now() - new Date(createdAt).getTime();
  const scores =
    r.scores && typeof r.scores === 'object' ? (r.scores as AssistantEvaluationScores) : {};

  return {
    id: String(r.id),
    evaluationCode: String(r.evaluation_code),
    branchId: String(r.branch_id),
    branchName: String(r.branch_name || ''),
    doctorId: String(r.doctor_id),
    doctorName: String(r.doctor_name),
    doctorNameBn: r.doctor_name_bn ? String(r.doctor_name_bn) : undefined,
    assistantId: String(r.assistant_id),
    assistantName: String(r.assistant_name),
    assistantNameBn: r.assistant_name_bn ? String(r.assistant_name_bn) : undefined,
    assistantDesignation: r.assistant_designation ? String(r.assistant_designation) : undefined,
    patientId: String(r.patient_id),
    patientCode: r.patient_code ? String(r.patient_code) : undefined,
    patientName: String(r.patient_name),
    consultationId: r.consultation_id ? String(r.consultation_id) : undefined,
    packageDeductionId: r.package_deduction_id ? String(r.package_deduction_id) : undefined,
    treatmentName: r.treatment_name ? String(r.treatment_name) : undefined,
    evaluationDate: toDateOnly(r.evaluation_date),
    scores,
    totalObtained: toNumber(r.total_obtained),
    applicableMax: toNumber(r.applicable_max, 100),
    percentageScore: toNumber(r.percentage_score),
    comments: r.comments ? String(r.comments) : undefined,
    hasCriticalIncident: Boolean(r.has_critical_incident),
    incidentCategory: r.incident_category
      ? (String(r.incident_category) as CriticalIncidentCategory)
      : undefined,
    incidentSeverity: r.incident_severity
      ? (String(r.incident_severity) as CriticalIncidentSeverity)
      : undefined,
    criticalIncidentReport: r.critical_incident_report
      ? String(r.critical_incident_report)
      : undefined,
    incidentEscalatedToAdmin: Boolean(r.incident_escalated_to_admin),
    incidentStatus: r.incident_status
      ? (String(r.incident_status) as 'open' | 'acknowledged' | 'resolved')
      : 'open',
    incidentResolutionNote: r.incident_resolution_note
      ? String(r.incident_resolution_note)
      : undefined,
    incidentResolvedByName: r.incident_resolved_by_name
      ? String(r.incident_resolved_by_name)
      : undefined,
    incidentResolvedAt: r.incident_resolved_at ? toIsoString(r.incident_resolved_at) : undefined,
    isLocked: ageMs > 24 * 60 * 60 * 1000,
    createdAt,
    updatedAt: toIsoString(r.updated_at),
  };
}

export function buildAssistantSummaryList(
  evaluations: AssistantEvaluation[]
): AssistantEvaluationSummaryItem[] {
  const byAssistant = new Map<string, AssistantEvaluation[]>();
  for (const ev of evaluations) {
    const list = byAssistant.get(ev.assistantId) || [];
    list.push(ev);
    byAssistant.set(ev.assistantId, list);
  }

  const summaries: AssistantEvaluationSummaryItem[] = [];
  for (const [assistantId, list] of byAssistant.entries()) {
    const latest = list[0];
    const totalCount = list.length;
    const avgPercentage = Number(
      (list.reduce((sum, e) => sum + e.percentageScore, 0) / totalCount).toFixed(1)
    );
    const avgTotalObtained = Number(
      (list.reduce((sum, e) => sum + e.totalObtained, 0) / totalCount).toFixed(1)
    );
    const criticalIncidentCount = list.filter((e) => e.hasCriticalIncident).length;

    const criterionAverages = {} as Record<EvaluationCriterionKey, number | null>;
    for (const def of EVALUATION_CRITERIA) {
      let sum = 0;
      let count = 0;
      for (const e of list) {
        const val = e.scores[def.key];
        if (val !== null && val !== undefined) {
          sum += Number(val);
          count += 1;
        }
      }
      criterionAverages[def.key] = count > 0 ? Number((sum / count).toFixed(2)) : null;
    }

    summaries.push({
      assistantId,
      assistantName: latest.assistantName,
      assistantNameBn: latest.assistantNameBn,
      assistantDesignation: latest.assistantDesignation,
      branchId: latest.branchId,
      branchName: latest.branchName,
      totalEvaluations: totalCount,
      avgPercentage,
      avgTotalObtained,
      criticalIncidentCount,
      lastEvaluatedAt: latest.evaluationDate || latest.createdAt.slice(0, 10),
      criterionAverages,
    });
  }

  return summaries.sort((a, b) => b.avgPercentage - a.avgPercentage);
}

export const pgAssistantEvaluationsRepo = {
  async list(filters: {
    branchId?: string;
    assistantId?: string;
    doctorId?: string;
    patientId?: string;
    fromDate?: string;
    toDate?: string;
    onlyCritical?: boolean;
    search?: string;
  }): Promise<AssistantEvaluation[]> {
    await ensureAssistantEvaluationsTable();

    const conds: string[] = [];
    const params: unknown[] = [];

    if (filters.branchId && filters.branchId !== 'all') {
      params.push(filters.branchId);
      conds.push(`branch_id = $${params.length}`);
    }
    if (filters.assistantId) {
      params.push(filters.assistantId);
      conds.push(`assistant_id = $${params.length}`);
    }
    if (filters.doctorId) {
      params.push(filters.doctorId);
      conds.push(`doctor_id = $${params.length}`);
    }
    if (filters.patientId) {
      params.push(filters.patientId);
      conds.push(`patient_id = $${params.length}`);
    }
    if (filters.fromDate) {
      params.push(filters.fromDate);
      conds.push(`evaluation_date >= $${params.length}::date`);
    }
    if (filters.toDate) {
      params.push(filters.toDate);
      conds.push(`evaluation_date <= $${params.length}::date`);
    }
    if (filters.onlyCritical) {
      conds.push(`has_critical_incident = TRUE`);
    }
    if (filters.search && filters.search.trim()) {
      params.push(`%${filters.search.trim()}%`);
      const idx = params.length;
      conds.push(
        `(assistant_name ILIKE $${idx} OR doctor_name ILIKE $${idx} OR patient_name ILIKE $${idx} OR COALESCE(patient_code, '') ILIKE $${idx} OR evaluation_code ILIKE $${idx} OR COALESCE(treatment_name, '') ILIKE $${idx})`
      );
    }

    const whereClause = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
    const res = await pgQuery(
      `SELECT * FROM assistant_evaluations ${whereClause} ORDER BY evaluation_date DESC, created_at DESC LIMIT 500`,
      params
    );
    return res.rows.map((r) => mapEvaluationRow(r as Record<string, unknown>));
  },

  async getById(id: string): Promise<AssistantEvaluation | null> {
    await ensureAssistantEvaluationsTable();
    const res = await pgQuery('SELECT * FROM assistant_evaluations WHERE id = $1 LIMIT 1', [id]);
    if ((res.rowCount || 0) === 0) return null;
    return mapEvaluationRow(res.rows[0] as Record<string, unknown>);
  },

  async create(
    input: {
      branchId?: string;
      assistantId: string;
      assistantName: string;
      assistantNameBn?: string;
      assistantDesignation?: string;
      patientId: string;
      patientCode?: string;
      patientName: string;
      consultationId?: string;
      packageDeductionId?: string;
      treatmentName?: string;
      evaluationDate: string;
      scores: AssistantEvaluationScores;
      comments?: string;
      hasCriticalIncident: boolean;
      incidentCategory?: CriticalIncidentCategory;
      incidentSeverity?: CriticalIncidentSeverity;
      criticalIncidentReport?: string;
      incidentEscalatedToAdmin?: boolean;
    },
    actor: User,
    ipAddress: string
  ): Promise<AssistantEvaluation> {
    await ensureAssistantEvaluationsTable();
    const branch = await pgRequireBranch(input.branchId || actor.branchId);
    const totals = computeEvaluationTotals(input.scores);
    const id = `ev-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const evaluationCode = generateCode('AEV');

    const created = await withPgTransaction(async (client) => {
      const res = await client.query(
        `
        INSERT INTO assistant_evaluations (
          id, evaluation_code, branch_id, branch_name,
          doctor_id, doctor_name, doctor_name_bn,
          assistant_id, assistant_name, assistant_name_bn, assistant_designation,
          patient_id, patient_code, patient_name,
          consultation_id, package_deduction_id, treatment_name,
          evaluation_date, scores, total_obtained, applicable_max, percentage_score,
          comments, has_critical_incident, incident_category, incident_severity,
          critical_incident_report, incident_escalated_to_admin, incident_status
        )
        VALUES (
          $1, $2, $3, $4,
          $5, $6, $7,
          $8, $9, $10, $11,
          $12, $13, $14,
          $15, $16, $17,
          $18::date, $19::jsonb, $20, $21, $22,
          $23, $24, $25, $26,
          $27, $28, $29
        )
        RETURNING *
        `,
        [
          id,
          evaluationCode,
          branch.id,
          branch.name,
          actor.id,
          actor.name,
          actor.nameBn || null,
          input.assistantId,
          input.assistantName,
          input.assistantNameBn || null,
          input.assistantDesignation || null,
          input.patientId,
          input.patientCode || null,
          input.patientName,
          input.consultationId || null,
          input.packageDeductionId || null,
          input.treatmentName || null,
          input.evaluationDate,
          JSON.stringify(input.scores),
          totals.totalObtained,
          totals.applicableMax,
          totals.percentageScore,
          input.comments?.trim() || null,
          Boolean(input.hasCriticalIncident),
          input.hasCriticalIncident ? input.incidentCategory || 'other' : null,
          input.hasCriticalIncident ? input.incidentSeverity || 'high' : null,
          input.hasCriticalIncident ? input.criticalIncidentReport?.trim() || null : null,
          Boolean(input.hasCriticalIncident && input.incidentEscalatedToAdmin),
          input.hasCriticalIncident ? 'open' : null,
        ]
      );

      await pgLogAuditEvent(
        actor,
        input.hasCriticalIncident
          ? 'ASSISTANT_EVALUATION_CRITICAL_INCIDENT'
          : 'ASSISTANT_EVALUATION_CREATED',
        'assistant_evaluation',
        id,
        `Evaluated ${input.assistantName} (${totals.totalObtained}/${totals.applicableMax} · ${totals.percentageScore}%) for patient ${input.patientName}${
          input.hasCriticalIncident ? ' [CRITICAL INCIDENT FLAGGED]' : ''
        }`,
        ipAddress,
        client
      );

      return mapEvaluationRow(res.rows[0] as Record<string, unknown>);
    });

    if (created.hasCriticalIncident && created.incidentEscalatedToAdmin) {
      await pgCreateStaffAlert({
        branchId: created.branchId,
        targetRole: 'admin_manager',
        title: `গুরুতর ঘটনা রিপোর্ট: ${created.assistantName} (${created.evaluationCode})`,
        message: `${created.doctorName} — ${created.criticalIncidentReport || 'গুরুতর ঘটনা রিপোর্ট করা হয়েছে'}`,
        severity: created.incidentSeverity === 'critical' ? 'critical' : 'warning',
        resourceType: 'assistant_evaluation',
        resourceId: created.id,
      }).catch(() => {});
    }

    return created;
  },

  async resolveIncident(
    id: string,
    payload: { status: 'acknowledged' | 'resolved'; resolutionNote?: string },
    actor: User,
    ipAddress: string
  ): Promise<AssistantEvaluation | null> {
    await ensureAssistantEvaluationsTable();
    const res = await pgQuery(
      `
      UPDATE assistant_evaluations
      SET incident_status = $2,
          incident_resolution_note = COALESCE($3, incident_resolution_note),
          incident_resolved_by_name = $4,
          incident_resolved_at = NOW(),
          updated_at = NOW()
      WHERE id = $1
      RETURNING *
      `,
      [id, payload.status, payload.resolutionNote?.trim() || null, actor.name]
    );
    if ((res.rowCount || 0) === 0) return null;
    await pgLogAuditEvent(
      actor,
      'ASSISTANT_INCIDENT_UPDATED',
      'assistant_evaluation',
      id,
      `Marked incident as ${payload.status}${payload.resolutionNote ? `: ${payload.resolutionNote}` : ''}`,
      ipAddress
    );
    return mapEvaluationRow(res.rows[0] as Record<string, unknown>);
  },
};
