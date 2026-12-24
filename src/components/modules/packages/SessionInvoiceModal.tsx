import React, { useEffect, useMemo, useState } from 'react';
import { Printer, X } from 'lucide-react';
import type {
  Invoice,
  PackageDeduction,
  Patient,
  TreatmentPackage,
} from '../../../types/index.ts';
import { api } from '../../../api/client.ts';
import { useApp } from '../../../context/AppContext.tsx';
import { encodeCode128B } from '../../../utils/barcode.ts';

interface SessionInvoiceModalProps {
  /** Primary package when launched from Packages & Sessions */
  pkg?: TreatmentPackage | null;
  /** All patient packages available in memory so sibling treatments on the same invoice/patient group cleanly */
  allPackages?: TreatmentPackage[];
  /** Optional invoice when launched from Invoices & Receipts */
  invoice?: Invoice | null;
  deductions?: PackageDeduction[];
  patient?: Patient | null;
  onClose: () => void;
}

function formatInvoiceDate(dateStr?: string): string {
  if (!dateStr) return '—';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    const months = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December',
    ];
    return `${months[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
  } catch {
    return dateStr;
  }
}

export const SessionInvoiceModal: React.FC<SessionInvoiceModalProps> = ({
  pkg,
  allPackages,
  invoice,
  patient,
  onClose,
}) => {
  const { currentUser } = useApp();
  const [fetchedPatient, setFetchedPatient] = useState<Patient | null>(null);
  const [fetchedInvoice, setFetchedInvoice] = useState<Invoice | null>(null);
  const [fetchedPackages, setFetchedPackages] = useState<TreatmentPackage[] | null>(null);
  const [scope, setScope] = useState<'invoice' | 'patient'>('invoice');

  const targetPatientId = pkg?.patientId || invoice?.patientId || '';
  const targetInvoiceId = pkg?.invoiceId || invoice?.id || '';

  useEffect(() => {
    setScope('invoice');
    setFetchedPatient(null);
    setFetchedInvoice(null);
    setFetchedPackages(null);
    if (!targetPatientId) return;

    if (!patient || !patient.phone) {
      api.patients
        .getById(targetPatientId)
        .then((res) => {
          if (res?.patient) setFetchedPatient(res.patient);
        })
        .catch(() => {
          // Non-fatal: roles with limited patient read still render invoice
        });
    }

    if (!invoice && targetInvoiceId) {
      api.invoices
        .list({ patientId: targetPatientId })
        .then((list) => {
          const matched = (list || []).find((inv) => inv.id === targetInvoiceId);
          if (matched) setFetchedInvoice(matched);
        })
        .catch(() => {
          // Non-fatal fallback
        });
    }

    if (!allPackages || allPackages.length === 0) {
      api.packages
        .list(targetPatientId)
        .then((list) => {
          if (Array.isArray(list)) setFetchedPackages(list);
        })
        .catch(() => {
          // Non-fatal fallback
        });
    }
  }, [targetPatientId, targetInvoiceId, patient, invoice, allPackages]);

  const patientPackagesPool = useMemo(() => {
    const source = allPackages && allPackages.length > 0 ? allPackages : fetchedPackages || [];
    if (!targetPatientId) return pkg ? [pkg] : [];
    const byPatient = source.filter((p) => p.patientId === targetPatientId);
    if (pkg && !byPatient.some((p) => p.id === pkg.id)) {
      return [pkg, ...byPatient];
    }
    return byPatient;
  }, [allPackages, fetchedPackages, targetPatientId, pkg]);

  const invoiceScopedPackages = useMemo(() => {
    if (!targetInvoiceId) return pkg ? [pkg] : [];
    const matched = patientPackagesPool.filter((p) => p.invoiceId === targetInvoiceId);
    return matched.length > 0 ? matched : pkg ? [pkg] : [];
  }, [patientPackagesPool, targetInvoiceId, pkg]);

  const activeRows = useMemo(() => {
    const selectedPackages =
      scope === 'patient'
        ? patientPackagesPool
        : invoiceScopedPackages.length > 0
        ? invoiceScopedPackages
        : patientPackagesPool;

    if (selectedPackages.length > 0) {
      return selectedPackages.map((p) => {
        const total = Math.max(0, Number(p.totalSessions) || 0);
        const completed = Math.max(0, Number(p.completedSessions) || 0);
        const remaining = Math.max(
          0,
          p.remainingSessions !== undefined ? Number(p.remainingSessions) : total - completed
        );
        return {
          key: p.id,
          serviceName: p.packageName,
          total,
          completed,
          remaining,
        };
      });
    }

    // Fallback: if launched from an Invoice that doesn't yet have separate package records,
    // render its non-product treatment items as clean session rows.
    const activeInv = invoice || fetchedInvoice;
    if (activeInv && Array.isArray(activeInv.items)) {
      return activeInv.items
        .filter((item) => item.itemType !== 'product')
        .map((item, idx) => {
          const total = Math.max(1, Number(item.quantity ?? 1));
          return {
            key: item.id || `item-${idx}`,
            serviceName: item.description,
            total,
            completed: 0,
            remaining: total,
          };
        });
    }

    return [];
  }, [scope, patientPackagesPool, invoiceScopedPackages, invoice, fetchedInvoice]);

  const hasMultipleInvoicesForPatient = useMemo(() => {
    const ids = new Set(patientPackagesPool.map((p) => p.invoiceId || p.id));
    return ids.size > 1 && invoiceScopedPackages.length < patientPackagesPool.length;
  }, [patientPackagesPool, invoiceScopedPackages]);

  const resolvedInvoice = invoice || fetchedInvoice;
  const resolvedPatient = fetchedPatient || patient || null;

  const patientName = (
    pkg?.patientName ||
    resolvedInvoice?.patientName ||
    resolvedPatient?.name ||
    'Patient'
  ).toUpperCase();
  const patientPhone = resolvedInvoice?.patientPhone || resolvedPatient?.phone || '—';
  const patientGender =
    resolvedInvoice?.patientGender ||
    (resolvedPatient?.gender ? String(resolvedPatient.gender) : '—');
  const patientAge = resolvedInvoice?.patientAge ?? resolvedPatient?.age ?? null;
  const patientIdCode =
    resolvedInvoice?.patientCode ||
    resolvedPatient?.patientIdCode ||
    (targetPatientId ? targetPatientId.replace(/^pat-/, '') : '—');

  const invoiceNo =
    resolvedInvoice?.invoiceNumber ||
    (targetInvoiceId ? targetInvoiceId.toUpperCase() : `SES-${(pkg?.id || 'PASS').slice(-6).toUpperCase()}`);
  const invoiceDate = resolvedInvoice?.createdAt || pkg?.purchaseDate || new Date().toISOString();
  const preparedBy = currentUser?.name || resolvedInvoice?.createdBy || 'Front Desk Officer';
  const logoUrl =
    'https://i0.wp.com/suoxiskincare.com/wp-content/uploads/2025/01/suoxi-hospital-skin-care-logo-1.png';

  const barcode = useMemo(() => encodeCode128B(invoiceNo), [invoiceNo]);

  if (!pkg && !invoice) return null;

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-150 print:p-0 print:m-0 print:bg-white print:static print:block print:overflow-visible session-modal-overlay">
      <div className="bg-white rounded-2xl max-w-4xl w-full border border-slate-200 shadow-2xl overflow-hidden my-4 sm:my-8 flex flex-col max-h-[95vh] print:max-h-none print:m-0 print:border-none print:shadow-none print:w-full print:rounded-none session-modal-card">
        {/* Print Styling — isolates ONLY the Session Invoice and repeats SUOXI IT footer */}
        <style>{`
          @media print {
            @page {
              size: A4 portrait;
              margin: 10mm 12mm 14mm 12mm;
            }
            html, body {
              margin: 0 !important;
              padding: 0 !important;
              background: #ffffff !important;
              color: #000000 !important;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
              overflow: visible !important;
              height: auto !important;
            }
            body * {
              visibility: hidden !important;
            }
            #printable-session-invoice,
            #printable-session-invoice *,
            .session-print-footer-fixed,
            .session-print-footer-fixed * {
              visibility: visible !important;
            }
            .session-modal-overlay,
            .session-modal-card {
              position: static !important;
              background: transparent !important;
              background-color: transparent !important;
              backdrop-filter: none !important;
              -webkit-backdrop-filter: none !important;
              box-shadow: none !important;
              border: none !important;
              border-radius: 0 !important;
              margin: 0 !important;
              padding: 0 !important;
              width: 100% !important;
              max-width: 100% !important;
              height: auto !important;
              overflow: visible !important;
            }
            #printable-session-invoice {
              position: absolute !important;
              left: 0 !important;
              top: 0 !important;
              width: 100% !important;
              min-height: calc(297mm - 24mm) !important;
              height: auto !important;
              display: flex !important;
              flex-direction: column !important;
              justify-content: space-between !important;
              box-sizing: border-box !important;
              margin: 0 !important;
              padding: 0 0 14mm 0 !important;
              background: #ffffff !important;
              box-shadow: none !important;
              border: none !important;
              border-radius: 0 !important;
              overflow: visible !important;
            }
            .session-item-row {
              break-inside: avoid !important;
              page-break-inside: avoid !important;
            }
            .session-print-footer-block {
              margin-top: auto !important;
              width: 100% !important;
              break-inside: avoid !important;
              page-break-inside: avoid !important;
            }
            .session-print-footer-fixed {
              display: block !important;
              position: fixed !important;
              bottom: 0mm !important;
              left: 0 !important;
              right: 0 !important;
              width: 100% !important;
              background: #ffffff !important;
              padding-top: 4px !important;
              padding-bottom: 1mm !important;
              z-index: 9999 !important;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            .session-divider-line {
              display: block !important;
              width: 100% !important;
              height: 1px !important;
              background-color: #0f172a !important;
              border-bottom: 1px solid #0f172a !important;
            }
            .session-footer-line {
              display: block !important;
              width: 100% !important;
              height: 1.5px !important;
              background-color: #0f172a !important;
              border-bottom: 1.5px solid #0f172a !important;
            }
            .session-meta-dash {
              display: block !important;
              background-color: #0f172a !important;
            }
            .session-pink-text {
              color: #E5007D !important;
            }
            .session-watermark {
              opacity: 0.08 !important;
            }
            .session-pill-badge {
              background-color: #ffffff !important;
            }
            .session-patient-icon {
              display: inline-block !important;
              visibility: visible !important;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
          }
          @media screen {
            .session-print-footer-fixed {
              display: none !important;
            }
          }
        `}</style>

        {/* Screen-only Top Action Bar */}
        <div className="bg-slate-900 text-white px-5 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0 print:hidden">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="font-bold text-sm tracking-tight">Session Invoice Preview</span>
            {hasMultipleInvoicesForPatient && (
              <div className="flex items-center bg-slate-800 rounded-lg p-0.5 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setScope('invoice')}
                  className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                    scope === 'invoice'
                      ? 'bg-[#0DA54F] text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  This Invoice ({invoiceScopedPackages.length})
                </button>
                <button
                  type="button"
                  onClick={() => setScope('patient')}
                  className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                    scope === 'patient'
                      ? 'bg-[#0DA54F] text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  All Treatments ({patientPackagesPool.length})
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="px-4 py-1.5 bg-[#E5007D] hover:bg-[#c9006e] text-white rounded-lg text-xs font-bold flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Session Invoice</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              title="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable A4 Session Invoice Sheet */}
        <div
          id="printable-session-invoice"
          className="flex-1 overflow-y-auto p-6 sm:p-12 bg-white text-slate-800 print:p-0 print:overflow-visible print:m-0 relative flex flex-col justify-between min-h-[960px] sm:min-h-[1050px]"
        >
          {/* Top Block */}
          <div>
            {/* 1. TOP HEADER & LOGO */}
            <div className="flex items-center justify-between gap-4 pb-2">
              <div className="w-24 sm:w-28 shrink-0">
                <img
                  src={logoUrl}
                  alt="SUO XI Hospital Logo"
                  className="w-full h-auto object-contain max-h-24"
                  crossOrigin="anonymous"
                />
              </div>

              <div className="flex-1 text-center pr-4 sm:pr-8">
                <h1 className="text-xl sm:text-2xl md:text-3xl font-black text-slate-900 tracking-tight">
                  SUO XI Hospital (Skin Care)
                </h1>
                <p className="text-xs sm:text-sm font-medium text-slate-800 mt-1">
                  Phone: +8809613002003, www.suoxiskincare.com
                </p>
                <p className="text-[11px] sm:text-xs text-slate-700 font-medium mt-0.5">
                  122 Priyangon Faizunnessa Business Center, 3rd Floor (Lift-2), Kakrail Road, Dhaka-1217
                </p>
              </div>
            </div>

            {/* 2. DIVIDER LINE WITH CENTERED "Session Invoice" PILL */}
            <div className="relative w-full my-4 flex items-center justify-center">
              <div
                className="w-full h-[1px] bg-slate-900 session-divider-line"
                style={{ backgroundColor: '#0f172a', height: '1px' }}
              />
              <span
                className="absolute px-5 py-0.5 bg-white border border-slate-900 rounded-full text-xs sm:text-[13px] font-medium text-slate-900 tracking-wide session-pill-badge"
                style={{ backgroundColor: '#ffffff' }}
              >
                Session Invoice
              </span>
            </div>

            {/* 3. ISSUED TO (LEFT) & BARCODE + INVOICE META (RIGHT) */}
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-6 mb-7 mt-2">
              <div className="space-y-1">
                <p className="text-sm font-bold text-slate-900">Issued To:</p>
                <h2
                  className="text-xl sm:text-2xl font-black text-[#E5007D] session-pink-text tracking-tight"
                  style={{ color: '#E5007D' }}
                >
                  {patientName}
                </h2>

                <div className="space-y-1.5 pt-1 text-xs sm:text-sm text-slate-800 font-medium">
                  <div className="flex items-center gap-2">
                    <svg
                      viewBox="0 0 24 24"
                      width="18"
                      height="18"
                      className="w-4 h-4 shrink-0 inline-block align-middle session-patient-icon"
                      style={{ minWidth: '16px', minHeight: '16px' }}
                    >
                      <circle cx="12" cy="12" r="11" fill="#E5007D" stroke="#E5007D" strokeWidth="1" />
                      <path
                        d="M8.5 9.5c.8 1.6 2 2.8 3.6 3.6l1.2-1.2c.2-.2.5-.2.7-.1.8.3 1.6.4 2.5.4.4 0 .7.3.7.7v2.4c0 .4-.3.7-.7.7-6 0-10.8-4.8-10.8-10.8 0-.4.3-.7.7-.7h2.4c.4 0 .7.3.7.7 0 .9.1 1.7.4 2.5.1.2 0 .5-.1.7L8.5 9.5z"
                        fill="#FFFFFF"
                      />
                    </svg>
                    <span>{patientPhone}</span>
                  </div>

                  <div className="flex items-center gap-2">
                    <svg
                      viewBox="0 0 24 24"
                      width="18"
                      height="18"
                      className="w-4 h-4 shrink-0 inline-block align-middle session-patient-icon"
                      style={{ minWidth: '16px', minHeight: '16px' }}
                    >
                      <circle cx="12" cy="12" r="11" fill="#E5007D" stroke="#E5007D" strokeWidth="1" />
                      <path
                        d="M12 6.5a3 3 0 100 6 3 3 0 000-6zM7.2 17.5c.9-2.2 2.8-3.5 4.8-3.5s3.9 1.3 4.8 3.5c.2.4-.1.8-.5.8H7.7c-.4 0-.7-.4-.5-.8z"
                        fill="#FFFFFF"
                      />
                    </svg>
                    <span className="capitalize">{patientGender}</span>
                  </div>

                  <div className="flex items-center gap-2">
                    <svg
                      viewBox="0 0 24 24"
                      width="18"
                      height="18"
                      className="w-4 h-4 shrink-0 inline-block align-middle session-patient-icon"
                      style={{ minWidth: '16px', minHeight: '16px' }}
                    >
                      <circle cx="12" cy="12" r="11" fill="#E5007D" stroke="#E5007D" strokeWidth="1" />
                      <path
                        d="M7 10h10M7 13h6M9 7v2M15 7v2M6.5 9h11a1 1 0 011 1v7a1 1 0 01-1 1h-11a1 1 0 01-1-1v-7a1 1 0 011-1z"
                        stroke="#FFFFFF"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        fill="none"
                      />
                    </svg>
                    <span>{patientAge !== null ? `${patientAge}Y` : '—'}</span>
                  </div>
                </div>
              </div>

              {/* Scannable Code 128B Barcode + Invoice Meta */}
              <div className="text-left sm:text-right flex flex-col sm:items-end space-y-1">
                <svg
                  viewBox={`0 0 ${barcode.totalWidth} 44`}
                  className="h-11 w-44 sm:w-48 max-w-full"
                  preserveAspectRatio="none"
                  role="img"
                  aria-label={`Barcode for ${invoiceNo}`}
                >
                  <rect x="0" y="0" width={barcode.totalWidth} height="44" fill="#FFFFFF" />
                  {barcode.bars.map((bar, i) => (
                    <rect
                      key={i}
                      x={bar.x}
                      y="0"
                      width={bar.width}
                      height="44"
                      fill="#000000"
                    />
                  ))}
                </svg>

                <p className="text-xs sm:text-sm font-medium text-slate-800 pt-0.5">
                  Invoice No : <span className="font-semibold text-slate-900">{invoiceNo}</span>
                </p>
                <p className="text-xs sm:text-sm font-medium text-slate-800">
                  Invoice Date : <span className="font-semibold text-slate-900">{formatInvoiceDate(invoiceDate)}</span>
                </p>

                <div
                  className="w-7 h-[3px] bg-slate-900 rounded-xs my-1.5 sm:ml-auto session-meta-dash"
                  style={{ backgroundColor: '#0f172a' }}
                />

                <div className="text-base sm:text-xl text-slate-900 font-bold pt-0.5">
                  <span>Patient ID: </span>
                  <span className="font-medium text-slate-900">{patientIdCode}</span>
                </div>
              </div>
            </div>
          </div>

          {/* 4. MAIN BODY WITH LARGE CENTERED HOSPITAL WATERMARK */}
          <div className="relative flex-1 flex flex-col">
            <div
              className="pointer-events-none select-none absolute inset-0 flex items-center justify-center z-0 overflow-hidden"
              aria-hidden="true"
            >
              <img
                src={logoUrl}
                alt=""
                className="w-[380px] sm:w-[460px] h-auto object-contain opacity-[0.07] session-watermark"
                crossOrigin="anonymous"
              />
            </div>

            {/* Rounded Pill Table Header */}
            <div className="relative z-10 border border-slate-900 rounded-full px-5 sm:px-6 py-2.5 grid grid-cols-12 gap-2 text-xs sm:text-sm font-semibold text-slate-900 bg-white/85">
              <div className="col-span-6">Service Name</div>
              <div className="col-span-2 text-center">Total</div>
              <div className="col-span-2 text-center">Completed</div>
              <div className="col-span-2 text-center">Remaining</div>
            </div>

            {/* Treatment Session Rows */}
            <div className="relative z-10 pt-2 pb-3 border-b-2 border-dotted border-slate-700 space-y-0.5">
              {activeRows.length === 0 ? (
                <div className="px-5 sm:px-6 py-8 text-center text-xs sm:text-sm text-slate-500">
                  No treatment sessions recorded for this invoice yet.
                </div>
              ) : (
                activeRows.map((row) => (
                  <div
                    key={row.key}
                    className="session-item-row px-5 sm:px-6 py-2.5 grid grid-cols-12 gap-2 items-center text-xs sm:text-sm text-slate-900"
                  >
                    <div className="col-span-6 font-medium text-slate-900 break-words pr-2">
                      {row.serviceName}
                    </div>
                    <div className="col-span-2 text-center font-medium tabular-nums">
                      {row.total}
                    </div>
                    <div className="col-span-2 text-center font-medium tabular-nums">
                      {row.completed}
                    </div>
                    <div className="col-span-2 text-center font-medium tabular-nums">
                      {row.remaining}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* 5. PREPARED BY & FOOTER */}
          <div className="mt-auto pt-16 w-full flex flex-col justify-end relative z-10 session-print-footer-block">
            <div className="flex justify-end pb-6">
              <p className="text-xs sm:text-sm font-bold text-slate-900">
                Prepared By: <span className="font-normal text-slate-800">{preparedBy}</span>
              </p>
            </div>

            {/* On-screen footer preview (replaced by fixed footer on every printed page) */}
            <div className="w-full pt-2 pb-1 print:hidden">
              <div
                className="w-full h-[1.5px] bg-slate-900 session-footer-line"
                style={{
                  height: '1.5px',
                  backgroundColor: '#0f172a',
                  borderBottom: '1.5px solid #0f172a',
                }}
              />
              <p
                className="font-architects text-xs sm:text-[13px] text-slate-900 tracking-wide text-center pt-2"
                style={{ fontFamily: "'Architects Daughter', cursive" }}
              >
                Developed &amp; Designed By SUOXI IT
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Fixed Bottom Footer — repeats at the bottom of EVERY printed page */}
      <div className="session-print-footer-fixed" aria-hidden="true">
        <div
          className="w-full h-[1.5px] bg-slate-900 session-footer-line"
          style={{
            height: '1.5px',
            backgroundColor: '#0f172a',
            borderBottom: '1.5px solid #0f172a',
          }}
        />
        <p
          className="font-architects text-[11px] text-slate-900 tracking-wide text-center pt-1.5"
          style={{ fontFamily: "'Architects Daughter', cursive" }}
        >
          Developed &amp; Designed By SUOXI IT
        </p>
      </div>
    </div>
  );
};
