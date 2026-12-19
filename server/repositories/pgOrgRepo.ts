/**
 * SUOXI Skin Care & Aesthetic Center CRM
 * PostgreSQL Repository: Branches, Users/Staff, Roles, Duty Rosters & Security Logs
 */

import argon2 from 'argon2';
import crypto from 'node:crypto';
import type {
  Branch,
  ClinicRoleDefinition,
  StaffDutyRoster,
  User,
  UserPermissionOverrides,
  UserRole,
  UserSecurityLog,
} from '../../src/types/index.ts';
import { ensureUsersPasswordChangedAtColumn } from '../auth/productionAuth.ts';
import { resolveEffectivePermissions } from '../auth/rbacMiddleware.ts';
import { pgQuery, withPgTransaction } from '../db/pgPool.ts';
import {
  pgLogAuditEvent,
  pgLogSecurityEvent,
  pgRequireBranch,
  toDateOnly,
  toIsoString,
  toNumber,
} from './pgHelpers.ts';

let evaluationFlagColEnsured = false;

async function ensureUsersEvaluationFlagColumn(): Promise<void> {
  if (evaluationFlagColEnsured) return;
  const colCheck = await pgQuery(
    `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'is_evaluation_assistant' LIMIT 1`
  );
  if (colCheck.rows.length === 0) {
    await pgQuery(
      `ALTER TABLE users ADD COLUMN IF NOT EXISTS is_evaluation_assistant BOOLEAN NOT NULL DEFAULT FALSE`
    );
    await pgQuery(
      `UPDATE users SET is_evaluation_assistant = TRUE WHERE role = 'therapist' AND is_evaluation_assistant = FALSE`
    );
  }
  evaluationFlagColEnsured = true;
}

