import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Printer } from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import { useDeliveryV2 } from '@/hooks/useFishDeliveriesV2';
import { fmtDate, fmtKg } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { PrimaryButton } from '@/components/fish/FishUi';

// Flow v2, FR2-6.3 — /fish/deliveries/:id/print: one A4 delivery note for one
// schedule, as v1's (794 × 1123 px, @page margin 0), no price and no cost.
// Mounted outside FishLayout so nothing but the sheet reaches the paper.

const D = th.fish.deliveries;
const V = th.fish.deliveriesV2;
const P = th.fish.productionV2;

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
  .dn-sheet { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}`;

export function FishDeliveryPrintV2Page() {
  const { id } = useParams<{ id: string }>();
  const company = useAuthStore(s => s.company);
  const { data: d, isLoading } = useDeliveryV2(id);

  if (isLoading) return <p className="p-8 text-sm">{th.common.loading}</p>;
  if (!d) return <p className="p-8 text-sm">{D.notFound}</p>;

  const left: [string, string][] = [
    [D.customer, [d.customer_name, d.sap_code ? `(${d.sap_code})` : null].filter(Boolean).join(' ')],
    [V.site, d.site_name],
    [D.contact, [d.contact_name, d.phone].filter(Boolean).join(' · ') || '–'],
    [D.address, d.delivery_address ?? '–'],
  ];
  const right: [string, string][] = [
    [D.soNo, d.so_no],
    [D.plannedDate, fmtDate(d.planned_date)],
    [D.route, [d.route_name, d.stop_seq ? `#${d.stop_seq}` : null].filter(Boolean).join(' ') || '–'],
    [D.vehicle, d.vehicle_plate ?? '–'],
    [D.driver, d.driver_name ?? '–'],
    [V.boxes, String(d.box_count)],
  ];
  const block = (rows: [string, string][]) => rows.map(([k, v]) => (
    <div key={k} style={{ display: 'flex', gap: 8, marginBottom: 4 }}>
      <span style={{ width: 96, flexShrink: 0, color: '#555' }}>{k}</span><span style={{ overflowWrap: 'anywhere' }}>{v}</span>
    </div>
  ));
  const spec = [d.tier1, d.tier2, d.tier3].filter(Boolean).join(' / ') || '–';

  return (
    <div className="dn-wrap">
      <style>{PRINT_CSS}</style>
      <div className="dn-noprint flex items-center gap-2">
        <Link to={`/fish/deliveries/${d.id}`} className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm border hover:bg-[var(--bg-alt)]" style={{ borderColor: 'var(--border)', color: 'var(--text)' }}>
          <ArrowLeft size={15} />{D.backToNote}
        </Link>
        <PrimaryButton onClick={() => window.print()}><Printer size={15} />{D.actPrint}</PrimaryButton>
      </div>
      <section className="dn-sheet">
        <header style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '2px solid #111', paddingBottom: 12, marginBottom: 16 }}>
          <div><div style={{ fontSize: 18, fontWeight: 700 }}>{company?.name ?? th.fish.moduleName}</div></div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 20, fontWeight: 700 }}>{D.printTitle}</div>
            <div style={{ fontFamily: 'monospace' }}>{d.delivery_no}</div>
          </div>
        </header>
        <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: 24, marginBottom: 16 }}>
          <div>{block(left)}</div><div>{block(right)}</div>
        </div>
        <table>
          <thead><tr>
            <th>{D.species}</th><th>{D.lot}</th><th>{P.spec}</th><th>{P.packing}</th>
            <th className="num">{V.pcs}</th><th className="num">{V.outputKg}</th>
          </tr></thead>
          <tbody>
            <tr>
              <td>{d.species} {d.weight_class}</td>
              <td style={{ fontFamily: 'monospace', fontSize: 12 }}>{d.lot_no}</td>
              <td>{spec}</td><td>{d.packing ?? '–'}</td>
              <td className="num">{d.pcs}</td>
              <td className="num"><b>{fmtKg(d.output_kg)}</b></td>
            </tr>
          </tbody>
        </table>
        <footer style={{ marginTop: 'auto' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 48, textAlign: 'center', marginBottom: 24 }}>
            {[D.signSender, D.signReceiver].map(s => (
              <div key={s}>
                <div style={{ borderBottom: '1px dotted #333', height: 48 }} />
                <div style={{ marginTop: 6 }}>{s}</div>
                <div style={{ marginTop: 6, color: '#555' }}>{D.signDate} ......../......../............</div>
              </div>
            ))}
          </div>
          <div style={{ textAlign: 'right', fontSize: 12, color: '#555' }}>{D.page(1, 1)}</div>
        </footer>
      </section>
    </div>
  );
}

export default FishDeliveryPrintV2Page;
