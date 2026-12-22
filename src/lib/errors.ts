// ── RPC error mapping (SRS FR-0.6) ───────────────────────────────────────────
//
// Every Fish MRP RPC fails with RAISE EXCEPTION USING MESSAGE = 'E_...'
// (SRS section 6.6). The UI must show the Thai text for the code and must never
// show the raw database message.

export const ERROR_CODES = [
  'E_FORBIDDEN',
  'E_NOT_FOUND',
  'E_INVALID_STATE',
  'E_QTY_INVALID',
  'E_INSUFFICIENT_STOCK',
  'E_NO_APPROVED_PRICE',
  'E_NOT_OWNER',
  'E_EXPIRED',
  'E_ALREADY_PROCESSED',
  'E_DUPLICATE_OPEN_REQUEST',
  'E_CUSTOMER_REQUIRED',
  // SmartFishFlow v2 (SRS v2 section 7.3)
  'E_FLOW_VERSION',
  'E_NOT_WEIGHED',
  'E_INVALID_DATE',
  'E_DUPLICATE',
  'E_IMPORT_INVALID',
  'E_SALE_PRICE_INVALID',
] as const;

export type ErrorCode = typeof ERROR_CODES[number];

export const ERROR_MESSAGES: Record<ErrorCode, string> = {
  E_FORBIDDEN:              'คุณไม่มีสิทธิ์ทำรายการนี้',
  E_NOT_FOUND:              'ไม่พบข้อมูลที่ต้องการ',
  E_INVALID_STATE:          'สถานะของรายการไม่ถูกต้องสำหรับการทำรายการนี้',
  E_QTY_INVALID:            'จำนวนไม่ถูกต้องหรือเกินกว่าที่คงเหลือ',
  E_INSUFFICIENT_STOCK:     'ปลาคงเหลือไม่เพียงพอ',
  E_NO_APPROVED_PRICE:      'ล็อตนี้ยังไม่มีราคาขายที่อนุมัติ',
  E_NOT_OWNER:              'คุณไม่ใช่เจ้าของรายการนี้',
  E_EXPIRED:                'สิทธิการจองหมดอายุแล้ว',
  E_ALREADY_PROCESSED:      'รายการนี้ถูกดำเนินการไปแล้ว',
  E_DUPLICATE_OPEN_REQUEST: 'มีคำขอที่รออนุมัติอยู่แล้วสำหรับรายการนี้',
  E_CUSTOMER_REQUIRED:      'ต้องระบุลูกค้าก่อนจองปลา',
  E_FLOW_VERSION:           'รายการนี้ใช้กับ flow การทำงานที่บริษัทยังไม่ได้เปิดใช้',
  E_NOT_WEIGHED:            'ยังชั่งน้ำหนักปลาไม่ครบ',
  E_INVALID_DATE:           'วันที่ไม่ถูกต้อง',
  E_DUPLICATE:              'มีรหัสหรือข้อมูลนี้อยู่แล้ว',
  E_IMPORT_INVALID:         'ไฟล์นำเข้ามีแถวที่ไม่ถูกต้อง จึงไม่ได้บันทึกข้อมูลใดเลย',
  E_SALE_PRICE_INVALID:     'ต้องกำหนดราคาขาย/กก. ไม่ต่ำกว่าราคาที่ฝ่ายจัดซื้อกำหนด และในใบสั่งขายไม่ต่ำกว่าราคาตอนจอง',
};

const DUPLICATE = 'มีรหัสหรือข้อมูลนี้อยู่แล้ว';
const FALLBACK = 'เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง';

function isErrorCode(value: string): value is ErrorCode {
  return (ERROR_CODES as readonly string[]).includes(value);
}

/**
 * Turn anything a Supabase RPC call can reject with into Thai UI text.
 *
 * Postgres wraps the raised message, so the code can arrive as the whole
 * message or embedded in it. Anything that is not a known code becomes the
 * generic fallback — raw database text never reaches the screen.
 */
export function errorMessage(err: unknown): string {
  const raw =
    typeof err === 'string'
      ? err
      : err && typeof err === 'object' && 'message' in err
        ? String((err as { message: unknown }).message ?? '')
        : '';

  if (!raw) return FALLBACK;
  if (isErrorCode(raw)) return ERROR_MESSAGES[raw];

  const found = ERROR_CODES.find(code => raw.includes(code));
  return found ? ERROR_MESSAGES[found] : FALLBACK;
}

/** The error code itself, when the caller needs to branch on it. */
export function errorCode(err: unknown): ErrorCode | null {
  const raw =
    typeof err === 'string'
      ? err
      : err && typeof err === 'object' && 'message' in err
        ? String((err as { message: unknown }).message ?? '')
        : '';
  if (!raw) return null;
  if (isErrorCode(raw)) return raw;
  return ERROR_CODES.find(code => raw.includes(code)) ?? null;
}

/**
 * Same idea for a direct table write in Smart Inventory, where the refusal
 * comes from row-level security (42501) or a foreign key (23503) rather than
 * an E_* code.
 */
export function tableWriteErrorMessage(err: unknown): string {
  const code = err && typeof err === 'object' && 'code' in err
    ? String((err as { code: unknown }).code ?? '')
    : '';
  if (code === '42501') return ERROR_MESSAGES.E_FORBIDDEN;
  if (code === '23503') return 'ไม่พบรหัสสินค้าหรือคลังนี้ในระบบ';
  if (code === '23505') return DUPLICATE;
  if (code === '23514' || code === '22P02' || code === '22003') return 'ค่าที่กรอกไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง';
  return errorMessage(err);
}

/** A database error carries a code and gets a Thai message; our own reads well. */
export function saveErrorMessage(err: unknown): string {
  return err instanceof Error && !('code' in err) && err.message ? err.message : tableWriteErrorMessage(err);
}

/**
 * Row-level security refuses an UPDATE or DELETE by matching no rows, without
 * an error. Pass the result of a call made with `{ count: 'exact' }`.
 */
export function assertWrote({ error, count }: { error: unknown; count: number | null }): void {
  if (error) throw error;
  if (count === 0) throw { code: '42501' };
}
