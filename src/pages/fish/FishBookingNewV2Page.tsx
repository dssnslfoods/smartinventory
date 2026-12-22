import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Plus, Minus, Search, Trash2, Loader2, Check, ShoppingCart, UserRound } from 'lucide-react';
import { useSearchCustomers, useCustomerSites, type CustomerHit } from '@/hooks/useFishMasterV2';
import { useSellableSizes } from '@/hooks/useFishPricingV2';
import { useBook } from '@/hooks/useFishBookingsV2';
import { LIVE_POLL_MS } from '@/hooks/useBookingBoard';
import { errorMessage } from '@/lib/errors';
import { fmtBaht, fmtKg, todayBangkok } from '@/lib/fishFormat';
import { estAmount, parseBookingDraft, parsePcs, type SizeInfo, type LineDraft } from '@/lib/fishBookingDraft';
import { th } from '@/i18n/th';
import { Field, PrimaryButton, SecondaryButton, FormError } from '@/components/fish/FishUi';
import { BookingScheduleEditor } from '@/components/fish/BookingScheduleEditor';
import { ACCENT, inputCls, inputStyle, ACCENT_INK } from '@/components/fish/fishUiShared';
import { parsePrice } from '@/lib/fishPriceRounds';
import { boardRow } from '@/lib/fishBookingBoard';
import { cn } from '@/utils/format';

// Flow v2, FR2-3.1–3.4 — sales book pieces of a priced species and size for
// a customer with an SAP code, each line split into a delivery plan. The
// purchase side's price shown is the size's one price; sales set the
// customer's price at or above it (v74), and fn2_book_species takes the oldest
// lot first and locks both on the lines. The sellable list is live (realtime broadcast), so a line warns as soon as
// someone else books the pieces it wants.

const B = th.fish.bookings;
let seq = 0;
const newLine = (sizeId = ''): LineDraft => ({ key: `l${++seq}`, sizeId, pcs: '', sale: '', schedules: [] });

