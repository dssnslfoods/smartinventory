import { describe, expect, it } from 'vitest';
import { packPages, sheetBlocks } from './weighSheet';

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
