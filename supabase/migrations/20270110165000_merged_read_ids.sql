-- R19, F12. Endast bakåt från ett redan behörighetsprövat kundkort.
CREATE FUNCTION public.gridex_merged_read_ids_v1(p_company_id uuid, p_root_ids uuid[])
RETURNS uuid[] LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
  WITH RECURSIVE cards(id) AS (
    SELECT c.id FROM public.customers c WHERE c.company_id=p_company_id AND c.id=ANY(p_root_ids)
    UNION
    SELECT child.id FROM cards parent JOIN public.customers child ON child.merged_into_customer_id=parent.id
      WHERE child.company_id=p_company_id AND child.merge_status='merged' AND child.merged_at IS NOT NULL
        AND EXISTS (SELECT FROM public.customer_merge_events e WHERE e.company_id=p_company_id
          AND e.primary_customer_id=parent.id AND e.merged_customer_id=child.id)
  )
  SELECT ARRAY(SELECT id FROM cards ORDER BY id)
$$;
REVOKE ALL ON FUNCTION public.gridex_merged_read_ids_v1(uuid,uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_merged_read_ids_v1(uuid,uuid[]) TO service_role;
