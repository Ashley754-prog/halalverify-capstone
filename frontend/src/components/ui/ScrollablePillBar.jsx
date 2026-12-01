import { useRef, useState, useEffect, useCallback } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

/**
 * Horizontal pill/chip bar with desktop left/right scroll arrows,
 * subtle edge fades, and mouse-wheel horizontal scrolling.
 * Mobile keeps native touch swipe without arrow clutter.
 */
const FADE_CLASSES = {
    white: {
        left: 'bg-gradient-to-r from-white via-white/95 to-transparent',
        right: 'bg-gradient-to-l from-white via-white/95 to-transparent',
    },
    slate: {
        left: 'bg-gradient-to-r from-slate-50 via-slate-50/95 to-transparent',
        right: 'bg-gradient-to-l from-slate-50 via-slate-50/95 to-transparent',
    },
};

export default function ScrollablePillBar({
    children,
    fadeTone = 'white',
    ariaLabel = 'Filter options',
    className = '',
    contentClassName = '',
}) {
    const fade = FADE_CLASSES[fadeTone] || FADE_CLASSES.white;
    const scrollRef = useRef(null);
    const [canScrollLeft, setCanScrollLeft] = useState(false);
    const [canScrollRight, setCanScrollRight] = useState(false);

    const updateScrollState = useCallback(() => {
        const el = scrollRef.current;
        if (!el) return;
        const maxScroll = el.scrollWidth - el.clientWidth;
        setCanScrollLeft(el.scrollLeft > 2);
        setCanScrollRight(maxScroll - el.scrollLeft > 2);
    }, []);

    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return undefined;

        updateScrollState();

        const handleScroll = () => updateScrollState();
        const handleWheel = (e) => {
            if (el.scrollWidth <= el.clientWidth + 2) return;
            // Convert vertical mouse wheel to horizontal scroll; keep native horizontal trackpad swipes untouched
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                e.preventDefault();
                el.scrollLeft += e.deltaY;
            }
        };

        el.addEventListener('scroll', handleScroll, { passive: true });
        el.addEventListener('wheel', handleWheel, { passive: false });

        let observer;
        if (typeof ResizeObserver !== 'undefined') {
            observer = new ResizeObserver(() => updateScrollState());
            observer.observe(el);
        }
        window.addEventListener('resize', updateScrollState);

        return () => {
            el.removeEventListener('scroll', handleScroll);
            el.removeEventListener('wheel', handleWheel);
            observer?.disconnect();
            window.removeEventListener('resize', updateScrollState);
        };
    }, [updateScrollState, children]);

    const scrollByStep = (direction) => {
        const el = scrollRef.current;
        if (!el) return;
        const step = Math.max(220, Math.round(el.clientWidth * 0.65));
        el.scrollBy({ left: direction * step, behavior: 'smooth' });
    };

    return (
        <div className={`relative ${className}`}>
            {/* Left fade + arrow (desktop only when scrolled) */}
            {canScrollLeft && (
                <div
                    className={`pointer-events-none absolute inset-y-0 left-0 z-10 flex items-center pl-0.5 pr-6 ${fade.left}`}
                >
                    <button
                        type="button"
                        onClick={() => scrollByStep(-1)}
                        aria-label={`Scroll ${ariaLabel} left`}
                        className="pointer-events-auto hidden sm:inline-flex items-center justify-center w-7 h-7 rounded-full bg-white border border-slate-200/90 text-slate-600 shadow-xs hover:text-slate-900 hover:border-slate-300 hover:bg-slate-50 transition cursor-pointer"
                    >
                        <ChevronLeft size={15} />
                    </button>
                </div>
            )}

            <div
                ref={scrollRef}
                role="region"
                aria-label={ariaLabel}
                tabIndex={0}
                className={`flex flex-nowrap items-center gap-1.5 overflow-x-auto overscroll-x-contain touch-pan-x scroll-smooth no-scrollbar py-0.5 select-none focus:outline-none ${contentClassName}`}
            >
                {children}
            </div>

            {/* Right fade + arrow (desktop only when more items exist) */}
            {canScrollRight && (
                <div
                    className={`pointer-events-none absolute inset-y-0 right-0 z-10 flex items-center pr-0.5 pl-6 ${fade.right}`}
                >
                    <button
                        type="button"
                        onClick={() => scrollByStep(1)}
                        aria-label={`Scroll ${ariaLabel} right`}
                        className="pointer-events-auto hidden sm:inline-flex items-center justify-center w-7 h-7 rounded-full bg-white border border-slate-200/90 text-slate-600 shadow-xs hover:text-slate-900 hover:border-slate-300 hover:bg-slate-50 transition cursor-pointer"
                    >
                        <ChevronRight size={15} />
                    </button>
                </div>
            )}
        </div>
    );
}
