import { describe, expect, it } from 'vitest';
import appSource from '../App.tsx?raw';
import { FISH_STAGES, FISH_OVERSIGHT_ROLES, canSeeItem, stagesOfRole, stageForFlow, stagesForFlow } from '@/config/fishWorkflow';
import { ALLOCATOR_CANDIDATES } from '@/hooks/useFishAllocations';
import { FISH_ROLES, type FishRole } from '@/types/modules';

// The workflow map drives the sidebar, so a role that sees a menu entry must
// also pass that route's guard — otherwise the new grouped menu hands people
// links that bounce them back to /fish.

/** roles each /fish/... path is guarded with in App.tsx */
function guardsFromApp(): Map<string, Set<string>> {
  const src = appSource;
  const out = new Map<string, Set<string>>();
  const re = /path="(\/[^"]*)"\s*element=\{<RequireFishRole roles=\{\[([^\]]*)\]\}/g;
  for (const m of src.matchAll(re)) {
    const roles = [...m[2].matchAll(/'([a-z_]+)'/g)].map(r => r[1]);
    out.set(`/fish${m[1]}`, new Set(roles));
  }
  return out;
}

describe('fish workflow map', () => {
  const guards = guardsFromApp();

  it('reads the route guards out of App.tsx', () => {
    expect(guards.size).toBeGreaterThan(10);
  });

  it('every menu entry is viewable only by roles its route guard allows', () => {
    for (const stage of FISH_STAGES) {
      for (const item of stage.items) {
        const guard = guards.get(item.path);
        expect(guard, `no guard found for ${item.path}`).toBeTruthy();
        for (const role of item.viewers) {
          expect(guard!.has(role), `${role} sees ${item.path} but the guard rejects it`).toBe(true);
        }
      }
    }
  });

  it('a stage is visible to every role that may open one of its pages', () => {
    for (const stage of FISH_STAGES) {
      const fromItems = new Set(stage.items.flatMap(i => [...i.viewers]));
      for (const role of fromItems) {
        expect(stage.viewers.includes(role), `${role} may open a page of ${stage.key} but not the group`).toBe(true);
      }
      // and the group never promises a page the role cannot open
      for (const role of stage.viewers) {
        expect(fromItems.has(role), `${role} sees group ${stage.key} with no page in it`).toBe(true);
      }
    }
  });

  it('steps are numbered 1..n in order', () => {
    expect(FISH_STAGES.map(s => s.step)).toEqual(FISH_STAGES.map((_, i) => i + 1));
  });

  it('a queue is only pointed at a page its actors and readers can open', () => {
    for (const stage of FISH_STAGES) {
      for (const q of stage.pending) {
        const guard = guards.get(q.link);
        expect(guard, `queue link ${q.link} has no guard`).toBeTruthy();
        for (const role of [...q.actors, ...(q.readers ?? [])]) {
          expect(guard!.has(role), `${role} is sent to ${q.link} but the guard rejects it`).toBe(true);
        }
      }
    }
  });

  it('every oversight role may read every queue it is shown', () => {
    for (const role of FISH_OVERSIGHT_ROLES) {
      for (const stage of FISH_STAGES) {
        if (!stage.viewers.includes(role)) continue;
        for (const q of stage.pending) {
          expect(guards.get(q.link)!.has(role), `${role} counts ${q.link} but cannot open it`).toBe(true);
        }
      }
    }
  });

  it('every role that acts has at least one step of its own', () => {
    const watchers: FishRole[] = ['executive'];
    for (const role of FISH_ROLES) {
      if (watchers.includes(role) || role === 'admin') continue;
      expect(stagesOfRole(role).length, `${role} owns no step`).toBeGreaterThan(0);
    }
  });

  it('each role reaches a step it may open from the milestone rail', () => {
    // The rail links a step to its first page: the first page THIS role may
    // open, never the first page of the step.
    for (const role of FISH_ROLES) {
      for (const stage of FISH_STAGES) {
        if (!stage.viewers.includes(role)) continue;
        const first = stage.items.find(i => canSeeItem(i, role));
        expect(first, `${role} sees ${stage.key} with no page it may open`).toBeTruthy();
        expect(guards.get(first!.path)!.has(role)).toBe(true);
      }
    }
  });

  it('the allocation confirmation queue leaves out expired rows', () => {
    const q = FISH_STAGES.find(s => s.key === 'demand')!
      .pending.find(p => p.from === 'v_allocations')!;
    // v_allocations keeps status ALLOCATED past expires_at and flags the row
    // instead, so the stored status alone would advertise work that
    // fn_confirm_allocation refuses with E_EXPIRED.
    expect(q.notFlag).toBe('is_expired');
  });

  it('the open-demand queue follows the allocator_roles setting', () => {
    const q = FISH_STAGES.find(s => s.key === 'demand')!
      .pending.find(p => p.link === '/fish/demands')!;
    expect(q.allocatorGated).toBe(true);
    // A candidate taken out of the setting keeps the count as a reader.
    for (const role of ALLOCATOR_CANDIDATES) {
      expect(q.readers ?? []).toContain(role);
    }
  });

  describe('per flow version (v59)', () => {
    const demand = FISH_STAGES.find(s => s.key === 'demand')!;

    it('v1 keeps demands and allocations and hides bookings', () => {
      const v1 = stageForFlow(demand, 'v1');
      expect(v1.items.map(i => i.path)).toEqual(['/fish/demands', '/fish/allocations']);
      expect(v1.pending).toHaveLength(2);
      expect(v1.label).toBe(demand.label);
    });

    it('v2 shows bookings only, with no allocation queue and its own label', () => {
      const v2 = stageForFlow(demand, 'v2');
      expect(v2.items.map(i => i.path)).toEqual(['/fish/bookings']);
      expect(v2.pending).toHaveLength(0);
      expect(v2.label).toBe(demand.v2!.label);
    });

    it('v1 keeps every step; v2 ends production with the printed sheet and has no delivery step', () => {
      expect(stagesForFlow('v1').map(s => s.key)).toEqual(FISH_STAGES.map(s => s.key));
      expect(stagesForFlow('v2').map(s => [s.step, s.key])).toEqual(
        [[1, 'procure'], [2, 'pricing'], [3, 'demand'], [4, 'sales'], [5, 'production'], [6, 'insight']]);
      expect(stagesForFlow('v2').flatMap(s => s.pending).some(q => q.link === '/fish/deliveries')).toBe(false);
    });

    it('under each flow a role sees a step only when a page of it is open to them', () => {
      for (const flow of ['v1', 'v2'] as const) {
        for (const stage of stagesForFlow(flow)) {
          const fromItems = new Set(stage.items.flatMap(i => [...i.viewers]));
          for (const role of stage.viewers) {
            expect(fromItems.has(role), `${role} sees ${stage.key} under ${flow} with no page`).toBe(true);
          }
        }
      }
    });
  });
});
