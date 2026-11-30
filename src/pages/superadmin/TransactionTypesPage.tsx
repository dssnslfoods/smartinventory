import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Info, Loader2, Plus } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { tableWriteErrorMessage } from '@/lib/errors';
import type { TransactionType } from '@/types/database';
import { th } from '@/i18n/th';

// super_admin view: the transaction types (Tx Type) every company's import is
// checked against. Types can be added but not changed or removed — the
// database has no policy for that (migration_v41).

const t = th.transactionTypes;
const DIRECTIONS = Object.keys(t.directions) as (keyof typeof t.directions)[];
const MAX_CODE = 2147483647; // INTEGER
const EMPTY = { code: '', name: '', direction: '' };

export default function TransactionTypesPage() {
  const qc = useQueryClient();
  const { data: types = [], isLoading, error: loadError } = useQuery({
    queryKey: ['transaction_types'],
    queryFn: async () => {
      const { data, error } = await supabase.from('transaction_types').select('*').order('trans_type');
      if (error) throw error;
      return data as TransactionType[];
    },
  });

  const [form, setForm]     = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError]   = useState('');
  const [added, setAdded]   = useState('');

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setError('');
    setAdded('');

    const code = form.code.trim();
    const name = form.name.trim();
    if (!/^\d+$/.test(code) || Number(code) > MAX_CODE) return setError(t.badCode);
    if (!name) return setError(t.needName);
    if (!form.direction) return setError(t.needDirection);

    setSaving(true);
    try {
      // A plain insert: an existing code must be refused, never overwritten.
      const { error: err } = await supabase
        .from('transaction_types')
        .insert({ trans_type: Number(code), trans_name: name, direction: form.direction });
      if (err) return setError(err.code === '23505' ? t.duplicate : tableWriteErrorMessage(err));
      setForm(EMPTY);
      setAdded(`${t.added} ${Number(code)} — ${name}`);
      qc.invalidateQueries({ queryKey: ['transaction_types'] });
    } finally {
      setSaving(false);
    }
  };

  const field = 'mt-1 w-full rounded-lg border px-3 py-2 text-sm';
  const fieldStyle = { backgroundColor: 'var(--bg)', borderColor: 'var(--border)', color: 'var(--text)' };
  const card = { backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' };

  return (
    <div className="max-w-3xl">
      <div className="mb-6">
        <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{t.title}</h1>
        <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>{t.subtitle}</p>
      </div>

      <form onSubmit={add} noValidate className="rounded-xl border p-5 mb-6" style={card}>
        <div className="grid grid-cols-1 sm:grid-cols-[8rem_1fr_11rem_auto] gap-3 sm:items-end">
          <label className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {t.code}
            <input
              inputMode="numeric" className={field} style={fieldStyle} value={form.code}
              onChange={e => setForm(f => ({ ...f, code: e.target.value }))}
            />
          </label>
          <label className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {t.name}
            <input
              className={field} style={fieldStyle} value={form.name}
              onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
            />
          </label>
          <label className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {t.direction}
            <select
              className={field} style={fieldStyle} value={form.direction}
              onChange={e => setForm(f => ({ ...f, direction: e.target.value }))}
            >
              <option value="">{t.pick}</option>
              {DIRECTIONS.map(d => <option key={d} value={d}>{t.directions[d]}</option>)}
            </select>
          </label>
          <button type="submit" disabled={saving} className="btn btn-primary py-2.5">
            {saving ? <Loader2 size={16} className="animate-spin mr-2" /> : <Plus size={16} className="mr-2" />}
            {t.add}
          </button>
        </div>
        {error && <p role="alert" className="text-sm text-red-600 mt-3">{error}</p>}
        {added && <p role="status" className="text-sm text-green-600 mt-3">{added}</p>}
        <p className="flex items-start gap-1.5 text-xs mt-3" style={{ color: 'var(--text-muted)' }}>
          <Info size={13} className="shrink-0 mt-0.5" />
          {t.note}
        </p>
      </form>

      <div className="rounded-xl border overflow-x-auto" style={card}>
        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 size={24} className="animate-spin" style={{ color: 'var(--text-muted)' }} />
          </div>
        ) : loadError ? (
          <p role="alert" className="text-sm text-red-600 p-5">{t.loadFailed}</p>
        ) : (
          <table className="w-full text-sm" style={{ color: 'var(--text)' }}>
            <thead>
              <tr className="text-left text-xs" style={{ backgroundColor: 'var(--bg-alt)', color: 'var(--text-muted)' }}>
                <th className="px-5 py-3 w-28">{t.code}</th>
                <th className="px-5 py-3">{t.name}</th>
                <th className="px-5 py-3">{t.direction}</th>
              </tr>
            </thead>
            <tbody>
              {types.map(r => (
                <tr key={r.trans_type} className="border-t" style={{ borderColor: 'var(--border)' }}>
                  <td className="px-5 py-2.5 tabular-nums">{r.trans_type}</td>
                  <td className="px-5 py-2.5">{r.trans_name}</td>
                  <td className="px-5 py-2.5">{t.directions[r.direction as keyof typeof t.directions] ?? r.direction}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
