import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Printer, X } from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import { usePoSpecRows, usePrintWeighSheets, type PoSpecRow, type ProductionOrderRowV2 } from '@/hooks/useFishProductionV2';
import { SPEC_TIERS } from '@/lib/fishOrderDraft';
import { errorMessage } from '@/lib/errors';
import { fmtDate, fmtDateTime } from '@/lib/fishFormat';
import { isOpenOrder } from '@/lib/productionSummary';
import { COLS, packPages, rowsThatFit, sheetBlocks, type SheetBlock } from '@/lib/weighSheet';
import { th } from '@/i18n/th';
import { cn } from '@/utils/format';
import { FormError, PrimaryButton, SecondaryButton } from '@/components/fish/FishUi';

// v76 (FR2-5.7) — the weigh sheet: one entry per production order with a box
// per piece, numbered in light grey, for production to write the weights on.
// No price and no cost. Printing first records it (fn2_print_weigh_sheets):
// the pieces leave the pool and the orders close, once; a reprint records
// nothing. Mounted on <body> over the page, on fixed A4 pages: no order is
// split across pages unless it is larger than one.

const P = th.fish.productionV2;
const W = th.fish.weighSheet;
const TIERS = th.fish.cutOptionMaster.tiers;

const PAGE_W = 794;               // A4 at 96 dpi
const PAGE_H = 1123;
const PAD = 38;                   // 10 mm
const HEAD = 74;
const FOOT = 52;
const GAP = 12;
const CAPACITY = PAGE_H - 2 * PAD - HEAD - FOOT - 2 * GAP;

const CSS = `
@page { size: A4 portrait; margin: 0; }
.ws-page { position: relative; width: ${PAGE_W}px; min-height: ${PAGE_H}px; padding: ${PAD}px; box-sizing: border-box; background: #fff; color: #111; font-size: 12px; line-height: 1.45; }
.ws-page + .ws-page { border-top: 1px dashed #bbb; }
.ws-body { display: flex; flex-direction: column; gap: ${GAP}px; margin-top: ${GAP}px; }
.ws-head { height: ${HEAD}px; box-sizing: border-box; display: flex; justify-content: space-between; gap: 24px; border-bottom: 2px solid #111; }
.ws-foot { position: absolute; left: ${PAD}px; right: ${PAD}px; bottom: ${PAD}px; height: ${FOOT}px; box-sizing: border-box; display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; border-top: 1px solid #999; }
.ws-block { width: ${PAGE_W - 2 * PAD}px; box-sizing: border-box; border: 1px solid #777; padding: 8px 10px 10px; break-inside: avoid; }
.ws-boxes { display: grid; grid-template-columns: repeat(${COLS}, 1fr); gap: 6px; margin-top: 8px; }
.ws-box { height: 44px; border: 1px solid #333; display: flex; align-items: center; justify-content: center; font-size: 22px; font-weight: 600; color: #cfd4da; font-variant-numeric: tabular-nums; }
.ws-sub { color: #555; }
.ws-nw { white-space: nowrap; }
@media print {
  html, body { margin: 0; padding: 0; background: #fff; }
  #root, .ws-noprint { display: none !important; }
  .ws-overlay { position: static !important; overflow: visible !important; background: #fff !important; }
  .ws-pages { zoom: 1 !important; }
  .ws-page { min-height: 0; height: 296.8mm; border: 0 !important; break-after: page; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  .ws-page:last-child { break-after: auto; }
  /* The browser's own print command must not give a sheet nobody recorded. */
  .ws-unrecorded .ws-pages { display: none; }
  .ws-unrecorded .ws-stop { display: block !important; padding: 20mm; font-size: 16px; color: #111; }
}`;

