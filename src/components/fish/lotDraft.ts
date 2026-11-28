import type { AuctionLot, LotInput } from '@/hooks/useFishLots';
import { todayBangkok } from '@/lib/fishFormat';
import { th } from '@/i18n/th';

// FR-1.1 / FR-1.2 form state. Validation here only spares a round trip; the
// RPC re-checks everything.

export type LotDraft = {
  auction_date:     string;
  species_id:       string;
  source_name:      string;
  auctioned_qty_kg: string;
  unit_price:       string;
  other_cost:       string;
  note:             string;
};

export function emptyDraft(): LotDraft {
  return {
    auction_date: todayBangkok(), species_id: '', source_name: '',
    auctioned_qty_kg: '', unit_price: '', other_cost: '0', note: '',
  };
}

export function draftFromLot(l: AuctionLot): LotDraft {
  return {
    auction_date:     l.auction_date,
    species_id:       l.species_id,
    source_name:      l.source_name ?? '',
    auctioned_qty_kg: String(l.auctioned_qty_kg),
    unit_price:       String(l.unit_price),
    other_cost:       String(l.other_cost),
    note:             l.note ?? '',
  };
}

/** Parse the draft. Returns the RPC input, or a Thai message to show. */
export function parseDraft(d: LotDraft): { input: LotInput } | { error: string } {
  const qty   = Number(d.auctioned_qty_kg);
  const price = Number(d.unit_price);
  const other = d.other_cost.trim() === '' ? 0 : Number(d.other_cost);
  if (!d.auction_date || !d.species_id || d.auctioned_qty_kg.trim() === '' || d.unit_price.trim() === '') {
    return { error: th.fish.lots.requiredFields };
  }
  if (!Number.isFinite(qty) || qty <= 0) return { error: th.fish.lots.qtyPositive };
  if (!Number.isFinite(price) || price < 0 || !Number.isFinite(other) || other < 0) {
    return { error: th.fish.lots.priceNonNeg };
  }
  return {
    input: {
      auction_date: d.auction_date, species_id: d.species_id,
      source_name: d.source_name.trim(), auctioned_qty_kg: qty,
      unit_price: price, other_cost: other, note: d.note.trim(),
    },
  };
}
