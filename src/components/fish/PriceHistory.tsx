import { Loader2 } from 'lucide-react';
import { useLotPriceHistory } from '@/hooks/useFishPricing';
import { fmtBaht, fmtDateTime } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { PriceStatusBadge } from './FishUi';

// FR-2.5 — every request, approval, rejection and direct price of one lot,
// oldest first, with where each price came from. Cost roles only (RLS).

const P = th.fish.pricing;

export function PriceHistory({ lotId }: { lotId: string }) {
  const { data: rows = [], isLoading } = useLotPriceHistory(lotId);

  if (isLoading) {
    return <div className="flex justify-center py-6"><Loader2 size={18} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></div>;
  }
  if (rows.length === 0) {
    return <p className="text-sm py-4" style={{ color: 'var(--text-muted)' }}>{P.emptyHistory}</p>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
            {[P.requestedAt, P.source, P.costSnapshot, P.suggested, P.price, P.status, P.note].map((h, i) => (
              <th key={h} className={`px-3 py-2 text-xs font-semibold whitespace-nowrap ${i >= 2 && i <= 4 ? 'text-right' : 'text-left'}`} style={{ color: 'var(--text-muted)' }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
          {rows.map(r => (
            <tr key={r.id}>
              <td className="px-3 py-2 whitespace-nowrap" style={{ color: 'var(--text)' }}>{fmtDateTime(r.created_at)}</td>
              <td className="px-3 py-2 whitespace-nowrap" style={{ color: 'var(--text)' }}>
                {r.source === 'DIRECT' ? P.sourceDirect : P.sourceRequest}
                {r.rule?.name && <span className="block text-[11px]" style={{ color: 'var(--text-muted)' }}>{r.rule.name}</span>}
              </td>
              <td className="px-3 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtBaht(r.cost_per_kg_snapshot)}</td>
              <td className="px-3 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtBaht(r.suggested_price_per_kg)}</td>
              <td className="px-3 py-2 text-right tabular-nums font-medium" style={{ color: 'var(--text)' }}>{fmtBaht(r.approved_price_per_kg)}</td>
              <td className="px-3 py-2">
                <PriceStatusBadge status={r.status} />
                {r.decided_at && <span className="block text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>{fmtDateTime(r.decided_at)}</span>}
              </td>
              <td className="px-3 py-2" style={{ color: 'var(--text-muted)' }}>{r.reject_reason ?? r.decision_note ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
