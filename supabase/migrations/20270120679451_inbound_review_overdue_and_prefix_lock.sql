-- PROD-11: den dagliga avstämningen ska också räkna inkommande meddelanden vars
-- frist för manuell granskning har passerat.
-- PROD-155: kundnumrets prefix får inte ändras när bolaget redan har fått en kund.
-- Kontrollen görs efter att bolaget har låsts. gridex_next_customer_number tar samma lås,
-- så en kund kan inte skapas mellan kontrollen och ändringen.
-- Samma funktion prövar nu också att personen får ändra bolaget: medlem i bolaget med
-- rätt att hantera bolagets användare och inställningar, eller plattformens administratör.
-- Det är samma krav som de två sidåtgärderna som anropar den. Tomt svar nekas.
-- Övriga delar av funktionerna är oförändrade. Migreringen avbryts om texten inte stämmer.
DO $migration$
DECLARE
  v_definition text;
  v_before text;
  v_after text;
BEGIN
  v_definition := pg_get_functiondef('public.canonical_run_architecture_reconciliation(uuid)'::regprocedure);
  v_before := $old$    perform public.canonical_set_architecture_finding(
      p_company_id, 'manual-review-over-sla',$old$;
  v_after := $new$    v_count := v_count + (
      select count(*)
      from public.inbound_processing_jobs job
      where job.company_id = p_company_id
        and job.status = 'manual_review'
        and job.review_resolved_at is null
        and job.review_sla_due_at < now()
    );
$new$ || v_before;
  IF length(v_definition) - length(replace(v_definition, v_before, '')) <> length(v_before) THEN
    RAISE EXCEPTION 'canonical_run_architecture_reconciliation_text_changed';
  END IF;
  EXECUTE replace(v_definition, v_before, v_after);

  v_definition := pg_get_functiondef('public.gridex_update_company_and_rebuild_legal_profile(uuid,uuid,jsonb,boolean)'::regprocedure);
  v_before := $old$    raise exception using errcode = 'P0002', message = 'company_not_found';
  end if;
$old$;
  v_after := v_before || $new$
  if v_input ? 'customer_number_prefix'
    and nullif(upper(regexp_replace(coalesce(v_input->>'customer_number_prefix', ''), '[^A-Za-z0-9]', '', 'g')), '')
      is distinct from nullif(upper(btrim(c.customer_number_prefix)), '')
    and exists (select 1 from public.customers k where k.company_id = p_company_id)
  then
    raise exception using errcode = '23514', message = 'Kundnummerprefix kan inte ändras efter att bolaget har fått kunder.';
  end if;
$new$;
  IF length(v_definition) - length(replace(v_definition, v_before, '')) <> length(v_before) THEN
    RAISE EXCEPTION 'gridex_update_company_and_rebuild_legal_profile_text_changed';
  END IF;
  v_definition := replace(v_definition, v_before, v_after);

  v_before := $old$  select * into c
  from public.companies
  where id = p_company_id
  for update;
$old$;
  v_after := $new$  if (public.canonical_actor_is_platform_admin(p_actor_user_id)
    or public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'tenants.invite')
    or public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'users.write')) is not true
  then
    raise exception using errcode = '42501', message = 'company_profile_actor_not_authorized';
  end if;

$new$ || v_before;
  IF length(v_definition) - length(replace(v_definition, v_before, '')) <> length(v_before) THEN
    RAISE EXCEPTION 'gridex_update_company_and_rebuild_legal_profile_text_changed';
  END IF;
  EXECUTE replace(v_definition, v_before, v_after);
END
$migration$;
