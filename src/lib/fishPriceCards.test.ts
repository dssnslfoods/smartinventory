import { describe, expect, it } from 'vitest';
import { priceCards, type CardLot, type CardRound } from './fishPriceCards';

const lot = (o: Partial<CardLot>): CardLot => ({
  lot_group_id: 'a', lot_no: 'LOT-1', species: 'แซลมอน', weight_class_id: 'c', weight_class: '5–6 กก.', min_kg: 5,
  on_hand_pcs: 0, available_pcs: 0, on_hand_kg: 0, ...o,
});
const round = (round_no: number, superseded_at: string | null): CardRound => ({ weight_class_id: 'c', round_no, superseded_at });

describe('priceCards', () => {
  it('gathers the lots of a size, weights their cost by pieces and picks the price in force', () => {
    const [card, ...rest] = priceCards(
      [lot({ on_hand_pcs: 1, available_pcs: 1, on_hand_kg: 5.5 }),
       lot({ lot_group_id: 'b', lot_no: 'LOT-2', on_hand_pcs: 3, available_pcs: 2, on_hand_kg: 16.5 }),
       lot({ lot_group_id: 'gone', weight_class_id: 'x' })],
      [round(1, 'then'), round(2, null)],
      new Map([['a', { pcs: 1000, kg: 200 }], ['b', { pcs: 2000, kg: 400 }]]),
    );
    expect(rest).toEqual([]);
    expect([card.on_hand_pcs, card.available_pcs, card.on_hand_kg]).toEqual([4, 3, 22]);
    expect(card.cost).toEqual({ pcs: 1750, kg: 350 });
    expect(card.current?.round_no).toBe(2);
    expect(card.rounds.map(r => r.round_no)).toEqual([2, 1]);
  });

  it('shows no cost per piece once a lot of the size was bought by the kg', () => {
    const [card] = priceCards(
      [lot({ on_hand_pcs: 1, on_hand_kg: 5 }), lot({ lot_group_id: 'b', lot_no: 'LOT-2', on_hand_pcs: 1, on_hand_kg: 15 })],
      [], new Map([['a', { pcs: 1000, kg: 200 }], ['b', { pcs: null, kg: 400 }]]),
    );
    expect(card.cost).toEqual({ pcs: null, kg: 350 });
  });
});
