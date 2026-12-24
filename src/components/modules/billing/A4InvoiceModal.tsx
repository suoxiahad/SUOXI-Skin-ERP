import React, { useState, useEffect } from 'react';
import {
  Printer,
  X,
} from 'lucide-react';
import type { Invoice } from '../../../types/index.ts';
import { api } from '../../../api/client.ts';

interface A4InvoiceModalProps {
  invoice: Invoice | null;
  onClose: () => void;
}

// Convert numbers to English words (e.g. 12750 -> Twelve Thousand Seven Hundred Fifty Only)
function numberToWordsBD(num: number | undefined | null): string {
  if (!num || isNaN(num) || num <= 0) return 'Zero Only';

  const a = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
    'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen',
  ];
  const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  function convertChunk(n: number): string {
    if (n === 0) return '';
    if (n < 20) return a[n];
    if (n < 100) return b[Math.floor(n / 10)] + (n % 10 !== 0 ? ' ' + a[n % 10] : '');
    if (n < 1000) return a[Math.floor(n / 100)] + ' Hundred' + (n % 100 !== 0 ? ' ' + convertChunk(n % 100) : '');
    if (n < 100000) return convertChunk(Math.floor(n / 1000)) + ' Thousand' + (n % 1000 !== 0 ? ' ' + convertChunk(n % 1000) : '');
    if (n < 10000000) return convertChunk(Math.floor(n / 100000)) + ' Lakh' + (n % 100000 !== 0 ? ' ' + convertChunk(n % 100000) : '');
    return convertChunk(Math.floor(n / 10000000)) + ' Crore' + (n % 10000000 !== 0 ? ' ' + convertChunk(n % 10000000) : '');
  }

  const integerPart = Math.floor(Math.abs(num));
  const words = convertChunk(integerPart).trim();
  return words ? `${words} Only` : 'Zero Only';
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

