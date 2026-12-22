import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useBookings, useBookingLines } from '@/hooks/useFishBookingsV2';
import { useCreateOrderV2 } from '@/hooks/useFishOrdersV2';
import { errorMessage } from '@/lib/errors';
import { th } from '@/i18n/th';
import { PrimaryButton, TableSkeleton, FormError } from '@/components/fish/FishUi';
import { ACCENT_INK } from '@/components/fish/fishUiShared';

// Flow v2, FR2-4.1 — pick an open booking that still has free pieces; the
// order opens for its customer and sales user, and lines are added on the
// order page from any of that customer's bookings.

const O = th.fish.ordersV2;
const fmtPcs = (n: number) => n.toLocaleString('th-TH');

interface Pick {
  booking_id:  string;
  booking_no:  string;
  lines:       string[];
  free:        number;
  in_so:       number;
}

export function FishOrderNewV2Page() {
  const navigate = useNavigate();
  const create = useCreateOrderV2();
  const { data: lines = [], isLoading } = useBookingLines();
  const { data: bookings = [] } = useBookings();
  const customerOf = useMemo(() => new Map(bookings.map(b => [b.id, b.customer])), [bookings]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const picks = useMemo(() => {
    const m = new Map<string, Pick>();
    for (const l of lines) {
      if (l.booking_status !== 'OPEN') continue;
      const p = m.get(l.booking_id) ?? {
        booking_id: l.booking_id, booking_no: l.booking_no, lines: [], free: 0, in_so: 0,
      };
      // One entry per species and size; the lots behind it are not listed.
      const item = `${l.species} ${l.weight_class}`;
      if (!p.lines.includes(item)) p.lines.push(item);
      p.free += l.free_pcs;
      p.in_so += l.in_so_pcs;
      m.set(l.booking_id, p);
    }
    return [...m.values()].filter(p => p.free > 0).sort((a, b) => b.booking_no.localeCompare(a.booking_no));
  }, [lines]);

  const open = async (bookingId: string) => {
    setBusy(bookingId);
    setError(null);
    try {
      const id = await create.mutateAsync({ bookingId });
      navigate(`/fish/orders/${id}`);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(null);
    }
  };

  return (
    <div className="max-w-4xl space-y-5">
      <Link to="/fish/orders" className="inline-flex items-center gap-1 text-sm hover:underline" style={{ color: 'var(--text-muted)' }}>
        <ArrowLeft size={14} /> {O.back}
      </Link>
      <div>
        <h1 className="text-xl font-bold leading-snug" style={{ color: 'var(--text)' }}>{O.pickTitle}</h1>
        <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>{O.pickHint}</p>
      </div>
      {error && <FormError>{error}</FormError>}
      <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        {isLoading ? (
          <TableSkeleton />
        ) : picks.length === 0 ? (
          <p className="text-sm text-center py-12" style={{ color: 'var(--text-muted)' }}>{O.pickEmpty}</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                <th className="px-4 py-2.5 text-left text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{O.booking}</th>
                <th className="px-3 py-2.5 text-left text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{O.customer}</th>
                <th className="px-3 py-2.5 text-left text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{O.lines}</th>
                <th className="px-3 py-2.5 text-right text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{O.inSoPcs}</th>
                <th className="px-3 py-2.5 text-right text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{O.freePcs}</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
              {picks.map(p => (
                <tr key={p.booking_id}>
                  <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap">
                    <Link to={`/fish/bookings/${p.booking_id}`} className="hover:underline" style={{ color: ACCENT_INK }}>{p.booking_no}</Link>
                  </td>
                  <td className="px-3 py-2.5" style={{ color: 'var(--text)' }}>{customerOf.get(p.booking_id)?.name ?? '–'}</td>
                  <td className="px-3 py-2.5" style={{ color: 'var(--text)' }}>{p.lines.join(', ')}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtPcs(p.in_so)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtPcs(p.free)}</td>
                  <td className="px-4 py-2 text-right">
                    <PrimaryButton onClick={() => open(p.booking_id)} busy={busy === p.booking_id} disabled={busy !== null}>
                      {O.openFrom}
                    </PrimaryButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export default FishOrderNewV2Page;
