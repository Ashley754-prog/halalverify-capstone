import { useEffect } from 'react';
import {
    ShieldCheck,
    ShieldAlert,
    ExternalLink,
    CheckCircle2,
    Award,
    FileText,
    Globe,
    MapPin,
    Calendar,
    X,
    BookOpen,
    AlertTriangle,
} from 'lucide-react';
import { getSafeUrl } from '../../utils/security';

export const CertifyingBodyDetailModal = ({ profile, onClose }) => {
    // Keyboard Escape listener and body scroll lock
    useEffect(() => {
        if (!profile) return;

        const handleKeyDown = (e) => {
            if (e.key === 'Escape') {
                onClose();
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        const originalOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';

        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            document.body.style.overflow = originalOverflow;
        };
    }, [profile, onClose]);

    if (!profile) return null;

    const isUnaccredited = profile.code === 'UNACCREDITED' || profile.status === 'Unaccredited';
    const isUnconfirmed =
        !isUnaccredited &&
        (profile.code === 'UNCONFIRMED_SEAL' || profile.code === 'RECOGNIZED_SEAL' || profile.status === 'Certifier Unclear');
    const isAdvisoryOnly = isUnaccredited || isUnconfirmed;
    const accentIconClass = isUnaccredited
        ? 'text-red-400'
        : isUnconfirmed
        ? 'text-amber-400'
        : 'text-emerald-400';

    return (
        <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/80 animate-in fade-in duration-200"
            onClick={onClose}
            role="dialog"
            aria-modal="true"
            aria-labelledby="hcb-modal-title"
        >
            <div
                className="relative w-full max-w-2xl max-h-[90vh] bg-slate-900 border border-slate-700/80 rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col text-slate-100 overflow-hidden animate-in slide-in-from-bottom duration-300"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div
                    className={`relative p-5 sm:p-6 border-b border-slate-800 ${
                        isUnaccredited
                            ? 'bg-red-950/25'
                            : isUnconfirmed
                            ? 'bg-amber-950/25'
                            : 'bg-emerald-950/25'
                    }`}
                >
                    {/* Close Button */}
                    <button
                        type="button"
                        onClick={onClose}
                        className="absolute top-4 right-4 p-2 rounded-full bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-white border border-slate-700/70 transition cursor-pointer"
                        aria-label="Close certifying body profile"
                    >
                        <X size={18} />
                    </button>

                    <div className="flex items-center gap-3.5 pr-10">
                        {/* Seal Medallion or Clean Status Icon */}
                        <div className="relative shrink-0">
                            <div
                                className={`w-14 h-14 sm:w-16 sm:h-16 rounded-2xl flex items-center justify-center border ${
                                    isUnaccredited
                                        ? 'bg-red-950/60 border-red-500/35'
                                        : isUnconfirmed
                                        ? 'bg-amber-950/60 border-amber-500/35'
                                        : profile.logoSrc
                                        ? 'bg-white border-emerald-500/40 p-1.5 rounded-full'
                                        : 'bg-emerald-950/60 border-emerald-500/35'
                                }`}
                            >
                                {profile.logoSrc && !isAdvisoryOnly ? (
                                    <img
                                        src={profile.logoSrc}
                                        alt={profile.name}
                                        className="w-full h-full object-contain"
                                    />
                                ) : isUnaccredited ? (
                                    <ShieldAlert size={28} className="text-red-400" />
                                ) : isUnconfirmed ? (
                                    <AlertTriangle size={26} className="text-amber-400" />
                                ) : (
                                    <ShieldCheck size={28} className="text-emerald-400" />
                                )}
                            </div>
                            {!isAdvisoryOnly && (
                                <div className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full flex items-center justify-center border-2 border-slate-900 bg-emerald-500 text-slate-950">
                                    <CheckCircle2 size={12} strokeWidth={3} />
                                </div>
                            )}
                        </div>

                        {/* Title & Single Clean Status Badge */}
                        <div className="min-w-0 flex-1 space-y-1">
                            {profile.statusBadge && (
                                <span
                                    className={`inline-block text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-md border ${
                                        isUnaccredited
                                            ? 'bg-red-950/70 border-red-500/40 text-red-300'
                                            : isUnconfirmed
                                            ? 'bg-amber-950/70 border-amber-500/40 text-amber-300'
                                            : 'bg-emerald-950/70 border-emerald-500/40 text-emerald-300'
                                    }`}
                                >
                                    {profile.statusBadge}
                                </span>
                            )}

                            <h2
                                id="hcb-modal-title"
                                className="text-base sm:text-lg font-bold text-white leading-snug"
                            >
                                {profile.name}
                            </h2>

                            {(profile.shortName || profile.headquarters) && (
                                <div className="text-xs text-slate-400 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                                    {profile.shortName && (
                                        <span className="font-medium text-slate-300">{profile.shortName}</span>
                                    )}
                                    {profile.headquarters && (
                                        <span className="inline-flex items-center gap-1 text-slate-400">
                                            <MapPin size={11} className="text-slate-500 shrink-0" />
                                            <span>{profile.headquarters}</span>
                                        </span>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                </div>

                {/* Scrollable Body Content */}
                <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4 scrollbar-thin">
                    {/* Key Facts Summary Grid (Only for actual certifying bodies with real metadata) */}
                    {!isAdvisoryOnly && (
                        <div className="grid grid-cols-3 gap-2 sm:gap-2.5">
                            <div className="p-2.5 sm:p-3 rounded-xl bg-slate-800/60 border border-slate-700/60 space-y-1">
                                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                                    <Award size={11} className="text-emerald-400 shrink-0" />
                                    Status
                                </span>
                                <p className="text-xs font-semibold text-slate-100 leading-snug">
                                    {profile.status === 'Foreign Official Authority' ? 'Foreign Authority' : profile.status}
                                </p>
                            </div>

                            <div className="p-2.5 sm:p-3 rounded-xl bg-slate-800/60 border border-slate-700/60 space-y-1">
                                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                                    <Calendar size={11} className="text-emerald-400 shrink-0" />
                                    Established
                                </span>
                                <p className="text-xs font-semibold text-slate-100 leading-snug">
                                    {profile.founded ? profile.founded.split('(')[0].trim() : 'N/A'}
                                </p>
                            </div>

                            <div className="p-2.5 sm:p-3 rounded-xl bg-slate-800/60 border border-slate-700/60 space-y-1">
                                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                                    <Globe size={11} className="text-emerald-400 shrink-0" />
                                    Country
                                </span>
                                <p className="text-xs font-semibold text-slate-100 leading-snug truncate">
                                    {profile.country}
                                </p>
                            </div>
                        </div>
                    )}

                    {/* Overview / What This Means */}
                    <div className="p-4 rounded-xl bg-slate-800/50 border border-slate-700/70 space-y-1.5">
                        <div className="flex items-center gap-2">
                            <BookOpen size={14} className={accentIconClass} />
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                                {isUnaccredited
                                    ? 'What This Means'
                                    : isUnconfirmed
                                    ? 'Why It Was Not Matched'
                                    : 'Overview'}
                            </h3>
                        </div>
                        <p className="text-xs text-slate-300 leading-relaxed">
                            {profile.overview}
                        </p>
                    </div>

                    {/* Consumer Guidance / Assurance */}
                    <div
                        className={`p-4 rounded-xl border space-y-1.5 ${
                            isUnaccredited
                                ? 'bg-red-950/25 border-red-500/30 text-red-100'
                                : isUnconfirmed
                                ? 'bg-amber-950/25 border-amber-500/30 text-amber-100'
                                : 'bg-emerald-950/25 border-emerald-500/30 text-emerald-100'
                        }`}
                    >
                        <div className="flex items-center gap-2">
                            {isUnaccredited ? (
                                <ShieldAlert size={14} className="text-red-400" />
                            ) : isUnconfirmed ? (
                                <AlertTriangle size={14} className="text-amber-400" />
                            ) : (
                                <ShieldCheck size={14} className="text-emerald-400" />
                            )}
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
                                {isUnaccredited
                                    ? 'Recommended Action'
                                    : isUnconfirmed
                                    ? 'How to Verify This Seal'
                                    : 'About This Certifying Body'}
                            </h3>
                        </div>
                        <p className="text-xs leading-relaxed opacity-90">
                            {profile.consumerAssurance}
                        </p>
                        {!isAdvisoryOnly && (
                            <p className="text-[11px] opacity-75 border-t border-emerald-500/20 pt-2">
                                Visual seal recognition identifies the printed graphic mark and does not confirm active factory-batch certification.
                            </p>
                        )}
                    </div>

                    {/* Legal Basis */}
                    {profile.legalMandate && (
                        <div className="p-4 rounded-xl bg-slate-800/40 border border-slate-700/60 space-y-1.5">
                            <div className="flex items-center gap-2">
                                <FileText size={14} className={accentIconClass} />
                                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                                    Regulatory Reference
                                </h3>
                            </div>
                            <p className="text-xs text-slate-300 leading-relaxed">
                                {profile.legalMandate}
                            </p>
                        </div>
                    )}

                    {/* Directory / Website Link */}
                    {getSafeUrl(profile.website) && (
                        <a
                            href={getSafeUrl(profile.website)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={`w-full py-2.5 px-4 rounded-xl font-semibold text-xs flex items-center justify-center gap-2 active:scale-95 transition cursor-pointer ${
                                isAdvisoryOnly
                                    ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
                                    : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm'
                            }`}
                        >
                            <Globe size={14} />
                            <span>
                                {isAdvisoryOnly
                                    ? 'Check Official NCMF Directory'
                                    : 'Visit Official Website'}
                            </span>
                            <ExternalLink size={12} className="opacity-75" />
                        </a>
                    )}
                </div>

                {/* Footer */}
                <div className="p-4 bg-slate-950/60 border-t border-slate-800 flex items-center justify-between gap-3">
                    <span className="text-[11px] text-slate-400">
                        RA 10817 &middot; OIC/SMIIC 1:2019
                    </span>
                    <button
                        type="button"
                        onClick={onClose}
                        className="py-2 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs transition cursor-pointer"
                    >
                        Close
                    </button>
                </div>
            </div>
        </div>
    );
};

export default CertifyingBodyDetailModal;
