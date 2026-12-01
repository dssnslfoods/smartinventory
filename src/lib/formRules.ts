// ── Form rules ───────────────────────────────────────────────────────────────
//
// What a form refuses before it sends anything: each returns the Thai message,
// or null when the value is fine. The database repeats the ones that would
// break something if they were skipped (migration_v43).

/** Days per shelf life, and hours per allocation hold: a year and then some. */
export const MAX_SHELF_LIFE_DAYS = 36500;
export const MAX_HOLD_HOURS = 8760;

const isWhole = (v: string) => /^\d+$/.test(v.trim());

export function shelfLifeError(value: string): string | null {
  const n = Number(value);
  return isWhole(value) && n >= 1 && n <= MAX_SHELF_LIFE_DAYS
    ? null
    : `Shelf Life ต้องเป็นจำนวนเต็ม 1 ถึง ${MAX_SHELF_LIFE_DAYS.toLocaleString()} วัน`;
}

/** Blank means the allocation never expires (A-03). */
export function holdHoursError(value: string): string | null {
  if (value.trim() === '') return null;
  const n = Number(value);
  return isWhole(value) && n >= 1 && n <= MAX_HOLD_HOURS
    ? null
    : `ระบุจำนวนชั่วโมงเป็นจำนวนเต็ม 1 ถึง ${MAX_HOLD_HOURS.toLocaleString()} (1 ปี) หรือเว้นว่างเพื่อไม่ให้หมดอายุ`;
}

/** New slugs only: an existing company keeps the slug it has. */
export function slugError(slug: string): string | null {
  return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)
    ? null
    : 'Slug ใช้ได้เฉพาะ a-z, 0-9 และขีดกลางระหว่างคำ เช่น nsl-food-service';
}

export interface ThresholdForm {
  itemCode: string;
  warehouse: string;
  min: string;
  reorder: string;
  max: string;
}

/** A blank or zero reorder point is "not used", and so is a blank max. */
export function thresholdError(f: ThresholdForm): string | null {
  if (!f.itemCode.trim()) return 'กรุณาระบุ Item Code';
  if (!f.warehouse) return 'กรุณาเลือก Warehouse';
  const [min, reorder, max] = [f.min, f.reorder, f.max].map(v => Number(v));
  if (![min, reorder, max].every(n => Number.isFinite(n) && n >= 0)) return 'Min, Reorder และ Max ต้องเป็นตัวเลขที่ไม่ติดลบ';
  if (min === 0 && reorder === 0 && f.max.trim() === '') return 'กรุณาระบุ Min, Reorder หรือ Max อย่างน้อยหนึ่งค่า';
  if (reorder > 0 && reorder < min) return 'Reorder Point ต้องไม่น้อยกว่า Min Level';
  if (f.max.trim() !== '' && max < Math.max(min, reorder)) return 'Max Level ต้องไม่น้อยกว่า Min Level และ Reorder Point';
  return null;
}
