import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Info } from 'lucide-react';
import { useFishRole } from '@/hooks/useFishQuery';
import { ERROR_CODES, ERROR_MESSAGES } from '@/lib/errors';
import { FISH_ROLES, FISH_ROLE_LABELS, type FishRole } from '@/types/modules';
import { manualText as M, errorFixes, type FlowStep, type RoleGuide } from '@/i18n/fishManual';
import { Rich, StepNo } from '@/components/manual/ManualUi';
import { card, ink, muted } from '@/components/manual/manualStyles';

// Sections shared by the flow v1 and flow v2 manuals; each passes its own text.

export const MANUAL_ACCENT = 'var(--fish-accent)';

export function Roles({ roles }: { roles: FishRole[] }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      {roles.map(r => (
        <span key={r} className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-cyan-100 text-cyan-900 [.dark_&]:bg-cyan-900/40 [.dark_&]:text-cyan-200">{FISH_ROLE_LABELS[r]}</span>
      ))}
    </span>
  );
}

export function Note({ text }: { text: string }) {
  return (
    <p className="rounded-xl border p-4 text-sm leading-relaxed flex gap-2.5" style={{ ...card, color: 'var(--text)' }}>
      <Info size={17} className="shrink-0 mt-0.5 text-cyan-700 [.dark_&]:text-cyan-400" /><span><Rich text={text} /></span>
    </p>
  );
}

export function FlowSteps({ steps, notes }: { steps: FlowStep[]; notes: string[] }) {
  const role = useFishRole();
  return (
    <div className="space-y-4">
      <ol className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {steps.map(s => {
          const mine = !!role && s.roles.includes(role);
          return (
            <li key={s.no} className="rounded-xl border p-4 flex gap-3" style={mine ? { ...card, borderColor: 'var(--fish-accent-ink)', borderWidth: 2 } : card}>
              <StepNo n={s.no} accent={MANUAL_ACCENT} />
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-semibold" style={ink}>{s.title}</h2>
                  {mine && <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 [.dark_&]:bg-amber-900/40 [.dark_&]:text-amber-200">{M.yourStep}</span>}
                </div>
                <Roles roles={s.roles} />
                <p className="text-sm leading-relaxed" style={muted}><Rich text={s.short} /></p>
                {role && s.open.includes(role) && (
                  <Link to={s.path} className="inline-flex items-center gap-1 text-sm font-medium hover:underline text-cyan-700 [.dark_&]:text-cyan-400">{M.open}<ArrowRight size={14} /></Link>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {notes.map(n => <Note key={n} text={n} />)}
    </div>
  );
}

export function RoleGuides({ guides }: { guides: Record<FishRole, RoleGuide> }) {
  const mine = useFishRole();
  const [picked, setPicked] = useState<FishRole | null>(null);
  const role = picked ?? mine ?? 'purchase';
  const g = guides[role];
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

export function Reference({ groups }: { groups: { title: string; rows: [string, string][] }[] }) {
  return (
    <div className="space-y-5">
      <h2 className="font-semibold" style={ink}>{M.statusTitle}</h2>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {groups.map(g => (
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
