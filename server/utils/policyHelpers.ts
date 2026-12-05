import net from 'node:net';
import type { ClinicSchedulingSettings } from '../../src/types/index.ts';

export function getDhakaTodayIso(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days));
  return dt.toISOString().slice(0, 10);
}

export function timeToMinutes(timeStr: string): number {
  const parts = String(timeStr || '00:00').split(':');
  const h = Number.parseInt(parts[0] || '0', 10);
  const m = Number.parseInt(parts[1] || '0', 10);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

export function minutesToTime(minutes: number): string {
  const safe = Math.max(0, Math.floor(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function maskPhoneNumber(phone: string | undefined | null): string {
  const raw = String(phone || '').trim();
  if (!raw) return '';
  if (raw.includes('****') || raw.includes('***')) return raw;
  const digitsOnly = raw.replace(/\s+/g, '');
  if (digitsOnly.length <= 6) {
    return `${digitsOnly.slice(0, 2)}***`;
  }
  const keepStart = digitsOnly.startsWith('+880') ? 6 : digitsOnly.startsWith('880') ? 5 : 3;
  const keepEnd = 3;
  if (digitsOnly.length <= keepStart + keepEnd) {
    return `${digitsOnly.slice(0, 3)}***${digitsOnly.slice(-2)}`;
  }
  const maskedLen = Math.max(3, digitsOnly.length - keepStart - keepEnd);
  return `${digitsOnly.slice(0, keepStart)}${'*'.repeat(Math.min(5, maskedLen))}${digitsOnly.slice(-keepEnd)}`;
}

export function isMaskedPhone(phone: string | undefined | null): boolean {
  return String(phone || '').includes('*');
}

export function validateSchedulingPolicy(params: {
  appointmentDate: string;
  appointmentTime: string;
  durationMinutes?: number;
  settings: ClinicSchedulingSettings;
}):
  | { valid: true; normalizedTime: string; durationMinutes: number }
  | { valid: false; code: string; message: string } {
  const { appointmentDate, appointmentTime, settings } = params;
  const durationMinutes = Math.max(
    10,
    Number(params.durationMinutes || settings.defaultSlotDurationMinutes || 30)
  );

  // 1. Validate Advance Booking Window (days ahead from Dhaka today)
  const maxDays = Math.max(1, Number(settings.maxAdvanceBookingDays || 30));
  const todayIso = getDhakaTodayIso();
  const [ty, tm, td] = todayIso.split('-').map(Number);
  const [ay, am, ad] = String(appointmentDate || '').split('-').map(Number);
  if (Number.isFinite(ay) && Number.isFinite(am) && Number.isFinite(ad)) {
    const todayUtc = Date.UTC(ty, tm - 1, td);
    const targetUtc = Date.UTC(ay, am - 1, ad);
    const diffDays = Math.round((targetUtc - todayUtc) / 86_400_000);
    if (diffDays > maxDays) {
      return {
        valid: false,
        code: 'ADVANCE_BOOKING_LIMIT',
        message: `Cannot book appointments more than ${maxDays} days in advance (Clinic Booking Policy).`,
      };
    }
  }

  // 2. Validate Clinic Operating Hours
  const openTime = settings.operatingStartTime || '09:00';
  const closeTime = settings.operatingEndTime || '20:30';
  const openMins = timeToMinutes(openTime);
  const closeMins = timeToMinutes(closeTime);
  const startMins = timeToMinutes(appointmentTime);

  if (closeMins > openMins) {
    if (startMins < openMins || startMins + durationMinutes > closeMins) {
      return {
        valid: false,
        code: 'OUTSIDE_OPERATING_HOURS',
        message: `Selected time (${appointmentTime}, ${durationMinutes}m) is outside clinic operating hours (${openTime}–${closeTime}).`,
      };
    }
  }

  return {
    valid: true,
    normalizedTime: minutesToTime(startMins),
    durationMinutes,
  };
}

export function validateDiscountPolicy(params: {
  grossSubtotal: number;
  totalLineDiscount: number;
  invoiceDiscount: number;
  maxDiscountPercentWithoutApproval: number;
  actorRole: string;
  canApproveUnlimitedDiscount?: boolean;
  managerApprovalReason?: string;
}):
  | { allowed: true; discountPercent: number }
  | { allowed: false; code: string; message: string; discountPercent: number } {
  const gross = Math.max(0, Number(params.grossSubtotal || 0));
  const totalDiscount = Math.max(0, Number(params.totalLineDiscount || 0)) + Math.max(0, Number(params.invoiceDiscount || 0));
  const discountPercent = gross > 0 ? Number(((totalDiscount / gross) * 100).toFixed(2)) : 0;
  const maxAllowed = Math.max(0, Number(params.maxDiscountPercentWithoutApproval ?? 5));

  const role = String(params.actorRole || '').toLowerCase();
  const isApprover =
    params.canApproveUnlimitedDiscount !== undefined
      ? Boolean(params.canApproveUnlimitedDiscount) || role === 'super_admin'
      : role === 'super_admin' || role === 'admin_manager';

  if (discountPercent > maxAllowed && !isApprover) {
    return {
      allowed: false,
      code: 'DISCOUNT_APPROVAL_REQUIRED',
      discountPercent,
      message: `Discount of ${discountPercent}% exceeds the ${maxAllowed}% self-approval threshold. Manager or Super Admin authorization is required.`,
    };
  }

  return { allowed: true, discountPercent };
}

export function probeTcpPort(
  host: string,
  port: number,
  timeoutMs = 2000
): Promise<{ reachable: boolean; latencyMs?: number; error?: string }> {
  return new Promise((resolve) => {
    const trimmedHost = String(host || '').trim();
    if (!trimmedHost || !Number.isFinite(port) || port <= 0 || port > 65535) {
      resolve({ reachable: false, error: 'Invalid host or port' });
      return;
    }
    // Block loopback/link-local/private targets to prevent internal port scanning
    const lower = trimmedHost.toLowerCase();
    if (
      lower === 'localhost' ||
      lower === '127.0.0.1' ||
      lower === '0.0.0.0' ||
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('169.254.') ||
      lower.startsWith('10.') ||
      lower.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(lower)
    ) {
      resolve({ reachable: false, error: 'Private or loopback host blocked' });
      return;
    }

    const startedAt = Date.now();
    const socket = new net.Socket();
    let settled = false;

    const finish = (res: { reachable: boolean; latencyMs?: number; error?: string }) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(res);
    };

    socket.setTimeout(timeoutMs);
    socket.on('connect', () => {
      finish({ reachable: true, latencyMs: Date.now() - startedAt });
    });
    socket.on('timeout', () => {
      finish({ reachable: false, error: 'Connection timed out' });
    });
    socket.on('error', (err) => {
      finish({ reachable: false, error: err.message });
    });

    try {
      socket.connect(port, trimmedHost);
    } catch (err) {
      finish({ reachable: false, error: err instanceof Error ? err.message : 'Socket error' });
    }
  });
}

export function sqlLiteral(val: unknown, isJson = false): string {
  if (val === null || val === undefined) return 'NULL';
  if (isJson || (typeof val === 'object' && !(val instanceof Date))) {
    const serialized = JSON.stringify(val);
    return `'${serialized.replace(/'/g, "''")}'::jsonb`;
  }
  if (val instanceof Date) {
    return `'${val.toISOString().replace(/'/g, "''")}'`;
  }
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'NULL';
  return `'${String(val).replace(/'/g, "''")}'`;
}
