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
                {/* Header with Background Accent */}
                <div
                    className={`relative p-5 sm:p-6 border-b border-slate-800 ${
                        isUnaccredited
                            ? 'bg-gradient-to-br from-red-950/60 via-slate-900 to-slate-900'
                            : isUnconfirmed
                            ? 'bg-gradient-to-br from-amber-950/55 via-slate-900 to-slate-900'
                            : 'bg-gradient-to-br from-emerald-950/60 via-slate-900 to-slate-900'
                    }`}
                >
                    {/* Close Button */}
                    <button
                        type="button"
                        onClick={onClose}
                        className="absolute top-4 right-4 p-2 rounded-full bg-slate-800/80 hover:bg-slate-750 text-slate-400 hover:text-white border border-slate-700/70 transition cursor-pointer"
                        aria-label="Close certifying body profile"
                    >
                        <X size={18} />
                    </button>

                    <div className="flex items-start gap-4 pr-10">
                        {/* Circular Seal Medallion */}
                        <div className="relative shrink-0">
                            <div
                                className={`w-18 h-18 sm:w-20 sm:h-20 rounded-full p-0.5 flex items-center justify-center shadow-lg ${
                                    isUnaccredited
                                        ? 'bg-gradient-to-b from-red-400 to-red-600 ring-4 ring-red-500/20'
                                        : isUnconfirmed
                                        ? 'bg-gradient-to-b from-amber-400 to-amber-600 ring-4 ring-amber-500/20'
                                        : 'bg-gradient-to-b from-emerald-400 to-emerald-600 ring-4 ring-emerald-500/20'
                                }`}
                            >
                                {profile.logoSrc ? (
                                    <div className="w-full h-full rounded-full overflow-hidden bg-white p-1 flex items-center justify-center">
                                        <img
                                            src={profile.logoSrc}
                                            alt={profile.name}
                                            className="w-full h-full object-contain"
                                        />
                                    </div>
                                ) : (
                                    <div className="w-full h-full rounded-full bg-slate-900 flex items-center justify-center">
                                        {isUnaccredited ? (
                                            <ShieldAlert size={36} className="text-red-400" />
                                        ) : isUnconfirmed ? (
                                            <AlertTriangle size={34} className="text-amber-400" />
                                        ) : (
                                            <ShieldCheck size={36} className="text-emerald-400" />
                                        )}
                                    </div>
                                )}
                            </div>
                            <div
                                className={`absolute -bottom-1 -right-1 w-6 h-6 rounded-full flex items-center justify-center border-2 border-slate-900 ${
                                    isUnaccredited
                                        ? 'bg-red-500 text-white'
                                        : isUnconfirmed
                                        ? 'bg-amber-500 text-slate-950'
                                        : 'bg-emerald-500 text-slate-950'
                                }`}
                            >
                                {isUnaccredited || isUnconfirmed ? (
                                    <AlertTriangle size={13} strokeWidth={2.5} />
                                ) : (
                                    <CheckCircle2 size={14} strokeWidth={3} />
                                )}
                            </div>
                        </div>

                        {/* Title & Metadata Badges */}
                        <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[10px] sm:text-xs font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-slate-300">
                                    {profile.flag} {profile.category}
                                </span>
                                <span
                                    className={`text-[10px] sm:text-xs font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full border ${
                                        isUnaccredited
                                            ? 'bg-red-950/80 border-red-500/50 text-red-300'
                                            : isUnconfirmed
                                            ? 'bg-amber-950/80 border-amber-500/50 text-amber-300'
                                            : 'bg-emerald-950/80 border-emerald-500/50 text-emerald-300'
                                    }`}
                                >
                                    {profile.statusBadge}
                                </span>
                            </div>

                            <h2
                                id="hcb-modal-title"
                                className="text-base sm:text-lg font-bold text-white leading-tight"
                            >
                                {profile.name}
                            </h2>

                            <div className="text-xs text-slate-400 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                                <span className="font-semibold text-slate-300">{profile.shortName}</span>
                                {profile.headquarters && (
                                    <span className="inline-flex items-center gap-1 text-slate-400">
                                        <MapPin size={11} className="text-slate-500 shrink-0" />
                                        <span>{profile.headquarters}</span>
                                    </span>
                                )}
                            </div>
                        </div>
                    </div>
                </div>

                {/* Scrollable Body Content */}
                <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 scrollbar-thin">
                    {/* Quick Action Button */}
                    {getSafeUrl(profile.website) && (
                        <a
                            href={getSafeUrl(profile.website)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={`w-full py-2.5 px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-2 shadow-lg active:scale-95 transition cursor-pointer ${
                                isUnaccredited || isUnconfirmed
                                    ? 'bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700'
                                    : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                            }`}
                        >
                            <Globe size={14} />
                            <span>
                                {isUnaccredited || isUnconfirmed
                                    ? 'Check Official NCMF Accredited Directory'
                                    : 'Visit Official Website'}
                            </span>
                            <ExternalLink size={12} className="opacity-80" />
                        </a>
                    )}

                    {/* Key Facts Summary Grid */}
                    <div className="grid grid-cols-3 gap-2 sm:gap-2.5">
                        <div className="p-2.5 sm:p-3 rounded-xl bg-slate-800/60 border border-slate-700/60 space-y-1">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                                <Award size={11} className="text-emerald-400 shrink-0" />
                                Status
                            </span>
                            <p className="text-xs font-semibold text-slate-100 leading-snug">
                                {profile.status === 'Foreign Official Authority' ? 'Foreign Authority' : profile.status}
                            </p>
                        </div>

                        <div className="p-2.5 sm:p-3 rounded-xl bg-slate-800/60 border border-slate-700/60 space-y-1">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                                <Calendar size={11} className="text-emerald-400 shrink-0" />
                                Established
                            </span>
                            <p className="text-xs font-semibold text-slate-100 leading-snug">
                                {profile.founded ? profile.founded.split('(')[0].trim() : 'N/A'}
                            </p>
                        </div>

                        <div className="p-2.5 sm:p-3 rounded-xl bg-slate-800/60 border border-slate-700/60 space-y-1">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                                <Globe size={11} className="text-emerald-400 shrink-0" />
                                Country
                            </span>
                            <p className="text-xs font-semibold text-slate-100 leading-snug truncate">
                                {profile.country}
                            </p>
                        </div>
                    </div>

                    {/* Authority Overview */}
                    <div className="p-4 rounded-2xl bg-slate-800/50 border border-slate-700/70 space-y-2">
                        <div className="flex items-center gap-2">
                            <BookOpen size={15} className="text-emerald-400" />
                            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
                                Institutional Background & Authority
                            </h3>
                        </div>
                        <p className="text-xs text-slate-300 leading-relaxed">
                            {profile.overview}
                        </p>
                    </div>

                    {/* Consumer Assurance Guarantee */}
                    <div
                        className={`p-4 rounded-2xl border space-y-2 ${
                            isUnaccredited
                                ? 'bg-red-950/30 border-red-500/30 text-red-200'
                                : isUnconfirmed
                                ? 'bg-amber-950/30 border-amber-500/35 text-amber-100'
                                : 'bg-emerald-950/30 border-emerald-500/30 text-emerald-200'
                        }`}
                    >
                        <div className="flex items-center gap-2">
                            {isUnaccredited ? (
                                <ShieldAlert size={15} className="text-red-400" />
                            ) : isUnconfirmed ? (
                                <AlertTriangle size={15} className="text-amber-400" />
                            ) : (
                                <ShieldCheck size={15} className="text-emerald-400" />
                            )}
                            <h3 className="text-xs font-bold uppercase tracking-wider text-white">
                                {isUnaccredited
                                    ? 'Consumer Risk Warning'
                                    : isUnconfirmed
                                    ? 'How to Verify This Seal'
                                    : 'About This Certifying Body (Reference Info)'}
                            </h3>
                        </div>
                        <p className="text-xs leading-relaxed opacity-95">
                            {profile.consumerAssurance}
                        </p>
                        {!isUnaccredited && !isUnconfirmed && (
                            <p className="text-[11px] opacity-80 border-t border-emerald-500/20 pt-2">
                                Note: Visual seal recognition only identifies a graphic mark and does not confirm active factory-batch certification with this certifying body.
                            </p>
                        )}
                    </div>

                    {/* Legal Mandate & Statutory Basis */}
                    {profile.legalMandate && (
                        <div className="space-y-2">
                            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                                <FileText size={13} className="text-emerald-400" />
                                Legal Mandate & Regulatory Recognition
                            </h3>
                            <div className="p-3.5 rounded-xl bg-slate-800/40 border border-slate-700/60 text-xs text-slate-300 leading-relaxed">
                                {profile.legalMandate}
                            </div>
                        </div>
                    )}

                    </div>

                {/* Footer */}
                <div className="p-4 bg-slate-950/60 border-t border-slate-800 flex items-center justify-between gap-3">
                    <span className="text-[11px] text-slate-400">
                        PNS 2067:2008 Standard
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
