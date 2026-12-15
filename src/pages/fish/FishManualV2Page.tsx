import { useState } from 'react';
import { BookOpen } from 'lucide-react';
import { manualText as M } from '@/i18n/fishManual';
import {
  manualV2Text as V, flowStepsV2, caseIntroV2, caseStepsV2, roleGuidesV2, cutoverV2, statusGroupsV2,
} from '@/i18n/fishManualV2';
import { Rich, StepNo, ManualTabs } from '@/components/manual/ManualUi';
import { FlowSteps, MANUAL_ACCENT as ACCENT, Note, Reference, RoleGuides, Roles } from '@/components/manual/FishManualSections';
import { card, ink, muted } from '@/components/manual/manualStyles';

// Flow v2 user manual (R8), open to every Fish role. Text in src/i18n/fishManualV2.ts.

type Tab = keyof typeof V.tabs;

export function FishManualV2Page() {
  const [tab, setTab] = useState<Tab>('flow');
  return (
    <div className="space-y-5 max-w-5xl">
      <div className="flex items-start gap-3">
        <BookOpen size={24} className="shrink-0 mt-0.5" style={muted} />
        <div>
          <h1 className="text-xl font-bold leading-snug" style={ink}>{M.title}</h1>
          <p className="text-sm mt-1 leading-relaxed" style={muted}>{V.subtitle}</p>
        </div>
      </div>

      <ManualTabs tabs={V.tabs} value={tab} onChange={setTab} label={M.tabsLabel} accent={ACCENT} />

      {tab === 'flow'    && <FlowSteps steps={flowStepsV2} notes={[V.pieceNote, V.priceNote, V.adminAlso]} />}
      {tab === 'case'    && <Case />}
      {tab === 'role'    && <RoleGuides guides={roleGuidesV2} />}
      {tab === 'cutover' && <Cutover />}
      {tab === 'ref'     && <Reference groups={statusGroupsV2} />}
    </div>
  );
}

function Case() {
  return (
    <div className="space-y-4">
      <section className="rounded-xl border p-5" style={card}>
        <h2 className="font-semibold" style={ink}>{caseIntroV2.title}</h2>
        <p className="text-sm mt-1 leading-relaxed" style={muted}>{caseIntroV2.body}</p>
      </section>
      <ol className="space-y-3">
        {caseStepsV2.map(s => (
          <li key={s.no} className="rounded-xl border p-4 flex gap-3" style={card}>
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
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Cutover() {
  return (
    <div className="space-y-4">
      <section className="rounded-xl border p-5 space-y-3 text-sm leading-relaxed" style={{ ...card, color: 'var(--text-muted)' }}>
        <h2 className="font-semibold text-base" style={ink}>{cutoverV2.title}</h2>
        <p>{cutoverV2.intro}</p>
        <ol className="list-decimal pl-5 space-y-1.5">{cutoverV2.steps.map(s => <li key={s}><Rich text={s} /></li>)}</ol>
      </section>
      <Note text={cutoverV2.back} />
    </div>
  );
}

export default FishManualV2Page;
