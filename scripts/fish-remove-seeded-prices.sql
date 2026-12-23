-- ============================================================================
-- SmartFishFlow — remove the starting prices v73 took from the old price
-- rounds, so round 1 of every size is a price purchasing set itself (owner,
-- 2026-12-23). fish-clear-transactions.sql had kept them.
--
-- Run by the owner in the Supabase SQL Editor (as postgres). All or nothing.
-- Removes only the prices that carry v73's note, with their copies on the
-- lots, and closes the gap in the round numbers. A price purchasing set stays
-- in force. A size left with no price waits for one ("รอตั้งราคา") and cannot
-- be booked. If a booking was made at a starting price, a foreign key stops
-- the script and nothing changes. The audit log keeps the removed rows.
-- Safe to run again.
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '10s';
LOCK TABLE public.fish_species_prices, public.fish_price_rounds IN SHARE ROW EXCLUSIVE MODE;

DO $seeded$
DECLARE
  c_note TEXT := 'ราคาเริ่มต้นจากรอบที่อนุมัติล่าสุด';   -- as written by v73
  v_ids  UUID[];
  v_r    RECORD;
BEGIN
  SELECT COALESCE(array_agg(id), '{}') INTO v_ids FROM public.fish_species_prices WHERE note = c_note;

  DELETE FROM public.fish_price_rounds WHERE species_price_id = ANY (v_ids);
  DELETE FROM public.fish_species_prices WHERE id = ANY (v_ids);

  -- One row at a time, lowest first: a number is always free when it is taken.
  FOR v_r IN
    SELECT id, round_no, row_number() OVER (PARTITION BY company_id, weight_class_id ORDER BY round_no) AS n
      FROM public.fish_species_prices ORDER BY company_id, weight_class_id, round_no
  LOOP
    UPDATE public.fish_species_prices SET round_no = v_r.n WHERE id = v_r.id AND round_no <> v_r.n;
  END LOOP;
  FOR v_r IN
    SELECT id, round_no, row_number() OVER (PARTITION BY lot_group_id ORDER BY round_no) AS n
      FROM public.fish_price_rounds ORDER BY lot_group_id, round_no
  LOOP
    UPDATE public.fish_price_rounds SET round_no = v_r.n WHERE id = v_r.id AND round_no <> v_r.n;
  END LOOP;
END;
$seeded$;

COMMIT;

SELECT s.name_th AS species, w.name AS weight_class, p.round_no, p.price_per_kg, p.superseded_at IS NULL AS in_force
  FROM public.fish_weight_classes w
  JOIN public.fish_species s ON s.id = w.species_id
  LEFT JOIN public.fish_species_prices p ON p.weight_class_id = w.id
 ORDER BY 1, w.min_kg, p.round_no;
