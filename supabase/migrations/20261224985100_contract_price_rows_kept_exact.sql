-- Kundresan: ett redan signerat avtal med katalogerbjudande kunde aldrig läsas in.
--
-- Avtalets låsta pris sparar prisraderna två gånger: i egna kolumner och i snapshot_json. Inläsningen av
-- det signerade avtalet (gridex_finalize_admin_imported_signed_agreement_v1) kräver att de är lika. Den
-- här funktionen kopierade raderna genom jsonb_strip_nulls, som också tar bort tomma värden inne i
-- raderna. Kopiorna skilde sig därför så snart en prisrad hade ett tomt fält, och inläsningen nekades
-- med admin_signed_contract_import_existing_receipt_requires_reconciliation.
--
-- Nu kopieras raderna oförändrade. Övriga fält hanteras som förut. Redan sparade låsta priser är
-- oföränderliga och ändras inte. Ägare och rättigheter behålls av create or replace.
begin;
set local lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.gridex_fill_contract_price_snapshot_binding_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_contract public.customer_contracts%rowtype; v_site_area text; v_meter_area text; v_area text; v_snapshot_area text; v_snapshot_ppv uuid;
begin
  select * into v_contract from public.customer_contracts c where c.id=new.contract_id and c.company_id=new.company_id;
  if not found then return new; end if;
  if v_contract.customer_site_id is not null or v_contract.site_id is not null then
    select upper(nullif(btrim(s.price_area_code),'')) into v_site_area from public.customer_sites s where s.id=coalesce(v_contract.customer_site_id,v_contract.site_id) and s.company_id=new.company_id limit 1;
  end if;
  if v_contract.metering_point_id is not null then
    select upper(nullif(btrim(coalesce(m.price_area_code,m.price_area)),'')) into v_meter_area from public.metering_points m where m.id=v_contract.metering_point_id and m.company_id=new.company_id limit 1;
  end if;
  if v_site_area in ('SE1','SE2','SE3','SE4') and v_meter_area in ('SE1','SE2','SE3','SE4') and v_site_area<>v_meter_area then raise exception using errcode='23514',message='contract_snapshot_price_area_source_conflict'; end if;
  v_area:=coalesce(case when upper(nullif(btrim(v_contract.price_area_used),'')) in ('SE1','SE2','SE3','SE4') then upper(btrim(v_contract.price_area_used)) end,case when v_meter_area in ('SE1','SE2','SE3','SE4') then v_meter_area end,case when v_site_area in ('SE1','SE2','SE3','SE4') then v_site_area end);
  v_snapshot_area:=upper(nullif(btrim(new.snapshot_json->>'price_area'),''));
  if v_snapshot_area is not null and v_snapshot_area not in ('SE1','SE2','SE3','SE4') then raise exception using errcode='23514',message='contract_snapshot_price_area_invalid'; end if;
  if v_snapshot_area is not null and v_area is not null and v_snapshot_area<>v_area then raise exception using errcode='23514',message='contract_snapshot_price_area_mismatch'; end if;
  IF new.source='staff_manually_verified_signed_addendum_v1' THEN
    IF gridex_billing_source.check_test_price_addendum_snapshot_insert_v1(new) IS NOT TRUE THEN
      RAISE EXCEPTION 'price_addendum_snapshot_native_authority_required' USING ERRCODE='23514';
    END IF;
  END IF;
  v_snapshot_ppv:=nullif(new.snapshot_json->>'price_plan_version_id','')::uuid;
  if v_snapshot_ppv is not null and v_contract.price_plan_version_id is not null and v_snapshot_ppv<>v_contract.price_plan_version_id
    AND new.source IS DISTINCT FROM 'staff_manually_verified_signed_addendum_v1' then raise exception using errcode='23514',message='contract_snapshot_price_plan_version_mismatch'; end if;
  new.price_plan_id:=coalesce(new.price_plan_id,v_contract.price_plan_id);
  new.price_plan_version_id:=coalesce(new.price_plan_version_id,v_contract.price_plan_version_id);
  new.price_book_id:=coalesce(new.price_book_id,v_contract.price_book_id);
  if coalesce(jsonb_array_length(new.base_price_components_snapshot),0)=0 then new.base_price_components_snapshot:=coalesce(v_contract.commercial_snapshot->'base_price_components_snapshot',v_contract.commercial_snapshot->'base_components','[]'::jsonb); end if;
  if coalesce(jsonb_array_length(new.price_components_snapshot),0)=0 then new.price_components_snapshot:=coalesce(v_contract.commercial_snapshot->'price_components_snapshot',v_contract.commercial_snapshot->'price_components','[]'::jsonb); end if;
  new.snapshot_json:=coalesce(new.snapshot_json,'{}'::jsonb)||jsonb_strip_nulls(jsonb_build_object('price_area',coalesce(v_snapshot_area,v_area),'price_plan_id',new.price_plan_id,'price_plan_version_id',new.price_plan_version_id,'price_book_id',new.price_book_id,'contract_product_version_id',v_contract.contract_product_version_id,'contract_publication_version_id',v_contract.contract_publication_version_id,'legal_bundle_version_id',v_contract.legal_bundle_version_id))
    -- Outside strip_nulls: it also strips inside the rows, and the two copies must be identical.
    ||jsonb_build_object('base_price_components_snapshot',new.base_price_components_snapshot,'price_components_snapshot',new.price_components_snapshot);
  new.snapshot_schema_version:=coalesce(new.snapshot_schema_version,'gridex_contract_pricing_v8_area_bound');
  new.snapshot_hash:=null;
  return new;
end; $function$;

commit;
