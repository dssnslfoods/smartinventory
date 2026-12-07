import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Plus, Search, Trash2, Loader2 } from 'lucide-react';
import { useSearchCustomers, useCustomerSites, type CustomerHit } from '@/hooks/useFishMasterV2';
import { useSellableGroups } from '@/hooks/useFishPricingV2';
import { useBook } from '@/hooks/useFishBookingsV2';
import { errorMessage } from '@/lib/errors';
import { fmtBaht, fmtKg, todayBangkok } from '@/lib/fishFormat';
import { estAmount, parseBookingDraft, parsePcs, type GroupInfo, type LineDraft } from '@/lib/fishBookingDraft';
import { th } from '@/i18n/th';
import { Field, PrimaryButton, SecondaryButton } from '@/components/fish/FishUi';
import { BookingScheduleEditor } from '@/components/fish/BookingScheduleEditor';
import { inputCls, inputStyle } from '@/components/fish/fishUiShared';

// Flow v2, FR2-3.1–3.4 — sales book pieces of priced weight-class groups for
// a customer with an SAP code, each line split into a delivery plan. The
// price shown is the round in force; fn2_book locks it on the line.

const B = th.fish.bookings;
let seq = 0;
const newLine = (): LineDraft => ({ key: `l${++seq}`, groupId: '', pcs: '', schedules: [] });

