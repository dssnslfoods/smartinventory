import { cn } from '@/utils/format';
import { ink } from './manualStyles';

// Pieces shared by the SmartFishFlow and Smart Inventory manuals.

/** **x** becomes bold. */
export function Rich({ text }: { text: string }) {
  return <>{text.split('**').map((s, i) => (i % 2 ? <strong key={i} className="font-semibold" style={ink}>{s}</strong> : s))}</>;
}

export function StepNo({ n, accent }: { n: number; accent: string }) {
  return <span className="w-8 h-8 rounded-full text-sm font-bold text-white flex items-center justify-center shrink-0" style={{ backgroundColor: accent }}>{n}</span>;
}

export function ManualTabs<T extends string>({ tabs, value, onChange, label, accent }: {
  tabs: Record<T, string>; value: T; onChange: (t: T) => void; label: string; accent: string;
}) {
  return (
    <nav className="flex flex-wrap gap-1.5" aria-label={label}>
      {(Object.keys(tabs) as T[]).map(t => (
        <button key={t} onClick={() => onChange(t)} aria-pressed={value === t}
          className={cn('px-3.5 py-2 rounded-lg text-sm border', value === t ? 'text-white font-medium' : 'hover:bg-[var(--bg-card)]')}
          style={value === t ? { backgroundColor: accent, borderColor: accent } : { borderColor: 'var(--border)', color: 'var(--text)' }}>
          {tabs[t]}
        </button>
      ))}
    </nav>
  );
}
