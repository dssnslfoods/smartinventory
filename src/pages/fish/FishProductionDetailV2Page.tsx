import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ArrowLeft, Loader2, Scale, PackageMinus, CheckCircle2, Pencil } from 'lucide-react';
import {
  useProductionOrderV2, usePieceWeights, useWeigh, useUpdateWeight, useIssueV2, useRecordOutputV2,
  useCompleteProductionV2, type PieceWeight, type ProductionOrderRowV2, usePoSpecRows,
} from '@/hooks/useFishProductionV2';
import { REQUIRED_TIERS, SPEC_TIERS } from '@/lib/fishOrderDraft';
import { useFishRole } from '@/hooks/useFishQuery';
import { errorMessage } from '@/lib/errors';
import { fmtDate, fmtKg } from '@/lib/fishFormat';
import { parseKg } from '@/lib/lotPlan';
import { canComplete, canIssue, canRecordOutput, canWeigh, parseByproduct } from '@/lib/fishProductionV2';
import { th } from '@/i18n/th';
import { Field, Modal, PrimaryButton, ProdStatusBadge, SecondaryButton, FormError } from '@/components/fish/FishUi';
import { inputCls, inputStyle } from '@/components/fish/fishUiShared';

// Flow v2, FR2-5.2–5.5 — one production order: weigh each piece (Enter for
// the next), issue the weighed pieces from the pool, record output and
// by-product, and close. No price on this page. production and admin act;
// ho_sales and executive watch. The RPCs check the same rules again.

const P = th.fish.productionV2;
const TIERS = th.fish.cutOptionMaster.tiers;

