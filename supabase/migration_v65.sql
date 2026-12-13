-- ============================================================================
-- v65 — SmartFishFlow: only a Fish admin deletes a customer
--
-- The owner asked (2026-12-13) that an administrator be able to delete a
-- customer from the customer master. v13's customers_write policy is FOR ALL
-- for sales and admin, so sales could already delete through the API. This
-- splits it: sales and admin still insert and update, only admin deletes.
--
-- A customer that a demand, booking or sales order names cannot be deleted:
-- those foreign keys are ON DELETE RESTRICT (23503), and the UI tells the
-- user to switch the customer off instead. Deleting an unused customer
-- removes its sites (fish_customer_sites, ON DELETE CASCADE) unless a
-- schedule names one, which refuses the delete the same way. The audit
-- trigger on customers records the delete.
--
-- fish_customer_sites keeps its v56 policy: sales manage sites.
--
-- Re-run v65 after any re-run of v13 (which recreates customers_write).
-- Idempotent.
-- Rollback: DROP POLICY customers_insert, customers_update, customers_delete
-- ON public.customers, then re-create v13's customers_write.
-- ============================================================================

BEGIN;

DROP POLICY IF EXISTS customers_write ON public.customers;

DROP POLICY IF EXISTS customers_insert ON public.customers;
CREATE POLICY customers_insert ON public.customers
  FOR INSERT TO authenticated
  WITH CHECK (public.app_in_scope(company_id) AND public.app_current_role() IN ('sales', 'admin'));

DROP POLICY IF EXISTS customers_update ON public.customers;
CREATE POLICY customers_update ON public.customers
  FOR UPDATE TO authenticated
  USING      (public.app_in_scope(company_id) AND public.app_current_role() IN ('sales', 'admin'))
  WITH CHECK (public.app_in_scope(company_id) AND public.app_current_role() IN ('sales', 'admin'));

DROP POLICY IF EXISTS customers_delete ON public.customers;
CREATE POLICY customers_delete ON public.customers
  FOR DELETE TO authenticated
  USING (public.app_in_scope(company_id) AND public.app_current_role() = 'admin');

COMMIT;
