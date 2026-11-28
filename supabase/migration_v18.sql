-- ============================================================
-- NSL-IIP Migration v18: views run with the caller's RLS
-- ============================================================
--
-- Requires v17. Clears the Supabase advisor's only ERROR-level finding
-- (`security_definer_view`, 14 views).
--
-- A view without `security_invoker` reads its base tables as the view's owner
-- (postgres), so RLS on items / inventory_lots / inventory_transactions /
-- warehouses / item_groups / stock_thresholds is skipped for anyone who
-- selects from the view. Seven views were already converted at some point;
-- three of those (v_inventory_turnover, v_stock_alerts, v_stock_position)
-- still read v_stock_onhand, which was not — so RLS was being bypassed one
-- level down anyway. Converting the inner views is what actually closes it.
--
-- Why v17 had to come first: every inventory_lots row had company_id = NULL,
-- so the lot-based views below could only show data because they bypassed
-- RLS. After v17 every lot belongs to a company and these can run as the
-- caller without losing a row.
--
-- v_login_public_stats is converted too. The client never selects it
-- directly; it is read only through get_login_public_stats(), a SECURITY
-- DEFINER function owned by postgres, so inside that call the "invoker" is
-- still postgres and the login page keeps its numbers.
--
-- ALTER VIEW ... SET (security_invoker) does not rewrite the view, so no
-- dependent view needs recreating and order does not matter. Rollback for any
-- single view is `ALTER VIEW public.<name> SET (security_invoker = off);`.
--
-- Run in Supabase SQL Editor. Idempotent.
-- ============================================================

-- Lot / valuation chain
ALTER VIEW public.v_item_wac            SET (security_invoker = on);
ALTER VIEW public.v_stock_onhand        SET (security_invoker = on);
ALTER VIEW public.v_lot_detail          SET (security_invoker = on);
ALTER VIEW public.v_lot_aging           SET (security_invoker = on);
ALTER VIEW public.v_vv_lots             SET (security_invoker = on);
ALTER VIEW public.v_item_lot_summary    SET (security_invoker = on);
ALTER VIEW public.v_slow_moving         SET (security_invoker = on);
ALTER VIEW public.v_reorder_suggestions SET (security_invoker = on);
ALTER VIEW public.v_transfer_imbalance  SET (security_invoker = on);

-- Transaction summaries
ALTER VIEW public.v_monthly_summary     SET (security_invoker = on);
ALTER VIEW public.v_monthly_total       SET (security_invoker = on);
ALTER VIEW public.v_active_item_count   SET (security_invoker = on);
ALTER VIEW public.v_stock_provenance    SET (security_invoker = on);

-- Login page (read only via the SECURITY DEFINER get_login_public_stats())
ALTER VIEW public.v_login_public_stats  SET (security_invoker = on);

-- ============================================================
-- Done. v18: all 21 public views now run with the caller's RLS.
-- ============================================================
