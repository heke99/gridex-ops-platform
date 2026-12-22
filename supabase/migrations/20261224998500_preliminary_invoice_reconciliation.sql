-- Avstämning av en preliminär faktura (efter 20261224340000 och 20261224892000).
--
--   * En utfärdad preliminär faktura stäms av när mätvärdena kommer, oavsett om månaden är låst. Funktionen kräver redan att
--     fakturan är utfärdad på just det underlaget, så ett öppet underlag kan aldrig stämmas av.
--   * Uppskattad förbrukning och dess avstämning faktureras separat, aldrig på en samlingsfaktura: avstämningen krediterar
--     hela den preliminära fakturan och skulle annars ta med de andra anläggningarna.
--   * En preliminär faktura som redan är avstämd kan inte krediteras en gång till med en kreditnota.
--
-- Funktionerna ändras i den kropp som gäller när migreringen körs. Varje ankare måste finnas exakt en gång, annars avbryts
-- migreringen.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local check_function_bodies = on;

create function pg_temp.gridex_patch_v1(p_signature text, p_anchors text[], p_replacements text[]) returns void
language plpgsql as $patch$
declare
  v_oid oid := to_regprocedure(p_signature);
  v_body text;
  v_new text;
  v_definition text;
begin
  if v_oid is null then
    raise exception 'patch_function_missing:%', p_signature using errcode = '55000';
  end if;
  select p.prosrc, pg_get_functiondef(p.oid) into strict v_body, v_definition from pg_catalog.pg_proc p where p.oid = v_oid;
  v_new := v_body;
  for i in 1 .. cardinality(p_anchors) loop
    if (length(v_new) - length(replace(v_new, p_anchors[i], ''))) <> length(p_anchors[i]) then
      raise exception 'patch_anchor_count:%:%', p_signature, i using errcode = '55000';
    end if;
    v_new := replace(v_new, p_anchors[i], p_replacements[i]);
  end loop;
  if (length(v_definition) - length(replace(v_definition, v_body, ''))) <> length(v_body) then
    raise exception 'patch_body_count:%', p_signature using errcode = '55000';
  end if;
  execute replace(v_definition, v_body, v_new);
end;
$patch$;

select pg_temp.gridex_patch_v1('public.gridex_store_preliminary_reconciliation_v1(uuid,uuid,uuid,jsonb,uuid)',
  array[$r$  -- En öppen månad räknas om med slutvärdena i stället; bara en låst period stäms av.
  IF NOT EXISTS (SELECT FROM public.billing_period_locks l
                 WHERE (l.company_id, l.billing_year, l.billing_month) = (p_company_id, original.underlay_year, original.underlay_month)
                   AND l.status IN ('locked', 'exported', 'closed')) THEN
    RAISE EXCEPTION 'preliminary_reconciliation_month_open' USING ERRCODE = '55000';
  END IF;

$r$],
  array[$r$  -- Månadens lås saknar betydelse: kravet nedan på en utfärdad faktura räcker, och ett fakturerat underlag räknas inte om.
$r$]);

select pg_temp.gridex_patch_v1('public.gridex_prepare_consolidated_invoice_v1(uuid,uuid,text,text,text,uuid,jsonb)',
  array[$r$  SELECT array_agg(u.id ORDER BY u.id) INTO current_ids
$r$,
$r$    AND c.consolidated_invoice IS TRUE AND u.energy_direction='consumption' AND u.settlement_type='invoice';$r$],
  array[$r$  IF EXISTS(SELECT FROM public.billing_underlays u WHERE u.company_id=p_company_id AND u.customer_id=p_customer_id
      AND u.id=ANY(selected_ids) AND u.source_system LIKE '%consumption_estimate%') THEN
    RAISE EXCEPTION 'invoice_group_estimate_billed_separately' USING ERRCODE='23514';
  END IF;
  SELECT array_agg(u.id ORDER BY u.id) INTO current_ids
$r$,
$r$    AND c.consolidated_invoice IS TRUE AND u.energy_direction='consumption' AND u.settlement_type='invoice'
    AND coalesce(u.source_system,'') NOT LIKE '%consumption_estimate%';$r$]);

create function gridex_consumption_estimates.is_reconciled_invoice_v1(p_company uuid, p_invoice uuid) returns boolean
language sql stable set search_path = pg_catalog as $body$
  select exists (
    select from public.billing_underlays u
     where u.company_id = p_company and u.source_system = 'consumption_estimate_reconciliation' and u.status is distinct from 'cancelled'
       and (u.payload->>'credited_invoice_id' = p_invoice::text
         or u.payload->>'reconciliation_of' in (select s.billing_underlay_id::text from gridex_invoice_groups.sources s
              where (s.company_id, s.invoice_id) = (p_company, p_invoice))))
$body$;
revoke all on function gridex_consumption_estimates.is_reconciled_invoice_v1(uuid, uuid) from public, anon, authenticated, service_role;

select pg_temp.gridex_patch_v1('public.gridex_issue_single_invoice_credit_v1(uuid,uuid,uuid,text,text,jsonb)',
  array[$r$  PERFORM 1 FROM gridex_invoice_groups.single_credit_basis_v1(p_company_id, p_original_invoice_id);
$r$],
  array[$r$  IF gridex_consumption_estimates.is_reconciled_invoice_v1(p_company_id, p_original_invoice_id) THEN
    RAISE EXCEPTION 'single_invoice_credit_already_reconciled' USING ERRCODE = '23505';
  END IF;
  PERFORM 1 FROM gridex_invoice_groups.single_credit_basis_v1(p_company_id, p_original_invoice_id);
$r$]);

select pg_temp.gridex_patch_v1('public.gridex_issue_group_invoice_credit_v1(uuid,uuid,uuid,text,uuid)',
  array[$r$  select * into issued from gridex_invoice_groups.issue_outcomes o
$r$],
  array[$r$  if gridex_consumption_estimates.is_reconciled_invoice_v1(p_company_id, original.id) then
    raise exception 'invoice_group_credit_already_reconciled' using errcode = '23505';
  end if;
  select * into issued from gridex_invoice_groups.issue_outcomes o
$r$]);

drop function pg_temp.gridex_patch_v1(text, text[], text[]);
commit;
