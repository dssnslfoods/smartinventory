import { useState } from 'react';
import { defaultPlanDate, useSavePlan, type Delivery } from '@/hooks/useFishDeliveries';
import { errorMessage } from '@/lib/errors';
import { todayBangkok } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { DateField, Modal, Field, PrimaryButton, SecondaryButton } from './FishUi';
import { inputCls, inputStyle } from './fishUiShared';

// FR-6.1 — plan a delivery for an SO, or correct one that is still PLANNED
// (migration_v32 decision 2).

const D = th.fish.deliveries;

export function PlanDeliveryDialog({ so, delivery, onClose, onSaved }: {
  so: { so_id: string; so_no: string; delivery_date?: string | null };
  delivery?: Delivery;
  onClose: () => void;
  onSaved?: (d: Delivery) => void;
}) {
  const save = useSavePlan();
  const [date, setDate] = useState(() => delivery?.planned_date ?? defaultPlanDate(so.delivery_date, todayBangkok()));
  const [route, setRoute] = useState(delivery?.route_name ?? '');
  const [plate, setPlate] = useState(delivery?.vehicle_plate ?? '');
  const [driver, setDriver] = useState(delivery?.driver_name ?? '');
  const [stop, setStop] = useState(delivery?.stop_seq ? String(delivery.stop_seq) : '');
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const n = stop.trim() === '' ? null : Number(stop);
    if (!date) { setError(D.dateRequired); return; }
    if (n !== null && (!Number.isInteger(n) || n <= 0)) { setError(D.stopInvalid); return; }
    try {
      const d = await save.mutateAsync({
        soId: so.so_id, deliveryId: delivery?.id, planned_date: date,
        route_name: route.trim(), vehicle_plate: plate.trim(), driver_name: driver.trim(), stop_seq: n,
      });
      onClose();
      onSaved?.(d);
    } catch (e) { setError(errorMessage(e)); }
  };

  return (
    <Modal
      title={`${delivery ? D.actEditPlan : D.actPlan} · ${delivery?.delivery_no ?? so.so_no}`}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={save.isPending}>{th.common.save}</PrimaryButton>
      </>}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <DateField label={D.plannedDate} value={date} onChange={setDate} />
        <Field label={D.stopSeq}><input type="number" inputMode="numeric" min="1" step="1" value={stop} onChange={e => setStop(e.target.value)} className={inputCls} style={inputStyle} /></Field>
      </div>
      <Field label={D.route}><input value={route} onChange={e => setRoute(e.target.value)} className={inputCls} style={inputStyle} /></Field>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <Field label={D.vehicle}><input value={plate} onChange={e => setPlate(e.target.value)} className={inputCls} style={inputStyle} /></Field>
        <Field label={D.driver}><input value={driver} onChange={e => setDriver(e.target.value)} className={inputCls} style={inputStyle} /></Field>
      </div>
      {error && <p className="text-xs text-red-500">{error}</p>}
    </Modal>
  );
}
