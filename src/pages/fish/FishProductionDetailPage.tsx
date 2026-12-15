import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Loader2, PackageMinus, Scale, CheckCircle2, AlertTriangle } from 'lucide-react';
import { useFishRole } from '@/hooks/useFishQuery';
import {
  useProductionOrders, useProductionOrderProcessing, useIssueFish, useRecordOutput, useCompleteProduction, yieldPct, remainingToIssue,
  type ProductionRow,
} from '@/hooks/useFishProduction';
import { errorMessage } from '@/lib/errors';
import { fmtKg, fmtDate, fmtDateTime } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { SplitList } from '@/components/fish/ProcessingSplitEditor';
import { cn } from '@/utils/format';
import { Modal, Field, PrimaryButton, SecondaryButton, ProdStatusBadge, FormError } from '@/components/fish/FishUi';
import { inputCls, inputStyle, ACCENT } from '@/components/fish/fishUiShared';

// FR-5.2–5.4 on one production order, built for a tablet: one card per line
// with large issue / output buttons, and close at the bottom. The RPCs
// enforce BR-09 and the closing rule (migration_v31 decision 1).

const P = th.fish.production;
type Dialog = { kind: 'issue' | 'output'; line: ProductionRow } | { kind: 'complete' } | null;

export function FishProductionDetailPage() {
  const { id } = useParams<{ id: string }>();
  const role = useFishRole();
  const canWrite = role === 'production' || role === 'admin';
  const { orders, isLoading } = useProductionOrders(id);
  const { data: split = [] } = useProductionOrderProcessing(id);
  const [dialog, setDialog] = useState<Dialog>(null);

  const po = orders.find(o => o.po_id === id);

  if (isLoading) {
    return <div className="flex justify-center py-24"><Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></div>;
  }
  if (!po) {
    return (
      <div>
        <Link to="/fish/production" className="inline-flex items-center gap-1 rounded text-sm mb-3 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fish-ring)]" style={{ color: 'var(--text-muted)' }}>
          <ArrowLeft size={14} /> {P.back}
        </Link>
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{P.notFound}</p>
      </div>
    );
  }

  const live = po.po_status === 'PLANNED' || po.po_status === 'IN_PROGRESS';

  return (
    <div className="space-y-5 max-w-4xl">
      <div>
        <Link to="/fish/production" className="inline-flex items-center gap-1 rounded text-sm mb-3 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fish-ring)]" style={{ color: 'var(--text-muted)' }}>
          <ArrowLeft size={14} /> {P.back}
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-bold font-mono leading-snug" style={{ color: 'var(--text)' }}>{po.po_no}</h1>
              <ProdStatusBadge status={po.po_status} />
            </div>
            <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>
              <span className="font-mono">{po.so_no}</span> · {po.customer_name} · {P.deliveryDate} {fmtDate(po.delivery_date)}
            </p>
            {po.started_at && <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{th.fish.prodStatus.IN_PROGRESS} {fmtDateTime(po.started_at)}</p>}
            {po.completed_at && <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{th.fish.prodStatus.COMPLETED} {fmtDateTime(po.completed_at)}</p>}
          </div>
        </div>
        {!canWrite && <p className="text-xs mt-2 text-fish-warning-ink">{P.readOnly}</p>}
        {po.so_note && <p className="text-sm mt-2" style={{ color: 'var(--text)' }}>{po.so_note}</p>}
      </div>

      {/* v52 — how the order is to be cut, for the whole order (all lots). */}
      <div className="rounded-xl border px-4 py-3" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        <h2 className="text-sm font-semibold mb-2" style={{ color: 'var(--text)' }}>{th.fish.orders.splitTitle}</h2>
        <SplitList
          items={split.map(x => ({ method_id: x.code, name: x.name, qty_kg: x.qty_kg }))}
          capKg={po.lines.reduce((n, l) => n + Math.round(l.planned_qty_kg * 1000), 0) / 1000}
        />
      </div>

      <div className="space-y-3">
        {po.lines.map(l => {
          const left = remainingToIssue(l);
          const y = yieldPct(l);
          return (
            <div key={l.po_line_id} className="rounded-xl border p-4" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-semibold" style={{ color: 'var(--text)' }}>{l.line_no}. {l.species}</p>
                  <p className="text-xs font-mono" style={{ color: 'var(--text-muted)' }}>{l.lot_no} · {l.allocation_no}</p>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{P.lotOnHand(fmtKg(l.lot_on_hand_kg))}</p>
                </div>
                <div className="grid grid-cols-3 gap-4 text-right">
                  <Stat label={P.planned} value={fmtKg(l.planned_qty_kg)} />
                  <Stat label={P.issued}  value={fmtKg(l.issued_qty_kg)} strong />
                  <Stat
                    label={P.output}
                    value={l.output_qty_kg === null ? P.noOutput : fmtKg(l.output_qty_kg)}
                    sub={y === null ? undefined : `${P.yieldPct} ${y.toFixed(1)}%`}
                    warn={y !== null && y > 100}
                  />
                </div>
              </div>
              {l.output_note && <p className="text-xs mt-2" style={{ color: 'var(--text-muted)' }}>{l.output_note}</p>}
              {canWrite && live && (
                <div className="grid grid-cols-2 gap-2 mt-3">
                  <button
                    onClick={() => setDialog({ kind: 'issue', line: l })}
                    disabled={left <= 0}
                    className="flex items-center justify-center gap-1.5 py-3 rounded-lg text-sm font-semibold text-white disabled:opacity-40"
                    style={{ backgroundColor: ACCENT }}
                  >
                    <PackageMinus size={17} />{P.actIssue}{left > 0 ? ` (${fmtKg(left)})` : ''}
                  </button>
                  <button
                    onClick={() => setDialog({ kind: 'output', line: l })}
                    disabled={l.issued_qty_kg <= 0}
                    className="flex items-center justify-center gap-1.5 py-3 rounded-lg text-sm font-semibold border disabled:opacity-40"
                    style={{ borderColor: 'var(--border)', color: 'var(--text)' }}
                  >
                    <Scale size={17} />{P.actOutput}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {canWrite && po.po_status === 'IN_PROGRESS' && (
        <div className="rounded-xl border p-4 space-y-2" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
          {!po.readyToClose && <p className="text-xs text-fish-warning-ink">{P.notReady}</p>}
          <button
            onClick={() => setDialog({ kind: 'complete' })}
            disabled={!po.readyToClose}
            className="w-full flex items-center justify-center gap-2 py-3.5 rounded-lg text-base font-semibold text-white disabled:opacity-40"
            style={{ backgroundColor: '#059669' }}
          >
            <CheckCircle2 size={19} />{P.actComplete}
          </button>
        </div>
      )}

      {dialog?.kind === 'issue'    && <IssueDialog  line={dialog.line} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'output'   && <OutputDialog line={dialog.line} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'complete' && <CompleteDialog poId={po.po_id} poNo={po.po_no} onClose={() => setDialog(null)} />}
    </div>
  );
}

function Stat({ label, value, sub, strong, warn }: { label: string; value: string; sub?: string; strong?: boolean; warn?: boolean }) {
  return (
    <div>
      <span className="block text-[11px]" style={{ color: 'var(--text-muted)' }}>{label}</span>
      <span className={cn('block tabular-nums', strong ? 'text-lg font-bold' : 'text-lg font-semibold')} style={{ color: 'var(--text)' }}>{value}</span>
      {sub && <span className={cn('block text-[11px]', warn ? 'text-fish-warning-ink font-medium' : '')} style={warn ? undefined : { color: 'var(--text-muted)' }}>{sub}</span>}
    </div>
  );
}

function IssueDialog({ line, onClose }: { line: ProductionRow; onClose: () => void }) {
  const issue = useIssueFish();
  const left = remainingToIssue(line);
  const [qty, setQty] = useState(String(left));
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    const n = Number(qty);
    if (!Number.isFinite(n) || n <= 0) { setError(P.qtyPositive); return; }
    if (n > left) { setError(P.qtyOver); return; }
    try { await issue.mutateAsync({ po_line_id: line.po_line_id, qty_kg: n }); onClose(); }
    catch (e) { setError(errorMessage(e)); }
  };
  return (
    <Modal
      title={`${P.issueTitle} · ${line.species}`}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={issue.isPending}>{P.actIssue}</PrimaryButton>
      </>}
    >
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{P.issueBody}</p>
      <Field label={P.issueQty} hint={`${P.remaining} ${fmtKg(left)} · ${P.lotOnHand(fmtKg(line.lot_on_hand_kg))}`}>
        <input type="number" inputMode="decimal" min="0" step="0.001" value={qty} onChange={e => setQty(e.target.value)} className={`${inputCls} text-lg py-3`} style={inputStyle} autoFocus />
      </Field>
      {error && <FormError>{error}</FormError>}
    </Modal>
  );
}

function OutputDialog({ line, onClose }: { line: ProductionRow; onClose: () => void }) {
  const record = useRecordOutput();
  const [qty, setQty] = useState(line.output_qty_kg === null ? '' : String(line.output_qty_kg));
  const [note, setNote] = useState(line.output_note ?? '');
  const [error, setError] = useState<string | null>(null);
  const n = Number(qty);
  const y = qty.trim() !== '' && Number.isFinite(n) && line.issued_qty_kg > 0 ? (n / line.issued_qty_kg) * 100 : null;
  const submit = async () => {
    if (qty.trim() === '' || !Number.isFinite(n) || n < 0) { setError(P.outputNonNeg); return; }
    try { await record.mutateAsync({ po_line_id: line.po_line_id, output_qty_kg: n, note: note.trim() }); onClose(); }
    catch (e) { setError(errorMessage(e)); }
  };
  return (
    <Modal
      title={`${P.outputTitle} · ${line.species}`}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={record.isPending}>{th.common.save}</PrimaryButton>
      </>}
    >
      <Field label={P.output} hint={`${P.issued} ${fmtKg(line.issued_qty_kg)}${y !== null ? ` · ${P.yieldPct} ${y.toFixed(1)}%` : ''}`}>
        <input type="number" inputMode="decimal" min="0" step="0.001" value={qty} onChange={e => setQty(e.target.value)} className={`${inputCls} text-lg py-3`} style={inputStyle} autoFocus />
      </Field>
      {y !== null && y > 100 && (
        <p className="flex gap-2 text-xs text-fish-warning-ink"><AlertTriangle size={14} className="shrink-0 mt-0.5" />{P.yieldHigh}</p>
      )}
      <Field label={P.outputNote}>
        <textarea rows={2} value={note} onChange={e => setNote(e.target.value)} className={inputCls} style={inputStyle} />
      </Field>
      {error && <FormError>{error}</FormError>}
    </Modal>
  );
}

function CompleteDialog({ poId, poNo, onClose }: { poId: string; poNo: string; onClose: () => void }) {
  const complete = useCompleteProduction();
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    try { await complete.mutateAsync(poId); onClose(); } catch (e) { setError(errorMessage(e)); }
  };
  return (
    <Modal
      title={`${P.completeTitle} · ${poNo}`}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={complete.isPending}>{P.actComplete}</PrimaryButton>
      </>}
    >
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{P.completeBody}</p>
      {error && <FormError>{error}</FormError>}
    </Modal>
  );
}

export default FishProductionDetailPage;