export function WeighSheet({ orders, onClose, onPrinted }: {
  /** as they were when the sheet was opened: printing takes them off the list */
  orders: readonly ProductionOrderRowV2[];
  onClose: () => void;
  onPrinted?: () => void;
}) {
  const company = useAuthStore(s => s.company);
  const profile = useAuthStore(s => s.profile);
  const qc = useQueryClient();
  const spec = usePoSpecRows(orders.map(o => o.po_id));
  const print = usePrintWeighSheets();
  const [recorded, setRecorded] = useState(false);
  const [already, setAlready] = useState(0);   // printed by someone else while this sheet was open
  const [stamp, setStamp] = useState(() => new Date().toISOString());
  const [error, setError] = useState<string | null>(null);

  const specOf = useMemo(() => {
    const m = new Map<string, PoSpecRow[]>();
    for (const r of spec.data ?? []) m.set(r.po_id, [...(m.get(r.po_id) ?? []), r]);
    return m;
  }, [spec.data]);
  const [firstRows, setFirstRows] = useState<Record<number, number>>({});
  const blocks = useMemo(() => sheetBlocks(orders.map(o => o.pcs), firstRows), [orders, firstRows]);

  // Measure every block, with the fonts in place, then lay out the pages. A
  // block a long spec makes taller than a page gives up rows and is measured again.
  const measure = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState<number[][] | null>(null);
  const ready = spec.isSuccess;
  useEffect(() => {
    if (!ready) return;
    let live = true;
    void document.fonts.ready.then(() => {
      if (!live || !measure.current) return;
      const heights = [...measure.current.children].map(c => (c as HTMLElement).offsetHeight);
      const fewer = rowsThatFit(blocks, heights, CAPACITY);
      if (fewer) setFirstRows(prev => ({ ...prev, ...fewer }));
      else setPages(packPages(heights, CAPACITY, GAP));
    });
    return () => { live = false; };
  }, [ready, blocks]);

  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const close = useRef(onClose);
  useEffect(() => { close.current = () => { if (!print.isPending) onClose(); }; });
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const title = document.title;
    const overflow = document.body.style.overflow;
    document.title = W.fileName(new Date().toISOString().slice(0, 10));   // the PDF's suggested name
    document.body.style.overflow = 'hidden';
    box.current?.focus();
    const fit = () => { if (box.current) setScale(box.current.clientWidth / PAGE_W); };
    fit();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    window.addEventListener('resize', fit);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('resize', fit);
      window.removeEventListener('keydown', key);
      document.title = title;
      document.body.style.overflow = overflow;
      before?.focus();
    };
  }, []);

  const fresh = recorded ? [] : orders.filter(o => !o.printed_at);
  const closing = fresh.filter(isOpenOrder);
  const outPcs = closing.reduce((n, o) => n + o.pcs - o.issued_pcs, 0);
  const totalPcs = orders.reduce((n, o) => n + o.pcs, 0);
  const dates = [...new Set(orders.map(o => o.delivery_date))].sort();

  const run = async () => {
    setError(null);
    if (fresh.length > 0) {
      try {
        const first = await print.mutateAsync({ poIds: fresh.map(o => o.po_id) });
        setAlready(fresh.length - first);
      } catch (e) {
        const no = (e as { details?: unknown } | null)?.details;
        setError(W.refused(typeof no === 'string' && no.startsWith('PO-') ? no : null, errorMessage(e)));
        void qc.invalidateQueries({ queryKey: ['fish', 'production-v2'] });
        return;
      }
      onPrinted?.();
    }
    // The paper carries the time it was recorded, so draw it before printing.
    flushSync(() => { setRecorded(true); setStamp(new Date().toISOString()); });
    window.print();
  };

  const block = (b: SheetBlock) => <OrderBlock key={`${b.index}-${b.from}`} order={orders[b.index]} no={b.index + 1} block={b} spec={specOf.get(orders[b.index].po_id) ?? []} />;

  return createPortal(
    <div
      ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={W.title}
      className={cn('ws-overlay fixed inset-0 z-50 overflow-y-auto overflow-x-hidden bg-white outline-none', fresh.length > 0 && 'ws-unrecorded')}
    >
      <style>{CSS}</style>
      <p className="ws-stop hidden">{W.useButton}</p>
      <div className="ws-noprint sticky top-0 z-10 border-b px-4 py-3 shadow-sm" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          {recorded ? (
            <p className="flex items-center gap-1.5 text-sm text-fish-success-ink" role="status"><Check size={15} className="shrink-0" />{W.done(orders.length)}</p>
          ) : (
            <p className="text-sm" style={{ color: 'var(--text)' }}>
              {closing.length > 0 ? W.warn(closing.length, outPcs) : W.reprint}
            </p>
          )}
          <div className="flex gap-2">
            <SecondaryButton onClick={onClose} disabled={print.isPending}><X size={15} />{th.common.close}</SecondaryButton>
            <PrimaryButton onClick={run} busy={print.isPending} disabled={!pages}>
              <Printer size={15} />{closing.length > 0 ? W.printClose(closing.length) : recorded ? W.printAgain : W.print}
            </PrimaryButton>
          </div>
        </div>
        {already > 0 && <p className="mt-2 text-sm text-fish-warning-ink" role="alert">{W.already(already)}</p>}
        {error && <FormError className="mt-2">{error}</FormError>}
        {spec.error && <FormError className="mt-2">{errorMessage(spec.error)}</FormError>}
      </div>

      {!pages && !spec.error && <p className="ws-noprint py-16 text-center text-sm" style={{ color: '#555' }}>{th.common.loading}</p>}
      {ready && !pages && (
        <div ref={measure} aria-hidden className="ws-page ws-noprint" style={{ position: 'absolute', visibility: 'hidden', top: 0, left: 0 }}>
          {blocks.map(block)}
        </div>
      )}
      <div className="ws-pages" style={{ zoom: scale }}>
        {pages?.map((ids, i) => (
          <article key={i} className="ws-page" aria-label={W.page(i + 1, pages.length)}>
            <header className="ws-head">
              <div>
                <div style={{ fontSize: 16, fontWeight: 700 }}>{company?.name ?? th.fish.moduleName}</div>
                <div className="ws-sub">{W.printedBy(profile?.full_name ?? '–', fmtDateTime(stamp))}</div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <h2 style={{ fontSize: 18, fontWeight: 700, lineHeight: 1.3 }}>{W.title}</h2>
                <div>{P.deliveryDate} <span className="ws-nw">{fmtDate(dates[0])}</span>{dates.length > 1 && <> – <span className="ws-nw">{fmtDate(dates[dates.length - 1])}</span></>}</div>
                <div className="ws-sub">{W.totals(orders.length, totalPcs)}</div>
              </div>
            </header>
            <div className="ws-body">{ids.map(n => block(blocks[n]))}</div>
            <footer className="ws-foot">
              <span>{W.weigher} ..............................................</span>
              <span className="ws-nw">{W.weighDate} ......../......../............</span>
              <span className="ws-nw" style={{ fontWeight: 600 }}>{W.page(i + 1, pages.length)}</span>
            </footer>
          </article>
        ))}
      </div>
    </div>,
    document.body,
  );
}

