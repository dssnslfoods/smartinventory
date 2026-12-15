import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useCreateLot } from '@/hooks/useFishLots';
import { errorMessage } from '@/lib/errors';
import { th } from '@/i18n/th';
import { LotForm } from '@/components/fish/LotForm';
import { emptyDraft, parseDraft, type LotDraft } from '@/components/fish/lotDraft';
import { PrimaryButton, SecondaryButton, FormError } from '@/components/fish/FishUi';

// FR-1.1 — record an auction result. purchase and admin only (route guard +
// fn_create_lot role check). Lands on the new lot's page.

export function FishLotNewPage() {
  const navigate = useNavigate();
  const create = useCreateLot();
  const [draft, setDraft] = useState<LotDraft>(emptyDraft);
  const [error, setError] = useState<string | null>(null);
  const L = th.fish.lots;

  const submit = async () => {
    const parsed = parseDraft(draft);
    if ('error' in parsed) { setError(parsed.error); return; }
    setError(null);
    try {
      const lot = await create.mutateAsync(parsed.input);
      navigate(`/fish/lots/${lot.id}`, { replace: true });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div className="max-w-2xl">
      <Link to="/fish/lots" className="inline-flex items-center gap-1 rounded text-sm mb-3 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fish-ring)]" style={{ color: 'var(--text-muted)' }}>
        <ArrowLeft size={14} /> {L.back}
      </Link>
      <h1 className="text-xl font-bold leading-snug mb-4" style={{ color: 'var(--text)' }}>{L.newLot}</h1>

      <div className="rounded-xl border p-5" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        <LotForm draft={draft} onChange={setDraft} />
        {error && <FormError className="mt-3">{error}</FormError>}
        <div className="flex justify-end gap-2 mt-5">
          <SecondaryButton onClick={() => navigate('/fish/lots')}>{th.common.cancel}</SecondaryButton>
          <PrimaryButton onClick={submit} busy={create.isPending}>{th.common.save}</PrimaryButton>
        </div>
      </div>
    </div>
  );
}

export default FishLotNewPage;
