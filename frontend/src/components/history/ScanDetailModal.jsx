import { useState } from 'react';
import {
    CheckCircle2,
    AlertTriangle,
    XCircle,
    ScanSearch,
    ShieldCheck,
    Copy,
    Check,
    ChevronDown,
    ChevronRight,
    Info,
} from 'lucide-react';
import Modal from '../ui/Modal';
import { simplifyStatus, simplifyHalalText } from '../../utils/textFormatters';
import {
    getFlaggedItems,
    getConfidencePct,
    formatFullDate,
    getRawResult,
    hasRecognizedLogo,
    resolveReferenceLogoSrc,
} from './scanHistoryUtils';

const formatLatency = (ms) => {
    const n = Number(ms);
    if (!n || Number.isNaN(n)) return 'Fast';
    return n >= 1000 ? `${(n / 1000).toFixed(1)}s` : `${Math.round(n)} ms`;
};

const formatFriendlyPipelineStage = (stage, { ingredientMissing = false } = {}) => {
    const step = stage?.step || 1;
    const name = (stage?.name || '').toLowerCase();
    const details = stage?.details || '';
    const rawStatus = (stage?.status || '').toLowerCase();

    if (name.includes('acquisition') || name.includes('preprocessing') || step === 1) {
        return {
            title: '1. Photo Preparation',
            summary: 'Checked image quality and prepared the photo for scanning.',
            status: 'Ready',
            statusColor: 'bg-emerald-100 text-emerald-800',
        };
    }

    if (name.includes('logo') || name.includes('localization') || step === 2) {
        const isCounterfeit = rawStatus.includes('counterfeit') || rawStatus.includes('unaccredited') || rawStatus.includes('invalid');
        const isTextOnly = rawStatus.includes('text_claim');
        const isAmbiguous = rawStatus.includes('ambiguous');
        const isNoSeal = rawStatus === 'none' || rawStatus.includes('no_seal');
        const isDetected = !isNoSeal && !isCounterfeit && !isTextOnly && (
            rawStatus.includes('verified') ||
            rawStatus.includes('disambiguated') ||
            rawStatus.includes('ambiguous') ||
            rawStatus === 'detected' ||
            rawStatus === 'success' ||
            details.includes('Localized:')
        );

        let logoSummary = 'Scanned packaging for recognized Philippine Halal logos (IDCP, HDIP, NCMF).';
        if (isCounterfeit) {
            logoSummary = 'Flagged an unrecognized or unaccredited Halal mark on the packaging.';
        } else if (isTextOnly) {
            logoSummary = 'Halal text was found, but no official certification seal was detected.';
        } else if (details.includes('Localized:')) {
            const withoutPrefix = details.replace(/^Localized:\s*/i, '').trim();
            const matchConfidence = withoutPrefix.match(/\(([\d.]+)%\s*\|[^)]*\)/);
            const bodyName = withoutPrefix
                .replace(/\s*\([\d.]+%\s*\|[^)]*\)\s*/g, ' ')
                .replace(/\s*\|\s*ROI Crop OCR:.*$/i, '')
                .trim();
            if (matchConfidence) {
                const roundedPct = Math.round(Number(matchConfidence[1]));
                logoSummary = `Detected ${bodyName} — ${roundedPct}% match.`;
            } else {
                logoSummary = `Detected ${bodyName}.`;
            }
        } else if (isNoSeal || details.includes('No visual seal') || details.includes('No recognized certification')) {
            logoSummary = 'No official certification seal was found in this photo.';
        }

        let badgeLabel = 'None';
        let badgeColor = 'bg-slate-200 text-slate-700';
        if (isCounterfeit) {
            badgeLabel = 'Flagged';
            badgeColor = 'bg-red-100 text-red-800';
        } else if (isTextOnly) {
            badgeLabel = 'Text Only';
            badgeColor = 'bg-amber-100 text-amber-800';
        } else if (isAmbiguous) {
            badgeLabel = 'Unclear Seal';
            badgeColor = 'bg-amber-100 text-amber-800';
        } else if (isDetected) {
            badgeLabel = 'Detected';
            badgeColor = 'bg-emerald-100 text-emerald-800';
        }

        return {
            title: '2. Halal Seal Detection',
            summary: logoSummary,
            status: badgeLabel,
            statusColor: badgeColor,
        };
    }

    if (name.includes('text') || name.includes('ocr') || name.includes('section') || step === 3) {
        const charMatch = details.match(/Extracted\s+(\d+)\s+chars/i);
        const charCount = charMatch ? Number(charMatch[1]) : 0;
        const missingPanel =
            ingredientMissing ||
            rawStatus.includes('missing') ||
            rawStatus.includes('no text') ||
            details.toLowerCase().includes('missing_or_unreadable');

        if (missingPanel) {
            return {
                title: '3. Reading Ingredients',
                summary:
                    charCount > 0
                        ? `Read ${charCount} characters from the photo, but no ingredient list was found on this side.`
                        : 'No readable ingredient list was found in this photo.',
                status: 'No Ingredient List',
                statusColor: 'bg-amber-100 text-amber-800',
            };
        }

        let textSummary = 'Read printed ingredient words and numbers from the packaging.';
        if (charCount > 0) {
            textSummary = `Read ${charCount} characters from the ingredient panel.`;
        } else if (details.includes('Extracted')) {
            textSummary = details.split('(')[0].trim() + '.';
        }
        return {
            title: '3. Reading Ingredients',
            summary: textSummary,
            status: 'Completed',
            statusColor: 'bg-emerald-100 text-emerald-800',
        };
    }

    if (name.includes('additive') || name.includes('screening') || name.includes('lexicon') || step === 4) {
        const isFlagged = rawStatus.includes('flag') && !rawStatus.startsWith('0 ');
        if (!isFlagged && ingredientMissing) {
            return {
                title: '4. Screening Additives & Ingredients',
                summary: 'Waiting for a photo of the ingredient list before additives can be screened.',
                status: 'Waiting',
                statusColor: 'bg-slate-200 text-slate-700',
            };
        }
        return {
            title: '4. Screening Additives & Ingredients',
            summary: isFlagged
                ? details
                : 'Screened ingredients against prohibited (Haram) and doubtful food additives.',
            status: isFlagged ? 'Flagged' : 'Clean',
            statusColor: isFlagged ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800',
        };
    }

    if (name.includes('classification') || name.includes('verdict') || step === 5) {
        const isGreen = rawStatus === 'green' || rawStatus.includes('halal');
        const isRed = rawStatus === 'red' || rawStatus.includes('haram') || rawStatus.includes('prohibit');
        const isNeutral = rawStatus === 'neutral' || rawStatus === 'unverified';
        return {
            title: '5. Final Screening Result',
            summary: 'Combined the logo check and ingredient screening to reach the final screening result.',
            status: isGreen ? 'No Prohibited' : isRed ? 'Prohibited' : isNeutral ? 'Unverified' : 'Doubtful',
            statusColor: isGreen
                ? 'bg-emerald-100 text-emerald-800'
                : isRed
                ? 'bg-red-100 text-red-800'
                : isNeutral
                ? 'bg-slate-200 text-slate-700'
                : 'bg-amber-100 text-amber-800',
        };
    }

    return {
        title: `${step}. ${stage?.name || 'Processing Step'}`,
        summary: details || 'Step completed successfully.',
        status: stage?.status || 'Done',
        statusColor: 'bg-slate-200 text-slate-700',
    };
};

