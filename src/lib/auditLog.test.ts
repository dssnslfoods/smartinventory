import { beforeEach, describe, expect, it, vi } from 'vitest';

// recordAudit itself, against a stand-in for the API: user_profiles has the
// columns production has, so a filter on any other one finds nothing.
const db = vi.hoisted(() => ({
  user: { id: 'u1', email: 'u1@t' } as { id: string; email: string } | null,
  profiles: [] as Record<string, unknown>[],
  rows: [] as Record<string, unknown>[],
}));
vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: () => true,
  supabase: {
    auth: { getUser: () => Promise.resolve({ data: { user: db.user } }) },
    from: (table: string) => table === 'audit_log'
      ? { insert: (row: Record<string, unknown>) => { db.rows.push(row); return Promise.resolve({ error: null }); } }
      : {
          select: () => ({
            eq: (col: string, v: unknown) => ({
              single: () => {
                const hit = db.profiles.find(p => col in p && p[col] === v);
                return Promise.resolve(hit ? { data: hit, error: null }
                  : { data: null, error: { code: '42703', message: `column ${col}` } });
              },
            }),
          }),
        },
  },
}));

import { recordAudit } from '@/lib/auditLog';
import { useAuthStore } from '@/stores/authStore';

const opts = { action: 'CLEAR_ALL_DATA_FROM_SETTINGS', status: 'failed', error_message: 'E_FORBIDDEN' } as const;

describe('recordAudit', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    db.user = { id: 'u1', email: 'u1@t' };
    db.profiles = [];
    db.rows = [];
    useAuthStore.setState({ profile: null });
  });

  for (const role of ['super_admin', 'admin', 'supervisor', 'executive', 'staff']) {
    it(`carries the role and company of a ${role}`, async () => {
      db.profiles = [{ id: 'u2', role: 'staff', company_id: 'co-2' }, { id: 'u1', role, company_id: 'co-1' }];
      await recordAudit(opts);
      expect(db.rows).toHaveLength(1);
      expect(db.rows[0]).toMatchObject({ user_id: 'u1', user_email: 'u1@t', user_role: role, company_id: 'co-1',
        action: opts.action, status: 'failed', error_message: 'E_FORBIDDEN' });
    });
  }

  it('falls back to the profile loaded at sign-in', async () => {
    useAuthStore.setState({ profile: { id: 'u1', role: 'admin', company_id: 'co-1' } as never });
    await recordAudit(opts);
    expect(db.rows[0]).toMatchObject({ user_role: 'admin', company_id: 'co-1' });
  });

  it('does not borrow another user\'s profile', async () => {
    useAuthStore.setState({ profile: { id: 'u2', role: 'admin', company_id: 'co-2' } as never });
    await recordAudit(opts);
    expect(db.rows).toEqual([]);
  });

  it('never records a null company', async () => {
    await recordAudit(opts);
    db.profiles = [{ id: 'u1', role: 'super_admin', company_id: null }];
    await recordAudit(opts);
    expect(db.rows).toEqual([]);
  });

  it('records nothing when signed out', async () => {
    db.user = null;
    await recordAudit(opts);
    expect(db.rows).toEqual([]);
  });
});
