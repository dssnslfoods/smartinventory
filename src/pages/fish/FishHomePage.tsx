import { Link } from 'react-router-dom';
import { Fish, Users, Bell, Settings, Shield, CheckCircle2, Circle, ArrowRight } from 'lucide-react';
import { useFishRole, useFishSpecies, useFishCustomers, useFishNotifications } from '@/hooks/useFishQuery';
import { FISH_ROLE_LABELS } from '@/types/modules';
import { th } from '@/i18n/th';

// Delivery plan from SRS section 9.2. Kept here so whoever opens the module can
// see what is live and what is still to come, instead of guessing from a
// sidebar full of locked links.
const PHASES: { id: string; scope: string; done: boolean }[] = [
  { id: 'P1', scope: 'พื้นฐาน: สิทธิ์, ข้อมูลหลัก, เลขที่เอกสาร, Audit, แจ้งเตือน', done: true  },
  { id: 'P2', scope: 'โมดูล 1.0 ล็อตปลาประมูลและต้นทุน, Pool ปลากลาง',             done: true  },
  { id: 'P3', scope: 'โมดูล 2.0 กำหนดราคาขายและอนุมัติ',                            done: false },
  { id: 'P4', scope: 'โมดูล 3.0 ความต้องการปลาและสิทธิการจอง',                      done: false },
  { id: 'P5', scope: 'โมดูล 4.0 ใบสั่งขาย (SO)',                                     done: false },
  { id: 'P6', scope: 'โมดูล 5.0 ผลิตและเบิกปลา',                                     done: false },
  { id: 'P7', scope: 'โมดูล 6.0 ขนส่งและใบจัดส่ง',                                   done: false },
  { id: 'P8', scope: 'โมดูล 7.0 Executive Dashboard และปิดงาน',                      done: false },
];

export function FishHomePage() {
  const fishRole = useFishRole();
  const { data: species = [] }  = useFishSpecies();
  const { data: customers = [] } = useFishCustomers();
  const { data: notifications = [] } = useFishNotifications();

  const unread = notifications.filter(n => !n.read_at).length;
  const isAdmin = fishRole === 'admin';

  const cards = [
    { to: '/fish/master/species',   icon: Fish,  label: th.fish.species,   value: species.length,   suffix: 'รายการ', show: isAdmin },
    { to: '/fish/master/customers', icon: Users, label: th.fish.customers, value: customers.length, suffix: 'ราย',     show: isAdmin || fishRole === 'sales' },
    { to: '/fish/notifications',    icon: Bell,  label: 'ยังไม่อ่าน',       value: unread,           suffix: 'รายการ', show: true },
  ].filter(c => c.show);

  return (
    <div className="space-y-6">

      {/* ── Heading ── */}
      <div>
        <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>
          {th.fish.moduleName}
        </h1>
        <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>
          {fishRole
            ? <>{th.modules.yourRole}: <span className="font-medium">{FISH_ROLE_LABELS[fishRole]}</span></>
            : <span className="text-amber-600 dark:text-amber-500">{th.modules.noModuleRole}</span>}
        </p>
      </div>

      {/* ── Counters ── */}
      {cards.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {cards.map(c => {
            const Icon = c.icon;
            return (
              <Link
                key={c.to}
                to={c.to}
                className="rounded-xl border p-4 flex items-center gap-4 transition-all hover:shadow-md"
                style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
              >
                <span
                  className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0"
                  style={{ backgroundColor: 'rgba(8,145,178,0.12)' }}
                >
                  <Icon size={20} style={{ color: '#0891b2' }} />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>{c.label}</span>
                  <span className="block text-xl font-bold" style={{ color: 'var(--text)' }}>
                    {c.value}
                    <span className="text-xs font-normal ml-1" style={{ color: 'var(--text-muted)' }}>
                      {c.suffix}
                    </span>
                  </span>
                </span>
              </Link>
            );
          })}
        </div>
      )}

      {/* ── Admin shortcuts ── */}
      {isAdmin && (
        <div className="flex flex-wrap gap-2">
          {[
            { to: '/fish/master/species',   icon: Fish,     label: th.fish.species },
            { to: '/fish/master/customers', icon: Users,    label: th.fish.customers },
            { to: '/fish/settings',         icon: Settings, label: th.fish.settings },
            { to: '/fish/audit',            icon: Shield,   label: 'Audit Log' },
          ].map(l => {
            const Icon = l.icon;
            return (
              <Link
                key={l.to}
                to={l.to}
                className="flex items-center gap-2 px-3 py-2 rounded-lg border text-sm transition-colors hover:bg-[var(--bg-card)]"
                style={{ borderColor: 'var(--border)', color: 'var(--text)' }}
              >
                <Icon size={15} style={{ color: 'var(--text-muted)' }} />
                {l.label}
                <ArrowRight size={13} style={{ color: 'var(--text-muted)' }} />
              </Link>
            );
          })}
        </div>
      )}

      {/* ── Delivery plan ── */}
      <div
        className="rounded-xl border overflow-hidden"
        style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
      >
        <div className="px-5 py-3.5 border-b" style={{ borderColor: 'var(--border)' }}>
          <h2 className="font-semibold text-sm" style={{ color: 'var(--text)' }}>
            แผนการพัฒนา
          </h2>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            ตามเอกสาร SRS หัวข้อ 9.2 — เมนูที่ยังล็อกจะเปิดใช้งานตามเฟส
          </p>
        </div>
        <ul className="divide-y" style={{ borderColor: 'var(--border)' }}>
          {PHASES.map(p => (
            <li key={p.id} className="flex items-center gap-3 px-5 py-2.5">
              {p.done
                ? <CheckCircle2 size={16} className="shrink-0 text-emerald-500" />
                : <Circle size={16} className="shrink-0" style={{ color: 'var(--text-muted)', opacity: 0.4 }} />}
              <span
                className="text-xs font-semibold w-7 shrink-0"
                style={{ color: p.done ? '#10b981' : 'var(--text-muted)' }}
              >
                {p.id}
              </span>
              <span
                className="text-sm min-w-0"
                style={{ color: p.done ? 'var(--text)' : 'var(--text-muted)' }}
              >
                {p.scope}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export default FishHomePage;
