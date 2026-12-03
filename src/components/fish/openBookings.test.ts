import { describe, expect, it } from 'vitest';
import type { AllocationFree, AllocationRow } from '@/hooks/useFishAllocations';
import { openBookings } from './openBookings';

// Which bookings the SO create page lists as "booked, not yet on an SO".

function alloc(id: string, owner: string, status: AllocationRow['status'], lot = 'LOT-1', expired = false, qty = 0): AllocationRow {
  return {
    id, qty_kg: qty, issued_kg: 0, sales_user_id: owner, status, is_expired: expired,
    lot_no: lot, allocation_no: `ALC-${id}`,
  } as unknown as AllocationRow;
}

function freeMap(rows: [string, number, string | null][]): Map<string, AllocationFree> {
  return new Map(rows.map(([id, kg, cust]) => [id, { allocation_id: id, free_kg: kg, customer_id: cust }]));
}

describe('open bookings', () => {
  it('keeps only the owner\'s live bookings that still have fish free', () => {
    const groups = openBookings(
      [
        alloc('a', 'me', 'CONFIRMED'),
        alloc('b', 'me', 'ALLOCATED', 'LOT-1', false, 5),  // v45 says 0 free
        alloc('c', 'me', 'CONFIRMED'),            // fully on an SO
        alloc('d', 'other', 'CONFIRMED'),         // someone else's
        alloc('e', 'me', 'CONSUMED'),
        alloc('f', 'me', 'ALLOCATED', 'LOT-1', true), // expired
      ],
      freeMap([['a', 10, 'x'], ['b', 0, 'x'], ['c', 0, 'x'], ['d', 9, 'x'], ['e', 3, 'x'], ['f', 4, 'x']]),
      'me',
    );
    expect(groups).toHaveLength(1);
    expect(groups[0].rows.map(r => [r.a.id, r.waiting])).toEqual([['a', false], ['b', true]]);
    expect(groups[0].kg).toBe(15);
  });

  it('groups by customer and sorts by lot', () => {
    const groups = openBookings(
      [alloc('a', 'me', 'CONFIRMED', 'LOT-2'), alloc('b', 'me', 'CONFIRMED', 'LOT-1'), alloc('c', 'me', 'CONFIRMED')],
      freeMap([['a', 1, 'x'], ['b', 2, 'x'], ['c', 3, 'y']]),
      'me',
    );
    expect(groups.map(g => [g.customerId, g.rows.map(r => r.a.id)])).toEqual([['x', ['b', 'a']], ['y', ['c']]]);
  });

  it('lists nothing without an owner', () => {
    expect(openBookings([alloc('a', 'me', 'CONFIRMED')], freeMap([['a', 1, 'x']]), null)).toEqual([]);
  });
});
