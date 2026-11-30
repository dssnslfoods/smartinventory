import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, FileText, Info, RefreshCw } from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import { ROLE_LABELS } from '@/types/auth';
import {
  manualText as M, flowSteps, caseIntro, caseSteps, issues, roleGuides, refGroups, type ManualRole,
} from '@/i18n/inventoryManual';
import { Rich, StepNo, ManualTabs } from '@/components/manual/ManualUi';
import { card, ink, muted } from '@/components/manual/manualStyles';

// User manual of Smart Inventory, open to every role that can open the module.
// All text lives in src/i18n/inventoryManual.ts.

type Tab = keyof typeof M.tabs;
const ACCENT = '#1F3864';
const ROLES = Object.keys(roleGuides) as ManualRole[];
const num = (n: number, d = 0) => n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

export function ManualPage() {
  const [tab, setTab] = useState<Tab>('flow');
  return (
    <div className="space-y-5 max-w-5xl">
      <div className="flex items-start gap-3">
        <BookOpen size={24} className="shrink-0 mt-0.5" style={muted} />
        <div>
          <h1 className="text-xl font-bold" style={ink}>{M.title}</h1>
          <p className="text-sm mt-0.5" style={muted}>{M.subtitle}</p>
        </div>
      </div>
      <ManualTabs tabs={M.tabs} value={tab} onChange={setTab} label={M.tabsLabel} accent={ACCENT} />
      {tab === 'flow'   && <Flow />}
      {tab === 'case'   && <Case />}
      {tab === 'issues' && <Issues />}
      {tab === 'role'   && <Roles />}
      {tab === 'ref'    && <Reference />}
    </div>
  );
}

function Flow() {
  const hasPermission = useAuthStore(s => s.hasPermission);
  return (
    <div className="space-y-4">
      <p className="rounded-xl border-l-4 border p-4 text-sm leading-relaxed" style={{ ...card, ...ink, borderLeftColor: '#d97706' }}>{M.keyFact}</p>
      <ol className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {flowSteps.map(s => (
          <li key={s.no} className="rounded-xl border p-4 flex gap-3" style={card}>
            <StepNo n={s.no} accent={ACCENT} />
            <div className="min-w-0 space-y-1.5">
              <h2 className="font-semibold" style={ink}>{s.title}</h2>
              <p className="text-sm leading-relaxed" style={muted}><Rich text={s.short} /></p>
              {hasPermission(s.permission)
                ? <Link to={s.path} className="inline-flex items-center gap-1 text-sm font-medium hover:underline text-blue-700 dark:text-blue-400">{M.open}<ArrowRight size={14} /></Link>
                : <p className="text-xs italic" style={muted}>{M.noAccess}</p>}
            </div>
          </li>
        ))}
      </ol>
      {([[RefreshCw, M.loop], [FileText, M.wordNote]] as const).map(([Icon, text]) => (
        <p key={text} className="rounded-xl border p-4 text-sm leading-relaxed flex gap-2.5" style={{ ...card, ...ink }}>
          <Icon size={17} className="shrink-0 mt-0.5 text-blue-700 dark:text-blue-400" />{text}
        </p>
      ))}
    </div>
  );
}

