// ── Fish MRP workflow map ────────────────────────────────────────────────────
//
// One place that says what the module's workflow is, in order: which menu
// entries belong to each step, which Fish MRP role *acts* in it, and what the
// pending work of that step is called. The sidebar groups itself from this,
// the home page draws its milestones from it, and `useFishWorkflow` counts
// the pending documents of each step.
//
// Role lists mirror the route guards in App.tsx (SRS section 7): `actors` are
// the roles whose own queue the step is, `viewers` everyone who may open it.

import {
  Boxes,
  Fish,
  Tag,
  SlidersHorizontal,
  Store,
  ClipboardList,
  Handshake,
  CalendarCheck,
  ShoppingCart,
  Factory,
  Truck,
  BarChart2,
  type LucideIcon,
} from 'lucide-react';
import type { FishRole } from '@/types/modules';
import type { FishFlowVersion } from '@/hooks/useFishMasterV2';
import { th } from '@/i18n/th';

export type FishStageKey =
  | 'procure' | 'pricing' | 'demand' | 'sales' | 'production' | 'delivery' | 'insight';

export interface FishNavItem {
  path:    string;
  label:   string;
  icon:    LucideIcon;
  viewers: readonly FishRole[];
  /** marks a page that is a sub-tool of the step, not a milestone of its own */
  minor?:  boolean;
  /** shown only under this flow version (app_settings.fish_flow_version) */
  flow?:   FishFlowVersion;
}

/** What "work waiting in this step" means — counted by useFishWorkflow. */
export interface FishStagePending {
  /** table or view to count in */
  from:   string;
  column: string;
  /** statuses that count as waiting */
  values: readonly string[];
  /**
   * A boolean column that must be false for the row to be waiting — e.g.
   * v_allocations.is_expired, which stays ALLOCATED until an expiry run
   * rewrites the stored status (migration_v29). Without it the queue would
   * advertise rows fn_confirm_allocation refuses with E_EXPIRED.
   */
  notFlag?: string;
  /** Thai label of the queue, e.g. 'ล็อตรอรับเข้า Pool' */
  label:  string;
  /** where the user goes to clear it */
  link:   string;
  /** roles that can actually clear the queue (used for "your next step") */
  actors: readonly FishRole[];
  /**
   * Roles that may read the queue's table but do not clear it. Anyone outside
   * `actors`, `readers` and FISH_OVERSIGHT_ROLES gets no count at all rather
   * than the zero RLS would hand back — a wrong "nothing waiting" is worse
   * than no number.
   */
  readers?: readonly FishRole[];
  /**
   * The queue is only this role's own work when app_settings.allocator_roles
   * still lists it (A-01, `useIsAllocator`). A role that was taken out of the
   * setting keeps the count, as a reader, but is not told to clear it.
   */
  allocatorGated?: boolean;
  /** counted only under this flow version */
  flow?: FishFlowVersion;
}

export interface FishStage {
  key:     FishStageKey;
  /** 1-based position in the chain, shown in the sidebar and the stepper */
  step:    number;
  label:   string;
  /** one line on what happens in this step */
  summary: string;
  icon:    LucideIcon;
  actors:  readonly FishRole[];
  viewers: readonly FishRole[];
  items:   readonly FishNavItem[];
  pending: readonly FishStagePending[];
  /** label and summary under flow v2, when the step works differently there */
  v2?:     { label: string; summary: string };
}

const t = th.fish;

