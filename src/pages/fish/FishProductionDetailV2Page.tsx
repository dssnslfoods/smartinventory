import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ArrowLeft, Loader2, Printer, Tag } from 'lucide-react';
import { useProductionOrderV2, usePieceWeights, usePoSpecRows, type ProductionOrderRowV2 } from '@/hooks/useFishProductionV2';
import { REQUIRED_TIERS, SPEC_TIERS } from '@/lib/fishOrderDraft';
import { useFishRole } from '@/hooks/useFishQuery';
import { fmtDate, fmtKg } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { PrimaryButton, ProdStatusBadge, SecondaryButton } from '@/components/fish/FishUi';
import { BoxLabels } from '@/components/fish/BoxLabels';
import { PrintMark } from '@/components/fish/PrintMark';
import { WeighSheet } from '@/components/fish/WeighSheet';

// Flow v2, FR2-5.7 (v76) — one production order: its spec, and its weigh
// sheet. Printing the sheet takes the pieces out of the pool and closes the
// order; the weights are written on paper. Pieces weighed in the system before
// that are still listed, read only. No price on this page.

const P = th.fish.productionV2;
const TIERS = th.fish.cutOptionMaster.tiers;

export function FishProductionDetailV2Page() {
  const { id } = useParams<{ id: string }>();
  // Back to the list as it was left: its view and its filter.
  const from = (useLocation().state as { list?: { search?: string; filter?: unknown } } | null)?.list;
  const backTo = { to: { pathname: '/fish/production', search: from?.search ?? '' }, state: from?.filter };
  const role = useFishRole();
  const { data: po, isLoading } = useProductionOrderV2(id);
  const { data: weights = [] } = usePieceWeights(id);
  const { data: specRows = [] } = usePoSpecRows(id ? [id] : []);
  const [sheet, setSheet] = useState<ProductionOrderRowV2[] | null>(null);
  const [labels, setLabels] = useState<ProductionOrderRowV2[] | null>(null);

  if (isLoading) {
    return <div className="flex items-center justify-center py-24"><Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></div>;
  }
  if (!po) {
    return (
      <div>
        <Link {...backTo} className="inline-flex items-center gap-1 rounded text-sm mb-3 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fish-ring)]" style={{ color: 'var(--text-muted)' }}><ArrowLeft size={14} /> {P.back}</Link>
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{P.notFound}</p>
      </div>
    );
  }

  const acts = role === 'production' || role === 'admin';

  return (
    <div className="max-w-4xl space-y-5">
      <Link {...backTo} className="inline-flex items-center gap-1 text-sm hover:underline" style={{ color: 'var(--text-muted)' }}>
        <ArrowLeft size={14} /> {P.back}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-bold font-mono leading-snug" style={{ color: 'var(--text)' }}>{po.po_no}</h1>
            <ProdStatusBadge status={po.status} />
          </div>
          <p className="text-sm mt-1" style={{ color: 'var(--text)' }}>
            {po.customer_name} · {po.site_name} · {P.deliveryDate} {fmtDate(po.delivery_date)}
          </p>
          <p className="text-xs mt-0.5 font-mono" style={{ color: 'var(--text-muted)' }}>{P.soNo} {po.so_no}</p>
          <PrintMark order={po} className="mt-1.5" />
        </div>
        {acts && po.status !== 'CANCELLED' && (
          <div className="flex flex-wrap gap-2">
            <SecondaryButton onClick={() => setLabels([po])}><Tag size={15} />{th.fish.boxLabel.open}</SecondaryButton>
            <PrimaryButton onClick={() => setSheet([po])}><Printer size={15} />{po.printed_at ? P.reprint : P.print}</PrimaryButton>
          </div>
        )}
      </div>

      <section className="rounded-xl border p-5 grid sm:grid-cols-2 gap-4" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }} aria-label={P.spec}>
        <div>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{P.group}</p>
          <p className="font-medium" style={{ color: 'var(--text)' }}><span className="font-mono">{po.lot_no}</span> · {po.species} {po.weight_class}</p>
          <p className="text-sm" style={{ color: 'var(--text)' }}>{P.pcs} {po.pcs}</p>
        </div>
        <dl className="grid grid-cols-2 gap-2 text-sm">
          {SPEC_TIERS.map(t => {
            const rows = specRows.filter(r => r.tier === t);
            if (rows.length === 0 && !REQUIRED_TIERS.includes(t)) return null;
            return (
              <SpecRow key={t} label={TIERS[t]}
                value={rows.length ? rows.map(r => (r.detail ? `${r.name} — ${r.detail}` : r.name)).join(', ') : null} />
            );
          })}
        </dl>
      </section>

      {weights.length > 0 && (
        <section className="rounded-xl border" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }} aria-label={P.weighTitle}>
          <div className="px-5 py-3.5">
            <h2 className="font-semibold" style={{ color: 'var(--text)' }}>{P.weighTitle}</h2>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{P.weighedSum(po.weighed_pcs, fmtKg(po.weighed_kg))} / {po.pcs}</p>
          </div>
          <table className="w-full text-sm border-t" style={{ borderColor: 'var(--border)' }}>
            <thead>
              <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                <th className="px-5 py-2 text-left text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{P.seq}</th>
                <th className="px-5 py-2 text-right text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{P.weightKg}</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
              {weights.map(w => (
                <tr key={w.id}>
                  <td className="px-5 py-2 tabular-nums" style={{ color: 'var(--text)' }}>{w.seq}</td>
                  <td className="px-5 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtKg(w.weight_kg)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {labels && <BoxLabels orders={labels} onClose={() => setLabels(null)} />}
      {sheet && <WeighSheet orders={sheet} onClose={() => setSheet(null)} />}
    </div>
  );
}

function SpecRow({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <dt className="text-xs" style={{ color: 'var(--text-muted)' }}>{label}</dt>
      <dd style={{ color: 'var(--text)' }}>{value ?? P.none}</dd>
    </div>
  );
}

export default FishProductionDetailV2Page;
