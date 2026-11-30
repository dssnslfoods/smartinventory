import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, Info } from 'lucide-react';
import { useFishRole } from '@/hooks/useFishQuery';
import { ERROR_CODES, ERROR_MESSAGES } from '@/lib/errors';
import { FISH_ROLES, FISH_ROLE_LABELS, type FishRole } from '@/types/modules';
import { th } from '@/i18n/th';
import {
  manualText as M, flowSteps, caseIntro, caseSteps, issues, roleGuides, statusGroups, errorFixes,
} from '@/i18n/fishManual';
import { cn } from '@/utils/format';

// User manual, open to every Fish role. All text lives in src/i18n/fishManual.ts.

type Tab = keyof typeof M.tabs;
const TABS = Object.keys(M.tabs) as Tab[];
const card = { backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' } as const;
const ink = { color: 'var(--text)' } as const;
const muted = { color: 'var(--text-muted)' } as const;
const ACCENT = '#0e7490';

/** **x** becomes bold. */
function Rich({ text }: { text: string }) {
  return <>{text.split('**').map((s, i) => (i % 2 ? <strong key={i} className="font-semibold" style={ink}>{s}</strong> : s))}</>;
}

function Roles({ roles }: { roles: FishRole[] }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      {roles.map(r => (
        <span key={r} className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-cyan-100 text-cyan-900 dark:bg-cyan-900/40 dark:text-cyan-200">{FISH_ROLE_LABELS[r]}</span>
      ))}
    </span>
  );
}

function StepNo({ n }: { n: number }) {
  return <span className="w-8 h-8 rounded-full text-sm font-bold text-white flex items-center justify-center shrink-0" style={{ backgroundColor: ACCENT }}>{n}</span>;
}

export function FishManualPage() {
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

      <nav className="flex flex-wrap gap-1.5" aria-label={M.tabsLabel}>
        {TABS.map(t => (
          <button key={t} onClick={() => setTab(t)} aria-pressed={tab === t}
            className={cn('px-3.5 py-2 rounded-lg text-sm border', tab === t ? 'text-white font-medium' : 'hover:bg-[var(--bg-card)]')}
            style={tab === t ? { backgroundColor: ACCENT, borderColor: ACCENT } : { borderColor: 'var(--border)', color: 'var(--text)' }}>
            {M.tabs[t]}
          </button>
        ))}
      </nav>

      {tab === 'flow'   && <Flow />}
      {tab === 'case'   && <Case />}
      {tab === 'issues' && <Issues />}
      {tab === 'role'   && <RoleGuides />}
      {tab === 'ref'    && <Reference />}
    </div>
  );
}

