import { Link } from 'react-router-dom';
import { Fish, Users, Settings, Shield, ArrowRight } from 'lucide-react';
import { useFishRole, useFishSpecies, useFishCustomers } from '@/hooks/useFishQuery';
import { FishNextSteps, FishWorkflowRail } from '@/components/fish/FishWorkflowPanel';
import { FishNotificationSection } from '@/components/fish/FishNotificationSection';
import { FISH_ROLE_LABELS } from '@/types/modules';
import { th } from '@/i18n/th';

// The module home page is the user's starting point in the workflow: what is
// waiting for them (FishNextSteps), where that sits in the chain
// (FishWorkflowRail) and what the system told them (FishNotificationSection).
// Laid out as a bento: the user's own queue is the large tile.

export function FishHomePage() {
  const fishRole = useFishRole();
  const { data: species = [] }   = useFishSpecies();
  const { data: customers = [] } = useFishCustomers();

  const isAdmin = fishRole === 'admin';

  return (
    <div className="space-y-6">

      {/* ── Heading ── */}
      <div>
        <h1 className="text-xl font-bold leading-snug" style={{ color: 'var(--text)' }}>
          {th.fish.moduleName}
        </h1>
        <p className="text-sm mt-1 leading-relaxed" style={{ color: 'var(--text-muted)' }}>
          {fishRole
            ? <>{th.modules.yourRole}: <span className="font-medium">{FISH_ROLE_LABELS[fishRole]}</span></>
            : <span className="text-fish-warning-ink">{th.modules.noModuleRole}</span>}
        </p>
      </div>

      {/* ── Bento: the user's own work is the big tile; the workflow and the
             system's messages sit beside it (UI-LAYOUTS #7) ── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <div className="lg:row-span-2 min-w-0">
          <FishNextSteps />
        </div>
        <div className="min-w-0">
          <FishNotificationSection />
        </div>
        <div className="min-w-0">
          <FishWorkflowRail />
        </div>
      </div>

      {/* ── Master data (admin / sales) ── */}
      {(isAdmin || fishRole === 'sales') && (
        <div
          className="rounded-xl border px-5 py-4"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
        >
          <p className="text-[11px] font-semibold uppercase tracking-wide mb-2.5" style={{ color: 'var(--text-muted)' }}>
            {th.fish.workflow.sectionMaster}
          </p>
          <div className="flex flex-wrap gap-2">
            {[
              { to: '/fish/master/species',   icon: Fish,     label: th.fish.species,   count: species.length,   show: isAdmin },
              { to: '/fish/master/customers', icon: Users,    label: th.fish.customers, count: customers.length, show: isAdmin || fishRole === 'sales' },
              { to: '/fish/settings',         icon: Settings, label: th.fish.settings,  count: null,             show: isAdmin },
              { to: '/fish/audit',            icon: Shield,   label: 'Audit Log',       count: null,             show: isAdmin },
            ].filter(l => l.show).map(l => {
              const Icon = l.icon;
              return (
                <Link
                  key={l.to}
                  to={l.to}
                  className="flex items-center gap-2 px-3 py-2 rounded-lg border text-sm transition duration-150 ease-out hover:bg-[var(--bg-alt)] motion-safe:active:scale-[0.98]"
                  style={{ borderColor: 'var(--border)', color: 'var(--text)' }}
                >
                  <Icon size={15} style={{ color: 'var(--text-muted)' }} />
                  {l.label}
                  {l.count !== null && (
                    <span className="text-xs" style={{ color: 'var(--text-muted)' }}>({l.count})</span>
                  )}
                  <ArrowRight size={13} style={{ color: 'var(--text-muted)' }} />
                </Link>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export default FishHomePage;