export function FishBookingNewV2Page() {
  const navigate = useNavigate();
  const book = useBook();
  const today = todayBangkok();
  const [term, setTerm] = useState('');
  const [customer, setCustomer] = useState<CustomerHit | null>(null);
  // "จองเลย" on the live board opens the form with its size picked.
  const [params] = useSearchParams();
  const [lines, setLines] = useState<LineDraft[]>(() => [newLine(params.get('size') ?? '')]);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const hits = useSearchCustomers(customer ? '' : term);
  const { data: allSites = [] } = useCustomerSites(customer?.id ?? null);
  const sites = useMemo(() => allSites.filter(s => s.is_active), [allSites]);
  const { data: sellable = [], isLoading: loadingSizes } = useSellableSizes(LIVE_POLL_MS);

  const sizes = useMemo(() => new Map(sellable.map(g => [g.weight_class_id, g])), [sellable]);
  const sizeInfo = useMemo(() => new Map<string, SizeInfo>(sellable.map(g => [
    g.weight_class_id, { label: `${g.species} ${g.weight_class}`, available: g.available_pcs, price: g.price_per_kg },
  ])), [sellable]);

  const setLine = (key: string, patch: Partial<LineDraft>) =>
    setLines(ls => ls.map(l => (l.key === key ? { ...l, ...patch } : l)));

  const total = lines.reduce<number | null>((sum, l) => {
    const g = sizes.get(l.sizeId);
    const pcs = parsePcs(l.pcs);
    if (!g || pcs === null) return sum;
    const e = estAmount(pcs, g.avg_kg, parsePrice(l.sale));
    return sum === null || e === null ? null : sum + e;
  }, 0);

  const pickCustomer = (c: CustomerHit) => {
    setCustomer(c);
    setTerm('');
    // Sites belong to the customer: a plan made for another one is void.
    setLines(ls => ls.map(l => ({ ...l, schedules: [] })));
  };

  const submit = async () => {
    const parsed = parseBookingDraft(customer?.id ?? null, lines, sizeInfo, today);
    if ('error' in parsed) { setError(parsed.error); return; }
    setError(null);
    try {
      const id = await book.mutateAsync({ customerId: customer!.id, lines: parsed.lines, note });
      navigate(`/fish/bookings/${id}`, { replace: true });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const stepDone = [!!customer, lines.some(l => sizes.has(l.sizeId) && parsePcs(l.pcs) !== null), false];
  const steps = [B.stepCustomer, B.stepFish, B.stepConfirm];
  const sumPcs = lines.reduce((n, l) => n + (sizes.has(l.sizeId) ? parsePcs(l.pcs) ?? 0 : 0), 0);
  const card = 'rounded-2xl border p-5 space-y-3 shadow-sm';
  const cardStyle = { backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' } as const;

  return (
    <div className="max-w-6xl">
      <Link to="/fish/bookings" className="inline-flex items-center gap-1 rounded text-sm mb-3 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fish-ring)]" style={{ color: 'var(--text-muted)' }}>
        <ArrowLeft size={14} /> {B.back}
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <h1 className="text-xl font-bold leading-snug flex items-center gap-2" style={{ color: 'var(--text)' }}>
          {B.newBooking}
          <span className="inline-flex items-center gap-1 text-[10px] font-black tracking-widest px-2 py-0.5 rounded-full bg-rose-100 text-rose-600 [.dark_&]:bg-rose-900/40 [.dark_&]:text-rose-300">
            <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />{B.board.live}
          </span>
        </h1>
        <ol className="flex items-center gap-2 text-xs" aria-label={B.summary}>
          {steps.map((label, i) => {
            const active = stepDone.slice(0, i).every(Boolean);
            return (
              <li key={label} className="flex items-center gap-2">
                <span className={cn('w-6 h-6 rounded-full flex items-center justify-center font-bold',
                  stepDone[i] ? 'bg-emerald-500 text-white' : active ? 'text-white' : 'bg-[var(--bg-alt)]')}
                  style={!stepDone[i] && active ? { backgroundColor: ACCENT } : !stepDone[i] ? { color: 'var(--text-muted)' } : undefined}>
                  {stepDone[i] ? <Check size={13} /> : i + 1}
                </span>
                <span style={{ color: active ? 'var(--text)' : 'var(--text-muted)' }}>{label}</span>
                {i < steps.length - 1 && <span className="w-6 h-px" style={{ backgroundColor: 'var(--border)' }} />}
              </li>
            );
          })}
        </ol>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_20rem] gap-5 items-start">
      <div className="space-y-4">
        {/* Customer (FR2-3.2) */}
        <section className={card} style={cardStyle}>
          <h2 className="text-sm font-semibold flex items-center gap-1.5" style={{ color: 'var(--text)' }}><UserRound size={15} style={{ color: ACCENT_INK }} />{B.customer}</h2>
          {customer ? (
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-10 h-10 rounded-xl flex items-center justify-center text-sm font-bold text-white shrink-0" style={{ background: 'linear-gradient(135deg,#0891b2,#0d9488)' }}>
                  {customer.name.trim().charAt(0)}
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-medium truncate" style={{ color: 'var(--text)' }}>{customer.name}</p>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{B.sapCode} {customer.sap_code}{customer.address ? ` · ${customer.address}` : ''}</p>
                </div>
              </div>
              <SecondaryButton onClick={() => { setCustomer(null); setLines(ls => ls.map(l => ({ ...l, schedules: [] }))); }}>{B.changeCustomer}</SecondaryButton>
            </div>
          ) : (
            <div>
              <div className="relative">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
                <input
                  value={term} onChange={e => setTerm(e.target.value)} placeholder={B.pickCustomer}
                  className={`${inputCls} pl-9`} style={inputStyle} aria-label={B.customer} autoFocus
                />
              </div>
              {term.trim().length >= 2 && (
                <ul className="mt-2 rounded-xl border divide-y max-h-64 overflow-y-auto" style={{ borderColor: 'var(--border)' }}>
                  {hits.isLoading ? (
                    <li className="px-3 py-2"><Loader2 size={15} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></li>
                  ) : (hits.data ?? []).length === 0 ? (
                    <li className="px-3 py-2 text-sm" style={{ color: 'var(--text-muted)' }}>{B.noHits}</li>
                  ) : (hits.data ?? []).map(c => (
                    <li key={c.id}>
                      <button type="button" onClick={() => pickCustomer(c)} className="w-full text-left px-3 py-2 text-sm hover:bg-[var(--bg-alt)]" style={{ color: 'var(--text)' }}>
                        <span className="font-mono text-xs mr-2" style={{ color: 'var(--text-muted)' }}>{c.sap_code}</span>{c.name}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {customer && sites.length === 0 && <p className="text-xs text-fish-warning-ink">{B.noSites}</p>}
        </section>

        {/* Lines (FR2-3.1, 3.3, 3.4) */}
        {lines.map((l, i) => {
          const g = sizes.get(l.sizeId);
          const row = g ? boardRow(g) : null;
          const pcs = parsePcs(l.pcs);
          const sale = parsePrice(l.sale);
          const est = g && pcs !== null ? estAmount(pcs, g.avg_kg, sale) : null;
          const low = g && sale !== null && sale < g.price_per_kg;
          const gone = !!l.sizeId && !g && !loadingSizes;
          const taken = g && pcs !== null && pcs > g.available_pcs;
          const step = (d: number) => {
            const n = Math.max(1, (pcs ?? 0) + d);
            setLine(l.key, { pcs: String(g ? Math.min(n, g.available_pcs) : n) });
          };
          return (
            <section key={l.key} className={cn(card, (gone || taken) && 'ring-2 ring-rose-400')} style={cardStyle}>
              <div className="flex items-start gap-3">
                <span className="mt-6 w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold text-white shrink-0" style={{ backgroundColor: ACCENT }}>{i + 1}</span>
                <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                  <Field label={`${B.lines} ${i + 1}`}>
                    <select value={l.sizeId} onChange={e => setLine(l.key, { sizeId: e.target.value, sale: '' })} className={inputCls} style={inputStyle} aria-label={`${B.lines} ${i + 1}`}>
                      <option value="">{loadingSizes ? th.common.loading : sellable.length === 0 ? B.noSellable : B.pickGroup}</option>
                      {sellable.map(o => (
                        <option key={o.weight_class_id} value={o.weight_class_id}>
                          {B.groupOption(o.species, o.weight_class, o.available_pcs, fmtBaht(o.price_per_kg))}
                        </option>
                      ))}
                    </select>
                  </Field>
                  </div>
                  <Field label={B.pcs} hint={g ? B.avail(g.available_pcs) : undefined}>
                    <div className="flex items-stretch gap-1">
                      <button type="button" onClick={() => step(-1)} aria-label={`${B.minus} ${i + 1}`} className="px-2.5 rounded-lg border hover:bg-[var(--bg-alt)]" style={{ borderColor: 'var(--border)', color: 'var(--text)' }}><Minus size={14} /></button>
                      <input inputMode="numeric" value={l.pcs} onChange={e => setLine(l.key, { pcs: e.target.value })} className={`${inputCls} text-center font-semibold`} style={inputStyle} aria-label={`${B.pcs} ${i + 1}`} />
                      <button type="button" onClick={() => step(1)} aria-label={`${B.plus} ${i + 1}`} className="px-2.5 rounded-lg border hover:bg-[var(--bg-alt)]" style={{ borderColor: 'var(--border)', color: 'var(--text)' }}><Plus size={14} /></button>
                    </div>
                  </Field>
                  <Field label={`${B.saleInput} *`} hint={g ? B.saleHint(fmtBaht(g.price_per_kg)) : undefined}>
                    <input inputMode="decimal" value={l.sale} onChange={e => setLine(l.key, { sale: e.target.value })} className={`${inputCls} text-right font-semibold`} style={inputStyle} aria-label={`${B.saleInput} ${i + 1}`} />
                  </Field>
                </div>
                {lines.length > 1 && (
                  <button type="button" onClick={() => setLines(ls => ls.filter(x => x.key !== l.key))} className="mt-6 p-2 rounded-md hover:bg-[var(--bg-alt)]" style={{ color: 'var(--text-muted)' }} aria-label={B.remove} title={B.remove}>
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
              {row && (
                <div className="rounded-xl px-3 py-2.5 space-y-1.5" style={{ backgroundColor: 'var(--bg-alt)' }}>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                    <span>
                      {B.lockedPrice} <span className="font-semibold" style={{ color: ACCENT_INK }}>{fmtBaht(row.price_per_kg)}</span>
                      {row.avg_kg !== null && <> · {th.fish.pricingV2.avgKg} {fmtKg(row.avg_kg)}</>}
                      {est !== null && <> · {B.estAmount} <span className="tabular-nums" style={{ color: 'var(--text)' }}>{fmtBaht(est)}</span></>}
                    </span>
                    <button type="button" onClick={() => setLine(l.key, { pcs: String(row.available_pcs) })} className="font-semibold hover:underline" style={{ color: ACCENT_INK }}>{B.takeAll}</button>
                  </div>
                  <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--bg-card)' }}>
                    <div className="h-full rounded-full" style={{ width: `${row.booked_pct}%`, backgroundColor: row.heat === 'low' ? '#f43f5e' : row.heat === 'hot' ? '#f97316' : ACCENT, transition: 'width .8s ease' }} />
                  </div>
                  <span className="block text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>{B.board.bookedOf(row.booked_pcs.toLocaleString('th-TH'), row.on_hand_pcs.toLocaleString('th-TH'))}</span>
                </div>
              )}
              {low && <p className="text-xs font-semibold text-rose-600" role="status">{B.saleTooLow(`${g.species} ${g.weight_class}`, fmtBaht(g.price_per_kg))}</p>}
              {gone && <p className="text-xs font-semibold text-rose-600" role="status">{B.liveGone}</p>}
              {taken && <p className="text-xs font-semibold text-rose-600" role="status">{B.liveTaken(g.available_pcs)}</p>}
              {customer && (
                <BookingScheduleEditor
                  rows={l.schedules} onChange={rows => setLine(l.key, { schedules: rows })}
                  sites={sites} today={today} want={pcs}
                />
              )}
            </section>
          );
        })}

        <button type="button" onClick={() => setLines(ls => [...ls, newLine()])}
          className="w-full inline-flex items-center justify-center gap-1.5 py-3 rounded-2xl border-2 border-dashed text-sm font-semibold transition-colors hover:bg-[var(--bg-alt)]"
          style={{ borderColor: 'var(--border)', color: ACCENT_INK }}>
          <Plus size={15} /> {B.addLine}
        </button>

        <section className={card} style={cardStyle}>
          <Field label={B.note}>
            <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} className={inputCls} style={inputStyle} />
          </Field>
        </section>
      </div>

      {/* Summary, kept in view */}
      <aside className="rounded-2xl border p-5 space-y-3 shadow-sm lg:sticky lg:top-4" style={cardStyle} aria-label={B.summary}>
        <h2 className="text-sm font-bold flex items-center gap-1.5" style={{ color: 'var(--text)' }}><ShoppingCart size={15} style={{ color: ACCENT_INK }} />{B.summary}</h2>
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{customer?.name ?? B.needCustomer}</p>
        <ul className="space-y-1.5 text-xs">
          {lines.map(l => {
            const g = sizes.get(l.sizeId);
            const pcs = parsePcs(l.pcs);
            if (!g) return null;
            return (
              <li key={l.key} className="flex justify-between gap-2">
                <span className="truncate" style={{ color: 'var(--text)' }}>{g.species} {g.weight_class}</span>
                <span className={cn('tabular-nums shrink-0', pcs !== null && pcs > g.available_pcs && 'font-bold text-rose-600')}
                  style={pcs !== null && pcs > g.available_pcs ? undefined : { color: 'var(--text-muted)' }}>
                  {B.sumPcs((pcs ?? 0).toLocaleString('th-TH'))}
                </span>
              </li>
            );
          })}
        </ul>
        <div className="flex justify-between text-xs" style={{ color: 'var(--text-muted)' }}>
          <span>{B.sumLines(lines.filter(l => sizes.has(l.sizeId)).length)}</span>
          <span className="tabular-nums">{B.sumPcs(sumPcs.toLocaleString('th-TH'))}</span>
        </div>
        <div className="flex items-baseline justify-between gap-3 pt-2 border-t" style={{ borderColor: 'var(--border)' }}>
          <span className="text-sm" style={{ color: 'var(--text-muted)' }}>{B.total}</span>
          <span className="text-2xl font-extrabold tabular-nums" style={{ color: 'var(--text)' }}>{total === null ? '–' : fmtBaht(total)}</span>
        </div>
        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{B.estNote}</p>
        {error && <FormError>{error}</FormError>}
        <div className="flex flex-col gap-2">
          <PrimaryButton onClick={submit} busy={book.isPending}>{B.submit}</PrimaryButton>
          <SecondaryButton onClick={() => navigate('/fish/bookings')}>{th.common.cancel}</SecondaryButton>
        </div>
      </aside>
      </div>
    </div>
  );
}

export default FishBookingNewV2Page;
