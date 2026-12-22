import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import { useDeliveriesV2 } from '@/hooks/useFishDeliveriesV2';
import { dailyReport } from '@/lib/deliveryReport';
import { errorMessage } from '@/lib/errors';
import { fmtDate, fmtDateTime, fmtKg } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { FormError, PrimaryButton, SecondaryButton } from '@/components/fish/FishUi';

// Flow v2 — the daily transport report on A4: the day's deliveries that have a
// stop order, by route, with no price and no cost. It lies over the page and
// is mounted on <body>, so hiding #root leaves only the sheet on the paper.
// The table flows over as many pages as it needs, its header on each.

const D = th.fish.deliveries;
const V = th.fish.deliveriesV2;
const R = th.fish.routeReport;

const CSS = `
@page { size: A4; margin: 12mm; }
.rr-sheet { width: 794px; min-height: 1123px; margin: 0 auto; padding: 45px; box-sizing: border-box; background: #fff; color: #111; font-size: 12px; line-height: 1.5; }
.rr-sheet table { width: 100%; border-collapse: collapse; table-layout: fixed; }
.rr-sheet th, .rr-sheet td { border: 1px solid #999; padding: 5px 6px; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
.rr-sheet th { background: #f1f5f9; font-weight: 600; }
.rr-sheet .num { text-align: right; font-variant-numeric: tabular-nums; }
.rr-sheet .sub { color: #555; }
.rr-sheet tr, .rr-keep { break-inside: avoid; }
.rr-sheet .rr-total { break-before: avoid; font-weight: 700; }
.rr-sheet .doc { white-space: nowrap; }
.rr-sheet h3 { break-after: avoid; }
@media print {
  html, body { margin: 0; padding: 0; background: #fff; }
  #root, .rr-noprint { display: none !important; }
  .rr-overlay { position: static !important; overflow: visible !important; padding: 0 !important; background: #fff !important; }
  .rr-sheet { width: auto; min-height: 0; padding: 0 1px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}`;

