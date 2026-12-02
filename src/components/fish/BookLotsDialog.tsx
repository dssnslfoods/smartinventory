import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useFishSpecies, useFishCustomers } from '@/hooks/useFishQuery';
import { useSellableLots, type SellableLot } from '@/hooks/useFishPricing';
import { useBookLots, type BookResult, type FishDemand } from '@/hooks/useFishAllocations';
import { errorMessage } from '@/lib/errors';
import { fmtKg, fmtBaht, fmtDate, fmtDateTime, todayBangkok } from '@/lib/fishFormat';
import { planBooking, sortForBooking, parseKg, toGrams, fromGrams } from '@/lib/lotPlan';
import { th } from '@/i18n/th';
import { cn } from '@/utils/format';
import { Modal, Field, PrimaryButton, SecondaryButton } from '@/components/fish/FishUi';
import { inputCls, inputStyle } from '@/components/fish/fishUiShared';

// migration_v46 — a sales user records a demand and books lots for it in one
// step, or books more for an OPEN demand. The plan is a proposal: the
// cheapest approved selling price first, editable per lot. The numbers follow
// the 'stock_changed' broadcast; the database decides what is really booked,
// and a lot someone else took in the meantime gives less, never more.

const D = th.fish.demands;
const B = D.book;
const KG = th.fish.pool.unitKg;

export type BookMode =
  | { kind: 'new' }
  | { kind: 'more'; demand: Pick<FishDemand, 'id' | 'demand_no' | 'species_id'>; remainingKg: number };

export function BookLotsDialog({ mode: initialMode, onClose }: { mode: BookMode; onClose: () => void }) {
  const [mode, setMode] = useState<BookMode>(initialMode);
  const [result, setResult] = useState<BookResult | null>(null);
  const [resultWant, setResultWant] = useState(0);
  const [resultSpecies, setResultSpecies] = useState('');

  if (result) {
    const left = fromGrams(toGrams(resultWant) - toGrams(result.booked_kg));
    return (
      <ResultView
        result={result}
        wantKg={resultWant}
        onClose={onClose}
        onMore={left > 0 && result.demand_status === 'OPEN'
          ? () => {
              setMode({ kind: 'more', demand: { id: result.demand_id, demand_no: result.demand_no, species_id: resultSpecies }, remainingKg: left });
              setResult(null);
            }
          : undefined}
      />
    );
  }
  return (
    <PlanView
      key={mode.kind === 'more' ? mode.demand.id : 'new'}
      mode={mode}
      onClose={onClose}
      onDone={(r, want, species) => { setResult(r); setResultWant(want); setResultSpecies(species); }}
    />
  );
}

