import { supabase } from '@/lib/supabase';
import { recordAudit, type AuditAction } from '@/lib/auditLog';
import { currentCompanyId } from '@/lib/companyScope';
import { tableWriteErrorMessage } from '@/lib/errors';

interface ClearOptions {
  action: Extract<AuditAction, 'CLEAR_ALL_DATA_FROM_SETTINGS' | 'CLEAR_ALL_DATA_FROM_IMPORT'>;
  sourcePage: string;
  /** Also delete item groups and warehouses, which clear_all_data() keeps. */
  includeMaster: boolean;
}

const COUNTED = ['inventory_lots', 'inventory_transactions', 'stock_thresholds', 'items',
  'purchase_order_lines', 'purchase_orders'] as const;

/** 23503 here means something still refers to the rows being deleted, such as rows added meanwhile. */
function clearErrorMessage(err: unknown): string {
  return (err as { code?: string } | null)?.code === '23503'
    ? 'ลบไม่สำเร็จ: ยังมีข้อมูลอื่นอ้างอิงอยู่ อาจมีการเพิ่มข้อมูลระหว่างการลบ กรุณาลองใหม่'
    : tableWriteErrorMessage(err);
}

/**
 * Clear All for the signed-in user's company. clear_all_data() checks
 * action.import.clear and deletes in one transaction. The audit log says
 * success only when every step succeeded; any failure is recorded as failed
 * and thrown with a message for the user.
 */
export async function clearCompanyData({ action, sourcePage, includeMaster }: ClearOptions): Promise<void> {
  const resource = [...COUNTED, 'import_logs', ...(includeMaster ? ['item_groups', 'warehouses'] : [])].join(' + ');
  const deleted: Record<string, number | null> = {};
  try {
    const companyId = currentCompanyId();

    // Count before the delete, so the audit log records its scope.
    const before: Record<string, number | null> = {};
    const countRows = async (table: typeof COUNTED[number]) => (await supabase.from(table)
      .select('*', { count: 'exact', head: true }).eq('company_id', companyId)).count;
    await Promise.all(COUNTED.map(async table => { before[table] = await countRows(table); }));

    const { error: rpcError } = await supabase.rpc('clear_all_data');
    if (rpcError) throw rpcError;
    Object.assign(deleted, before);
    // An order holding another company's line stays, so subtract what is left.
    // Unknown (null) when there is nothing reliable to subtract from.
    deleted.purchase_orders = null;
    const left = await countRows('purchase_orders');
    if (before.purchase_orders != null && left != null) {
      deleted.purchase_orders = Math.max(0, before.purchase_orders - left);
    }

    if (includeMaster) {
      const groups = await supabase.from('item_groups')
        .delete({ count: 'exact' }).eq('company_id', companyId).neq('group_code', 0);
      if (groups.error) throw groups.error;
      deleted.item_groups = groups.count;

      const warehouses = await supabase.from('warehouses')
        .delete({ count: 'exact' }).eq('company_id', companyId);
      if (warehouses.error) throw warehouses.error;
      deleted.warehouses = warehouses.count;
    }

    await recordAudit({
      action, resource, status: 'success',
      payload: { deleted_counts: deleted, source_page: sourcePage },
    });
  } catch (err) {
    await recordAudit({
      action, resource, status: 'failed',
      error_message: String((err as { message?: unknown } | null)?.message ?? err),
      // Whatever was already gone when it failed.
      payload: { deleted_counts: deleted, source_page: sourcePage },
    });
    // supabase-js errors carry a code; our own Error already reads well.
    const own = err instanceof Error && !('code' in err);
    throw new Error(own ? err.message : clearErrorMessage(err), { cause: err });
  }
}
