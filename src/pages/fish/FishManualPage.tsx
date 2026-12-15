import { useState } from 'react';
import { BookOpen } from 'lucide-react';
import { th } from '@/i18n/th';
import {
  manualText as M, flowSteps, caseIntro, caseSteps, issues, roleGuides, statusGroups,
} from '@/i18n/fishManual';
import { Rich, StepNo, ManualTabs } from '@/components/manual/ManualUi';
import { FlowSteps, MANUAL_ACCENT as ACCENT, Reference, RoleGuides, Roles } from '@/components/manual/FishManualSections';
import { card, ink, muted } from '@/components/manual/manualStyles';

// User manual, open to every Fish role. All text lives in src/i18n/fishManual.ts.

type Tab = keyof typeof M.tabs;

export function FishManualPage() {
  const [tab, setTab] = useState<Tab>('flow');
  return (
    <div className="space-y-5 max-w-5xl">
      <div className="flex items-start gap-3">
        <BookOpen size={24} className="shrink-0 mt-0.5" style={muted} />
        <div>
          <h1 className="text-xl font-bold leading-snug" style={ink}>{M.title}</h1>
          <p className="text-sm mt-1 leading-relaxed" style={muted}>{M.subtitle}</p>
        </div>
      </div>

      <ManualTabs tabs={M.tabs} value={tab} onChange={setTab} label={M.tabsLabel} accent={ACCENT} />

      {tab === 'flow'   && <FlowSteps steps={flowSteps} notes={[M.holdNote, M.adminAlso]} />}
      {tab === 'case'   && <Case />}
      {tab === 'issues' && <Issues />}
      {tab === 'role'   && <RoleGuides guides={roleGuides} />}
      {tab === 'ref'    && <Reference groups={statusGroups} />}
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
            <StepNo n={s.no} accent={ACCENT} />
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

export default FishManualPage;
