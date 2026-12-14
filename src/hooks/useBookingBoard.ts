import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSellableGroups, type SellableGroup } from '@/hooks/useFishPricingV2';
import { boardRow, boardTotals, diffBoard, type BoardEvent, type BoardSource } from '@/lib/fishBookingBoard';

// Flow v2 live booking board. useSellableGroups refetches on the realtime
// stock_changed / price_changed broadcast, and every 10 s should a broadcast
// be missed; each new snapshot
// is compared with the last one to feed the movement list. Client only.

/** Fallback poll of the live board and the booking form. */
export const LIVE_POLL_MS = 10_000;

interface Seen { data: SellableGroup[] | undefined; map: Map<string, BoardSource> | null }

export function useBookingBoard() {
  const q = useSellableGroups(LIVE_POLL_MS);
  const data = q.data;
  const [seen, setSeen] = useState<Seen>({ data: undefined, map: null });
  const [events, setEvents] = useState<BoardEvent[]>([]);
  const [closed, setClosed] = useState<Map<string, BoardSource>>(() => new Map());

  // A new snapshot: diff it against the last one while rendering (React's
  // "adjust state on a prop change" pattern), stamped with the fetch time.
  if (data && data !== seen.data) {
    const prev = seen.map;
    const ev = prev ? diffBoard(prev, data, q.dataUpdatedAt) : [];
    setSeen({ data, map: new Map(data.map(g => [g.lot_group_id, g])) });
    if (ev.length > 0) {
      setEvents(e => [...ev.reverse(), ...e].slice(0, 30));
      setClosed(c => {
        const n = new Map(c);
        for (const e of ev) {
          if (e.kind === 'closed' && prev?.get(e.groupId)) n.set(e.groupId, prev.get(e.groupId)!);
          if (e.kind === 'opened') n.delete(e.groupId);
        }
        return n;
      });
    }
  }

  // Stock moved: the booking list below the board is stale too (the
  // broadcast refreshes it as well; this covers a change seen by the poll).
  const qc = useQueryClient();
  const latest = events[0]?.id;
  useEffect(() => {
    if (latest) qc.invalidateQueries({ queryKey: ['fish', 'bookings'] });
  }, [latest, qc]);

  // A one-second clock for "x seconds ago" and the short flash after a change.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const rows = useMemo(() => (data ?? []).map(boardRow), [data]);
  const totals = useMemo(() => boardTotals(rows), [rows]);
  // The latest change of each group, for the flash on its tile.
  const lastChange = useMemo(() => {
    const m = new Map<string, BoardEvent>();
    for (const e of events) if (!m.has(e.groupId)) m.set(e.groupId, e);
    return m;
  }, [events]);

  return {
    rows, totals, events, lastChange, now,
    closed: [...closed.values()],
    isLoading: q.isLoading,
    updatedAt: q.dataUpdatedAt,
  };
}
