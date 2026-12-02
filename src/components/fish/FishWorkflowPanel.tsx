import { Link } from 'react-router-dom';
import { ArrowRight, Check, CircleDot, Inbox } from 'lucide-react';
import { useFishWorkflow } from '@/hooks/useFishWorkflow';
import { canSeeItem } from '@/config/fishWorkflow';
import { FISH_ROLE_LABELS } from '@/types/modules';
import { th } from '@/i18n/th';
import { cn } from '@/utils/format';

// ── Workflow milestones ──────────────────────────────────────────────────────
//
// Two panels for the module home page:
//
//   FishNextSteps      what this user has to do next, and nothing else
//   FishWorkflowRail   the whole chain, with the user's own steps highlighted
//
// Both read src/config/fishWorkflow.ts through useFishWorkflow, so adding a
// step to the workflow map adds it here and to the sidebar at once.

const w = th.fish.workflow;

/** FR — "what is next for me": only queues the role can clear itself. */
export function FishNextSteps() {
  const { role, myQueues, otherQueues, isLoading } = useFishWorkflow();

  if (!role) {
    return (
      <div
        className="rounded-xl border px-5 py-4 text-sm"
        style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text-muted)' }}
      >
        {w.noRole}
      </div>
    );
  }

  return (
    <div
      className="rounded-xl border overflow-hidden"
      style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
    >
      <div className="px-5 py-3.5 border-b flex items-center justify-between gap-3" style={{ borderColor: 'var(--border)' }}>
        <h2 className="font-semibold text-sm" style={{ color: 'var(--text)' }}>{w.nextTitle}</h2>
        <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
          {FISH_ROLE_LABELS[role]}
        </span>
      </div>

      {isLoading ? (
        <div className="px-5 py-6 text-sm" style={{ color: 'var(--text-muted)' }}>…</div>
      ) : myQueues.length === 0 ? (
        <div className="px-5 py-6 flex items-center gap-3 text-sm" style={{ color: 'var(--text-muted)' }}>
          <Inbox size={18} />
          {w.nextEmpty}
        </div>
      ) : (
        <ul className="divide-y" style={{ borderColor: 'var(--border)' }}>
          {myQueues.map(q => (
            <li key={`${q.stage.key}-${q.link}-${q.label}`}>
              <Link
                to={q.link}
                className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-[var(--bg-alt)]"
              >
                <span className="shrink-0 w-6 h-6 rounded bg-cyan-500/15 text-[11px] font-semibold flex items-center justify-center" style={{ color: '#0891b2' }}>
                  {q.stage.step}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm" style={{ color: 'var(--text)' }}>{q.label}</span>
                  <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>{q.stage.label}</span>
                </span>
                <span className="shrink-0 text-sm font-semibold" style={{ color: 'var(--text)' }}>
                  {w.items(q.count ?? 0)}
                </span>
                <ArrowRight size={14} className="shrink-0" style={{ color: 'var(--text-muted)' }} />
              </Link>
            </li>
          ))}
        </ul>
      )}

      {otherQueues.length > 0 && (
        <div className="px-5 py-3 border-t" style={{ borderColor: 'var(--border)' }}>
          <p className="text-[11px] font-semibold uppercase tracking-wide mb-1.5" style={{ color: 'var(--text-muted)' }}>
            {w.nextOthers}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {otherQueues.map(q => (
              <Link
                key={`${q.stage.key}-${q.link}-${q.label}`}
                to={q.link}
                className="text-xs px-2 py-1 rounded-md border transition-colors hover:bg-[var(--bg-alt)]"
                style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
              >
                {q.label} · {q.count}
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** The whole chain as milestones, in workflow order. */
export function FishWorkflowRail() {
  const { role, stages } = useFishWorkflow();
  const mineAnywhere = stages.some(s => s.mine);

  if (stages.length === 0) return null;

  return (
    <div
      className="rounded-xl border overflow-hidden"
      style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
    >
      <div className="px-5 py-3.5 border-b" style={{ borderColor: 'var(--border)' }}>
        <h2 className="font-semibold text-sm" style={{ color: 'var(--text)' }}>{w.milestoneTitle}</h2>
        <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
          {role && !mineAnywhere ? w.watcherNote : w.milestoneSubtitle}
        </p>
      </div>

      <ol className="px-5 py-4">
        {stages.map(({ stage, pending, mine, queues }, i) => {
          const Icon = stage.icon;
          const last = i === stages.length - 1;
          const mineWaiting = queues.some(q => q.mine && (q.count ?? 0) > 0);
          // The first page of the step THIS role may open: a step is visible
          // as soon as one of its pages is, and the others would bounce the
          // user back to /fish through the route guard.
          const first = stage.items.find(i => canSeeItem(i, role))?.path ?? '/fish';

          return (
            <li key={stage.key} className="flex gap-3">
              {/* rail */}
              <div className="flex flex-col items-center shrink-0">
                <span
                  className={cn(
                    'w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold',
                    mine ? 'text-white' : '',
                  )}
                  style={mine
                    ? { backgroundColor: '#0891b2' }
                    : { backgroundColor: 'var(--bg-alt)', color: 'var(--text-muted)' }}
                >
                  {mine ? <CircleDot size={15} /> : stage.step}
                </span>
                {!last && <span className="w-px flex-1 my-1" style={{ backgroundColor: 'var(--border)' }} />}
              </div>

              {/* body */}
              <div className={cn('min-w-0 flex-1', last ? 'pb-0' : 'pb-5')}>
                <div className="flex items-center gap-2 flex-wrap">
                  <Link
                    to={first}
                    className="text-sm font-medium hover:underline"
                    style={{ color: 'var(--text)' }}
                  >
                    {w.stepPrefix(stage.step)} · {stage.label}
                  </Link>
                  {mine && (
                    <span
                      className="text-[10px] px-1.5 py-0.5 rounded font-medium"
                      style={{ backgroundColor: 'rgba(8,145,178,0.14)', color: '#0891b2' }}
                    >
                      {w.yourStep}
                    </span>
                  )}
                  {pending === null ? null : pending > 0 ? (
                    <span
                      className={cn(
                        'text-[11px] px-1.5 py-0.5 rounded font-medium',
                        mineWaiting
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                          : '',
                      )}
                      style={mineWaiting ? undefined : { backgroundColor: 'var(--bg-alt)', color: 'var(--text-muted)' }}
                    >
                      {w.items(pending)}
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      <Check size={11} /> {w.clear}
                    </span>
                  )}
                </div>
                <p className="text-xs mt-0.5 flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                  <Icon size={12} className="shrink-0" />
                  {stage.summary}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
