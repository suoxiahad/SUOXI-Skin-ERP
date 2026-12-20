import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  Loader2,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';

export type GlassyOtpPhase =
  | 'idle'
  | 'verifying'
  | 'error'
  | 'connected'
  | 'merging'
  | 'verified';

export interface GlassyOtpPanelProps {
  variant?: 'full' | 'compact';
  value: string;
  onChange: (value: string) => void;
  phase: GlassyOtpPhase;
  errorMessage?: string | null;
  onSubmit: (code: string) => void;
  onClearError?: () => void;
  /** Full variant (Staff Login 2FA) metadata */
  title?: string;
  subtitle?: string;
  maskedPhone?: string;
  expiresInMinutes?: number;
  previewOtp?: string;
  onBack?: () => void;
  backLabel?: string;
  onContinue?: () => void;
  continueLabel?: string;
  verifiedTitle?: string;
  verifiedSubtitle?: string;
  trustedMeta?: string;
  /** Compact variant (POS Billing) helpers */
  submitLabel?: string;
  verifyingLabel?: string;
  disabled?: boolean;
  autoSubmitOnComplete?: boolean;
  /** Bilingual flag for compact labels */
  isBn?: boolean;
}

const DIGIT_COUNT = 6;
const STAGE_W = 336;
const STAGE_H = 136;
const CX = STAGE_W / 2;
const CY = STAGE_H / 2;
const ROW_STEP_X = 54; // 46px tile + 8px gap
const GRID_STEP_X = 76;
const GRID_STEP_Y = 72;

// Exact node positions in 3x2 grid (relative to SVG viewBox 0..336 x 0..136)
const GRID_NODES = Array.from({ length: DIGIT_COUNT }, (_, i) => {
  const col = i % 3;
  const row = Math.floor(i / 3);
  return {
    dx: (col - 1) * GRID_STEP_X,
    dy: (row - 0.5) * GRID_STEP_Y,
    x: CX + (col - 1) * GRID_STEP_X,
    y: CY + (row - 0.5) * GRID_STEP_Y,
  };
});

// Outer perimeter + vertical spine + diagonal X-beams linking all 6 nodes
const MATRIX_BEAMS: Array<[number, number, number]> = [
  [0, 1, 0],
  [1, 2, 50],
  [3, 4, 40],
  [4, 5, 90],
  [0, 3, 70],
  [1, 4, 100],
  [2, 5, 130],
  [0, 4, 140],
  [1, 3, 160],
  [1, 5, 180],
  [2, 4, 200],
];

function getTileOffset(index: number, phase: GlassyOtpPhase): { x: number; y: number; scale: number; opacity: number } {
  if (phase === 'idle') {
    return {
      x: (index - (DIGIT_COUNT - 1) / 2) * ROW_STEP_X,
      y: 0,
      scale: 1,
      opacity: 1,
    };
  }
  if (phase === 'verifying' || phase === 'connected' || phase === 'error') {
    return {
      x: GRID_NODES[index].dx,
      y: GRID_NODES[index].dy,
      scale: phase === 'connected' ? 1.04 : 1,
      opacity: 1,
    };
  }
  // merging or verified: collapse smoothly into the exact center
  return {
    x: 0,
    y: 0,
    scale: 0.35,
    opacity: 0,
  };
}

