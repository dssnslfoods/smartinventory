import { useParams } from 'react-router-dom';
import { Printer } from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import { useDeliveries, useSosForDelivery } from '@/hooks/useFishDeliveries';
import { th } from '@/i18n/th';
import { PrimaryButton } from '@/components/fish/FishUi';
import { DeliveryNoteSheets } from '@/components/fish/DeliveryNoteSheets';

// FR-6.2 — /fish/deliveries/:id/print. Mounted outside FishLayout so nothing
// but the sheets reaches the paper.

const D = th.fish.deliveries;

export function FishDeliveryPrintPage() {
  const { id } = useParams<{ id: string }>();
  const company = useAuthStore(s => s.company);
  const { data: deliveries, isLoading } = useDeliveries();
  const { sos, isLoading: soLoading } = useSosForDelivery();
  const d = deliveries?.find(x => x.id === id);
  const so = d ? sos.get(d.so_id) : undefined;

  if (isLoading || soLoading) return <p className="p-8 text-sm">{th.common.loading}</p>;
  if (!d || !so) return <p className="p-8 text-sm">{D.notFound}</p>;
  return (
    <DeliveryNoteSheets
      delivery={d}
      so={so}
      companyName={company?.name ?? th.fish.moduleName}
      toolbar={<PrimaryButton onClick={() => window.print()}><Printer size={15} />{D.actPrint}</PrimaryButton>}
    />
  );
}

export default FishDeliveryPrintPage;
