import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Factory, PackageMinus } from 'lucide-react';
import { useFishRole } from '@/hooks/useFishQuery';
import { useIssueManyV2, usePoPrices, type ProductionOrderRowV2 } from '@/hooks/useFishProductionV2';
import { errorCode, errorMessage } from '@/lib/errors';
import { fmtBaht, fmtDate, fmtKg, todayBangkok } from '@/lib/fishFormat';
import { pickList, summariseByDate, toIssue } from '@/lib/productionSummary';
import { th } from '@/i18n/th';
import { cn } from '@/utils/format';
import { EmptyState, FormError, Modal, PrimaryButton, ProdStatusBadge, SecondaryButton } from '@/components/fish/FishUi';
import { focusRing, inputCls, inputStyle, openDatePicker } from '@/components/fish/fishUiShared';

// v70 (FR2-5.6) — the orders by delivery date, then Tier 1 and Tier 2, with
// the selling price the owner opened to production (never a cost), and one
// button to issue every weighed piece of the orders ticked (fn2_issue_many).

const P = th.fish.productionV2;
const S = th.fish.productionSummary;
const MAX = 200;                       // fn2_issue_many's own limit
const text = { color: 'var(--text)' } as const;
const muted = { color: 'var(--text-muted)' } as const;
const box = cn('h-5 w-5 cursor-pointer accent-[var(--fish-accent)] disabled:cursor-not-allowed disabled:opacity-40', focusRing);

