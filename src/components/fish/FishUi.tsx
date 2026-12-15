import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { X, Loader2, CalendarDays, ChevronUp, ChevronDown, ChevronsUpDown, ChevronLeft, ChevronRight, PackageX, Inbox, SearchX, AlertCircle } from 'lucide-react';
import { cn } from '@/utils/format';
import { th } from '@/i18n/th';
import type { LotStatus } from '@/hooks/useFishLots';
import type { PriceReqStatus } from '@/hooks/useFishPricing';
import type { AllocStatus, DemandStatus } from '@/hooks/useFishAllocations';
import type { SoStatus } from '@/hooks/useFishOrders';
import type { ProdStatus } from '@/hooks/useFishProduction';
import type { DeliveryStatus } from '@/hooks/useFishDeliveries';
import type { BookingStatus } from '@/hooks/useFishBookingsV2';
import { focusRing, inputCls, inputStyle, openDatePicker, type SortDir } from './fishUiShared';

// ── Shared building blocks for Fish MRP pages ────────────────────────────────
// Same look as the P1 master pages (CSS variables, cyan accent), pulled out so
// every phase's pages stay consistent.

/**
 * A labelled date input. Not built on Field: Safari opens the picker of a date
 * input that sits inside a <label> and the label's own click closes it again,
 * so the field could not be changed. The label points at the input with
 * htmlFor instead, and a calendar button opens the picker in every browser.
 */
export function DateField({
  label,
  value,
  onChange,
  min,
  max,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  hint?: React.ReactNode;
}) {
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  const open = () => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    try { el.showPicker?.(); } catch { /* not allowed here — focus is enough to type */ }
  };
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-medium mb-1" style={{ color: 'var(--text-muted)' }}>{label}</label>
      <div className="relative">
        <input
          id={id}
          ref={ref}
          type="date"
          value={value}
          min={min}
          max={max}
          onChange={e => onChange(e.target.value)}
          onClick={openDatePicker}
          className={cn(inputCls, 'pr-10 cursor-pointer [&::-webkit-calendar-picker-indicator]:hidden')}
          style={inputStyle}
        />
        <button
          type="button"
          onClick={open}
          aria-label={th.fish.openCalendar}
          title={th.fish.openCalendar}
          className={cn('absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-lg hover:bg-[var(--bg-alt)]', focusRing)}
          style={{ color: 'var(--text-muted)' }}
        >
          <CalendarDays size={16} />
        </button>
      </div>
      {hint && <span className="block text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>{hint}</span>}
    </div>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="block text-xs font-medium mb-1" style={{ color: 'var(--text-muted)' }}>{label}</span>
      {children}
      {hint && <span className="block text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>{hint}</span>}
    </label>
  );
}

export function PrimaryButton({
  children,
  onClick,
  disabled,
  busy,
  tone = 'accent',
  type = 'button',
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  busy?: boolean;
  tone?: 'accent' | 'danger';
  type?: 'button' | 'submit';
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || busy}
      className={cn(
        'flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-white transition duration-150 ease-out hover:brightness-110 motion-safe:active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100',
        tone === 'danger' ? 'bg-fish-danger' : 'bg-fish-accent',
        focusRing,
      )}
    >
      {busy && <Loader2 size={14} className="animate-spin" />}
      {children}
    </button>
  );
}

export function SecondaryButton({
  children,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-sm border transition duration-150 ease-out hover:bg-[var(--bg-alt)] motion-safe:active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100',
        focusRing,
      )}
      style={{ borderColor: 'var(--border)', color: 'var(--text)' }}
    >
      {children}
    </button>
  );
}

// Open modals, newest last: Esc closes only the top one.
const modalStack: symbol[] = [];
const MODAL_EXIT_MS = 150;

