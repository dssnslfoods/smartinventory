import { Link } from 'react-router-dom';
import { Bell, BellOff, CheckCheck, Loader2 } from 'lucide-react';
import { useFishNotifications, useMarkNotificationRead } from '@/hooks/useFishQuery';
import { th } from '@/i18n/th';

// ── Notifications, as a section of its own ───────────────────────────────────
// The newest items on the module home page, so the user does not have to open
// the notification page to know something waits for them. Full history and
// per-item marking stay on /fish/notifications.

const MAX = 5;

function timeAgo(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1)  return 'เมื่อสักครู่';
  if (mins < 60) return `${mins} นาทีที่แล้ว`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} ชั่วโมงที่แล้ว`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} วันที่แล้ว`;
  return new Date(iso).toLocaleDateString('th-TH', {
    timeZone: 'Asia/Bangkok', day: '2-digit', month: '2-digit', year: 'numeric',
  });
}

export function FishNotificationSection() {
  const { data: rows = [], isLoading } = useFishNotifications();
  const markRead = useMarkNotificationRead();

  const unreadIds = rows.filter(n => !n.read_at).map(n => n.id);
  const latest = rows.slice(0, MAX);

  return (
    <div
      className="rounded-xl border overflow-hidden"
      style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
    >
      <div className="px-5 py-3.5 border-b flex items-center gap-3" style={{ borderColor: 'var(--border)' }}>
        <Bell size={16} style={{ color: 'var(--text-muted)' }} />
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold text-sm" style={{ color: 'var(--text)' }}>
            {th.fish.workflow.sectionNotify}
          </h2>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            {unreadIds.length > 0 ? `ยังไม่อ่าน ${unreadIds.length} รายการ` : 'อ่านครบทุกรายการแล้ว'}
          </p>
        </div>
        {unreadIds.length > 0 && (
          <button
            onClick={() => markRead.mutate(unreadIds)}
            disabled={markRead.isPending}
            className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border transition-colors hover:bg-[var(--bg-alt)] disabled:opacity-50"
            style={{ borderColor: 'var(--border)', color: 'var(--text)' }}
          >
            {markRead.isPending ? <Loader2 size={12} className="animate-spin" /> : <CheckCheck size={12} />}
            อ่านทั้งหมด
          </button>
        )}
      </div>

      {isLoading ? (
        <div className="px-5 py-8 flex justify-center">
          <Loader2 size={18} className="animate-spin" style={{ color: 'var(--text-muted)' }} />
        </div>
      ) : latest.length === 0 ? (
        <div className="px-5 py-8 flex flex-col items-center gap-2 text-sm" style={{ color: 'var(--text-muted)' }}>
          <BellOff size={20} />
          ยังไม่มีการแจ้งเตือน
        </div>
      ) : (
        <ul className="divide-y" style={{ borderColor: 'var(--border)' }}>
          {latest.map(n => {
            const body = (
              <>
                <span
                  className="shrink-0 w-1.5 h-1.5 rounded-full mt-1.5"
                  style={{ backgroundColor: n.read_at ? 'transparent' : '#ef4444' }}
                />
                <span className="min-w-0 flex-1">
                  <span
                    className="block text-sm truncate"
                    style={{ color: 'var(--text)', fontWeight: n.read_at ? 400 : 600 }}
                  >
                    {n.title}
                  </span>
                  {n.body && (
                    <span className="block text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                      {n.body}
                    </span>
                  )}
                </span>
                <span className="shrink-0 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {timeAgo(n.created_at)}
                </span>
              </>
            );
            return (
              <li key={n.id}>
                {n.link ? (
                  <Link
                    to={n.link}
                    onClick={() => { if (!n.read_at) markRead.mutate([n.id]); }}
                    className="flex items-start gap-3 px-5 py-3 transition-colors hover:bg-[var(--bg-alt)]"
                  >
                    {body}
                  </Link>
                ) : (
                  <div className="flex items-start gap-3 px-5 py-3">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className="px-5 py-2.5 border-t" style={{ borderColor: 'var(--border)' }}>
        <Link to="/fish/notifications" className="text-xs hover:underline" style={{ color: '#0891b2' }}>
          ดูการแจ้งเตือนทั้งหมด
        </Link>
      </div>
    </div>
  );
}
