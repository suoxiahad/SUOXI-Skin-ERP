import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Building2,
  Calendar,
  Clock,
  FileText,
  Pencil,
  PhoneCall,
  Stethoscope,
  User,
  X,
} from 'lucide-react';
import { useApp } from '../../../context/AppContext.tsx';
import { api } from '../../../api/client.ts';
import type { Appointment, AppointmentStatus, ClinicSchedulingSettings } from '../../../types/index.ts';

interface EditAppointmentModalProps {
  isOpen: boolean;
  appointment: Appointment | null;
  onClose: () => void;
  onSaved?: (updated: Appointment) => void;
}

const BOOKING_METHODS = [
  'Phone GP',
  'IP Call',
  'WhatsApp',
  'Facebook Messenger',
  'Instagram DM',
  'Website',
  'Walk-in',
  'Referral',
];

const STATUS_OPTIONS: Array<{ value: AppointmentStatus; label: string }> = [
  { value: 'booked', label: 'Booked (Pending)' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'rescheduled', label: 'Rescheduled' },
  { value: 'visited', label: 'Visited / Completed' },
  { value: 'no_show', label: 'No Show' },
  { value: 'cancelled', label: 'Cancelled' },
];

function toDateInputValue(raw?: string): string {
  if (!raw) return '';
  return String(raw).trim().slice(0, 10);
}

