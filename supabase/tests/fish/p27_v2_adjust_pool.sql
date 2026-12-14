-- v67 tests (SmartFishFlow v2, R11): adjust the pool by the piece. Run through
-- run.sh after p26, whose lots it reuses: lot "R10" (group 1–2 กก. 5 pieces /
-- 7.5 kg on hand, nothing held; group 2–4 กก. 4 pieces / 12 kg, cost per
-- piece 523.3333) and lot "R10 ว่าง" (group 1–2 กก. 5 pieces / 7.5 kg).
\set ON_ERROR_STOP 1
\set NSL '''00000000-0000-0000-0000-000000000001'''
\set SNAPPER '''20000000-0000-0000-0000-000000000001'''

RESET ROLE;
SET client_min_messages = warning;
\ir ../../migration_v67.sql
\ir ../../migration_v67.sql
RESET client_min_messages;

SELECT t_ok('V67 fn2_adjust_pool is for signed-in users only and pins its search_path',
  has_function_privilege('authenticated', 'public.fn2_adjust_pool(uuid,integer,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_adjust_pool(uuid,integer,text)', 'EXECUTE')
  AND (SELECT p.proconfig @> ARRAY['search_path=public, pg_temp'] AND p.prosecdef
         FROM pg_proc p WHERE p.oid = 'public.fn2_adjust_pool(uuid,integer,text)'::regprocedure));

SELECT id AS c12 FROM fish_weight_classes WHERE species_id = :SNAPPER AND name = '1–2 กก.' \gset
SELECT id AS c24 FROM fish_weight_classes WHERE species_id = :SNAPPER AND name = '2–4 กก.' \gset
SELECT id AS lot1 FROM auction_lots WHERE source_name = 'R10' AND total_pcs IS NOT NULL \gset
SELECT id AS lot2 FROM auction_lots WHERE source_name = 'R10 ว่าง' \gset
SELECT id AS g12 FROM fish_lot_groups WHERE lot_id = :'lot1' AND weight_class_id = :'c12' \gset
SELECT id AS g24 FROM fish_lot_groups WHERE lot_id = :'lot1' AND weight_class_id = :'c24' \gset
SELECT id AS e12 FROM fish_lot_groups WHERE lot_id = :'lot2' AND weight_class_id = :'c12' \gset
SELECT id AS k1 FROM customers WHERE code = 'BK-1' \gset
SELECT id AS s1 FROM fish_customer_sites WHERE customer_id = :'k1' AND name = 'หน้าร้าน' \gset
SELECT (current_date + 1)::TEXT AS d1 \gset

SET ROLE authenticated;

-- ── Who may adjust ──
SELECT t_as('purchase');
SELECT t_err('V67 purchase cannot adjust the pool',
  format('SELECT fn2_adjust_pool(%L, -1, %L)', :'g12', 'ปลาตาย'), 'E_FORBIDDEN');
SELECT t_as('production');
SELECT t_err('V67 production cannot adjust the pool',
  format('SELECT fn2_adjust_pool(%L, -1, %L)', :'g12', 'ปลาตาย'), 'E_FORBIDDEN');

-- ── What an adjustment needs ──
SELECT t_as('admin');
SELECT t_err('V67 an unknown group is not found',
  format('SELECT fn2_adjust_pool(%L, -1, %L)', gen_random_uuid(), 'ปลาตาย'), 'E_NOT_FOUND');
SELECT t_err('V67 zero pieces is refused',
  format('SELECT fn2_adjust_pool(%L, 0, %L)', :'g12', 'ปลาตาย'), 'E_QTY_INVALID');
SELECT t_err('V67 a reason is required',
  format('SELECT fn2_adjust_pool(%L, -1, %L)', :'g12', '   '), 'E_INVALID_STATE');
SELECT t_err('V67 nothing comes back that no adjustment took',
  format('SELECT fn2_adjust_pool(%L, 1, %L)', :'g12', 'นับเจอ'), 'E_QTY_INVALID');

SELECT t_as('purchase');
CREATE TEMP TABLE p4 AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'R11 ยังไม่รับ', 0, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 2, 'price_per_pcs', 100)));
SELECT id AS g4 FROM fish_lot_groups WHERE lot_id = (SELECT id FROM p4) \gset
SELECT t_as('admin');
SELECT t_err('V67 a lot not yet in the pool cannot be adjusted',
  format('SELECT fn2_adjust_pool(%L, -1, %L)', :'g4', 'ปลาตาย'), 'E_INVALID_STATE');

