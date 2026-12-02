SELECT t_ok('v38 helpers stable for ' || full_name || COALESCE(' ' || role, ''), t_helper_drift(id) = '', t_helper_drift(id)) FROM user_profiles;
SELECT t_ok('v38 search_path', string_agg(proname, ',' ORDER BY proname) = 'app_is_super_admin,app_visible_companies,can_access_module,get_my_module_role,my_active_role', string_agg(proname, ',' ORDER BY proname))
FROM pg_proc WHERE proconfig::text = '{"search_path=public, pg_temp"}'
  -- v45 functions follow the same rule; this check is about the v38 helpers.
  AND proname NOT IN ('fn_add_so_line', 'fn_alloc_open_kg', 'fn_allocation_free_rows', 'fn_cancel_so',
                      'fn_complete_production', 'fn_confirm_so', 'fn_release_allocation',
                      'fn_book_lots', 'fn_trg_stock_broadcast',
                      -- v49 rewrote fn_allocate and set the search_path with it.
                      'fn_allocate',
                      -- v50 rewrote fn_set_lot_price the same way.
                      'fn_set_lot_price',
                      -- v51 adds these with the same rule.
                      'fn_set_so_line_processing', 'fn_production_processing_rows', 'fn_add_so_line_processed',
                      -- v52 adds these with the same rule.
                      'fn_set_so_processing', 'fn_trg_so_processing_fits', 'fn_production_order_processing_rows',
                      -- v54 adds these with the same rule.
                      'fn_geo_km', 'fn_delivery_stops', 'fn_route_deliveries',
                      -- v55 adds this with the same rule.
                      'fn_route_deliveries_by_road');
