import { useEffect, useId } from 'react';
import { X } from 'lucide-react';

const SIZE_CLASSES = {
    sm: 'max-w-sm',
    md: 'max-w-md',
    lg: 'max-w-2xl',
    contribution: 'max-w-xl',
    xl: 'max-w-4xl',
    '2xl': 'max-w-5xl',
    '3xl': 'max-w-6xl',
    '4xl': 'max-w-7xl',
    full: 'max-w-[95vw]',
};

export default function Modal({
    isOpen,
    title,
    description,
    onClose,
    children,
    footer,
    size = 'md',
    maxHeightClass = 'max-h-[90dvh]',
    compactOnMobile = false,
    scrollContent = true,
    floatingClose = false,
}) {
    const titleId = useId();

    useEffect(() => {
        if (!isOpen) return;

        const handleKeyDown = (event) => {
            if (event.key === 'Escape') onClose?.();
        };

        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [isOpen, onClose]);

    if (!isOpen) return null;

    const sizeClass = SIZE_CLASSES[size] || 'max-w-md';
    const hasHeader = Boolean(title || description);
    const bodyTopMargin = hasHeader ? 'mt-2.5 sm:mt-4' : floatingClose ? 'mt-0' : 'mt-1';

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={title ? titleId : undefined}
            className={`fixed inset-0 z-[10001] flex items-center justify-center bg-slate-950/65 ${compactOnMobile ? 'p-4 sm:p-4 md:p-6' : 'p-3 sm:p-4 md:p-6'} overflow-clip overscroll-contain`}
        >
            <div className={`relative w-full ${sizeClass} ${maxHeightClass} flex flex-col rounded-2xl border border-slate-200 bg-white text-slate-900 [color-scheme:light] ${compactOnMobile ? 'p-3 sm:p-6' : 'p-4 sm:p-6'} shadow-xl`}>
                {hasHeader ? (
                    <div className="flex items-start justify-between gap-3 sm:gap-4 shrink-0 pb-2.5 sm:pb-3 border-b border-slate-100">
                        <div className="min-w-0 flex-1">
                            {title && (
                                typeof title === 'string' ? (
                                    <h3 id={titleId} className="text-base sm:text-lg font-bold text-slate-900">{title}</h3>
                                ) : (
                                    <div id={titleId}>{title}</div>
                                )
                            )}
                            {description && (
                                typeof description === 'string' ? (
                                    <p className="mt-1 text-xs sm:text-sm text-slate-500">{description}</p>
                                ) : (
                                    description
                                )
                            )}
                        </div>
                        {onClose && (
                            <button
                                type="button"
                                onClick={onClose}
                                className="w-10 h-10 -mr-1.5 -mt-1 rounded-full flex items-center justify-center text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 shrink-0 cursor-pointer"
                                aria-label="Close modal"
                            >
                                <X size={18} />
                            </button>
                        )}
                    </div>
                ) : onClose && floatingClose ? (
                    <button
                        type="button"
                        onClick={onClose}
                        className="absolute top-3 right-3 z-10 w-9 h-9 rounded-full flex items-center justify-center text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                        aria-label="Close modal"
                    >
                        <X size={18} />
                    </button>
                ) : onClose ? (
                    <div className="flex justify-end shrink-0 -mb-2">
                        <button
                            type="button"
                            onClick={onClose}
                            className="rounded-full p-1.5 sm:p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                            aria-label="Close modal"
                        >
                            <X size={18} />
                        </button>
                    </div>
                ) : null}

                {scrollContent ? (
                    <div className={`${bodyTopMargin} overflow-y-auto overscroll-contain flex-1 pr-1 sm:pr-2`}>{children}</div>
                ) : (
                    <div className={`${bodyTopMargin} flex flex-col flex-1 min-h-0 overflow-clip`}>{children}</div>
                )}

                {footer && (
                    <div className="mt-3 sm:mt-4 pt-2.5 sm:pt-3 border-t border-slate-100 flex flex-row justify-between sm:flex-row sm:justify-end items-center gap-2 sm:gap-3 shrink-0">
                        {footer}
                    </div>
                )}
            </div>
        </div>
    );
}