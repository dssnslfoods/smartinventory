import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Factory, Printer, Tag } from 'lucide-react';
import { useFishRole } from '@/hooks/useFishQuery';
import type { ProductionOrderRowV2 } from '@/hooks/useFishProductionV2';
import { fmtBaht, fmtDate, todayBangkok } from '@/lib/fishFormat';
import { isOpenOrder, summariseByDate, toPrint } from '@/lib/productionSummary';
import { th } from '@/i18n/th';
import { cn } from '@/utils/format';
import { EmptyState, FormError, PrimaryButton, ProdStatusBadge, SecondaryButton } from '@/components/fish/FishUi';
import { BoxLabels } from '@/components/fish/BoxLabels';
import { PrintMark } from '@/components/fish/PrintMark';
import { WeighSheet } from '@/components/fish/WeighSheet';
import { focusRing } from '@/components/fish/fishUiShared';

// v70 (FR2-5.6) — the orders by delivery date, then Tier 1 and Tier 2, with
// the selling price the owner opened to production (never a cost). v76: the
// orders ticked go onto one weigh sheet; printing it closes them.

const P = th.fish.productionV2;
const S = th.fish.productionSummary;
const MAX = 200;                       // fn2_print_weigh_sheets' own limit
const text = { color: 'var(--text)' } as const;
const muted = { color: 'var(--text-muted)' } as const;
const box = cn('h-5 w-5 cursor-pointer accent-[var(--fish-accent)] disabled:cursor-not-allowed disabled:opacity-40', focusRing);

