import { useState } from 'react';
import {
    ShieldCheck,
    ShieldAlert,
    AlertTriangle,
    CheckCircle2,
    RefreshCw,
    ChevronDown,
    Layers,
    PlusCircle,
    ChevronRight,
    ScanSearch,
    Camera,
    Info,
    XCircle,
    Clock,
    BadgeCheck,
} from 'lucide-react';
import { simplifyHalalText, simplifyStatus } from '../../utils/textFormatters';
import { CertifyingBodyDetailModal } from './CertifyingBodyDetailModal';
import { getHcbProfile, resolveCertifierLogoSrc } from '../../data/hcbDirectory';

const resolveReferenceLogoSrc = (scanResult) => {
    if (!scanResult?.logoDetected || scanResult.isAmbiguousHcb) return null;
    const rawClass = scanResult.detectedLogos?.[0]?.class_name || '';
    const rawLabel = scanResult.detectedLogos?.[0]?.label || '';
    const bodyText = scanResult.logoBody || '';
    return resolveCertifierLogoSrc(`${rawClass} ${rawLabel} ${bodyText}`);
};

const formatCertifierHeading = (bodyText = '') => {
    if (!bodyText) return { name: 'Recognized Halal Seal', isForeign: false };
    const isForeign =
        bodyText.toLowerCase().includes('foreign') ||
        bodyText.toLowerCase().includes('bpjph') ||
        bodyText.toLowerCase().includes('jakim') ||
        bodyText.toLowerCase().includes('muis') ||
        bodyText.toLowerCase().includes('cicot');
    const name = bodyText
        .replace(/\s*\(Recognized Foreign Certifier\)/gi, '')
        .replace(/\s*\(Foreign Certifier\)/gi, '')
        .trim();
    return { name, isForeign };
};

const StepIcon = ({ status }) => {
    if (status === 'passed') return <CheckCircle2 size={15} className="text-emerald-400 shrink-0" />;
    if (status === 'failed') return <XCircle size={15} className="text-red-400 shrink-0" />;
    if (status === 'warning') return <AlertTriangle size={15} className="text-amber-400 shrink-0" />;
    return <Clock size={15} className="text-slate-400 shrink-0" />;
};

