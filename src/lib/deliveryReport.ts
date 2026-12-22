// Flow v2 — the daily transport report: the day's deliveries that have been
// put in a route order, by route, in the order they are visited.

export interface ReportDelivery {
  planned_date:  string;
  route_name:    string | null;
  stop_seq:      number | null;
  status:        string;
  delivery_no:   string;
  vehicle_plate: string | null;
  driver_name:   string | null;
  box_count:     number;
  pcs:           number;
  output_kg:     number | null;
}

export interface ReportTotals { stops: number; boxes: number; pcs: number; kg: number }
export interface ReportRoute<T> { route: string | null; vehicles: string[]; drivers: string[]; rows: T[]; totals: ReportTotals }
export interface DailyReport<T> {
  routes:   ReportRoute<T>[];
  totals:   ReportTotals;
  /** Live deliveries of the day still without a stop number: left out. */
  unrouted: number;
  /** Failed ones are left out too: the schedule gets a new delivery. */
  failed:   number;
}

const totalsOf = (rows: readonly ReportDelivery[]): ReportTotals => ({
  stops: rows.length,
  boxes: rows.reduce((n, r) => n + r.box_count, 0),
  pcs:   rows.reduce((n, r) => n + r.pcs, 0),
  // Summed in grams, so 0.1 + 0.2 kg does not print as 0.30000000000000004.
  kg:    rows.reduce((n, r) => n + Math.round((r.output_kg ?? 0) * 1000), 0) / 1000,
});
const distinct = (v: (string | null)[]) => [...new Set(v.filter((x): x is string => !!x))];

/** `route` '' = every route of the day. */
export function dailyReport<T extends ReportDelivery>(deliveries: readonly T[], date: string, route = ''): DailyReport<T> {
  const day = deliveries.filter(d => d.planned_date === date && (!route || d.route_name === route));
  const live = day.filter(d => d.status !== 'FAILED');
  const routed = live
    .filter(d => d.stop_seq !== null)
    .sort((a, b) => a.stop_seq! - b.stop_seq! || a.delivery_no.localeCompare(b.delivery_no));
  const groups = new Map<string | null, T[]>();
  for (const d of routed) {
    const rows = groups.get(d.route_name);
    if (rows) rows.push(d); else groups.set(d.route_name, [d]);
  }
  return {
    routes: [...groups]
      .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b, 'th')))
      .map(([name, rows]) => ({
        route: name, rows, totals: totalsOf(rows),
        vehicles: distinct(rows.map(r => r.vehicle_plate)), drivers: distinct(rows.map(r => r.driver_name)),
      })),
    totals: totalsOf(routed),
    unrouted: live.length - routed.length,
    failed: day.length - live.length,
  };
}