export const FISH_STAGES: readonly FishStage[] = [
  {
    key: 'procure', step: 1,
    label:   t.workflow.procure.label,
    summary: t.workflow.procure.summary,
    icon:    Boxes,
    actors:  ['purchase'],
    viewers: ['purchase', 'ho_sales', 'production', 'executive', 'admin'],
    items: [
      { path: '/fish/lots', label: t.lots.title, icon: Boxes, viewers: ['purchase', 'ho_sales', 'executive', 'admin'] },
      { path: '/fish/pool', label: t.pool.title, icon: Fish,  viewers: ['purchase', 'ho_sales', 'production', 'executive', 'admin'] },
    ],
    pending: [
      {
        from: 'auction_lots', column: 'status', values: ['AUCTIONED'],
        label: t.workflow.procure.queue, link: '/fish/lots',
        actors: ['purchase', 'admin'],
      },
    ],
  },
  {
    key: 'pricing', step: 2,
    label:   t.workflow.pricing.label,
    summary: t.workflow.pricing.summary,
    icon:    Tag,
    actors:  ['purchase', 'ho_sales'],
    viewers: ['purchase', 'ho_sales', 'sales', 'executive', 'admin'],
    items: [
      { path: '/fish/pricing',       label: t.pricing.title,  icon: Tag,                viewers: ['purchase', 'ho_sales', 'executive', 'admin'] },
      { path: '/fish/pricing/rules', label: t.rules.title,     icon: SlidersHorizontal,  viewers: ['purchase', 'ho_sales', 'executive', 'admin'], minor: true },
      { path: '/fish/sellable',      label: t.sellable.title, icon: Store,              viewers: ['purchase', 'ho_sales', 'sales', 'executive', 'admin'] },
    ],
    pending: [
      {
        from: 'price_requests', column: 'status', values: ['PENDING'],
        label: t.workflow.pricing.queue, link: '/fish/pricing',
        actors: ['ho_sales', 'admin'], readers: ['purchase'],
      },
      {
        // Flow v2 (v58): rounds per weight-class group. Only one of the two
        // queues has rows in a company, so they never count the same request.
        from: 'fish_price_rounds', column: 'status', values: ['PENDING'],
        label: t.workflow.pricing.queueV2, link: '/fish/pricing',
        actors: ['ho_sales', 'admin'], readers: ['purchase'],
      },
    ],
  },
  {
    key: 'demand', step: 3,
    label:   t.workflow.demand.label,
    summary: t.workflow.demand.summary,
    icon:    ClipboardList,
    actors:  ['sales', 'ho_sales', 'purchase'],
    viewers: ['sales', 'ho_sales', 'purchase', 'executive', 'admin'],
    // Flow v2 drops the allocation step: sales book pieces straight away.
    v2: { label: t.workflow.demand.labelV2, summary: t.workflow.demand.summaryV2 },
    items: [
      { path: '/fish/demands',     label: t.demands.title,     icon: ClipboardList, viewers: ['sales', 'ho_sales', 'purchase', 'executive', 'admin'], flow: 'v1' },
      { path: '/fish/allocations', label: t.allocations.title, icon: Handshake,     viewers: ['sales', 'ho_sales', 'purchase', 'executive', 'admin'], flow: 'v1' },
      { path: '/fish/bookings',    label: t.bookings.title,    icon: CalendarCheck, viewers: ['sales', 'ho_sales', 'purchase', 'executive', 'admin'], flow: 'v2' },
    ],
    pending: [
      {
        from: 'fish_demands', column: 'status', values: ['OPEN'],
        label: t.workflow.demand.queue, link: '/fish/demands',
        actors: ['ho_sales', 'purchase', 'admin'], readers: ['sales', 'ho_sales', 'purchase'],
        allocatorGated: true, flow: 'v1',
      },
      {
        from: 'v_allocations', column: 'status', values: ['ALLOCATED'], notFlag: 'is_expired',
        label: t.workflow.demand.queueConfirm, link: '/fish/allocations',
        actors: ['sales', 'admin'], readers: ['purchase'], flow: 'v1',
      },
    ],
  },
  {
    key: 'sales', step: 4,
    label:   t.workflow.sales.label,
    summary: t.workflow.sales.summary,
    icon:    ShoppingCart,
    actors:  ['sales'],
    viewers: ['sales', 'ho_sales', 'executive', 'admin'],
    items: [
      { path: '/fish/orders', label: t.orders.title, icon: ShoppingCart, viewers: ['sales', 'ho_sales', 'executive', 'admin'] },
    ],
    pending: [
      {
        from: 'sales_orders', column: 'status', values: ['DRAFT'],
        label: t.workflow.sales.queue, link: '/fish/orders',
        actors: ['sales', 'admin'],
      },
    ],
  },
  {
    key: 'production', step: 5,
    label:   t.workflow.production.label,
    summary: t.workflow.production.summary,
    icon:    Factory,
    actors:  ['production'],
    viewers: ['production', 'ho_sales', 'executive', 'admin'],
    v2: { label: t.workflow.production.label, summary: t.workflow.production.summaryV2 },
    items: [
      { path: '/fish/production', label: t.production.title, icon: Factory, viewers: ['production', 'ho_sales', 'executive', 'admin'] },
    ],
    pending: [
      {
        from: 'production_orders', column: 'status', values: ['PLANNED', 'IN_PROGRESS'],
        label: t.workflow.production.queue, link: '/fish/production',
        actors: ['production', 'admin'], flow: 'v1',
      },
      {
        from: 'fish_production_orders', column: 'status', values: ['PLANNED', 'IN_PROGRESS'],
        label: t.workflow.production.queue, link: '/fish/production',
        actors: ['production', 'admin'], flow: 'v2',
      },
    ],
  },
  {
    key: 'delivery', step: 6,
    label:   t.workflow.delivery.label,
    summary: t.workflow.delivery.summary,
    icon:    Truck,
    actors:  ['logistics'],
    viewers: ['logistics', 'sales', 'ho_sales', 'executive', 'admin'],
    v2: { label: t.workflow.delivery.label, summary: t.workflow.delivery.summaryV2 },
    items: [
      { path: '/fish/deliveries', label: t.deliveries.title, icon: Truck, viewers: ['logistics', 'sales', 'ho_sales', 'executive', 'admin'] },
    ],
    pending: [
      {
        from: 'deliveries', column: 'status', values: ['PLANNED', 'DISPATCHED', 'IN_TRANSIT'],
        label: t.workflow.delivery.queue, link: '/fish/deliveries',
        actors: ['logistics', 'admin'], readers: ['sales'], flow: 'v1',
      },
      {
        from: 'v2_ship_schedules', column: 'ship_state', values: ['READY'],
        label: t.workflow.delivery.queueV2, link: '/fish/deliveries',
        actors: ['logistics', 'admin'], readers: ['sales'], flow: 'v2',
      },
      {
        from: 'fish_deliveries', column: 'status', values: ['PLANNED', 'DISPATCHED', 'IN_TRANSIT'],
        label: t.workflow.delivery.queue, link: '/fish/deliveries',
        actors: ['logistics', 'admin'], readers: ['sales'], flow: 'v2',
      },
    ],
  },
  {
    key: 'insight', step: 7,
    label:   t.workflow.insight.label,
    summary: t.workflow.insight.summary,
    icon:    BarChart2,
    actors:  ['executive', 'ho_sales'],
    viewers: ['executive', 'ho_sales', 'admin'],
    items: [
      { path: '/fish/dashboard', label: t.dashboard.title, icon: BarChart2, viewers: ['executive', 'ho_sales', 'admin'] },
    ],
    pending: [],
  },
];

/** Roles that see the whole chain rather than one step of it. */
export const FISH_OVERSIGHT_ROLES: readonly FishRole[] = ['admin', 'executive', 'ho_sales'];

export function canSeeStage(stage: FishStage, role: FishRole | null): boolean {
  return !!role && stage.viewers.includes(role);
}

export function canSeeItem(item: FishNavItem, role: FishRole | null): boolean {
  return !!role && item.viewers.includes(role);
}

/**
 * The step as it works under one flow version: pages and queues of the other
 * flow left out, and the v2 label when it has one. A step left with no page
 * is still returned; the menu skips a step with nothing the role may open.
 */
export function stageForFlow(stage: FishStage, flow: FishFlowVersion): FishStage {
  const keep = (x: { flow?: FishFlowVersion }) => !x.flow || x.flow === flow;
  return {
    ...stage,
    ...(flow === 'v2' && stage.v2 ? stage.v2 : {}),
    items:   stage.items.filter(keep),
    pending: stage.pending.filter(keep),
  };
}

/** The steps this role works in — empty for a role that only watches. */
export function stagesOfRole(role: FishRole | null): readonly FishStage[] {
  if (!role) return [];
  return FISH_STAGES.filter(s => s.actors.includes(role));
}
