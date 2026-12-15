import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useCreateLotV2 } from '@/hooks/useFishLotsV2';
import { errorMessage } from '@/lib/errors';
import { th } from '@/i18n/th';
import { LotV2Form } from '@/components/fish/LotV2Form';
import { emptyV2Draft, parseV2Draft, type LotV2Draft } from '@/components/fish/lotV2Draft';
import { PrimaryButton, SecondaryButton, FormError } from '@/components/fish/FishUi';

// Flow v2, FR2-1.1 + 1.2 — record an auction result in pieces, split into
// weight-class groups. purchase and admin only (route guard + fn2_create_lot).

export function FishLotNewV2Page() {
  const navigate = useNavigate();
  const create = useCreateLotV2();
  const [draft, setDraft] = useState<LotV2Draft>(emptyV2Draft);
  const [error, setError] = useState<string | null>(null);
  const L = th.fish.lots;

  const submit = async () => {
    const parsed = parseV2Draft(draft);
    if ('error' in parsed) { setError(parsed.error); return; }
    setError(null);
    try {
      const id = await create.mutateAsync({ input: parsed.input, groups: parsed.groups });
      navigate(`/fish/lots/${id}`, { replace: true });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div className="max-w-3xl">
      <Link to="/fish/lots" className="inline-flex items-center gap-1 rounded text-sm mb-3 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fish-ring)]" style={{ color: 'var(--text-muted)' }}>
        <ArrowLeft size={14} /> {L.back}
      </Link>
      <h1 className="text-xl font-bold leading-snug mb-4" style={{ color: 'var(--text)' }}>{L.newLot}</h1>

      <div className="rounded-xl border p-5" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        <LotV2Form draft={draft} onChange={setDraft} />
        {error && <FormError className="mt-3">{error}</FormError>}
        <div className="flex justify-end gap-2 mt-5">
          <SecondaryButton onClick={() => navigate('/fish/lots')}>{th.common.cancel}</SecondaryButton>
          <PrimaryButton onClick={submit} busy={create.isPending}>{th.common.save}</PrimaryButton>
        </div>
      </div>
    </div>
  );
}

export default FishLotNewV2Page;