export function Modal({
  title,
  onClose,
  children,
  footer,
  width = 'max-w-md',
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: string;
}) {
  // Spring on open, ease-in on close (UI-MOTION #4). Close from the X or Esc
  // plays the exit first; a parent that unmounts the modal itself skips it.
  const [closing, setClosing] = useState(false);
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  const closingRef = useRef(false);
  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      onCloseRef.current();
      return;
    }
    setClosing(true);
    window.setTimeout(() => onCloseRef.current(), MODAL_EXIT_MS);
  }, []);

  useEffect(() => {
    const id = Symbol('modal');
    modalStack.push(id);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || modalStack[modalStack.length - 1] !== id) return;
      e.preventDefault();
      requestClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      const i = modalStack.indexOf(id);
      if (i >= 0) modalStack.splice(i, 1);
    };
  }, [requestClose]);

  return (
    <div
      className={cn(
        'fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40',
        closing ? 'motion-safe:animate-modal-backdrop-out' : 'motion-safe:animate-modal-backdrop-in',
      )}
      role="dialog"
      aria-modal
    >
      <div
        className={cn(
          'w-full rounded-xl border shadow-xl max-h-[90vh] flex flex-col',
          closing ? 'motion-safe:animate-modal-out' : 'motion-safe:animate-modal-in',
          width,
        )}
        style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b shrink-0" style={{ borderColor: 'var(--border)' }}>
          <h2 className="font-semibold" style={{ color: 'var(--text)' }}>{title}</h2>
          <button onClick={requestClose} className={cn('p-1 rounded-md transition-colors duration-150 ease-out hover:bg-[var(--bg-alt)]', focusRing)} style={{ color: 'var(--text-muted)' }} aria-label={th.common.close}>
            <X size={17} />
          </button>
        </div>
        <div className="px-5 py-4 space-y-3.5 overflow-y-auto">{children}</div>
        {footer && (
          <div className="flex justify-end gap-2 px-5 py-3.5 border-t shrink-0" style={{ borderColor: 'var(--border)' }}>
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

const SKELETON_DELAY_MS = 300;
const SKELETON_WIDTHS = ['w-1/4', 'w-1/3', 'w-1/5', 'w-1/6'];

/**
 * Placeholder rows shaped like a table while a list loads (UI-MOTION #6).
 * Shows nothing for the first 300 ms, so a fast load never flashes it.
 */
export function TableSkeleton({ rows = 6, cols = 4 }: { rows?: number; cols?: number }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setShow(true), SKELETON_DELAY_MS);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <div aria-busy="true" aria-label={th.common.loading} className="divide-y" style={{ borderColor: 'var(--border)' }}>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex items-center gap-6 px-4 h-12">
          {Array.from({ length: cols }, (_, c) => (
            <div
              key={c}
              className={cn(
                'h-3 rounded bg-[var(--border)] motion-safe:animate-pulse',
                SKELETON_WIDTHS[(r + c) % SKELETON_WIDTHS.length],
                show ? '' : 'invisible',
              )}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * A form's error message: announced to screen readers (role="alert"), readable
 * in both themes, with an icon so it is not told by colour alone.
 */
export function FormError({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <p
      role="alert"
      className={cn(
        'flex items-start gap-2 rounded-lg px-3 py-2 text-sm leading-relaxed text-fish-danger-ink',
        'bg-red-50 [.dark_&]:bg-red-950/40',
        className,
      )}
    >
      <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

/**
 * Page title row shared by every Fish page: title, one line on what the page
 * is for, and the page's actions (at most one primary button) on the right.
 */
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-xl font-bold leading-snug" style={{ color: 'var(--text)' }}>{title}</h1>
        {description && (
          <p className="text-sm mt-1 leading-relaxed" style={{ color: 'var(--text-muted)' }}>{description}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

/**
 * Designed empty state (UI-STYLE #8). `empty`: nothing exists yet, so say
 * what to do first. `noMatch`: rows exist but the search or filters hide
 * them, so offer to clear them.
 */
export function EmptyState({
  icon: Icon = Inbox,
  title,
  hint,
  action,
  variant = 'empty',
  onClearFilters,
  compact,
}: {
  icon?: React.ComponentType<{ size?: number; className?: string; 'aria-hidden'?: boolean }>;
  title?: React.ReactNode;
  hint?: React.ReactNode;
  action?: React.ReactNode;
  variant?: 'empty' | 'noMatch';
  onClearFilters?: () => void;
  compact?: boolean;
}) {
  const noMatch = variant === 'noMatch';
  const ShownIcon = noMatch ? SearchX : Icon;
  return (
    <div className={cn('flex flex-col items-center text-center gap-2 px-6', compact ? 'py-8' : 'py-14')}>
      <span
        className="flex h-12 w-12 items-center justify-center rounded-full bg-fish-soft text-fish-ink"
        aria-hidden="true"
      >
        <ShownIcon size={22} aria-hidden />
      </span>
      <p className="mt-1 font-semibold" style={{ color: 'var(--text)' }}>
        {title ?? (noMatch ? th.fish.ui.noMatchTitle : th.common.noData)}
      </p>
      {(hint ?? (noMatch ? th.fish.ui.noMatchHint : null)) && (
        <p className="max-w-sm text-sm leading-relaxed" style={{ color: 'var(--text-muted)' }}>
          {hint ?? th.fish.ui.noMatchHint}
        </p>
      )}
      {(action || (noMatch && onClearFilters)) && (
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          {noMatch && onClearFilters && (
            <SecondaryButton onClick={onClearFilters}>{th.fish.ui.clearFilters}</SecondaryButton>
          )}
          {action}
        </div>
      )}
    </div>
  );
}

// Status pills follow the app's theme (the .dark class on <html>), not the
// OS setting that Tailwind's dark: variant reads: on a Mac in dark mode with
// the app in light theme, dark: made these pale and unreadable.
const LOT_STATUS_CLS: Record<LotStatus, string> = {
  AUCTIONED: 'bg-amber-100 text-amber-700 [.dark_&]:bg-amber-900/40 [.dark_&]:text-amber-300',
  IN_POOL:   'bg-emerald-100 text-emerald-700 [.dark_&]:bg-emerald-900/40 [.dark_&]:text-emerald-300',
  CANCELLED: 'bg-gray-100 text-gray-600 [.dark_&]:bg-gray-800 [.dark_&]:text-gray-400',
};

export function LotStatusBadge({ status }: { status: LotStatus }) {
  return (
    <span className={cn('px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap', LOT_STATUS_CLS[status])}>
      {th.fish.lotStatus[status]}
    </span>
  );
}

/** A lot with nothing left on hand: shown in the lot list and the pool. */
export function DepletedBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[11px] font-semibold align-middle whitespace-nowrap',
        'bg-rose-100 text-rose-700 [.dark_&]:bg-rose-900/40 [.dark_&]:text-rose-300',
        className,
      )}
      title={th.fish.lots.depleted}
    >
      <PackageX className="w-3.5 h-3.5" aria-hidden="true" />
      {th.fish.lots.depleted}
    </span>
  );
}

const PRICE_STATUS_CLS: Record<PriceReqStatus, string> = {
  PENDING:    'bg-amber-100 text-amber-700 [.dark_&]:bg-amber-900/40 [.dark_&]:text-amber-300',
  APPROVED:   'bg-emerald-100 text-emerald-700 [.dark_&]:bg-emerald-900/40 [.dark_&]:text-emerald-300',
  REJECTED:   'bg-red-100 text-red-700 [.dark_&]:bg-red-900/40 [.dark_&]:text-red-300',
  SUPERSEDED: 'bg-gray-100 text-gray-600 [.dark_&]:bg-gray-800 [.dark_&]:text-gray-400',
};

export function PriceStatusBadge({ status }: { status: PriceReqStatus }) {
  return (
    <span className={cn('px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap', PRICE_STATUS_CLS[status])}>
      {th.fish.priceReqStatus[status]}
    </span>
  );
}

const ALLOC_STATUS_CLS: Record<AllocStatus, string> = {
  ALLOCATED: 'bg-amber-100 text-amber-700 [.dark_&]:bg-amber-900/40 [.dark_&]:text-amber-300',
  CONFIRMED: 'bg-emerald-100 text-emerald-700 [.dark_&]:bg-emerald-900/40 [.dark_&]:text-emerald-300',
  CONSUMED:  'bg-sky-100 text-sky-700 [.dark_&]:bg-sky-900/40 [.dark_&]:text-sky-300',
  CANCELLED: 'bg-gray-100 text-gray-600 [.dark_&]:bg-gray-800 [.dark_&]:text-gray-400',
  EXPIRED:   'bg-red-100 text-red-700 [.dark_&]:bg-red-900/40 [.dark_&]:text-red-300',
};

export function AllocStatusBadge({ status }: { status: AllocStatus }) {
  return (
    <span className={cn('px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap', ALLOC_STATUS_CLS[status])}>
      {th.fish.allocStatus[status]}
    </span>
  );
}

const DEMAND_STATUS_CLS: Record<DemandStatus, string> = {
  OPEN:      'bg-amber-100 text-amber-700 [.dark_&]:bg-amber-900/40 [.dark_&]:text-amber-300',
  FULFILLED: 'bg-emerald-100 text-emerald-700 [.dark_&]:bg-emerald-900/40 [.dark_&]:text-emerald-300',
  CANCELLED: 'bg-gray-100 text-gray-600 [.dark_&]:bg-gray-800 [.dark_&]:text-gray-400',
};

export function DemandStatusBadge({ status }: { status: DemandStatus }) {
  return (
    <span className={cn('px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap', DEMAND_STATUS_CLS[status])}>
      {th.fish.demandStatus[status]}
    </span>
  );
}

const SO_STATUS_CLS: Record<SoStatus, string> = {
  DRAFT:         'bg-gray-100 text-gray-700 [.dark_&]:bg-gray-800 [.dark_&]:text-gray-300',
  CONFIRMED:     'bg-amber-100 text-amber-700 [.dark_&]:bg-amber-900/40 [.dark_&]:text-amber-300',
  IN_PRODUCTION: 'bg-sky-100 text-sky-700 [.dark_&]:bg-sky-900/40 [.dark_&]:text-sky-300',
  READY_TO_SHIP: 'bg-indigo-100 text-indigo-700 [.dark_&]:bg-indigo-900/40 [.dark_&]:text-indigo-300',
  IN_DELIVERY:   'bg-violet-100 text-violet-700 [.dark_&]:bg-violet-900/40 [.dark_&]:text-violet-300',
  DELIVERED:     'bg-emerald-100 text-emerald-700 [.dark_&]:bg-emerald-900/40 [.dark_&]:text-emerald-300',
  CANCELLED:     'bg-red-100 text-red-700 [.dark_&]:bg-red-900/40 [.dark_&]:text-red-300',
};

export function SoStatusBadge({ status }: { status: SoStatus }) {
  return (
    <span className={cn('px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap', SO_STATUS_CLS[status])}>
      {th.fish.soStatus[status]}
    </span>
  );
}

const BOOKING_STATUS_CLS: Record<BookingStatus, string> = {
  OPEN:      'bg-sky-100 text-sky-700 [.dark_&]:bg-sky-900/40 [.dark_&]:text-sky-300',
  CLOSED:    'bg-emerald-100 text-emerald-700 [.dark_&]:bg-emerald-900/40 [.dark_&]:text-emerald-300',
  CANCELLED: 'bg-gray-100 text-gray-600 [.dark_&]:bg-gray-800 [.dark_&]:text-gray-400',
};

export function BookingStatusBadge({ status }: { status: BookingStatus }) {
  return (
    <span className={cn('px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap', BOOKING_STATUS_CLS[status])}>
      {th.fish.bookingStatus[status]}
    </span>
  );
}

const PROD_STATUS_CLS: Record<ProdStatus, string> = {
  PLANNED:     'bg-amber-100 text-amber-700 [.dark_&]:bg-amber-900/40 [.dark_&]:text-amber-300',
  IN_PROGRESS: 'bg-sky-100 text-sky-700 [.dark_&]:bg-sky-900/40 [.dark_&]:text-sky-300',
  COMPLETED:   'bg-emerald-100 text-emerald-700 [.dark_&]:bg-emerald-900/40 [.dark_&]:text-emerald-300',
  CANCELLED:   'bg-gray-100 text-gray-600 [.dark_&]:bg-gray-800 [.dark_&]:text-gray-400',
};

export function ProdStatusBadge({ status }: { status: ProdStatus }) {
  return (
    <span className={cn('px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap', PROD_STATUS_CLS[status])}>
      {th.fish.prodStatus[status]}
    </span>
  );
}

const DELIVERY_STATUS_CLS: Record<DeliveryStatus, string> = {
  PLANNED:    'bg-gray-100 text-gray-700 [.dark_&]:bg-gray-800 [.dark_&]:text-gray-300',
  DISPATCHED: 'bg-amber-100 text-amber-700 [.dark_&]:bg-amber-900/40 [.dark_&]:text-amber-300',
  IN_TRANSIT: 'bg-sky-100 text-sky-700 [.dark_&]:bg-sky-900/40 [.dark_&]:text-sky-300',
  DELIVERED:  'bg-emerald-100 text-emerald-700 [.dark_&]:bg-emerald-900/40 [.dark_&]:text-emerald-300',
  FAILED:     'bg-red-100 text-red-700 [.dark_&]:bg-red-900/40 [.dark_&]:text-red-300',
};

export function DeliveryStatusBadge({ status }: { status: DeliveryStatus }) {
  return (
    <span className={cn('px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap', DELIVERY_STATUS_CLS[status])}>
      {th.fish.deliveryStatus[status]}
    </span>
  );
}

export function SortHeader<K extends string>({
  label,
  col,
  sort,
  onSort,
  align = 'left',
}: {
  label: string;
  col: K;
  sort: { col: K; dir: SortDir };
  onSort: (col: K) => void;
  align?: 'left' | 'right';
}) {
  const active = sort.col === col;
  const Icon = !active ? ChevronsUpDown : sort.dir === 'asc' ? ChevronUp : ChevronDown;
  return (
    <th
      aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={cn('px-3 py-2.5 text-xs font-semibold whitespace-nowrap', align === 'right' ? 'text-right' : 'text-left')}
      style={{ color: 'var(--text-muted)' }}
    >
      <button
        type="button"
        onClick={() => onSort(col)}
        className={cn('inline-flex items-center gap-1 rounded hover:opacity-80', align === 'right' && 'flex-row-reverse', focusRing)}
      >
        {label}
        <Icon size={12} className={active ? '' : 'opacity-40'} />
      </button>
    </th>
  );
}

export function Pager({
  page,
  pages,
  total,
  onPage,
}: {
  page: number;
  pages: number;
  total: number;
  onPage: (p: number) => void;
}) {
  return (
    <div className="flex items-center justify-between px-4 py-2.5 border-t text-xs" style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}>
      <span>{th.fish.lots.rows(total)}</span>
      <div className="flex items-center gap-2">
        <button
          onClick={() => onPage(page - 1)}
          disabled={page <= 1}
          className={cn('p-1 rounded-md hover:bg-[var(--bg-alt)] disabled:opacity-30', focusRing)}
          aria-label={th.fish.ui.prevPage}
        >
          <ChevronLeft size={15} />
        </button>
        <span>{th.fish.lots.pageOf(page, Math.max(pages, 1))}</span>
        <button
          onClick={() => onPage(page + 1)}
          disabled={page >= pages}
          className={cn('p-1 rounded-md hover:bg-[var(--bg-alt)] disabled:opacity-30', focusRing)}
          aria-label={th.fish.ui.nextPage}
        >
          <ChevronRight size={15} />
        </button>
      </div>
    </div>
  );
}
