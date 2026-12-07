import { useState } from 'react';
import { useSavePlanV2, type DeliveryV2 } from '@/hooks/useFishDeliveriesV2';
import { defaultPlanDate } from '@/hooks/useFishDeliveries';
import { errorMessage } from '@/lib/errors';
import { todayBangkok } from '@/lib/fishFormat';
import { parseBoxes, parseStop } from '@/lib/fishDeliveryV2';
import { th } from '@/i18n/th';
import { DateField, Modal, Field, PrimaryButton, SecondaryButton } from './FishUi';
import { inputCls, inputStyle } from './fishUiShared';

// Flow v2, FR2-6.3 — a delivery for one schedule (closed production order),
// or a correction while it is still PLANNED. Boxes decide how many labels
// print.

const D = th.fish.deliveries;
const V = th.fish.deliveriesV2;

export function PlanDeliveryV2Dialog({ schedule, delivery, onClose, onSaved }: {
  schedule?: { po_id: string; po_no: string; delivery_date: string };
  delivery?: DeliveryV2;
  onClose: () => void;
  onSaved?: (id: string) => void;
}) {
  const save = useSavePlanV2();
  const [date, setDate] = useState(() => delivery?.planned_date ?? defaultPlanDate(schedule?.delivery_date, todayBangkok()));
  const [boxes, setBoxes] = useState(delivery ? String(delivery.box_count) : '1');
  const [route, setRoute] = useState(delivery?.route_name ?? '');
  const [plate, setPlate] = useState(delivery?.vehicle_plate ?? '');
  const [driver, setDriver] = useState(delivery?.driver_name ?? '');
  const [stop, setStop] = useState(delivery?.stop_seq ? String(delivery.stop_seq) : '');
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const n = parseBoxes(boxes);
    const seq = parseStop(stop);
    if (!date) { setError(D.dateRequired); return; }
    if (n === null) { setError(V.boxesInvalid); return; }
    if (seq === undefined) { setError(D.stopInvalid); return; }
    setError(null);
    try {
      const d = await save.mutateAsync({
        poId: schedule?.po_id, deliveryId: delivery?.id, planned_date: date, box_count: n,
        route_name: route.trim(), vehicle_plate: plate.trim(), driver_name: driver.trim(), stop_seq: seq,
      });
      onClose();
      onSaved?.(d.id);
    } catch (e) { setError(errorMessage(e)); }
  };

  return (
    <Modal
      title={delivery ? V.editTitle(delivery.delivery_no) : V.planTitle(schedule?.po_no ?? '')}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={save.isPending}>{th.common.save}</PrimaryButton>
      </>}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <DateField label={D.plannedDate} value={date} onChange={setDate} />
        <Field label={V.boxes}>
          <input inputMode="numeric" value={boxes} onChange={e => setBoxes(e.target.value)} className={inputCls} style={inputStyle} aria-label={V.boxes} />
        </Field>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <Field label={D.route}><input value={route} onChange={e => setRoute(e.target.value)} className={inputCls} style={inputStyle} /></Field>
        <Field label={D.stopSeq}><input inputMode="numeric" value={stop} onChange={e => setStop(e.target.value)} className={inputCls} style={inputStyle} /></Field>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <Field label={D.vehicle}><input value={plate} onChange={e => setPlate(e.target.value)} className={inputCls} style={inputStyle} /></Field>
        <Field label={D.driver}><input value={driver} onChange={e => setDriver(e.target.value)} className={inputCls} style={inputStyle} /></Field>
      </div>
      {error && <p className="text-xs text-red-500" role="alert">{error}</p>}
    </Modal>
  );
}
