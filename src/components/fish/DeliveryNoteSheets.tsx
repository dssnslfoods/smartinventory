import type { Delivery, SoForDelivery } from '@/hooks/useFishDeliveries';
import { fmtDate, fmtKg } from '@/lib/fishFormat';
import { th } from '@/i18n/th';

// FR-6.2 — the printed delivery note: fixed A4 sheets (794 × 1123 px at 96 dpi,
// @page margin 0). No price and no cost. The shipped weight is the production
// output (migration_v32 decision 1). Long orders continue on further sheets.

const D = th.fish.deliveries;
const LINES_PER_PAGE = 14;

const PRINT_CSS = `
@page { size: A4; margin: 0; }
.dn-sheet { width: 794px; height: 1123px; padding: 56px; box-sizing: border-box; background: #fff; color: #111;
  display: flex; flex-direction: column; overflow: hidden; font-size: 14px; }
.dn-sheet table { width: 100%; border-collapse: collapse; }
.dn-sheet th, .dn-sheet td { border: 1px solid #999; padding: 8px 10px; text-align: left; }
.dn-sheet th { background: #f1f5f9; font-weight: 600; }
.dn-sheet .num { text-align: right; font-variant-numeric: tabular-nums; }
@media screen { .dn-wrap { background: #e2e8f0; min-height: 100vh; padding: 24px; display: flex; flex-direction: column; align-items: center; gap: 24px; } }
@media print {
  html, body, #root { margin: 0; padding: 0; background: #fff; }
  .dn-noprint { display: none !important; }
  .dn-sheet { break-after: page; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .dn-sheet:last-child { break-after: auto; }
}`;

export function DeliveryNoteSheets({ delivery, so, companyName, toolbar }: {
  delivery: Delivery;
  so: SoForDelivery;
  companyName: string;
  toolbar?: React.ReactNode;
}) {
  const pages: SoForDelivery['lines'][] = [];
  for (let i = 0; i < Math.max(so.lines.length, 1); i += LINES_PER_PAGE) pages.push(so.lines.slice(i, i + LINES_PER_PAGE));
  const sum = (f: (l: SoForDelivery['lines'][number]) => number) => so.lines.reduce((t, l) => t + f(l), 0);

  const left: [string, string][] = [
    [D.customer, so.customer_name],
    [D.contact, [so.contact_name, so.phone].filter(Boolean).join(' · ') || '–'],
    [D.address, so.delivery_address ?? '–'],
  ];
  const right: [string, string][] = [
    [D.soNo, so.so_no],
    [D.plannedDate, fmtDate(delivery.planned_date)],
    [D.route, [delivery.route_name, delivery.stop_seq ? `#${delivery.stop_seq}` : null].filter(Boolean).join(' ') || '–'],
    [D.vehicle, delivery.vehicle_plate ?? '–'],
    [D.driver, delivery.driver_name ?? '–'],
  ];
  const block = (rows: [string, string][]) => rows.map(([k, v]) => (
    <div key={k} style={{ display: 'flex', gap: 8, marginBottom: 4 }}>
      <span style={{ width: 96, flexShrink: 0, color: '#555' }}>{k}</span><span style={{ overflowWrap: 'anywhere' }}>{v}</span>
    </div>
  ));

  return (
    <div className="dn-wrap">
      <style>{PRINT_CSS}</style>
      {toolbar && <div className="dn-noprint">{toolbar}</div>}
      {pages.map((lines, p) => (
        <section key={p} className="dn-sheet">
          <header style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '2px solid #111', paddingBottom: 12, marginBottom: 16 }}>
            <div><div style={{ fontSize: 18, fontWeight: 700 }}>{companyName}</div></div>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: 20, fontWeight: 700 }}>{D.printTitle}</div>
              <div style={{ fontFamily: 'monospace' }}>{delivery.delivery_no}</div>
            </div>
          </header>
          <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: 24, marginBottom: 16 }}>
            <div>{block(left)}</div><div>{block(right)}</div>
          </div>
          <table>
            <thead><tr><th style={{ width: 40 }}>#</th><th>{D.species}</th><th>{D.lot}</th><th className="num">{D.ordered}</th><th className="num">{D.shipped}</th></tr></thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={l.so_line_id}>
                  <td>{p * LINES_PER_PAGE + i + 1}</td><td>{l.species}</td>
                  <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{l.lot_no}</td>
                  <td className="num">{fmtKg(l.ordered_qty_kg)}</td><td className="num"><b>{fmtKg(l.output_qty_kg)}</b></td>
                </tr>
              ))}
              {p === pages.length - 1 && (
                <tr><td colSpan={3}><b>{D.total}</b></td><td className="num"><b>{fmtKg(sum(l => l.ordered_qty_kg))}</b></td><td className="num"><b>{fmtKg(sum(l => l.output_qty_kg ?? 0))}</b></td></tr>
              )}
            </tbody>
          </table>
          {p === pages.length - 1 && so.so_note && <p style={{ marginTop: 12 }}>{D.note}: {so.so_note}</p>}
          <footer style={{ marginTop: 'auto' }}>
            {p === pages.length - 1 && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 48, textAlign: 'center', marginBottom: 24 }}>
                {[D.signSender, D.signReceiver].map(s => (
                  <div key={s}>
                    <div style={{ borderBottom: '1px dotted #333', height: 48 }} />
                    <div style={{ marginTop: 6 }}>{s}</div>
                    <div style={{ marginTop: 6, color: '#555' }}>{D.signDate} ......../......../............</div>
                  </div>
                ))}
              </div>
            )}
            <div style={{ textAlign: 'right', fontSize: 12, color: '#555' }}>{D.page(p + 1, pages.length)}</div>
          </footer>
        </section>
      ))}
    </div>
  );
}
