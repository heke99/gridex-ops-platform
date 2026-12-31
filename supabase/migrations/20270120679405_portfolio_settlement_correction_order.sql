-- PROD-231: rättelsen av en portföljavräkning pekade på en rad som ännu inte fanns och föll därför alltid.
CREATE OR REPLACE FUNCTION public.gridex_create_portfolio_settlement_correction(p_actor_user_id uuid, p_settlement_id uuid, p_reason text, p_idempotency_key text DEFAULT NULL::text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare v_old public.portfolio_monthly_settlements%rowtype; v_new_id uuid; v_revision integer;
begin
  select * into v_old from public.portfolio_monthly_settlements where id=p_settlement_id for update;
  if not found then raise exception using errcode='P0002',message='portfolio_settlement_not_found'; end if;
  -- Samma svar som för ett okänt id, så att svaret inte avslöjar att raden finns i ett annat bolag.
  if public.gridex_portfolio_actor_has_permission(p_actor_user_id,'portfolio_settlement.correct',v_old.company_id,v_old.portfolio_id) is not true then
    raise exception using errcode='P0002',message='portfolio_settlement_not_found';
  end if;
  if v_old.status not in('final','locked') or not v_old.is_current then
    raise exception using errcode='23514',message='only_current_final_settlement_can_be_corrected';
  end if;
  if nullif(btrim(p_reason),'') is null then raise exception using errcode='22023',message='portfolio_correction_reason_required'; end if;
  if p_idempotency_key is not null then
    select id into v_new_id from public.portfolio_monthly_settlements
    where company_id=v_old.company_id and idempotency_key=p_idempotency_key;
    if v_new_id is not null then return v_new_id; end if;
  end if;
  select coalesce(max(revision_no),0)+1 into v_revision
  from public.portfolio_monthly_settlements
  where company_id=v_old.company_id and portfolio_id=v_old.portfolio_id
    and price_area_code=v_old.price_area_code and delivery_month=v_old.delivery_month
    and price_plan_version_id=v_old.price_plan_version_id;
  v_new_id:=extensions.gen_random_uuid();
  perform set_config('gridex.portfolio_actor_user_id',p_actor_user_id::text,true);
  perform set_config('gridex.portfolio_audit_reason',btrim(p_reason),true);
  perform set_config('gridex.portfolio_correction_write','on',true);
  insert into public.portfolio_monthly_settlements(
    id,company_id,portfolio_id,price_area_code,delivery_month,price_plan_version_id,revision_no,is_current,status,source,
    gross_energy_cost_sek,hedging_result_sek,balancing_cost_sek,
    other_allowed_cost_sek,energy_volume_kwh,portfolio_price_ore_per_kwh,
    management_fee_ore_per_kwh,calculation_base,vat_rate,currency,settlement_timing,
    correction_reason,supersedes_settlement_id,idempotency_key,created_by
  ) values(
    v_new_id,v_old.company_id,v_old.portfolio_id,v_old.price_area_code,v_old.delivery_month,v_old.price_plan_version_id,v_revision,false,'draft','correction',
    v_old.gross_energy_cost_sek,v_old.hedging_result_sek,v_old.balancing_cost_sek,
    v_old.other_allowed_cost_sek,v_old.energy_volume_kwh,v_old.portfolio_price_ore_per_kwh,
    v_old.management_fee_ore_per_kwh,v_old.calculation_base,v_old.vat_rate,v_old.currency,v_old.settlement_timing,
    btrim(p_reason),v_old.id,p_idempotency_key,p_actor_user_id
  );
  -- Den gamla raden kan peka på rättelsen först när den finns, och bara en rad får vara aktuell åt gången.
  update public.portfolio_monthly_settlements
  set is_current=false,superseded_by_settlement_id=v_new_id
  where id=v_old.id;
  update public.portfolio_monthly_settlements set is_current=true where id=v_new_id;
  return v_new_id;
end $$;
