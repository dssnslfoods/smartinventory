import { describe, expect, it } from 'vitest';
import { packPages, rowsThatFit, sheetBlocks } from './weighSheet';

describe('sheetBlocks', () => {
  it('keeps an order that fits in one block and numbers every piece', () => {
    expect(sheetBlocks([6, 104])).toEqual([
      { index: 0, from: 1, to: 6, last: true }, { index: 1, from: 1, to: 104, last: true },
    ]);
  });
  it('splits a large order without losing or repeating a piece', () => {
    const b = sheetBlocks([250]);
    expect(b.map(x => [x.from, x.to, x.last])).toEqual([[1, 104, false], [105, 208, false], [209, 250, true]]);
  });
});

describe('rowsThatFit', () => {
  it('moves rows out of a first block a long spec made too tall, every piece once', () => {
    const before = sheetBlocks([104, 6]);
    const rows = rowsThatFit(before, [1000, 200], 880);
    expect(rows).toEqual({ 0: 10 });
    expect(sheetBlocks([104, 6], rows!).map(b => [b.index, b.from, b.to, b.last]))
      .toEqual([[0, 1, 80, false], [0, 81, 104, true], [1, 1, 6, true]]);
  });
  it('leaves blocks that fit, and always keeps one row', () => {
    expect(rowsThatFit(sheetBlocks([104]), [880], 880)).toBeNull();
    expect(rowsThatFit(sheetBlocks([16]), [5000], 880)).toEqual({ 0: 1 });
    expect(rowsThatFit(sheetBlocks([8]), [5000], 880)).toBeNull();
  });
});

describe('packPages', () => {
  it('fills a page to its last pixel, gaps included, and keeps the order', () => {
    expect(packPages([100, 100, 100], 320, 10)).toEqual([[0, 1, 2]]);
    expect(packPages([100, 100, 100], 319, 10)).toEqual([[0, 1], [2]]);
  });
  it('gives a block taller than a page one of its own', () => {
    expect(packPages([50, 500, 50], 200, 10)).toEqual([[0], [1], [2]]);
    expect(packPages([], 200, 10)).toEqual([]);
  });
});
