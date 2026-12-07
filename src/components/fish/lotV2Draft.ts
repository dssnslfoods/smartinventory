import type { AuctionLot } from '@/hooks/useFishLots';
import type { LotGroup, LotV2Input } from '@/hooks/useFishLotsV2';
import { emptyGroup, parseGroups, parsePcs, type GroupDraft, type GroupInput } from '@/lib/fishLotGroups';
import { todayBangkok } from '@/lib/fishFormat';
import { th } from '@/i18n/th';

// Flow v2 lot form state (FR2-1.1 header + FR2-1.2 groups). Validation here
// only spares a round trip; fn2_create_lot / fn2_update_lot re-check it all.

export type LotV2Draft = {
  auction_date: string;
  species_id:   string;
  source_name:  string;
  total_pcs:    string;
  total_kg:     string;
  unit_price:   string;
  other_cost:   string;
  note:         string;
  groups:       GroupDraft[];
};

export function emptyV2Draft(): LotV2Draft {
  return {
    auction_date: todayBangkok(), species_id: '', source_name: '',
    total_pcs: '', total_kg: '', unit_price: '', other_cost: '0', note: '',
    groups: [emptyGroup()],
  };
}

export function v2DraftFromLot(l: AuctionLot, groups: LotGroup[]): LotV2Draft {
  return {
    auction_date: l.auction_date,
    species_id:   l.species_id,
    source_name:  l.source_name ?? '',
    total_pcs:    String(l.total_pcs ?? ''),
    total_kg:     String(l.auctioned_qty_kg),
    unit_price:   String(l.unit_price),
    other_cost:   String(l.other_cost),
    note:         l.note ?? '',
    groups:       groups.length > 0
      ? groups.map(g => ({ weight_class_id: g.weight_class_id, pcs: String(g.auctioned_pcs), kg: String(g.auctioned_kg) }))
      : [emptyGroup()],
  };
}

/** Parse the draft. Returns the RPC input, or a Thai message to show. */
export function parseV2Draft(d: LotV2Draft): { input: LotV2Input; groups: GroupInput[] } | { error: string } {
  const L = th.fish.lotsV2;
  if (!d.auction_date || !d.species_id || d.total_pcs.trim() === '' || d.total_kg.trim() === '' || d.unit_price.trim() === '') {
    return { error: L.requiredFields };
  }
  const pcs   = parsePcs(d.total_pcs);
  const kg    = Number(d.total_kg);
  const price = Number(d.unit_price);
  const other = d.other_cost.trim() === '' ? 0 : Number(d.other_cost);
  if (pcs === null) return { error: L.pcsInvalid };
  if (!Number.isFinite(kg) || kg <= 0) return { error: th.fish.lots.qtyPositive };
  if (!Number.isFinite(price) || price < 0 || !Number.isFinite(other) || other < 0) {
    return { error: th.fish.lots.priceNonNeg };
  }
  const parsed = parseGroups(d.groups, pcs);
  if ('error' in parsed) return { error: L.groupErr[parsed.error] };
  return {
    input: {
      auction_date: d.auction_date, species_id: d.species_id, source_name: d.source_name.trim(),
      total_pcs: pcs, total_kg: kg, unit_price: price, other_cost: other, note: d.note.trim(),
    },
    groups: parsed.groups,
  };
}
