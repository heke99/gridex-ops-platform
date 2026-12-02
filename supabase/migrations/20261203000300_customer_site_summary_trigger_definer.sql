-- AUTH01.01: a company handler (operations membership, company role with sites.write, no global
-- role) could read a site but every save through the product writer failed with 42501
-- "permission denied for function gridex_refresh_customer_process_summary". The writer always
-- sends `status`, so trg_customer_sites_refresh_process_summary fires; the trigger function ran
-- as the invoking session role and called the summary function, which is deliberately executable
-- only by service_role (and the retention owner).
--
-- The trigger function becomes SECURITY DEFINER with a pinned search_path. The body is unchanged.
-- The summary function keeps its closed grants: authenticated/anon still cannot call it directly.
-- A trigger function cannot be invoked outside its trigger, and it only fires for a customer_sites
-- row the session was already allowed to insert/update/delete by RLS. The refresh it performs is
-- bound to that row's (company_id, customer_id): it updates customers only WHERE id=customer_id
-- AND company_id=company_id, so a row pointing at a foreign customer matches nothing.

CREATE OR REPLACE FUNCTION public.gridex_refresh_customer_summary_from_site_trigger() RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
begin
  perform public.gridex_refresh_customer_process_summary(
    coalesce(new.company_id,old.company_id),
    coalesce(new.customer_id,old.customer_id),
    case when tg_op='DELETE' then 'site_deleted' else concat_ws(':',new.id::text,coalesce(new.onboarding_status,''),coalesce(new.next_action,'')) end
  );
  return coalesce(new,old);
end;
$$;

ALTER FUNCTION public.gridex_refresh_customer_summary_from_site_trigger() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.gridex_refresh_customer_summary_from_site_trigger() FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.gridex_refresh_customer_summary_from_site_trigger() TO service_role;
