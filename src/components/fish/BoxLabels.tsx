import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import { useFishDepots } from '@/hooks/useFishQuery';
import { usePoShipTo, usePoSpecRows, type PoShipTo, type PoSpecRow, type ProductionOrderRowV2 } from '@/hooks/useFishProductionV2';
import { boxLabels, type BoxLabel } from '@/lib/boxLabel';
import { SPEC_TIERS } from '@/lib/fishOrderDraft';
import { errorMessage } from '@/lib/errors';
import { fmtDate } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { FormError, PrimaryButton, SecondaryButton } from '@/components/fish/FishUi';
import { PAGE_W, usePrintOverlay } from '@/components/fish/usePrintOverlay';

// The label for the customer's boxes: one A4 page per shop and delivery date
// with the shop, its address, the date and what is inside. No price. Production
// write the total weight and the box number by hand: the pieces are weighed on
// paper, and the system does not know how many boxes there are. Printing records nothing and can be repeated.

const L = th.fish.boxLabel;

const PAGE_H = 1121;              // a hair under A4, so no label spills onto a second sheet
const MIN_FIT = 0.4;

// Every size is multiplied by --k, which fitText lowers until the text fits.
const px = (n: number) => `calc(${n}px * var(--k, 1))`;
const CSS = `
@page { size: A4 portrait; margin: 0; }
.bl-page { width: ${PAGE_W}px; height: ${PAGE_H}px; padding: 45px; box-sizing: border-box; overflow: hidden; background: #fff; color: #111; line-height: 1.35; display: flex; flex-direction: column; gap: 18px; }
.bl-page + .bl-page { border-top: 1px dashed #bbb; }
.bl-page > * { flex-shrink: 0; }
.bl-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 24px; padding-bottom: 14px; border-bottom: 3px solid #111; }
.bl-fit { flex: 1 1 0; min-height: 0; overflow: hidden; display: flex; flex-direction: column; gap: ${px(18)}; }
.bl-fit > * { flex-shrink: 0; }
.bl-band { display: flex; justify-content: space-between; align-items: center; gap: 24px; border: 3px solid #111; padding: 8px 18px; font-size: 40px; font-weight: 700; }
.bl-item { display: flex; justify-content: space-between; gap: 24px; padding: ${px(10)} 0; border-top: 1px solid #777; }
.bl-weight { display: flex; align-items: flex-end; gap: 16px; height: 84px; box-sizing: border-box; border: 3px solid #111; padding: 0 18px 12px; font-size: 40px; font-weight: 700; line-height: 1.2; }
.bl-weight > .bl-line { flex: 1; border-bottom: 3px solid #111; }
.bl-write { display: inline-block; width: 120px; border-bottom: 3px solid #111; }
.bl-nw { white-space: nowrap; }
.bl-sub { color: #444; }
@media print {
  html, body { margin: 0; padding: 0; background: #fff; }
  #root, .bl-noprint { display: none !important; }
  .bl-overlay { position: static !important; overflow: visible !important; background: #fff !important; }
  .bl-pages { zoom: 1 !important; }
  .bl-page { border: 0 !important; break-after: page; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  .bl-page:last-child { break-after: auto; }
}`;

/** The largest text that fits the space between the head and the foot. */
function fitText(el: HTMLElement) {
  for (let k = 100; k >= MIN_FIT * 100; k -= 5) {
    el.style.setProperty('--k', String(k / 100));
    if (el.scrollHeight <= el.clientHeight) return;
  }
}

export function BoxLabels({ orders, onClose }: { orders: readonly ProductionOrderRowV2[]; onClose: () => void }) {
  const company = useAuthStore(s => s.company);
  const [today] = useState(() => new Date().toISOString().slice(0, 10));
  const { box, scale } = usePrintOverlay(L.fileName(today), onClose);
  const ids = orders.map(o => o.po_id);
  const ship = usePoShipTo(ids);
  const spec = usePoSpecRows(ids);
  const depots = useFishDepots();
  const depot = depots.data?.find(d => d.is_default && d.is_active);
  const error = ship.error ?? spec.error ?? depots.error;
  const ready = ship.isSuccess && spec.isSuccess && depots.isSuccess;

  const labels = useMemo(() => (ready ? boxLabels(orders, id => ship.data?.get(id)?.site_id) : []), [ready, orders, ship.data]);
  const noAddress = labels.filter(l => l.sheet === 1 && !ship.data?.get(l.head.po_id)?.address).length;

  return createPortal(
    <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={L.title} className="bl-overlay fixed inset-0 z-50 overflow-y-auto overflow-x-hidden bg-white outline-none">
      <style>{CSS}</style>
      <div className="bl-noprint sticky top-0 z-10 border-b px-4 py-3 shadow-sm" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm" style={{ color: 'var(--text)' }}>{ready ? L.summary(labels.length) : th.common.loading}</p>
          <div className="flex gap-2">
            <SecondaryButton onClick={onClose}><X size={15} />{th.common.close}</SecondaryButton>
            <PrimaryButton onClick={() => window.print()} disabled={!ready}><Printer size={15} />{L.print}</PrimaryButton>
          </div>
        </div>
        {noAddress > 0 && <p className="mt-2 text-sm text-fish-warning-ink" role="alert">{L.noAddress(noAddress)}</p>}
        {error && <FormError className="mt-2">{errorMessage(error)}</FormError>}
      </div>
      <div className="bl-pages" style={{ zoom: scale }}>
        {labels.map(l => (
          <Label
            key={l.key} label={l} ship={ship.data?.get(l.head.po_id)} spec={spec.data ?? []}
            sender={company?.name ?? th.fish.moduleName} depot={depot ? [depot.name, depot.address].filter(Boolean).join(' · ') : null} origin={depot?.origin_code ?? null}
          />
        ))}
      </div>
    </div>,
    document.body,
  );
}

