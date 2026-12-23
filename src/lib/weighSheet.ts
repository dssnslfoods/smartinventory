// v76 — how the weigh sheet falls onto A4 pages. Pure: the component measures
// the blocks, this file splits orders into blocks and blocks into pages.

export const COLS = 8;            // write-in boxes per row, about 22 mm each
const MAX_ROWS = 13;              // rows that surely fit one page under an order's heading
const PER_BLOCK = COLS * MAX_ROWS;

/** Part of one order: its pieces from..to. An order that fits a page is one block. */
export interface SheetBlock { index: number; from: number; to: number; last: boolean }

export function sheetBlocks(pieces: readonly number[]): SheetBlock[] {
  return pieces.flatMap((pcs, index) => {
    const parts = Math.max(1, Math.ceil(pcs / PER_BLOCK));
    return Array.from({ length: parts }, (_, i) => ({
      index, from: i * PER_BLOCK + 1, to: Math.min(pcs, (i + 1) * PER_BLOCK), last: i === parts - 1,
    }));
  });
}

/** Fill pages in order, never splitting a block; a block taller than a page gets its own. */
export function packPages(heights: readonly number[], capacity: number, gap: number): number[][] {
  const pages: number[][] = [];
  let used = 0;
  heights.forEach((h, i) => {
    const page = pages[pages.length - 1];
    if (page && used + gap + h <= capacity) {
      page.push(i);
      used += gap + h;
    } else {
      pages.push([i]);
      used = h;
    }
  });
  return pages;
}
