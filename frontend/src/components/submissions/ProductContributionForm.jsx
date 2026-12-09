import { useRef, useState } from 'react';
import {
  Loader2,
  ShieldCheck,
  BadgeCheck,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { PRODUCT_CATEGORIES, PRODUCT_HALAL_TIERS } from '../../data/constants';
import UploadBox from '../shared/UploadBox';
import { getFieldStyles } from '../shared/fieldStyles';
import TierOptionCard from './TierOptionCard';

const PRODUCT_TIER_ICONS = {
  halal_certified: BadgeCheck,
  pork_free_declared: CheckCircle2,
};

export default function ProductContributionForm({
  prodForm,
  setProdForm,
  onSubmit,
  submitting,
  uploadingImage,
  onFileUpload,
  onCancel,
}) {
  const styles = getFieldStyles('form');
  const [formError, setFormError] = useState('');
  const nameInputRef = useRef(null);

  const currentTier = prodForm.halal_tier || 'halal_certified';
  const isCertified = currentTier === 'halal_certified';

  const handleFormSubmit = (e) => {
    e.preventDefault();
    if (!prodForm.name || !prodForm.name.trim()) {
      setFormError('Product name is required.');
      nameInputRef.current?.focus();
      return;
    }
    setFormError('');
    onSubmit(e);
  };

  return (
    <form onSubmit={handleFormSubmit} className="flex flex-col flex-1 min-h-0" noValidate>
      {formError && (
        <div role="alert" className="shrink-0 mt-3 flex items-center gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">
          <AlertCircle size={15} className="shrink-0 text-red-500" />
          <span>{formError}</span>
        </div>
      )}

      {/* Independently Scrollable Product Form Body */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain py-3.5 pr-1.5 sm:pr-2 space-y-4 text-xs sm:text-sm">
        {/* Product Halal Classification */}
        <div className="space-y-2">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Halal Classification <span className="text-red-500">*</span>
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
              Select the status that matches the packaging label and ingredients.
            </p>
          </div>

          <div role="radiogroup" aria-label="Product Halal status" className="space-y-2">
            {PRODUCT_HALAL_TIERS.map((tier) => (
              <TierOptionCard
                key={tier.id}
                label={tier.label}
                description={tier.description}
                icon={PRODUCT_TIER_ICONS[tier.id] || BadgeCheck}
                color={tier.color}
                selected={currentTier === tier.id}
                onSelect={() => setProdForm((prev) => ({ ...prev, halal_tier: tier.id }))}
              />
            ))}
          </div>
        </div>

        {/* Product Name & Brand */}
        <div className={styles.grid}>
          <div>
            <label htmlFor="submit-prod-name" className={styles.label}>
              Product Name <span className="text-red-500">*</span>
            </label>
            <input
              ref={nameInputRef}
              id="submit-prod-name"
              type="text"
              required
              aria-invalid={formError ? 'true' : 'false'}
              placeholder="e.g., Lucky Me! Pancit Canton"
              value={prodForm.name}
              onChange={(e) => {
                if (formError) setFormError('');
                setProdForm((prev) => ({ ...prev, name: e.target.value }));
              }}
              className={`${styles.input} ${formError ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20' : ''}`}
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label htmlFor="submit-prod-brand" className="font-semibold text-slate-700">
                Brand Name
              </label>
              <span className="text-[11px] text-slate-400 font-normal">Optional</span>
            </div>
            <input
              id="submit-prod-brand"
              type="text"
              placeholder="e.g., Monde Nissin"
              value={prodForm.brand}
              onChange={(e) => setProdForm((prev) => ({ ...prev, brand: e.target.value }))}
              className={styles.input}
            />
          </div>
        </div>

        {/* Product Category */}
        <div>
          <label htmlFor="submit-prod-category" className={styles.label}>
            Category
          </label>
          <select
            id="submit-prod-category"
            value={prodForm.category}
            onChange={(e) => setProdForm((prev) => ({ ...prev, category: e.target.value }))}
            className={styles.select}
          >
            {PRODUCT_CATEGORIES.map((c) => (
              <option key={c} value={c} className="text-slate-800 bg-white">
                {c}
              </option>
            ))}
          </select>
        </div>

        {/* Seal / Certificate Metadata (when Halal Certified) */}
        {isCertified && (
          <div className="space-y-3.5 p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/40">
            <div className="flex items-center gap-2 text-emerald-800 font-bold text-xs">
              <ShieldCheck size={15} className="text-emerald-600 shrink-0" />
              <span>Packaging Seal &amp; Certificate Details</span>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label htmlFor="submit-prod-hcb" className="font-semibold text-slate-700">
                  Certifying Body / Seal on Packaging
                </label>
                <span className="text-[11px] text-slate-400 font-normal">Recommended</span>
              </div>
              <select
                id="submit-prod-hcb"
                value={prodForm.certifying_body || ''}
                onChange={(e) => setProdForm((prev) => ({ ...prev, certifying_body: e.target.value }))}
                className={styles.select}
              >
                <option value="">Select Certifying Body (Shown on packaging)</option>
                <option value="IDCP">IDCP (Islamic Da&apos;wah Council of the Philippines)</option>
                <option value="HDIP">HDIP (Halal Development Institute of the Philippines)</option>
                <option value="UCZP">UCZP (Ulama Council of Zamboanga Peninsula)</option>
                <option value="NCMF">Philippine National Halal Seal (DTI / NCMF)</option>
                <option value="PRIME">PRIME (Prime Certification and Inspection Asia Pacific, Inc.)</option>
                <option value="HICCIP">HICCIP (Halal International Chamber of Commerce)</option>
                <option value="MMHCB">MMHCB (Muslim Mindanao Halal Certification Board)</option>
                <option value="BPCC">BPCC (Bangsamoro Consultative Council)</option>
                <option value="BUSC">BUSC (Basilan Ulama Supreme Council)</option>
                <option value="MINHA">MinHA (Mindanao Halal Authority)</option>
                <option value="MASLAHA">MASLAHA (Maslaha Halal Certification)</option>
                <option value="FIQHI">FIQHI (Fiqhi Halal Certification)</option>
                <option value="PUCOI">PUCOI (Philippine Ulama Congress Organization Inc.)</option>
                <option value="PHILCOSED">Philcosed (Philippine Council for Socio-Economic Dev.)</option>
                <option value="AHIP">AHIP (Alliance of Halal Integrity in the Philippines)</option>
                <option value="JAKIM">JAKIM (Department of Islamic Development Malaysia)</option>
                <option value="MUIS">MUIS (Majlis Ugama Islam Singapura)</option>
                <option value="MUI">BPJPH / MUI (Indonesia)</option>
                <option value="CICOT">CICOT (Central Islamic Council of Thailand)</option>
                <option value="OTHER">Other Accredited Body</option>
              </select>
            </div>

            <div className={styles.grid}>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label htmlFor="submit-prod-certno" className="font-semibold text-slate-700">
                    Certificate Number
                  </label>
                  <span className="text-[11px] text-slate-400 font-normal">Optional</span>
                </div>
                <input
                  id="submit-prod-certno"
                  type="text"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="e.g., IDCP-2024-0774"
                  value={prodForm.certificate_no}
                  onChange={(e) => setProdForm((prev) => ({ ...prev, certificate_no: e.target.value }))}
                  className={`${styles.input} font-mono`}
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label htmlFor="submit-prod-expiry" className="font-semibold text-slate-700">
                    Certificate Expiry Date
                  </label>
                  <span className="text-[11px] text-slate-400 font-normal">Optional</span>
                </div>
                <input
                  id="submit-prod-expiry"
                  type="date"
                  value={prodForm.expiry_date}
                  onChange={(e) => setProdForm((prev) => ({ ...prev, expiry_date: e.target.value }))}
                  className={styles.input}
                />
              </div>
            </div>
          </div>
        )}

        {/* Shared Upload Box for Product Photo */}
        <UploadBox
          id="submit-prod-photo"
          label="Product Packaging Photo"
          badge="Recommended"
          prompt="Click to upload packaging or Halal seal photo"
          hint="PNG, JPG up to 10MB (ingredients and seals are auto-checked)"
          attachedLabel="Package photo uploaded"
          accept="image/*"
          url={prodForm.image_url}
          uploading={uploadingImage}
          onPick={(e) => onFileUpload(e, 'products')}
          onClear={() => setProdForm((prev) => ({ ...prev, image_url: '' }))}
        />

        {/* Ingredients Summary */}
        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label htmlFor="submit-prod-ingredients" className="font-semibold text-slate-700">
              Ingredients List
            </label>
            <span className="text-[11px] text-slate-400 font-normal">Optional if visible in photo</span>
          </div>
          <textarea
            id="submit-prod-ingredients"
            rows={2}
            placeholder="e.g., Wheat Flour, Palm Oil, Salt, Tartrazine (E102)"
            value={prodForm.ingredients_summary}
            onChange={(e) => setProdForm((prev) => ({ ...prev, ingredients_summary: e.target.value }))}
            className={`${styles.input} resize-y`}
          />
        </div>
      </div>

      {/* Fixed Bottom Action Footer (consistent geometry with Establishment tab) */}
      <div className="shrink-0 pt-3 border-t border-slate-100 bg-white flex items-center justify-between gap-3 text-xs sm:text-sm">
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 font-semibold transition cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={submitting || uploadingImage}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold shadow-sm shadow-emerald-700/20 disabled:opacity-50 transition cursor-pointer active:scale-95"
        >
          {submitting ? <Loader2 size={16} className="animate-spin" /> : <ShieldCheck size={16} />}
          <span>{submitting ? 'Screening & Submitting...' : 'Submit Product'}</span>
        </button>
      </div>
    </form>
  );
}
