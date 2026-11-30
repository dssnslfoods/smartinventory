import { describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS } from '@/types/auth';
import sql from '../../supabase/migration_v35.sql?raw';
import { ERROR_MESSAGES, tableWriteErrorMessage } from '@/lib/errors';

describe('user_has_permission defaults (migration_v35)', () => {
  it('match DEFAULT_ROLE_PERMISSIONS', () => {
    const block = sql.slice(sql.indexOf('defaults:begin'), sql.indexOf('defaults:end'));
    const inSql = [...block.matchAll(/\('(\w+)',\s*'([\w.]+)'\)/g)].map(m => `${m[1]} ${m[2]}`).sort();
    const inApp = Object.entries(DEFAULT_ROLE_PERMISSIONS)
      .flatMap(([role, keys]) => keys.map(k => `${role} ${k}`)).sort();
    expect(inSql).toEqual(inApp);
  });
});

describe('tableWriteErrorMessage', () => {
  it('names a refused write and never shows database text', () => {
    const raw = 'new row violates row-level security policy for table "stock_thresholds"';
    expect(tableWriteErrorMessage({ code: '42501', message: raw })).toBe(ERROR_MESSAGES.E_FORBIDDEN);
    expect(tableWriteErrorMessage({ code: '23503', message: 'violates foreign key' })).toContain('ไม่พบรหัสสินค้า');
    expect(tableWriteErrorMessage({ code: 'XX000', message: raw })).not.toContain('row-level');
  });
});