export const GlassyOtpPanel: React.FC<GlassyOtpPanelProps> = ({
  variant = 'full',
  value,
  onChange,
  phase,
  errorMessage,
  onSubmit,
  onClearError,
  title = 'Verify your identity',
  subtitle,
  maskedPhone,
  expiresInMinutes,
  previewOtp,
  onBack,
  backLabel = 'Back to Sign In',
  onContinue,
  continueLabel = 'Continue to Workspace',
  verifiedTitle = "You're verified",
  verifiedSubtitle = 'Your mobile identity is confirmed and this session is now trusted.',
  trustedMeta,
  submitLabel = 'Verify Code',
  verifyingLabel = 'Verifying...',
  disabled = false,
  autoSubmitOnComplete = true,
  isBn = false,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const headerSlotRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [orbOffsetY, setOrbOffsetY] = useState(196);
  const [isFocused, setIsFocused] = useState(true);
  const lastAutoSubmittedRef = useRef<string>('');
  const [secondsLeft, setSecondsLeft] = useState<number>(
    expiresInMinutes ? Math.max(0, Math.round(expiresInMinutes * 60)) : 0
  );

  // Sync countdown timer when expiry changes (full variant)
  useEffect(() => {
    if (variant !== 'full' || !expiresInMinutes) return;
    setSecondsLeft(Math.max(0, Math.round(expiresInMinutes * 60)));
  }, [variant, expiresInMinutes]);

  useEffect(() => {
    if (variant !== 'full' || secondsLeft <= 0 || phase === 'verified' || phase === 'merging') {
      return;
    }
    const id = window.setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [variant, secondsLeft, phase]);

  // Measure exact distance from header icon slot center to OTP stage center
  useEffect(() => {
    if (variant !== 'full' || !headerSlotRef.current || !stageRef.current) return;
    if (phase === 'connected' || phase === 'merging') {
      const hRect = headerSlotRef.current.getBoundingClientRect();
      const sRect = stageRef.current.getBoundingClientRect();
      const dy = sRect.top + sRect.height / 2 - (hRect.top + hRect.height / 2);
      if (Number.isFinite(dy) && dy > 20) {
        setOrbOffsetY(dy);
      }
    }
  }, [variant, phase]);

  // Reset auto-submit lock whenever user edits code back to idle
  useEffect(() => {
    if (phase === 'idle' && value.length < DIGIT_COUNT) {
      lastAutoSubmittedRef.current = '';
    }
  }, [phase, value]);

  // Re-focus hidden input whenever returning to idle after error
  useEffect(() => {
    if (phase === 'idle' && !disabled) {
      const t = window.setTimeout(() => inputRef.current?.focus(), 60);
      return () => window.clearTimeout(t);
    }
  }, [phase, disabled]);

  // Allow Enter key on the verified screen to continue right away
  useEffect(() => {
    if (variant !== 'full' || phase !== 'verified' || !onContinue) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        onContinue();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [variant, phase, onContinue]);

  const digits = useMemo(() => {
    const cleaned = value.replace(/\D/g, '').slice(0, DIGIT_COUNT);
    return Array.from({ length: DIGIT_COUNT }, (_, i) => cleaned[i] || '');
  }, [value]);

  const cleanedValue = value.replace(/\D/g, '').slice(0, DIGIT_COUNT);
  const activeIndex = Math.min(cleanedValue.length, DIGIT_COUNT - 1);
  const isLocked = disabled || phase !== 'idle';

  const handleDigitChange = (raw: string) => {
    if (isLocked) return;
    const cleaned = raw.replace(/\D/g, '').slice(0, DIGIT_COUNT);
    onClearError?.();
    onChange(cleaned);
    if (
      autoSubmitOnComplete &&
      cleaned.length === DIGIT_COUNT &&
      lastAutoSubmittedRef.current !== cleaned
    ) {
      lastAutoSubmittedRef.current = cleaned;
      window.setTimeout(() => {
        onSubmit(cleaned);
      }, 140);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    if (isLocked) return;
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, DIGIT_COUNT);
    if (pasted) {
      handleDigitChange(pasted);
    }
  };

  const handleQuickFill = (code: string) => {
    if (isLocked) return;
    const cleaned = code.replace(/\D/g, '').slice(0, DIGIT_COUNT);
    onClearError?.();
    onChange(cleaned);
    inputRef.current?.focus();
    if (autoSubmitOnComplete && cleaned.length === DIGIT_COUNT) {
      lastAutoSubmittedRef.current = cleaned;
      window.setTimeout(() => {
        onSubmit(cleaned);
      }, 180);
    }
  };

  const formattedCountdown = `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}`;
  const verifiedTimestamp = useMemo(() => {
    if (trustedMeta) return trustedMeta;
    try {
      return `Verified at ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
    } catch {
      return 'Verified just now';
    }
  }, [trustedMeta, phase]);

  // =========================================================================
  // COMPACT VARIANT — Fast checkout-friendly Glassy OTP for POS Billing
  // =========================================================================
  if (variant === 'compact') {
    const isSuccess = phase === 'connected' || phase === 'merging' || phase === 'verified';
    return (
      <div className="space-y-2.5">
        {previewOtp && phase === 'idle' && (
          <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-white/85 backdrop-blur-sm border border-amber-200/90 text-[10px] text-slate-700">
            <span>SMS Gateway not active — Preview OTP:</span>
            <button
              type="button"
              onClick={() => handleQuickFill(previewOtp)}
              className="font-mono font-bold text-emerald-700 hover:text-emerald-800 hover:underline cursor-pointer"
              title="Click to fill OTP"
            >
              {previewOtp}
            </button>
          </div>
        )}

        <div
          onClick={() => !isLocked && inputRef.current?.focus()}
          className={`relative rounded-xl p-2 bg-white/75 backdrop-blur-md border transition-all duration-300 cursor-text ${
            phase === 'error'
              ? 'border-rose-400 bg-rose-50/70 shadow-sm shadow-rose-200/60 animate-suoxi-shake'
              : isSuccess
              ? 'border-emerald-400 bg-emerald-50/75 shadow-sm shadow-emerald-200/70'
              : phase === 'verifying'
              ? 'border-emerald-300 bg-emerald-50/40'
              : isFocused
              ? 'border-emerald-400/80 shadow-xs shadow-emerald-200/40'
              : 'border-amber-200/90'
          }`}
        >
          {/* Hidden accessible real input */}
          <input
            ref={inputRef}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={DIGIT_COUNT}
            disabled={isLocked}
            value={cleanedValue}
            onChange={(e) => handleDigitChange(e.target.value)}
            onPaste={handlePaste}
            onFocus={() => setIsFocused(true)}
            onBlur={() => setIsFocused(false)}
            aria-label={isBn ? '৬ সংখ্যার ম্যানেজার OTP' : '6-digit Manager OTP'}
            className="sr-only"
          />

          {/* Horizontal emerald connector beam on success */}
          {isSuccess && (
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-4 top-1/2 -translate-y-1/2 h-1 w-[calc(100%-2rem)] overflow-visible z-0"
              viewBox="0 0 100 2"
              preserveAspectRatio="none"
            >
              <line
                x1="0"
                y1="1"
                x2="100"
                y2="1"
                pathLength="1"
                stroke="#10b981"
                strokeWidth="2.5"
                strokeLinecap="round"
                className="animate-otp-beam"
              />
            </svg>
          )}

          {/* 6 compact glass boxes */}
          <div className="relative z-10 flex items-center justify-between gap-1.5">
            {digits.map((digit, idx) => {
              const isSlotActive = !isLocked && isFocused && idx === activeIndex;
              return (
                <div
                  key={idx}
                  className={`relative flex-1 h-9 rounded-lg border flex items-center justify-center font-mono text-sm font-bold transition-all duration-200 ${
                    phase === 'error'
                      ? 'border-rose-400 bg-white text-rose-700'
                      : isSuccess
                      ? 'border-emerald-500 bg-emerald-500 text-white scale-[0.96] shadow-xs shadow-emerald-400/50'
                      : phase === 'verifying'
                      ? 'border-emerald-300 bg-gradient-to-r from-white via-emerald-50 to-white animate-otp-shimmer text-slate-900'
                      : isSlotActive
                      ? 'border-emerald-500 bg-white text-slate-900 ring-2 ring-emerald-500/20 shadow-xs'
                      : digit
                      ? 'border-slate-300 bg-white text-slate-900'
                      : 'border-slate-200 bg-slate-50/80 text-slate-400'
                  }`}
                >
                  {phase === 'merging' || phase === 'verified' ? (
                    <Check className="w-3.5 h-3.5 text-white animate-otp-orb" strokeWidth={3} />
                  ) : digit ? (
                    digit
                  ) : isSlotActive ? (
                    <span className="w-0.5 h-4 rounded-full bg-emerald-500 animate-otp-caret" />
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          onClick={() => onSubmit(cleanedValue)}
          disabled={isLocked || cleanedValue.length !== DIGIT_COUNT}
          className={`w-full h-8 px-3 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1.5 transition-all duration-250 cursor-pointer ${
            isSuccess
              ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-500/30'
              : phase === 'verifying'
              ? 'bg-white border border-emerald-300 text-emerald-700'
              : cleanedValue.length === DIGIT_COUNT
              ? 'bg-[#0DA54F] hover:bg-[#0b8841] text-white shadow-xs'
              : 'bg-slate-200 text-slate-400 cursor-not-allowed'
          }`}
        >
          {phase === 'verifying' ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>{isBn ? 'যাচাই হচ্ছে...' : verifyingLabel}</span>
            </>
          ) : isSuccess ? (
            <>
              <Check className="w-3.5 h-3.5" strokeWidth={3} />
              <span>{isBn ? 'অনুমোদিত!' : 'Verified'}</span>
            </>
          ) : (
            <span>{isBn ? 'OTP যাচাই করুন' : submitLabel}</span>
          )}
        </button>

        {errorMessage && (
          <p className="text-[10px] font-semibold text-rose-700 flex items-center gap-1">
            <AlertCircle className="w-3 h-3 shrink-0" />
            <span>{errorMessage}</span>
          </p>
        )}
      </div>
    );
  }

  // =========================================================================
  // FULL VARIANT — Signature Glassy OTP V15 Choreography (6-digit 1×6 → 3×2)
  // =========================================================================
  const showBeams = phase === 'connected';
  const showCenterOrb = phase === 'merging' || phase === 'verified';
  const isVerifiedScreen = phase === 'verified';
  const isSuccessButton = phase === 'connected' || phase === 'merging';

  return (
    <div className="relative w-full max-w-[410px] mx-auto">
      {/* Ambient emerald aura behind glass card */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute -inset-4 rounded-[36px] blur-2xl transition-all duration-700 ${
          phase === 'error'
            ? 'bg-rose-500/20 opacity-100'
            : phase === 'connected' || phase === 'merging' || phase === 'verified'
            ? 'bg-emerald-500/28 opacity-100'
            : 'bg-emerald-600/18 opacity-80'
        }`}
      />

      {/* Translucent Frosted Glass Card (matches SUOXI dark emerald brand) */}
      <div
        className={`relative rounded-[28px] overflow-hidden px-5 sm:px-7 pt-7 pb-6 text-white transition-all duration-500 border backdrop-blur-2xl ${
          phase === 'error'
            ? 'border-rose-400/50 shadow-[0_24px_60px_-15px_rgba(225,29,72,0.35)]'
            : phase === 'connected' || phase === 'merging' || phase === 'verified'
            ? 'border-emerald-300/45 shadow-[0_24px_60px_-15px_rgba(13,165,79,0.42)]'
            : 'border-white/20 shadow-[0_24px_60px_-15px_rgba(6,44,24,0.5)]'
        }`}
        style={{
          background:
            'linear-gradient(155deg, rgba(16, 48, 33, 0.90) 0%, rgba(11, 29, 22, 0.93) 55%, rgba(7, 21, 16, 0.96) 100%)',
        }}
      >
        {/* Top inner glass specular highlight rim */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-white/55 to-transparent"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-64 h-44 rounded-full bg-emerald-400/15 blur-3xl"
        />

        {/* Top Header Icon Slot */}
        <div ref={headerSlotRef} className="relative h-16 flex items-center justify-center mb-3">
          {/* Initial glass mail/phone icon orb */}
          <div
            className={`relative w-14 h-14 rounded-full flex items-center justify-center border border-white/25 bg-white/10 backdrop-blur-md shadow-inner transition-all duration-500 ${
              isVerifiedScreen
                ? 'opacity-0 scale-75 blur-sm'
                : 'opacity-100 scale-100'
            }`}
          >
            {maskedPhone ? (
              <Smartphone className="w-6 h-6 text-emerald-200" />
            ) : (
              <ShieldCheck className="w-6 h-6 text-emerald-200" />
            )}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-full border border-emerald-300/25 animate-otp-ring"
            />
          </div>

          {/* Floating Emerald 3D Checkmark Orb — glides from exact stage center up into header */}
          <div
            aria-hidden={!showCenterOrb}
            className={`pointer-events-none absolute left-1/2 top-1/2 flex items-center justify-center transition-all duration-[560ms] z-20 ${
              !showCenterOrb
                ? 'opacity-0 scale-[0.4]'
                : isVerifiedScreen
                ? 'opacity-100 scale-100'
                : 'opacity-100 scale-105'
            }`}
            style={{
              transform: isVerifiedScreen
                ? 'translate(-50%, -50%)'
                : `translate(-50%, calc(-50% + ${orbOffsetY}px))`,
              transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          >
            <div className="relative w-16 h-16 rounded-[20px] flex items-center justify-center shadow-[0_12px_32px_rgba(16,185,129,0.55),inset_0_2px_4px_rgba(255,255,255,0.45)] border border-emerald-200/60 bg-gradient-to-br from-emerald-300 via-emerald-500 to-emerald-700">
              {showCenterOrb && (
                <svg
                  viewBox="0 0 28 28"
                  className="w-8 h-8 text-white drop-shadow-sm"
                  fill="none"
                >
                  <path
                    d="M6.5 14.5L11.8 19.8L21.5 9"
                    stroke="currentColor"
                    strokeWidth="3.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="animate-otp-check"
                  />
                </svg>
              )}
              {isVerifiedScreen && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -inset-1 rounded-[22px] border border-emerald-300/45 animate-otp-ring"
                />
              )}
            </div>
          </div>
        </div>

        {/* STAGE A: OTP ENTRY + 3x2 MORPH + BEAM LOCK */}
        {!isVerifiedScreen && (
          <div
            className={`transition-all duration-400 ${
              phase === 'merging'
                ? 'opacity-75'
                : 'opacity-100'
            }`}
          >
            <div
              className={`text-center mb-5 transition-all duration-400 ${
                phase === 'merging' ? 'opacity-25 blur-[3px] -translate-y-1' : 'opacity-100'
              }`}
            >
              <h2 className="text-xl sm:text-[22px] font-bold tracking-tight text-white">
                {title}
              </h2>
              <p className="mt-1.5 text-xs sm:text-[13px] text-emerald-100/75 leading-relaxed">
                {subtitle || 'Enter the 6-digit code sent to'}
              </p>
              {maskedPhone && (
                <div className="inline-flex items-center gap-1.5 mt-2 px-3 py-1 rounded-full bg-white/10 border border-white/15 text-xs font-semibold text-white tracking-wide">
                  <span>{maskedPhone}</span>
                </div>
              )}
              {previewOtp && (
                <div className="mt-3 flex items-center justify-center">
                  <button
                    type="button"
                    onClick={() => handleQuickFill(previewOtp)}
                    disabled={isLocked}
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-400/15 hover:bg-emerald-400/25 border border-emerald-300/35 text-[11px] font-medium text-emerald-100 transition-colors cursor-pointer disabled:opacity-50"
                    title="Click to autofill preview code"
                  >
                    <span>Preview code:</span>
                    <span className="font-mono font-bold tracking-[0.2em] text-white">
                      {previewOtp}
                    </span>
                  </button>
                </div>
              )}
            </div>

            {/* 6-Digit Morphing Matrix Stage (1×6 Row → 3×2 Grid → Center Merge) */}
            <div
              ref={stageRef}
              onClick={() => !isLocked && inputRef.current?.focus()}
              className={`relative mx-auto cursor-text select-none ${
                phase === 'error' ? 'animate-suoxi-shake' : ''
              }`}
              style={{
                width: `${STAGE_W}px`,
                maxWidth: '100%',
                height: `${STAGE_H}px`,
              }}
            >
              {/* Real accessible OTP input */}
              <input
                ref={inputRef}
                id="staff-2fa-otp"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={DIGIT_COUNT}
                autoFocus
                disabled={isLocked}
                value={cleanedValue}
                onChange={(e) => handleDigitChange(e.target.value)}
                onPaste={handlePaste}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isLocked && cleanedValue.length === DIGIT_COUNT) {
                    e.preventDefault();
                    onSubmit(cleanedValue);
                  }
                }}
                onFocus={() => setIsFocused(true)}
                onBlur={() => setIsFocused(false)}
                aria-label="6-digit verification code"
                className="sr-only"
              />

              {/* Emerald Glowing Matrix Connector Beams (3×2 Lock-on) */}
              <svg
                aria-hidden="true"
                viewBox={`0 0 ${STAGE_W} ${STAGE_H}`}
                className={`pointer-events-none absolute inset-0 w-full h-full z-0 transition-opacity duration-300 ${
                  showBeams ? 'opacity-100' : 'opacity-0'
                }`}
              >
                <defs>
                  <filter id="otp-beam-glow" x="-40%" y="-40%" width="180%" height="180%">
                    <feGaussianBlur stdDeviation="3.2" result="blur" />
                    <feMerge>
                      <feMergeNode in="blur" />
                      <feMergeNode in="SourceGraphic" />
                    </feMerge>
                  </filter>
                </defs>
                {showBeams &&
                  MATRIX_BEAMS.map(([fromIdx, toIdx, delay], idx) => (
                    <line
                      key={idx}
                      x1={GRID_NODES[fromIdx].x}
                      y1={GRID_NODES[fromIdx].y}
                      x2={GRID_NODES[toIdx].x}
                      y2={GRID_NODES[toIdx].y}
                      pathLength="1"
                      stroke="#34d399"
                      strokeWidth={fromIdx === 0 && toIdx === 4 ? '2.5' : '2'}
                      strokeLinecap="round"
                      filter="url(#otp-beam-glow)"
                      className="animate-otp-beam"
                      style={{ animationDelay: `${delay}ms` }}
                    />
                  ))}
              </svg>

              {/* 6 Morphing Glass Digit Boxes */}
              {digits.map((digit, idx) => {
                const offset = getTileOffset(idx, phase);
                const isSlotActive = phase === 'idle' && isFocused && idx === activeIndex;
                return (
                  <div
                    key={idx}
                    style={{
                      width: '46px',
                      height: '54px',
                      left: '50%',
                      top: '50%',
                      marginLeft: '-23px',
                      marginTop: '-27px',
                      transform: `translate(${offset.x}px, ${offset.y}px) scale(${offset.scale})`,
                      opacity: offset.opacity,
                      transitionProperty: 'transform, opacity, border-color, background-color, box-shadow',
                      transitionDuration:
                        phase === 'merging'
                          ? '420ms'
                          : phase === 'verifying' || phase === 'idle'
                          ? '480ms'
                          : '260ms',
                      transitionTimingFunction:
                        phase === 'merging'
                          ? 'cubic-bezier(0.4, 0, 0.2, 1)'
                          : 'cubic-bezier(0.22, 1, 0.36, 1)',
                      transitionDelay:
                        phase === 'merging' ? `${Math.abs(idx - 2.5) * 18}ms` : `${idx * 18}ms`,
                    }}
                    className={`absolute z-10 rounded-[14px] border backdrop-blur-md flex items-center justify-center font-mono text-xl font-bold will-change-transform ${
                      phase === 'error'
                        ? 'bg-rose-500/20 border-rose-400 text-rose-100 shadow-[0_0_20px_rgba(244,63,94,0.35)]'
                        : phase === 'connected'
                        ? 'bg-emerald-500/25 border-emerald-300 text-white shadow-[0_0_24px_rgba(52,211,153,0.45),inset_0_1px_1px_rgba(255,255,255,0.4)]'
                        : isSlotActive
                        ? 'bg-white/18 border-emerald-300/90 text-white shadow-[0_0_0_3px_rgba(52,211,153,0.22),0_0_22px_rgba(52,211,153,0.25),inset_0_1px_1px_rgba(255,255,255,0.35)]'
                        : digit
                        ? 'bg-white/16 border-white/40 text-white shadow-[inset_0_1px_1px_rgba(255,255,255,0.3)]'
                        : 'bg-white/8 border-white/18 text-white/40 shadow-[inset_0_1px_1px_rgba(255,255,255,0.12)]'
                    }`}
                  >
                    {digit ? (
                      <span>{digit}</span>
                    ) : isSlotActive ? (
                      <span className="w-[2px] h-6 rounded-full bg-emerald-300 animate-otp-caret shadow-[0_0_8px_rgba(110,231,183,0.85)]" />
                    ) : null}
                  </div>
                );
              })}
            </div>

            {/* Inline error banner */}
            {errorMessage && (
              <div className="mb-3 px-3 py-2 rounded-xl bg-rose-500/20 border border-rose-400/40 text-xs text-rose-100 flex items-center justify-center gap-1.5 animate-suoxi-enter">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 text-rose-300" />
                <span>{errorMessage}</span>
              </div>
            )}

            {/* Morphing Action Button */}
            <button
              type="button"
              onClick={() => onSubmit(cleanedValue)}
              disabled={isLocked || cleanedValue.length !== DIGIT_COUNT}
              className={`w-full h-11 rounded-2xl text-sm font-bold flex items-center justify-center gap-2 transition-all duration-350 cursor-pointer border ${
                isSuccessButton
                  ? 'bg-gradient-to-r from-emerald-500 to-emerald-600 border-emerald-300/60 text-white shadow-[0_8px_28px_rgba(16,185,129,0.45)]'
                  : phase === 'verifying'
                  ? 'bg-white border-white text-slate-900 shadow-[0_8px_26px_rgba(255,255,255,0.22)]'
                  : cleanedValue.length === DIGIT_COUNT
                  ? 'bg-gradient-to-r from-[#0DA54F] to-[#087A3B] hover:from-[#12b859] hover:to-[#0a8d45] border-emerald-300/35 text-white shadow-[0_10px_28px_rgba(13,165,79,0.35)] active:scale-[0.99]'
                  : 'bg-white/10 border-white/15 text-white/45 cursor-not-allowed'
              }`}
            >
              {phase === 'verifying' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-700" />
                  <span>{verifyingLabel}</span>
                </>
              ) : isSuccessButton ? (
                <>
                  <Check className="w-4 h-4 text-white" strokeWidth={3} />
                  <span>Verified</span>
                </>
              ) : (
                <span>{submitLabel}</span>
              )}
            </button>

            {/* Footer: Countdown & Back Link */}
            <div className="mt-4 flex items-center justify-between text-[11px] text-emerald-100/70">
              <span className="font-mono">
                {secondsLeft > 0 ? `Expires in ${formattedCountdown}` : 'Code expired — sign in again'}
              </span>
              {onBack && (
                <button
                  type="button"
                  onClick={onBack}
                  disabled={phase === 'verifying' || phase === 'connected' || phase === 'merging'}
                  className="font-semibold text-white/85 hover:text-white transition-colors cursor-pointer disabled:opacity-40"
                >
                  {backLabel}
                </button>
              )}
            </div>
          </div>
        )}

        {/* STAGE B: VERIFIED SUCCESS VIEW (CROSS-BLUR REVEAL) */}
        {isVerifiedScreen && (
          <div className="animate-otp-reveal text-center space-y-4 pt-1">
            <div>
              <h2 className="text-2xl font-bold tracking-tight text-white">
                {verifiedTitle}
              </h2>
              <p className="mt-1.5 text-xs sm:text-[13px] text-emerald-100/75 leading-relaxed max-w-[300px] mx-auto">
                {verifiedSubtitle}
              </p>
            </div>

            <div className="space-y-2.5 text-left">
              <div className="flex items-center gap-3 px-3.5 py-2.5 rounded-2xl bg-white/10 border border-white/15 backdrop-blur-md">
                <span className="w-7 h-7 rounded-full bg-emerald-400/20 border border-emerald-300/40 flex items-center justify-center shrink-0">
                  <Check className="w-4 h-4 text-emerald-300" strokeWidth={2.5} />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white">Mobile verified</p>
                  <p className="text-[11px] text-emerald-100/70 truncate">
                    {maskedPhone || 'Two-factor code accepted'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3 px-3.5 py-2.5 rounded-2xl bg-white/10 border border-white/15 backdrop-blur-md">
                <span className="w-7 h-7 rounded-full bg-emerald-400/20 border border-emerald-300/40 flex items-center justify-center shrink-0">
                  <Check className="w-4 h-4 text-emerald-300" strokeWidth={2.5} />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white">Session trusted</p>
                  <p className="text-[11px] text-emerald-100/70 truncate">{verifiedTimestamp}</p>
                </div>
              </div>
            </div>

            {onContinue && (
              <button
                type="button"
                onClick={onContinue}
                className="w-full h-11 rounded-2xl bg-white hover:bg-emerald-50 text-slate-900 text-sm font-bold flex items-center justify-center gap-2 transition-all duration-150 shadow-[0_10px_28px_rgba(255,255,255,0.2)] active:scale-[0.99] cursor-pointer"
              >
                <span>{continueLabel}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