-- ── Take a piece out, then give it back ──
SELECT t_as('executive');
SELECT COALESCE(SUM(cost_amount), 0) AS m_cost FROM rpt2_margin(NULL, NULL, 'species') \gset
SELECT t_as('admin');
SELECT fn2_adjust_pool(:'g12', -1, '  ปลาตาย 1 ตัว  ');
SELECT t_ok('V67 a write-off takes the piece with its share of the estimated kg, names its reason and its admin',
  qty_pcs = -1 AND qty_kg = -1.5 AND note = 'ปลาตาย 1 ตัว' AND created_by IS NOT NULL
  AND ref_type = 'fish_lot_groups' AND ref_id = :'g12',
  format('%s %s %s', qty_pcs, qty_kg, note))
  FROM pool_ledger WHERE lot_group_id = :'g12' AND movement = 'ADJUST';
SELECT t_ok('V67 the pool shows one piece fewer',
  on_hand_pcs = 4 AND on_hand_kg = 6 AND available_pcs = 4, format('%s %s %s', on_hand_pcs, on_hand_kg, available_pcs))
  FROM v2_pool_balance WHERE lot_group_id = :'g12';
SELECT fn2_adjust_pool(:'g12', 1, 'นับผิด เจอปลาตัวนั้น');
SELECT t_ok('V67 a piece given back comes in at the class middle',
  on_hand_pcs = 5 AND on_hand_kg = 7.5, format('%s %s', on_hand_pcs, on_hand_kg))
  FROM v2_pool_balance WHERE lot_group_id = :'g12';
SELECT t_err('V67 stock never rises above what was received',
  format('SELECT fn2_adjust_pool(%L, 1, %L)', :'g12', 'นับเจอ'), 'E_QTY_INVALID');

-- ── Held pieces stay ──
SELECT t_as('executive');
SELECT fn2_set_group_price(:'g24', 600, NULL);
SELECT t_as('sales');
SELECT fn2_book(:'k1',
  jsonb_build_array(jsonb_build_object('lot_group_id', :'g24', 'pcs', 2, 'schedules', jsonb_build_array(
    jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 2)))), NULL);
SELECT t_as('admin');
SELECT t_err('V67 a write-off never takes booked pieces',
  format('SELECT fn2_adjust_pool(%L, -3, %L)', :'g24', 'ปลาเสีย'), 'E_INSUFFICIENT_STOCK');
SELECT fn2_adjust_pool(:'g24', -2, 'ปลาเสีย');
SELECT t_ok('V67 the free pieces go and the booked ones stay',
  on_hand_pcs = 2 AND held_pcs = 2 AND available_pcs = 0 AND on_hand_kg = 6,
  format('%s %s %s %s', on_hand_pcs, held_pcs, available_pcs, on_hand_kg))
  FROM v2_pool_balance WHERE lot_group_id = :'g24';

-- ── Empty a group ──
SELECT fn2_adjust_pool(:'e12', -5, 'ปลาเสียทั้งกลุ่ม');
SELECT t_ok('V67 the last pieces take all the kg the group still holds',
  (SELECT COALESCE(SUM(qty_pcs), 0) = 0 AND COALESCE(SUM(qty_kg), 0) = 0 FROM pool_ledger WHERE lot_group_id = :'e12'));
SELECT t_err('V67 an empty group has nothing to write off',
  format('SELECT fn2_adjust_pool(%L, -1, %L)', :'e12', 'ปลาเสีย'), 'E_INSUFFICIENT_STOCK');

-- ── Money ──
SELECT t_as('executive');
SELECT t_ok('V67 stock value follows the pieces left at the same cost per piece',
  on_hand_pcs = 2 AND cost_per_pcs = 523.3333 AND stock_value = 1046.67,
  format('%s %s %s', on_hand_pcs, cost_per_pcs, stock_value))
  FROM rpt2_pool_summary() WHERE lot_group_id = :'g24';
SELECT t_ok('V67 a write-off does not touch the margin',
  COALESCE(SUM(cost_amount), 0) = :m_cost, format('%s / %s', COALESCE(SUM(cost_amount), 0), :m_cost))
  FROM rpt2_margin(NULL, NULL, 'species');
SELECT t_ok('V67 the ledger stays append-only: every adjustment is its own row',
  (SELECT count(*) FROM pool_ledger WHERE movement = 'ADJUST' AND lot_group_id IN (:'g12', :'g24', :'e12')) = 4);

RESET ROLE;