export function ProductionSummary({ orders }: { orders: ProductionOrderRowV2[] }) {
  const role = useFishRole();
  const canIssue = role === 'production' || role === 'admin';
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const issue = useIssueManyV2();
  const qc = useQueryClient();
  const today = todayBangkok();

  const dates = useMemo(() => summariseByDate(orders, from, to), [orders, from, to]);
  const rows = useMemo(() => dates.flatMap(d => d.cuts.flatMap(c => c.rows)), [dates]);
  const { data: prices, error: priceError } = usePoPrices(rows.map(r => r.po_id));
  // Only what is on screen and still has weighed pieces to issue counts.
  const chosen = rows.filter(r => ticked.has(r.po_id) && toIssue(r).pcs > 0);
  const pick = pickList(chosen);

  const tick = (ids: string[], on: boolean) => {
    setDone(null); setError(null);
    setTicked(prev => {
      const next = new Set(prev);
      for (const id of ids) if (on) next.add(id); else next.delete(id);
      return next;
    });
  };
  const run = async () => {
    setError(null);
    try {
      await issue.mutateAsync({ poIds: chosen.map(r => r.po_id) });
      setDone(S.done(chosen.length, pick.pcs, fmtKg(pick.kg)));
      setTicked(new Set());
      setAsking(false);
    } catch (e) {
      const no = (e as { details?: unknown } | null)?.details;
      const why = errorCode(e) === 'E_NOT_WEIGHED' ? S.nothingLeft : errorMessage(e);
      setError(S.refused(typeof no === 'string' && no.startsWith('PO-') ? no : null, why));
      // Someone else may have changed an order: read them again, so one that
      // can no longer be issued drops out of the selection.
      void qc.invalidateQueries({ queryKey: ['fish', 'production-v2'] });
    }
  };

  const cols = canIssue ? 11 : 10;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2.5">
        {([[S.from, from, setFrom], [S.to, to, setTo]] as const).map(([label, value, set]) => (
          <label key={label} className="block">
            <span className="mb-1 block text-xs font-medium" style={muted}>{label}</span>
            <input type="date" onClick={openDatePicker} value={value} onChange={e => set(e.target.value)} className={inputCls} style={inputStyle} />
          </label>
        ))}
        {canIssue && (
          <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
            <p className="text-sm tabular-nums" style={muted} aria-live="polite">
              {chosen.length > 0 ? S.chosen(chosen.length, pick.pcs, fmtKg(pick.kg)) : S.chooseHint}
            </p>
            <PrimaryButton onClick={() => { setError(null); setAsking(true); }} disabled={chosen.length === 0 || chosen.length > MAX}>
              <PackageMinus size={15} />{S.issue}
            </PrimaryButton>
          </div>
        )}
      </div>
      {chosen.length > MAX && <FormError>{S.tooMany(MAX)}</FormError>}
      {priceError && <FormError>{S.priceFailed}</FormError>}
      {done && <p className="flex items-center gap-1.5 text-sm text-emerald-700 [.dark_&]:text-emerald-300" role="status"><Check size={15} />{done}</p>}

      <div className="overflow-hidden rounded-xl border" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        {rows.length === 0 ? <EmptyState icon={Factory} title={P.empty} /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1080px] text-sm" aria-label={S.title}>
              <thead>
                <tr className="text-left text-xs" style={{ backgroundColor: 'var(--bg-alt)', color: 'var(--text-muted)' }}>
                  {canIssue && <th className="w-11 px-3 py-2.5"><span className="sr-only">{S.choose}</span></th>}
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
                const ready = d.cuts.flatMap(c => c.rows).filter(r => toIssue(r).pcs > 0).map(r => r.po_id);
                const all = ready.length > 0 && ready.every(id => ticked.has(id));
                return (
                  <tbody key={d.date} className="divide-y border-t" style={{ borderColor: 'var(--border)' }}>
                    <tr className="bg-fish-soft">
                      {canIssue && (
                        <td className="px-3 py-2">
                          <input type="checkbox" className={box} checked={all} disabled={ready.length === 0}
                            onChange={e => tick(ready, e.target.checked)} aria-label={S.chooseDay(fmtDate(d.date))} />
                        </td>
                      )}
                      <th colSpan={cols - (canIssue ? 1 : 0)} scope="rowgroup" className="px-3 py-2 text-left font-semibold" style={text}>
                        {S.day(fmtDate(d.date), d.orders, d.pcs)}
                      </th>
                    </tr>
                    {d.cuts.flatMap(c => [
                      ...c.rows.map(r => {
                        const can = toIssue(r).pcs > 0;
                        const late = (r.status === 'PLANNED' || r.status === 'IN_PROGRESS') && r.delivery_date < today;
                        const price = prices?.get(r.po_id);
                        return (
                          <tr key={r.po_id} className="align-top transition-colors hover:bg-[var(--bg-alt)]" style={text}>
                            {canIssue && (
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
                              <Link to={`/fish/production/${r.po_id}`} className={cn('rounded font-mono text-xs font-semibold text-fish-ink underline-offset-2 hover:underline', focusRing)}>{r.po_no}</Link>
                              <span className="block font-mono text-xs" style={muted}>{r.so_no}</span>
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              <ProdStatusBadge status={r.status} />
                              <span className="mt-1 block text-xs tabular-nums" style={muted}>{S.weighedIssued(r.weighed_pcs, r.issued_pcs, r.pcs)}</span>
                            </td>
                          </tr>
                        );
                      }),
                      ...(c.rows.length > 1 ? [(
                        <tr key={`sum-${c.key}`} className="text-xs" style={{ backgroundColor: 'var(--bg-alt)', color: 'var(--text-muted)' }}>
                          <td colSpan={canIssue ? 6 : 5} className="px-3 py-2 text-right">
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

      {asking && (
        <Modal
          title={S.askTitle}
          onClose={() => { if (!issue.isPending) setAsking(false); }}
          footer={
            <>
              <SecondaryButton onClick={() => setAsking(false)} disabled={issue.isPending}>{th.common.cancel}</SecondaryButton>
              <PrimaryButton onClick={run} busy={issue.isPending} disabled={chosen.length === 0}>{S.confirm(pick.pcs)}</PrimaryButton>
            </>
          }
        >
          <div className="space-y-3 text-sm" style={text}>
            <p className="leading-relaxed">{S.askBody(chosen.length, pick.pcs, fmtKg(pick.kg))}</p>
            <table className="w-full" aria-label={S.pickTitle}>
              <thead><tr className="text-left text-xs" style={muted}>
                <th className="py-1.5 font-medium">{S.fish}</th>
                <th className="py-1.5 text-right font-medium">{P.pcs}</th>
                <th className="py-1.5 text-right font-medium">{P.weightKg}</th>
              </tr></thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {pick.lines.map(l => (
                  <tr key={l.key}>
                    <td className="py-2">{l.fish}<span className="block font-mono text-xs" style={muted}>{l.lot_no}</span></td>
                    <td className="py-2 text-right font-semibold tabular-nums">{l.pcs}</td>
                    <td className="py-2 text-right tabular-nums">{fmtKg(l.kg)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {error && <FormError>{error}</FormError>}
          </div>
        </Modal>
      )}
    </div>
  );
}