function Case() {
  return (
    <div className="space-y-4">
      <section className="rounded-xl border p-5" style={card}>
        <h2 className="font-semibold" style={ink}>{caseIntro.title}</h2>
        <p className="text-sm mt-1 leading-relaxed" style={muted}>{caseIntro.body}</p>
      </section>
      <ol className="space-y-3">
        {caseSteps.map((s, i) => (
          <li key={i} className="rounded-xl border p-4 flex gap-3" style={card}>
            <StepNo n={i + 1} accent={ACCENT} />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-semibold" style={ink}>{s.title}</h3>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-blue-100 text-blue-900 dark:bg-blue-900/40 dark:text-blue-200">{s.who}</span>
              </div>
              <ul className="list-disc pl-5 text-sm space-y-1 leading-relaxed" style={muted}>
                {s.actions.map(a => <li key={a}><Rich text={a} /></li>)}
              </ul>
              <p className="text-sm leading-relaxed rounded-lg px-3 py-2" style={{ backgroundColor: 'var(--bg-alt)', color: 'var(--text)' }}>
                <span className="font-semibold">{M.result}: </span>{s.result}
              </p>
              {s.lots && (
                <div className="overflow-x-auto">
                  <table className="text-sm min-w-[22rem]">
                    <caption className="text-left text-xs mb-1" style={muted}>{M.before}</caption>
                    <thead>
                      <tr style={muted}>
                        {['Lot', 'กก.', 'บาท/กก.', 'มูลค่า', 'อายุเหลือ (วัน)'].map((h, k) => <th key={h} className={`px-3 py-1 text-xs font-medium ${k ? 'text-right' : 'text-left'}`}>{h}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {s.lots.map(l => (
                        <tr key={l.lot} className="border-t tabular-nums" style={{ borderColor: 'var(--border)', color: 'var(--text)' }}>
                          <td className="px-3 py-1">{l.lot}</td>
                          <td className="px-3 py-1 text-right">{num(l.qty)}</td>
                          <td className="px-3 py-1 text-right">{num(l.cost, 2)}</td>
                          <td className="px-3 py-1 text-right">{num(l.qty * l.cost)}</td>
                          <td className="px-3 py-1 text-right">{l.days}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Issues() {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
      {issues.map(c => (
        <section key={c.title} className="rounded-xl border p-4 space-y-2 text-sm leading-relaxed" style={{ ...card, ...muted }}>
          <h2 className="font-semibold text-base" style={ink}>{c.title}</h2>
          <p><span className="font-semibold" style={ink}>{M.situation}: </span>{c.situation}</p>
          <p><span className="font-semibold" style={ink}>{M.cause}: </span><Rich text={c.cause} /></p>
          <div>
            <p className="font-semibold" style={ink}>{M.todo}:</p>
            <ul className="list-disc pl-5">{c.todo.map(t => <li key={t}><Rich text={t} /></li>)}</ul>
          </div>
        </section>
      ))}
    </div>
  );
}

function Roles() {
  const mine = useAuthStore(s => s.profile?.role);
  const [picked, setPicked] = useState<ManualRole | null>(null);
  const role: ManualRole = picked ?? (mine && mine !== 'super_admin' ? mine : 'admin');
  const g = roleGuides[role];
  return (
    <div className="space-y-4">
      <label className="block text-sm max-w-xs" style={muted}>
        {M.pickRole}
        <select value={role} onChange={e => setPicked(e.target.value as ManualRole)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm" style={{ ...card, ...ink }}>
          {ROLES.map(r => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
        </select>
      </label>
      <section className="rounded-xl border p-5 space-y-3 text-sm leading-relaxed" style={{ ...card, ...muted }}>
        <h2 className="font-semibold text-base" style={ink}>{ROLE_LABELS[role]}: {g.duty}</h2>
        <p className="font-semibold" style={ink}>{M.rhythm}</p>
        <ul className="list-disc pl-5 space-y-1">{g.rhythm.map(d => <li key={d}><Rich text={d} /></li>)}</ul>
        <p><span className="font-semibold" style={ink}>{M.limits}: </span>{g.limits}</p>
      </section>
      <p className="text-xs flex gap-2" style={muted}><Info size={14} className="shrink-0 mt-0.5" />{M.roleNote}</p>
    </div>
  );
}

function Reference() {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
      {refGroups.map(g => (
        <section key={g.title} className="rounded-xl border p-4" style={card}>
          <h2 className="font-semibold text-sm mb-2" style={ink}>{g.title}</h2>
          <dl className="text-sm space-y-1.5">
            {g.rows.map(([k, v]) => (
              <div key={k} className="grid grid-cols-[8rem_1fr] gap-2"><dt className="font-medium" style={ink}>{k}</dt><dd style={muted}>{v}</dd></div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

export default ManualPage;
