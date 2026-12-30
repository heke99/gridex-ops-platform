-- Recheck a company-selected price inside the existing offer command. A
-- manual fixed price has no version id. No saved contract or price is rewritten.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

DO $migration$
DECLARE
 target constant regprocedure:='public.gridex_upsert_internal_contract_offer_v3(uuid,uuid,jsonb,jsonb,uuid)'::regprocedure;
 definition text:=pg_get_functiondef(target);
 anchor constant text:='  v_result:=public.gridex_upsert_internal_contract_offer_v2(';
 guard constant text:=$guard$
  if (p_pricing_snapshot->'production') ? 'price_model_version_id' then
    declare
      latest gridex_production_settings.term_versions%rowtype;
      today date;
    begin
      perform public.gridex_assert_contract_permission(
        p_actor_user_id,case when p_offer_id is null then 'contracts.create' else 'contracts.edit_draft' end
      );
      perform public.gridex_assert_contract_permission(p_actor_user_id,'pricing.write');
      if p_company_id is null or gridex_production_settings.settings_reader_v1(p_company_id,p_actor_user_id) is not true then
        raise exception 'production_settings_forbidden' using errcode='42501';
      end if;
      -- A snapshot taken before waiting must not hide a completed price change.
      if pg_catalog.current_setting('transaction_isolation') not in ('read committed','read uncommitted') then
        raise exception 'production_price_fresh_snapshot_required' using errcode='25000';
      end if;
      perform pg_catalog.pg_advisory_xact_lock_shared(gridex_production_settings.lock_key_v1(p_company_id));
      today:=gridex_production_settings.stockholm_day_v1(pg_catalog.clock_timestamp());
      if gridex_production_settings.production_offer_open_v1(p_company_id,today) is not true then
        raise exception 'production_offers_closed' using errcode='23514';
      end if;
      -- Same lookup as ediel_read_production_settings_v1, including a future
      -- version. Never silently substitute an older effective price.
      latest:=gridex_production_settings.current_terms_v1(p_company_id,'production_contract','infinity'::date);
      if latest.id is null or latest.valid_from>today or latest.price_model is null
         or p_pricing_snapshot->>'energy_direction' is distinct from 'production'
         or p_pricing_snapshot#>'{production,enabled}' is distinct from 'true'::jsonb
         or p_pricing_snapshot#>'{production,price_model_version_id}' is distinct from to_jsonb(latest.id)
         or p_pricing_snapshot#>'{production,price_model}' is distinct from
            ('{"sharedUnusedCompensated":false}'::jsonb || latest.price_model) then
        raise exception 'production_price_version_changed' using errcode='23514';
      end if;
    end;
  end if;

$guard$;
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
   IS DISTINCT FROM '485572e3f8a80b4f373e84b713f963b59b627a6151562e9c5e2170c1364ed134'
   OR cardinality(string_to_array(definition,anchor))<>2 THEN
   RAISE EXCEPTION 'production_offer_save_source_changed' USING ERRCODE='55000';
 END IF;
 EXECUTE replace(definition,anchor,guard||anchor);
END
$migration$;

COMMIT;