function formatDecimals(val?: number): string {
  if (val === undefined || val === null || isNaN(val)) return '0.00';
  return val.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatNumber(val?: number): string {
  if (val === undefined || val === null || isNaN(val)) return '0';
  return val.toLocaleString('en-US');
}

export const A4InvoiceModal: React.FC<A4InvoiceModalProps> = ({ invoice, onClose }) => {
  const [patientData, setPatientData] = useState<any>(null);

  // Fetch full patient data if needed for phone, gender, age, patient ID code
  useEffect(() => {
    if (invoice?.patientId) {
      api.patients.getById(invoice.patientId)
        .then((res) => {
          if (res?.patient) setPatientData(res.patient);
        })
        .catch(() => {
          // ignore
        });
    }
  }, [invoice?.patientId]);

  if (!invoice) return null;

  const handlePrint = () => {
    window.print();
  };

  const logoUrl = 'https://i0.wp.com/suoxiskincare.com/wp-content/uploads/2025/01/suoxi-hospital-skin-care-logo-1.png';

  // Derived patient information
  const patientName = (invoice.patientName || patientData?.name || 'Patient').toUpperCase();
  const patientPhone = invoice.patientPhone || patientData?.phone || '—';
  const patientGender =
    invoice.patientGender ||
    (patientData?.gender ? String(patientData.gender) : '—');
  const patientAge = invoice.patientAge ?? patientData?.age ?? null;
  const patientIdCode =
    invoice.patientCode ||
    patientData?.patientIdCode ||
    (invoice.patientId ? invoice.patientId.replace(/^pat-/, '') : '—');

  // Derived payment method details
  const validPayments = (invoice.payments || []).filter((p) => p.status !== 'reversed');
  const formatMethodLabel = (m?: string) =>
    m === 'bangla_qr'
      ? 'Bangla QR'
      : m === 'bkash'
      ? 'bKash'
      : m === 'card'
      ? 'POS Card'
      : m === 'nagad'
      ? 'Nagad'
      : m === 'bank_transfer'
      ? 'Bank Transfer'
      : m === 'wallet'
      ? 'Advance Wallet'
      : 'Cash Counter';

  const walletAppliedBDT =
    invoice.walletUsedBDT ??
    validPayments
      .filter((p) => p.method === 'wallet')
      .reduce((sum, p) => sum + Number(p.amountBDT || 0), 0);

  const primaryPayment = validPayments.length > 0 ? validPayments[0] : null;
  const paymentMethodName =
    validPayments.length > 1
      ? validPayments.map((p) => `${formatMethodLabel(p.method)} (${formatNumber(p.amountBDT)})`).join(' + ')
      : primaryPayment
      ? formatMethodLabel(primaryPayment.method)
      : invoice.bankName || invoice.paymentMethod || 'Unpaid / Pending';

  const paymentAccountNumber =
    primaryPayment?.transactionRef ||
    primaryPayment?.receiptNumber ||
    invoice.accountNumber ||
    '—';

  const preparedBy = invoice.createdBy || 'Billing Desk';

  const displayItems = invoice.items || [];

  const subtotal =
    invoice.subtotalBDT !== undefined
      ? invoice.subtotalBDT
      : displayItems.reduce((acc, it) => acc + it.unitPriceBDT * it.quantity, 0);
  const discount = invoice.discountBDT ?? 0;
  const netPayable = invoice.totalAmountBDT ?? Math.max(0, subtotal - discount + (invoice.vatAmountBDT || 0));
  const totalPayment = invoice.paidAmountBDT ?? 0;
  const dueAmount = invoice.dueAmountBDT ?? Math.max(0, netPayable - totalPayment);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-150 print:p-0 print:m-0 print:bg-white print:static print:block print:overflow-visible a4-modal-overlay">
      {/* Modal Container */}
      <div className="bg-white rounded-2xl max-w-4xl w-full border border-slate-200 shadow-2xl overflow-hidden my-4 sm:my-8 flex flex-col max-h-[95vh] print:max-h-none print:m-0 print:border-none print:shadow-none print:w-full print:rounded-none a4-modal-card">
        
        {/* Print Styling Enforcer - Isolates ONLY the invoice sheet and hides the CRM website */}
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
            /* 1. Hide everything on the page */
            body * {
              visibility: hidden !important;
            }
            /* 2. Show ONLY the invoice sheet, its contents, and the fixed repeating print footer */
            #printable-a4-invoice,
            #printable-a4-invoice *,
            .invoice-print-footer-fixed,
            .invoice-print-footer-fixed * {
              visibility: visible !important;
            }
            /* 3. Strip overlay background, shadows, borders and position cleanly */
            .a4-modal-overlay,
            .a4-modal-card {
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
            #printable-a4-invoice {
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
            .invoice-item-row {
              break-inside: avoid !important;
              page-break-inside: avoid !important;
            }
            .print-invoice-footer {
              margin-top: auto !important;
              width: 100% !important;
              break-inside: avoid !important;
              page-break-inside: avoid !important;
            }
            .invoice-print-footer-fixed {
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
            .print-footer-line {
              display: block !important;
              width: 100% !important;
              height: 1.5px !important;
              background-color: #0f172a !important;
              border-bottom: 1.5px solid #0f172a !important;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            .print-divider-line {
              display: block !important;
              width: 100% !important;
              height: 1px !important;
              background-color: #0f172a !important;
              border-bottom: 1px solid #0f172a !important;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            .print-pill-badge {
              background-color: #ffffff !important;
              border: 1px solid #0f172a !important;
              color: #0f172a !important;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            .print-watermark {
              opacity: 0.12 !important;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            .no-print {
              display: none !important;
              visibility: hidden !important;
            }
            .print-pink-text {
              color: #E5007D !important;
              -webkit-text-fill-color: #E5007D !important;
            }
            .print-patient-icon {
              display: inline-block !important;
              visibility: visible !important;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            .print-meta-dash {
              background-color: #0f172a !important;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
          }
          .invoice-print-footer-fixed {
            display: none;
          }
          @media print {
            .invoice-print-footer-fixed {
              display: block !important;
            }
          }
        `}</style>

        {/* Top Control Bar (Hidden when printing) */}
        <div className="no-print px-6 py-3.5 bg-slate-900 text-white flex items-center justify-between border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-[#E5007D] animate-pulse" />
            <h3 className="font-bold text-xs uppercase tracking-wider text-slate-200">
              Official Invoice • #{invoice.invoiceNumber}
            </h3>
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
              SUO XI Hospital Standard
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handlePrint}
              className="px-4 py-1.5 bg-[#E5007D] hover:bg-[#c9006e] text-white rounded-lg text-xs font-bold flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Invoice</span>
            </button>
            <button
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              title="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Invoice Page Body */}
        <div
          id="printable-a4-invoice"
          className="flex-1 overflow-y-auto p-6 sm:p-12 bg-white text-slate-800 print:p-0 print:overflow-visible print:m-0 relative printable-invoice-sheet flex flex-col justify-between min-h-[960px] sm:min-h-[1050px]"
        >
          
          {/* ======================================================== */}
          {/* 1. TOP HEADER & LOGO                                     */}
          {/* ======================================================== */}
          <div className="flex items-center justify-between gap-4 pb-2">
            {/* Logo */}
            <div className="w-24 sm:w-28 shrink-0">
              <img
                src={logoUrl}
                alt="SUO XI Hospital Logo"
                className="w-full h-auto object-contain max-h-24"
                crossOrigin="anonymous"
              />
            </div>

            {/* Title & Address */}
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

          {/* ======================================================== */}
          {/* 2. INVOICE HEADER LINE WITH CENTERED "Patient Invoice"   */}
          {/* ======================================================== */}
          <div className="relative w-full my-4 flex items-center justify-center">
            <div
              className="w-full h-[1px] bg-slate-900 print-divider-line"
              style={{
                backgroundColor: '#0f172a',
                height: '1px',
              }}
            />
            <span
              className="absolute px-5 py-0.5 bg-white border border-slate-900 rounded-full text-xs sm:text-[13px] font-medium text-slate-900 tracking-wide print-pill-badge"
              style={{ backgroundColor: '#ffffff' }}
            >
              Patient Invoice
            </span>
          </div>

          {/* ======================================================== */}
          {/* 3. BILL TO & INVOICE META                                */}
          {/* ======================================================== */}
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-6 mb-7 mt-2">
            {/* Bill To Info */}
            <div className="space-y-1">
              <p className="text-sm font-bold text-slate-900">Bill To:</p>
              <h2
                className="text-xl sm:text-2xl font-black text-[#E5007D] print-pink-text tracking-tight"
                style={{ color: '#E5007D' }}
              >
                {patientName}
              </h2>

              <div className="space-y-1.5 pt-1 text-xs sm:text-sm text-slate-800 font-medium">
                {/* Phone */}
                <div className="flex items-center gap-2">
                  <svg
                    viewBox="0 0 24 24"
                    width="18"
                    height="18"
                    className="w-4 h-4 shrink-0 inline-block align-middle print-patient-icon"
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

                {/* Gender */}
                <div className="flex items-center gap-2">
                  <svg
                    viewBox="0 0 24 24"
                    width="18"
                    height="18"
                    className="w-4 h-4 shrink-0 inline-block align-middle print-patient-icon"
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

                {/* Age */}
                <div className="flex items-center gap-2">
                  <svg
                    viewBox="0 0 24 24"
                    width="18"
                    height="18"
                    className="w-4 h-4 shrink-0 inline-block align-middle print-patient-icon"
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

            {/* Invoice Meta & Patient ID */}
            <div className="text-left sm:text-right space-y-1 sm:pt-3">
              <p className="text-xs sm:text-sm font-medium text-slate-800">
                Invoice No : <span className="font-semibold text-slate-900">{invoice.invoiceNumber}</span>
              </p>
              <p className="text-xs sm:text-sm font-medium text-slate-800">
                Invoice Date : <span className="font-semibold text-slate-900">{formatInvoiceDate(invoice.createdAt)}</span>
              </p>

              {/* Short thick separator dash under date */}
              <div
                className="w-7 h-[3px] bg-slate-900 rounded-xs my-2 sm:ml-auto print-meta-dash"
                style={{ backgroundColor: '#0f172a' }}
              />

              <div className="text-base sm:text-xl text-slate-900 font-bold pt-1">
                <span className="text-slate-900">Patient ID: </span>
                <span className="font-medium text-slate-900">{patientIdCode}</span>
              </div>
            </div>
          </div>

          {/* ======================================================== */}
          {/* 4 & 5. MAIN BODY WITH LARGE CENTERED WATERMARK           */}
          {/* ======================================================== */}
          <div className="relative">
            {/* Large Centered Background Watermark spanning items, totals & payment method */}
            <div
              aria-hidden="true"
              className="pointer-events-none select-none absolute inset-x-0 top-6 flex justify-center z-0 opacity-[0.12] print-watermark"
            >
              <img
                src={logoUrl}
                alt=""
                className="w-[340px] h-[340px] sm:w-[410px] sm:h-[410px] object-contain"
                crossOrigin="anonymous"
              />
            </div>

            {/* Service Items Table (5 Columns: Service Name, Qty, Unit Price, Discount, Total) */}
            <div className="relative z-10 mb-4">
              {/* Table Header (Capsule Pill Box) */}
              <div className="border border-slate-900 rounded-full px-5 sm:px-6 py-2.5 flex items-center text-xs sm:text-sm font-semibold text-slate-900 mb-3 bg-white/90">
                <div className="flex-1 text-left pr-2">Service Name</div>
                <div className="w-12 sm:w-16 text-center shrink-0">Qty</div>
                <div className="w-20 sm:w-24 text-right shrink-0">Unit Price</div>
                <div className="w-20 sm:w-24 text-right shrink-0">Discount</div>
                <div className="w-24 sm:w-28 text-right shrink-0">Total</div>
              </div>

              {/* Table Rows */}
              <div className="px-5 sm:px-6 space-y-2.5 text-xs sm:text-sm">
                {displayItems.map((item, idx) => {
                  const itemTotal =
                    item.totalBDT !== undefined ? item.totalBDT : item.quantity * item.unitPriceBDT;
                  const itemDiscount = item.discountBDT ?? 0;
                  return (
                    <div
                      key={idx}
                      className="invoice-item-row flex items-center py-1 text-slate-900 font-normal"
                    >
                      <div className="flex-1 text-left pr-2">{item.description}</div>
                      <div className="w-12 sm:w-16 text-center shrink-0">{item.quantity}</div>
                      <div className="w-20 sm:w-24 text-right shrink-0">
                        {formatNumber(item.unitPriceBDT)}
                      </div>
                      <div className="w-20 sm:w-24 text-right shrink-0">
                        {formatNumber(itemDiscount)}
                      </div>
                      <div className="w-24 sm:w-28 text-right shrink-0">
                        {formatDecimals(itemTotal)}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Dotted divider line below table items */}
              <div className="border-b-2 border-dotted border-slate-900 my-5 w-full" />
            </div>

            {/* Totals Breakdown & Left-Side Info (Side-by-Side so In Words, Payment Method & Policy sit right under the dotted line) */}
            <div className="relative z-10 flex flex-col sm:flex-row sm:items-start justify-between gap-6 text-xs sm:text-sm break-inside-avoid">
              {/* Left Column: In Words, Payment Method & Return Policy */}
              <div className="flex-1 min-w-0 space-y-3">
                <div className="text-xs sm:text-sm text-slate-900 font-medium leading-snug">
                  <span className="font-bold">In Words: </span>
                  <span className="font-normal">{numberToWordsBD(netPayable)}</span>
                </div>

                <div className="space-y-0.5 text-xs sm:text-sm text-slate-800">
                  <p className="font-black text-sm sm:text-[15px] text-slate-900 mb-0.5">
                    Payment Method :
                  </p>
                  <p className="font-normal text-slate-800">Bank Name : {paymentMethodName}</p>
                  <p className="font-normal text-slate-800">
                    Account Number : {paymentAccountNumber}
                  </p>
                </div>

                {Array.isArray(invoice.items) &&
                  invoice.items.some((it) => it.itemType === 'product' || Boolean(it.inventoryItemId)) && (
                    <div className="border-t border-dashed border-slate-400 pt-2 text-[10.5px] leading-snug text-slate-800 max-w-md break-inside-avoid">
                      <p className="font-bold text-slate-900">
                        Return &amp; Refund Policy (পণ্য ফেরত ও রিফান্ড নীতিমালা):
                      </p>
                      <p className="font-bengali mt-0.5">
                        পণ্য ক্রয়ের ৩ দিনের মধ্যে অক্ষত মোড়ক ও ইনভয়েসসহ ফেরতযোগ্য। দেখে সবকিছু ঠিক থাকলে পণ্য ফেরত নিয়ে
                        নগদ (Cash) অথবা Advance Wallet-এ রিফান্ড করা যাবে। ব্যবহৃত বা খোলা মোড়কের পণ্য ফেরতযোগ্য নয়।
                      </p>
                    </div>
                  )}
              </div>

              {/* Right Column: Sub-total, Discount, Net Payable, Total Payment Pill, Due */}
              <div className="w-full sm:w-72 shrink-0 space-y-1.5">
                <div className="space-y-1.5 pr-4 sm:pr-5">
                  <div className="flex items-center justify-between text-slate-800">
                    <span>Sub-total :</span>
                    <span className="font-medium text-slate-900">{formatDecimals(subtotal)}</span>
                  </div>

                  <div className="flex items-center justify-between text-slate-800">
                    <span>
                      Discount
                      {invoice.discountCategory === 'staff_own'
                        ? ' (Staff Own)'
                        : invoice.discountCategory === 'staff_refer'
                        ? ' (Staff Refer)'
                        : ''}{' '}
                      :
                    </span>
                    <span className="font-medium text-slate-900">{formatDecimals(discount)}</span>
                  </div>
                  {invoice.discountCategory &&
                    invoice.discountCategory !== 'general' &&
                    invoice.staffEmployeeId && (
                      <div className="text-[11px] text-slate-600 text-right font-mono">
                        Staff ID:{' '}
                        <span className="font-semibold text-slate-800">
                          {invoice.staffEmployeeId}
                        </span>
                        {invoice.staffEmployeeName ? ` — ${invoice.staffEmployeeName}` : ''}
                      </div>
                    )}

                  <div className="flex items-center justify-between text-slate-800">
                    <span>Net Payable :</span>
                    <span className="font-medium text-slate-900">{formatDecimals(netPayable)}</span>
                  </div>
                </div>

                <div className="w-full border border-slate-900 rounded-full px-5 py-1.5 flex items-center justify-between text-sm sm:text-base font-black text-slate-900 bg-white/90">
                  <span>Total Payment:</span>
                  <span>{formatDecimals(totalPayment)}</span>
                </div>

                <div className="space-y-1 pr-4 sm:pr-5 pt-0.5">
                  {walletAppliedBDT > 0 && (
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
                      <span>From Advance Wallet:</span>
                      <span>{formatDecimals(walletAppliedBDT)}</span>
                    </div>
                  )}

                  <div className="flex items-center justify-between text-sm sm:text-base font-black text-slate-900">
                    <span>Due:</span>
                    <span>{dueAmount === 0 ? '0' : formatDecimals(dueAmount)}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* ======================================================== */}
          {/* 6. PREPARED BY & BOTTOM FOOTER (ANCHORED AT PAGE BOTTOM) */}
          {/* ======================================================== */}
          <div className="mt-auto pt-5 w-full flex flex-col justify-end relative z-10 print-invoice-footer break-inside-avoid">
            {/* Right: Prepared By */}
            <div className="flex justify-end pb-3">
              <div className="text-left sm:text-right text-xs sm:text-sm text-slate-900 space-y-0.5">
                <p className="font-bold text-slate-900">
                  Prepared By: <span className="font-normal text-slate-800">{preparedBy}</span>
                </p>
                {invoice.discountAuthorizedBy && (
                  <p className="text-[11px] font-semibold text-slate-700">
                    Discount Authorized By:{' '}
                    <span className="font-normal text-slate-800">
                      {invoice.discountAuthorizedBy}
                    </span>
                  </p>
                )}
              </div>
            </div>

            {/* Bottom Footer Line & Credit (On-screen preview; replaced by fixed footer on every printed page) */}
            <div className="w-full pt-2 pb-1 print:hidden">
              <div
                className="w-full h-[1.5px] bg-slate-900 print-footer-line"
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
                Developed & Designed By SUOXI IT
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Fixed Bottom Footer & Credit — repeats at the bottom of EVERY printed page */}
      <div className="invoice-print-footer-fixed" aria-hidden="true">
        <div
          className="w-full h-[1.5px] bg-slate-900 print-footer-line"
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
          Developed & Designed By SUOXI IT
        </p>
      </div>
    </div>
  );
};
