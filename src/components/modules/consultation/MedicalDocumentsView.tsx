import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  FileText,
  Search,
  Upload,
  Sparkles,
  Eye,
  Download,
  Image as ImageIcon,
  FileCheck,
  FlaskConical,
  Zap,
  Lock,
  Globe,
  X,
  CheckCircle,
  Pencil,
  Trash2,
  SlidersHorizontal,
  PenTool,
  RotateCcw,
  AlertTriangle,
} from 'lucide-react';
import { useApp } from '../../../context/AppContext.tsx';
import { api } from '../../../api/client.ts';
import type { MedicalAttachment, Patient } from '../../../types/index.ts';
import { formatDateDhaka } from '../../../utils/format.ts';
import { hasPermission } from '../../../utils/rbac.ts';
import { TableSkeleton } from '../../common/Skeleton.tsx';
import { EmptyState } from '../../common/EmptyState.tsx';

type DocCategory = 'Before-After Photos' | 'Informed Consent' | 'Lab & Biopsy' | 'Patch Test';

interface ComparisonPair {
  id: string;
  title: string;
  patientName: string;
  patientCode: string;
  procedureName?: string;
  beforeUrl: string;
  afterUrl: string;
  beforeLabel: string;
  afterLabel: string;
  notes?: string;
  date: string;
}

const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024;
const ACCEPTED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'application/pdf']);

function formatDoctorName(name?: string): string {
  const clean = (name || '').trim();
  if (!clean) return 'Clinic Staff';
  return /^dr\.?\s/i.test(clean) ? clean : `Dr. ${clean}`;
}

