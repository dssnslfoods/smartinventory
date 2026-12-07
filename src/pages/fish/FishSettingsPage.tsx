import { useState } from 'react';
import { Loader2, Save, Info, GitBranch } from 'lucide-react';
import { useFishSettings, useSaveSetting } from '@/hooks/useFishQuery';
import { useFishFlowVersion, type FishFlowVersion } from '@/hooks/useFishMasterV2';
import { useFlowOpenWork, useSetFlowVersion } from '@/hooks/useFishDashboardV2';
import { Modal, PrimaryButton, SecondaryButton } from '@/components/fish/FishUi';
import { ALLOCATOR_CANDIDATES } from '@/hooks/useFishAllocations';
import { errorMessage } from '@/lib/errors';
import { holdHoursError } from '@/lib/formRules';
import { FISH_ROLE_LABELS } from '@/types/modules';
import { cn } from '@/utils/format';
import { th } from '@/i18n/th';

// SRS appendix C. Both settings are deliberately adjustable rather than
// hard-coded, because they are still marked "to confirm" (A-01, A-03).

export function FishSettingsPage() {
  const { data: settings = [], isLoading } = useFishSettings();
  const saveSetting = useSaveSetting();
  const { data: flow = 'v1' } = useFishFlowVersion();
  const F = th.fish.flowVersion;

  // Both fields are "uncontrolled until touched": null means the user has not
  // edited it, so the server value shows through. This avoids seeding state
  // from an effect, which would fight a refetch and cascade renders.
  const [holdEdit, setHoldEdit]       = useState<string | null>(null);
  const [allocEdit, setAllocEdit]     = useState<string[] | null>(null);
  const [error, setError]             = useState<string | null>(null);
  const [savedKey, setSavedKey]       = useState<string | null>(null);

  const serverHold = settings.find(s => s.key === 'allocation_hold_hours')?.value;
  const serverAlloc = settings.find(s => s.key === 'allocator_roles')?.value;

  const holdHours = holdEdit
    ?? (serverHold === null || serverHold === undefined ? '' : String(serverHold));
  const allocators = allocEdit
    ?? (Array.isArray(serverAlloc) ? ALLOCATOR_CANDIDATES.filter(r => (serverAlloc as string[]).includes(r)) : []);

  const setHoldHours  = (v: string)   => setHoldEdit(v);
  const setAllocators = (v: string[]) => setAllocEdit(v);

  const flash = (key: string) => {
    setSavedKey(key);
    setTimeout(() => setSavedKey(k => (k === key ? null : k)), 2000);
  };

  const saveHold = async () => {
    const trimmed = holdHours.trim();
    // Empty means "never expires" (A-03 default), stored as JSON null.
    const invalid = holdHoursError(trimmed);
    if (invalid) { setError(invalid); return; }
    setError(null);
    try {
      await saveSetting.mutateAsync({
        key: 'allocation_hold_hours',
        value: trimmed === '' ? null : Number(trimmed),
      });
      flash('allocation_hold_hours');
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const saveAllocators = async () => {
    if (allocators.length === 0) {
      setError('เลือกบทบาทที่สามารถ Allocate ได้อย่างน้อยหนึ่งบทบาท');
      return;
    }
    setError(null);
    try {
      await saveSetting.mutateAsync({ key: 'allocator_roles', value: allocators });
      flash('allocator_roles');
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const toggleAllocator = (role: string) => {
    setAllocators(
      allocators.includes(role)
        ? allocators.filter(r => r !== role)
        : [...allocators, role]
    );
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} />
      </div>
    );
  }

  return (
    <div className="max-w-2xl">
      <div className="mb-5">
        <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{th.fish.settings}</h1>
        <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>
          ค่าที่ควบคุมพฤติกรรมของสิทธิการจอง (SRS ภาคผนวก C)
        </p>
      </div>

      {error && (
        <div className="mb-4 px-4 py-2.5 rounded-lg text-sm bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="space-y-4">

        {/* ── fish_flow_version (v56; switch v63, FR2-0.9) ── */}
        <section
          className="rounded-xl border p-5"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
        >
          <h2 className="flex items-center gap-1.5 font-semibold text-sm" style={{ color: 'var(--text)' }}>
            <GitBranch size={15} />{F.title}
          </h2>
          <p className="text-xs mt-1 mb-3 leading-relaxed" style={{ color: 'var(--text-muted)' }}>{F.intro}</p>
          <p className="text-sm" style={{ color: 'var(--text)' }} data-testid="flow-version">
            {F.current} <span className="font-semibold">{flow === 'v2' ? F.v2 : F.v1}</span>
          </p>
          <FlowSwitchControl flow={flow} />
        </section>

        {/* ── allocation_hold_hours (A-03) ── */}
        <section
          className="rounded-xl border p-5"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
        >
          <h2 className="font-semibold text-sm" style={{ color: 'var(--text)' }}>
            อายุของสิทธิการจอง
          </h2>
          <p className="text-xs mt-1 mb-3.5 leading-relaxed" style={{ color: 'var(--text-muted)' }}>
            จำนวนชั่วโมงที่ฝ่ายขายต้องยืนยันรับสิทธิ ถ้าเลยกำหนดสิทธิจะเป็น “หมดอายุ”
            และปลาคืนสู่ยอดพร้อมจัดสรร <span className="font-medium">เว้นว่างไว้ = ไม่หมดอายุ</span>
          </p>

          <div className="flex items-center gap-2">
            <input
              value={holdHours}
              onChange={e => setHoldHours(e.target.value)}
              inputMode="numeric"
              placeholder="ไม่หมดอายุ"
              className="w-40 px-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-cyan-500/30"
              style={{ backgroundColor: 'var(--bg)', borderColor: 'var(--border)', color: 'var(--text)' }}
            />
            <span className="text-sm" style={{ color: 'var(--text-muted)' }}>ชั่วโมง</span>
            <button
              onClick={saveHold}
              disabled={saveSetting.isPending}
              className="ml-auto flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-white disabled:opacity-50"
              style={{ backgroundColor: '#0891b2' }}
            >
              <Save size={14} />
              {savedKey === 'allocation_hold_hours' ? th.moduleAdmin.saved : th.common.save}
            </button>
          </div>

          <p className="flex items-start gap-1.5 text-xs mt-3" style={{ color: 'var(--text-muted)' }}>
            <Info size={13} className="shrink-0 mt-0.5" />
            การเปลี่ยนสถานะเป็นหมดอายุทำโดยงานตามเวลา (pg_cron) ซึ่งติดตั้งในเฟส P4
          </p>
        </section>

        {/* ── allocator_roles (A-01) ── */}
        <section
          className="rounded-xl border p-5"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
        >
          <h2 className="font-semibold text-sm" style={{ color: 'var(--text)' }}>
            บทบาทที่ Allocate สิทธิได้
          </h2>
          <p className="text-xs mt-1 mb-3.5 leading-relaxed" style={{ color: 'var(--text-muted)' }}>
            ผู้ที่จัดสรรปลาจากล็อตให้พนักงานขาย ผู้ดูแลระบบทำได้เสมอโดยไม่ต้องเลือกที่นี่
          </p>

          <div className="flex flex-wrap gap-2 mb-4">
            {ALLOCATOR_CANDIDATES.map(role => {
              const on = allocators.includes(role);
              return (
                <button
                  key={role}
                  onClick={() => toggleAllocator(role)}
                  className={cn(
                    'px-3 py-1.5 rounded-lg text-sm border transition-colors',
                    on ? 'text-white font-medium' : 'hover:bg-[var(--bg-alt)]'
                  )}
                  style={on
                    ? { backgroundColor: '#0891b2', borderColor: '#0891b2' }
                    : { borderColor: 'var(--border)', color: 'var(--text)' }}
                >
                  {FISH_ROLE_LABELS[role]}
                </button>
              );
            })}
          </div>

          <div className="flex justify-end">
            <button
              onClick={saveAllocators}
              disabled={saveSetting.isPending}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-white disabled:opacity-50"
              style={{ backgroundColor: '#0891b2' }}
            >
              <Save size={14} />
              {savedKey === 'allocator_roles' ? th.moduleAdmin.saved : th.common.save}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}

export default FishSettingsPage;

// FR2-0.9 (v63): the switch is offered only when the flow being left has no
// open work; the RPC checks the same again.
function FlowSwitchControl({ flow }: { flow: FishFlowVersion }) {
  const F = th.fish.flowVersion;
  const target: FishFlowVersion = flow === 'v2' ? 'v1' : 'v2';
  const { data: open, isLoading, error: openError } = useFlowOpenWork(flow, true);
  const setFlow = useSetFlowVersion();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    try {
      const v = await setFlow.mutateAsync(target);
      setConfirming(false);
      setDone(F.switched(v));
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  if (isLoading) return <p className="text-xs mt-3" style={{ color: 'var(--text-muted)' }}>{F.checking}</p>;
  if (openError) return <p className="text-xs mt-3 text-red-500">{errorMessage(openError)}</p>;
  const blocked = (open ?? []).length > 0;

  return (
    <div className="mt-3 space-y-2" aria-label={F.title}>
      {done && <p className="text-sm text-emerald-600 dark:text-emerald-400" role="status">{done}</p>}
      {blocked ? (
        <div className="text-xs space-y-1" style={{ color: 'var(--text-muted)' }} role="note">
          <p className="flex items-start gap-1.5"><Info size={13} className="shrink-0 mt-0.5" />{F.blocked(flow)}</p>
          <ul className="list-disc pl-8">
            {open!.map(w => <li key={w.kind}>{F.openKinds[w.kind] ?? w.kind}: {w.n}</li>)}
          </ul>
          {flow === 'v1' && <p className="pl-5">{F.closeoutHint}</p>}
        </div>
      ) : (
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{F.canSwitch(flow)}</p>
      )}
      <PrimaryButton onClick={() => { setError(null); setConfirming(true); }} disabled={blocked}>
        <GitBranch size={14} />{F.switchTo(target)}
      </PrimaryButton>
      {error && !confirming && <p className="text-xs text-red-500" role="alert">{error}</p>}
      {confirming && (
        <Modal title={F.confirmTitle(target)} onClose={() => setConfirming(false)}
          footer={<>
            <SecondaryButton onClick={() => setConfirming(false)}>{th.common.cancel}</SecondaryButton>
            <PrimaryButton onClick={submit} busy={setFlow.isPending}>{F.switchTo(target)}</PrimaryButton>
          </>}>
          <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{F.confirmBody(target)}</p>
          {error && <p className="text-xs text-red-500" role="alert">{error}</p>}
        </Modal>
      )}
    </div>
  );
}
