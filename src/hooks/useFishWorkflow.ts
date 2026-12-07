import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useFishRole } from '@/hooks/useFishQuery';
import { useIsAllocator } from '@/hooks/useFishAllocations';
import { useFishFlowVersion } from '@/hooks/useFishMasterV2';
import {
  FISH_STAGES,
  FISH_OVERSIGHT_ROLES,
  canSeeStage,
  stageForFlow,
  type FishStage,
  type FishStagePending,
} from '@/config/fishWorkflow';
import type { FishRole } from '@/types/modules';

// ── Workflow milestones ──────────────────────────────────────────────────────
//
// Counts the documents waiting in each step of the chain so the sidebar and
// the home page can tell the user where the work is and which of it is theirs.
//
// Read-only counts (`head: true`), one request per queue the user's role may
// look at. RLS decides what is counted: a role that cannot read a table simply
// gets 0, so nothing here widens what a user can see. No cost column is ever
// selected.

export interface QueueCount extends FishStagePending {
  stage: FishStage;
  /** null when this role may not read the queue — show no number at all */
  count: number | null;
  /** the signed-in role can clear this queue itself */
  mine:  boolean;
}

export interface StageState {
  stage:   FishStage;
  /** waiting documents of the step, null when the role may read no queue of it */
  pending: number | null;
  queues:  QueueCount[];
  /** the role acts in this step */
  mine:    boolean;
}

/** A role gets a count only where it would really see the rows (RLS). */
function canCount(q: FishStagePending, role: FishRole | null): boolean {
  if (!role) return false;
  return q.actors.includes(role)
    || (q.readers?.includes(role) ?? false)
    || FISH_OVERSIGHT_ROLES.includes(role);
}

async function countQueue(q: FishStagePending): Promise<number> {
  let builder = supabase
    .from(q.from)
    .select('id', { count: 'exact', head: true })
    .in(q.column, [...q.values]);
  if (q.notFlag) builder = builder.eq(q.notFlag, false);
  const { count, error } = await builder;
  // A role without read access gets an RLS-empty result, not an error; a real
  // error (table missing after a skipped migration) must not blank the menu.
  if (error) return 0;
  return count ?? 0;
}

export function useFishWorkflow() {
  const role = useFishRole();
  const isAllocator = useIsAllocator();
  // Until the flow is known the chain is drawn as v1, the fallback everywhere.
  const flow = useFishFlowVersion().data ?? 'v1';

  const visible = useMemo(
    () => FISH_STAGES.map(s => stageForFlow(s, flow)).filter(s => canSeeStage(s, role)),
    [role, flow],
  );

  const query = useQuery({
    queryKey: ['fish', 'workflow', 'queues', role, flow],
    enabled: !!role,
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const jobs = visible.flatMap(s => s.pending
        .filter(q => canCount(q, role))
        .map(q => ({ stage: s.key, q })));
      const counts = await Promise.all(jobs.map(j => countQueue(j.q)));
      const out: Record<string, number> = {};
      jobs.forEach((j, i) => { out[`${j.stage}:${j.q.link}:${j.q.label}`] = counts[i]; });
      return out;
    },
  });

  const stages: StageState[] = useMemo(() => {
    const counts = query.data ?? {};
    return visible.map(stage => {
      const queues: QueueCount[] = stage.pending.map(q => ({
        ...q,
        stage,
        count: canCount(q, role) ? (counts[`${stage.key}:${q.link}:${q.label}`] ?? 0) : null,
        mine:  !!role && q.actors.includes(role) && (!q.allocatorGated || isAllocator),
      }));
      const counted = queues.filter(q => q.count !== null);
      return {
        stage,
        queues,
        pending: counted.length === 0 ? null : counted.reduce((n, q) => n + (q.count ?? 0), 0),
        mine:    !!role && stage.actors.includes(role),
      };
    });
  }, [visible, query.data, role, isAllocator]);

  /** Queues the signed-in role can clear and that are not empty. */
  const myQueues = useMemo(
    () => stages.flatMap(s => s.queues).filter(q => q.mine && (q.count ?? 0) > 0),
    [stages],
  );

  /** Non-empty queues that belong to someone else — context, not a to-do. */
  const otherQueues = useMemo(
    () => stages.flatMap(s => s.queues).filter(q => !q.mine && (q.count ?? 0) > 0),
    [stages],
  );

  return {
    role,
    stages,
    myQueues,
    otherQueues,
    isLoading: query.isLoading,
  };
}
