import { th } from '@/i18n/th';
import type { SpecTier } from '@/lib/fishOrderDraft';

// v64 — a sales order line's spec as chips: one per option, labelled with its
// group, with the detail typed for an "อื่นๆ (ระบุ)" option. Used by sales,
// production and logistics pages alike.

const TIERS = th.fish.cutOptionMaster.tiers;

export interface SpecChipRow {
  tier:   SpecTier;
  name:   string;
  detail: string | null;
}

export function SpecChips({ rows, className }: { rows: SpecChipRow[]; className?: string }) {
  if (rows.length === 0) return null;
  return (
    <div className={`flex flex-wrap gap-1.5 ${className ?? ''}`}>
      {rows.map((r, i) => (
        <span key={i} className="text-xs rounded-full px-2.5 py-0.5 border" style={{ borderColor: 'var(--border)', color: 'var(--text)' }}>
          <span style={{ color: 'var(--text-muted)' }}>{TIERS[r.tier]}:</span> {r.name}
          {r.detail && <span className="font-medium"> — {r.detail}</span>}
        </span>
      ))}
    </div>
  );
}