export function FishProductionDetailV2Page() {
  const { id } = useParams<{ id: string }>();
  // Back to the list as it was left: its view and its filter.
  const from = (useLocation().state as { list?: { search?: string; filter?: unknown } } | null)?.list;
  const backTo = { to: { pathname: '/fish/production', search: from?.search ?? '' }, state: from?.filter };
  const role = useFishRole();
  const { data: po, isLoading } = useProductionOrderV2(id);
  const { data: weights = [], isSuccess: weightsLoaded } = usePieceWeights(id);
  const { data: specRows = [] } = usePoSpecRows(id ? [id] : []);
  const [editing, setEditing] = useState<PieceWeight | null>(null);
  const [issuing, setIssuing] = useState(false);
  const [completing, setCompleting] = useState(false);
  const issue = useIssueV2();
  const complete = useCompleteProductionV2();

  if (isLoading) {
    return <div className="flex items-center justify-center py-24"><Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></div>;
  }
  if (!po) {
    return (
      <div>
        <Link {...backTo} className="inline-flex items-center gap-1 rounded text-sm mb-3 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fish-ring)]" style={{ color: 'var(--text-muted)' }}><ArrowLeft size={14} /> {P.back}</Link>
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{P.notFound}</p>
      </div>
    );
  }

  const acts = role === 'production' || role === 'admin';
  const unissued = weights.filter(w => !w.issued_at);
  const unissuedKg = unissued.reduce((s, w) => s + w.weight_kg, 0);
  const isAdmin = role === 'admin';
  const editable = (w: PieceWeight) =>
    acts && po.status !== 'CANCELLED' && (w.issued_at ? isAdmin : po.status !== 'COMPLETED');

  return (
    <div className="max-w-4xl space-y-5">
      <Link {...backTo} className="inline-flex items-center gap-1 text-sm hover:underline" style={{ color: 'var(--text-muted)' }}>
        <ArrowLeft size={14} /> {P.back}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-bold font-mono leading-snug" style={{ color: 'var(--text)' }}>{po.po_no}</h1>
            <ProdStatusBadge status={po.status} />
          </div>
          <p className="text-sm mt-1" style={{ color: 'var(--text)' }}>
            {po.customer_name} · {po.site_name} · {P.deliveryDate} {fmtDate(po.delivery_date)}
          </p>
          <p className="text-xs mt-0.5 font-mono" style={{ color: 'var(--text-muted)' }}>{P.soNo} {po.so_no}</p>
        </div>
        {acts && canComplete(po) && (
          <PrimaryButton onClick={() => setCompleting(true)}><CheckCircle2 size={15} />{P.complete}</PrimaryButton>
        )}
      </div>

      <section className="rounded-xl border p-5 grid sm:grid-cols-2 gap-4" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }} aria-label={P.spec}>
        <div>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{P.group}</p>
          <p className="font-medium" style={{ color: 'var(--text)' }}><span className="font-mono">{po.lot_no}</span> · {po.species} {po.weight_class}</p>
          <p className="text-sm" style={{ color: 'var(--text)' }}>{P.pcs} {po.pcs}</p>
        </div>
        <dl className="grid grid-cols-2 gap-2 text-sm">
          {SPEC_TIERS.map(t => {
            const rows = specRows.filter(r => r.tier === t);
            if (rows.length === 0 && !REQUIRED_TIERS.includes(t)) return null;
            return (
              <SpecRow key={t} label={TIERS[t]}
                value={rows.length ? rows.map(r => (r.detail ? `${r.name} — ${r.detail}` : r.name)).join(', ') : null} />
            );
          })}
        </dl>
      </section>

      <section className="rounded-xl border" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }} aria-label={P.weighTitle}>
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b" style={{ borderColor: 'var(--border)' }}>
          <div>
            <h2 className="font-semibold" style={{ color: 'var(--text)' }}>{P.weighTitle}</h2>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {P.weighedSum(po.weighed_pcs, fmtKg(po.weighed_kg))} / {po.pcs} · {P.issuedSum(po.issued_pcs, fmtKg(po.issued_kg))}
            </p>
          </div>
          {acts && canIssue(po) && weightsLoaded && (
            <PrimaryButton onClick={() => setIssuing(true)}><PackageMinus size={15} />{P.issue(unissued.length)}</PrimaryButton>
          )}
        </div>
        {acts && canWeigh(po) && <WeighForm poId={po.po_id} />}
        {acts && !canWeigh(po) && po.status !== 'CANCELLED' && po.weighed_pcs >= po.pcs && (
          <p className="px-5 py-3 text-sm text-emerald-600">{P.allWeighed}</p>
        )}
        {weights.length === 0 ? (
          <p className="px-5 py-4 text-sm" style={{ color: 'var(--text-muted)' }}>{P.noWeights}</p>
        ) : (
          <table className="w-full text-sm border-t" style={{ borderColor: 'var(--border)' }}>
            <thead>
              <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                <th className="px-5 py-2 text-left text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{P.seq}</th>
                <th className="px-3 py-2 text-right text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{P.weightKg}</th>
                <th className="px-3 py-2 text-left text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{th.fish.production.status}</th>
                <th className="px-5 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
              {weights.map(w => (
                <tr key={w.id}>
                  <td className="px-5 py-2 tabular-nums" style={{ color: 'var(--text)' }}>{w.seq}</td>
                  <td className="px-3 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtKg(w.weight_kg)}</td>
                  <td className="px-3 py-2 text-xs" style={{ color: w.issued_at ? 'var(--fish-success-ink)' : 'var(--text-muted)' }}>{w.issued_at ? P.issued : P.notIssued}</td>
                  <td className="px-5 py-1.5 text-right">
                    {editable(w) && (
                      <button type="button" onClick={() => setEditing(w)} className="inline-flex items-center gap-1 text-xs hover:underline" style={{ color: 'var(--text-muted)' }} aria-label={`${P.edit} ${w.seq}`}>
                        <Pencil size={12} />{P.edit}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {(canRecordOutput(po) || po.output_kg !== null) && (
        <OutputSection po={po} canEdit={acts && canRecordOutput(po)} />
      )}
      {acts && po.status === 'IN_PROGRESS' && !canComplete(po) && (
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{P.completeNeed}</p>
      )}

      {editing && <EditWeightDialog weight={editing} onClose={() => setEditing(null)} />}
      {issuing && (
        <ConfirmDialog
          title={P.issueTitle} body={P.issueBody(unissued.length, fmtKg(unissuedKg))} action={P.issue(unissued.length)}
          m={issue} poId={po.po_id} onClose={() => setIssuing(false)}
        />
      )}
      {completing && (
        <ConfirmDialog
          title={P.completeTitle} body={P.completeBody} action={P.complete}
          m={complete} poId={po.po_id} onClose={() => setCompleting(false)}
        />
      )}
    </div>
  );
}

function SpecRow({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <dt className="text-xs" style={{ color: 'var(--text-muted)' }}>{label}</dt>
      <dd style={{ color: 'var(--text)' }}>{value ?? P.none}</dd>
    </div>
  );
}

/** One input; Enter saves the piece and clears for the next. */
function WeighForm({ poId }: { poId: string }) {
  const weigh = useWeigh();
  const [kg, setKg] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const n = parseKg(kg);
    if (n === null) { setError(P.kgInvalid); return; }
    setError(null);
    try {
      await weigh.mutateAsync({ poId, kg: n });
      setKg('');
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <form
      className="px-5 py-4 flex flex-wrap items-end gap-3"
      onSubmit={e => { e.preventDefault(); void submit(); }}
    >
      <div className="w-48">
        <Field label={P.pieceKg} hint={P.weighHint}>
          <input
            inputMode="decimal" value={kg} onChange={e => setKg(e.target.value)} autoFocus
            className={`${inputCls} text-right text-lg py-2.5`} style={inputStyle} aria-label={P.pieceKg}
          />
        </Field>
      </div>
      <div className="mb-5">
        <PrimaryButton type="submit" busy={weigh.isPending}><Scale size={15} />{P.weigh}</PrimaryButton>
      </div>
      {error && <FormError className="w-full">{error}</FormError>}
    </form>
  );
}

function OutputSection({ po, canEdit }: { po: ProductionOrderRowV2; canEdit: boolean }) {
  const save = useRecordOutputV2();
  const [out, setOut] = useState(po.output_kg === null ? '' : String(po.output_kg));
  const [by, setBy] = useState(po.byproduct_kg === null ? '' : String(po.byproduct_kg));
  const [note, setNote] = useState(po.output_note ?? '');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const submit = async () => {
    const o = parseKg(out);
    const b = parseByproduct(by);
    if (o === null || b === undefined) { setMsg({ ok: false, text: P.outputInvalid }); return; }
    setMsg(null);
    try {
      await save.mutateAsync({ poId: po.po_id, outputKg: o, byproductKg: b, note });
      setMsg({ ok: true, text: P.outputSaved });
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    }
  };

  return (
    <section className="rounded-xl border p-5 space-y-3" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }} aria-label={P.outputTitle}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-semibold" style={{ color: 'var(--text)' }}>{P.outputTitle}</h2>
        {po.yield_pct !== null && (
          <span className="text-sm tabular-nums" style={{ color: 'var(--text)' }}>{P.yield} {po.yield_pct.toFixed(2)}%</span>
        )}
      </div>
      <div className="grid sm:grid-cols-3 gap-3">
        <Field label={P.outputKg}>
          <input inputMode="decimal" value={out} onChange={e => setOut(e.target.value)} disabled={!canEdit} className={`${inputCls} text-right`} style={inputStyle} />
        </Field>
        <Field label={P.byproductKg}>
          <input inputMode="decimal" value={by} onChange={e => setBy(e.target.value)} disabled={!canEdit} className={`${inputCls} text-right`} style={inputStyle} />
        </Field>
        <Field label={P.outputNote}>
          <input value={note} onChange={e => setNote(e.target.value)} disabled={!canEdit} className={inputCls} style={inputStyle} />
        </Field>
      </div>
      {msg && <p className={`text-xs ${msg.ok ? 'text-fish-success-ink' : 'text-fish-danger-ink'}`} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
      {canEdit && (
        <div className="flex justify-end">
          <PrimaryButton onClick={submit} busy={save.isPending}>{P.saveOutput}</PrimaryButton>
        </div>
      )}
    </section>
  );
}

function EditWeightDialog({ weight, onClose }: { weight: PieceWeight; onClose: () => void }) {
  const save = useUpdateWeight();
  const [kg, setKg] = useState(String(weight.weight_kg));
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    const n = parseKg(kg);
    if (n === null) { setError(P.kgInvalid); return; }
    setError(null);
    try {
      await save.mutateAsync({ weightId: weight.id, kg: n });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <Modal
      title={P.editTitle(weight.seq)}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={save.isPending}>{th.common.save}</PrimaryButton>
      </>}
    >
      {weight.issued_at && <p className="text-sm text-amber-600">{P.editIssued}</p>}
      <Field label={P.weightKg}>
        <input inputMode="decimal" value={kg} onChange={e => setKg(e.target.value)} className={`${inputCls} text-right`} style={inputStyle} autoFocus />
      </Field>
      {error && <FormError>{error}</FormError>}
    </Modal>
  );
}

function ConfirmDialog({
  title, body, action, m, poId, onClose,
}: {
  title: string; body: string; action: string;
  m: { mutateAsync: (v: { poId: string }) => Promise<void>; isPending: boolean };
  poId: string; onClose: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setError(null);
    try {
      await m.mutateAsync({ poId });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.close}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={m.isPending}>{action}</PrimaryButton>
      </>}
    >
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{body}</p>
      {error && <FormError>{error}</FormError>}
    </Modal>
  );
}

export default FishProductionDetailV2Page;
