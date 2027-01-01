-- Äldre egna utkast fick en prisrad redan vid registreringen. Behåll den
-- oförändrad. När handläggaren godkänner dagens villkor kan kundkortets
-- ordinarie versionskommando binda exakt samma pris i en ny avtalsversion.
-- Inga rader ändras när migreringen körs.
do $migration$
declare
  definition text := pg_get_functiondef('public.gridex_edit_unsigned_customer_contract_v1(uuid,uuid,uuid,uuid,uuid,timestamptz,jsonb,boolean)'::regprocedure);
  edit record;
begin
  if position('legacy_manual_draft' in definition)>0 then
    raise exception 'manual_draft_basis_already_installed';
  end if;
  for edit in select * from (values
    ('  commercial boolean := false;', $new$  commercial boolean := false;
  legacy_manual_draft boolean := false;$new$),
    ($old$  if commercial then
    if not coalesce(p_acknowledge_current_terms,false)$old$,
    $new$  -- Endast samma anläggning, samma pris och exakt den gamla
  -- registreringens fält. Erbjudanden, tillägg och undertecknade underlag
  -- ska aldrig få sina prisrader återskapade från lösa belopp.
  if not commercial and p_acknowledge_current_terms and c.status='draft'
     and c.energy_direction='consumption' and c.source_type='manual_override'
     and c.contract_price_snapshot_id is not null and c.contract_offer_id is null
     and c.public_contract_offer_id is null and c.contract_publication_version_id is null
     and c.contract_product_id is null and c.contract_product_version_id is null
     and c.price_plan_id is null and c.price_plan_version_id is null and c.price_book_id is null
     and c.offer_reference is null and c.quote_reference is null and c.billing_eligible_at is null
     and c.signature_snapshot='{}'::jsonb and c.signature_snapshot_sha256 is null
     and n.customer_site_id=c.customer_site_id and n.metering_point_id is not distinct from c.metering_point_id
     and c.price_area_used=site.price_area_code and site.price_area_code in ('SE1','SE2','SE3','SE4')
     and c.discount_value is null and c.discount_unit is null and c.optional_fee_lines='[]'::jsonb
     and c.vat_rate=0.25 and c.green_fee_mode='none' and c.green_fee_value is null
     and ((c.contract_type='fixed' and c.fixed_price_ore_per_kwh>0 and c.spot_markup_ore_per_kwh is null)
       or (c.contract_type in ('variable_monthly','variable_hourly','variable_quarterly') and c.fixed_price_ore_per_kwh is null))
     and c.price_snapshot=jsonb_build_object(
       'offerId',null,'vatRate',c.vat_rate,'priceVersion',c.price_version,'termsVersion',c.terms_version,
       'adminFeeSek',c.admin_fee_sek,'breakFeeSek',c.break_fee_sek,'startFeeSek',c.start_fee_sek,
       'discountUnit',null,'discountValue',null,'greenFeeMode','none','greenFeeValue',null,
       'invoiceFeeSek',c.invoice_fee_sek,'monthlyFeeSek',c.monthly_fee_sek,'optionalFeeLines','[]'::jsonb,
       'fixedPriceOrePerKwh',c.fixed_price_ore_per_kwh,'spotMarkupOrePerKwh',c.spot_markup_ore_per_kwh,
       'variableFeeOrePerKwh',c.variable_fee_ore_per_kwh,'contract_number',c.contract_number,'customer_number',c.customer_number)
     and not exists(select from public.customer_contract_signature_requests
       where company_id=p_company_id and customer_id=p_customer_id and customer_contract_id=p_contract_id)
  then
    select * into original from public.contract_price_snapshots s
      where s.id=c.contract_price_snapshot_id and s.company_id=p_company_id
        and s.customer_id=p_customer_id and s.contract_id=p_contract_id
        and s.source='pricing_engine' and s.price_plan_version_id is null and s.price_plan_id is null
        and s.public_contract_offer_id is null and s.quote_reference is null
        and s.price_book_id is null and s.price_option_reference is null and cardinality(s.selected_component_references)=0
        and s.snapshot_hash=public.canonical_json_sha256(s.snapshot_json)
        and s.base_price_components_snapshot='[]'::jsonb and s.price_components_snapshot='[]'::jsonb
        and s.snapshot_json=c.price_snapshot||jsonb_build_object('price_area',c.price_area_used,
          'base_price_components_snapshot','[]'::jsonb,'price_components_snapshot','[]'::jsonb)
      for share;
    if found then
      legacy_manual_draft:=true;
      changed:=true;
      customer_visible:=true;
      commercial:=true;
    end if;
  end if;

  if commercial then
    if not coalesce(p_acknowledge_current_terms,false)$new$),
    ($old$    select * into original from public.contract_price_snapshots
      where id=c.contract_price_snapshot_id$old$,
    $new$    if not legacy_manual_draft then
    select * into original from public.contract_price_snapshots
      where id=c.contract_price_snapshot_id$new$),
    ('    -- Ordinary installed contract triggers derive commercial end dates and',
    $new$    end if;
    -- Ordinary installed contract triggers derive commercial end dates and$new$),
    ($old$    snapshot:=original.snapshot_json;
    components:=original.price_components_snapshot;
    bases:=original.base_price_components_snapshot;$old$,
    $new$    if legacy_manual_draft then
      snapshot:=c.price_snapshot||jsonb_build_object(
        'pricing_model',case when c.contract_type='fixed' then 'fixed' else 'spot' end,
        'interval_resolution',case c.contract_type when 'fixed' then 'fixed' when 'variable_monthly' then 'monthly'
          when 'variable_hourly' then 'hourly' when 'variable_quarterly' then 'quarterly' end);
      bases:=jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'source_type',case when c.contract_type='fixed' then 'fixed' else 'spot' end,
        'price_area',c.price_area_used,'weight_percent',100,
        'label',case when c.contract_type='fixed' then 'Fast pris' else 'Spot' end,
        'fixed_price_sek_per_kwh',c.fixed_price_ore_per_kwh/100)));
      components:='[]'::jsonb;
    else
      snapshot:=original.snapshot_json;
      components:=original.price_components_snapshot;
      bases:=original.base_price_components_snapshot;
    end if;$new$),
    ($old$      if not p_patch ? key or to_jsonb(n)->key is not distinct from to_jsonb(c)->key then continue;end if;$old$,
    $new$      if legacy_manual_draft then
        if to_jsonb(n)->key is distinct from to_jsonb(c)->key then
          raise exception using errcode='22023',message='unsigned_contract_edit_manual_fee_changed';
        end if;
        if to_jsonb(c)->key='null'::jsonb then continue;end if;
      elsif not p_patch ? key or to_jsonb(n)->key is not distinct from to_jsonb(c)->key then continue;end if;$new$),
    ($old$      if matches=0 and coalesce(to_jsonb(c)->key,'null'::jsonb)='null'::jsonb$old$,
     $new$      if matches=0 and (legacy_manual_draft or coalesce(to_jsonb(c)->key,'null'::jsonb)='null'::jsonb)$new$)
  ) changes(anchor,replacement) loop
    if cardinality(string_to_array(definition,edit.anchor))<>2 then
      raise exception 'manual_draft_edit_prerequisite_changed: %',edit.anchor;
    end if;
    definition:=replace(definition,edit.anchor,edit.replacement);
  end loop;
  execute definition;
end $migration$;
