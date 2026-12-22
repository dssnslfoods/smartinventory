import { describe, expect, it } from 'vitest';
import { arrangeStops, moveStop } from './stopOrder';

const stop = (delivery_id: string, status = 'PLANNED', stop_seq: number | null = null) => ({ delivery_id, status, stop_seq });
const show = (l: { delivery_id: string; stop_seq: number | null }[]) => l.map(s => `${s.delivery_id}${s.stop_seq}`).join(' ');

describe('moveStop', () => {
  it('moves up and down, shifting the ones between', () => {
    expect(moveStop(['a', 'b', 'c', 'd'], 'd', 'b')).toEqual(['a', 'd', 'b', 'c']);
    expect(moveStop(['a', 'b', 'c', 'd'], 'a', 'c')).toEqual(['b', 'c', 'a', 'd']);
  });
  it('leaves the list alone for an unknown stop or the same place', () => {
    const ids = ['a', 'b'];
    expect(moveStop(ids, 'x', 'a')).toBe(ids);
    expect(moveStop(ids, 'a', 'x')).toBe(ids);
    expect(moveStop(ids, 'a', 'a')).toBe(ids);
  });
});

describe('arrangeStops', () => {
  it('numbers the draft order from 1', () => {
    expect(show(arrangeStops([stop('a'), stop('b'), stop('c')], ['c', 'a', 'b']).planned)).toBe('c1 a2 b3');
  });
  it('keeps departed stops and continues after their highest number', () => {
    const r = arrangeStops([stop('x', 'DISPATCHED', 2), stop('y', 'DELIVERED', 1), stop('a', 'PLANNED', 3), stop('b')], ['b', 'a']);
    expect(show(r.departed)).toBe('x2 y1');
    expect(show(r.planned)).toBe('b3 a4');
  });
  it('drops stops that left meanwhile and puts new ones last', () => {
    const r = arrangeStops([stop('a', 'DISPATCHED', 1), stop('new'), stop('b')], ['a', 'b']);
    expect(show(r.planned)).toBe('b2 new3');
  });
});