function Label({ label: l, ship, spec, sender, depot, origin }: {
  label: BoxLabel<ProductionOrderRowV2>; ship: PoShipTo | undefined; spec: readonly PoSpecRow[];
  sender: string; depot: string | null; origin: string | null;
}) {
  const fit = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const run = () => { if (fit.current) fitText(fit.current); };
    run();
    void document.fonts.ready.then(run);
  }, [l, ship, spec]);
  const contact = [ship?.contact_name, ship?.phone].filter(Boolean).join(' · ');
  const nos = [...new Set(l.items.map(i => i.so_no))];

  return (
    <article className="bl-page" lang="th" aria-label={`${l.head.customer_name} · ${l.head.site_name}`}>
      <header className="bl-head">
        <div style={{ minWidth: 0 }}>
          <div className="bl-sub" style={{ fontSize: 16 }}>{L.from}</div>
          <div style={{ fontSize: 24, fontWeight: 700 }}>{sender}</div>
          {depot && <div style={{ fontSize: 16 }}>{depot}</div>}
        </div>
        {origin && (
          <div style={{ textAlign: 'right', flexShrink: 0 }}>
            <div className="bl-sub" style={{ fontSize: 16 }}>{L.origin}</div>
            <div className="bl-nw" style={{ fontSize: 44, fontWeight: 800, lineHeight: 1.1 }}>{origin}</div>
          </div>
        )}
      </header>

      <div ref={fit} className="bl-fit">
        <div>
          <div className="bl-sub" style={{ fontSize: px(22) }}>{L.to}</div>
          <h2 style={{ fontSize: px(60), fontWeight: 800, lineHeight: 1.4, marginBottom: px(8) }}>{l.head.site_name}</h2>
          <div style={{ fontSize: px(32), fontWeight: 600 }}>{l.head.customer_name}</div>
          {ship?.address && <div style={{ fontSize: px(28), marginTop: px(6) }}>{ship.address}</div>}
          {contact && <div style={{ fontSize: px(28) }}>{contact}</div>}
        </div>
        <div>
          <div className="bl-sub" style={{ fontSize: px(22), marginBottom: px(6) }}>{L.contents}{l.of > 1 && ` (${L.sheet(l.sheet, l.of)})`}</div>
          {l.items.map(o => (
            <div key={o.po_id} className="bl-item">
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: px(30), fontWeight: 700 }}>{o.species} <span className="bl-nw">{o.weight_class}</span></div>
                <div style={{ fontSize: px(20) }}>
                  {SPEC_TIERS.flatMap(t => spec.filter(r => r.po_id === o.po_id && r.tier === t)).map(r => (r.detail ? `${r.name} (${r.detail})` : r.name)).join(' · ')}
                </div>
                <div className="bl-sub" style={{ fontSize: px(18) }}><span className="bl-nw">{o.lot_no}</span> · <span className="bl-nw">{o.po_no}</span></div>
              </div>
              <div className="bl-nw" style={{ fontSize: px(34), fontWeight: 700 }}>{L.pcs(o.pcs)}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="bl-band">
        <span className="bl-nw">{L.date} {fmtDate(l.head.delivery_date)}</span>
        <span className="bl-nw">{L.total(l.pcs)}</span>
      </div>
      <div className="bl-weight">
        <span className="bl-nw">{L.weight}</span><span className="bl-line" /><span className="bl-nw">{L.kg}</span>
      </div>
      <footer style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 24 }}>
        <span className="bl-nw" style={{ fontSize: 34, fontWeight: 700 }}>{L.box} <span className="bl-write" /> / <span className="bl-write" /></span>
        <span className="bl-sub" style={{ fontSize: 16, textAlign: 'right' }}>{nos.map((n, i) => <span key={n}>{i > 0 && ', '}<span className="bl-nw">{n}</span></span>)}</span>
      </footer>
    </article>
  );
}
