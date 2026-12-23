-- A mix extended to the variable monthly price got two spot legs. With a 50/50 mix they are identical, and the price
-- calculation took one of them for a copy: the shares then added up to 50 % and no invoice could be made. The whole energy
-- follows the same monthly spot price, so the price version now has one spot leg with the summed share.
-- Versions already locked with two legs are read correctly by lib/pricing/priceSourceResolver.ts.
begin;
set local lock_timeout = '5s';
do $patch$
declare
  v_signature constant regprocedure := 'public.gridex_lock_contract_renewal_price_v1(uuid,uuid,date,date,uuid,uuid)';
  v_body text := pg_get_functiondef(v_signature);
  v_old constant text := $old$    v_base := jsonb_build_array(
      jsonb_build_object('source_type', 'spot', 'label', 'Rörlig andel', 'weight_percent', v_mixed->'spot_weight_percent', 'price_area', v_area),
      case when v_row.choice = 'variable_monthly'
           then jsonb_build_object('source_type', 'spot', 'label', 'Tidigare fast andel, rörligt månadspris',
                  'weight_percent', v_mixed->'fixed_weight_percent', 'price_area', v_area)
           else jsonb_build_object('source_type', 'fixed', 'label', 'Fast andel', 'weight_percent', v_mixed->'fixed_weight_percent',
                  'fixed_price_sek_per_kwh', round(v_price / 100, 6), 'price_area', v_area) end);
$old$;
  v_new constant text := $new$    v_base := case when v_row.choice = 'variable_monthly' then jsonb_build_array(
      jsonb_build_object('source_type', 'spot', 'label', 'Rörligt månadspris',
        'weight_percent', (v_mixed->>'spot_weight_percent')::numeric + (v_mixed->>'fixed_weight_percent')::numeric, 'price_area', v_area))
    else jsonb_build_array(
      jsonb_build_object('source_type', 'spot', 'label', 'Rörlig andel', 'weight_percent', v_mixed->'spot_weight_percent', 'price_area', v_area),
      jsonb_build_object('source_type', 'fixed', 'label', 'Fast andel', 'weight_percent', v_mixed->'fixed_weight_percent',
        'fixed_price_sek_per_kwh', round(v_price / 100, 6), 'price_area', v_area)) end;
$new$;
begin
  if length(v_body) - length(replace(v_body, v_old, '')) <> length(v_old) then
    raise exception 'contract_renewal_price_lock_source_mismatch' using errcode = '55000';
  end if;
  execute replace(v_body, v_old, v_new);
end
$patch$;
commit;
