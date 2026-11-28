-- ============================================================
-- NSL-IIP Migration v26: rename the Fish MRP module to SmartFishFlow
-- ============================================================
--
-- Display name only. The key stays 'fish_mrp', so company_modules,
-- role_modules, user_module_roles, the /fish routes and every fn_* that
-- checks the key are untouched. v12's seed now carries the new name too,
-- so re-running v12 does not revert it.
--
-- Idempotent.
-- ============================================================

UPDATE public.modules
   SET name = 'SmartFishFlow', name_th = 'SmartFishFlow', updated_at = now()
 WHERE key = 'fish_mrp'
   AND (name, name_th) IS DISTINCT FROM ('SmartFishFlow', 'SmartFishFlow');
