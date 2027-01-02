-- Granskningssidan läser en hel månad. Hämta alla beroenden till högst
-- 1 000 underlag i samma ögonblick. Begränsa aldrig antalet försök per
-- underlag. Val av utkast, belopp, fakturaväg och status görs som tidigare.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION public.gridex_invoice_review_inputs_v1(
  p_company_id uuid, p_year integer, p_month integer, p_after_id uuid
) RETURNS json
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog SET plan_cache_mode = force_custom_plan AS $$
  WITH basis AS MATERIALIZED (
    SELECT b.id,b.customer_id,b.contract_id,b.customer_contract_id,b.status,b.readiness_status,
      b.total_kwh,b.billing_period_start,b.billing_period_end,b.missing_values_count,b.price_area,b.billing_block_reason
    FROM public.billing_underlays b
    WHERE b.company_id=p_company_id AND b.underlay_year=p_year AND b.underlay_month=p_month
      AND (p_after_id IS NULL OR b.id>p_after_id)
      AND b.billing_block_reason IS DISTINCT FROM 'billing_underlay_replaced'
    ORDER BY b.id LIMIT 1000
  ), attempts AS MATERIALIZED (
    SELECT i.id,i.billing_underlay_id,i.customer_id,i.status,i.total_kwh,i.amount_inc_vat,
      json_build_object('approval',json_build_object('status',i.metadata#>'{approval,status}')) AS metadata,
      i.export_run_id,i.export_file_id,i.provider_status,i.provider,i.environment,i.created_at
    FROM public.invoice_export_items i JOIN basis b ON b.id=i.billing_underlay_id
    WHERE i.company_id=p_company_id AND i.status<>'cancelled'
  ), invoices AS (
    SELECT v.id,v.invoice_export_item_id,v.status,v.total_kwh,v.consumption_kwh,v.amount_inc_vat,v.amount_to_pay,v.partner_invoice_reference
    FROM public.customer_invoices v JOIN attempts a ON a.id=v.invoice_export_item_id
    WHERE v.company_id=p_company_id
  ), people AS (
    SELECT c.id,c.customer_number,c.first_name,c.last_name,c.company_name,c.name
    FROM public.customers c WHERE c.company_id=p_company_id AND c.id IN (SELECT customer_id FROM basis)
  ), contracts AS (
    SELECT k.id,k.contract_name,k.contract_type,k.price_area_used
    FROM public.customer_contracts k WHERE k.company_id=p_company_id
      AND k.id IN (SELECT coalesce(customer_contract_id,contract_id) FROM basis)
  ), runs AS (
    SELECT r.id,r.provider,r.environment FROM public.invoice_export_runs r
    WHERE r.company_id=p_company_id AND r.id IN (
      SELECT export_run_id FROM attempts WHERE status='pending' AND export_file_id IS NULL
    )
  )
  SELECT json_build_object(
    'company', p_company_id,
    'underlays', coalesce((SELECT json_agg(b ORDER BY b.id) FROM basis b),'[]'),
    'items', coalesce((SELECT json_agg(a ORDER BY a.id) FROM attempts a),'[]'),
    'invoices', coalesce((SELECT json_agg(v ORDER BY v.id) FROM invoices v),'[]'),
    'customers', coalesce((SELECT json_agg(c) FROM people c),'[]'),
    'contracts', coalesce((SELECT json_agg(k) FROM contracts k),'[]'),
    'runs', coalesce((SELECT json_agg(r) FROM runs r),'[]')
  )
$$;
REVOKE ALL ON FUNCTION public.gridex_invoice_review_inputs_v1(uuid,integer,integer,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_invoice_review_inputs_v1(uuid,integer,integer,uuid) TO service_role;
COMMIT;
