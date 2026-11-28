import { Link } from 'react-router-dom';
import { Bell, BellOff, CheckCheck, Loader2 } from 'lucide-react';
import { useFishNotifications, useMarkNotificationRead } from '@/hooks/useFishQuery';
import { cn } from '@/utils/format';

/** Relative Thai time; falls back to an absolute Asia/Bangkok timestamp. */
function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1)  return 'เมื่อสักครู่';
  if (mins < 60) return `${mins} นาทีที่แล้ว`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} ชั่วโมงที่แล้ว`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} วันที่แล้ว`;
  return new Date(iso).toLocaleString('th-TH', {
    timeZone: 'Asia/Bangkok',
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

export function FishNotificationsPage() {
  const { data: rows = [], isLoading } = useFishNotifications();
  const markRead = useMarkNotificationRead();

  const unreadIds = rows.filter(n => !n.read_at).map(n => n.id);

  return (
    <div className="max-w-3xl">
      <div className="flex items-start justify-between gap-4 mb-5">
        <div>
          <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>การแจ้งเตือน</h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>
            {unreadIds.length > 0
              ? `ยังไม่อ่าน ${unreadIds.length} รายการ`
              : 'อ่านครบทุกรายการแล้ว'}
          </p>
        </div>
        {unreadIds.length > 0 && (
          <button
            onClick={() => markRead.mutate(unreadIds)}
            disabled={markRead.isPending}
            className="shrink-0 flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm border transition-colors hover:bg-[var(--bg-card)] disabled:opacity-50"
            style={{ borderColor: 'var(--border)', color: 'var(--text)' }}
          >
            {markRead.isPending
              ? <Loader2 size={14} className="animate-spin" />
              : <CheckCheck size={14} />}
            อ่านทั้งหมด
          </button>
        )}
      </div>

      <div
        className="rounded-xl border overflow-hidden"
        style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
      >
        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} />
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-2">
            <BellOff size={30} style={{ color: 'var(--text-muted)' }} />
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
              ยังไม่มีการแจ้งเตือน
            </p>
            <p className="text-xs max-w-xs text-center" style={{ color: 'var(--text-muted)' }}>
              การแจ้งเตือนจะเกิดขึ้นเมื่อมีคำขอราคา การจัดสรรสิทธิ ใบสั่งผลิต หรือการส่งมอบ
            </p>
          </div>
        ) : (
          <ul className="divide-y" style={{ borderColor: 'var(--border)' }}>
            {rows.map(n => {
              const unread = !n.read_at;
              const body = (
                <div className="flex items-start gap-3 px-5 py-3.5">
                  <span
                    className={cn(
                      'w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5',
                      unread ? '' : 'opacity-50'
                    )}
                    style={{ backgroundColor: unread ? 'rgba(8,145,178,0.12)' : 'var(--bg-alt)' }}
                  >
                    <Bell size={15} style={{ color: unread ? '#0891b2' : 'var(--text-muted)' }} />
                  </span>

                  <div className="min-w-0 flex-1">
                    <p
                      className={cn('text-sm', unread && 'font-semibold')}
                      style={{ color: 'var(--text)' }}
                    >
                      {n.title}
                    </p>
                    {n.body && (
                      <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        {n.body}
                      </p>
                    )}
                    <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                      {timeAgo(n.created_at)}
                    </p>
                  </div>

                  {unread && (
                    <button
                      onClick={e => { e.preventDefault(); markRead.mutate([n.id]); }}
                      className="shrink-0 text-xs px-2 py-1 rounded-md transition-colors hover:bg-[var(--bg-alt)]"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      ทำเป็นอ่าน
                    </button>
                  )}
                </div>
              );

              return (
                <li key={n.id} className={unread ? '' : 'opacity-70'}>
                  {n.link
                    ? <Link to={n.link} className="block hover:bg-[var(--bg-alt)] transition-colors">{body}</Link>
                    : body}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <p className="text-xs mt-3" style={{ color: 'var(--text-muted)' }}>
        รายการอัปเดตอัตโนมัติทุกนาที
      </p>
    </div>
  );
}

export default FishNotificationsPage;
