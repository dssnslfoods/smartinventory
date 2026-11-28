import { Fragment, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Loader2, Shield, Search } from 'lucide-react';
import { useFishAuditLog, type FishAuditRow } from '@/hooks/useFishQuery';
import { cn } from '@/utils/format';
import { th } from '@/i18n/th';

const ACTION_STYLE: Record<string, string> = {
  INSERT: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
  UPDATE: 'bg-amber-100  text-amber-700  dark:bg-amber-900/40  dark:text-amber-300',
  DELETE: 'bg-red-100    text-red-700    dark:bg-red-900/40    dark:text-red-300',
};

function fmt(iso: string): string {
  return new Date(iso).toLocaleString('th-TH', {
    timeZone: 'Asia/Bangkok',
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}

/**
 * Columns that changed between old_data and new_data. Showing only these keeps
 * an UPDATE row readable — the full JSON of a wide table buries the one field
 * that actually moved.
 */
function changedKeys(row: FishAuditRow): string[] {
  if (!row.old_data || !row.new_data) return [];
  const keys = new Set([...Object.keys(row.old_data), ...Object.keys(row.new_data)]);
  return [...keys].filter(k => {
    if (k === 'updated_at') return false;   // always moves, never interesting
    return JSON.stringify(row.old_data?.[k]) !== JSON.stringify(row.new_data?.[k]);
  });
}

function show(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function FishAuditLogPage() {
  const { data: rows = [], isLoading } = useFishAuditLog();
  const [search, setSearch]     = useState('');
  const [tableFilter, setTable] = useState('');
  const [expanded, setExpanded] = useState<Set<number>>(new Set());

  const tables = useMemo(
    () => [...new Set(rows.map(r => r.table_name))].sort(),
    [rows]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(r => {
      if (tableFilter && r.table_name !== tableFilter) return false;
      if (!q) return true;
      return (
        r.table_name.toLowerCase().includes(q) ||
        r.action.toLowerCase().includes(q) ||
        (r.record_id ?? '').toLowerCase().includes(q) ||
        JSON.stringify(r.new_data ?? {}).toLowerCase().includes(q)
      );
    });
  }, [rows, search, tableFilter]);

  const toggle = (id: number) => {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  return (
    <div>
      <div className="mb-5">
        <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>Audit Log</h1>
        <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>
          ทุกการเปลี่ยนแปลงข้อมูลในโมดูล {th.fish.moduleName} (SRS BR-12) — เห็นได้เฉพาะผู้ดูแลระบบ
        </p>
      </div>

      {/* ── Filters ── */}
      <div className="flex flex-wrap gap-2 mb-4">
        <div className="relative flex-1 min-w-[14rem] max-w-sm">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder={`${th.common.search} ตาราง การกระทำ หรือข้อมูล`}
            className="w-full pl-9 pr-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-cyan-500/30"
            style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text)' }}
          />
        </div>
        <select
          value={tableFilter}
          onChange={e => setTable(e.target.value)}
          className="px-3 py-2 rounded-lg border text-sm outline-none"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text)' }}
        >
          <option value="">ทุกตาราง</option>
          {tables.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
      </div>

      {/* ── Table ── */}
      <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} />
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-2">
            <Shield size={30} style={{ color: 'var(--text-muted)' }} />
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
              {rows.length === 0 ? 'ยังไม่มีรายการ Audit' : th.common.noData}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                  {['', 'เวลา', 'ตาราง', 'การกระทำ', 'ฟิลด์ที่เปลี่ยน'].map((h, i) => (
                    <th
                      key={i}
                      className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wider whitespace-nowrap"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {filtered.map(r => {
                  const isOpen = expanded.has(r.id);
                  const changed = changedKeys(r);
                  return (
                    <Fragment key={r.id}>
                      <tr
                        onClick={() => toggle(r.id)}
                        className="cursor-pointer hover:bg-[var(--bg-alt)] transition-colors"
                      >
                        <td className="px-3 py-2.5" style={{ color: 'var(--text-muted)' }}>
                          {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap text-xs" style={{ color: 'var(--text-muted)' }}>
                          {fmt(r.at)}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap" style={{ color: 'var(--text)' }}>
                          {r.table_name}
                        </td>
                        <td className="px-3 py-2.5">
                          <span className={cn('px-2 py-0.5 rounded-full text-xs font-medium', ACTION_STYLE[r.action] ?? '')}>
                            {r.action}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-xs" style={{ color: 'var(--text-muted)' }}>
                          {r.action === 'UPDATE'
                            ? (changed.length > 0 ? changed.join(', ') : 'ไม่มีการเปลี่ยนแปลงที่บันทึก')
                            : '—'}
                        </td>
                      </tr>

                      {isOpen && (
                        <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                          <td colSpan={5} className="px-6 py-4">
                            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs mb-3">
                              <dt style={{ color: 'var(--text-muted)' }}>Record ID</dt>
                              <dd className="font-mono break-all" style={{ color: 'var(--text)' }}>{r.record_id ?? '—'}</dd>
                              <dt style={{ color: 'var(--text-muted)' }}>ผู้ทำรายการ</dt>
                              <dd className="font-mono break-all" style={{ color: 'var(--text)' }}>{r.user_id ?? 'ระบบ'}</dd>
                            </dl>

                            {r.action === 'UPDATE' && changed.length > 0 ? (
                              <table className="text-xs w-full max-w-2xl">
                                <thead>
                                  <tr>
                                    {['ฟิลด์', 'ค่าเดิม', 'ค่าใหม่'].map(h => (
                                      <th key={h} className="text-left pb-1.5 font-semibold" style={{ color: 'var(--text-muted)' }}>{h}</th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody>
                                  {changed.map(k => (
                                    <tr key={k}>
                                      <td className="pr-4 py-0.5 font-mono" style={{ color: 'var(--text)' }}>{k}</td>
                                      <td className="pr-4 py-0.5 break-all" style={{ color: 'var(--text-muted)' }}>{show(r.old_data?.[k])}</td>
                                      <td className="py-0.5 break-all" style={{ color: 'var(--text)' }}>{show(r.new_data?.[k])}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            ) : (
                              <pre
                                className="text-xs p-3 rounded-lg overflow-x-auto max-w-2xl"
                                style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text)' }}
                              >
                                {JSON.stringify(r.new_data ?? r.old_data ?? {}, null, 2)}
                              </pre>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {rows.length >= 300 && (
        <p className="text-xs mt-3" style={{ color: 'var(--text-muted)' }}>
          แสดง 300 รายการล่าสุด
        </p>
      )}
    </div>
  );
}

export default FishAuditLogPage;