export const ScanDetailModal = ({ scan, onClose }) => {
    const [copiedId, setCopiedId] = useState(false);
    const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);

    if (!scan) return null;

    const raw = getRawResult(scan);
    const hasLogo = hasRecognizedLogo(scan);
    const certLogoSrc = resolveReferenceLogoSrc(scan.detected_logo || raw?.logoBody);

    const handleCopy = async (text) => {
        if (!text) return;
        try {
            await navigator.clipboard.writeText(text);
            setCopiedId(true);
            setTimeout(() => setCopiedId(false), 2000);
        } catch {
            // Safe fallback
        }
    };

    const simplified = simplifyStatus(scan.verdict);
    const confPct = getConfidencePct(scan.confidence);
    const isCertScan = scan.mode === 'certificate';
    const isHalal = simplified === 'Halal' || simplified === 'Valid';
    const isDoubtful = simplified === 'Doubtful' || simplified === 'Suspicious';
    const isProhibited = simplified === 'Prohibited' || simplified === 'Haram' || simplified === 'Expired' || simplified === 'Invalid';
    const isUnverified = simplified === 'Unverified' || simplified === 'Neutral';

    let bannerBg = 'bg-slate-50 border-slate-200 text-slate-800';
    let bannerIcon = <AlertTriangle size={24} className="text-slate-500 shrink-0" />;
    let defaultBannerDesc = 'Scan completed with standard verification parameters.';

    if (isHalal) {
        bannerBg = 'bg-emerald-50/80 border-emerald-200 text-emerald-950';
        bannerIcon = <CheckCircle2 size={24} className="text-emerald-600 shrink-0" />;
        defaultBannerDesc = isCertScan
            ? 'Certificate matches the HalalVerify registry and is currently active.'
            : 'No prohibited or doubtful additives detected based on visible packaging text and seal.';
    } else if (isDoubtful) {
        bannerBg = 'bg-amber-50/80 border-amber-200 text-amber-950';
        bannerIcon = <AlertTriangle size={24} className="text-amber-600 shrink-0" />;
        defaultBannerDesc = 'Contains additives of doubtful origin. Further verification recommended.';
    } else if (isProhibited) {
        bannerBg = 'bg-rose-50/80 border-rose-200 text-rose-950';
        bannerIcon = <XCircle size={24} className="text-rose-600 shrink-0" />;
        defaultBannerDesc = isCertScan
            ? (simplified === 'Expired'
                ? 'This establishment certificate has expired.'
                : 'This certificate does not match an active HalalVerify registry record.')
            : 'Contains confirmed non-halal or prohibited ingredients.';
    } else if (isUnverified) {
        bannerBg = 'bg-slate-50 border-slate-200 text-slate-800';
        bannerIcon = <Info size={24} className="text-slate-500 shrink-0" />;
        defaultBannerDesc = isCertScan
            ? 'Could not match this certificate against the local registry.'
            : 'Scan was incomplete or unverified. Capture both the Halal logo and the full ingredient list.';
    }

    const flagged = getFlaggedItems(scan);

    // Use actual dynamic analysis summary from the scanner if available
    const activeSummary = (!hasLogo && flagged.length === 0 && isDoubtful)
        ? 'Ingredients appear clean, but no official Halal seal was detected on the packaging.'
        : (raw?.analysisSummary
            ? simplifyHalalText(raw.analysisSummary)
            : defaultBannerDesc);
    const recommendations = Array.isArray(raw?.recommendations) ? raw.recommendations : [];
    const capturedImages = Array.isArray(raw?.images) ? raw.images : [];
    const pipelineStages = Array.isArray(raw?.pipelineStages) ? raw.pipelineStages : [];
    const step3Stage = pipelineStages.find((s) => s?.step === 3);
    const ingredientMissing =
        raw?.ingredientStatus === 'MISSING_OR_UNREADABLE' ||
        String(step3Stage?.status || '').toLowerCase().includes('missing') ||
        String(step3Stage?.details || '').toLowerCase().includes('missing_or_unreadable');

    return (
        <Modal
            isOpen={!!scan}
            onClose={onClose}
            title="Advisory Scan Record"
            description={`Screening record for ${scan.image_name || 'scanned item'}`}
            size="lg"
            footer={
                <button
                    type="button"
                    onClick={onClose}
                    className="w-full sm:w-auto px-5 py-2.5 rounded-xl font-bold text-xs sm:text-sm bg-slate-900 text-white hover:bg-slate-800 transition cursor-pointer active:scale-95"
                >
                    Close
                </button>
            }
        >
            <div className="space-y-4 text-slate-800">
                {/* 1. Dynamic Verdict Hero Banner */}
                <div className={`rounded-2xl border p-3.5 sm:p-4 ${bannerBg}`}>
                    <div className="flex flex-col min-[375px]:flex-row items-start justify-between gap-2.5 sm:gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                            {bannerIcon}
                            <div className="min-w-0">
                                <h4 className="text-base sm:text-lg font-black uppercase tracking-tight">
                                    {isHalal && !isCertScan
                                        ? 'No Prohibited Additives Found'
                                        : `Result: ${simplified}`}
                                </h4>
                                <p className="text-xs text-slate-700 mt-1 leading-relaxed break-words">
                                    {activeSummary}
                                </p>
                            </div>
                        </div>
                        <div className="text-right shrink-0">
                            {hasLogo && confPct > 0 ? (
                                <>
                                    <span className="text-[10px] font-mono font-bold text-slate-500 uppercase block">
                                        Seal Match
                                    </span>
                                    <div className="text-base sm:text-lg font-black font-mono text-slate-900">
                                        {confPct.toFixed(0)}%
                                    </div>
                                </>
                            ) : (
                                <span className="inline-block text-[10px] font-semibold text-slate-600 bg-white/80 border border-slate-200 px-2 py-1 rounded-lg">
                                    Ingredient Screen
                                </span>
                            )}
                        </div>
                    </div>
                </div>

                {/* 2. Metadata Grid */}
                <div className="grid grid-cols-1 min-[375px]:grid-cols-2 gap-2.5 sm:gap-3 text-xs">
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                        <span className="font-semibold text-slate-400 block mb-1">Scan Mode</span>
                        <span className="font-bold text-slate-800 block truncate">
                            {scan.mode === 'label' ? 'Product Label' : 'Certificate Scan'}
                        </span>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                        <span className="font-semibold text-slate-400 block mb-1">Scan Timestamp</span>
                        <span className="font-semibold text-slate-800 block truncate">
                            {formatFullDate(scan.created_at)}
                        </span>
                    </div>
                </div>

                {/* 3. Detected Certifying Body Card */}
                {hasLogo ? (
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 flex items-center gap-3">
                        {certLogoSrc ? (
                            <div className="w-12 h-12 rounded-full overflow-hidden border border-slate-200 bg-white p-1 shadow-xs shrink-0 flex items-center justify-center">
                                <img
                                    src={certLogoSrc}
                                    alt={scan.detected_logo}
                                    className="w-full h-full object-contain"
                                />
                            </div>
                        ) : (
                            <div className="w-10 h-10 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                                <ShieldCheck size={20} />
                            </div>
                        )}
                        <div className="min-w-0 flex-1">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-0.5">
                                Recognized Halal Certifier
                            </span>
                            <p className="font-bold text-xs sm:text-sm text-slate-900 truncate">
                                {scan.detected_logo}
                            </p>
                            <div className="mt-0.5 flex items-center gap-1.5">
                                {raw?.isInvalidLogo ? (
                                    <span className="text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full">
                                        Unaccredited / Suspicious Seal (Flagged)
                                    </span>
                                ) : (
                                    <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                                        Accredited Certification Mark {confPct > 0 ? `· ${confPct.toFixed(0)}% Match` : ''}
                                    </span>
                                )}
                            </div>
                        </div>
                    </div>
                ) : (
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-slate-200 text-slate-500 flex items-center justify-center shrink-0">
                            <ScanSearch size={20} />
                        </div>
                        <div className="min-w-0 flex-1">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-0.5">
                                Halal Logo Seal
                            </span>
                            <p className="font-bold text-xs sm:text-sm text-slate-700 truncate">
                                No Halal Logo Detected
                            </p>
                            <div className="mt-0.5 flex items-center gap-1.5">
                                <span className="text-[10px] font-semibold text-slate-600 bg-slate-200/80 border border-slate-300 px-2 py-0.5 rounded-full">
                                    Ingredient-Only Screening
                                </span>
                            </div>
                        </div>
                    </div>
                )}

                {/* 4. Actionable Guidance / Recommendations (if returned by scanner) */}
                {recommendations.length > 0 && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-2">
                        <h4 className="text-xs font-bold text-slate-800">
                            Recommended Consumer Guidance
                        </h4>
                        <ul className="space-y-1.5 pl-1">
                            {recommendations.map((rec, i) => (
                                <li key={i} className="text-xs text-slate-600 flex items-start gap-2 leading-relaxed">
                                    <span className="text-emerald-500 font-bold shrink-0">•</span>
                                    <span>{rec}</span>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}

                {/* 5. Multi-Panel Photo Previews (if multi-angle scan) */}
                {capturedImages.length > 0 && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2">
                        <span className="text-xs font-bold text-slate-700 block">
                            Fused Packaging Captures ({capturedImages.length})
                        </span>
                        <div className="flex items-center gap-2 overflow-x-auto pb-1">
                            {capturedImages.map((imgSrc, idx) => (
                                <div key={idx} className="relative w-14 h-14 rounded-lg overflow-hidden border border-slate-300 bg-slate-900 shrink-0 shadow-xs">
                                    <img src={imgSrc} alt={`Capture Part ${idx + 1}`} className="w-full h-full object-cover" />
                                    <span className="absolute bottom-0 inset-x-0 bg-slate-950/80 text-[8px] text-center font-bold text-emerald-300 py-0.5">
                                        Part {idx + 1}
                                    </span>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* 6. Flagged Additives & Risks (Label scans only) */}
                {!isCertScan && (
                <div>
                    <div className="flex items-center justify-between mb-2">
                        <h4 className="text-xs sm:text-sm font-bold text-slate-800 flex items-center gap-1.5">
                            <AlertTriangle size={14} className="text-amber-500 shrink-0" />
                            Flagged Additives &amp; Risks ({flagged.length})
                        </h4>
                    </div>

                    {flagged.length === 0 ? (
                        isHalal ? (
                            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5 text-xs text-emerald-800 flex items-center gap-2">
                                <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
                                <span>No prohibited or doubtful food additives found in this scan (advisory check).</span>
                            </div>
                        ) : (
                            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-600 flex items-center gap-2">
                                <Info size={16} className="text-slate-400 shrink-0" />
                                <span>
                                    {ingredientMissing
                                        ? 'No ingredient list was captured in this scan yet.'
                                        : `No additive breakdown available for this ${simplified.toLowerCase()} scan.`}
                                </span>
                            </div>
                        )
                    ) : (
                        <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                            {flagged.map((f, i) => {
                                const isHaram = f.status?.toLowerCase() === 'haram' || f.status?.toLowerCase() === 'prohibited';
                                return (
                                    <div
                                        key={i}
                                        className={`rounded-xl border p-3 text-xs ${
                                            isHaram
                                                ? 'border-rose-200 bg-rose-50/60'
                                                : 'border-amber-200 bg-amber-50/60'
                                        }`}
                                    >
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="font-bold text-slate-900">
                                                {simplifyHalalText(f.ingredient || f.matched_text)}
                                            </span>
                                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider shrink-0 ${
                                                isHaram ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'
                                            }`}>
                                                {simplifyStatus(f.status || 'Doubtful')}
                                            </span>
                                        </div>
                                        {f.matched_text && (
                                            <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                                <span className="inline-flex items-center text-[10px] font-mono font-semibold px-2 py-0.5 rounded bg-white/80 border border-slate-200 text-slate-700">
                                                    Matched on label: &ldquo;{f.matched_text}&rdquo;
                                                </span>
                                                {f.match_type && (
                                                    <span className="text-[9px] uppercase tracking-wider font-semibold text-slate-500">
                                                        {f.match_type === 'e_number'
                                                            ? 'E-Number / INS'
                                                            : f.match_type === 'fuzzy_ocr'
                                                            ? 'OCR Match'
                                                            : 'Exact Text'}
                                                    </span>
                                                )}
                                            </div>
                                        )}
                                        {f.reason && (
                                            <p className="mt-1.5 text-[11px] text-slate-600 leading-relaxed">
                                                {simplifyHalalText(f.reason)}
                                            </p>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
                )}

                {/* Advisory Disclaimer */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 text-[11px] text-slate-600 leading-relaxed">
                    <strong className="text-slate-800">Advisory Screening Notice:</strong> Saved scan records reflect automated OCR and logo screening at the time of capture and do not constitute official Halal certification from an accredited certifying body.
                </div>

                {/* 7. Collapsible Scan Processing Details & Scanned Text */}
                <div className="border border-slate-200 rounded-xl overflow-hidden text-xs">
                    <button
                        type="button"
                        onClick={() => setShowTechnicalDetails((prev) => !prev)}
                        className="w-full flex items-center justify-between p-3 bg-slate-50/90 hover:bg-slate-100 text-xs font-bold text-slate-700 transition cursor-pointer select-none"
                    >
                        <span>How This Product Was Scanned</span>
                        <div className="flex items-center gap-1.5 text-[11px] text-slate-500 font-semibold">
                            <span>{showTechnicalDetails ? 'Hide' : 'View Details'}</span>
                            {showTechnicalDetails ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        </div>
                    </button>

                    {showTechnicalDetails && (
                        <div className="p-4 bg-white border-t border-slate-200 space-y-4 animate-in fade-in duration-150">
                            {/* Summary Metrics */}
                            <div className="grid grid-cols-2 gap-2 text-[11px]">
                                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
                                    <span className="text-slate-400 block font-medium">Processing Speed</span>
                                    <span className="font-bold text-slate-800 text-xs">
                                        {formatLatency(raw?.totalLatencyMs)}
                                    </span>
                                </div>
                                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
                                    <span className="text-slate-400 block font-medium">Text Recognition</span>
                                    <span className="font-bold text-slate-800 text-xs truncate block">
                                        {raw?.ocrEngine || 'Gemini Vision / RapidOCR'}
                                    </span>
                                </div>
                            </div>

                            {/* Easy-to-understand Scan Steps */}
                            {pipelineStages.length > 0 && (
                                <div className="space-y-2">
                                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                                        How This Product Was Checked
                                    </span>
                                    <div className="space-y-1.5">
                                        {pipelineStages.map((stage, idx) => {
                                            const friendly = formatFriendlyPipelineStage(stage, { ingredientMissing });
                                            return (
                                                <div
                                                    key={idx}
                                                    className="flex items-start justify-between gap-2.5 p-2.5 rounded-xl bg-slate-50/70 border border-slate-100 text-[11px]"
                                                >
                                                    <div className="min-w-0 flex-1 space-y-0.5">
                                                        <div className="font-bold text-slate-800 flex items-center gap-1.5">
                                                            <span>{friendly.title}</span>
                                                        </div>
                                                        <p className="text-[11px] text-slate-600 leading-snug">
                                                            {friendly.summary}
                                                        </p>
                                                    </div>
                                                    <div className="shrink-0 pt-0.5">
                                                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${friendly.statusColor}`}>
                                                            {friendly.status}
                                                        </span>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}


                        </div>
                    )}
                </div>

                {/* 9. Audit Identifier Footer */}
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
                    <span className="flex items-center gap-1">
                        Scan ID: <span className="font-mono text-slate-600">#{String(scan.id)}</span>
                    </span>
                    <button
                        type="button"
                        onClick={() => handleCopy(String(scan.id), 'id')}
                        className="text-slate-500 hover:text-slate-800 flex items-center gap-1 font-semibold cursor-pointer"
                    >
                        {copiedId ? (
                            <>
                                <Check size={11} className="text-emerald-600" />
                                <span className="text-emerald-600">Copied</span>
                            </>
                        ) : (
                            <>
                                <Copy size={11} />
                                <span>Copy ID</span>
                            </>
                        )}
                    </button>
                </div>
            </div>
        </Modal>
    );
};

export default ScanDetailModal;
