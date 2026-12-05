const COLOR_THEMES = {
  emerald: {
    iconActive: 'bg-emerald-600 text-white',
    activeBorder: 'border-emerald-600 bg-emerald-50/70 ring-1 ring-emerald-500/20 shadow-xs',
    dot: 'border-emerald-600 bg-emerald-600',
    focus: 'focus-visible:outline-emerald-600',
  },
  sky: {
    iconActive: 'bg-sky-600 text-white',
    activeBorder: 'border-sky-600 bg-sky-50/70 ring-1 ring-sky-500/20 shadow-xs',
    dot: 'border-sky-600 bg-sky-600',
    focus: 'focus-visible:outline-sky-600',
  },
  indigo: {
    iconActive: 'bg-indigo-600 text-white',
    activeBorder: 'border-indigo-600 bg-indigo-50/70 ring-1 ring-indigo-500/20 shadow-xs',
    dot: 'border-indigo-600 bg-indigo-600',
    focus: 'focus-visible:outline-indigo-600',
  },
};

/**
 * Shared accessible radio option card used in both Establishment and Product contribution forms.
 */
export default function TierOptionCard({
  label,
  description,
  icon: Icon,
  selected,
  color = 'emerald',
  onSelect,
}) {
  const theme = COLOR_THEMES[color] || COLOR_THEMES.emerald;

  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={`w-full p-3 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-3 focus-visible:outline-2 focus-visible:outline-offset-2 ${theme.focus} ${
        selected
          ? theme.activeBorder
          : 'border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300'
      }`}
    >
      <div className="flex items-center gap-3 min-w-0">
        <div
          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
            selected ? theme.iconActive : 'bg-slate-100 text-slate-500'
          }`}
        >
          <Icon size={16} />
        </div>
        <div className="min-w-0">
          <span className="block font-bold text-xs sm:text-[13px] text-slate-900 leading-tight">
            {label}
          </span>
          <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{description}</p>
        </div>
      </div>
      <div
        className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${
          selected ? theme.dot : 'border-slate-300 bg-white'
        }`}
        aria-hidden="true"
      >
        {selected && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
      </div>
    </button>
  );
}
