import { useRef, useState } from 'react';
import {
  Loader2,
  ShieldCheck,
  HeartHandshake,
  BadgeCheck,
  Store,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  AlertCircle,
  AlertTriangle,
} from 'lucide-react';
import {
  ESTABLISHMENT_HALAL_TIERS,
  findZamboangaBarangay,
  parseZamboangaAddress,
  isValidPhPhone,
} from '../../data/constants';
import AddressFields from '../shared/AddressFields';
import CategorySelect from '../shared/CategorySelect';
import AmenitiesPicker from '../shared/AmenitiesPicker';
import DishesInput from '../shared/DishesInput';
import UploadBox from '../shared/UploadBox';
import SubmitterRoleSelect from '../shared/SubmitterRoleSelect';
import { getFieldStyles } from '../shared/fieldStyles';
import TierOptionCard from './TierOptionCard';

const STEPS = [
  { id: 1, label: 'Business' },
  { id: 2, label: 'Halal Tier' },
  { id: 3, label: 'Menu & Amenities' },
];

const TIER_ICONS = {
  halal_certified: BadgeCheck,
  muslim_owned: Store,
  muslim_friendly: HeartHandshake,
};

export default function EstablishmentContributionForm({
  estForm,
  setEstForm,
  step,
  onStepChange,
  onSubmit,
  submitting,
  uploadingImage,
  onFileUpload,
  onCancel,
}) {
  const styles = getFieldStyles('form');
  const [internalStep, setInternalStep] = useState(1);
  const currentStep = step ?? internalStep;
  const setCurrentStep = onStepChange ?? setInternalStep;
  const [stepError, setStepError] = useState('');
  const [invalidField, setInvalidField] = useState('');
  const [pendingDish, setPendingDish] = useState('');

  const scrollBodyRef = useRef(null);
  const nameInputRef = useRef(null);
  const phoneInputRef = useRef(null);

  const currentTier = estForm.halal_tier || 'halal_certified';
  const isCertifiedTier = currentTier === 'halal_certified';
  const dishes = estForm.product_names
    ? estForm.product_names.split(',').map((s) => s.trim()).filter(Boolean)
    : [];

  const getAddressParts = () => {
    const parsed = parseZamboangaAddress(estForm.address || '');
    return {
      street: estForm.street !== undefined ? estForm.street : parsed.street,
      barangay: estForm.barangay !== undefined ? estForm.barangay : parsed.barangay,
    };
  };

  const clearErrors = () => {
    if (stepError) setStepError('');
    if (invalidField) setInvalidField('');
  };

  const handleAddressChange = (patch) => {
    clearErrors();
    setEstForm((prev) => ({ ...prev, ...patch }));
  };

  const validateStep1 = (focusError = false) => {
    if (!estForm.name || !estForm.name.trim()) {
      setStepError('Establishment name is required.');
      setInvalidField('name');
      if (focusError) nameInputRef.current?.focus();
      return false;
    }
    const { street, barangay } = getAddressParts();
    if (!barangay || !findZamboangaBarangay(barangay, false)) {
      setStepError('Select the barangay where the venue is located.');
      setInvalidField('barangay');
      if (focusError) document.getElementById('submit-est-barangay')?.focus();
      return false;
    }
    if (!street || !street.trim()) {
      setStepError('Enter the street, building, or landmark.');
      setInvalidField('street');
      if (focusError) document.getElementById('submit-est-street')?.focus();
      return false;
    }
    if (estForm.contact_number && estForm.contact_number.trim() && !isValidPhPhone(estForm.contact_number)) {
      setStepError('Enter a valid Philippine phone number, for example 09171234567.');
      setInvalidField('phone');
      if (focusError) phoneInputRef.current?.focus();
      return false;
    }
    clearErrors();
    return true;
  };

  const goToStep = (target) => {
    if (target > 1 && !validateStep1(true)) {
      if (currentStep !== 1) setCurrentStep(1);
      return;
    }
    clearErrors();
    setCurrentStep(target);
    scrollBodyRef.current?.scrollTo({ top: 0 });
  };

  const handleFormSubmit = (e) => {
    e.preventDefault();
    if (currentStep < 3) {
      goToStep(currentStep + 1);
      return;
    }
    if (!validateStep1(true)) {
      setCurrentStep(1);
      return;
    }
    const finalDishes = [...dishes];
    const pending = pendingDish.trim();
    if (pending && !finalDishes.some((d) => d.toLowerCase() === pending.toLowerCase())) {
      finalDishes.push(pending);
    }
    const names = finalDishes.join(', ');
    setEstForm((prev) => ({ ...prev, product_names: names }));
    onSubmit(e, names);
  };

  const primaryBtn = 'px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center gap-2 shadow-sm shadow-emerald-700/20 cursor-pointer transition active:scale-95';
  const secondaryBtn = 'px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 font-semibold cursor-pointer transition flex items-center gap-1.5';

  const renderTierCard = (tier) => (
    <TierOptionCard
      key={tier.id}
      label={tier.label}
      description={tier.description}
      icon={TIER_ICONS[tier.id] || Store}
      color={tier.color}
      selected={currentTier === tier.id}
      onSelect={() => setEstForm((prev) => ({ ...prev, halal_tier: tier.id }))}
    />
  );

  return (
    <form onSubmit={handleFormSubmit} className="flex flex-col flex-1 min-h-0" noValidate>
      {/* Fixed Step Progress Header */}
      <div className="shrink-0 pt-3.5 pb-2.5 border-b border-slate-100">
        <p className="text-xs font-bold text-slate-800 mb-2">
          Step {currentStep} of {STEPS.length}
          <span className="font-medium text-slate-500"> · {STEPS[currentStep - 1].label}</span>
        </p>
        <div className="grid grid-cols-3 gap-2" role="tablist" aria-label="Submission steps">
          {STEPS.map((step) => {
            const done = currentStep > step.id;
            const active = currentStep === step.id;
            return (
              <button
                key={step.id}
                type="button"
                role="tab"
                aria-selected={active}
                aria-current={active ? 'step' : undefined}
                onClick={() => goToStep(step.id)}
                className="text-left cursor-pointer group focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 rounded-md"
              >
                <span className={`block h-1.5 rounded-full transition-colors ${done || active ? 'bg-emerald-500' : 'bg-slate-200 group-hover:bg-slate-300'}`} />
                <span className={`mt-1 flex items-center gap-1 text-[11px] font-semibold ${active ? 'text-emerald-700' : done ? 'text-slate-600' : 'text-slate-400'}`}>
                  {done && <CheckCircle2 size={11} className="text-emerald-500 shrink-0" />}
                  <span className="truncate">{step.label}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Fixed Validation Error Alert (stays visible regardless of scroll) */}
      {stepError && (
        <div role="alert" className="shrink-0 mt-3 flex items-center gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">
          <AlertCircle size={15} className="shrink-0 text-red-500" />
          <span>{stepError}</span>
        </div>
      )}

      {/* Independently Scrollable Step Body */}
      <div
        ref={scrollBodyRef}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain py-3.5 pr-1.5 sm:pr-2 space-y-4 text-xs sm:text-sm"
      >
        {/* STEP 1: BUSINESS */}
        {currentStep === 1 && (
          <div className="space-y-4">
            <SubmitterRoleSelect
              variant="form"
              value={estForm.submitter_role}
              onChange={(roleId) => setEstForm((prev) => ({ ...prev, submitter_role: roleId }))}
            />

            <div className={styles.grid}>
              <div>
                <label htmlFor="submit-est-name" className={styles.label}>
                  Establishment Name <span className="text-red-500">*</span>
                </label>
                <input
                  ref={nameInputRef}
                  id="submit-est-name"
                  type="text"
                  required
                  autoComplete="organization"
                  aria-invalid={invalidField === 'name' ? 'true' : 'false'}
                  placeholder="e.g., Al-Makkah Restaurant"
                  value={estForm.name}
                  onChange={(e) => {
                    clearErrors();
                    setEstForm((prev) => ({ ...prev, name: e.target.value }));
                  }}
                  className={`${styles.input} ${invalidField === 'name' ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20' : ''}`}
                />
              </div>
              <div>
                <label htmlFor="submit-est-category" className={styles.label}>Category / Type</label>
                <CategorySelect
                  variant="form"
                  id="submit-est-category"
                  value={estForm.type}
                  isCustom={estForm.isCustomType}
                  onChange={(patch) => setEstForm((prev) => ({ ...prev, ...patch }))}
                />
              </div>
            </div>

            <AddressFields
              variant="form"
              idPrefix="submit-est"
              value={estForm}
              onChange={handleAddressChange}
            />

            <div className={styles.grid}>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label htmlFor="submit-est-phone" className="font-semibold text-slate-700">
                    Contact Phone
                  </label>
                  <span className="text-[11px] text-slate-400 font-normal">Optional</span>
                </div>
                <input
                  ref={phoneInputRef}
                  id="submit-est-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  aria-invalid={invalidField === 'phone' ? 'true' : 'false'}
                  placeholder="e.g., 0917 123 4567"
                  value={estForm.contact_number || ''}
                  onChange={(e) => {
                    clearErrors();
                    setEstForm((prev) => ({ ...prev, contact_number: e.target.value }));
                  }}
                  className={`${styles.input} ${invalidField === 'phone' ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20' : ''}`}
                />
              </div>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label htmlFor="submit-est-link" className="font-semibold text-slate-700">
                    Facebook Page URL
                  </label>
                  <span className="text-[11px] text-slate-400 font-normal">Optional</span>
                </div>
                <input
                  id="submit-est-link"
                  type="text"
                  inputMode="url"
                  autoComplete="url"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="e.g., facebook.com/almakkah"
                  value={estForm.social_media_url || ''}
                  onChange={(e) => setEstForm((prev) => ({ ...prev, social_media_url: e.target.value }))}
                  className={styles.input}
                />
              </div>
            </div>
          </div>
        )}

        {/* STEP 2: HALAL TIER */}
        {currentStep === 2 && (
          <div className="space-y-4">
            <div role="radiogroup" aria-label="Halal assurance category" className="space-y-3.5">
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  With a Halal certificate
                </p>
                {ESTABLISHMENT_HALAL_TIERS.filter((t) => t.id === 'halal_certified').map(renderTierCard)}
              </div>

              <div className="space-y-1.5 pt-2.5 border-t border-slate-100">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Without a certificate
                </p>
                <p className="text-[11px] text-slate-500 leading-snug">
                  For Muslim-owned eateries, carinderias, or pork-free kitchens. Moderators review these before listing.
                </p>
                <div className="space-y-2 pt-0.5">
                  {ESTABLISHMENT_HALAL_TIERS.filter((t) => t.id !== 'halal_certified').map(renderTierCard)}
                </div>
              </div>
            </div>

            {isCertifiedTier ? (
              <div className="space-y-3.5 p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/40">
                <div className="flex items-center gap-2 text-emerald-800 font-bold text-xs">
                  <ShieldCheck size={15} className="text-emerald-600 shrink-0" />
                  <span>Halal Certificate Details</span>
                </div>

                <UploadBox
                  id="submit-est-cert-file"
                  label="Certificate Document or Photo"
                  badge="Recommended"
                  prompt="Click to select certificate image or PDF"
                  hint="PNG, JPG, PDF up to 10MB"
                  attachedLabel="Certificate uploaded"
                  accept="image/*,application/pdf"
                  url={estForm.certificate_url}
                  uploading={uploadingImage}
                  onPick={(e) => onFileUpload(e, 'certificates')}
                  onClear={() => setEstForm((prev) => ({ ...prev, certificate_url: '' }))}
                />

                {!estForm.certificate_url && (
                  <p className="flex items-start gap-1.5 text-[11px] text-amber-700 leading-snug">
                    <AlertTriangle size={13} className="shrink-0 mt-0.5" />
                    <span>Without a certificate file, a moderator will review this listing manually.</span>
                  </p>
                )}

                <div className={styles.grid}>
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label htmlFor="submit-est-certno" className="text-xs font-bold text-slate-700 whitespace-nowrap">
                        Certificate Number
                      </label>
                      <span className="text-[11px] text-slate-400 font-normal">Optional</span>
                    </div>
                    <input
                      id="submit-est-certno"
                      type="text"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder="e.g., IDCP-ZC-2024-019"
                      value={estForm.certificate_number}
                      onChange={(e) => setEstForm((prev) => ({ ...prev, certificate_number: e.target.value }))}
                      className={`${styles.input} font-mono`}
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label htmlFor="submit-est-expiry" className="text-xs font-bold text-slate-700 whitespace-nowrap">
                        Certificate Expiry Date
                      </label>
                      <span className="text-[11px] text-slate-400 font-normal">Optional</span>
                    </div>
                    <input
                      id="submit-est-expiry"
                      type="date"
                      value={estForm.expiry_date}
                      onChange={(e) => setEstForm((prev) => ({ ...prev, expiry_date: e.target.value }))}
                      className={styles.input}
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 text-xs">
                <p className="font-semibold flex items-center gap-1.5">
                  <HeartHandshake size={15} className="text-sky-600 shrink-0" />
                  <span>No certificate required</span>
                </p>
                <p className="text-[11px] text-sky-800/80 mt-0.5 leading-snug">
                  A clear storefront or menu photo helps moderators confirm the venue before publishing.
                </p>
              </div>
            )}

            <UploadBox
              id="submit-est-photo"
              tone="sky"
              label="Storefront or Signboard Photo"
              badge={isCertifiedTier ? 'Optional' : 'Recommended'}
              prompt="Click to select storefront photo"
              hint="PNG, JPG up to 10MB"
              attachedLabel="Storefront photo attached"
              accept="image/*"
              url={estForm.logo_url}
              uploading={uploadingImage}
              onPick={(e) => onFileUpload(e, 'logos')}
              onClear={() => setEstForm((prev) => ({ ...prev, logo_url: '' }))}
            />
          </div>
        )}

        {/* STEP 3: MENU & AMENITIES */}
        {currentStep === 3 && (
          <div className="space-y-4">
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label htmlFor="submit-est-dishes" className="font-semibold text-slate-700">
                  Popular Dishes / Specialties
                </label>
                <span className="text-[11px] text-slate-400 font-normal">Optional</span>
              </div>
              <DishesInput
                inputId="submit-est-dishes"
                dishes={dishes}
                onChange={(list) => setEstForm((prev) => ({ ...prev, product_names: list.join(', ') }))}
                onDraftChange={setPendingDish}
              />
              <p className="text-[11px] text-slate-400 mt-1">
                Specialties appear directly on recommendation cards and map search results.
              </p>
            </div>

            <AmenitiesPicker
              variant="form"
              amenities={estForm.amenities}
              onChange={(list) => setEstForm((prev) => ({ ...prev, amenities: list }))}
            />

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 text-[11px] text-slate-600 leading-relaxed">
              Every community and owner submission is screened by HalalVerify moderators before appearing publicly in the Zamboanga City directory and map.
            </div>
          </div>
        )}
      </div>

      {/* Fixed Bottom Action Footer (never overlapped by scrollbar) */}
      <div className="shrink-0 pt-3 border-t border-slate-100 bg-white flex items-center justify-between gap-3 text-xs sm:text-sm">
        {currentStep === 1 && (
          <>
            <button type="button" onClick={onCancel} className={secondaryBtn}>
              Cancel
            </button>
            <button type="button" onClick={() => goToStep(2)} className={`${primaryBtn} whitespace-nowrap shrink-0`}>
              <span className="sm:hidden">Next: Halal Tier</span>
              <span className="hidden sm:inline">Continue to Halal Tier</span>
              <ArrowRight size={16} />
            </button>
          </>
        )}

        {currentStep === 2 && (
          <>
            <button type="button" onClick={() => goToStep(1)} className={secondaryBtn}>
              <ArrowLeft size={16} />
              <span>Back</span>
            </button>
            <button type="button" onClick={() => goToStep(3)} className={`${primaryBtn} whitespace-nowrap shrink-0`}>
              <span className="sm:hidden">Next: Menu</span>
              <span className="hidden sm:inline">Continue to Menu &amp; Amenities</span>
              <ArrowRight size={16} />
            </button>
          </>
        )}

        {currentStep === 3 && (
          <>
            <button type="button" onClick={() => goToStep(2)} className={secondaryBtn}>
              <ArrowLeft size={16} />
              <span>Back</span>
            </button>
            <button
              type="submit"
              disabled={submitting || uploadingImage}
              className={`${primaryBtn} disabled:opacity-50`}
            >
              {submitting && <Loader2 size={16} className="animate-spin" />}
              <span>{submitting ? 'Submitting...' : 'Submit Establishment'}</span>
            </button>
          </>
        )}
      </div>
    </form>
  );
}