export function DailyRouteReport({ date, route, onClose }: { date: string; route: string; onClose: () => void }) {
  const company = useAuthStore(s => s.company);
  const profile = useAuthStore(s => s.profile);
  const { data = [], error, refetch } = useDeliveriesV2();
  // Read again on opening: the order may have been saved a moment ago.
  const [printedAt, setPrintedAt] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void refetch().then(() => { if (live) setPrintedAt(new Date().toISOString()); });
    return () => { live = false; };
  }, [refetch]);

  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const title = document.title;
    const overflow = document.body.style.overflow;
    document.title = R.fileName(date, route);        // the PDF's suggested name
    document.body.style.overflow = 'hidden';
    box.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('keydown', key);
      document.title = title;
      document.body.style.overflow = overflow;
      before?.focus();
    };
  }, [date, route]);

  const r = dailyReport(data, date, route);
  const summary: [string, string][] = [
    [R.routes, String(r.routes.filter(g => g.route !== null).length)], [R.stops, String(r.totals.stops)], [R.boxes, String(r.totals.boxes)],
    [V.pcs, String(r.totals.pcs)], [R.kg, fmtKg(r.totals.kg)],
  ];

  return createPortal(
    <div
      ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={R.title}
      className="rr-overlay fixed inset-0 z-50 overflow-auto p-4 sm:p-6 outline-none"
      style={{ backgroundColor: 'var(--bg-alt)' }}
    >
      <style>{CSS}</style>
      <div className="rr-noprint sticky left-0 mb-4 flex flex-wrap items-center justify-center gap-2">
        <SecondaryButton onClick={onClose}><X size={15} />{R.close}</SecondaryButton>
        <PrimaryButton onClick={() => window.print()} disabled={!printedAt || !!error || r.totals.stops === 0}>
          <Printer size={15} />{R.print}
        </PrimaryButton>
      </div>
      {error ? (
        <FormError className="rr-noprint mx-auto max-w-md">{errorMessage(error)}</FormError>
      ) : !printedAt ? (
        <p className="text-center text-sm" style={{ color: 'var(--text-muted)' }}>{th.common.loading}</p>
      ) : (
        <article className="rr-sheet">
          <header style={{ display: 'flex', justifyContent: 'space-between', gap: 24, borderBottom: '2px solid #111', paddingBottom: 10, marginBottom: 12 }}>
            <div>
              <div style={{ fontSize: 17, fontWeight: 700 }}>{company?.name ?? th.fish.moduleName}</div>
              <div className="sub">{R.printedBy(profile?.full_name ?? '–', fmtDateTime(printedAt))}</div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <h2 style={{ fontSize: 18, fontWeight: 700 }}>{R.title}</h2>
              <div style={{ fontSize: 14 }}>{D.plannedDate} {fmtDate(date)} · {route || R.allRoutes}</div>
            </div>
          </header>

          <dl style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', border: '1px solid #999', marginBottom: 14 }}>
            {summary.map(([k, v], i) => (
              <div key={k} style={{ padding: '6px 10px', borderLeft: i ? '1px solid #999' : undefined }}>
                <dt className="sub">{k}</dt>
                <dd style={{ fontSize: 16, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{v}</dd>
              </div>
            ))}
          </dl>

          {r.routes.length === 0 && <p style={{ padding: '24px 0', textAlign: 'center' }}>{R.empty}</p>}
          {r.routes.map(g => (
            <section key={g.route ?? ''} aria-label={g.route ?? R.noRoute} style={{ marginBottom: 16 }}>
              <h3 style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>
                {D.route}: {g.route ?? R.noRoute}
                <span className="sub" style={{ fontSize: 12, fontWeight: 400 }}>
                  {' '}· {D.vehicle} {g.vehicles.join(', ') || '–'} · {D.driver} {g.drivers.join(', ') || '–'}
                </span>
              </h3>
              <table>
                <colgroup>
                  {[7, 18, 28, 15, 5.5, 8.5, 6.5, 11.5].map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}
                </colgroup>
                <thead><tr>
                  <th className="num">{R.seq}</th><th>{R.docs}</th><th>{R.customer}</th><th>{R.fish}</th>
                  <th className="num">{R.pcs}</th><th className="num">{R.kgShort}</th><th className="num">{R.boxShort}</th><th>{D.status}</th>
                </tr></thead>
                <tbody>
                  {g.rows.map(d => (
                    <tr key={d.id}>
                      <td className="num"><b>{d.stop_seq}</b></td>
                      <td className="doc">{d.delivery_no}<div className="sub">{d.so_no}</div></td>
                      <td>
                        <b>{d.customer_name} · {d.site_name}</b>
                        <div>{d.delivery_address ?? '–'}</div>
                        {(d.contact_name || d.phone) && <div className="sub">{[d.contact_name, d.phone].filter(Boolean).join(' · ')}</div>}
                      </td>
                      <td>{d.species} {d.weight_class}{d.packing && <div className="sub">{d.packing}</div>}</td>
                      <td className="num">{d.pcs}</td>
                      <td className="num">{fmtKg(d.output_kg)}</td>
                      <td className="num">{d.box_count}</td>
                      <td>{th.fish.deliveryStatus[d.status]}</td>
                    </tr>
                  ))}
                  <tr className="rr-total">
                    <td colSpan={4}>{R.routeTotal(g.totals.stops)}</td>
                    <td className="num">{g.totals.pcs}</td>
                    <td className="num">{fmtKg(g.totals.kg)}</td>
                    <td className="num">{g.totals.boxes}</td>
                    <td />
                  </tr>
                </tbody>
              </table>
            </section>
          ))}

          {(r.unrouted > 0 || r.failed > 0) && (
            <p className="rr-keep" style={{ marginBottom: 12 }}>
              {[r.unrouted > 0 && R.unrouted(r.unrouted), r.failed > 0 && R.failed(r.failed)].filter(Boolean).join(' · ')}
            </p>
          )}
          <footer className="rr-keep" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 48, textAlign: 'center', marginTop: 28 }}>
            {[R.signBy, R.signCheck].map(s => (
              <div key={s}>
                <div style={{ borderBottom: '1px dotted #333', height: 36 }} />
                <div style={{ marginTop: 4 }}>{s}</div>
                <div className="sub">{D.signDate} ......../......../............</div>
              </div>
            ))}
          </footer>
        </article>
      )}
    </div>,
    document.body,
  );
}
