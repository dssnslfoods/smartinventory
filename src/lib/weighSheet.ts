// v76 — how the weigh sheet falls onto A4 pages. Pure: the component measures
// the blocks, this file splits orders into blocks and blocks into pages.

export const COLS = 8;            // write-in boxes per row, about 22 mm each
const ROW_H = 50;                 // a row of boxes and its gap, px
const MAX_ROWS = 13;              // rows that fit one page under a heading and a usual spec
const PER_BLOCK = COLS * MAX_ROWS;

/** Part of one order: its pieces from..to. An order that fits a page is one block. */
export interface SheetBlock { index: number; from: number; to: number; last: boolean }

/** firstRows: fewer rows for an order's first block, where a long spec takes the room. */
export function sheetBlocks(pieces: readonly number[], firstRows: Readonly<Record<number, number>> = {}): SheetBlock[] {
  return pieces.flatMap((pcs, index) => {
    const blocks: SheetBlock[] = [];
    let from = 1;
    do {
      const size = from === 1 ? (firstRows[index] ?? MAX_ROWS) * COLS : PER_BLOCK;
      const to = Math.min(pcs, from + size - 1);
      blocks.push({ index, from, to, last: to >= pcs });
      from = to + 1;
    } while (from <= pcs);
    return blocks;
  });
}

/**
 * The rows to leave in each first block that measured taller than a page, or
 * null when all fit. One row always stays, so a spec is never cut off its boxes.
 */
export function rowsThatFit(blocks: readonly SheetBlock[], heights: readonly number[], capacity: number): Record<number, number> | null {
  const out: Record<number, number> = {};
  blocks.forEach((b, i) => {
    const rows = Math.ceil((b.to - b.from + 1) / COLS);
    if (b.from === 1 && rows > 1 && heights[i] > capacity) {
      out[b.index] = Math.max(1, rows - Math.ceil((heights[i] - capacity) / ROW_H));
    }
  });
  return Object.keys(out).length > 0 ? out : null;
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
