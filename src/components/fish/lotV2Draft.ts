import type { AuctionLot } from '@/hooks/useFishLots';
import type { LotGroup, LotV2Input } from '@/hooks/useFishLotsV2';
import { emptyGroup, parseGroups, type GroupDraft, type GroupInput } from '@/lib/fishLotGroups';
import { todayBangkok } from '@/lib/fishFormat';
import { th } from '@/i18n/th';

// Flow v2 lot form state (FR2-1.1 header + FR2-1.2 groups, v71: pieces and
// baht per kg per group; the kg is weighed at receipt). Validation here only spares a round trip;
// fn2_create_lot / fn2_update_lot re-check it all.

export type LotV2Draft = {
  auction_date: string;
  species_id:   string;
  source_name:  string;
  other_cost:   string;
  note:         string;
  groups:       GroupDraft[];
};

export function emptyV2Draft(): LotV2Draft {
  return {
    auction_date: todayBangkok(), species_id: '', source_name: '', other_cost: '0', note: '',
    groups: [emptyGroup()],
  };
}

/** The lot's other costs: v66/v71 keep purchase + other costs in other_cost. */
export function lotOtherCost(l: Pick<AuctionLot, 'other_cost' | 'purchase_cost'>): number {
  return Math.round((l.other_cost - (l.purchase_cost ?? 0)) * 100) / 100;
}

export function v2DraftFromLot(l: AuctionLot, groups: LotGroup[]): LotV2Draft {
  return {
    auction_date: l.auction_date,
    species_id:   l.species_id,
    source_name:  l.source_name ?? '',
    other_cost:   String(lotOtherCost(l)),
    note:         l.note ?? '',
    groups:       groups.length > 0
      ? groups.map(g => ({
          weight_class_id: g.weight_class_id,
          pcs:   String(g.auctioned_pcs),
          price: g.price_per_kg === null ? '' : String(g.price_per_kg),
        }))
      : [emptyGroup()],
  };
}

/** Parse the draft. Returns the RPC input, or a Thai message to show. */
export function parseV2Draft(d: LotV2Draft): { input: LotV2Input; groups: GroupInput[] } | { error: string } {
  const L = th.fish.lotsV2;
  if (!d.auction_date || !d.species_id) return { error: L.requiredFields };
  const other = d.other_cost.trim() === '' ? 0 : Number(d.other_cost);
  if (!Number.isFinite(other) || other < 0) return { error: th.fish.lots.priceNonNeg };
  const parsed = parseGroups(d.groups);
  if ('error' in parsed) return { error: L.groupErr[parsed.error] };
  return {
    input: {
      auction_date: d.auction_date, species_id: d.species_id, source_name: d.source_name.trim(),
      other_cost: other, note: d.note.trim(),
    },
    groups: parsed.groups,
  };
}