export function FishBookingNewV2Page() {
  const navigate = useNavigate();
  const book = useBook();
  const today = todayBangkok();
  const [term, setTerm] = useState('');
  const [customer, setCustomer] = useState<CustomerHit | null>(null);
  const [lines, setLines] = useState<LineDraft[]>(() => [newLine()]);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const hits = useSearchCustomers(customer ? '' : term);
  const { data: allSites = [] } = useCustomerSites(customer?.id ?? null);
  const sites = useMemo(() => allSites.filter(s => s.is_active), [allSites]);
  const { data: sellable = [], isLoading: loadingGroups } = useSellableGroups();

  const groups = useMemo(() => new Map(sellable.map(g => [g.lot_group_id, g])), [sellable]);
  const groupInfo = useMemo(() => new Map<string, GroupInfo>(sellable.map(g => [
    g.lot_group_id, { label: `${g.lot_no} ${g.weight_class}`, available: g.available_pcs },
  ])), [sellable]);

  const setLine = (key: string, patch: Partial<LineDraft>) =>
    setLines(ls => ls.map(l => (l.key === key ? { ...l, ...patch } : l)));

  const total = lines.reduce<number | null>((sum, l) => {
    const g = groups.get(l.groupId);
    const pcs = parsePcs(l.pcs);
    if (!g || pcs === null) return sum;
    const e = estAmount(pcs, g.avg_kg, g.price_per_kg);
    return sum === null || e === null ? null : sum + e;
  }, 0);

  const pickCustomer = (c: CustomerHit) => {
    setCustomer(c);
    setTerm('');
    // Sites belong to the customer: a plan made for another one is void.
    setLines(ls => ls.map(l => ({ ...l, schedules: [] })));
  };

  const submit = async () => {
    const parsed = parseBookingDraft(customer?.id ?? null, lines, groupInfo, today);
    if ('error' in parsed) { setError(parsed.error); return; }
    setError(null);
    try {
      const id = await book.mutateAsync({ customerId: customer!.id, lines: parsed.lines, note });
      navigate(`/fish/bookings/${id}`, { replace: true });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div className="max-w-4xl">
      <Link to="/fish/bookings" className="inline-flex items-center gap-1 text-sm mb-3 hover:underline" style={{ color: 'var(--text-muted)' }}>
        <ArrowLeft size={14} /> {B.back}
      </Link>
      <h1 className="text-xl font-bold mb-4" style={{ color: 'var(--text)' }}>{B.newBooking}</h1>

      <div className="space-y-4">
        {/* Customer (FR2-3.2) */}
        <section className="rounded-xl border p-5 space-y-3" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
          <h2 className="text-sm font-semibold" style={{ color: 'var(--text)' }}>{B.customer}</h2>
          {customer ? (
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium" style={{ color: 'var(--text)' }}>{customer.name}</p>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{B.sapCode} {customer.sap_code}{customer.address ? ` · ${customer.address}` : ''}</p>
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
                <ul className="mt-2 rounded-lg border divide-y max-h-64 overflow-y-auto" style={{ borderColor: 'var(--border)' }}>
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
          {customer && sites.length === 0 && <p className="text-xs text-amber-600">{B.noSites}</p>}
        </section>

        {/* Lines (FR2-3.1, 3.3, 3.4) */}
        {lines.map((l, i) => {
          const g = groups.get(l.groupId);
          const pcs = parsePcs(l.pcs);
          const est = g && pcs !== null ? estAmount(pcs, g.avg_kg, g.price_per_kg) : null;
          return (
            <section key={l.key} className="rounded-xl border p-5 space-y-3" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
              <div className="flex items-start gap-3">
                <div className="flex-1 grid grid-cols-1 sm:grid-cols-[1fr_8rem] gap-3">
                  <Field label={`${B.lines} ${i + 1}`}>
                    <select value={l.groupId} onChange={e => setLine(l.key, { groupId: e.target.value })} className={inputCls} style={inputStyle} aria-label={`${B.lines} ${i + 1}`}>
                      <option value="">{loadingGroups ? th.common.loading : sellable.length === 0 ? B.noSellable : B.pickGroup}</option>
                      {sellable.map(o => (
                        <option key={o.lot_group_id} value={o.lot_group_id}>
                          {B.groupOption(o.lot_no, o.species, o.weight_class, o.available_pcs, fmtBaht(o.price_per_kg))}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label={B.pcs} hint={g ? B.avail(g.available_pcs) : undefined}>
                    <input inputMode="numeric" value={l.pcs} onChange={e => setLine(l.key, { pcs: e.target.value })} className={`${inputCls} text-right`} style={inputStyle} aria-label={`${B.pcs} ${i + 1}`} />
                  </Field>
                </div>
                {lines.length > 1 && (
                  <button type="button" onClick={() => setLines(ls => ls.filter(x => x.key !== l.key))} className="mt-6 p-2 rounded-md hover:bg-[var(--bg-alt)]" style={{ color: 'var(--text-muted)' }} aria-label={B.remove} title={B.remove}>
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
              {g && (
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  {B.lockedPrice} <span className="font-semibold" style={{ color: '#0891b2' }}>{fmtBaht(g.price_per_kg)}</span>
                  {' · '}{th.fish.pricingV2.roundNo(g.round_no)}
                  {g.avg_kg !== null && <> · {th.fish.pricingV2.avgKg} {fmtKg(g.avg_kg)}</>}
                  {est !== null && <> · {B.estAmount} <span className="tabular-nums" style={{ color: 'var(--text)' }}>{fmtBaht(est)}</span></>}
                </p>
              )}
              {customer && (
                <BookingScheduleEditor
                  rows={l.schedules} onChange={rows => setLine(l.key, { schedules: rows })}
                  sites={sites} today={today} want={pcs}
                />
              )}
            </section>
          );
        })}

        <button type="button" onClick={() => setLines(ls => [...ls, newLine()])} className="inline-flex items-center gap-1 text-sm font-medium hover:underline" style={{ color: '#0891b2' }}>
          <Plus size={15} /> {B.addLine}
        </button>

        <section className="rounded-xl border p-5 space-y-3" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
          <Field label={B.note}>
            <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} className={inputCls} style={inputStyle} />
          </Field>
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-sm" style={{ color: 'var(--text-muted)' }}>{B.total}</span>
            <span className="text-lg font-semibold tabular-nums" style={{ color: 'var(--text)' }}>{total === null ? '–' : fmtBaht(total)}</span>
          </div>
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{B.estNote}</p>
          {error && <p className="text-xs text-red-500" role="alert">{error}</p>}
          <div className="flex justify-end gap-2">
            <SecondaryButton onClick={() => navigate('/fish/bookings')}>{th.common.cancel}</SecondaryButton>
            <PrimaryButton onClick={submit} busy={book.isPending}>{B.submit}</PrimaryButton>
          </div>
        </section>
      </div>
    </div>
  );
}

export default FishBookingNewV2Page;
