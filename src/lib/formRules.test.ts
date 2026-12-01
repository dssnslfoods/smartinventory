import { describe, expect, it } from 'vitest';
import { holdHoursError, shelfLifeError, slugError, thresholdError } from '@/lib/formRules';
import { saveErrorMessage, tableWriteErrorMessage } from '@/lib/errors';

describe('shelfLifeError', () => {
  it.each(['1', '365', '36500', ' 365 '])('accepts %j', v => expect(shelfLifeError(v)).toBeNull());
  it.each(['', ' ', '0', '-5', '1.5', '1e3', '36501', '99999999999', 'x'])('refuses %j', v => expect(shelfLifeError(v)).not.toBeNull());
});

describe('holdHoursError', () => {
  it.each(['', ' ', '1', '24', '8760'])('accepts %j', v => expect(holdHoursError(v)).toBeNull());
  it.each(['0', '-1', '1.5', '8761', '99999999999', 'x'])('refuses %j', v => expect(holdHoursError(v)).not.toBeNull());
});

describe('slugError', () => {
  it.each(['nsl', 'nsl-food-service', 'a1-b2'])('accepts %j', v => expect(slugError(v)).toBeNull());
  it.each(['', '-a', 'a-', 'a--b', 'A', 'a/..', 'ไทย', 'a b', 'a.b'])('refuses %j', v => expect(slugError(v)).not.toBeNull());
});

describe('thresholdError', () => {
  const ok = { itemCode: 'I1', warehouse: 'W1', min: '20', reorder: '30', max: '100' };
  it.each([
    [{}], [{ max: '' }], [{ reorder: '' }], [{ reorder: '0' }], [{ min: '', reorder: '', max: '5' }],
    [{ min: '20', reorder: '20', max: '20' }], [{ min: '0.5', reorder: '0.75', max: '' }],
  ])('accepts %j', p => expect(thresholdError({ ...ok, ...p })).toBeNull());
  it.each([
    [{ itemCode: ' ' }, 'Item Code'], [{ warehouse: '' }, 'Warehouse'], [{ min: '-1' }, 'ไม่ติดลบ'], [{ reorder: '-1' }, 'ไม่ติดลบ'],
    [{ max: '-1' }, 'ไม่ติดลบ'], [{ min: '', reorder: '', max: '' }, 'อย่างน้อยหนึ่งค่า'], [{ min: '50', reorder: '10', max: '' }, 'Reorder Point'],
    [{ min: '50', reorder: '', max: '1' }, 'Max Level'], [{ min: '5', reorder: '30', max: '10' }, 'Max Level'],
  ])('refuses %j', (p, text) => expect(thresholdError({ ...ok, ...p })).toContain(text));
});

describe('save messages', () => {
  it('names a duplicate and a value out of range, never the database text', () => {
    for (const code of ['23505', '23514', '22P02', '22003']) {
      const m = tableWriteErrorMessage({ code, message: 'duplicate key value violates unique constraint "x"' });
      expect(m).not.toContain('constraint');
      expect(m).not.toContain('กรุณาลองใหม่อีกครั้ง');
    }
  });
  it('keeps our own message and hides a database error', () => {
    expect(saveErrorMessage(new Error('ไม่พบบริษัท'))).toBe('ไม่พบบริษัท');
    expect(saveErrorMessage(Object.assign(new Error('raw text'), { code: 'XX000' }))).not.toContain('raw');
  });
});