function mapBranchRow(row: Record<string, unknown>): Branch {
  return {
    id: String(row.id),
    organizationId: row.organization_id ? String(row.organization_id) : undefined,
    name: String(row.name),
    nameBn: String(row.name_bn ?? ''),
    code: String(row.code),
    address: String(row.address ?? ''),
    city: String(row.city ?? ''),
    phone: String(row.phone ?? ''),
    email: row.email ? String(row.email) : undefined,
    managerName: row.manager_name ? String(row.manager_name) : undefined,
    managerPhone: row.manager_phone ? String(row.manager_phone) : undefined,
    operatingHours: row.operating_hours ? String(row.operating_hours) : undefined,
    isActive: row.is_active !== false,
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

function mapUserRow(row: Record<string, unknown>): User {
  return {
    id: String(row.id),
    employeeId: row.employee_id ? String(row.employee_id) : undefined,
    name: String(row.name),
    nameBn: row.name_bn ? String(row.name_bn) : undefined,
    email: String(row.email),
    role: row.role as UserRole,
    phone: String(row.phone || ''),
    branchId: String(row.branch_id),
    branchName: String(row.branch_name || ''),
    specialization: row.specialization ? String(row.specialization) : undefined,
    bmdcRegNo: row.bmdc_reg_no ? String(row.bmdc_reg_no) : undefined,
    avatarUrl: row.avatar_url ? String(row.avatar_url) : undefined,
    consultationFeeBDT:
      row.consultation_fee_bdt !== null && row.consultation_fee_bdt !== undefined
        ? toNumber(row.consultation_fee_bdt)
        : undefined,
    followUpFeeBDT:
      row.follow_up_fee_bdt !== null && row.follow_up_fee_bdt !== undefined
        ? toNumber(row.follow_up_fee_bdt)
        : undefined,
    roomNumber: row.room_number ? String(row.room_number) : undefined,
    signatureUrl: row.signature_url ? String(row.signature_url) : undefined,
    certifications: Array.isArray(row.certifications) ? (row.certifications as string[]) : undefined,
    shift: (row.shift as User['shift']) || 'full_day',
    status: (row.status as User['status']) || 'active',
    lastLoginAt: row.last_login_at ? toIsoString(row.last_login_at) : undefined,
    createdAt: toIsoString(row.created_at),
    permissions: Array.isArray(row.permissions) ? (row.permissions as string[]) : undefined,
    designation: row.designation ? String(row.designation) : undefined,
    isEvaluationAssistant: Boolean(row.is_evaluation_assistant),
  };
}

export const pgOrgRepo = {
  // ---------------------------------------------------------------------------
  // Branches
  // ---------------------------------------------------------------------------
  async listBranches(options?: { activeOnly?: boolean }): Promise<Branch[]> {
    const res = options?.activeOnly
      ? await pgQuery('SELECT * FROM branches WHERE is_active = TRUE ORDER BY created_at ASC')
      : await pgQuery('SELECT * FROM branches ORDER BY created_at ASC');
    return res.rows.map(mapBranchRow);
  },

  async getBranchById(id: string): Promise<Branch | null> {
    const res = await pgQuery('SELECT * FROM branches WHERE id = $1 LIMIT 1', [id]);
    return res.rows[0] ? mapBranchRow(res.rows[0]) : null;
  },

  async createBranch(
    input: {
      id?: string;
      organizationId?: string;
      name: string;
      nameBn?: string;
      code: string;
      address?: string;
      city?: string;
      phone?: string;
      email?: string | null;
      managerName?: string | null;
      managerPhone?: string | null;
      operatingHours?: string | null;
      isActive?: boolean;
    },
    actor: User,
    ipAddress: string
  ): Promise<Branch> {
    const codeUpper = input.code.trim().toUpperCase();
    const trimmedName = input.name.trim();
    const rawSlug = codeUpper.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const id =
      input.id && input.id.trim()
        ? input.id.trim()
        : `br-${rawSlug || crypto.randomBytes(3).toString('hex')}`;

    return withPgTransaction(async (client) => {
      const existing = await client.query(
        'SELECT id, code FROM branches WHERE id = $1 OR UPPER(code) = $2 LIMIT 1',
        [id, codeUpper]
      );
      if (existing.rows.length > 0) {
        const dupId = String(existing.rows[0].id) === id;
        const err = new Error(
          dupId ? 'A branch with this ID already exists' : 'A branch with this code already exists'
        ) as Error & { statusCode?: number; code?: string };
        err.statusCode = 409;
        err.code = dupId ? 'DUPLICATE_BRANCH_ID' : 'DUPLICATE_CODE';
        throw err;
      }

      let orgId: string | null = input.organizationId?.trim() || null;
      if (orgId) {
        const orgRes = await client.query('SELECT id FROM organizations WHERE id = $1 LIMIT 1', [orgId]);
        if (orgRes.rows.length === 0) orgId = null;
      } else {
        const orgRes = await client.query('SELECT id FROM organizations ORDER BY created_at ASC LIMIT 1');
        orgId = orgRes.rows[0] ? String(orgRes.rows[0].id) : null;
      }

      const res = await client.query(
        `
        INSERT INTO branches (
          id, organization_id, code, name, name_bn, address, city, phone, email,
          manager_name, manager_phone, operating_hours, is_active, created_at, updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, NOW(), NOW())
        RETURNING *
        `,
        [
          id,
          orgId,
          codeUpper,
          trimmedName,
          input.nameBn?.trim() ?? '',
          input.address?.trim() ?? '',
          input.city?.trim() ?? '',
          input.phone?.trim() ?? '',
          input.email?.trim() || null,
          input.managerName?.trim() || null,
          input.managerPhone?.trim() || null,
          input.operatingHours?.trim() || null,
          input.isActive !== false,
        ]
      );
      const branch = mapBranchRow(res.rows[0]);
      await pgLogAuditEvent(
        actor,
        'BRANCH_CREATED',
        'branch',
        branch.id,
        `Created new branch center: ${branch.name} (${branch.code})`,
        ipAddress,
        client
      );
      return branch;
    });
  },

  async updateBranch(
    id: string,
    patch: Partial<Branch>,
    actor: User,
    ipAddress: string
  ): Promise<Branch | null> {
    return withPgTransaction(async (client) => {
      const currentRes = await client.query('SELECT * FROM branches WHERE id = $1 FOR UPDATE', [id]);
      if (currentRes.rows.length === 0) return null;
      const cur = mapBranchRow(currentRes.rows[0]);

      const nextCode = patch.code !== undefined ? patch.code.trim().toUpperCase() : cur.code;
      if (!nextCode) {
        const err = new Error('Branch code cannot be empty') as Error & { statusCode?: number; code?: string };
        err.statusCode = 400;
        err.code = 'INVALID_BRANCH_CODE';
        throw err;
      }
      if (nextCode !== cur.code) {
        const dup = await client.query(
          'SELECT id FROM branches WHERE UPPER(code) = $1 AND id <> $2 LIMIT 1',
          [nextCode, id]
        );
        if (dup.rows.length > 0) {
          const err = new Error('A branch with this code already exists') as Error & {
            statusCode?: number;
            code?: string;
          };
          err.statusCode = 409;
          err.code = 'DUPLICATE_CODE';
          throw err;
        }
      }

      const nextName = patch.name !== undefined ? patch.name.trim() : cur.name;
      if (!nextName) {
        const err = new Error('Branch name cannot be empty') as Error & { statusCode?: number; code?: string };
        err.statusCode = 400;
        err.code = 'INVALID_BRANCH_NAME';
        throw err;
      }

      const res = await client.query(
        `
        UPDATE branches SET
          name = $2,
          name_bn = $3,
          code = $4,
          address = $5,
          city = $6,
          phone = $7,
          email = $8,
          manager_name = $9,
          manager_phone = $10,
          operating_hours = $11,
          is_active = $12,
          updated_at = NOW()
        WHERE id = $1
        RETURNING *
        `,
        [
          id,
          nextName,
          patch.nameBn !== undefined ? patch.nameBn.trim() : cur.nameBn,
          nextCode,
          patch.address !== undefined ? patch.address.trim() : cur.address,
          patch.city !== undefined ? patch.city.trim() : cur.city,
          patch.phone !== undefined ? patch.phone.trim() : cur.phone,
          patch.email !== undefined ? patch.email?.trim() || null : cur.email ?? null,
          patch.managerName !== undefined ? patch.managerName?.trim() || null : cur.managerName ?? null,
          patch.managerPhone !== undefined ? patch.managerPhone?.trim() || null : cur.managerPhone ?? null,
          patch.operatingHours !== undefined ? patch.operatingHours?.trim() || null : cur.operatingHours ?? null,
          patch.isActive !== undefined ? Boolean(patch.isActive) : cur.isActive !== false,
        ]
      );
      const updated = mapBranchRow(res.rows[0]);

      if (updated.name !== cur.name) {
        await client.query('UPDATE users SET branch_name = $2 WHERE branch_id = $1', [id, updated.name]);
        await client.query('UPDATE staff_duty_roster SET branch_name = $2 WHERE branch_id = $1', [id, updated.name]);
      }

      await pgLogAuditEvent(
        actor,
        'BRANCH_UPDATED',
        'branch',
        updated.id,
        `Updated branch details for ${updated.name}`,
        ipAddress,
        client
      );
      return updated;
    });
  },

  async setBranchStatus(
    id: string,
    isActive: boolean,
    actor: User,
    ipAddress: string
  ): Promise<Branch | null> {
    return withPgTransaction(async (client) => {
      const res = await client.query(
        `
        UPDATE branches
        SET is_active = $2, updated_at = NOW()
        WHERE id = $1
        RETURNING *
        `,
        [id, isActive]
      );
      if (res.rows.length === 0) return null;
      const branch = mapBranchRow(res.rows[0]);
      await pgLogAuditEvent(
        actor,
        isActive ? 'BRANCH_ACTIVATED' : 'BRANCH_DEACTIVATED',
        'branch',
        branch.id,
        `Branch ${branch.name} status set to ${branch.isActive ? 'ACTIVE' : 'INACTIVE'}`,
        ipAddress,
        client
      );
      return branch;
    });
  },

  async toggleBranchStatus(id: string, actor: User, ipAddress: string): Promise<Branch | null> {
    return withPgTransaction(async (client) => {
      const res = await client.query(
        `
        UPDATE branches
        SET is_active = NOT is_active, updated_at = NOW()
        WHERE id = $1
        RETURNING *
        `,
        [id]
      );
      if (res.rows.length === 0) return null;
      const branch = mapBranchRow(res.rows[0]);
      await pgLogAuditEvent(
        actor,
        'BRANCH_STATUS_TOGGLED',
        'branch',
        branch.id,
        `Branch ${branch.name} status changed to ${branch.isActive ? 'ACTIVE' : 'INACTIVE'}`,
        ipAddress,
        client
      );
      return branch;
    });
  },

  // ---------------------------------------------------------------------------
  // Users / Staff
  // ---------------------------------------------------------------------------
  async listUsers(filters: {
    branchId?: string;
    role?: string;
    status?: string;
    search?: string;
    evaluationAssistant?: boolean;
  }): Promise<User[]> {
    await ensureUsersEvaluationFlagColumn();
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filters.branchId && filters.branchId !== 'all') {
      params.push(filters.branchId);
      conditions.push(`branch_id = $${params.length}`);
    }
    if (filters.role && filters.role !== 'all') {
      params.push(filters.role);
      conditions.push(`role = $${params.length}`);
    }
    if (filters.status && filters.status !== 'all') {
      params.push(filters.status);
      conditions.push(`status = $${params.length}`);
    }
    if (filters.evaluationAssistant === true) {
      conditions.push(`is_evaluation_assistant = TRUE`);
    } else if (filters.evaluationAssistant === false) {
      conditions.push(`is_evaluation_assistant = FALSE`);
    }
    if (filters.search && filters.search.trim()) {
      params.push(`%${filters.search.trim().toLowerCase()}%`);
      const p = `$${params.length}`;
      conditions.push(
        `(LOWER(name) LIKE ${p} OR LOWER(COALESCE(employee_id, '')) LIKE ${p} OR LOWER(COALESCE(name_bn, '')) LIKE ${p} OR LOWER(email) LIKE ${p} OR phone LIKE ${p} OR LOWER(COALESCE(specialization, '')) LIKE ${p} OR LOWER(COALESCE(bmdc_reg_no, '')) LIKE ${p})`
      );
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const res = await pgQuery(`SELECT * FROM users ${where} ORDER BY created_at DESC`, params);
    return res.rows.map(mapUserRow);
  },

  async getUserById(id: string): Promise<User | null> {
    await ensureUsersEvaluationFlagColumn();
    const res = await pgQuery('SELECT * FROM users WHERE id = $1', [id]);
    return res.rows[0] ? mapUserRow(res.rows[0]) : null;
  },

  async createUser(
    input: Partial<User> & { name: string; email: string; role: UserRole; phone: string; password?: string },
    actor: User,
    ipAddress: string
  ): Promise<User> {
    await ensureUsersPasswordChangedAtColumn();
    await ensureUsersEvaluationFlagColumn();
    return withPgTransaction(async (client) => {
      const branch = await pgRequireBranch(input.branchId || actor.branchId, client);

      const id = `usr-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex')}`;
      const providedPassword = typeof input.password === 'string' ? input.password.trim() : '';
      const rawPassword = providedPassword || '123456';
      if (rawPassword.length < 6 || rawPassword.length > 128) {
        const err = new Error('Password must be between 6 and 128 characters') as Error & {
          statusCode?: number;
          code?: string;
        };
        err.statusCode = 400;
        err.code = 'BAD_REQUEST';
        throw err;
      }
      const passwordHash = await argon2.hash(rawPassword, { type: argon2.argon2id });

      const employeeId = input.employeeId ? input.employeeId.trim().toUpperCase() : '';
      if (!employeeId) {
        const err = new Error('Employee ID is required for staff registration') as Error & {
          statusCode?: number;
          code?: string;
        };
        err.statusCode = 400;
        err.code = 'BAD_REQUEST';
        throw err;
      }

      const dupEmp = await client.query('SELECT id FROM users WHERE UPPER(employee_id) = $1 LIMIT 1', [employeeId]);
      if (dupEmp.rows.length > 0) {
        const err = new Error(`Employee ID '${employeeId}' is already assigned to another staff member`) as Error & {
          statusCode?: number;
          code?: string;
        };
        err.statusCode = 409;
        err.code = 'DUPLICATE_EMPLOYEE_ID';
        throw err;
      }

      const res = await client.query(
        `
        INSERT INTO users (
          id, employee_id, name, name_bn, email, password_hash, must_change_password, password_changed_at, role, phone,
          branch_id, branch_name, specialization, bmdc_reg_no, consultation_fee_bdt,
          follow_up_fee_bdt, room_number, certifications, shift, status, designation, is_evaluation_assistant,
          created_at, updated_at
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7, NOW(), $8, $9,
          $10, $11, $12, $13, $14,
          $15, $16, $17::jsonb, $18, 'active', $19, $20,
          NOW(), NOW()
        )
        RETURNING *
        `,
        [
          id,
          employeeId,
          input.name,
          input.nameBn || null,
          input.email.trim().toLowerCase(),
          passwordHash,
          rawPassword === '123456',
          input.role,
          input.phone,
          branch.id,
          branch.name,
          input.specialization || null,
          input.bmdcRegNo || null,
          input.consultationFeeBDT !== undefined &&
          input.consultationFeeBDT !== null &&
          String(input.consultationFeeBDT) !== '' &&
          Number.isFinite(Number(input.consultationFeeBDT))
            ? Math.max(0, Number(input.consultationFeeBDT))
            : null,
          input.followUpFeeBDT !== undefined &&
          input.followUpFeeBDT !== null &&
          String(input.followUpFeeBDT) !== '' &&
          Number.isFinite(Number(input.followUpFeeBDT))
            ? Math.max(0, Number(input.followUpFeeBDT))
            : null,
          input.roomNumber || null,
          JSON.stringify(Array.isArray(input.certifications) ? input.certifications : []),
          input.shift || 'full_day',
          input.designation || null,
          Boolean(input.isEvaluationAssistant),
        ]
      );

      const created = mapUserRow(res.rows[0]);
      await client.query(
        `
        INSERT INTO user_branch_assignments (id, user_id, branch_id, is_primary)
        VALUES ($1, $2, $3, TRUE)
        ON CONFLICT (user_id, branch_id) DO UPDATE SET is_primary = TRUE
        `,
        [`uba-${crypto.randomBytes(4).toString('hex')}`, created.id, branch.id]
      );
      await pgLogSecurityEvent(
        actor,
        'STATUS_CHANGED',
        `Created new staff profile for ${created.name} with role ${created.role}`,
        'success',
        ipAddress,
        'Clinical CRM Console',
        client
      );
      await pgLogAuditEvent(
        actor,
        'USER_CREATED',
        'user',
        created.id,
        `Created staff member ${created.name} (${created.role}) in ${branch.name}`,
        ipAddress,
        client
      );
      return created;
    });
  },

  async updateUser(
    id: string,
    patch: Partial<User>,
    actor: User,
    ipAddress: string
  ): Promise<User | null> {
    await ensureUsersEvaluationFlagColumn();
    return withPgTransaction(async (client) => {
      const existingRes = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [id]);
      if (existingRes.rows.length === 0) return null;
      const cur = mapUserRow(existingRes.rows[0]);

      let branchId = patch.branchId ?? cur.branchId;
      let branchName = cur.branchName;
      if (patch.branchId && patch.branchId !== cur.branchId) {
        const brRes = await client.query('SELECT id, name FROM branches WHERE id = $1', [patch.branchId]);
        if (brRes.rows[0]) {
          branchId = String(brRes.rows[0].id);
          branchName = String(brRes.rows[0].name);
        }
      }

      const nextEmployeeId =
        patch.employeeId !== undefined
          ? patch.employeeId.trim().toUpperCase() || null
          : cur.employeeId ?? null;

      if (nextEmployeeId && nextEmployeeId !== cur.employeeId) {
        const dupEmp = await client.query(
          'SELECT id FROM users WHERE UPPER(employee_id) = $1 AND id <> $2 LIMIT 1',
          [nextEmployeeId, id]
        );
        if (dupEmp.rows.length > 0) {
          const err = new Error(`Employee ID '${nextEmployeeId}' is already assigned to another staff member`) as Error & {
            statusCode?: number;
            code?: string;
          };
          err.statusCode = 409;
          err.code = 'DUPLICATE_EMPLOYEE_ID';
          throw err;
        }
      }

      const nextRole = patch.role ?? cur.role;
      const nextIsEvaluationAssistant =
        patch.isEvaluationAssistant !== undefined
          ? Boolean(patch.isEvaluationAssistant)
          : Boolean(cur.isEvaluationAssistant);

      const res = await client.query(
        `
        UPDATE users SET
          employee_id = $2,
          name = $3,
          name_bn = $4,
          email = $5,
          role = $6,
          phone = $7,
          branch_id = $8,
          branch_name = $9,
          specialization = $10,
          bmdc_reg_no = $11,
          consultation_fee_bdt = $12,
          follow_up_fee_bdt = $13,
          room_number = $14,
          certifications = $15::jsonb,
          shift = $16,
          status = $17,
          designation = $18,
          is_evaluation_assistant = $19,
          updated_at = NOW()
        WHERE id = $1
        RETURNING *
        `,
        [
          id,
          nextEmployeeId,
          patch.name ?? cur.name,
          patch.nameBn !== undefined ? patch.nameBn || null : cur.nameBn || null,
          patch.email ? patch.email.trim().toLowerCase() : cur.email,
          nextRole,
          patch.phone ?? cur.phone,
          branchId,
          branchName,
          patch.specialization !== undefined ? patch.specialization || null : cur.specialization || null,
          patch.bmdcRegNo !== undefined ? patch.bmdcRegNo || null : cur.bmdcRegNo || null,
          patch.consultationFeeBDT !== undefined
            ? patch.consultationFeeBDT !== null &&
              String(patch.consultationFeeBDT) !== '' &&
              Number.isFinite(Number(patch.consultationFeeBDT))
              ? Math.max(0, Number(patch.consultationFeeBDT))
              : null
            : cur.consultationFeeBDT ?? null,
          patch.followUpFeeBDT !== undefined
            ? patch.followUpFeeBDT !== null &&
              String(patch.followUpFeeBDT) !== '' &&
              Number.isFinite(Number(patch.followUpFeeBDT))
              ? Math.max(0, Number(patch.followUpFeeBDT))
              : null
            : cur.followUpFeeBDT ?? null,
          patch.roomNumber !== undefined ? patch.roomNumber || null : cur.roomNumber || null,
          JSON.stringify(
            patch.certifications !== undefined
              ? patch.certifications
              : cur.certifications || []
          ),
          patch.shift ?? cur.shift ?? 'full_day',
          patch.status ?? cur.status ?? 'active',
          patch.designation !== undefined ? patch.designation || null : cur.designation || null,
          nextIsEvaluationAssistant,
        ]
      );

      const updated = mapUserRow(res.rows[0]);
      if (patch.branchId && branchId !== cur.branchId) {
        await client.query(
          'UPDATE user_branch_assignments SET is_primary = FALSE WHERE user_id = $1 AND branch_id <> $2',
          [updated.id, branchId]
        );
        await client.query(
          `
          INSERT INTO user_branch_assignments (id, user_id, branch_id, is_primary)
          VALUES ($1, $2, $3, TRUE)
          ON CONFLICT (user_id, branch_id) DO UPDATE SET is_primary = TRUE
          `,
          [`uba-${crypto.randomBytes(4).toString('hex')}`, updated.id, branchId]
        );
      }
      if (cur.role !== updated.role) {
        await pgLogSecurityEvent(
          actor,
          'ROLE_CHANGED',
          `Changed role of ${updated.name} from ${cur.role} to ${updated.role}`,
          'success',
          ipAddress,
          'Clinical CRM Console',
          client
        );
      }
      await pgLogAuditEvent(
        actor,
        'USER_UPDATED',
        'user',
        updated.id,
        `Updated staff profile for ${updated.name}`,
        ipAddress,
        client
      );
      return updated;
    });
  },

  async toggleUserStatus(
    id: string,
    status: 'active' | 'inactive' | 'suspended',
    reason: string | undefined,
    actor: User,
    ipAddress: string
  ): Promise<User | null> {
    return withPgTransaction(async (client) => {
      const res = await client.query(
        'UPDATE users SET status = $2, updated_at = NOW() WHERE id = $1 RETURNING *',
        [id, status]
      );
      if (res.rows.length === 0) return null;
      const updated = mapUserRow(res.rows[0]);
      await pgLogSecurityEvent(
        actor,
        'STATUS_CHANGED',
        `Updated account status for ${updated.name} to ${status.toUpperCase()}${reason ? ` (${reason})` : ''}`,
        'success',
        ipAddress,
        'Clinical CRM Console',
        client
      );
      await pgLogAuditEvent(
        actor,
        'USER_STATUS_TOGGLED',
        'user',
        updated.id,
        `Status of ${updated.name} changed to ${status}`,
        ipAddress,
        client
      );
      return updated;
    });
  },

  async resetUserPassword(
    id: string,
    requestedTempPassword: string | undefined,
    actor: User,
    ipAddress: string
  ): Promise<{ user: User; tempPassword: string } | null> {
    await ensureUsersPasswordChangedAtColumn();
    return withPgTransaction(async (client) => {
      const tempPassword = requestedTempPassword || `Suoxi@${crypto.randomInt(1000, 9999)}`;
      const hash = await argon2.hash(tempPassword);
      const res = await client.query(
        `
        UPDATE users
        SET password_hash = $2, must_change_password = TRUE, password_changed_at = NOW(), updated_at = NOW()
        WHERE id = $1
        RETURNING *
        `,
        [id, hash]
      );
      if (res.rows.length === 0) return null;
      const user = mapUserRow(res.rows[0]);
      await pgLogSecurityEvent(
        actor,
        'PASSWORD_RESET',
        `Administrative temporary password reset issued for ${user.name}`,
        'success',
        ipAddress,
        'Clinical CRM Console',
        client
      );
      await pgLogAuditEvent(
        actor,
        'USER_PASSWORD_RESET',
        'user',
        user.id,
        `Issued administrative password reset for ${user.name}`,
        ipAddress,
        client
      );
      return { user, tempPassword };
    });
  },

  // ---------------------------------------------------------------------------
  // Clinic Roles, Duty Rosters & Security Logs
  // ---------------------------------------------------------------------------
  async listRoles(): Promise<ClinicRoleDefinition[]> {
    const res = await pgQuery(`
      SELECT r.*, COALESCE(u.cnt, 0) AS user_count
      FROM clinic_roles r
      LEFT JOIN (
        SELECT role, COUNT(*)::int AS cnt FROM users GROUP BY role
      ) u ON u.role = r.id
      ORDER BY r.is_system_role DESC, r.name ASC
    `);
    return res.rows.map((row) => ({
      id: row.id as UserRole,
      name: String(row.name),
      nameBn: row.name_bn ? String(row.name_bn) : undefined,
      description: String(row.description || ''),
      userCount: toNumber(row.user_count, 0),
      permissions: Array.isArray(row.permissions) ? (row.permissions as string[]) : [],
      isSystemRole: row.is_system_role !== false,
    }));
  },

  async createRole(
    input: {
      id?: string;
      name: string;
      nameBn?: string;
      description?: string;
      permissions?: string[];
    },
    actor: User,
    ipAddress: string
  ): Promise<ClinicRoleDefinition> {
    return withPgTransaction(async (client) => {
      const cleanName = String(input.name || '').trim();
      if (!cleanName || cleanName.length < 2) {
        const err = new Error('Role name must be at least 2 characters') as Error & { statusCode?: number; code?: string };
        err.statusCode = 400;
        err.code = 'VALIDATION_ERROR';
        throw err;
      }

      const rawSlug = (input.id || cleanName)
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 44);
      const roleId = rawSlug || `role_${crypto.randomBytes(3).toString('hex')}`;

      const dup = await client.query('SELECT id FROM clinic_roles WHERE id = $1 OR LOWER(name) = LOWER($2) LIMIT 1', [
        roleId,
        cleanName,
      ]);
      if (dup.rows.length > 0) {
        const err = new Error(`A role with ID '${roleId}' or name '${cleanName}' already exists`) as Error & {
          statusCode?: number;
          code?: string;
        };
        err.statusCode = 409;
        err.code = 'ROLE_EXISTS';
        throw err;
      }

      const permissions = Array.isArray(input.permissions)
        ? Array.from(new Set(input.permissions.map((p) => String(p).trim()).filter(Boolean)))
        : [];

      const res = await client.query(
        `
        INSERT INTO clinic_roles (id, name, name_bn, description, permissions, is_system_role, updated_at)
        VALUES ($1, $2, $3, $4, $5::jsonb, FALSE, NOW())
        RETURNING *
        `,
        [
          roleId,
          cleanName,
          input.nameBn ? String(input.nameBn).trim() : null,
          String(input.description || '').trim(),
          JSON.stringify(permissions),
        ]
      );
      const row = res.rows[0];

      await pgLogSecurityEvent(
        actor,
        'PERMISSION_OVERRIDE',
        `Created custom clinic role '${cleanName}' (${roleId}) with ${permissions.length} permission(s)`,
        'success',
        ipAddress,
        'Clinical CRM Console',
        client
      );
      await pgLogAuditEvent(
        actor,
        'ROLE_CREATED',
        'role',
        roleId,
        `Created custom role ${cleanName}`,
        ipAddress,
        client
      );

      return {
        id: row.id as UserRole,
        name: String(row.name),
        nameBn: row.name_bn ? String(row.name_bn) : undefined,
        description: String(row.description || ''),
        userCount: 0,
        permissions: Array.isArray(row.permissions) ? (row.permissions as string[]) : [],
        isSystemRole: false,
      };
    });
  },

  async updateRole(
    id: string,
    patch: { name?: string; nameBn?: string; permissions?: string[]; description?: string },
    actor: User,
    ipAddress: string
  ): Promise<ClinicRoleDefinition | null> {
    return withPgTransaction(async (client) => {
      const existing = await client.query('SELECT * FROM clinic_roles WHERE id = $1 FOR UPDATE', [id]);
      if (existing.rows.length === 0) return null;
      const cur = existing.rows[0];

      const nextName = patch.name !== undefined ? String(patch.name).trim() || String(cur.name) : String(cur.name);
      const nextNameBn =
        patch.nameBn !== undefined ? (patch.nameBn ? String(patch.nameBn).trim() : null) : cur.name_bn;
      const nextDescription = patch.description !== undefined ? String(patch.description).trim() : String(cur.description || '');
      let nextPermissions = Array.isArray(patch.permissions)
        ? Array.from(new Set(patch.permissions.map((p) => String(p).trim()).filter(Boolean)))
        : Array.isArray(cur.permissions)
        ? (cur.permissions as string[])
        : [];

      if (id === 'super_admin') {
        nextPermissions = ['*'];
      }

      const res = await client.query(
        `
        UPDATE clinic_roles
        SET name = $2, name_bn = $3, permissions = $4::jsonb, description = $5, updated_at = NOW()
        WHERE id = $1
        RETURNING *
        `,
        [id, nextName, nextNameBn, JSON.stringify(nextPermissions), nextDescription]
      );

      const cntRes = await client.query('SELECT COUNT(*)::int AS cnt FROM users WHERE role = $1', [id]);
      const row = res.rows[0];
      await pgLogSecurityEvent(
        actor,
        'PERMISSION_OVERRIDE',
        `Updated RBAC permission schema for role ${row.name} (${nextPermissions.length} permissions)`,
        'success',
        ipAddress,
        'Clinical CRM Console',
        client
      );
      await pgLogAuditEvent(
        actor,
        'ROLE_PERMISSIONS_UPDATED',
        'role',
        id,
        `Updated permissions for ${row.name}`,
        ipAddress,
        client
      );

      return {
        id: row.id as UserRole,
        name: String(row.name),
        nameBn: row.name_bn ? String(row.name_bn) : undefined,
        description: String(row.description || ''),
        userCount: toNumber(cntRes.rows[0]?.cnt, 0),
        permissions: Array.isArray(row.permissions) ? (row.permissions as string[]) : [],
        isSystemRole: row.is_system_role !== false,
      };
    });
  },

  async deleteRole(id: string, actor: User, ipAddress: string): Promise<{ deleted: boolean; id: string } | null> {
    return withPgTransaction(async (client) => {
      const existing = await client.query('SELECT * FROM clinic_roles WHERE id = $1 FOR UPDATE', [id]);
      if (existing.rows.length === 0) return null;
      const row = existing.rows[0];

      if (row.is_system_role !== false) {
        const err = new Error(`System role '${row.name}' cannot be deleted`) as Error & {
          statusCode?: number;
          code?: string;
        };
        err.statusCode = 400;
        err.code = 'SYSTEM_ROLE_PROTECTED';
        throw err;
      }

      const cntRes = await client.query('SELECT COUNT(*)::int AS cnt FROM users WHERE role = $1', [id]);
      const assignedCount = toNumber(cntRes.rows[0]?.cnt, 0);
      if (assignedCount > 0) {
        const err = new Error(
          `Cannot delete '${row.name}' because ${assignedCount} staff account(s) are currently assigned to it. Reassign them first.`
        ) as Error & { statusCode?: number; code?: string };
        err.statusCode = 409;
        err.code = 'ROLE_IN_USE';
        throw err;
      }

      await client.query('DELETE FROM clinic_roles WHERE id = $1', [id]);

      await pgLogSecurityEvent(
        actor,
        'PERMISSION_OVERRIDE',
        `Deleted custom clinic role '${row.name}' (${id})`,
        'success',
        ipAddress,
        'Clinical CRM Console',
        client
      );
      await pgLogAuditEvent(
        actor,
        'ROLE_DELETED',
        'role',
        id,
        `Deleted custom role ${row.name}`,
        ipAddress,
        client
      );

      return { deleted: true, id };
    });
  },

  async getUserPermissionOverrides(userId: string): Promise<UserPermissionOverrides | null> {
    const userRes = await pgQuery('SELECT * FROM users WHERE id = $1 LIMIT 1', [userId]);
    if (userRes.rows.length === 0) return null;
    const user = mapUserRow(userRes.rows[0]);

    const [roleRes, ovRes, effectiveSet] = await Promise.all([
      pgQuery<{ permissions: unknown }>('SELECT permissions FROM clinic_roles WHERE id = $1 LIMIT 1', [user.role]),
      pgQuery<{ permission_code: string; effect: 'allow' | 'deny' }>(
        'SELECT permission_code, effect FROM user_permission_overrides WHERE user_id = $1',
        [userId]
      ),
      resolveEffectivePermissions(user),
    ]);

    const rolePermsRaw = roleRes.rows[0]?.permissions;
    const rolePermissions = Array.isArray(rolePermsRaw) ? rolePermsRaw.map((p) => String(p)) : [];
    const allow = ovRes.rows.filter((r) => r.effect === 'allow').map((r) => r.permission_code);
    const deny = ovRes.rows.filter((r) => r.effect === 'deny').map((r) => r.permission_code);

    return {
      userId: user.id,
      role: user.role,
      rolePermissions,
      allow,
      deny,
      effectivePermissions: Array.from(effectiveSet),
    };
  },

  async setUserPermissionOverrides(
    userId: string,
    overrides: { allow?: string[]; deny?: string[]; reason?: string },
    actor: User,
    ipAddress: string
  ): Promise<UserPermissionOverrides | null> {
    const updatedUser = await withPgTransaction(async (client) => {
      const userRes = await client.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [userId]);
      if (userRes.rows.length === 0) return null;
      const user = mapUserRow(userRes.rows[0]);

      const allowSet = new Set((overrides.allow || []).map((p) => String(p).trim()).filter(Boolean));
      const denySet = new Set((overrides.deny || []).map((p) => String(p).trim()).filter(Boolean));
      // Deny takes precedence if the same key appeared in both
      for (const d of denySet) {
        allowSet.delete(d);
      }

      await client.query('DELETE FROM user_permission_overrides WHERE user_id = $1', [userId]);

      const entries: Array<{ code: string; effect: 'allow' | 'deny' }> = [
        ...Array.from(allowSet).map((code) => ({ code, effect: 'allow' as const })),
        ...Array.from(denySet).map((code) => ({ code, effect: 'deny' as const })),
      ];

      for (const entry of entries) {
        await client.query(
          `
          INSERT INTO user_permission_overrides (id, user_id, permission_code, effect, reason, granted_by, created_at, updated_at)
          VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())
          `,
          [
            `upo-${crypto.randomBytes(6).toString('hex')}`,
            userId,
            entry.code,
            entry.effect,
            overrides.reason || 'Admin User Permission Override',
            actor.id,
          ]
        );
      }

      await pgLogSecurityEvent(
        actor,
        'PERMISSION_OVERRIDE',
        `Updated individual permission overrides for ${user.name} (+${allowSet.size} allow, -${denySet.size} deny)`,
        'success',
        ipAddress,
        'Clinical CRM Console',
        client
      );
      await pgLogAuditEvent(
        actor,
        'USER_PERMISSION_OVERRIDE',
        'user',
        userId,
        `Updated custom permission overrides for ${user.name}`,
        ipAddress,
        client
      );

      return user;
    });

    if (!updatedUser) return null;
    return this.getUserPermissionOverrides(userId);
  },

  async listRosters(filters: { branchId?: string; date?: string; role?: string }): Promise<StaffDutyRoster[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filters.branchId && filters.branchId !== 'all') {
      params.push(filters.branchId);
      conditions.push(`branch_id = $${params.length}`);
    }
    if (filters.date) {
      params.push(filters.date);
      conditions.push(`duty_date = $${params.length}::date`);
    }
    if (filters.role && filters.role !== 'all') {
      params.push(filters.role);
      conditions.push(`role = $${params.length}`);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const res = await pgQuery(`SELECT * FROM staff_duty_roster ${where} ORDER BY duty_date DESC, created_at DESC`, params);
    return res.rows.map((r) => ({
      id: String(r.id),
      staffId: String(r.staff_id),
      staffName: String(r.staff_name),
      role: r.role as UserRole,
      branchId: String(r.branch_id),
      branchName: String(r.branch_name || ''),
      date: toDateOnly(r.duty_date),
      shift: r.shift as StaffDutyRoster['shift'],
      roomNumber: r.room_number ? String(r.room_number) : undefined,
      assignedDoctorName: r.assigned_doctor_name ? String(r.assigned_doctor_name) : undefined,
      notes: r.notes ? String(r.notes) : undefined,
    }));
  },

  async upsertRoster(input: {
    staffId: string;
    branchId?: string;
    date: string;
    shift: StaffDutyRoster['shift'];
    roomNumber?: string;
    notes?: string;
    assignedDoctorName?: string;
  }): Promise<{ roster: StaffDutyRoster; created: boolean }> {
    return withPgTransaction(async (client) => {
      const staffRes = await client.query('SELECT id, name, role, branch_id FROM users WHERE id = $1', [input.staffId]);
      const staff = staffRes.rows[0];
      const branch = await pgRequireBranch(
        input.branchId || (staff?.branch_id ? String(staff.branch_id) : undefined),
        client
      );

      const existingRes = await client.query(
        'SELECT * FROM staff_duty_roster WHERE staff_id = $1 AND duty_date = $2::date FOR UPDATE',
        [input.staffId, input.date]
      );

      if (existingRes.rows.length > 0) {
        const cur = existingRes.rows[0];
        const upd = await client.query(
          `
          UPDATE staff_duty_roster
          SET shift = $2, room_number = $3, notes = $4, assigned_doctor_name = $5,
              branch_id = $6, branch_name = $7
          WHERE id = $1
          RETURNING *
          `,
          [
            cur.id,
            input.shift,
            input.roomNumber ?? cur.room_number,
            input.notes ?? cur.notes,
            input.assignedDoctorName ?? cur.assigned_doctor_name,
            branch.id,
            branch.name,
          ]
        );
        const r = upd.rows[0];
        return {
          created: false,
          roster: {
            id: String(r.id),
            staffId: String(r.staff_id),
            staffName: String(r.staff_name),
            role: r.role as UserRole,
            branchId: String(r.branch_id),
            branchName: String(r.branch_name),
            date: toDateOnly(r.duty_date),
            shift: r.shift as StaffDutyRoster['shift'],
            roomNumber: r.room_number ? String(r.room_number) : undefined,
            assignedDoctorName: r.assigned_doctor_name ? String(r.assigned_doctor_name) : undefined,
            notes: r.notes ? String(r.notes) : undefined,
          },
        };
      }

      const id = `rst-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex')}`;
      const ins = await client.query(
        `
        INSERT INTO staff_duty_roster (
          id, staff_id, staff_name, role, branch_id, branch_name, duty_date,
          shift, room_number, assigned_doctor_name, notes
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7::date, $8, $9, $10, $11)
        RETURNING *
        `,
        [
          id,
          input.staffId,
          staff ? String(staff.name) : 'Staff Member',
          staff ? String(staff.role) : 'therapist',
          branch.id,
          branch.name,
          input.date,
          input.shift,
          input.roomNumber || null,
          input.assignedDoctorName || null,
          input.notes || null,
        ]
      );
      const r = ins.rows[0];
      return {
        created: true,
        roster: {
          id: String(r.id),
          staffId: String(r.staff_id),
          staffName: String(r.staff_name),
          role: r.role as UserRole,
          branchId: String(r.branch_id),
          branchName: String(r.branch_name),
          date: toDateOnly(r.duty_date),
          shift: r.shift as StaffDutyRoster['shift'],
          roomNumber: r.room_number ? String(r.room_number) : undefined,
          assignedDoctorName: r.assigned_doctor_name ? String(r.assigned_doctor_name) : undefined,
          notes: r.notes ? String(r.notes) : undefined,
        },
      };
    });
  },

  async listSecurityLogs(filters: { action?: string; status?: string; search?: string }): Promise<UserSecurityLog[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filters.action && filters.action !== 'all') {
      params.push(filters.action);
      conditions.push(`action = $${params.length}`);
    }
    if (filters.status && filters.status !== 'all') {
      params.push(filters.status);
      conditions.push(`status = $${params.length}`);
    }
    if (filters.search && filters.search.trim()) {
      params.push(`%${filters.search.trim().toLowerCase()}%`);
      const p = `$${params.length}`;
      conditions.push(`(LOWER(user_name) LIKE ${p} OR LOWER(details) LIKE ${p} OR ip_address LIKE ${p})`);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const res = await pgQuery(
      `SELECT * FROM user_security_logs ${where} ORDER BY occurred_at DESC LIMIT 250`,
      params
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      userName: String(r.user_name),
      role: r.role as UserRole,
      action: r.action as UserSecurityLog['action'],
      ipAddress: String(r.ip_address || ''),
      deviceInfo: String(r.device_info || ''),
      status: r.status as UserSecurityLog['status'],
      details: String(r.details || ''),
      timestamp: toIsoString(r.occurred_at),
    }));
  },
};