function formatBytesLabel(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function buildDownloadUrl(fileUrl: string): string {
  if (!fileUrl) return '#';
  return `${fileUrl}${fileUrl.includes('?') ? '&' : '?'}download=1`;
}

export const MedicalDocumentsView: React.FC = () => {
  const { language, addToast, currentUser } = useApp();
  const isBn = language === 'bn';

  const canUpload = hasPermission(currentUser, 'files:upload');
  const canDelete = hasPermission(currentUser, 'files:delete');

  const [documents, setDocuments] = useState<MedicalAttachment[]>([]);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [liveTreatments, setLiveTreatments] = useState<Array<{ id: string; name: string }>>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [failedThumbnails, setFailedThumbnails] = useState<Record<string, boolean>>({});

  // Lightbox preview state
  const [selectedPreviewDoc, setSelectedPreviewDoc] = useState<MedicalAttachment | null>(null);
  const [previewSliderPos, setPreviewSliderPos] = useState<number>(50);

  // Dynamic Before-After Interactive Comparison state
  const [comparisonSliderPos, setComparisonSliderPos] = useState<number>(50);
  const [selectedPairId, setSelectedPairId] = useState<string>('');

  // Upload / Edit modal state
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [editingDoc, setEditingDoc] = useState<MedicalAttachment | null>(null);
  const [uploadPatientId, setUploadPatientId] = useState('');
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadCategory, setUploadCategory] = useState<DocCategory>('Before-After Photos');
  const [uploadProcedure, setUploadProcedure] = useState('');
  const [uploadSessionNumber, setUploadSessionNumber] = useState<string>('');
  const [uploadPhotoType, setUploadPhotoType] = useState<'before' | 'after' | 'during'>('after');
  const [uploadNotes, setUploadNotes] = useState('');
  const [uploadSigned, setUploadSigned] = useState(true);
  const [uploadConfidential, setUploadConfidential] = useState(true);

  // Real files state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedFilePreview, setSelectedFilePreview] = useState<string>('');
  const [selectedBeforeFile, setSelectedBeforeFile] = useState<File | null>(null);
  const [selectedBeforePreview, setSelectedBeforePreview] = useState<string>('');
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // E-Signature pad state
  const sigCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingSigRef = useRef(false);
  const [hasDrawnSignature, setHasDrawnSignature] = useState(false);

  // Delete confirmation modal state
  const [deleteTargetDoc, setDeleteTargetDoc] = useState<MedicalAttachment | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Load initial data
  useEffect(() => {
    let isMounted = true;
    setIsLoading(true);

    Promise.all([
      api.medicalDocuments.list(),
      api.patients.list(),
      api.catalog.listTreatments({ activeOnly: true }).catch(() => []),
    ])
      .then(([docData, ptData, trData]) => {
        if (!isMounted) return;
        setDocuments(docData || []);
        setPatients(ptData || []);
        setLiveTreatments(trData || []);
        if (ptData && ptData.length > 0) {
          setUploadPatientId(ptData[0].id);
        }
        if (trData && trData.length > 0) {
          setUploadProcedure(trData[0].name);
        }
      })
      .catch((err) => {
        console.error('Failed to load medical documents:', err);
        addToast({
          type: 'error',
          title: isBn ? 'ডকুমেন্ট লোড ব্যর্থ' : 'Failed to load documents',
          description: err instanceof Error ? err.message : 'Server error',
        });
      })
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [addToast, isBn]);

  // Revoke object URLs on change/unmount
  useEffect(() => {
    return () => {
      if (selectedFilePreview.startsWith('blob:')) URL.revokeObjectURL(selectedFilePreview);
    };
  }, [selectedFilePreview]);

  useEffect(() => {
    return () => {
      if (selectedBeforePreview.startsWith('blob:')) URL.revokeObjectURL(selectedBeforePreview);
    };
  }, [selectedBeforePreview]);

  const categories = [
    { id: 'all', label: isBn ? 'সকল ফাইল' : 'All Documents', icon: FileText },
    { id: 'Before-After Photos', label: isBn ? 'বিফোর-আফটার ছবি' : 'Before-After Photos', icon: ImageIcon },
    { id: 'Informed Consent', label: isBn ? 'সম্মতিপত্র (ই-স্বাক্ষর)' : 'Informed Consent', icon: FileCheck },
    { id: 'Lab & Biopsy', label: isBn ? 'ল্যাব ও বায়োপসি' : 'Lab & Biopsy', icon: FlaskConical },
    { id: 'Patch Test', label: isBn ? 'লেজার প্যাচ টেস্ট' : 'Patch Test', icon: Zap },
  ];

  // Build real Before-After comparison pairs from actual uploaded documents
  const comparisonPairs = useMemo<ComparisonPair[]>(() => {
    const pairs: ComparisonPair[] = [];

    // 1. Single records that contain both beforeFileUrl and fileUrl
    for (const doc of documents) {
      if (
        doc.category === 'Before-After Photos' &&
        doc.beforeFileUrl &&
        doc.fileUrl &&
        doc.fileFormat !== 'PDF'
      ) {
        pairs.push({
          id: `paired-${doc.id}`,
          title: doc.title,
          patientName: doc.patientName,
          patientCode: doc.patientCode || doc.patientId,
          procedureName: doc.procedureName,
          beforeUrl: doc.beforeFileUrl,
          afterUrl: doc.fileUrl,
          beforeLabel: 'BEFORE (Baseline)',
          afterLabel: doc.sessionNumber ? `AFTER (Session ${doc.sessionNumber})` : 'AFTER',
          notes: doc.clinicalNotes,
          date: doc.createdAt,
        });
      }
    }

    // 2. Match separate Before & After photos for the same patient
    const byPatient = new Map<string, MedicalAttachment[]>();
    for (const doc of documents) {
      if (doc.category === 'Before-After Photos' && doc.fileFormat !== 'PDF' && !doc.beforeFileUrl) {
        const arr = byPatient.get(doc.patientId) || [];
        arr.push(doc);
        byPatient.set(doc.patientId, arr);
      }
    }
    for (const [patientId, ptDocs] of byPatient.entries()) {
      const befores = ptDocs.filter((d) => d.photoType === 'before');
      const afters = ptDocs.filter((d) => d.photoType === 'after');
      if (befores.length > 0 && afters.length > 0) {
        const beforeDoc = befores[befores.length - 1];
        const afterDoc = afters[0];
        pairs.push({
          id: `patient-pair-${patientId}-${beforeDoc.id}-${afterDoc.id}`,
          title: afterDoc.title || beforeDoc.title,
          patientName: afterDoc.patientName,
          patientCode: afterDoc.patientCode || afterDoc.patientId,
          procedureName: afterDoc.procedureName || beforeDoc.procedureName,
          beforeUrl: beforeDoc.fileUrl,
          afterUrl: afterDoc.fileUrl,
          beforeLabel: beforeDoc.sessionNumber
            ? `BEFORE (Session ${beforeDoc.sessionNumber})`
            : 'BEFORE',
          afterLabel: afterDoc.sessionNumber
            ? `AFTER (Session ${afterDoc.sessionNumber})`
            : 'AFTER',
          notes: afterDoc.clinicalNotes || beforeDoc.clinicalNotes,
          date: afterDoc.createdAt,
        });
      }
    }

    return pairs;
  }, [documents]);

  const activePair = useMemo(() => {
    if (comparisonPairs.length === 0) return null;
    return comparisonPairs.find((p) => p.id === selectedPairId) || comparisonPairs[0];
  }, [comparisonPairs, selectedPairId]);

  const filteredDocuments = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return documents.filter((doc) => {
      const matchCat = activeCategory === 'all' || doc.category === activeCategory;
      const matchSearch =
        !q ||
        doc.title.toLowerCase().includes(q) ||
        doc.documentCode.toLowerCase().includes(q) ||
        doc.patientName.toLowerCase().includes(q) ||
        (doc.patientCode && doc.patientCode.toLowerCase().includes(q)) ||
        doc.patientId.toLowerCase().includes(q) ||
        doc.patientPhone.toLowerCase().includes(q) ||
        (doc.procedureName && doc.procedureName.toLowerCase().includes(q));
      return matchCat && matchSearch;
    });
  }, [documents, activeCategory, searchQuery]);

  const resetModalState = () => {
    setEditingDoc(null);
    setUploadTitle('');
    setUploadCategory('Before-After Photos');
    setUploadSessionNumber('');
    setUploadPhotoType('after');
    setUploadNotes('');
    setUploadSigned(true);
    setUploadConfidential(true);
    setSelectedFile(null);
    setSelectedFilePreview('');
    setSelectedBeforeFile(null);
    setSelectedBeforePreview('');
    setHasDrawnSignature(false);
    if (patients.length > 0) setUploadPatientId(patients[0].id);
    if (liveTreatments.length > 0) setUploadProcedure(liveTreatments[0].name);
  };

  const openCreateModal = () => {
    resetModalState();
    setIsUploadModalOpen(true);
  };

  const openEditModal = (doc: MedicalAttachment) => {
    setEditingDoc(doc);
    setUploadPatientId(doc.patientId);
    setUploadTitle(doc.title);
    setUploadCategory(doc.category);
    setUploadProcedure(doc.procedureName || '');
    setUploadSessionNumber(doc.sessionNumber ? String(doc.sessionNumber) : '');
    setUploadPhotoType(doc.photoType || 'after');
    setUploadNotes(doc.clinicalNotes || '');
    setUploadSigned(Boolean(doc.signedByPatient));
    setUploadConfidential(doc.isConfidential !== false);
    setSelectedFile(null);
    setSelectedFilePreview('');
    setSelectedBeforeFile(null);
    setSelectedBeforePreview('');
    setHasDrawnSignature(false);
    setIsUploadModalOpen(true);
  };

  const validatePickedFile = (file: File, imagesOnly = false): boolean => {
    if (file.size > MAX_FILE_SIZE_BYTES) {
      addToast({
        type: 'warning',
        title: isBn ? 'ফাইল অনেক বড়' : 'File Too Large',
        description: isBn
          ? 'সর্বোচ্চ ১৫ মেগাবাইট পর্যন্ত ফাইল আপলোড করা যাবে।'
          : 'Maximum allowed file size is 15 MB.',
      });
      return false;
    }
    const allowed = imagesOnly
      ? new Set(['image/png', 'image/jpeg', 'image/webp'])
      : ACCEPTED_MIME_TYPES;
    if (!allowed.has(file.type)) {
      addToast({
        type: 'warning',
        title: isBn ? 'অসমর্থিত ফাইল ফরম্যাট' : 'Unsupported File Type',
        description: imagesOnly
          ? 'Only PNG, JPG, or WEBP images are supported for photo comparison.'
          : 'Only PNG, JPG, WEBP images or PDF documents are supported.',
      });
      return false;
    }
    return true;
  };

  const handlePrimaryFileSelect = (file: File | undefined) => {
    if (!file || !validatePickedFile(file, uploadCategory === 'Before-After Photos')) return;
    setSelectedFile(file);
    if (file.type.startsWith('image/')) {
      setSelectedFilePreview(URL.createObjectURL(file));
    } else {
      setSelectedFilePreview('');
    }
    if (!uploadTitle.trim()) {
      const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
      setUploadTitle(baseName);
    }
  };

  const handleBeforeFileSelect = (file: File | undefined) => {
    if (!file || !validatePickedFile(file, true)) return;
    setSelectedBeforeFile(file);
    setSelectedBeforePreview(URL.createObjectURL(file));
  };

  // Signature pad pointer handlers
  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = sigCanvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handleSigPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = sigCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    canvas.setPointerCapture(e.pointerId);
    const pt = getCanvasPoint(e);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    isDrawingSigRef.current = true;
  };

  const handleSigPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingSigRef.current) return;
    const canvas = sigCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const pt = getCanvasPoint(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    setHasDrawnSignature(true);
    setUploadSigned(true);
  };

  const handleSigPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingSigRef.current) return;
    isDrawingSigRef.current = false;
    try {
      sigCanvasRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture already released
    }
  };

  const clearSignaturePad = () => {
    const canvas = sigCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasDrawnSignature(false);
  };

  const handleSaveDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadPatientId || !uploadTitle.trim()) {
      addToast({
        type: 'warning',
        title: isBn ? 'তথ্য অসম্পূর্ণ' : 'Incomplete Form',
        description: isBn
          ? 'অনুগ্রহ করে রোগী নির্বাচন ও ডকুমেন্টের নাম প্রদান করুন।'
          : 'Please select a patient and enter a document title.',
      });
      return;
    }

    const signatureDataUrl =
      uploadCategory === 'Informed Consent' && hasDrawnSignature && sigCanvasRef.current
        ? sigCanvasRef.current.toDataURL('image/png')
        : undefined;

    if (!editingDoc && !selectedFile && !signatureDataUrl) {
      addToast({
        type: 'warning',
        title: isBn ? 'ফাইল সংযুক্ত করুন' : 'File Attachment Required',
        description: isBn
          ? 'অনুগ্রহ করে PNG/JPG ছবি, PDF ফাইল অথবা ডিজিটাল স্বাক্ষর যুক্ত করুন।'
          : 'Please attach a PNG/JPG photo, PDF file, or draw a digital signature.',
      });
      return;
    }

    try {
      setIsSubmitting(true);
      let uploadedMain:
        | {
            storagePath: string;
            fileFormat: 'PNG' | 'JPG' | 'PDF';
            fileSize: string;
          }
        | undefined;
      let uploadedBefore:
        | {
            storagePath: string;
          }
        | undefined;

      if (selectedFile) {
        uploadedMain = await api.files.uploadMultipart(
          selectedFile,
          uploadCategory,
          uploadPatientId
        );
      }

      if (uploadCategory === 'Before-After Photos' && selectedBeforeFile) {
        uploadedBefore = await api.files.uploadMultipart(
          selectedBeforeFile,
          uploadCategory,
          uploadPatientId
        );
      }

      const parsedSession = uploadSessionNumber.trim()
        ? Number.parseInt(uploadSessionNumber.trim(), 10)
        : undefined;

      if (editingDoc) {
        const updated = await api.medicalDocuments.update(editingDoc.id, {
          title: uploadTitle.trim(),
          category: uploadCategory,
          procedureName: uploadProcedure.trim() || undefined,
          sessionNumber: Number.isFinite(parsedSession) ? parsedSession : null,
          photoType: uploadCategory === 'Before-After Photos' ? uploadPhotoType : null,
          clinicalNotes: uploadNotes.trim() || null,
          signedByPatient: uploadSigned,
          isConfidential: uploadConfidential,
          ...(uploadedMain
            ? {
                storagePath: uploadedMain.storagePath,
                fileFormat: uploadedMain.fileFormat,
                fileSize: uploadedMain.fileSize,
              }
            : {}),
          ...(uploadedBefore ? { beforeStoragePath: uploadedBefore.storagePath } : {}),
          ...(signatureDataUrl ? { signatureDataUrl } : {}),
        });
        setDocuments((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
        if (selectedPreviewDoc?.id === updated.id) {
          setSelectedPreviewDoc(updated);
        }
        addToast({
          type: 'success',
          title: isBn ? 'ডকুমেন্ট আপডেট হয়েছে' : 'Document Updated',
          description: `"${updated.title}" (${updated.documentCode}) updated.`,
        });
      } else {
        const selectedPt = patients.find((p) => p.id === uploadPatientId);
        const created = await api.medicalDocuments.create({
          patientId: uploadPatientId,
          title: uploadTitle.trim(),
          category: uploadCategory,
          procedureName: uploadProcedure.trim() || undefined,
          sessionNumber: Number.isFinite(parsedSession) ? parsedSession : undefined,
          photoType: uploadCategory === 'Before-After Photos' ? uploadPhotoType : undefined,
          storagePath: uploadedMain?.storagePath,
          beforeStoragePath: uploadedBefore?.storagePath,
          signatureDataUrl,
          fileFormat: uploadedMain?.fileFormat || 'PNG',
          fileSize: uploadedMain?.fileSize || (signatureDataUrl ? 'E-Signature PNG' : undefined),
          clinicalNotes: uploadNotes.trim() || undefined,
          signedByPatient: uploadSigned || Boolean(signatureDataUrl),
          isConfidential: uploadConfidential,
        });
        setDocuments((prev) => [created, ...prev]);
        addToast({
          type: 'success',
          title: isBn ? 'ডকুমেন্ট সংরক্ষিত হয়েছে' : 'Document Saved Successfully',
          description: isBn
            ? `"${created.title}" রোগী ${selectedPt?.name || ''}-এর ফাইলে যুক্ত হয়েছে।`
            : `Document archived under ${selectedPt?.name || 'patient'} (${created.documentCode}).`,
        });
      }

      setIsUploadModalOpen(false);
      resetModalState();
    } catch (err) {
      addToast({
        type: 'error',
        title: isBn ? 'সংরক্ষণ ব্যর্থ' : 'Save Failed',
        description: err instanceof Error ? err.message : 'Server error',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTargetDoc) return;
    try {
      setIsDeleting(true);
      await api.medicalDocuments.remove(deleteTargetDoc.id);
      setDocuments((prev) => prev.filter((d) => d.id !== deleteTargetDoc.id));
      if (selectedPreviewDoc?.id === deleteTargetDoc.id) {
        setSelectedPreviewDoc(null);
      }
      addToast({
        type: 'success',
        title: isBn ? 'ডকুমেন্ট আর্কাইভ থেকে মুছে ফেলা হয়েছে' : 'Document Removed',
        description: `${deleteTargetDoc.documentCode} (${deleteTargetDoc.title}) removed.`,
      });
      setDeleteTargetDoc(null);
    } catch (err) {
      addToast({
        type: 'error',
        title: isBn ? 'মুছে ফেলা ব্যর্থ' : 'Delete Failed',
        description: err instanceof Error ? err.message : 'Server error',
      });
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      {/* Top Header Card */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#0DA54F] to-[#0a8740] flex items-center justify-center text-white shadow-sm shrink-0">
            <FileCheck className="w-5 h-5 text-white" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                {isBn ? 'মেডিক্যাল ডকুমেন্টস ও ক্লিনিক্যাল ফাইল' : 'Medical Documents & Clinical Attachments'}
              </h1>
              <span className="text-[10px] px-2 py-0.5 rounded-full font-bold uppercase bg-emerald-100 text-[#0DA54F] border border-emerald-200">
                Private EMR Storage
              </span>
              <span className="text-[10px] px-2 py-0.5 rounded-full font-bold uppercase bg-slate-100 text-slate-700 border border-slate-200">
                RBAC & E-Sign
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              {isBn
                ? 'রিয়েল বিফোর-আফটার ক্লিনিক্যাল ফটো, ডিজিটাল ই-স্বাক্ষর সম্মতিপত্র, ল্যাব রিপোর্ট এবং লেজার প্যাচ টেস্ট ফাইল'
                : 'Real stored before/after clinical photography, digitally signed consent forms, biopsy lab reports, and laser patch test files.'}
            </p>
          </div>
        </div>

        {canUpload && (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#0DA54F] hover:bg-[#0b8841] text-white rounded-xl text-xs font-semibold transition-all shadow-xs cursor-pointer self-start md:self-auto shrink-0"
          >
            <Upload className="w-4 h-4" />
            <span>{isBn ? 'নতুন ডকুমেন্ট আপলোড' : 'Upload Clinical Document'}</span>
          </button>
        )}
      </div>

      {/* Filter Tabs & Search Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs space-y-3">
        <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
          {categories.map((cat) => {
            const Icon = cat.icon;
            const isActive = activeCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setActiveCategory(cat.id)}
                className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                  isActive
                    ? 'bg-[#0DA54F] text-white shadow-xs'
                    : 'bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900 border border-slate-200/80'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${isActive ? 'text-white' : 'text-[#0DA54F]'}`} />
                <span>{cat.label}</span>
              </button>
            );
          })}
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              isBn
                ? 'পেশেন্ট আইডি (SX-...), নাম, ফোন, ডকুমেন্ট কোড বা প্রসিডিউরের নাম দিয়ে খুঁজুন...'
                : 'Search by Patient ID (SX-...), Name, Phone, Document code, or Procedure...'
            }
            className="w-full pl-9 pr-8 py-2 bg-slate-50 hover:bg-white focus:bg-white rounded-lg text-xs border border-slate-200 focus:outline-none focus:ring-2 focus:ring-[#0DA54F]/20 focus:border-[#0DA54F] transition-all"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Dynamic Real Before-After Photo Comparison (Only shown when real paired images exist) */}
      {(activeCategory === 'all' || activeCategory === 'Before-After Photos') && activePair && (
        <div className="bg-slate-900 text-white rounded-2xl p-5 border border-slate-800 shadow-md">
          <div className="flex flex-col lg:flex-row items-center gap-6">
            <div className="flex-1 space-y-2.5 w-full">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#0DA54F] text-white uppercase tracking-wider">
                    Real Before / After Comparison
                  </span>
                  <span className="text-xs text-slate-400">{formatDateDhaka(activePair.date)}</span>
                </div>
                {comparisonPairs.length > 1 && (
                  <select
                    value={activePair.id}
                    onChange={(e) => setSelectedPairId(e.target.value)}
                    className="bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-slate-200 focus:outline-none focus:border-[#0DA54F]"
                  >
                    {comparisonPairs.map((pair) => (
                      <option key={pair.id} value={pair.id}>
                        {pair.patientName} ({pair.patientCode}) — {pair.title}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <h3 className="text-base font-bold text-white">{activePair.title}</h3>
              {activePair.notes && (
                <p className="text-xs text-slate-300 leading-relaxed">{activePair.notes}</p>
              )}
              <div className="flex items-center gap-3 pt-1 text-xs text-slate-400 flex-wrap">
                <span>
                  Patient: <strong className="text-slate-200">{activePair.patientName}</strong> (
                  {activePair.patientCode})
                </span>
                {activePair.procedureName && (
                  <>
                    <span>·</span>
                    <span>Procedure: {activePair.procedureName}</span>
                  </>
                )}
              </div>
            </div>

            {/* Real Dual-Image Split Slider */}
            <div className="w-full lg:w-96 h-52 relative rounded-xl overflow-hidden border border-emerald-500/40 select-none bg-slate-950 shrink-0">
              <img
                src={activePair.afterUrl}
                alt={activePair.afterLabel}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div
                style={{ width: `${comparisonSliderPos}%` }}
                className="absolute inset-y-0 left-0 overflow-hidden border-r-2 border-white"
              >
                <img
                  src={activePair.beforeUrl}
                  alt={activePair.beforeLabel}
                  referrerPolicy="no-referrer"
                  className="h-full object-cover max-w-none"
                  style={{ width: '384px' }}
                />
              </div>

              <div className="absolute top-2.5 left-2.5 right-2.5 flex justify-between text-[10px] font-bold pointer-events-none">
                <span className="px-2 py-0.5 rounded bg-black/75 text-rose-200">
                  {activePair.beforeLabel}
                </span>
                <span className="px-2 py-0.5 rounded bg-black/75 text-emerald-300">
                  {activePair.afterLabel}
                </span>
              </div>

              <div className="absolute inset-x-3 bottom-2.5 z-10 bg-black/55 rounded-lg px-2.5 py-1.5 backdrop-blur-xs">
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={comparisonSliderPos}
                  onChange={(e) => setComparisonSliderPos(Number(e.target.value))}
                  aria-label="Before and after image split slider"
                  className="w-full accent-[#0DA54F] cursor-ew-resize"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Documents Grid */}
      {isLoading ? (
        <TableSkeleton rows={4} cols={4} />
      ) : filteredDocuments.length === 0 ? (
        <EmptyState
          title={isBn ? 'কোনো মেডিক্যাল ডকুমেন্ট পাওয়া যায়নি' : 'No Medical Documents Found'}
          description={
            searchQuery
              ? isBn
                ? `"${searchQuery}" এর সাথে মিলে এমন কোনো ফাইল নেই।`
                : `No clinical document matching "${searchQuery}".`
              : isBn
              ? 'এখনো কোনো ক্লিনিক্যাল ফাইল আপলোড করা হয়নি। বাস্তব ছবি, সম্মতিপত্র বা রিপোর্ট আপলোড করুন।'
              : 'No clinical attachments have been uploaded yet. Upload a real photo, signed consent form, or lab PDF.'
          }
          actionLabel={canUpload ? (isBn ? 'ডকুমেন্ট আপলোড করুন' : 'Upload Clinical Document') : undefined}
          onAction={canUpload ? openCreateModal : undefined}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredDocuments.map((doc) => {
            const isImage = doc.fileFormat !== 'PDF';
            const thumbSrc = doc.thumbnailUrl || doc.fileUrl;
            const thumbBroken = failedThumbnails[doc.id];

            return (
              <div
                key={doc.id}
                className="bg-white rounded-xl border border-slate-200 hover:border-emerald-300 shadow-xs hover:shadow-md transition-all duration-200 p-4 flex flex-col justify-between group"
              >
                <div>
                  {/* Header: Category Badge & Code */}
                  <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100">
                    <div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                            doc.category === 'Informed Consent'
                              ? 'bg-purple-50 text-purple-700 border border-purple-200'
                              : doc.category === 'Before-After Photos'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : doc.category === 'Patch Test'
                              ? 'bg-amber-50 text-amber-700 border border-amber-200'
                              : 'bg-blue-50 text-blue-700 border border-blue-200'
                          }`}
                        >
                          {doc.category}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                            doc.isConfidential
                              ? 'bg-slate-100 text-slate-600'
                              : 'bg-emerald-50 text-[#0DA54F]'
                          }`}
                          title={
                            doc.isConfidential
                              ? 'Restricted to clinical staff'
                              : 'Visible on Patient Portal'
                          }
                        >
                          {doc.isConfidential ? (
                            <Lock className="w-2.5 h-2.5" />
                          ) : (
                            <Globe className="w-2.5 h-2.5" />
                          )}
                          <span>{doc.isConfidential ? 'Confidential' : 'Portal'}</span>
                        </span>
                      </div>
                      <span className="font-mono text-[11px] text-slate-400 block mt-1">
                        {doc.documentCode}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-100 text-slate-600">
                        {doc.fileFormat}
                      </span>
                      <span className="text-[10px] text-slate-400">{doc.fileSize}</span>
                    </div>
                  </div>

                  {/* Real Media Thumbnail */}
                  <div
                    onClick={() => {
                      setPreviewSliderPos(50);
                      setSelectedPreviewDoc(doc);
                    }}
                    className="mt-3 h-36 rounded-lg overflow-hidden border border-slate-200/80 bg-slate-50 flex items-center justify-center relative cursor-pointer"
                  >
                    {isImage && thumbSrc && !thumbBroken ? (
                      <img
                        src={thumbSrc}
                        alt={doc.title}
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setFailedThumbnails((prev) => ({ ...prev, [doc.id]: true }))
                        }
                        className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                      />
                    ) : (
                      <div className="flex flex-col items-center justify-center text-slate-400 gap-1.5 px-4 text-center">
                        {doc.fileFormat === 'PDF' ? (
                          <FileText className="w-8 h-8 text-rose-500" />
                        ) : (
                          <ImageIcon className="w-8 h-8 text-slate-300" />
                        )}
                        <span className="text-[11px] font-semibold text-slate-600">
                          {doc.fileFormat === 'PDF'
                            ? 'Click to open PDF document'
                            : 'Clinical Image Attached'}
                        </span>
                      </div>
                    )}

                    {doc.photoType && (
                      <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-black/70 text-white text-[10px] font-bold uppercase tracking-wider">
                        {doc.photoType}
                      </span>
                    )}
                    {doc.beforeFileUrl && (
                      <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded bg-[#0DA54F]/90 text-white text-[10px] font-bold flex items-center gap-1">
                        <SlidersHorizontal className="w-2.5 h-2.5" />
                        <span>Before + After</span>
                      </span>
                    )}
                  </div>

                  {/* Title & Procedure */}
                  <div className="py-3 border-b border-slate-100 space-y-1">
                    <h3 className="font-bold text-sm text-slate-900 group-hover:text-[#0DA54F] transition-colors line-clamp-2">
                      {doc.title}
                    </h3>
                    {doc.procedureName && (
                      <p className="text-[11px] text-slate-500 flex items-center gap-1">
                        <Sparkles className="w-3 h-3 text-[#0DA54F]" />
                        <span>{doc.procedureName}</span>
                        {doc.sessionNumber && <span>(Session #{doc.sessionNumber})</span>}
                      </p>
                    )}
                  </div>

                  {/* Patient & Doctor metadata */}
                  <div className="py-3 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between text-slate-700 gap-2">
                      <span className="font-semibold truncate">{doc.patientName}</span>
                      <span className="font-mono text-[11px] text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded shrink-0">
                        {doc.patientCode || doc.patientId}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <span>{formatDoctorName(doc.doctorName)}</span>
                      <span>{formatDateDhaka(doc.createdAt)}</span>
                    </div>

                    {/* Legal Signature Status */}
                    {doc.category === 'Informed Consent' && (
                      <div className="pt-1.5">
                        <div
                          className={`flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-lg border ${
                            doc.signedByPatient
                              ? 'text-emerald-700 bg-emerald-50/80 border-emerald-200/80'
                              : 'text-amber-700 bg-amber-50 border-amber-200'
                          }`}
                        >
                          <CheckCircle
                            className={`w-3.5 h-3.5 ${
                              doc.signedByPatient ? 'text-[#0DA54F]' : 'text-amber-600'
                            }`}
                          />
                          <span>
                            {doc.signedByPatient
                              ? `Digitally Signed (${doc.signatureDate || 'Verified'})`
                              : 'Pending Patient Signature'}
                          </span>
                        </div>
                      </div>
                    )}

                    {doc.clinicalNotes && (
                      <p className="text-[11px] text-slate-500 line-clamp-2 italic pt-1">
                        "{doc.clinicalNotes}"
                      </p>
                    )}
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="pt-3 border-t border-slate-100 flex items-center gap-2 mt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewSliderPos(50);
                      setSelectedPreviewDoc(doc);
                    }}
                    className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5 text-slate-600" />
                    <span>{isBn ? 'দেখুন' : 'Preview'}</span>
                  </button>

                  <a
                    href={buildDownloadUrl(doc.fileUrl)}
                    download
                    className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 bg-[#0DA54F] hover:bg-[#0b8841] text-white rounded-lg text-xs font-semibold transition-colors shadow-2xs"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{isBn ? 'ডাউনলোড' : 'Download'}</span>
                  </a>

                  {canUpload && (
                    <button
                      type="button"
                      onClick={() => openEditModal(doc)}
                      title={isBn ? 'সম্পাদনা' : 'Edit Document'}
                      className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  )}

                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => setDeleteTargetDoc(doc)}
                      title={isBn ? 'মুছুন' : 'Delete Document'}
                      className="p-2 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Real Document Lightbox / Preview Modal */}
      {selectedPreviewDoc && (
        <div className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl max-w-3xl w-full border border-slate-200 shadow-2xl overflow-hidden my-8 max-h-[92vh] flex flex-col">
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-[#0DA54F] flex items-center justify-center text-white shrink-0">
                  <FileCheck className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-bold text-sm tracking-tight truncate">
                    {selectedPreviewDoc.title}
                  </h3>
                  <p className="text-[11px] text-slate-400 font-mono truncate">
                    {selectedPreviewDoc.documentCode} · {selectedPreviewDoc.category} ·{' '}
                    {selectedPreviewDoc.fileFormat} ({selectedPreviewDoc.fileSize})
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedPreviewDoc(null)}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 text-slate-800 text-xs">
              <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <span className="text-slate-400 block text-[10px] uppercase font-bold">Patient</span>
                  <span className="font-bold text-slate-900">{selectedPreviewDoc.patientName}</span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[10px] uppercase font-bold">Patient ID</span>
                  <span className="font-mono text-slate-700">
                    {selectedPreviewDoc.patientCode || selectedPreviewDoc.patientId}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[10px] uppercase font-bold">Uploaded By</span>
                  <span className="text-slate-900">{formatDoctorName(selectedPreviewDoc.doctorName)}</span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[10px] uppercase font-bold">Visibility & Date</span>
                  <span className="text-slate-700">
                    {selectedPreviewDoc.isConfidential ? 'Confidential' : 'Portal Shared'} ·{' '}
                    {formatDateDhaka(selectedPreviewDoc.createdAt)}
                  </span>
                </div>
              </div>

              {/* Real Media Display */}
              {selectedPreviewDoc.beforeFileUrl &&
              selectedPreviewDoc.fileUrl &&
              selectedPreviewDoc.fileFormat !== 'PDF' ? (
                <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-950 relative h-80 select-none">
                  <img
                    src={selectedPreviewDoc.fileUrl}
                    alt="After clinical capture"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain"
                  />
                  <div
                    style={{ width: `${previewSliderPos}%` }}
                    className="absolute inset-y-0 left-0 overflow-hidden border-r-2 border-[#0DA54F] bg-slate-950"
                  >
                    <img
                      src={selectedPreviewDoc.beforeFileUrl}
                      alt="Before clinical capture"
                      referrerPolicy="no-referrer"
                      className="h-full object-contain max-w-none"
                      style={{ width: '700px' }}
                    />
                  </div>
                  <div className="absolute top-3 left-3 right-3 flex justify-between text-[11px] font-bold pointer-events-none">
                    <span className="px-2.5 py-0.5 rounded bg-black/75 text-rose-200">BEFORE</span>
                    <span className="px-2.5 py-0.5 rounded bg-black/75 text-emerald-300">AFTER</span>
                  </div>
                  <div className="absolute inset-x-4 bottom-3 bg-black/60 rounded-lg px-3 py-1.5">
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={previewSliderPos}
                      onChange={(e) => setPreviewSliderPos(Number(e.target.value))}
                      aria-label="Lightbox before after slider"
                      className="w-full accent-[#0DA54F] cursor-ew-resize"
                    />
                  </div>
                </div>
              ) : selectedPreviewDoc.fileFormat === 'PDF' ? (
                <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                  <iframe
                    src={selectedPreviewDoc.fileUrl}
                    title={selectedPreviewDoc.title}
                    className="w-full h-[420px] bg-white"
                  />
                </div>
              ) : (
                <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-950 flex items-center justify-center p-2">
                  <img
                    src={selectedPreviewDoc.fileUrl}
                    alt={selectedPreviewDoc.title}
                    referrerPolicy="no-referrer"
                    className="max-h-[420px] w-auto object-contain rounded-lg"
                  />
                </div>
              )}

              {/* Captured E-Signature Preview */}
              {selectedPreviewDoc.signatureUrl && (
                <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5 text-emerald-800 font-bold">
                      <CheckCircle className="w-4 h-4 text-[#0DA54F]" />
                      <span>Patient Digital E-Signature</span>
                    </div>
                    <p className="text-[11px] text-slate-600">
                      Captured on {selectedPreviewDoc.signatureDate || formatDateDhaka(selectedPreviewDoc.createdAt)}
                    </p>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg p-2 shrink-0">
                    <img
                      src={selectedPreviewDoc.signatureUrl}
                      alt="Patient signature"
                      referrerPolicy="no-referrer"
                      className="h-16 w-44 object-contain"
                    />
                  </div>
                </div>
              )}

              {selectedPreviewDoc.clinicalNotes && (
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block mb-1">
                    Clinical Notes
                  </span>
                  <p className="text-slate-700 leading-relaxed">{selectedPreviewDoc.clinicalNotes}</p>
                </div>
              )}

              <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 flex items-start gap-2 text-[11px] text-amber-900">
                <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <p>
                  <strong>RBAC & Branch Privacy Protected:</strong> Private medical files are served only
                  to authorized branch staff with explicit permission checks and audit logging.
                </p>
              </div>
            </div>

            <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs shrink-0">
              <button
                type="button"
                onClick={() => setSelectedPreviewDoc(null)}
                className="px-4 py-1.5 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-200 transition-colors font-semibold cursor-pointer"
              >
                Close Preview
              </button>

              <a
                href={buildDownloadUrl(selectedPreviewDoc.fileUrl)}
                download
                className="px-4 py-1.5 bg-[#0DA54F] hover:bg-[#0b8841] text-white rounded-lg font-semibold flex items-center gap-1.5 shadow-xs"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Attachment</span>
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Upload / Edit Clinical File Modal */}
      {isUploadModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl max-w-xl w-full border border-slate-200 shadow-2xl overflow-hidden my-8 max-h-[92vh] flex flex-col">
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <Upload className="w-4 h-4 text-[#0DA54F]" />
                <h3 className="font-bold text-sm">
                  {editingDoc
                    ? isBn
                      ? 'ডকুমেন্ট সম্পাদনা করুন'
                      : `Edit Document (${editingDoc.documentCode})`
                    : isBn
                    ? 'নতুন ক্লিনিক্যাল ফাইল আপলোড'
                    : 'Upload Clinical Document'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsUploadModalOpen(false);
                  resetModalState();
                }}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveDocument} className="p-6 space-y-4 text-xs overflow-y-auto">
              {/* Patient Selector */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isBn ? 'রোগী নির্বাচন করুন *' : 'Select Patient *'}
                </label>
                <select
                  value={uploadPatientId}
                  disabled={Boolean(editingDoc)}
                  onChange={(e) => setUploadPatientId(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-800 font-medium focus:ring-2 focus:ring-[#0DA54F]/20 focus:border-[#0DA54F] disabled:opacity-60"
                >
                  {patients.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.patientIdCode || p.id}) - {p.phone}
                    </option>
                  ))}
                </select>
              </div>

              {/* Category + Photo Stage */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {isBn ? 'ফাইলের ক্যাটাগরি *' : 'Document Category *'}
                  </label>
                  <select
                    value={uploadCategory}
                    onChange={(e) => setUploadCategory(e.target.value as DocCategory)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-800 font-medium focus:ring-2 focus:ring-[#0DA54F]/20 focus:border-[#0DA54F]"
                  >
                    <option value="Before-After Photos">Before-After Photos (ক্লিনিক্যাল ছবি)</option>
                    <option value="Informed Consent">Informed Consent (আইনি সম্মতিপত্র)</option>
                    <option value="Lab & Biopsy">Lab & Biopsy (ল্যাব ও বায়োপসি)</option>
                    <option value="Patch Test">Patch Test (লেজার প্যাচ টেস্ট)</option>
                  </select>
                </div>

                {uploadCategory === 'Before-After Photos' && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Photo Stage</label>
                      <select
                        value={uploadPhotoType}
                        onChange={(e) =>
                          setUploadPhotoType(e.target.value as 'before' | 'after' | 'during')
                        }
                        className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-800 font-medium"
                      >
                        <option value="before">Before</option>
                        <option value="during">During</option>
                        <option value="after">After</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Session #</label>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={uploadSessionNumber}
                        onChange={(e) => setUploadSessionNumber(e.target.value)}
                        placeholder="e.g. 3"
                        className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-800"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Title */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isBn ? 'ডকুমেন্টের শিরোনাম *' : 'Document Title *'}
                </label>
                <input
                  type="text"
                  required
                  value={uploadTitle}
                  onChange={(e) => setUploadTitle(e.target.value)}
                  placeholder="e.g. HydraFacial Glow & Melasma Toning - Session 3"
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:ring-2 focus:ring-[#0DA54F]/20 focus:border-[#0DA54F]"
                />
              </div>

              {/* Real File Upload Dropzone */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {uploadCategory === 'Before-After Photos'
                    ? editingDoc
                      ? 'Replace Primary Clinical Photo (PNG / JPG / WEBP)'
                      : 'Upload Clinical Photo (PNG / JPG / WEBP, max 15 MB) *'
                    : editingDoc
                    ? 'Replace Attachment File (PNG / JPG / PDF)'
                    : 'Upload File (PNG / JPG / PDF, max 15 MB)'}
                </label>
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingFile(true);
                  }}
                  onDragLeave={() => setIsDraggingFile(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDraggingFile(false);
                    handlePrimaryFileSelect(e.dataTransfer.files?.[0]);
                  }}
                  className={`border-2 border-dashed rounded-xl p-4 text-center transition-colors ${
                    isDraggingFile
                      ? 'border-[#0DA54F] bg-emerald-50'
                      : 'border-slate-300 bg-slate-50/70 hover:border-emerald-400'
                  }`}
                >
                  <input
                    id="clinical-file-input"
                    type="file"
                    accept={
                      uploadCategory === 'Before-After Photos'
                        ? 'image/png,image/jpeg,image/webp'
                        : 'image/png,image/jpeg,image/webp,application/pdf'
                    }
                    onChange={(e) => handlePrimaryFileSelect(e.target.files?.[0])}
                    className="hidden"
                  />
                  <label htmlFor="clinical-file-input" className="cursor-pointer block space-y-1.5">
                    {selectedFilePreview ? (
                      <img
                        src={selectedFilePreview}
                        alt="Selected preview"
                        className="h-24 mx-auto rounded-lg object-cover border border-slate-200"
                      />
                    ) : (
                      <Upload className="w-6 h-6 text-[#0DA54F] mx-auto" />
                    )}
                    {selectedFile ? (
                      <div className="text-slate-800 font-semibold">
                        {selectedFile.name}{' '}
                        <span className="text-slate-500 font-normal">
                          ({formatBytesLabel(selectedFile.size)})
                        </span>
                      </div>
                    ) : editingDoc ? (
                      <div className="text-slate-600">
                        Current file: <strong>{editingDoc.fileFormat}</strong> ({editingDoc.fileSize}
                        ) — click or drop to replace
                      </div>
                    ) : (
                      <div className="text-slate-600">
                        <span className="font-semibold text-[#0DA54F]">Click to browse</span> or drag
                        and drop real PNG, JPG, WEBP, or PDF file
                      </div>
                    )}
                  </label>
                </div>
              </div>

              {/* Optional Paired Baseline Before Photo */}
              {uploadCategory === 'Before-After Photos' && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="font-bold text-slate-700">
                      Optional Paired "Before" Baseline Photo (for split slider)
                    </label>
                    {selectedBeforeFile && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedBeforeFile(null);
                          setSelectedBeforePreview('');
                        }}
                        className="text-[11px] text-rose-600 hover:underline cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => handleBeforeFileSelect(e.target.files?.[0])}
                    className="w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-slate-300 file:text-xs file:font-semibold file:bg-white file:text-slate-700 hover:file:bg-slate-100"
                  />
                  {selectedBeforePreview && (
                    <img
                      src={selectedBeforePreview}
                      alt="Baseline preview"
                      className="h-20 rounded-lg object-cover border border-slate-200"
                    />
                  )}
                </div>
              )}

              {/* Digital E-Signature Canvas for Informed Consent */}
              {uploadCategory === 'Informed Consent' && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="font-bold text-slate-700 flex items-center gap-1.5">
                      <PenTool className="w-3.5 h-3.5 text-[#0DA54F]" />
                      <span>Patient Digital Signature Pad (Mouse / Touch)</span>
                    </label>
                    <button
                      type="button"
                      onClick={clearSignaturePad}
                      className="inline-flex items-center gap-1 text-[11px] text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Clear</span>
                    </button>
                  </div>
                  <canvas
                    ref={sigCanvasRef}
                    width={460}
                    height={120}
                    onPointerDown={handleSigPointerDown}
                    onPointerMove={handleSigPointerMove}
                    onPointerUp={handleSigPointerUp}
                    onPointerLeave={handleSigPointerUp}
                    className="w-full h-28 bg-white border border-slate-300 rounded-lg touch-none cursor-crosshair"
                  />
                  <p className="text-[11px] text-slate-500">
                    {hasDrawnSignature
                      ? 'Signature captured and will be saved securely as PNG.'
                      : 'Sign above to attach a real patient e-signature PNG (optional if uploading a signed PDF).'}
                  </p>
                </div>
              )}

              {/* Associated Procedure */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isBn ? 'সম্পর্কিত প্রসিডিউর' : 'Associated Aesthetic Procedure'}
                </label>
                {liveTreatments.length > 0 && (
                  <select
                    value={
                      liveTreatments.some((t) => t.name === uploadProcedure)
                        ? uploadProcedure
                        : '__custom__'
                    }
                    onChange={(e) => {
                      if (e.target.value !== '__custom__') {
                        setUploadProcedure(e.target.value);
                      }
                    }}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-800 mb-1.5"
                  >
                    {liveTreatments.map((t) => (
                      <option key={t.id} value={t.name}>
                        {t.name}
                      </option>
                    ))}
                    <option value="__custom__">
                      {isBn ? 'অন্যান্য / কাস্টম প্রসিডিউর লিখুন...' : 'Other / Enter custom procedure...'}
                    </option>
                  </select>
                )}
                <input
                  type="text"
                  value={uploadProcedure}
                  onChange={(e) => setUploadProcedure(e.target.value)}
                  placeholder="e.g. Fractional CO2 Laser Resurfacing"
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-800"
                />
              </div>

              {/* Clinical Notes */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isBn ? 'ক্লিনিক্যাল নোট বা পর্যবেক্ষণ' : 'Clinical Notes & Findings'}
                </label>
                <textarea
                  rows={2}
                  value={uploadNotes}
                  onChange={(e) => setUploadNotes(e.target.value)}
                  placeholder="Enter clinical observations, fluence parameters, or consent details..."
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-800"
                />
              </div>

              {/* Signature & Confidentiality Toggles */}
              <div className="space-y-2 pt-1">
                <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={uploadSigned}
                    onChange={(e) => setUploadSigned(e.target.checked)}
                    className="rounded text-[#0DA54F] focus:ring-[#0DA54F]"
                  />
                  <span className="font-medium">
                    {isBn
                      ? 'রোগী কর্তৃক সম্মতি / স্বাক্ষর গৃহীত হয়েছে'
                      : 'Patient consent / digital signature confirmed'}
                  </span>
                </label>

                <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={uploadConfidential}
                    onChange={(e) => setUploadConfidential(e.target.checked)}
                    className="rounded text-[#0DA54F] focus:ring-[#0DA54F]"
                  />
                  <span className="font-medium">
                    {isBn
                      ? 'গোপনীয় রাখুন (শুধু ডাক্তার/থেরাপিস্ট/অ্যাডমিন দেখতে পাবেন; পোর্টালে লুকানো থাকবে)'
                      : 'Keep Confidential (Clinical staff only — hidden from Patient Portal)'}
                  </span>
                </label>
              </div>

              <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsUploadModalOpen(false);
                    resetModalState();
                  }}
                  className="px-4 py-2 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-100 font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-2 bg-[#0DA54F] hover:bg-[#0b8841] text-white rounded-lg font-bold shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>
                    {isSubmitting
                      ? 'Uploading & Saving...'
                      : editingDoc
                      ? 'Save Changes'
                      : 'Save & Attach to EMR'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* In-App Delete Confirmation Modal */}
      {deleteTargetDoc && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl max-w-md w-full border border-slate-200 shadow-2xl overflow-hidden p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-sm text-slate-900">
                  {isBn ? 'ডকুমেন্ট মুছে ফেলতে চান?' : 'Remove Clinical Document?'}
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  {isBn
                    ? `আপনি কি নিশ্চিত "${deleteTargetDoc.title}" (${deleteTargetDoc.documentCode}) আর্কাইভ থেকে সরাতে চান?`
                    : `Archive "${deleteTargetDoc.title}" (${deleteTargetDoc.documentCode}) from active medical records? This action is recorded in the audit log.`}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeleteTargetDoc(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {isDeleting ? 'Removing...' : 'Confirm Remove'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