function OrderBlock({ order: o, no, block, spec }: { order: ProductionOrderRowV2; no: number; block: SheetBlock; spec: PoSpecRow[] }) {
  return (
    <section className="ws-block" aria-label={o.po_no}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 15, fontWeight: 700 }}>
            {no}. {o.customer_name} · {o.site_name}{block.from > 1 && ` ${W.continued}`}
          </div>
          <div style={{ fontSize: 13 }}><b>{o.species} {o.weight_class}</b> · {W.lot} <span className="ws-nw">{o.lot_no}</span></div>
        </div>
        <div style={{ textAlign: 'right', flexShrink: 0 }}>
          <div style={{ fontSize: 18, fontWeight: 700, lineHeight: 1.2 }}>{W.pcs(o.pcs)}</div>
          <div className="ws-nw">{P.deliveryDate} {fmtDate(o.delivery_date)}</div>
          <div className="ws-sub ws-nw">{o.po_no} · {o.so_no}</div>
        </div>
      </div>
      {block.from === 1 && (
        <div style={{ marginTop: 4 }}>
          {SPEC_TIERS.map(t => {
            const rows = spec.filter(r => r.tier === t);
            return rows.length === 0 ? null : (
              <span key={t} style={{ marginRight: 14, display: 'inline-block' }}>
                <span className="ws-sub">{TIERS[t]}:</span> {rows.map(r => (r.detail ? `${r.name} (${r.detail})` : r.name)).join(', ')}
              </span>
            );
          })}
        </div>
      )}
      <div className="ws-boxes">
        {Array.from({ length: block.to - block.from + 1 }, (_, i) => <div key={i} className="ws-box">{block.from + i}</div>)}
      </div>
      {block.last && (
        <div style={{ marginTop: 8, textAlign: 'right' }}>{W.total} ........................... {W.kg}</div>
      )}
    </section>
  );
}
