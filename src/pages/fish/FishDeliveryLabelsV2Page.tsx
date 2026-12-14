import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Printer, AlertTriangle, RotateCw, Settings } from 'lucide-react';
import { useLabelRows } from '@/hooks/useFishDeliveriesV2';
import { errorMessage } from '@/lib/errors';
import { fmtDate } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { PrimaryButton, SecondaryButton } from '@/components/fish/FishUi';
import { useFishRole } from '@/hooks/useFishQuery';

// Flow v2, FR2-6.4 — /fish/deliveries/:id/labels: one sticker per box with
// the origin code, the customer (and site) and the delivery date, at the
// company's label size (fish_label_formats, 100 × 75 mm without one). The
// page size is the sticker, so a label printer feeds one per page. Mounted
// outside FishLayout so nothing but the labels reaches the paper.

const D = th.fish.deliveries;
const V = th.fish.deliveriesV2;

/** fn2_label_rows raises E_NOT_FOUND with DETAIL 'origin code' when the default depot has none (v62). */
const isNoOrigin = (e: unknown) =>
  !!e && typeof e === 'object' && String((e as { details?: unknown }).details ?? '') === 'origin code';

export function FishDeliveryLabelsV2Page() {
  const { id } = useParams<{ id: string }>();
  const { data: rows = [], isLoading, error, refetch, isFetching } = useLabelRows(id);
  const isAdmin = useFishRole() === 'admin';

  const toolbar = (
    <div className="lb-noprint flex flex-wrap items-center gap-2" style={{ marginBottom: 16 }}>
      <Link to={`/fish/deliveries/${id}`} className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm border hover:bg-[var(--bg-alt)]" style={{ borderColor: 'var(--border)', color: 'var(--text)' }}>
        <ArrowLeft size={15} />{D.backToNote}
      </Link>
      {rows.length > 0 && <PrimaryButton onClick={() => window.print()}><Printer size={15} />{V.actLabels}</PrimaryButton>}
      {rows.length > 0 && <span className="text-sm" style={{ color: 'var(--text-muted)' }}>{V.labelsTitle(rows.length, rows[0].width_mm, rows[0].height_mm)}</span>}
    </div>
  );

  if (isLoading) return <p className="p-8 text-sm">{th.common.loading}</p>;
  if (error && isNoOrigin(error)) {
    return (
      <div className="p-8 max-w-2xl">
        {toolbar}
        <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 px-5 py-4 space-y-3">
          <p className="flex items-center gap-2 text-base font-semibold text-amber-900"><AlertTriangle size={18} className="text-amber-600" />{V.labelsNoOrigin}</p>
          <ol className="list-decimal pl-5 space-y-1 text-sm text-amber-900">
            {V.labelsSteps.map(step => <li key={step}>{step}</li>)}
          </ol>
          <div className="flex flex-wrap gap-2 pt-1">
            {isAdmin
              ? <Link to="/fish/master/depots" className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-white bg-cyan-600 hover:bg-cyan-700"><Settings size={15} />{V.labelsGoFix}</Link>
              : <span className="text-sm font-medium text-amber-900">{V.labelsAskAdmin}</span>}
            <SecondaryButton onClick={() => { void refetch(); }} disabled={isFetching}><RotateCw size={14} className={isFetching ? 'animate-spin' : undefined} />{V.labelsRetry}</SecondaryButton>
          </div>
        </div>
      </div>
    );
  }
  if (error) {
    const msg = errorMessage(error);
    return <div className="p-8">{toolbar}<p className="text-sm text-red-600" role="alert">{V.labelsFailed}</p><p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>{msg}</p></div>;
  }
  if (rows.length === 0) return <div className="p-8">{toolbar}<p className="text-sm">{D.notFound}</p></div>;

  const w = rows[0].width_mm;
  const h = rows[0].height_mm;
  // Type scales with the sticker so a small label stays readable.
  const base = Math.max(8, Math.min(w, h * 1.4) / 10);
  const css = `
@page { size: ${w}mm ${h}mm; margin: 0; }
.lb-label { width: ${w}mm; height: ${h}mm; box-sizing: border-box; padding: 3mm; background: #fff; color: #111;
  display: flex; flex-direction: column; justify-content: space-between; overflow: hidden; border: 1px dashed #94a3b8;
  font-size: ${base}pt; line-height: 1.2; }
.lb-origin { font-size: ${base * 2.2}pt; font-weight: 800; letter-spacing: 0.02em; }
.lb-customer { font-size: ${base * 1.4}pt; font-weight: 700; overflow-wrap: anywhere; }
@media screen { .lb-wrap { background: #e2e8f0; min-height: 100vh; padding: 24px; } .lb-grid { display: flex; flex-wrap: wrap; gap: 12px; } }
@media print {
  html, body, #root { margin: 0; padding: 0; background: #fff; }
  .lb-noprint { display: none !important; }
  .lb-label { border: none; break-after: page; }
  .lb-label:last-child { break-after: auto; }
}`;

  return (
    <div className="lb-wrap">
      <style>{css}</style>
      {toolbar}
      <div className="lb-grid">
        {rows.map(r => (
          <section key={r.box_no} className="lb-label" aria-label={V.labelBox(r.box_no, r.box_count)}>
            <div className="lb-origin">{r.origin_code}</div>
            <div>
              <div className="lb-customer">{r.customer_name}</div>
              <div>{r.site_name}</div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 4 }}>
              <div><b>{V.labelDate} {fmtDate(r.delivery_date)}</b></div>
              <div style={{ textAlign: 'right', fontSize: `${base * 0.8}pt` }}>
                <div>{V.labelBox(r.box_no, r.box_count)}</div>
                <div style={{ fontFamily: 'monospace' }}>{r.delivery_no}</div>
              </div>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

export default FishDeliveryLabelsV2Page;