function PlanView({ mode, onClose, onDone }: {
  mode: BookMode;
  onClose: () => void;
  onDone: (r: BookResult, wantKg: number, speciesId: string) => void;
}) {
  const book = useBookLots();
  const { data: species = [] } = useFishSpecies();
  const { data: customers = [] } = useFishCustomers();
  const { data: sellable = [], dataUpdatedAt, refetch, isFetching } = useSellableLots();

  const isMore = mode.kind === 'more';
  const [speciesId, setSpeciesId] = useState(isMore ? mode.demand.species_id : '');
  const [want, setWant] = useState(isMore ? String(mode.remainingKg) : '');
  const [needed, setNeeded] = useState(todayBangkok());
  const [customerId, setCustomerId] = useState('');
  const [note, setNote] = useState('');
  const [qty, setQty] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [popup, setPopup] = useState<string | null>(null);

  const activeCustomers = useMemo(() => customers.filter(c => c.is_active), [customers]);
  const wantKg = parseKg(want);
  const lots = useMemo(
    () => sortForBooking(sellable.filter(l => l.species_id === speciesId)),
    [sellable, speciesId],
  );

  // A lot that has just sold out drops out of the sellable list; keep its row
  // while the plan still asks for it, so the user sees why.
  const lastSeen = useRef(new Map<string, SellableLot>());
  lots.forEach(l => lastSeen.current.set(l.lot_id, l));
  const rows = useMemo(() => {
    const listed = new Set(lots.map(l => l.lot_id));
    const gone = Object.entries(qty)
      .filter(([id, v]) => !listed.has(id) && v.trim() !== '' && lastSeen.current.get(id)?.species_id === speciesId)
      .map(([id]) => ({ ...lastSeen.current.get(id)!, available_kg: 0 }));
    return [...lots, ...gone];
  }, [lots, qty, speciesId]);

  // Flash a number that changed since the last refetch.
  const prev = useRef(new Map<string, number>());
  const [flash, setFlash] = useState<Set<string>>(new Set());
  useEffect(() => {
    const changed = new Set<string>();
    for (const l of sellable) {
      const before = prev.current.get(l.lot_id);
      if (before !== undefined && before !== l.available_kg) changed.add(l.lot_id);
      prev.current.set(l.lot_id, l.available_kg);
    }
    if (changed.size === 0) return;
    setFlash(changed);
    const t = setTimeout(() => setFlash(new Set()), 2500);
    return () => clearTimeout(t);
  }, [sellable]);

  // "updated N seconds ago"
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const ago = dataUpdatedAt ? Math.max(0, Math.round((now - dataUpdatedAt) / 1000)) : 0;

  // Fresh numbers when the dialog opens.
  useEffect(() => { void refetch(); }, [refetch]);

  const replan = (from: SellableLot[] = lots) => {
    const plan = planBooking(from, speciesId, wantKg ?? 0);
    setQty(Object.fromEntries(plan.map(p => [p.lot_id, String(p.qty_kg)])));
    setError(null);
  };
  // Re-plan when what is wanted changes; edits by hand stay until then.
  const planKey = `${speciesId}|${wantKg ?? ''}`;
  const planned = useRef('');
  useEffect(() => {
    if (planned.current === planKey || (speciesId && lots.length === 0 && sellable.length === 0)) return;
    planned.current = planKey;
    replan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planKey, sellable.length]);

  const lines = rows
    .map(l => ({ lot: l, text: qty[l.lot_id] ?? '' }))
    .filter(x => x.text.trim() !== '');
  const parsed = lines.map(x => ({ ...x, kg: parseKg(x.text) }));
  const badQty = parsed.some(x => x.kg === null);
  const over = new Set(parsed.filter(x => x.kg !== null && toGrams(x.kg) > toGrams(x.lot.available_kg)).map(x => x.lot.lot_id));
  const totalG = parsed.reduce((n, x) => n + (x.kg === null ? 0 : toGrams(x.kg)), 0);
  const amount = parsed.reduce((n, x) => n + (x.kg ?? 0) * x.lot.approved_price_per_kg, 0);
  const overWant = wantKg !== null && totalG > toGrams(wantKg);
  const availableG = lots.reduce((n, l) => n + toGrams(l.available_kg), 0);
  const shortPlanG = wantKg === null ? 0 : Math.max(0, toGrams(wantKg) - availableG);

  const submit = async () => {
    setError(null);
    if (!isMore && (!speciesId || !needed || !customerId)) { setError(D.required); return; }
    if (wantKg === null) { setError(D.qtyPositive); return; }
    if (badQty) { setError(B.badQty); return; }
    if (over.size > 0) { setError(B.overAvailable); return; }
    if (overWant) { setError(B.overWant); return; }
    const payload = parsed.map(x => ({ lot_id: x.lot.lot_id, qty_kg: x.kg! }));
    try {
      const r = await book.mutateAsync(isMore
        ? { lines: payload, demand_id: mode.demand.id }
        : { lines: payload, species_id: speciesId, qty_kg: wantKg, needed_date: needed, customer_id: customerId || null, note: note.trim() });
      onDone(r, wantKg, speciesId);
    } catch (e) { setError(errorMessage(e)); }
  };

  const total = fmtKg(fromGrams(totalG));
  const label = isMore ? B.submitMore(total) : totalG > 0 ? B.submitBook(total) : B.submitOnly;
  const popupLot = popup ? rows.find(l => l.lot_id === popup) ?? null : null;

  return (
    <Modal
      title={isMore ? B.moreTitle(mode.demand.demand_no) : B.newTitle}
      onClose={onClose}
      width="max-w-3xl"
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={book.isPending} disabled={isMore && totalG === 0}>{label}</PrimaryButton>
      </>}
    >
      {isMore ? (
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
          {species.find(s => s.id === speciesId)?.name_th ?? ''} · {B.moreHint(fmtKg(mode.remainingKg))}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <Field label={D.species}>
              <select value={speciesId} onChange={e => setSpeciesId(e.target.value)} className={inputCls} style={inputStyle}>
                <option value="">—</option>
                {species.filter(s => s.is_active).map(s => <option key={s.id} value={s.id}>{s.code} · {s.name_th}</option>)}
              </select>
            </Field>
            <Field label={D.qty}>
              <input type="number" inputMode="decimal" min="0" step="0.001" value={want} onChange={e => setWant(e.target.value)} className={inputCls} style={inputStyle} />
            </Field>
            <Field label={D.neededDate}>
              <input type="date" value={needed} onChange={e => setNeeded(e.target.value)} className={inputCls} style={inputStyle} />
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <Field label={D.customer}>
              <select value={customerId} onChange={e => setCustomerId(e.target.value)} className={inputCls} style={inputStyle}>
                <option value="">{D.pickCustomer}</option>
                {activeCustomers.map(c => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
              </select>
              {activeCustomers.length === 0 && (
                <p className="text-xs mt-1 text-amber-600 dark:text-amber-400">{D.noCustomers}</p>
              )}
            </Field>
            <Field label={D.note}>
              <input value={note} onChange={e => setNote(e.target.value)} className={inputCls} style={inputStyle} />
            </Field>
          </div>
        </>
      )}

      {/* ── The plan ── */}
      <div className="rounded-lg border" style={{ borderColor: 'var(--border)' }}>
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-alt)' }}>
          <span className="text-xs font-semibold" style={{ color: 'var(--text)' }}>{B.planTitle}</span>
          <span className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <span aria-live="polite">{B.updated(ago)}</span>
            <button
              type="button"
              onClick={async () => { const r = await refetch(); replan(r.data ?? lots); }}
              disabled={!speciesId || wantKg === null}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border hover:bg-[var(--bg-card)] disabled:opacity-40"
              style={{ borderColor: 'var(--border)', color: 'var(--text)' }}
            >
              <RefreshCw size={12} className={cn(isFetching && 'animate-spin')} />{B.replan}
            </button>
          </span>
        </div>

        {!speciesId || wantKg === null ? (
          <p className="px-3 py-4 text-sm" style={{ color: 'var(--text-muted)' }}>{B.pickSpecies}</p>
        ) : rows.length === 0 ? (
          <p className="px-3 py-4 text-sm" style={{ color: 'var(--text-muted)' }}>{B.noLots}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[520px]">
              <thead>
                <tr>
                  {[B.colLot, B.colPrice, B.colAvailable, B.colBook].map((h, i) => (
                    <th key={h} className={cn('px-3 py-2 text-xs font-semibold', i === 0 ? 'text-left' : 'text-right')} style={{ color: 'var(--text-muted)' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {rows.map(l => {
                  const isOver = over.has(l.lot_id);
                  return (
                    <tr key={l.lot_id} className={cn(isOver && 'bg-red-50 dark:bg-red-950/30')}>
                      <td className="px-3 py-2">
                        <button type="button" onClick={() => setPopup(l.lot_id)} className="font-mono text-xs underline decoration-dotted hover:decoration-solid" style={{ color: 'var(--text)' }}>
                          {l.lot_no}
                        </button>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtBaht(l.approved_price_per_kg)}</td>
                      <td
                        className={cn('px-3 py-2 text-right tabular-nums transition-colors', flash.has(l.lot_id) && 'bg-amber-100 dark:bg-amber-900/40')}
                        style={{ color: l.available_kg === 0 ? '#dc2626' : 'var(--text)' }}
                        data-testid={`available-${l.lot_no}`}
                      >
                        {l.available_kg === 0 ? B.gone : fmtKg(l.available_kg)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <input
                          type="number" inputMode="decimal" min={0} step="0.001"
                          value={qty[l.lot_id] ?? ''}
                          onChange={e => setQty(q => ({ ...q, [l.lot_id]: e.target.value }))}
                          aria-label={`${B.colBook} ${l.lot_no}`}
                          className={`${inputCls} w-28 text-right tabular-nums`}
                          style={{ ...inputStyle, borderColor: isOver ? '#dc2626' : undefined }}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {speciesId && wantKg !== null && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-t text-sm" style={{ borderColor: 'var(--border)' }}>
            <span className={cn('font-semibold tabular-nums', overWant && 'text-red-600')} style={overWant ? undefined : { color: 'var(--text)' }}>
              {B.total(total, fmtKg(wantKg))}
            </span>
            <span className="tabular-nums text-xs" style={{ color: 'var(--text-muted)' }}>{B.amount(fmtBaht(amount))}</span>
          </div>
        )}
      </div>

      {shortPlanG > 0 && rows.length > 0 && (
        <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" />{B.shortPlan(fmtKg(fromGrams(shortPlanG)))}
        </p>
      )}
      {over.size > 0 && (
        <p className="flex items-start gap-1.5 text-xs text-red-600"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{B.overAvailable}</p>
      )}
      {error && <p className="text-xs text-red-500" role="alert">{error}</p>}

      {popupLot && (
        <LotPopup
          lot={popupLot}
          onClose={() => setPopup(null)}
          onBookAll={() => {
            const left = wantKg === null ? 0 : toGrams(wantKg) - totalG + toGrams(parseKg(qty[popupLot.lot_id] ?? '') ?? 0);
            const take = Math.max(0, Math.min(left, toGrams(popupLot.available_kg)));
            setQty(q => ({ ...q, [popupLot.lot_id]: take > 0 ? String(fromGrams(take)) : '' }));
            setPopup(null);
          }}
          onBookNone={() => { setQty(q => ({ ...q, [popupLot.lot_id]: '' })); setPopup(null); }}
        />
      )}
    </Modal>
  );
}

/** One lot, live: the row it shows comes from the same refetched list. */
function LotPopup({ lot, onClose, onBookAll, onBookNone }: {
  lot: SellableLot;
  onClose: () => void;
  onBookAll: () => void;
  onBookNone: () => void;
}) {
  return (
    <Modal
      title={B.lotTitle(lot.lot_no)}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onBookNone}>{B.bookNone}</SecondaryButton>
        <PrimaryButton onClick={onBookAll} disabled={lot.available_kg === 0}>{B.bookAll}</PrimaryButton>
      </>}
    >
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm">
        <dt style={{ color: 'var(--text-muted)' }}>{D.species}</dt>
        <dd style={{ color: 'var(--text)' }}>{lot.species_code} · {lot.species}</dd>
        <dt style={{ color: 'var(--text-muted)' }}>{B.colAvailable}</dt>
        <dd className="font-semibold tabular-nums" style={{ color: lot.available_kg === 0 ? '#dc2626' : 'var(--text)' }}>
          {lot.available_kg === 0 ? B.gone : `${fmtKg(lot.available_kg)} ${KG}`}
        </dd>
        <dt style={{ color: 'var(--text-muted)' }}>{B.colPrice}</dt>
        <dd className="tabular-nums" style={{ color: 'var(--text)' }}>{fmtBaht(lot.approved_price_per_kg)}</dd>
        <dt style={{ color: 'var(--text-muted)' }}>{B.priceSince}</dt>
        <dd style={{ color: 'var(--text)' }}>{fmtDateTime(lot.price_approved_at)}</dd>
        <dt style={{ color: 'var(--text-muted)' }}>{B.receivedAt}</dt>
        <dd style={{ color: 'var(--text)' }}>{fmtDate(lot.received_at)}</dd>
      </dl>
    </Modal>
  );
}

function ResultView({ result, wantKg, onClose, onMore }: {
  result: BookResult; wantKg: number; onClose: () => void; onMore?: () => void;
}) {
  // Against what the demand wanted, not only what this plan asked for.
  const all = result.demand_status === 'FULFILLED';
  const shortKg = fromGrams(Math.max(0, toGrams(wantKg) - toGrams(result.booked_kg)));
  const message = result.booked_kg === 0 && result.requested_kg === 0
    ? B.resultNone(result.demand_no)
    : all
      ? B.resultAll(result.demand_no)
      : B.resultShort(result.demand_no, fmtKg(result.booked_kg), fmtKg(wantKg), fmtKg(shortKg));
  return (
    <Modal
      title={B.resultTitle}
      onClose={onClose}
      width="max-w-xl"
      footer={<>
        {onMore && <SecondaryButton onClick={onMore}>{B.pickMore}</SecondaryButton>}
        {result.booked_kg > 0 && (
          <Link to="/fish/orders/new" className="px-3.5 py-2 rounded-lg text-sm font-medium border hover:bg-[var(--bg-alt)]" style={{ borderColor: 'var(--border)', color: 'var(--text)' }}>
            {B.goOrders}
          </Link>
        )}
        <PrimaryButton onClick={onClose}>{th.common.close}</PrimaryButton>
      </>}
    >
      <p className={cn('flex items-start gap-1.5 text-sm', all ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400')} role="status">
        {all ? <CheckCircle2 size={15} className="mt-0.5 shrink-0" /> : <AlertTriangle size={15} className="mt-0.5 shrink-0" />}
        {message}
      </p>
      {result.lines.length > 0 && (
        <table className="w-full text-sm">
          <thead>
            <tr>
              {[B.colLot, B.colRequested, B.colBooked].map((h, i) => (
                <th key={h} className={cn('px-2 py-1.5 text-xs font-semibold', i === 0 ? 'text-left' : 'text-right')} style={{ color: 'var(--text-muted)' }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
            {result.lines.map(l => (
              <tr key={l.lot_id}>
                <td className="px-2 py-1.5 font-mono text-xs" style={{ color: 'var(--text)' }}>
                  {l.lot_no}{l.allocation_no && <span className="block" style={{ color: 'var(--text-muted)' }}>{l.allocation_no}</span>}
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtKg(l.requested_kg)}</td>
                <td className={cn('px-2 py-1.5 text-right tabular-nums font-medium', l.booked_kg < l.requested_kg && 'text-amber-700 dark:text-amber-400')} style={l.booked_kg < l.requested_kg ? undefined : { color: 'var(--text)' }}>
                  {fmtKg(l.booked_kg)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}
