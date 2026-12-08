import React from 'react';

export const SUOXI_REPORT_LOGO_URL =
  'https://suoxiskincare.com/wp-content/uploads/2025/01/cropped-suoxi-hospital-skin-care-logo-1.png';

interface ReportPrintHeaderProps {
  title: React.ReactNode;
  dateRangeLabel?: string;
  branchName?: string;
  filterSummary?: string;
}

export const ReportPrintHeader: React.FC<ReportPrintHeaderProps> = ({
  title,
  dateRangeLabel,
  branchName,
  filterSummary,
}) => {
  const printedAt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dhaka',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(new Date());

  return (
    <div className="w-full mb-3 text-black">
      {/* Hospital Letterhead Header */}
      <div className="flex items-center justify-between gap-4 pb-2.5 border-b-2 border-slate-900">
        <div className="w-16 h-16 shrink-0 flex items-center justify-center">
          <img
            src={SUOXI_REPORT_LOGO_URL}
            alt="SUO XI Hospital (Skin Care)"
            className="w-16 h-16 object-contain"
          />
        </div>

        <div className="flex-1 text-center leading-snug">
          <h1 className="text-xl font-extrabold tracking-tight text-black">
            SUO XI Hospital (Skin Care)
          </h1>
          <p className="text-[11px] font-semibold text-slate-900 mt-0.5">
            Phone: +8809613002003, www.suoxiskincare.com
          </p>
          <p className="text-[11px] text-slate-800">
            122 Priyangon Faizunnessa Business Center, 3rd Floor (Lift-2), Kakrail Road, Dhaka-1217
          </p>
        </div>

        {/* Visual balance spacer matching logo width */}
        <div className="w-16 h-16 shrink-0" aria-hidden="true" />
      </div>

      {/* Report Title */}
      <div className="text-center mt-3 mb-2">
        <h2 className="text-base font-extrabold text-black tracking-tight">{title}</h2>
      </div>

      {/* Subtle Context Metadata Strip */}
      {(dateRangeLabel || branchName || filterSummary) && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-700 pb-1.5">
          <div className="flex flex-wrap items-center gap-3">
            {dateRangeLabel && (
              <span>
                <strong className="text-black">Period:</strong> {dateRangeLabel}
              </span>
            )}
            {branchName && (
              <span>
                <strong className="text-black">Branch:</strong> {branchName}
              </span>
            )}
            {filterSummary && (
              <span>
                <strong className="text-black">Filter:</strong> {filterSummary}
              </span>
            )}
          </div>
          <div>
            <strong className="text-black">Printed:</strong> {printedAt}
          </div>
        </div>
      )}
    </div>
  );
};

interface ReportPrintFooterProps {
  preparedBy?: string;
}

export const ReportPrintFooter: React.FC<ReportPrintFooterProps> = ({ preparedBy }) => {
  return (
    <div className="mt-8 pt-4 grid grid-cols-3 gap-8 text-[10px] text-slate-800">
      <div className="text-center">
        <div className="border-t border-slate-700 pt-1 font-semibold">
          Prepared By{preparedBy ? ` (${preparedBy})` : ''}
        </div>
      </div>
      <div className="text-center">
        <div className="border-t border-slate-700 pt-1 font-semibold">Accounts / Audit</div>
      </div>
      <div className="text-center">
        <div className="border-t border-slate-700 pt-1 font-semibold">Authorized Signature</div>
      </div>
    </div>
  );
};
