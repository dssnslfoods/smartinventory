-- ============================================================
-- NSL-IIP Migration v25: RLS helpers once per query on 4 more tables
-- ============================================================
--
-- Same change as v24, for the four tables the advisor still reported under
-- auth_rls_initplan: user_profiles, audit_log, user_module_roles,
-- notifications. auth.uid(), get_my_company_id() and get_my_role() are each
-- wrapped in (SELECT ...), so they run once per statement instead of once
-- per row.
--
-- Predicates are unchanged: same functions, operators, USING / WITH CHECK
-- split. ALTER POLICY keeps each policy's command and roles (audit_log's two
-- policies stay on PUBLIC, as they are today).
--
-- profiles_read is USING (true) and calls nothing, so it is not touched.
-- That policy lets any signed-in user read every user_profiles row in every
-- company; it is a separate, pre-existing finding (see CHANGELOG).
--
-- Applied 2026-11-28; results in docs/CHANGELOG.md.
--
-- Idempotent.
-- ============================================================

ALTER POLICY audit_log_insert ON public.audit_log
  WITH CHECK ((user_id = (SELECT auth.uid()))
              AND ((company_id = (SELECT public.get_my_company_id()))
                   OR ((SELECT public.get_my_role()) = 'super_admin'::text)));

ALTER POLICY audit_log_read ON public.audit_log
  USING (((company_id = (SELECT public.get_my_company_id()))
          AND ((SELECT public.get_my_role()) = ANY (ARRAY['admin'::text, 'super_admin'::text])))
         OR ((SELECT public.get_my_role()) = 'super_admin'::text));

ALTER POLICY notifications_select ON public.notifications
  USING (user_id = (SELECT auth.uid()));

ALTER POLICY notifications_update_own ON public.notifications
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

ALTER POLICY user_module_roles_select ON public.user_module_roles
  USING ((user_id = (SELECT auth.uid()))
         OR ((SELECT public.get_my_role()) = 'super_admin'::text)
         OR (((SELECT public.get_my_role()) = 'admin'::text)
             AND (company_id = (SELECT public.get_my_company_id()))));

ALTER POLICY profiles_write ON public.user_profiles
  USING (((SELECT public.get_my_role()) = 'super_admin'::text)
         OR (((SELECT public.get_my_role()) = 'admin'::text)
             AND ((id = (SELECT auth.uid())) OR (company_id = (SELECT public.get_my_company_id()))))
         OR (id = (SELECT auth.uid())))
  WITH CHECK (((SELECT public.get_my_role()) = 'super_admin'::text)
         OR (((SELECT public.get_my_role()) = 'admin'::text)
             AND ((id = (SELECT auth.uid())) OR (company_id = (SELECT public.get_my_company_id()))))
         OR (id = (SELECT auth.uid())));