function Flow() {
  const role = useFishRole();
  return (
    <div className="space-y-4">
      <ol className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {flowSteps.map(s => {
          const mine = !!role && s.roles.includes(role);
          return (
            <li key={s.no} className="rounded-xl border p-4 flex gap-3" style={mine ? { ...card, borderColor: ACCENT, borderWidth: 2 } : card}>
              <StepNo n={s.no} />
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-semibold" style={ink}>{s.title}</h2>
                  {mine && <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">{M.yourStep}</span>}
                </div>
                <Roles roles={s.roles} />
                <p className="text-sm leading-relaxed" style={muted}><Rich text={s.short} /></p>
                {role && s.open.includes(role) && (
                  <Link to={s.path} className="inline-flex items-center gap-1 text-sm font-medium hover:underline text-cyan-700 dark:text-cyan-400">{M.open}<ArrowRight size={14} /></Link>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {[M.holdNote, M.adminAlso].map(n => (
        <p key={n} className="rounded-xl border p-4 text-sm leading-relaxed flex gap-2.5" style={{ ...card, color: 'var(--text)' }}>
          <Info size={17} className="shrink-0 mt-0.5 text-cyan-700 dark:text-cyan-400" />{n}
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
            <StepNo n={s.no} />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-semibold" style={ink}>{s.title}</h3>
                <Roles roles={s.roles} />
              </div>
              <ul className="list-disc pl-5 text-sm space-y-1 leading-relaxed" style={muted}>
                {s.actions.map(a => <li key={a}><Rich text={a} /></li>)}
              </ul>
              <p className="text-sm leading-relaxed rounded-lg px-3 py-2" style={{ backgroundColor: 'var(--bg-alt)', color: 'var(--text)' }}>
                <span className="font-semibold">{M.result}: </span>{s.result}
              </p>
              {s.pool && (
                <div>
                  <p className="text-xs mb-1" style={muted}>{M.poolTitle}</p>
                  <dl className="grid grid-cols-3 gap-2 max-w-md">
                    {([[th.fish.terms.onHand, s.pool.onHand], [th.fish.terms.held, s.pool.held], [th.fish.terms.available, s.pool.available]] as const).map(([k, v]) => (
                      <div key={k} className="rounded-lg border px-3 py-1.5" style={{ borderColor: 'var(--border)' }}>
                        <dt className="text-[11px]" style={muted}>{k}</dt>
                        <dd className="font-semibold tabular-nums" style={ink}>{v}</dd>
                      </div>
                    ))}
                  </dl>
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
        <section key={c.title} className="rounded-xl border p-4 space-y-2 text-sm leading-relaxed" style={{ ...card, color: 'var(--text-muted)' }}>
          <h2 className="font-semibold text-base" style={ink}>{c.title}</h2>
          <Roles roles={c.roles} />
          <p><span className="font-semibold" style={ink}>{M.situation}: </span>{c.situation}</p>
          <div>
            <p className="font-semibold" style={ink}>{M.todo}:</p>
            <ul className="list-disc pl-5">{c.todo.map(t => <li key={t}><Rich text={t} /></li>)}</ul>
          </div>
          <p><span className="font-semibold" style={ink}>{M.after}: </span>{c.after}</p>
        </section>
      ))}
    </div>
  );
}

function RoleGuides() {
  const mine = useFishRole();
  const [picked, setPicked] = useState<FishRole | null>(null);
  const role = picked ?? mine ?? 'purchase';
  const g = roleGuides[role];
  return (
    <div className="space-y-4">
      <label className="block text-sm max-w-xs" style={muted}>
        {M.allRoles}
        <select value={role} onChange={e => setPicked(e.target.value as FishRole)} className="mt-1 w-full rounded-lg border px-3 py-2 text-sm" style={{ ...card, color: 'var(--text)' }}>
          {FISH_ROLES.map(r => <option key={r} value={r}>{FISH_ROLE_LABELS[r]}</option>)}
        </select>
      </label>
      <section className="rounded-xl border p-5 space-y-3 text-sm leading-relaxed" style={{ ...card, color: 'var(--text-muted)' }}>
        <h2 className="font-semibold text-base" style={ink}>{FISH_ROLE_LABELS[role]}: {g.duty}</h2>
        <ol className="list-decimal pl-5 space-y-1">{g.daily.map(d => <li key={d}><Rich text={d} /></li>)}</ol>
        <p><span className="font-semibold" style={ink}>{M.cannot}: </span>{g.cannot}</p>
      </section>
    </div>
  );
}

function Reference() {
  return (
    <div className="space-y-5">
      <h2 className="font-semibold" style={ink}>{M.statusTitle}</h2>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {statusGroups.map(g => (
          <section key={g.title} className="rounded-xl border p-4" style={card}>
            <h3 className="font-semibold text-sm mb-2" style={ink}>{g.title}</h3>
            <dl className="text-sm space-y-1.5">
              {g.rows.map(([k, v]) => (
                <div key={k} className="grid grid-cols-[9rem_1fr] gap-2"><dt className="font-medium" style={ink}>{k}</dt><dd style={muted}>{v}</dd></div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <h2 className="font-semibold" style={ink}>{M.errorTitle}</h2>
      <dl className="rounded-xl border divide-y text-sm" style={card}>
        {ERROR_CODES.map(c => (
          <div key={c} className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 px-4 py-2.5" style={{ borderColor: 'var(--border)' }}>
            <dt className="font-medium" style={ink}>{ERROR_MESSAGES[c]}</dt>
            <dd style={muted}>{errorFixes[c]}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export default FishManualPage;
