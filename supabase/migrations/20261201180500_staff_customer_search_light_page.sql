-- API-113: light Staff customer list page without an exact total.
--
-- gridex_staff_customer_search_v1 materializes the whole match set and counts
-- it to return an exact total, even for the first 25 customers. It stays the
-- default (old clients unchanged). This function serves the opt-in light mode
-- (include_total=false): the same filter, order and tenant predicate, reading
-- only page_size + 1 rows to decide has_more. Measured in an isolated PG17
-- container with 60 000 customers in one company, empty search: 1 818 shared
-- buffers plus 250 temp blocks -> 6 shared buffers, same first-page IDs.
--
-- Same security shape as v1: SECURITY INVOKER, STABLE, empty search_path,
-- company_id equality first, EXECUTE only for service_role.

create function public.gridex_staff_customer_search_light_v1(
  p_company_id uuid, p_query text, p_page integer, p_page_size integer, p_status text, p_customer_type text
) returns jsonb
language plpgsql
stable
set search_path = ''
as $$
DECLARE v_ids uuid[];
BEGIN
  IF p_company_id IS NULL OR p_page IS NULL OR p_page NOT BETWEEN 1 AND 1000000 OR p_page_size IS NULL OR p_page_size NOT BETWEEN 1 AND 100
    OR p_query IS NULL OR length(p_query)>200 THEN
    RAISE EXCEPTION 'staff_customer_search_invalid' USING ERRCODE='22023';
  END IF;
  SELECT coalesce(array_agg(page.id ORDER BY page.created_at DESC, page.id DESC), ARRAY[]::uuid[]) INTO v_ids FROM (
    SELECT c.id, c.created_at FROM public.customers c WHERE c.company_id=p_company_id
      AND (c.source IS NULL OR c.source<>'ediel_portal_test')
      AND (p_status='archived' OR c.status IS NULL OR c.status NOT IN('archived','deleted','deleted_test_only','pending_deletion'))
      AND (p_status IS NULL OR p_status='all' OR c.status=p_status)
      AND (p_customer_type IS NULL OR p_customer_type='all' OR c.customer_type=p_customer_type
        OR (p_customer_type='private' AND c.customer_type IS NULL))
      AND (strpos(lower(coalesce(c.full_name,'')),lower(p_query))>0
        OR strpos(lower(coalesce(c.company_name,'')),lower(p_query))>0
        OR strpos(lower(coalesce(c.email,'')),lower(p_query))>0
        OR strpos(lower(coalesce(c.phone,'')),lower(p_query))>0
        OR strpos(lower(coalesce(c.personal_number,'')),lower(p_query))>0
        OR strpos(lower(coalesce(c.org_number,'')),lower(p_query))>0
        OR strpos(lower(coalesce(c.customer_number,'')),lower(p_query))>0
        OR strpos(lower(coalesce(c.first_name,'')),lower(p_query))>0
        OR strpos(lower(coalesce(c.last_name,'')),lower(p_query))>0)
    ORDER BY c.created_at DESC, c.id DESC
    LIMIT p_page_size + 1 OFFSET (p_page-1)*p_page_size
  ) page;
  RETURN jsonb_build_object(
    'customer_ids', to_jsonb(v_ids[1:p_page_size]),
    'has_more', cardinality(v_ids) > p_page_size);
END$$;

revoke all on function public.gridex_staff_customer_search_light_v1(uuid, text, integer, integer, text, text) from public, anon, authenticated;
grant execute on function public.gridex_staff_customer_search_light_v1(uuid, text, integer, integer, text, text) to service_role;
