import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Printer } from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import { useInvoice } from '@/hooks/useFishInvoices';
import { useDeliveryV2 } from '@/hooks/useFishDeliveriesV2';
import { bahtText } from '@/lib/bahtText';
import { fmtBaht, fmtDate, fmtKg } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { PrimaryButton } from '@/components/fish/FishUi';

// Flow v2, FR2-6.7 — /fish/invoices/:id/print: one A4 invoice for one
// delivery, from the snapshot fn2_issue_invoice stored (v68): weighed pieces
// and kg × price/kg, VAT, total in figures and in Thai words. Mounted outside
// FishLayout, like the delivery note, so only the sheet reaches the paper.

const I = th.fish.invoices;

const PRINT_CSS = `
@page { size: A4; margin: 0; }
.iv-sheet { width: 794px; height: 1123px; padding: 56px; box-sizing: border-box; background: #fff; color: #111;
  display: flex; flex-direction: column; overflow: hidden; font-size: 14px; position: relative; }
.iv-sheet table { width: 100%; border-collapse: collapse; }
.iv-sheet th, .iv-sheet td { border: 1px solid #999; padding: 8px 10px; text-align: left; vertical-align: top; }
.iv-sheet th { background: #f1f5f9; font-weight: 600; }
.iv-sheet .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.iv-void { position: absolute; top: 40%; left: 0; right: 0; text-align: center; font-size: 120px; font-weight: 800;
  color: rgba(220, 38, 38, .22); transform: rotate(-24deg); pointer-events: none; }
@media screen { .iv-wrap { background: #e2e8f0; min-height: 100vh; padding: 24px; display: flex; flex-direction: column; align-items: center; gap: 24px; } }
@media print {
  html, body, #root { margin: 0; padding: 0; background: #fff; }
  .iv-noprint { display: none !important; }
  .iv-sheet { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}`;

export function FishInvoicePrintPage() {
  const { id } = useParams<{ id: string }>();
  const company = useAuthStore(s => s.company);
  const { data: inv, isLoading } = useInvoice(id);
  const { data: d } = useDeliveryV2(inv?.delivery_id);

  if (isLoading) return <p className="p-8 text-sm">{th.common.loading}</p>;
  if (!inv) return <p className="p-8 text-sm">{I.notFound}</p>;

  const left: [string, string][] = [
    [I.billTo, [inv.customer_name, inv.sap_code ? `(${inv.sap_code})` : null].filter(Boolean).join(' ')],
    [I.site, inv.site_name ?? '–'],
    [I.address, inv.bill_address ?? '–'],
  ];
  const right: [string, string][] = [
    [I.issueDate, fmtDate(inv.issue_date)],
    [I.soNo, d?.so_no ?? '–'],
    [I.deliveryNo, d?.delivery_no ?? '–'],
  ];
  const block = (rows: [string, string][]) => rows.map(([k, v]) => (
    <div key={k} style={{ display: 'flex', gap: 8, marginBottom: 4 }}>
      <span style={{ width: 96, flexShrink: 0, color: '#555' }}>{k}</span><span style={{ overflowWrap: 'anywhere' }}>{v}</span>
    </div>
  ));
  const sumRow = (label: string, value: string, strong = false) => (
    <tr key={label}>
      <td colSpan={4} className="num" style={{ border: 'none', fontWeight: strong ? 700 : 400 }}>{label}</td>
      <td className="num" style={{ fontWeight: strong ? 700 : 400 }}>{value}</td>
    </tr>
  );

  return (
    <div className="iv-wrap">
      <style>{PRINT_CSS}</style>
      <div className="iv-noprint flex items-center gap-2">
        <Link to={`/fish/deliveries/${inv.delivery_id}`} className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm border hover:bg-[var(--bg-alt)]" style={{ borderColor: 'var(--border)', color: 'var(--text)' }}>
          <ArrowLeft size={15} />{I.back}
        </Link>
        <PrimaryButton onClick={() => window.print()}><Printer size={15} />{I.actPrint}</PrimaryButton>
      </div>
      <section className="iv-sheet" aria-label={I.printTitle}>
        {inv.status === 'VOID' && <div className="iv-void">{I.voidStamp}</div>}
        <header style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '2px solid #111', paddingBottom: 12, marginBottom: 16 }}>
          <div><div style={{ fontSize: 18, fontWeight: 700 }}>{company?.name ?? th.fish.moduleName}</div></div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 20, fontWeight: 700 }}>{I.printTitle}</div>
            <div style={{ fontFamily: 'monospace' }}>{inv.invoice_no}</div>
          </div>
        </header>
        <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: 24, marginBottom: 16 }}>
          <div>{block(left)}</div><div>{block(right)}</div>
        </div>
        <table>
          <thead><tr>
            <th>{I.item}</th>
            <th className="num">{I.pcs}</th><th className="num">{I.weightKg}</th>
            <th className="num">{I.pricePerKg}</th><th className="num">{I.amount}</th>
          </tr></thead>
          <tbody>
            <tr>
              <td>
                <div>{inv.item_text}</div>
                {inv.spec_text && <div style={{ fontSize: 12, color: '#555', marginTop: 2 }}>{inv.spec_text}</div>}
              </td>
              <td className="num">{inv.pcs}</td>
              <td className="num">{fmtKg(inv.weight_kg)}</td>
              <td className="num">{fmtBaht(inv.price_per_kg)}</td>
              <td className="num">{fmtBaht(inv.subtotal)}</td>
            </tr>
            {sumRow(I.subtotal, fmtBaht(inv.subtotal))}
            {sumRow(I.vat(inv.vat_rate), fmtBaht(inv.vat_amount))}
            {sumRow(I.total, fmtBaht(inv.total), true)}
          </tbody>
        </table>
        <p style={{ marginTop: 12 }}>
          <span style={{ color: '#555' }}>{I.inWords}: </span>
          <b data-testid="invoice-words">({bahtText(inv.total)})</b>
        </p>
        <p style={{ marginTop: 4, fontSize: 12, color: '#555' }}>{I.weightNote}</p>
        <footer style={{ marginTop: 'auto' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 48, textAlign: 'center', marginBottom: 24 }}>
            {[I.signIssuer, I.signReceiver].map(s => (
              <div key={s}>
                <div style={{ borderBottom: '1px dotted #333', height: 48 }} />
                <div style={{ marginTop: 6 }}>{s}</div>
                <div style={{ marginTop: 6, color: '#555' }}>{th.fish.deliveries.signDate} ......../......../............</div>
              </div>
            ))}
          </div>
          <div style={{ textAlign: 'right', fontSize: 12, color: '#555' }}>{th.fish.deliveries.page(1, 1)}</div>
        </footer>
      </section>
    </div>
  );
}

export default FishInvoicePrintPage;
