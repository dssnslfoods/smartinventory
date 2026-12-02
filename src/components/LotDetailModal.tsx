import { useEffect, useState, useMemo, useRef } from 'react';
import { X, Package, Calendar, Layers, AlertTriangle, Building2 } from 'lucide-react';
import { useLotsForItemWarehouse } from '@/hooks/useSupabaseQuery';
import { formatNumber, formatCurrency, formatDate, formatCompact } from '@/utils/format';

interface Props {
  /** Open when item_code is set; close by setting to null */
  itemCode:    string | null;
  itemName?:   string;
  warehouse:   string | null;
  whsName?:    string;
  snapshotDate?: string;
  onClose:     () => void;
}

/**
 * Drill-down modal showing every lot of a given (item × warehouse).
 *
 * Reuses useLotsForItemWarehouse — already cached if other parts of the
 * app have queried the same key. Sorted FEFO (earliest expire first).
 *
 * Each row shows: batch_num · qty · unit_cost · amount · in_date ·
 * expire_date · days_remaining · color-coded age vs expiry.
 */
export function LotDetailModal({
  itemCode, itemName, warehouse, whsName, snapshotDate, onClose,
}: Props) {
  const open = !!itemCode && !!warehouse;

  /** 'warehouse' = only the clicked warehouse (default, matches the source row)
   *  'all'       = every warehouse this item lives in (executive cross-whs view) */
  const [scope, setScope] = useState<'warehouse' | 'all'>('warehouse');

  // The hook now returns ALL warehouses for the item; we slice client-side.
  const { data: allLots = [], isLoading } = useLotsForItemWarehouse(
    itemCode ?? undefined,
    warehouse ?? undefined,
    snapshotDate,
  );

  // Reset scope each time a new item/warehouse opens.
  const autoScopedKey = useRef<string | null>(null);
  useEffect(() => {
    setScope('warehouse');
    autoScopedKey.current = null;
  }, [itemCode, warehouse]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, onClose]);

  // How many distinct warehouses + a per-scope count for the toggle labels
  const whCount = useMemo(() => new Set(allLots.map(l => l.warehouse)).size, [allLots]);
  const whLots  = useMemo(() => allLots.filter(l => l.warehouse === warehouse), [allLots, warehouse]);
  const lots    = scope === 'all' ? allLots : whLots;
  const hasOtherWarehouses = whCount > 1;
  const showWarehouseCol = scope === 'all';

  // Auto-open the all-warehouses view (once per item/warehouse) when the
  // clicked warehouse holds no lots but the item has lots elsewhere — so
  // clicking a "↗ คลังอื่น" row doesn't land on an empty table.
  useEffect(() => {
    const key = `${itemCode}|${warehouse}`;
    if (autoScopedKey.current === key) return;
    if (allLots.length > 0 && whLots.length === 0) {
      setScope('all');
      autoScopedKey.current = key;
    }
  }, [itemCode, warehouse, allLots.length, whLots.length]);

  if (!open) return null;

  // Compute aggregates (over the lots currently in scope)
  const totalQty = lots.reduce((s, l) => s + Number(l.qty ?? 0), 0);
  const totalVal = lots.reduce((s, l) => s + Number(l.amount ?? 0), 0);
  const today = Date.now();
  const oldestInDays = lots.reduce<number | null>((max, l) => {
    if (!l.in_date) return max;
    const d = Math.floor((today - new Date(l.in_date).getTime()) / 86_400_000);
    return max == null || d > max ? d : max;
  }, null);
  const expiredCount = lots.filter(l => l.days_remaining != null && l.days_remaining < 0).length;
  const expiringSoonCount = lots.filter(l => l.days_remaining != null && l.days_remaining >= 0 && l.days_remaining <= 30).length;
  const hasFefoViolation = oldestInDays != null && oldestInDays >= 180 && lots.length > 1;
  // Value held in OTHER warehouses (for the "show all" nudge)
  const otherWhValue = allLots.filter(l => l.warehouse !== warehouse).reduce((s, l) => s + Number(l.amount ?? 0), 0);
  const otherWhLots  = allLots.length - whLots.length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        className="rounded-xl shadow-2xl w-full max-w-4xl max-h-[90vh] overflow-hidden flex flex-col"
        style={{ backgroundColor: 'var(--bg-card)' }}
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b flex items-center justify-between" style={{ borderColor: 'var(--border)' }}>
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <div className="p-2 rounded-lg" style={{ backgroundColor: 'rgba(31,56,100,0.1)' }}>
              <Layers size={20} style={{ color: 'var(--color-primary)' }} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-mono text-sm font-semibold" style={{ color: 'var(--color-primary-light)' }}>
                  {itemCode}
                </span>
                <span className="text-xs px-2 py-0.5 rounded-full" style={{ backgroundColor: 'var(--bg-alt)', color: 'var(--text-muted)' }}>
                  {scope === 'all'
                    ? `ทุกคลัง (${formatNumber(whCount)})`
                    : `${warehouse}${whsName ? ` — ${whsName}` : ''}`}
                </span>
              </div>
              <p className="text-sm truncate" style={{ color: 'var(--text)' }}>{itemName ?? '—'}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Scope toggle — only meaningful when the item spans >1 warehouse */}
            {hasOtherWarehouses && (
              <div className="flex rounded-lg border overflow-hidden text-xs" style={{ borderColor: 'var(--border)' }}>
                <button
                  onClick={() => setScope('warehouse')}
                  className="px-2.5 py-1.5 transition-colors"
                  style={scope === 'warehouse'
                    ? { backgroundColor: 'var(--color-primary)', color: '#fff' }
                    : { color: 'var(--text-muted)' }}
                  title="แสดงเฉพาะคลังที่เลือก"
                >
                  {warehouse} ({formatNumber(whLots.length)})
                </button>
                <button
                  onClick={() => setScope('all')}
                  className="px-2.5 py-1.5 flex items-center gap-1 transition-colors"
                  style={scope === 'all'
                    ? { backgroundColor: 'var(--color-primary)', color: '#fff' }
                    : { color: 'var(--text-muted)' }}
                  title="แสดงทุกคลังที่ item นี้กระจายอยู่"
                >
                  <Building2 size={12} /> ทุกคลัง ({formatNumber(allLots.length)})
                </button>
              </div>
            )}
            <button onClick={onClose} aria-label="Close" className="p-1.5 rounded hover:bg-[var(--bg-alt)]" style={{ color: 'var(--text-muted)' }}>
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Cross-warehouse nudge — shown only in single-warehouse view when
            the item also lives in other warehouses */}
        {scope === 'warehouse' && hasOtherWarehouses && (
          <button
            onClick={() => setScope('all')}
            className="w-full px-6 py-2 flex items-center gap-2 text-xs text-left hover:underline"
            style={{ backgroundColor: 'rgba(31,56,100,0.05)', borderBottom: '1px solid var(--border)', color: 'var(--color-primary)' }}
          >
            <Building2 size={13} className="flex-shrink-0" />
            <span>
              ℹ️ item นี้ยังมีอีก <strong>{formatNumber(otherWhLots)} lots</strong> ในคลังอื่น
              {' '}รวม <strong>฿{formatCompact(otherWhValue)}</strong> — คลิกเพื่อดูทุกคลัง
            </span>
          </button>
        )}

        {/* Summary strip */}
        <div className="px-6 py-3 border-b grid grid-cols-2 md:grid-cols-5 gap-3" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-alt)' }}>
          <SummaryStat label="Lots"            value={formatNumber(lots.length)} icon={<Layers size={12} />}
                       tip="จำนวน lot (batch) ของรายการนี้ในขอบเขตที่แสดง (คลังเดียว หรือ ทุกคลัง)" />
          <SummaryStat label="Total Qty"       value={formatNumber(totalQty, 2)}
                       sub={lots[0]?.uom ?? ''}
                       tip="ปริมาณคงเหลือรวมของทุก lot ที่แสดง" />
          <SummaryStat label="Total Value"     value={`฿${formatCompact(totalVal)}`} color="#1F3864"
                       tip="มูลค่าคงเหลือรวม = Σ (qty × unit cost) ของทุก lot ที่แสดง" />
          <SummaryStat label="Oldest Lot"
                       value={oldestInDays != null ? `${formatNumber(oldestInDays)}d` : '—'}
                       color={oldestInDays != null && oldestInDays >= 180 ? '#7c3aed'
                            : oldestInDays != null && oldestInDays >= 90  ? '#d97706'
                            :                                                undefined}
                       tip={
                         'Oldest Lot = อายุของ lot ที่ "อยู่ในคลังนานที่สุด"\n\n' +
                         'คำนวณจาก: วันนี้ − วันที่รับเข้า (in_date) ของ lot ที่เก่าที่สุด\n\n' +
                         '⚠️ ไม่ใช่วันที่จะหมดอายุ — lot อาจอยู่นานแต่ยังมี Days Left เหลือเยอะได้\n' +
                         'สี: ม่วง ≥ 180 วัน · ส้ม ≥ 90 วัน\n\n' +
                         'ใช้ดูว่าของค้างคลังนานแค่ไหน → ยิ่งนานยิ่งควรเร่งระบายตาม FEFO'
                       } />
          <SummaryStat label="At Risk"
                       value={`${formatNumber(expiredCount)} + ${formatNumber(expiringSoonCount)}`}
                       sub="หมดแล้ว / ≤30d"
                       color={expiredCount > 0 ? '#dc2626' : expiringSoonCount > 0 ? '#d97706' : undefined}
                       tip={
                         'At Risk = จำนวน lot ที่เสี่ยง (วัดจากวันหมดอายุ ไม่ใช่อายุการเก็บ)\n\n' +
                         '• ตัวเลขซ้าย = lot ที่หมดอายุแล้ว (Days Left < 0)\n' +
                         '• ตัวเลขขวา = lot ที่ใกล้หมดอายุ (Days Left ≤ 30 วัน)\n\n' +
                         'ต่างจาก Oldest Lot: At Risk ดู "เหลือกี่วันถึงหมดอายุ" ' +
                         'ส่วน Oldest Lot ดู "อยู่ในคลังมานานกี่วัน"'
                       } />
        </div>

        {/* FEFO violation banner */}
        {hasFefoViolation && (
          <div className="px-6 py-2.5 flex items-center gap-2 text-xs"
               style={{ backgroundColor: 'rgba(124,58,237,0.08)', borderBottom: '1px solid var(--border)', color: '#7c3aed' }}>
            <AlertTriangle size={14} />
            <span>
              <strong>⚠️ FEFO Violation</strong> — มี lot อายุ {formatNumber(oldestInDays!)} วัน ทั้งที่มี lot ใหม่กว่า
              {scope === 'all' ? ' (รวมทุกคลัง)' : 'ในคลังเดียวกัน'} · ทีมควรหยิบ lot เก่าก่อน
            </span>
          </div>
        )}

        {/* Lot table */}
        <div className="flex-1 overflow-auto">
          {isLoading ? (
            <div className="flex items-center justify-center py-20">
              <div className="w-8 h-8 border-3 border-[var(--color-primary)] border-t-transparent rounded-full animate-spin" />
            </div>
          ) : lots.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center" style={{ color: 'var(--text-muted)' }}>
              <Package size={32} className="opacity-40 mb-2" />
              <p className="text-sm">ไม่มีข้อมูล lot ของรายการนี้</p>
            </div>
          ) : (
            <table className="w-full text-sm min-w-[720px]">
              <thead className="sticky top-0" style={{ backgroundColor: 'var(--bg-card)', boxShadow: '0 1px 0 var(--border)' }}>
                <tr style={{ color: 'var(--text-muted)' }}>
                  <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase">#</th>
                  {showWarehouseCol && <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase">คลัง</th>}
                  <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase">Batch / Lot</th>
                  <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase">Qty</th>
                  <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase">Unit Cost</th>
                  <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase">Value</th>
                  <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase">In Date</th>
                  <th className="px-3 py-2 text-left text-[11px] font-semibold uppercase">Expire Date</th>
                  <th className="px-3 py-2 text-right text-[11px] font-semibold uppercase">Days Left</th>
                </tr>
              </thead>
              <tbody>
                {lots.map((l, idx) => {
                  const daysLeft = l.days_remaining;
                  const inDateDays = l.in_date
                    ? Math.floor((today - new Date(l.in_date).getTime()) / 86_400_000)
                    : null;
                  // Color code days left
                  const daysLeftColor =
                    daysLeft == null   ? 'var(--text-muted)' :
                    daysLeft < 0       ? '#7f1d1d' :
                    daysLeft <= 30     ? '#dc2626' :
                    daysLeft <= 90     ? '#ea580c' :
                    daysLeft <= 180    ? '#65a30d' :
                                          '#16a34a';
                  // Highlight FEFO-violating row (oldest if multiple lots)
                  const isOldestFefoRisk = inDateDays != null && inDateDays >= 180 && lots.length > 1;
                  return (
                    <tr key={l.id} className="border-t" style={{ borderColor: 'var(--border)' }}>
                      <td className="px-3 py-2 text-xs text-center" style={{ color: 'var(--text-muted)' }}>
                        {idx + 1}
                      </td>
                      {showWarehouseCol && (
                        <td className="px-3 py-2 text-xs whitespace-nowrap"
                            style={{ color: l.warehouse === warehouse ? 'var(--color-primary-light)' : 'var(--text-muted)',
                                     fontWeight: l.warehouse === warehouse ? 600 : 400 }}
                            title={l.whs_name ?? l.warehouse}>
                          {l.warehouse}
                        </td>
                      )}
                      <td className="px-3 py-2 text-xs font-mono" style={{ color: 'var(--text)', maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {l.batch_num ?? '—'}
                        {isOldestFefoRisk && (
                          <span
                            className="ml-2 text-[10px] px-1.5 py-0.5 rounded font-bold cursor-help"
                            style={{ backgroundColor: 'rgba(124,58,237,0.12)', color: '#7c3aed' }}
                            title={
                              `OLD: lot นี้อายุ ${formatNumber(inDateDays!)} วัน (≥ 180 วัน) ` +
                              `และมี lot ใหม่กว่าในคลังเดียวกัน → ละเมิด FEFO\n\n` +
                              `ทำไมถึง flag:\n` +
                              `• สินค้าค้างคลังนาน เสี่ยงเสื่อมคุณภาพและใกล้หมดอายุ\n` +
                              `• ทีมหยิบ lot ใหม่ไปก่อนแทนที่จะหยิบ lot นี้\n` +
                              `• กระทบ GMP/HACCP audit\n\n` +
                              `ควรทำอย่างไร:\n` +
                              `• หยิบ lot นี้ออกก่อน (First-Expired-First-Out)\n` +
                              `• ถ้าใกล้หมดอายุมาก → ทำโปรโมชัน clearance\n` +
                              `• ถ้าเลย shelf life → ดำเนินการ write-off ตาม SOP`
                            }
                          >
                            ⚠️ OLD
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-xs text-right tabular-nums">
                        {formatNumber(Number(l.qty ?? 0), 2)}
                        {l.uom && <span className="ml-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>{l.uom}</span>}
                      </td>
                      <td className="px-3 py-2 text-xs text-right tabular-nums" style={{ color: 'var(--text-muted)' }}>
                        {l.unit_cost != null ? formatCurrency(Number(l.unit_cost)) : '—'}
                      </td>
                      <td className="px-3 py-2 text-xs text-right tabular-nums font-semibold">
                        ฿{formatCompact(Number(l.amount ?? 0))}
                      </td>
                      <td className="px-3 py-2 text-xs">
                        <div style={{ color: 'var(--text)' }}>{l.in_date ? formatDate(l.in_date) : '—'}</div>
                        {inDateDays != null && (
                          <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                            <Calendar size={9} className="inline mr-0.5" />
                            {formatNumber(inDateDays)} วันก่อน
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-xs" style={{ color: 'var(--text)' }}>
                        {l.expire_date ? formatDate(l.expire_date) : '—'}
                      </td>
                      <td className="px-3 py-2 text-xs text-right font-semibold tabular-nums" style={{ color: daysLeftColor }}>
                        {daysLeft == null ? '—'
                         : daysLeft < 0   ? `หมด ${formatNumber(Math.abs(daysLeft))}d`
                         :                  `${formatNumber(daysLeft)}d`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer hint + OLD badge legend */}
        <div className="px-6 py-2.5 border-t flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[10px] text-center"
             style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}>
          <span>เรียงตามวันหมดอายุน้อย → มาก (FEFO order)</span>
          <span>·</span>
          <span className="inline-flex items-center gap-1">
            <span className="text-[9px] px-1 py-0.5 rounded font-bold"
                  style={{ backgroundColor: 'rgba(124,58,237,0.12)', color: '#7c3aed' }}>
              ⚠️ OLD
            </span>
            = lot อายุ ≥ 180 วัน + มี lot ใหม่กว่าในคลังเดียวกัน (ละเมิด FEFO)
          </span>
          <span>·</span>
          <span>กด Esc หรือคลิกพื้นที่นอกเพื่อปิด</span>
        </div>
      </div>
    </div>
  );
}

function SummaryStat({ label, value, sub, icon, color, tip }: {
  label: string; value: string; sub?: string; icon?: React.ReactNode; color?: string; tip?: string;
}) {
  return (
    <div className={tip ? 'cursor-help' : undefined} title={tip}>
      <div className="text-[10px] flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
        {icon}<span>{label}</span>
        {tip && <span style={{ opacity: 0.5 }}>ⓘ</span>}
      </div>
      <div className="text-base font-bold tabular-nums" style={{ color: color ?? 'var(--text)' }}>{value}</div>
      {sub && <div className="text-[10px] tabular-nums" style={{ color: 'var(--text-muted)' }}>{sub}</div>}
    </div>
  );
}
