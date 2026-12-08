import { useState, useEffect, useMemo } from 'react';
import {
  Flag,
  AlertTriangle,
  Upload,
  CheckCircle2,
  Loader2,
  X,
  FileImage,
  Store,
  Package,
  ScanSearch,
} from 'lucide-react';
import Modal from '../ui/Modal';
import { supabase } from '../../lib/supabaseClient';
import { API_BASE_URL, authFetch } from '../../utils/api';
import { validateUploadFile, buildScopedUploadPath } from '../../utils/security';
import { getCategoriesForTarget } from '../../data/reportCategories';

export default function ReportIssueModal({
  isOpen,
  onClose,
  initialData = {},
  onSubmitted,
  onSuccess,
}) {
  const resolvedRelatedTo = initialData.relatedTo || initialData.related_to || 'establishment';
  const resolvedSubjectName =
    initialData.subjectName ||
    initialData.subject_name ||
    initialData.establishment_name ||
    initialData.product_name ||
    initialData.name ||
    '';
  const resolvedEstablishmentId = initialData.establishmentId || initialData.establishment_id || null;
  const resolvedProductId = initialData.productId || initialData.product_id || null;
  const resolvedHalalTier = initialData.halalTier || initialData.halal_tier || initialData.halal_status || initialData.tier || '';

  const [relatedTo, setRelatedTo] = useState(resolvedRelatedTo);
  const [subjectName, setSubjectName] = useState(resolvedSubjectName);
  const [establishmentId, setEstablishmentId] = useState(resolvedEstablishmentId);
  const [productId, setProductId] = useState(resolvedProductId);
  const [halalTier, setHalalTier] = useState(resolvedHalalTier);

  const availableCategories = useMemo(
    () => getCategoriesForTarget(relatedTo, halalTier),
    [relatedTo, halalTier]
  );

  const [issueType, setIssueType] = useState(availableCategories[0] || 'Other');
  const [customCategory, setCustomCategory] = useState('');
  const [description, setDescription] = useState('');
  const [evidenceUrl, setEvidenceUrl] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [isSuccess, setIsSuccess] = useState(false);

  useEffect(() => {
    if (isOpen) {
      const rel = initialData.relatedTo || initialData.related_to || 'establishment';
      const name =
        initialData.subjectName ||
        initialData.subject_name ||
        initialData.establishment_name ||
        initialData.product_name ||
        initialData.name ||
        '';
      const estId = initialData.establishmentId || initialData.establishment_id || null;
      const prodId = initialData.productId || initialData.product_id || null;
      const tier = initialData.halalTier || initialData.halal_tier || initialData.halal_status || initialData.tier || '';

      setRelatedTo(rel);
      setSubjectName(name);
      setEstablishmentId(estId);
      setProductId(prodId);
      setHalalTier(tier);

      const cats = getCategoriesForTarget(rel, tier);
      setIssueType(cats[0] || 'Other');
      setCustomCategory('');
      setDescription('');
      setEvidenceUrl('');
      setErrorMessage('');
      setIsSuccess(false);
    }
  }, [isOpen, initialData]);

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const validation = validateUploadFile(file, { maxSizeMB: 10 });
    if (!validation.valid) {
      setErrorMessage(validation.error);
      return;
    }

    try {
      setUploadingImage(true);
      setErrorMessage('');

      const { data: { session } } = await supabase.auth.getSession();
      const userId = session?.user?.id;
      if (!userId) {
        throw new Error('Authentication required before uploading proof images.');
      }

      const filePath = buildScopedUploadPath(userId, 'reports', file.name);

      const { data, error: uploadError } = await supabase.storage
        .from('submissions')
        .upload(filePath, file, {
          cacheControl: '3600',
          upsert: false,
        });

      if (uploadError) {
        throw uploadError;
      }

      const { data: publicUrlData } = supabase.storage
        .from('submissions')
        .getPublicUrl(data.path);

      setEvidenceUrl(publicUrlData?.publicUrl || '');
    } catch (err) {
      console.error('Evidence upload error:', err);
      setErrorMessage(err?.message || 'Failed to upload proof image. Please try again.');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const cleanDesc = description.trim();
    if (cleanDesc.length < 4) {
      setErrorMessage('Please provide a descriptive explanation (minimum 4 characters) to help administrators investigate.');
      return;
    }

    if (issueType === 'Other' && !customCategory.trim()) {
      setErrorMessage('Please specify the issue in the field provided.');
      return;
    }

    try {
      setSubmitting(true);
      setErrorMessage('');

      const resolvedIssueType =
        issueType === 'Other' && customCategory.trim()
          ? `Other: ${customCategory.trim()}`
          : issueType;

      const payload = {
        issue_type: resolvedIssueType,
        related_to: relatedTo,
        subject_name: subjectName.trim() || 'General Community Report',
        product_id: productId || null,
        establishment_id: establishmentId || null,
        description: cleanDesc,
        evidence_url: evidenceUrl || null,
      };

      let success = false;
      let response = null;

      // 1. Backend REST Endpoint
      try {
        response = await authFetch(`${API_BASE_URL}/reports/submit`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      } catch (apiErr) {
        console.warn('Backend reporting endpoint unavailable, falling back to direct Supabase:', apiErr);
      }

      if (response) {
        if (response.ok) {
          success = true;
        } else if (response.status >= 400 && response.status < 500) {
          const errData = await response.json().catch(() => ({}));
          const detailMsg = Array.isArray(errData?.detail)
            ? errData.detail.map((d) => d?.msg || JSON.stringify(d)).join('; ')
            : errData?.detail;
          throw new Error(
            response.status === 401
              ? 'Authentication required to submit a report.'
              : (detailMsg || errData?.message || 'Report submission was rejected.')
          );
        }
      }

      // 2. Direct Supabase Fallback
      if (!success) {
        const { data: { session } } = await supabase.auth.getSession();
        const userId = session?.user?.id;
        if (!userId) {
          throw new Error('Authentication required to submit a report.');
        }

        const { error: sbErr } = await supabase.from('issue_reports').insert({
          user_id: userId,
          issue_type: payload.issue_type,
          related_to: payload.related_to,
          subject_name: payload.subject_name,
          product_id: payload.product_id,
          establishment_id: payload.establishment_id,
          evidence_url: payload.evidence_url,
          description: payload.description,
          status: 'open',
        });

        if (sbErr) throw sbErr;
      }

      setIsSuccess(true);
      window.dispatchEvent(new CustomEvent('notifications-updated'));
      onSubmitted?.();
      onSuccess?.();
    } catch (err) {
      console.error('Report submission error:', err);
      setErrorMessage(err.message || 'Failed to submit report. Please check your network.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isSuccess ? '' : 'Report Issue'}
      description={
        isSuccess
          ? ''
          : 'Flag outdated details, closures, or questionable claims for administrator review.'
      }
      size="md"
    >
      {isSuccess ? (
        <div className="py-6 text-center space-y-4">
          <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto shadow-sm">
            <CheckCircle2 size={36} />
          </div>

          <div className="space-y-2">
            <h3 className="text-xl font-bold text-slate-900">Report Logged Successfully</h3>
            <p className="text-xs sm:text-sm text-slate-500 max-w-sm mx-auto leading-relaxed">
              Your report has been securely registered and queued for administrative compliance review. Thank you for protecting the halal integrity of Zamboanga City!
            </p>
          </div>

          <div className="pt-4">
            <button
              type="button"
              onClick={onClose}
              className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold shadow-md shadow-emerald-700/20 transition cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4 text-xs sm:text-sm">
          {/* Error Banner */}
          {errorMessage && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 flex items-start gap-2">
              <AlertTriangle size={16} className="shrink-0 mt-0.5 text-red-600" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Context Item Header */}
          {subjectName ? (
            <div className="rounded-xl bg-slate-50 border border-slate-200/90 p-3 flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200/60 flex items-center justify-center shrink-0 text-emerald-700">
                  {relatedTo === 'product' ? (
                    <Package size={16} />
                  ) : relatedTo === 'scanner' ? (
                    <ScanSearch size={16} />
                  ) : (
                    <Store size={16} />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] uppercase font-bold tracking-wider text-slate-400">
                    Reporting {relatedTo === 'product' ? 'Product' : (relatedTo === 'scanner' || relatedTo === 'logo') ? 'Halal Scanner' : 'Establishment'}
                  </p>
                  <p className="font-bold text-slate-800 text-xs sm:text-sm truncate">
                    {subjectName}
                  </p>
                </div>
              </div>


            </div>
          ) : (
            <div>
              <label htmlFor="modal-report-subject" className="block font-semibold text-slate-700 mb-1">
                Establishment or Product Name <span className="text-red-500">*</span>
              </label>
              <input
                id="modal-report-subject"
                type="text"
                placeholder="e.g., Al-Madina Eatery or Brand Name"
                value={subjectName}
                onChange={(e) => setSubjectName(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-emerald-500 font-medium"
              />
            </div>
          )}

          {/* Violation Category Selector */}
          <div>
            <label htmlFor="modal-report-issue-type" className="block font-semibold text-slate-700 mb-1">
              Issue Category <span className="text-red-500">*</span>
            </label>
            <select
              id="modal-report-issue-type"
              value={issueType}
              onChange={(e) => setIssueType(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2.5 outline-none focus:border-emerald-500 bg-white font-medium text-slate-800 cursor-pointer"
            >
              {availableCategories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>

            {/* Custom Input when Other is selected */}
            {issueType === 'Other' && (
              <div className="mt-2.5 space-y-1">
                <label htmlFor="modal-report-custom-category" className="block text-xs font-semibold text-slate-700">
                  Please specify the issue <span className="text-red-500">*</span>
                </label>
                <input
                  id="modal-report-custom-category"
                  type="text"
                  required
                  placeholder="Type specific issue (e.g. Menu prices mismatch, Missing signboard, etc.)..."
                  value={customCategory}
                  onChange={(e) => setCustomCategory(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-emerald-500 font-medium text-xs sm:text-sm bg-white"
                />
              </div>
            )}
          </div>

          {/* Detailed Description */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="modal-report-description" className="block font-semibold text-slate-700">
                Description of Issue <span className="text-red-500">*</span>
              </label>
              <span className={`text-[10px] font-semibold ${description.trim().length >= 4 ? 'text-emerald-600' : 'text-slate-400'}`}>
                {description.trim().length >= 4
                  ? 'Minimum met'
                  : `${description.trim().length} of 4+ chars`}
              </span>
            </div>
            <textarea
              id="modal-report-description"
              required
              rows={3}
              placeholder="Provide clear factual details (minimum 4 characters) about what you observed (e.g. venue permanently closed, alcohol served on site, incorrect address)..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 outline-none focus:border-emerald-500 resize-none text-xs sm:text-sm"
            />
          </div>

          {/* Photo Evidence Upload */}
          <div>
            <label htmlFor="modal-report-evidence-file" className="block font-semibold text-slate-700 mb-1">
              Attach Photo Proof <span className="text-slate-400 font-normal">(Recommended)</span>
            </label>
            <div className="rounded-xl border-2 border-dashed border-slate-200 p-3.5 text-center hover:border-emerald-500 transition bg-slate-50/50">
              {evidenceUrl ? (
                <div className="flex items-center justify-between bg-emerald-50 border border-emerald-200 rounded-lg p-2.5">
                  <div className="flex items-center gap-2 truncate">
                    <FileImage size={18} className="text-emerald-600 shrink-0" />
                    <span className="text-xs text-emerald-900 font-medium truncate">Proof Photo Attached</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEvidenceUrl('')}
                    className="text-slate-400 hover:text-red-500 p-1 cursor-pointer"
                    title="Remove photo"
                  >
                    <X size={16} />
                  </button>
                </div>
              ) : (
                <label htmlFor="modal-report-evidence-file" className="cursor-pointer flex flex-col items-center">
                  <Upload size={20} className="text-slate-400 mb-1" />
                  <span className="text-xs font-semibold text-emerald-600 hover:underline">
                    {uploadingImage ? 'Uploading photo...' : 'Click to take or upload photo evidence'}
                  </span>
                  <span className="text-[11px] text-slate-400 mt-0.5">PNG, JPG, PDF up to 10MB</span>
                  <input
                    id="modal-report-evidence-file"
                    type="file"
                    accept="image/*,application/pdf"
                    disabled={uploadingImage}
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>
              )}
            </div>
          </div>

          {/* Actions */}
          <div className="pt-2 flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-slate-600 hover:bg-slate-100 font-medium transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                submitting ||
                uploadingImage ||
                description.trim().length < 4 ||
                (issueType === 'Other' && !customCategory.trim())
              }
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white font-bold shadow-md shadow-red-700/20 disabled:opacity-50 disabled:cursor-not-allowed transition cursor-pointer"
            >
              {submitting ? <Loader2 size={16} className="animate-spin" /> : <Flag size={16} />}
              <span>{submitting ? 'Submitting...' : 'Submit Report'}</span>
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
