// v69 — the day's stops put in order by hand (SmartFishFlow v2). Only PLANNED
// deliveries move; those that have left stay first, with the number they have.

export interface OrderableStop {
  delivery_id: string;
  status:      string;
  stop_seq:    number | null;
}

/** Move `id` to where `targetId` is; the ones between shift by one. */
export function moveStop(ids: string[], id: string, targetId: string): string[] {
  const from = ids.indexOf(id);
  const to = ids.indexOf(targetId);
  if (from < 0 || to < 0 || from === to) return ids;
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}

/**
 * The stops as the draft orders them, numbered the way fn2_set_stop_order will
 * number them. Stops the draft does not know yet (planned meanwhile) go last,
 * and ids that are no longer PLANNED here drop out, so what is saved always
 * matches what is on screen.
 */
export function arrangeStops<T extends OrderableStop>(stops: T[], draft: string[]): { departed: T[]; planned: T[] } {
  const departed = stops.filter(s => s.status !== 'PLANNED');
  const base = departed.reduce((m, s) => Math.max(m, s.stop_seq ?? 0), 0);
  const rank = new Map(draft.map((id, i) => [id, i]));
  const planned = stops
    .filter(s => s.status === 'PLANNED')
    .map((s, i) => ({ s, r: rank.get(s.delivery_id) ?? draft.length + i }))
    .sort((a, b) => a.r - b.r)
    .map(({ s }, i) => ({ ...s, stop_seq: base + i + 1 }));
  return { departed, planned };
}
