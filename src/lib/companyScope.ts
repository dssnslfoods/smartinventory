import { useAuthStore } from '@/stores/authStore';

/**
 * Company of the signed-in user. Every DELETE and UPDATE in Smart Inventory
 * filters on it explicitly: row-level security lets a super_admin through to
 * every company, so an unscoped write would reach all of them.
 */
export function currentCompanyId(): string {
  const id = useAuthStore.getState().profile?.company_id;
  if (!id) {
    throw new Error('ไม่พบบริษัทของผู้ใช้งาน — กรุณาออกจากระบบแล้วเข้าใหม่');
  }
  return id;
}
