import { effectiveStatus, type AllocationFree, type AllocationRow } from '@/hooks/useFishAllocations';

// The side table on the SO create page: what a sales user has booked and not
// yet put on a sales order, grouped by the customer it was booked for. "Not
// yet on an SO" is the v45 free quantity (not issued, not on an open SO), so
// a booking half sold shows only its unsold half.

export interface OpenBooking {
  a:       AllocationRow;
  free:    number;
  waiting: boolean;   // ALLOCATED: the owner has not confirmed it yet
}

export interface OpenBookingGroup {
  customerId: string | null;
  rows:       OpenBooking[];
  kg:         number;
}

export function openBookings(
  allocations: AllocationRow[],
  free: Map<string, AllocationFree> | undefined,
  ownerId: string | null,
): OpenBookingGroup[] {
  if (!ownerId || !free) return [];
  const groups = new Map<string, OpenBookingGroup>();
  for (const a of allocations) {
    if (a.sales_user_id !== ownerId) continue;
    const s = effectiveStatus(a);
    if (s !== 'CONFIRMED' && s !== 'ALLOCATED') continue;
    const f = free.get(a.id);
    if (!f) continue;
    // v45 reports 0 free for an ALLOCATED booking: it cannot be on an SO
    // until confirmed, so all it has not issued is still open.
    const kg = s === 'ALLOCATED' ? a.qty_kg - a.issued_kg : f.free_kg;
    if (kg <= 0) continue;
    const key = f.customer_id ?? '';
    const g = groups.get(key) ?? { customerId: f.customer_id, rows: [], kg: 0 };
    g.rows.push({ a, free: kg, waiting: s === 'ALLOCATED' });
    g.kg += kg;
    groups.set(key, g);
  }
  for (const g of groups.values()) {
    g.rows.sort((x, y) => x.a.lot_no.localeCompare(y.a.lot_no) || x.a.allocation_no.localeCompare(y.a.allocation_no));
  }
  return [...groups.values()];
}
