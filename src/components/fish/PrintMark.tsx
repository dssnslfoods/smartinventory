import { Printer } from 'lucide-react';
import { fmtDateTime } from '@/lib/fishFormat';
import { isOpenOrder } from '@/lib/productionSummary';
import { th } from '@/i18n/th';
import { cn } from '@/utils/format';

const S = th.fish.productionSummary;

/** v76 — whether an order's weigh sheet is printed, when and by whom. */
export function PrintMark({ order, className }: {
  order: { status: string; printed_at: string | null; printed_by_name: string | null };
  className?: string;
}) {
  if (!order.printed_at) {
    return isOpenOrder(order) ? <span className={cn('block text-xs', className)} style={{ color: 'var(--text-muted)' }}>{S.notPrinted}</span> : null;
  }
  return (
    <span className={cn('block text-xs text-fish-success-ink', className)}>
      <span className="inline-flex items-center gap-1 font-medium whitespace-nowrap"><Printer size={12} aria-hidden />{S.printed} {fmtDateTime(order.printed_at)}</span>
      {order.printed_by_name && <span className="block" style={{ color: 'var(--text-muted)' }}>{S.printedBy(order.printed_by_name)}</span>}
    </span>
  );
}