/** The orders the page's filter lets through, with their selling prices. */
export function ProductionSummary({ orders, prices, priceFailed, linkState, onClearFilters }: {
  orders: ProductionOrderRowV2[];
  prices: ReadonlyMap<string, number> | undefined;
  priceFailed: string | null;
  linkState: unknown;
  onClearFilters?: () => void;
}) {
  const role = useFishRole();
  const canPrint = role === 'production' || role === 'admin';
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  // The orders on the open sheet, kept as they were: printing changes the list.
  const [sheet, setSheet] = useState<ProductionOrderRowV2[] | null>(null);
  const [labels, setLabels] = useState<ProductionOrderRowV2[] | null>(null);
  const today = todayBangkok();

  const dates = useMemo(() => summariseByDate(orders), [orders]);
  const rows = useMemo(() => dates.flatMap(d => d.cuts.flatMap(c => c.rows)), [dates]);
  // Running number in the order shown, across the dates.
  const no = useMemo(() => new Map(rows.map((r, i) => [r.po_id, i + 1])), [rows]);
  // Only what is on screen counts. A printed order may be ticked to reprint it.
  const chosen = rows.filter(r => ticked.has(r.po_id) && r.status !== 'CANCELLED');

  const tick = (ids: string[], on: boolean) => setTicked(prev => {
    const next = new Set(prev);
    for (const id of ids) if (on) next.add(id); else next.delete(id);
    return next;
  });

  const cols = canPrint ? 12 : 11;
  return (
    <div className="space-y-3">
      {canPrint && (
        <div className="flex flex-wrap items-center justify-end gap-3">
          <p className="text-sm tabular-nums" style={muted} aria-live="polite">
            {chosen.length > 0 ? S.chosen(chosen.length, chosen.reduce((n, r) => n + r.pcs, 0)) : S.chooseHint}
          </p>
          <SecondaryButton onClick={() => setLabels(chosen)} disabled={chosen.length === 0 || chosen.length > MAX}>
            <Tag size={15} />{th.fish.boxLabel.open}
          </SecondaryButton>
          <PrimaryButton onClick={() => setSheet(chosen)} disabled={chosen.length === 0 || chosen.length > MAX}>
            <Printer size={15} />{S.print}
          </PrimaryButton>
        </div>
      )}
      {chosen.length > MAX && <FormError>{S.tooMany(MAX)}</FormError>}
      {priceFailed && <FormError>{priceFailed}</FormError>}

      <div className="overflow-hidden rounded-xl border" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        {rows.length === 0 ? (
          onClearFilters ? <EmptyState variant="noMatch" onClearFilters={onClearFilters} /> : <EmptyState icon={Factory} title={P.empty} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1080px] text-sm" aria-label={S.title}>
              <thead>
                <tr className="text-left text-xs" style={{ backgroundColor: 'var(--bg-alt)', color: 'var(--text-muted)' }}>
                  <th className="w-14 px-3 py-2.5 text-right font-medium whitespace-nowrap">{S.no}</th>
                  {canPrint && <th className="w-11 px-3 py-2.5"><span className="sr-only">{S.choose}</span></th>}
                  <th className="px-3 py-2.5 font-medium">{P.deliveryDate}</th>
                  <th className="px-3 py-2.5 font-medium">{P.tier1}</th>
                  <th className="px-3 py-2.5 font-medium">{P.tier2}</th>
                  <th className="px-3 py-2.5 font-medium">{S.customer}</th>
                  <th className="px-3 py-2.5 font-medium">{S.shop}</th>
                  <th className="px-3 py-2.5 text-right font-medium whitespace-nowrap">{P.pcs}</th>
                  <th className="px-3 py-2.5 text-right font-medium whitespace-nowrap">{S.price}</th>
                  <th className="px-3 py-2.5 font-medium">{S.fish}</th>
                  <th className="px-3 py-2.5 font-medium">{S.docs}</th>
                  <th className="px-3 py-2.5 font-medium">{S.progress}</th>
                </tr>
              </thead>
              {dates.map(d => {
                // The day's orders still to print; once all are, the whole day, for its labels.
                const day = d.cuts.flatMap(c => c.rows).filter(r => r.status !== 'CANCELLED');
                const waiting = day.filter(toPrint);
                const ready = (waiting.length > 0 ? waiting : day).map(r => r.po_id);
                const all = ready.length > 0 && ready.every(id => ticked.has(id));
                return (
                  <tbody key={d.date} className="divide-y border-t" style={{ borderColor: 'var(--border)' }}>
                    <tr className="bg-fish-soft">
                      <td />
                      {canPrint && (
                        <td className="px-3 py-2">
                          <input type="checkbox" className={box} checked={all} disabled={ready.length === 0}
                            onChange={e => tick(ready, e.target.checked)} aria-label={(waiting.length > 0 ? S.chooseDay : S.chooseAll)(fmtDate(d.date))} />
                        </td>
                      )}
                      <th colSpan={cols - (canPrint ? 2 : 1)} scope="rowgroup" className="px-3 py-2 text-left font-semibold" style={text}>
                        {S.day(fmtDate(d.date), d.orders, d.pcs)}
                      </th>
                    </tr>
                    {d.cuts.flatMap(c => [
                      ...c.rows.map(r => {
                        const can = r.status !== 'CANCELLED';
                        const late = isOpenOrder(r) && r.delivery_date < today;
                        const price = prices?.get(r.po_id);
                        return (
                          <tr key={r.po_id} className="align-top transition-colors hover:bg-[var(--bg-alt)]" style={text}>
                            <td className="px-3 py-3 text-right tabular-nums" style={muted}>{no.get(r.po_id)}</td>
                            {canPrint && (
                              <td className="px-3 py-3">
                                <input type="checkbox" className={box} checked={can && ticked.has(r.po_id)} disabled={!can}
                                  onChange={e => tick([r.po_id], e.target.checked)}
                                  aria-label={S.chooseOne(r.po_no)} title={can ? undefined : S.cannot} />
                              </td>
                            )}
                            <td className={cn('px-3 py-3 whitespace-nowrap', late && 'font-medium text-fish-danger-ink')}>{fmtDate(r.delivery_date)}</td>
                            <td className="px-3 py-3">{r.tier1 ?? P.none}</td>
                            <td className="px-3 py-3">{r.tier2 ?? P.none}</td>
                            <td className="px-3 py-3">{r.customer_name}</td>
                            <td className="px-3 py-3">{r.site_name}</td>
                            <td className="px-3 py-3 text-right font-semibold tabular-nums">{r.pcs}</td>
                            <td className="px-3 py-3 text-right tabular-nums">{price === undefined ? P.none : fmtBaht(price)}</td>
                            <td className="px-3 py-3">
                              {r.species} {r.weight_class}
                              <span className="block font-mono text-xs" style={muted}>{r.lot_no}</span>
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              <Link to={`/fish/production/${r.po_id}`} state={linkState} className={cn('rounded font-mono text-xs font-semibold text-fish-ink underline-offset-2 hover:underline', focusRing)}>{r.po_no}</Link>
                              <span className="block font-mono text-xs" style={muted}>{r.so_no}</span>
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              <ProdStatusBadge status={r.status} />
                              <PrintMark order={r} className="mt-1" />
                            </td>
                          </tr>
                        );
                      }),
                      ...(c.rows.length > 1 ? [(
                        <tr key={`sum-${c.key}`} className="text-xs" style={{ backgroundColor: 'var(--bg-alt)', color: 'var(--text-muted)' }}>
                          <td colSpan={canPrint ? 7 : 6} className="px-3 py-2 text-right">
                            {S.cutTotal([c.tier1, c.tier2].filter(Boolean).join(' · ') || P.none, c.rows.length)}
                          </td>
                          <td className="px-3 py-2 text-right text-sm font-semibold tabular-nums" style={text}>{c.pcs}</td>
                          <td colSpan={4} />
                        </tr>
                      )] : []),
                    ])}
                  </tbody>
                );
              })}
            </table>
          </div>
        )}
      </div>

      {labels && <BoxLabels orders={labels} onClose={() => setLabels(null)} />}
      {sheet && <WeighSheet orders={sheet} onClose={() => setSheet(null)} onPrinted={() => setTicked(new Set())} />}
    </div>
  );
}