export const LabelResultsSheet = ({
    scanResult,
    isLoading,
    loadingStage = 'scanning',
    onReset,
    onRetry = null,
    onClose,
    onScanSecondary,
}) => {
    const [touchStartY, setTouchStartY] = useState(null);
    const [selectedHcbProfile, setSelectedHcbProfile] = useState(null);
    const [showAuthDetails, setShowAuthDetails] = useState(false);
    const [expandedClearedScan, setExpandedClearedScan] = useState(null);

    const isOfflineFallback = Boolean(
        scanResult?.isOfflineFallback ||
        scanResult?.analysisSummary?.toLowerCase().includes('offline')
    );


    const displayedLogoSrc = resolveReferenceLogoSrc(scanResult);
    const scannedLogoCropSrc =
        scanResult?.logoAuthenticity?.detectedCropBase64 ||
        scanResult?.logoCropBase64 ||
        null;
    const authData = scanResult?.logoAuthenticity || null;
    const isFraudulentContradiction = authData?.status === 'FRAUDULENT_CONTRADICTION';
    const hasInvalidSeal = Boolean(
        scanResult?.isInvalidLogo ||
        authData?.status === 'NON_ACCREDITED_OR_FAKE' ||
        isFraudulentContradiction
    );
    const hasAmbiguousSeal = Boolean(scanResult?.logoDetected && !hasInvalidSeal && scanResult?.isAmbiguousHcb);
    const hasVerifiedSeal = Boolean(
        scanResult?.logoDetected &&
        !hasInvalidSeal &&
        !hasAmbiguousSeal &&
        Number(scanResult?.logoConfidence || 0) >= 35
    );
    const showSealHero = hasInvalidSeal || hasAmbiguousSeal || hasVerifiedSeal;

    const handleTouchStart = (e) => {
        setTouchStartY(e.touches[0].clientY);
    };

    const handleTouchEnd = (e) => {
        if (touchStartY === null) return;
        const touchEndY = e.changedTouches[0].clientY;
        const deltaY = touchEndY - touchStartY;
        if (deltaY > 40) {
            onClose();
        }
        setTouchStartY(null);
    };

    const totalImages = scanResult?.images?.length || 1;
    const isMultiPart = totalImages > 1 || scanResult?.isDualScan;
    const hasReadableIngredients = Boolean(
        scanResult?.ingredientStatus === 'READABLE_PANEL' ||
        (scanResult?.ingredientStatus === undefined && Boolean(scanResult?.ocrText?.trim()))
    );

    // Derive 2-Step Verification metadata (uses backend/fusion verificationSteps, with safe fallback)
    const derivedVerificationSteps = (() => {
        if (scanResult?.verificationSteps) return scanResult.verificationSteps;
        const flagged = (scanResult?.flaggedIngredients || []).filter((f) => {
            const st = (f?.status || '').toLowerCase().trim();
            return !['halal', 'safe', 'compliant', 'verified', 'approved'].includes(st);
        });
        const hasHaram = flagged.some((f) => {
            const st = (f?.status || '').toLowerCase();
            return st.includes('haram') || st.includes('prohibit');
        });
        const hasDoubtful = flagged.length > 0 && !hasHaram;

        const logoStep = hasInvalidSeal
            ? { status: 'failed', title: '1. Halal Logo Verification', label: 'Failed Authenticity Check', detail: authData?.label || 'Unaccredited / Suspected Fake Logo' }
            : hasVerifiedSeal
            ? { status: 'passed', title: '1. Halal Logo Verification', label: 'Accredited Logo Confirmed', detail: scanResult?.logoBody || 'Recognized Seal' }
            : hasAmbiguousSeal
            ? { status: 'warning', title: '1. Halal Logo Verification', label: 'Needs Clearer Logo Photo', detail: 'Move closer so the certifier name is sharp.' }
            : { status: 'pending', title: '1. Halal Logo Verification', label: 'Not Scanned Yet', detail: 'Scan the Halal logo on the package.' };

        const ingrStep = hasHaram
            ? { status: 'failed', title: '2. Ingredient Info Verification', label: 'Prohibited Ingredient Found', detail: 'Contains Haram ingredient(s).' }
            : hasDoubtful
            ? { status: 'warning', title: '2. Ingredient Info Verification', label: 'Doubtful Ingredient Found', detail: 'Needs source verification.' }
            : hasReadableIngredients
            ? { status: 'passed', title: '2. Ingredient Info Verification', label: 'Ingredients Screened & Clear', detail: 'No prohibited additives found.' }
            : { status: 'pending', title: '2. Ingredient Info Verification', label: 'Not Scanned Yet', detail: 'Scan the printed ingredient list.' };

        return {
            logo: logoStep,
            ingredients: ingrStep,
            completedCount: Number(logoStep.status !== 'pending') + Number(ingrStep.status !== 'pending'),
            bothVerified: logoStep.status === 'passed' && ingrStep.status === 'passed',
        };
    })();

    const stepBadgeClasses = (status) => {
        if (status === 'passed') return 'bg-emerald-950/60 border-emerald-500/40 text-emerald-200';
        if (status === 'failed') return 'bg-red-950/60 border-red-500/45 text-red-200';
        if (status === 'warning') return 'bg-amber-950/60 border-amber-500/45 text-amber-200';
        return 'bg-slate-900/70 border-slate-700 text-slate-300';
    };

    const needsLogoStep = derivedVerificationSteps.logo.status === 'pending' || derivedVerificationSteps.logo.status === 'warning';
    const needsIngredientsStep = derivedVerificationSteps.ingredients.status === 'pending';
    const showAuthenticityChecks = hasInvalidSeal || showAuthDetails;

    return (
        <div className="absolute inset-0 z-40 flex flex-col justify-end lg:static lg:inset-auto lg:z-auto lg:h-full lg:max-h-full">
            {/* Clickable Backdrop to collapse (Mobile only) */}
            <div
                className="absolute inset-0 bg-slate-950/75 transition-opacity lg:hidden"
                onClick={onClose}
                aria-label="Collapse inspection sheet"
            />

            <div className="relative w-full max-h-[88%] lg:max-h-full lg:h-full bg-slate-900 border-t lg:border border-slate-700/80 rounded-t-3xl lg:rounded-2xl shadow-2xl flex flex-col animate-in slide-in-from-bottom lg:animate-none duration-300 text-slate-100 z-10 overflow-hidden">
                {/* Grab Handle & Sheet Header */}
                <div
                    className="p-3 pb-2 flex flex-col items-center border-b border-slate-800 touch-none select-none shrink-0"
                    onTouchStart={handleTouchStart}
                    onTouchEnd={handleTouchEnd}
                >
                    <div
                        className="w-full py-1.5 flex justify-center cursor-pointer active:opacity-75 lg:hidden"
                        onClick={onClose}
                        title="Swipe down or tap to return to camera"
                    >
                        <div className="w-12 h-1 bg-slate-600 rounded-full hover:bg-slate-500 transition" />
                    </div>

                    <div className="w-full flex items-center justify-between px-2 pt-1">
                        <div className="flex items-center gap-2 min-w-0">
                            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                            <h3 className="text-xs sm:text-sm font-bold tracking-wide uppercase text-slate-200 truncate">
                                Product Scan
                            </h3>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                            <button
                                type="button"
                                disabled={isLoading}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onReset();
                                }}
                                className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/35 hover:bg-emerald-500/25 active:scale-95 text-emerald-300 text-xs font-semibold whitespace-nowrap transition disabled:opacity-50 shadow-xs cursor-pointer"
                                title="Retake photo or scan another product"
                            >
                                <RefreshCw size={12} className={`text-emerald-400 shrink-0 ${isLoading ? 'animate-spin' : ''}`} />
                                <span>Scan New</span>
                            </button>
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onClose();
                                }}
                                className="p-1 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition flex items-center justify-center shrink-0 border border-slate-700/60 active:scale-95 cursor-pointer"
                                title="Collapse sheet"
                                aria-label="Collapse inspection sheet"
                            >
                                <ChevronDown size={16} />
                            </button>
                        </div>
                    </div>
                </div>

                {/* Scrollable Content */}
                <div className="overflow-y-auto p-4 sm:p-5 space-y-3 max-h-[75vh] lg:max-h-none lg:flex-1">
                    {isLoading && (
                        <div className="flex flex-col items-center justify-center py-12 gap-3 text-center px-4">
                            <RefreshCw className="h-8 w-8 text-emerald-400 animate-spin" />
                            <p className="text-sm text-slate-200 font-semibold">
                                {loadingStage === 'waking'
                                    ? 'Waking Up Cloud AI Server...'
                                    : 'Screening Ingredients & Logos...'}
                            </p>
                            <span className="text-xs text-slate-400 max-w-xs leading-relaxed">
                                {loadingStage === 'waking'
                                    ? 'Free cloud servers sleep after 15 minutes of inactivity. Retrying your scan automatically...'
                                    : 'Matching against Philippine Halal Standards'}
                            </span>
                        </div>
                    )}

                    {!isLoading && scanResult && isOfflineFallback ? (
                        <div className="space-y-4 py-2">
                            <div className="rounded-2xl border border-amber-500/45 bg-amber-950/35 p-5 text-center flex flex-col items-center justify-center gap-3">
                                <div className="w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-400">
                                    <AlertTriangle size={28} />
                                </div>
                                <div className="space-y-1.5 max-w-sm">
                                    <h4 className="text-base font-bold text-amber-200">
                                        Cloud AI Server Was Asleep
                                    </h4>
                                    <p className="text-xs text-amber-100/85 leading-relaxed">
                                        No scan ran yet. Free cloud servers go to sleep after 15 minutes of inactivity and take ~20–40 seconds to wake up. Tap below to scan this same photo now.
                                    </p>
                                </div>

                                <div className="w-full space-y-2 pt-1">
                                    {onRetry && (
                                        <button
                                            type="button"
                                            onClick={onRetry}
                                            className="w-full py-3 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 active:scale-95 text-slate-950 font-bold text-xs flex items-center justify-center gap-2 shadow-lg transition cursor-pointer"
                                        >
                                            <RefreshCw size={15} />
                                            <span>Retry Scan Now</span>
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        onClick={onReset}
                                        className="w-full py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 active:scale-95 text-slate-200 border border-slate-700 font-semibold text-xs flex items-center justify-center gap-2 transition cursor-pointer"
                                    >
                                        <Camera size={14} />
                                        <span>Take Another Photo</span>
                                    </button>
                                </div>
                            </div>
                        </div>
                    ) : !isLoading && scanResult && (scanResult.riskLevel === 'No Food Label Found' || scanResult.riskLevel === 'No Product Detected') ? (
                        <div className="space-y-4 py-2">
                            <div className="rounded-2xl border border-slate-700 bg-slate-800/80 p-5 text-center flex flex-col items-center justify-center gap-3">
                                <div className="w-16 h-16 rounded-2xl bg-slate-900 border border-slate-700 flex items-center justify-center text-slate-400 shadow-inner">
                                    <ScanSearch size={32} />
                                </div>
                                <div className="space-y-1 max-w-sm">
                                    <h4 className="text-base font-bold text-white">No Food Label Found</h4>
                                    <p className="text-xs text-slate-300 leading-relaxed">
                                        {scanResult.analysisSummary || 'No food ingredients or Halal logo were found in this photo. Point your camera at a packaged food label.'}
                                    </p>
                                </div>

                                <div className="w-full text-left bg-slate-900/80 border border-slate-700/80 rounded-xl p-3.5 space-y-1.5 text-xs text-slate-300">
                                    <span className="font-semibold text-slate-200 block text-[11px] uppercase tracking-wider">
                                        Tips for a clear scan:
                                    </span>
                                    <ul className="space-y-1.5 text-[11px] text-slate-400">
                                        <li className="flex items-start gap-1.5">
                                            <span className="text-emerald-400 font-bold">•</span>
                                            <span>Point camera directly at the printed ingredient list on the package.</span>
                                        </li>
                                        <li className="flex items-start gap-1.5">
                                            <span className="text-emerald-400 font-bold">•</span>
                                            <span>Hold steady and tap the screen on the printed text to focus.</span>
                                        </li>
                                        <li className="flex items-start gap-1.5">
                                            <span className="text-emerald-400 font-bold">•</span>
                                            <span>Turn on the flashlight if lighting is dim or shadowy.</span>
                                        </li>
                                    </ul>
                                </div>

                                <button
                                    type="button"
                                    onClick={onReset}
                                    className="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-lg active:scale-95 transition cursor-pointer"
                                >
                                    <Camera size={15} />
                                    <span>Retake Photo</span>
                                </button>
                            </div>
                        </div>
                    ) : !isLoading && scanResult ? (
                        <div className="space-y-3">
                            {/* 0. Two-Factor Verification Tracker (Verification 1: Halal Logo + Verification 2: Ingredient Info) */}
                            <div className="rounded-2xl border border-slate-700/90 bg-slate-800/75 p-3.5 space-y-2.5">
                                <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                        <BadgeCheck size={15} className={derivedVerificationSteps.bothVerified ? 'text-emerald-400 shrink-0' : 'text-sky-400 shrink-0'} />
                                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-200 truncate">
                                            2-Step Halal Verification
                                        </span>
                                    </div>
                                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border shrink-0 ${
                                        derivedVerificationSteps.bothVerified
                                            ? 'bg-emerald-950/80 border-emerald-500/40 text-emerald-300'
                                            : derivedVerificationSteps.logo.status === 'failed' || derivedVerificationSteps.ingredients.status === 'failed'
                                            ? 'bg-red-950/80 border-red-500/40 text-red-300'
                                            : 'bg-slate-900 border-slate-600 text-slate-300'
                                    }`}>
                                        {derivedVerificationSteps.bothVerified
                                            ? '2/2 Verified'
                                            : `${derivedVerificationSteps.completedCount}/2 Checked`}
                                    </span>
                                </div>

                                <div className="grid grid-cols-2 gap-2">
                                    {/* Check 1: Halal Logo */}
                                    <div className={`rounded-xl border p-2.5 space-y-1 ${stepBadgeClasses(derivedVerificationSteps.logo.status)}`}>
                                        <div className="flex items-center justify-between gap-1">
                                            <span className="text-[10px] font-bold uppercase tracking-wide opacity-80">
                                                1. Halal Logo
                                            </span>
                                            <StepIcon status={derivedVerificationSteps.logo.status} />
                                        </div>
                                        <p className="text-[11px] font-bold leading-snug">
                                            {derivedVerificationSteps.logo.label}
                                        </p>
                                    </div>

                                    {/* Check 2: Ingredient Info */}
                                    <div className={`rounded-xl border p-2.5 space-y-1 ${stepBadgeClasses(derivedVerificationSteps.ingredients.status)}`}>
                                        <div className="flex items-center justify-between gap-1">
                                            <span className="text-[10px] font-bold uppercase tracking-wide opacity-80">
                                                2. Ingredients
                                            </span>
                                            <StepIcon status={derivedVerificationSteps.ingredients.status} />
                                        </div>
                                        <p className="text-[11px] font-bold leading-snug">
                                            {derivedVerificationSteps.ingredients.label}
                                        </p>
                                    </div>
                                </div>

                                {/* Guided Next-Step CTA when only 1 of 2 checks is complete (and no Haram verdict yet) */}
                                {onScanSecondary && scanResult.verdict !== 'Red' && (needsIngredientsStep || needsLogoStep) && (
                                    <div className="flex flex-wrap gap-2 pt-0.5">
                                        {needsIngredientsStep && (
                                            <button
                                                type="button"
                                                onClick={() => onScanSecondary('ingredients')}
                                                className="flex-1 py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm transition cursor-pointer"
                                            >
                                                <Camera size={14} />
                                                <span>Step 2: Scan Ingredient List</span>
                                            </button>
                                        )}
                                        {needsLogoStep && !needsIngredientsStep && (
                                            <button
                                                type="button"
                                                onClick={() => onScanSecondary('logo')}
                                                className="flex-1 py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm transition cursor-pointer"
                                            >
                                                <Camera size={14} />
                                                <span>{derivedVerificationSteps.logo.status === 'warning' ? 'Retake Clearer Halal Logo' : 'Step 2: Scan Halal Logo'}</span>
                                            </button>
                                        )}
                                    </div>
                                )}
                            </div>

                            {/* 1. Certifying Body / Logo Authenticity Hero Card */}
                            {showSealHero ? (
                                <div
                                    className={`relative overflow-hidden rounded-2xl border p-4 space-y-3 transition ${
                                        hasInvalidSeal
                                            ? 'bg-gradient-to-br from-red-950/75 via-slate-900 to-slate-900 border-red-500/50'
                                            : hasAmbiguousSeal
                                            ? 'bg-gradient-to-br from-amber-950/60 via-slate-900 to-slate-900 border-amber-500/45'
                                            : 'bg-gradient-to-br from-emerald-950/50 via-slate-800/90 to-slate-900 border-emerald-500/40 shadow-lg shadow-emerald-950/20'
                                    }`}
                                >
                                    <div
                                        role="button"
                                        tabIndex={0}
                                        onClick={() => setSelectedHcbProfile(getHcbProfile(scanResult))}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' || e.key === ' ') {
                                                e.preventDefault();
                                                setSelectedHcbProfile(getHcbProfile(scanResult));
                                            }
                                        }}
                                        className="flex items-center gap-3.5 cursor-pointer select-none group focus:outline-hidden"
                                        aria-label={`View authority details for ${scanResult.logoBody || 'Certifying Body'}`}
                                    >
                                        {/* Circular Medallion Emblem */}
                                        <div className="relative shrink-0">
                                            <div
                                                className={`w-14 h-14 sm:w-16 sm:h-16 rounded-full p-0.5 flex items-center justify-center shadow-md ${
                                                    hasInvalidSeal
                                                        ? 'bg-gradient-to-b from-red-400 to-red-600 ring-4 ring-red-500/20'
                                                        : hasAmbiguousSeal
                                                        ? 'bg-gradient-to-b from-amber-400 to-amber-600 ring-4 ring-amber-500/15'
                                                        : 'bg-gradient-to-b from-emerald-400 to-emerald-600 ring-4 ring-emerald-500/15'
                                                }`}
                                            >
                                                {displayedLogoSrc && !hasInvalidSeal ? (
                                                    <div className="w-full h-full rounded-full overflow-hidden bg-white p-1 flex items-center justify-center">
                                                        <img
                                                            src={displayedLogoSrc}
                                                            alt={scanResult.logoBody || 'Detected Halal Seal'}
                                                            className="w-full h-full object-contain"
                                                        />
                                                    </div>
                                                ) : (
                                                    <div className="w-full h-full rounded-full bg-slate-900 flex items-center justify-center">
                                                        {hasInvalidSeal ? (
                                                            <ShieldAlert size={28} className="text-red-400" />
                                                        ) : hasAmbiguousSeal ? (
                                                            <AlertTriangle size={26} className="text-amber-400" />
                                                        ) : (
                                                            <ShieldCheck size={28} className="text-emerald-400" />
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                            <div
                                                className={`absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full flex items-center justify-center border-2 border-slate-900 ${
                                                    hasInvalidSeal
                                                        ? 'bg-red-500 text-white'
                                                        : hasAmbiguousSeal
                                                        ? 'bg-amber-500 text-slate-950'
                                                        : 'bg-emerald-500 text-slate-950'
                                                }`}
                                            >
                                                {hasInvalidSeal ? <ShieldAlert size={11} /> : hasAmbiguousSeal ? <AlertTriangle size={11} /> : <CheckCircle2 size={12} strokeWidth={3} />}
                                            </div>
                                        </div>

                                        {/* Authority Details */}
                                        <div className="min-w-0 flex-1 space-y-1">
                                            <div className="flex items-center justify-between gap-1">
                                                <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400 block truncate">
                                                    {isFraudulentContradiction
                                                        ? 'Fraudulent Halal Claim Alert'
                                                        : hasInvalidSeal
                                                        ? 'Logo Authenticity Failed'
                                                        : hasAmbiguousSeal
                                                        ? 'Unconfirmed Seal'
                                                        : 'Logo Authenticity Verified'}
                                                </span>
                                                <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-emerald-400 group-hover:text-emerald-300 transition shrink-0">
                                                    <span>View Profile</span>
                                                    <ChevronRight size={11} className="transition group-hover:translate-x-0.5" />
                                                </span>
                                            </div>
                                            <strong className="text-white font-bold text-sm sm:text-base leading-snug block break-words group-hover:text-emerald-200 transition">
                                                {isFraudulentContradiction
                                                    ? 'Misleading / Fraudulent Halal Claim'
                                                    : hasInvalidSeal
                                                    ? 'Non-Accredited / Suspected Fake Logo'
                                                    : formatCertifierHeading(scanResult.logoBody).name}
                                            </strong>
                                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                                <span
                                                    className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                                                        hasInvalidSeal
                                                            ? 'text-red-200 bg-red-900/70 border-red-500/50'
                                                            : hasAmbiguousSeal
                                                            ? 'text-amber-200 bg-amber-900/50 border-amber-500/40'
                                                            : 'text-emerald-300 bg-emerald-950/80 border-emerald-500/35'
                                                    }`}
                                                >
                                                    {isFraudulentContradiction ? (
                                                        <span>Contradicts Haram Ingredients</span>
                                                    ) : hasInvalidSeal ? (
                                                        <span>Not NCMF-Accredited / Suspected Fake</span>
                                                    ) : hasAmbiguousSeal ? (
                                                        <span>Halal Logo · Certifier Unclear</span>
                                                    ) : formatCertifierHeading(scanResult.logoBody).isForeign ? (
                                                        <span>Authentic · Recognized Foreign HCB</span>
                                                    ) : (
                                                        <span>Authentic · NCMF-Accredited HCB</span>
                                                    )}
                                                </span>
                                                {scanResult.logoConfidence > 0 && (
                                                    <span className="text-[10px] font-mono text-slate-400">
                                                        {Number(scanResult.logoConfidence).toFixed(1)}%
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                    </div>

                                    {/* Side-by-Side Visual Comparison (Scanned Seal Crop vs Official Accredited Reference) */}
                                    {scannedLogoCropSrc && (
                                        <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-white/10">
                                            <div className="rounded-xl bg-slate-950/70 border border-slate-700/80 p-2 flex flex-col items-center gap-1.5 text-center">
                                                <span className="text-[9px] uppercase font-bold tracking-wider text-slate-400">
                                                    Scanned Seal
                                                </span>
                                                <div className="w-16 h-16 rounded-lg overflow-hidden bg-slate-900 border border-slate-700 flex items-center justify-center">
                                                    <img
                                                        src={scannedLogoCropSrc}
                                                        alt="Cropped scanned Halal seal"
                                                        className="w-full h-full object-contain"
                                                    />
                                                </div>
                                            </div>
                                            <div className="rounded-xl bg-slate-950/70 border border-slate-700/80 p-2 flex flex-col items-center gap-1.5 text-center">
                                                <span className="text-[9px] uppercase font-bold tracking-wider text-slate-400">
                                                    {hasInvalidSeal ? 'Accreditation Match' : 'Official Reference'}
                                                </span>
                                                <div className={`w-16 h-16 rounded-lg overflow-hidden border flex items-center justify-center ${
                                                    hasInvalidSeal
                                                        ? 'bg-red-950/50 border-red-500/40'
                                                        : 'bg-white border-emerald-500/40 p-1'
                                                }`}>
                                                    {!hasInvalidSeal && displayedLogoSrc ? (
                                                        <img
                                                            src={displayedLogoSrc}
                                                            alt="Official accredited reference seal"
                                                            className="w-full h-full object-contain"
                                                        />
                                                    ) : (
                                                        <div className="flex flex-col items-center justify-center text-red-400 px-1">
                                                            <ShieldAlert size={22} />
                                                            <span className="text-[8px] font-bold uppercase mt-0.5 leading-tight">No Match</span>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    )}

                                    {/* Authenticity Reason & Toggleable 4-Point Breakdown */}
                                    {(authData?.reason || scanResult.authenticityReason) && (
                                        <div className="pt-1.5 border-t border-white/10 space-y-2">
                                            <p className={`text-[11px] leading-relaxed ${hasInvalidSeal ? 'text-red-200' : 'text-slate-300'}`}>
                                                {authData?.reason || scanResult.authenticityReason}
                                            </p>

                                            {Array.isArray(authData?.checks) && authData.checks.length > 0 && (
                                                <div>
                                                    <button
                                                        type="button"
                                                        onClick={() => setShowAuthDetails((prev) => !prev)}
                                                        className="text-[11px] font-semibold text-emerald-300 hover:text-emerald-200 inline-flex items-center gap-1 cursor-pointer"
                                                    >
                                                        <span>{showAuthenticityChecks ? 'Hide' : 'View'} 4-Point Authenticity Checks</span>
                                                        <ChevronDown size={13} className={`transition-transform ${showAuthenticityChecks ? 'rotate-180' : ''}`} />
                                                    </button>
                                                    {showAuthenticityChecks && (
                                                        <div className="mt-2 space-y-1.5">
                                                            {authData.checks.map((chk, i) => (
                                                                <div
                                                                    key={i}
                                                                    className="flex items-start gap-2 rounded-lg bg-slate-950/60 border border-slate-800 px-2.5 py-1.5 text-[11px]"
                                                                >
                                                                    {chk.passed === true ? (
                                                                        <CheckCircle2 size={13} className="text-emerald-400 shrink-0 mt-0.5" />
                                                                    ) : chk.passed === false ? (
                                                                        <XCircle size={13} className="text-red-400 shrink-0 mt-0.5" />
                                                                    ) : (
                                                                        <Clock size={13} className="text-slate-400 shrink-0 mt-0.5" />
                                                                    )}
                                                                    <div className="min-w-0">
                                                                        <span className="font-bold text-slate-200 block">{chk.name}</span>
                                                                        <span className="text-slate-400 leading-snug">{chk.detail}</span>
                                                                    </div>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            ) : (
                                <div className="rounded-2xl border border-slate-700/80 bg-slate-800/70 p-3.5 flex items-center justify-between gap-3">
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className="w-11 h-11 rounded-full bg-slate-900 border border-slate-700 flex items-center justify-center text-slate-400 shrink-0">
                                            <ShieldCheck size={20} />
                                        </div>
                                        <div className="min-w-0">
                                            <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400 block">
                                                Certifying Body
                                            </span>
                                            <p className="text-xs sm:text-sm font-bold text-slate-200">
                                                No Halal Logo Found
                                            </p>
                                        </div>
                                    </div>
                                    {onScanSecondary && (
                                        <button
                                            type="button"
                                            onClick={() => onScanSecondary('logo')}
                                            className="px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 text-xs font-semibold shrink-0 transition cursor-pointer"
                                        >
                                            + Scan Logo
                                        </button>
                                    )}
                                </div>
                            )}

                            {/* 2. Primary Verdict Card (Scan Result) */}
                            <div
                                className={`p-4 rounded-2xl border flex items-center justify-between gap-3 ${
                                    scanResult.verdict === 'Green'
                                        ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-100'
                                        : scanResult.verdict === 'Red'
                                        ? 'bg-red-950/60 border-red-500/40 text-red-100'
                                        : scanResult.verdict === 'Yellow'
                                        ? 'bg-amber-950/60 border-amber-500/40 text-amber-100'
                                        : 'bg-slate-800/80 border-slate-600/60 text-slate-100'
                                }`}
                            >
                                <div className="space-y-1 min-w-0">
                                    <span className="text-[10px] font-bold uppercase tracking-wider opacity-75">
                                        Scan Result
                                    </span>
                                    <p className="text-lg sm:text-xl font-bold tracking-tight">
                                        {simplifyHalalText(
                                            scanResult.riskLevel || (
                                                scanResult.verdict === 'Green'
                                                    ? 'No Prohibited Additives Found'
                                                    : scanResult.verdict === 'Red'
                                                    ? 'Haram'
                                                    : scanResult.verdict === 'Yellow'
                                                    ? 'Doubtful Ingredient Found'
                                                    : 'Unverified'
                                            )
                                        )}
                                    </p>
                                    <p className="text-xs opacity-90 leading-snug">
                                        {simplifyHalalText(scanResult.analysisSummary || scanResult.riskLevel)}
                                    </p>
                                    <p className="text-[11px] opacity-75 pt-0.5">
                                        Advisory screening only — does not substitute for official HCB certification.
                                    </p>
                                </div>
                                <div className="w-12 h-12 rounded-xl flex items-center justify-center bg-black/30 border border-white/10 shrink-0">
                                    {scanResult.verdict === 'Green' ? (
                                        <ShieldCheck size={26} className="text-emerald-400" />
                                    ) : scanResult.verdict === 'Red' ? (
                                        <ShieldAlert size={26} className="text-red-400" />
                                    ) : scanResult.verdict === 'Yellow' ? (
                                        <AlertTriangle size={26} className="text-amber-400" />
                                    ) : (
                                        <Info size={26} className="text-slate-300" />
                                    )}
                                </div>
                            </div>

                            {/* Product Context Card (Only shown on clean/unverified scans, never contradicting Red/Yellow alerts) */}
                            {scanResult.matchedProduct?.name && scanResult.verdict !== 'Red' && scanResult.verdict !== 'Yellow' && (
                                <div className="bg-slate-800/80 border border-slate-700/80 rounded-xl p-3 flex items-center justify-between gap-3 text-xs animate-in fade-in duration-200">
                                    <div className="min-w-0">
                                        <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400 block">
                                            Possible Catalog Match
                                        </span>
                                        <p className="font-bold text-white truncate">
                                            {scanResult.matchedProduct.brand ? `${scanResult.matchedProduct.brand} — ` : ''}{scanResult.matchedProduct.name}
                                        </p>
                                    </div>
                                    <span className="text-[10px] font-semibold text-emerald-300 bg-emerald-950/80 border border-emerald-500/35 px-2 py-0.5 rounded-full shrink-0">
                                        In Local Catalog
                                    </span>
                                </div>
                            )}

                            {/* 3. Screened Additives & Ingredients */}
                            {(() => {
                                const isProhibitedFlag = (item) => {
                                    const st = (item?.status || '').toLowerCase();
                                    return st.includes('haram') || st.includes('prohibit');
                                };
                                const visibleFlagged = (scanResult.flaggedIngredients || [])
                                    .filter((f) => {
                                        const st = (f.status || '').toLowerCase().trim();
                                        return !['halal', 'safe', 'compliant', 'verified', 'approved'].includes(st);
                                    })
                                    .sort((a, b) => Number(isProhibitedFlag(b)) - Number(isProhibitedFlag(a)));
                                const clearedIngredients = Array.isArray(scanResult.clearedIngredients)
                                    ? scanResult.clearedIngredients.filter(Boolean)
                                    : [];
                                const INITIAL_VISIBLE_CLEARED = 8;
                                const isClearedExpanded = expandedClearedScan === scanResult;
                                const hasMoreCleared = clearedIngredients.length > INITIAL_VISIBLE_CLEARED;
                                const visibleCleared = hasMoreCleared && !isClearedExpanded
                                    ? clearedIngredients.slice(0, INITIAL_VISIBLE_CLEARED)
                                    : clearedIngredients;
                                return (
                                    <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-3.5 space-y-2.5">
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="text-xs font-bold uppercase tracking-wider text-slate-300 truncate">
                                                Ingredients &amp; Additives
                                            </span>
                                            <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border whitespace-nowrap shrink-0 ${
                                                visibleFlagged.length > 0
                                                    ? 'bg-red-950/70 border-red-500/40 text-red-200'
                                                    : hasReadableIngredients
                                                    ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-300'
                                                    : 'bg-slate-900 border-slate-700 text-slate-400'
                                            }`}>
                                                {visibleFlagged.length > 0
                                                    ? `${visibleFlagged.length} Flagged`
                                                    : hasReadableIngredients
                                                    ? (clearedIngredients.length > 0 ? `${clearedIngredients.length} Clear` : '0 Flagged')
                                                    : 'Not Scanned'}
                                            </span>
                                        </div>

                                        {visibleFlagged.length > 0 ? (
                                            <div className="space-y-2.5 pt-1">
                                                <div className="space-y-2">
                                                    {visibleFlagged.map((flag, idx) => {
                                                        const isHaram = isProhibitedFlag(flag);
                                                        return (
                                                            <div
                                                                key={idx}
                                                                className={`p-2.5 rounded-lg border text-xs space-y-1 ${
                                                                    isHaram
                                                                        ? 'bg-red-950/60 border-red-500/40 text-red-200'
                                                                        : 'bg-amber-950/60 border-amber-500/40 text-amber-200'
                                                                }`}
                                                            >
                                                                <div className="flex items-center justify-between gap-2 font-bold">
                                                                    <span>{simplifyHalalText(flag.ingredient)}</span>
                                                                    <span className={`text-[10px] uppercase px-1.5 py-0.5 rounded border shrink-0 ${
                                                                        isHaram
                                                                            ? 'bg-red-900/80 border-red-400/50 text-red-100'
                                                                            : 'bg-amber-900/80 border-amber-400/50 text-amber-100'
                                                                    }`}>
                                                                        {simplifyStatus(flag.status)}
                                                                    </span>
                                                                </div>
                                                                {flag.matched_text && (
                                                                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                                                        <span className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold px-2 py-0.5 rounded bg-black/30 border border-white/15 text-slate-100">
                                                                            Matched on label: &ldquo;{flag.matched_text}&rdquo;
                                                                        </span>
                                                                        {flag.match_type && (
                                                                            <span className="text-[9px] uppercase tracking-wider font-semibold opacity-75">
                                                                                {flag.match_type === 'e_number'
                                                                                    ? 'E-Number / INS'
                                                                                    : flag.match_type === 'fuzzy_ocr'
                                                                                    ? 'OCR Match'
                                                                                    : 'Exact Text'}
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                )}
                                                                <p className="text-[11px] opacity-90 leading-relaxed">
                                                                    {simplifyHalalText(flag.reason)}
                                                                </p>
                                                            </div>
                                                        );
                                                    })}
                                                </div>

                                                {clearedIngredients.length > 0 && (
                                                    <div className="pt-2 border-t border-slate-700/70 space-y-2">
                                                        <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-300/90 block">
                                                            Other Screened Ingredients (Halal / Clear)
                                                        </span>
                                                        <div className="flex flex-wrap gap-1.5">
                                                            {visibleCleared.map((item, idx) => (
                                                                <span
                                                                    key={idx}
                                                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-emerald-950/65 border border-emerald-500/35 text-emerald-200"
                                                                >
                                                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                                                                    <span>{item}</span>
                                                                </span>
                                                            ))}
                                                        </div>
                                                        {hasMoreCleared && (
                                                            <button
                                                                type="button"
                                                                onClick={() => setExpandedClearedScan(isClearedExpanded ? null : scanResult)}
                                                                className="text-[11px] font-semibold text-emerald-300 hover:text-emerald-200 inline-flex items-center gap-1 cursor-pointer"
                                                            >
                                                                <span>
                                                                    {isClearedExpanded
                                                                        ? 'Show fewer ingredients'
                                                                        : `Show all ${clearedIngredients.length} ingredients (+${clearedIngredients.length - INITIAL_VISIBLE_CLEARED} more)`}
                                                                </span>
                                                                <ChevronDown size={13} className={`transition-transform ${isClearedExpanded ? 'rotate-180' : ''}`} />
                                                            </button>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        ) : hasReadableIngredients ? (
                                            <div className="space-y-2.5">
                                                <div className="p-2.5 bg-emerald-950/45 border border-emerald-500/35 rounded-lg text-xs text-emerald-300 flex items-center gap-2">
                                                    <CheckCircle2 size={15} className="text-emerald-400 shrink-0" />
                                                    <span>All scanned ingredients are clear — no prohibited additives found.</span>
                                                </div>
                                                {clearedIngredients.length > 0 && (
                                                    <div className="space-y-2">
                                                        <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-300/90 block">
                                                            Detected Halal / Clear Ingredients ({clearedIngredients.length})
                                                        </span>
                                                        <div className="flex flex-wrap gap-1.5">
                                                            {visibleCleared.map((item, idx) => (
                                                                <span
                                                                    key={idx}
                                                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-emerald-950/75 border border-emerald-500/40 text-emerald-200"
                                                                >
                                                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                                                                    <span>{item}</span>
                                                                </span>
                                                            ))}
                                                        </div>
                                                        {hasMoreCleared && (
                                                            <button
                                                                type="button"
                                                                onClick={() => setExpandedClearedScan(isClearedExpanded ? null : scanResult)}
                                                                className="text-[11px] font-semibold text-emerald-300 hover:text-emerald-200 inline-flex items-center gap-1 cursor-pointer"
                                                            >
                                                                <span>
                                                                    {isClearedExpanded
                                                                        ? 'Show fewer ingredients'
                                                                        : `Show all ${clearedIngredients.length} ingredients (+${clearedIngredients.length - INITIAL_VISIBLE_CLEARED} more)`}
                                                                </span>
                                                                <ChevronDown size={13} className={`transition-transform ${isClearedExpanded ? 'rotate-180' : ''}`} />
                                                            </button>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        ) : (
                                            <div className="p-2.5 bg-slate-900/70 border border-slate-700 rounded-lg text-xs text-slate-300 flex items-center justify-between gap-2">
                                                <div className="flex items-center gap-2 min-w-0">
                                                    <ScanSearch size={15} className="text-slate-400 shrink-0" />
                                                    <span>Ingredients not scanned yet.</span>
                                                </div>
                                                {onScanSecondary && (
                                                    <button
                                                        type="button"
                                                        onClick={() => onScanSecondary('ingredients')}
                                                        className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 text-[11px] font-semibold shrink-0 transition cursor-pointer"
                                                    >
                                                        + Scan Ingredients
                                                    </button>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                );
                            })()}

                            {/* 4. Multi-Section Continuation & Captured Photos Gallery */}
                            {onScanSecondary && (isMultiPart || hasReadableIngredients) && (
                                isMultiPart ? (
                                    <div className="bg-slate-800/70 border border-slate-700/80 rounded-xl p-3 space-y-2.5">
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5 min-w-0">
                                                <Layers size={14} className="text-emerald-400 shrink-0" />
                                                <span className="truncate">{totalImages} Scanned Parts</span>
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() => onScanSecondary('continue-ingredients')}
                                                className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 active:scale-95 transition cursor-pointer"
                                            >
                                                <PlusCircle size={12} className="shrink-0" />
                                                <span>Add Part {totalImages + 1}</span>
                                            </button>
                                        </div>

                                        {/* Captured Packaging Photos Gallery */}
                                        {Array.isArray(scanResult.images) && scanResult.images.length > 0 && (
                                            <div className="pt-1 border-t border-slate-700/60">
                                                <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-thin">
                                                    {scanResult.images.map((imgSrc, idx) => (
                                                        <div
                                                            key={idx}
                                                            className="relative w-14 h-14 rounded-lg overflow-hidden border border-slate-700 bg-slate-950 shrink-0 shadow-xs"
                                                        >
                                                            <img
                                                                src={imgSrc}
                                                                alt={`Section ${idx + 1}`}
                                                                className="w-full h-full object-cover"
                                                            />
                                                            <span className="absolute bottom-0 inset-x-0 bg-slate-950/85 text-[8px] text-center font-bold text-emerald-300 py-0.5">
                                                                Part {idx + 1}
                                                            </span>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={() => onScanSecondary('continue-ingredients')}
                                        className="w-full p-2.5 rounded-xl bg-slate-800/60 hover:bg-slate-800 border border-slate-700/80 text-left flex items-center justify-between gap-2 transition cursor-pointer"
                                    >
                                        <div className="flex items-center gap-2 min-w-0">
                                            <Layers size={14} className="text-emerald-400 shrink-0" />
                                            <span className="text-xs font-medium text-slate-300 truncate">
                                                Long label? Scan continuing ingredients (Part 2)
                                            </span>
                                        </div>
                                        <ChevronRight size={14} className="text-slate-500 shrink-0" />
                                    </button>
                                )
                            )}

                            {/* 5. Advisory Disclaimer Card */}
                            <div className="p-3 rounded-xl bg-slate-800/50 border border-slate-700/70 flex items-start gap-2.5 text-[11px] text-slate-300 leading-relaxed">
                                <Info size={14} className="text-slate-400 shrink-0 mt-0.5" />
                                <p>
                                    <strong className="text-slate-200 font-semibold">Advisory Disclaimer:</strong> This result is an automated screening based on visible packaging text and certification seals. Consumption is at your own discretion and risk.
                                </p>
                            </div>

                            {/* 6. Footer Actions */}
                            <div className="pt-1">
                                <button
                                    type="button"
                                    onClick={onReset}
                                    className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-lg active:scale-95 transition cursor-pointer"
                                >
                                    <RefreshCw size={14} />
                                    <span>Scan Next Product</span>
                                </button>
                            </div>
                        </div>
                    ) : null}
                </div>
            </div>

            {/* Certifying Body Detail & Verification Modal */}
            {selectedHcbProfile && (
                <CertifyingBodyDetailModal
                    profile={selectedHcbProfile}
                    onClose={() => setSelectedHcbProfile(null)}
                />
            )}
        </div>
    );
};

export default LabelResultsSheet;