function toTimeInputValue(raw?: string): string {
  if (!raw) return '';
  const str = String(raw).trim();
  const match = str.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return '';
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

export const EditAppointmentModal: React.FC<EditAppointmentModalProps> = ({
  isOpen,
  appointment,
  onClose,
  onSaved,
}) => {
  const { branches, addToast } = useApp();

  const [branchId, setBranchId] = useState('');
  const [doctorId, setDoctorId] = useState('usr-duty');
  const [doctorName, setDoctorName] = useState('Duty Doctor');
  const [diseaseName, setDiseaseName] = useState('');
  const [appointmentDate, setAppointmentDate] = useState('');
  const [appointmentTime, setAppointmentTime] = useState('');
  const [bookingMethod, setBookingMethod] = useState('Phone GP');
  const [status, setStatus] = useState<AppointmentStatus>('confirmed');
  const [notes, setNotes] = useState('');
  const [reason, setReason] = useState('');

  const [doctorsList, setDoctorsList] = useState<Array<{ id: string; name: string; title: string }>>([
    { id: 'usr-duty', name: 'Duty Doctor', title: 'On-Duty Medical Officer' },
  ]);
  const [catalogTreatments, setCatalogTreatments] = useState<
    Array<{ id: string; name: string; categoryName: string; basePriceBDT: number }>
  >([]);
  const [slotInfo, setSlotInfo] = useState<Array<{ time: string; available: boolean; reason?: string }>>([]);
  const [isLoadingSlots, setIsLoadingSlots] = useState(false);
  const [schedulingRules, setSchedulingRules] = useState<ClinicSchedulingSettings | null>(null);
  const [policyBlockReason, setPolicyBlockReason] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen || !appointment) {
      setError('');
      setReason('');
      setSlotInfo([]);
      setPolicyBlockReason('');
      return;
    }

    const rawApt = appointment as unknown as Record<string, unknown>;
    const initDoctorId = String(appointment.doctorId || rawApt.provider_id || 'usr-duty');
    const initDoctorName = String(appointment.doctorName || rawApt.provider_name || 'Duty Doctor');
    let initDisease = String(appointment.diseaseName || '');
    if (!initDisease && appointment.serviceName) {
      initDisease = appointment.serviceName.includes(':')
        ? appointment.serviceName.split(':')[1]?.trim() || appointment.serviceName
        : appointment.serviceName;
    }

    setBranchId(appointment.branchId || '');
    setDoctorId(initDoctorId);
    setDoctorName(initDoctorName);
    setDiseaseName(initDisease);
    setAppointmentDate(toDateInputValue(appointment.appointmentDate || (rawApt.appointment_date as string)));
    setAppointmentTime(toTimeInputValue(appointment.appointmentTime || (rawApt.start_time as string)));
    setBookingMethod(
      String(appointment.bookingMethod || rawApt.call_reference || 'Phone GP')
    );
    setStatus(appointment.status || 'confirmed');
    setNotes(appointment.notes || '');
    setReason('');
    setError('');

    api.users
      .list({ status: 'active', role: 'doctor' })
      .then((users) => {
        const clinicians = (users || [])
          .filter((u) => String(u.role || '').toLowerCase() === 'doctor')
          .map((u) => ({
            id: u.id,
            name: u.name,
            title: u.specialization || u.designation || 'Dermatologist',
          }));
        const baseList = [
          { id: 'usr-duty', name: 'Duty Doctor', title: 'On-Duty Medical Officer' },
          ...clinicians,
        ];
        if (initDoctorId && initDoctorId !== 'usr-duty' && !baseList.some((d) => d.id === initDoctorId)) {
          baseList.push({
            id: initDoctorId,
            name: initDoctorName,
            title: 'Assigned Doctor',
          });
        }
        setDoctorsList(baseList);
      })
      .catch(() => {
        const fallback = [{ id: 'usr-duty', name: 'Duty Doctor', title: 'On-Duty Medical Officer' }];
        if (initDoctorId && initDoctorId !== 'usr-duty') {
          fallback.push({ id: initDoctorId, name: initDoctorName, title: 'Assigned Doctor' });
        }
        setDoctorsList(fallback);
      });

    api.catalog
      .listTreatments({ activeOnly: true })
      .then((treatments) => setCatalogTreatments(treatments || []))
      .catch(() => {});

    api.settings
      .getScheduling()
      .then((rules) => {
        if (rules) setSchedulingRules(rules);
      })
      .catch(() => {});
  }, [isOpen, appointment]);

  useEffect(() => {
    if (!isOpen || !doctorId || doctorId === 'usr-duty' || !appointmentDate) {
      setSlotInfo([]);
      setPolicyBlockReason('');
      return;
    }
    let active = true;
    setIsLoadingSlots(true);
    api.appointments
      .getAvailability(doctorId, appointmentDate, schedulingRules?.defaultSlotDurationMinutes)
      .then((res) => {
        if (!active) return;
        setSlotInfo(res?.slots || []);
        setPolicyBlockReason(
          res?.blockedByPolicy ? res.blockReason || 'Selected date is outside clinic advance booking limit.' : ''
        );
        if (res?.schedulingRules) setSchedulingRules(res.schedulingRules);
      })
      .catch(() => {
        if (active) {
          setSlotInfo([]);
          setPolicyBlockReason('');
        }
      })
      .finally(() => {
        if (active) setIsLoadingSlots(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, doctorId, appointmentDate, schedulingRules?.defaultSlotDurationMinutes]);

  if (!isOpen || !appointment) return null;

  const origDate = toDateInputValue(appointment.appointmentDate);
  const origTime = toTimeInputValue(appointment.appointmentTime);
  const isScheduleChanged =
    appointmentDate !== origDate ||
    appointmentTime !== origTime ||
    doctorId !== appointment.doctorId ||
    branchId !== appointment.branchId;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!appointmentDate || !appointmentTime) {
      setError('Please select both appointment date and time.');
      return;
    }

    if (policyBlockReason && isScheduleChanged && status !== 'cancelled' && status !== 'no_show') {
      setError(policyBlockReason);
      return;
    }

    try {
      setIsSubmitting(true);
      const nextStatus: AppointmentStatus =
        isScheduleChanged &&
        status === appointment.status &&
        (status === 'booked' || status === 'confirmed')
          ? 'rescheduled'
          : status;

      const updated = await api.appointments.update(appointment.id, {
        branchId: branchId || undefined,
        doctorId,
        doctorName: doctorName || 'Duty Doctor',
        diseaseName: diseaseName.trim() || undefined,
        serviceName: diseaseName.trim() ? `Consultation: ${diseaseName.trim()}` : undefined,
        bookingMethod: bookingMethod || undefined,
        appointmentDate,
        appointmentTime,
        status: nextStatus,
        statusReason: reason.trim() || undefined,
        notes: notes.trim(),
      });

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('appointments-updated', { detail: updated }));
      }

      addToast({
        type: 'success',
        title: isScheduleChanged ? 'Appointment Rescheduled' : 'Appointment Updated',
        description: `${appointment.patientName || 'Patient'} · ${appointmentDate} at ${appointmentTime}`,
      });

      onSaved?.(updated);
      onClose();
    } catch (err: unknown) {
      setError((err as Error).message || 'Failed to update appointment');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
      <div className="w-full max-w-xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50/70">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-100 text-[#0DA54F] flex items-center justify-center">
              <Pencil className="w-4 h-4 text-[#0DA54F]" />
            </div>
            <div>
              <h2 className="font-bold text-slate-900 text-base">Edit / Reschedule Appointment</h2>
              <p className="text-xs text-slate-500">
                Change date, time, doctor, branch, or notes
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-6 py-4 space-y-4 text-xs">
          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-center gap-2 text-xs text-rose-800">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          {/* Read-only Patient Summary */}
          <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200/80 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-full bg-white border border-emerald-200 flex items-center justify-center shrink-0">
                <User className="w-4 h-4 text-[#0DA54F]" />
              </div>
              <div className="min-w-0">
                <p className="font-bold text-slate-900 truncate">{appointment.patientName || 'Patient'}</p>
                <p className="text-[11px] text-emerald-700 font-mono">{appointment.patientPhone || '—'}</p>
              </div>
            </div>
            <span className="text-[10px] font-mono text-slate-500 bg-white px-2 py-1 rounded-lg border border-slate-200 shrink-0">
              {origDate || '—'} · {origTime || '—'}
            </span>
          </div>

          {/* Branch & Doctor */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block font-semibold text-slate-700 mb-1 flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-slate-500" />
                <span>Clinic Branch</span>
              </label>
              <select
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-medium bg-white focus:outline-none focus:ring-2 focus:ring-[#0DA54F]/20 focus:border-[#0DA54F]"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1 flex items-center gap-1.5">
                <Stethoscope className="w-3.5 h-3.5 text-[#0DA54F]" />
                <span>Doctor</span>
              </label>
              <select
                value={doctorId}
                onChange={(e) => {
                  setDoctorId(e.target.value);
                  const doc = doctorsList.find((d) => d.id === e.target.value);
                  setDoctorName(doc ? doc.name : 'Duty Doctor');
                }}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-medium bg-white focus:outline-none focus:ring-2 focus:ring-[#0DA54F]/20 focus:border-[#0DA54F]"
              >
                {doctorsList.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} — {d.title}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Date, Time & Status */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-slate-500" />
                <span>Date</span>
                <span className="text-rose-500">*</span>
              </label>
              <input
                type="date"
                required
                value={appointmentDate}
                onChange={(e) => setAppointmentDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-[#0DA54F]/20 focus:border-[#0DA54F]"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-slate-500" />
                <span>Time</span>
                <span className="text-rose-500">*</span>
              </label>
              <input
                type="time"
                required
                min={schedulingRules?.operatingStartTime || undefined}
                max={schedulingRules?.operatingEndTime || undefined}
                value={appointmentTime}
                onChange={(e) => setAppointmentTime(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-[#0DA54F]/20 focus:border-[#0DA54F]"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as AppointmentStatus)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-medium bg-white focus:outline-none focus:ring-2 focus:ring-[#0DA54F]/20 focus:border-[#0DA54F]"
              >
                {STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Live Slot Availability */}
          {doctorId !== 'usr-duty' && appointmentDate && (
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-slate-700">
                  Live Slot Availability ({doctorName})
                </span>
                {isLoadingSlots && <span className="text-slate-400">Checking...</span>}
              </div>
              {policyBlockReason && (
                <p className="text-[11px] font-semibold text-rose-700 flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{policyBlockReason}</span>
                </p>
              )}
              {slotInfo.length > 0 && (
                <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto">
                  {slotInfo
                    .filter((s) => s.available || (appointmentDate === origDate && s.time === origTime))
                    .slice(0, 12)
                    .map((slot) => (
                      <button
                        key={slot.time}
                        type="button"
                        onClick={() => setAppointmentTime(slot.time)}
                        className={`px-2 py-0.5 rounded text-[10px] font-mono border cursor-pointer ${
                          appointmentTime === slot.time
                            ? 'bg-[#0DA54F] text-white border-[#0DA54F]'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-[#0DA54F]'
                        }`}
                      >
                        {slot.time}
                      </button>
                    ))}
                </div>
              )}
            </div>
          )}

          {/* Disease / Service & Booking Method */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2 space-y-1.5">
              <label className="block font-semibold text-slate-700 mb-1 flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-rose-500" />
                <span>Disease Name / Service</span>
              </label>
              <input
                type="text"
                value={diseaseName}
                onChange={(e) => setDiseaseName(e.target.value)}
                placeholder="e.g. Acne Vulgaris, Melasma, HydraFacial"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-[#0DA54F]/20 focus:border-[#0DA54F]"
              />
              {catalogTreatments.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {catalogTreatments.slice(0, 5).map((tr) => (
                    <button
                      key={tr.id}
                      type="button"
                      onClick={() => setDiseaseName(tr.name)}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-medium border transition-colors cursor-pointer ${
                        diseaseName === tr.name
                          ? 'bg-emerald-50 text-[#0DA54F] border-emerald-300 font-semibold'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {tr.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1 flex items-center gap-1.5">
                <PhoneCall className="w-3.5 h-3.5 text-[#0DA54F]" />
                <span>Booking Method</span>
              </label>
              <select
                value={bookingMethod}
                onChange={(e) => setBookingMethod(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-medium bg-white focus:outline-none focus:ring-2 focus:ring-[#0DA54F]/20 focus:border-[#0DA54F]"
              >
                {!BOOKING_METHODS.includes(bookingMethod) && bookingMethod && (
                  <option value={bookingMethod}>{bookingMethod}</option>
                )}
                {BOOKING_METHODS.map((method) => (
                  <option key={method} value={method}>
                    {method}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Reschedule / Change Reason */}
          {(isScheduleChanged || status !== appointment.status) && (
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Change / Reschedule Reason (Optional)
              </label>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Patient requested evening slot"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-[#0DA54F]/20 focus:border-[#0DA54F]"
              />
            </div>
          )}

          {/* Note */}
          <div>
            <label className="block font-semibold text-slate-700 mb-1 flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-slate-500" />
              <span>Note</span>
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional notes or patient instructions..."
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-[#0DA54F]/20 focus:border-[#0DA54F]"
            />
          </div>

          {/* Footer */}
          <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-bold text-white bg-[#0DA54F] hover:bg-[#0a8740] rounded-xl shadow-xs transition-colors cursor-pointer disabled:opacity-50"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>{isSubmitting ? 'Saving...' : 'Save Changes'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
