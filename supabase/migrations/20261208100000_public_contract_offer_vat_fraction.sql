-- Legacy public offer VAT unit fix (owner decision: forward fix migration).
--
-- public.gridex_upsert_public_contract_offer (last defined in
-- 20260716010000_contract_billing_end_to_end_completion.sql; supabase/schema.sql
-- carries the identical body) wrote public_contract_offers.vat_rate verbatim from
-- p_payload->>'vat_rate' with a default of 25, i.e. in percent. Every other
-- writer and reader stores/reads vat_rate as a 0..1 fraction:
-- gridex_upsert_internal_contract_offer_v3 normalizes percent to fraction,
-- contract_offers carries a 0..1 CHECK, the publication gate compares
-- pco.vat_rate with 0.25, and scripts/gridex-contract-staging-roundtrip.mjs
-- compares stored vat_rate with expected.vat_rate/100.
--
-- Input contract (identical to gridex_upsert_internal_contract_offer_v3):
--   * absent/empty vat_rate -> 25 percent -> stored 0.25 (previous default);
--   * a decimal comma is accepted ('25,0');
--   * 0 <= x <= 1        -> already the canonical fraction, stored unchanged
--                           (1 therefore means 100 %, never 1 %);
--   * 1 <  x <= 100      -> percent (the admin UI sends 0..100), stored x/100;
--   * anything else      -> 23514 invalid_vat_rate.
-- Callers: gridex_publish_contract_version forwards the admin payload (percent,
-- lib/contracts/adminContractSchema.ts validates 0..100) and older direct callers
-- may already send the fraction; both are unambiguous under this rule.
--
-- Only the vat_rate handling changes. SECURITY DEFINER, search_path
-- (public, pg_temp), signature, owner and ACL (service_role EXECUTE only) are
-- kept; CREATE OR REPLACE preserves owner/ACL and the grants are re-asserted
-- with the same statements as 20260716010000.
--
-- Backfill: rows with 1 < vat_rate <= 100 are percent and become vat_rate/100
-- (idempotent: converted rows are <= 1 and never match again). Published rows
-- are immutable unless gridex.public_offer_write is on for the transaction; it
-- is set transaction-locally only for this unit correction. A row outside
-- 0..100 aborts the migration instead of being guessed.
--
-- Finally public_contract_offers_vat_rate_fraction_check (0..1 or NULL) is
-- added NOT VALID and then validated.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

create or replace function public.gridex_upsert_public_contract_offer(
  p_company_id uuid,p_offer_id uuid,p_offer_code text,p_payload jsonb,p_pricing_snapshot jsonb,p_actor_user_id uuid
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  v_old public.public_contract_offers%rowtype; v_saved public.public_contract_offers%rowtype; v_pricing jsonb;
  v_series uuid; v_version integer; v_actual_code text; v_publish boolean; v_publication_id uuid; v_cpv public.contract_publication_versions;
  v_vat_rate numeric;
begin
  if p_company_id is null or p_actor_user_id is null then raise exception 'Bolag och aktör krävs.'; end if;
  v_publish:=coalesce(p_payload->>'publication_status','draft')='published';
  -- VAT input contract (see migration header): empty/absent -> 25 percent;
  -- 0..1 is already the canonical fraction; 1<x<=100 is percent and is /100;
  -- anything else is rejected. Stored value is always a 0..1 fraction.
  v_vat_rate:=coalesce(nullif(replace(coalesce(p_payload->>'vat_rate',''),',','.'),'')::numeric,25);
  if v_vat_rate>1 and v_vat_rate<=100 then v_vat_rate:=v_vat_rate/100; end if;
  if v_vat_rate<0 or v_vat_rate>1 then
    raise exception using errcode='23514',message='invalid_vat_rate';
  end if;
  if p_offer_id is not null then select * into v_old from public.public_contract_offers where id=p_offer_id and company_id=p_company_id for update; end if;
  if p_offer_id is not null and not found then raise exception 'Avtalet hittades inte för bolaget.'; end if;
  v_series:=coalesce(v_old.version_series_id,gen_random_uuid());
  if v_old.id is not null and v_old.publication_status='published' then
    select coalesce(max(version_number),0)+1 into v_version from public.public_contract_offers where company_id=p_company_id and version_series_id=v_series;
  else v_version:=coalesce(v_old.version_number,1); end if;
  v_actual_code:=case when v_version=1 then p_offer_code else left(regexp_replace(p_offer_code,'-v[0-9]+$','','i'),100)||'-v'||v_version end;
  p_pricing_snapshot:=p_pricing_snapshot||jsonb_build_object('plan_code','contract-'||v_series::text,'product_key',v_series::text);
  v_pricing:=public.gridex_create_or_version_contract_pricing(p_company_id,p_payload->>'public_name',p_payload->>'contract_type',coalesce(p_payload->>'pricing_model','spot'),p_payload->>'customer_type',p_pricing_snapshot,
    nullif(p_payload->>'valid_from','')::date,nullif(p_payload->>'valid_to','')::date,v_publish,p_actor_user_id);
  perform set_config('gridex.public_offer_write','on',true);

  if v_old.id is not null and v_old.publication_status<>'published' then
    update public.public_contract_offers set
      offer_code=v_actual_code,public_name=p_payload->>'public_name',public_description=nullif(p_payload->>'public_description',''),product_code=coalesce(nullif(p_payload->>'product_code',''),'electricity'),
      contract_type=p_payload->>'contract_type',billing_model=p_payload->>'billing_model',customer_type=p_payload->>'customer_type',price_plan_id=(v_pricing->>'price_plan_id')::uuid,price_plan_version_id=(v_pricing->>'price_plan_version_id')::uuid,price_book_id=(v_pricing->>'price_book_id')::uuid,
      campaign_version_id=nullif(p_payload->>'campaign_version_id','')::uuid,legal_bundle_id=nullif(p_payload->>'legal_bundle_id','')::uuid,
      monthly_fee_sek=nullif(p_payload->>'monthly_fee_sek','')::numeric,invoice_fee_sek=nullif(p_payload->>'invoice_fee_sek','')::numeric,markup_ore_per_kwh=nullif(p_payload->>'markup_ore_per_kwh','')::numeric,spot_markup_ore_per_kwh=nullif(p_payload->>'spot_markup_ore_per_kwh','')::numeric,
      variable_fee_ore_per_kwh=nullif(p_payload->>'variable_fee_ore_per_kwh','')::numeric,fixed_price_ore_per_kwh=nullif(p_payload->>'fixed_price_ore_per_kwh','')::numeric,green_fee_mode=nullif(p_payload->>'green_fee_mode',''),green_fee_value=nullif(p_payload->>'green_fee_value','')::numeric,
      electricity_certificate_ore_per_kwh=nullif(p_payload->>'electricity_certificate_ore_per_kwh','')::numeric,start_fee_sek=nullif(p_payload->>'start_fee_sek','')::numeric,administration_fee_sek=nullif(p_payload->>'administration_fee_sek','')::numeric,break_fee_sek=nullif(p_payload->>'break_fee_sek','')::numeric,portfolio_management_fee_ore_per_kwh=nullif(p_payload->>'portfolio_management_fee_ore_per_kwh','')::numeric,
      discount_value=nullif(p_payload->>'discount_value','')::numeric,discount_unit=nullif(p_payload->>'discount_unit',''),discount_months=nullif(p_payload->>'discount_months','')::integer,vat_rate=v_vat_rate,
      terms_version=nullif(p_payload->>'terms_version',''),terms_url=nullif(p_payload->>'terms_url',''),public_price_text=p_payload->>'public_price_text',binding_months=nullif(p_payload->>'binding_months','')::integer,notice_months=nullif(p_payload->>'notice_months','')::integer,
      automatic_renewal=coalesce((p_payload->>'automatic_renewal')::boolean,false),power_of_attorney_required=coalesce((p_payload->>'power_of_attorney_required')::boolean,true),
      spot_weight_percent=coalesce(nullif(p_payload->>'spot_weight_percent','')::numeric,100),portfolio_weight_percent=coalesce(nullif(p_payload->>'portfolio_weight_percent','')::numeric,0),fixed_weight_percent=coalesce(nullif(p_payload->>'fixed_weight_percent','')::numeric,0),
      price_area=nullif(p_payload->>'price_area',''),price_areas=coalesce(array(select jsonb_array_elements_text(coalesce(p_pricing_snapshot->'price_areas','[]'::jsonb))),'{}'::text[]),valid_from=nullif(p_payload->>'valid_from','')::date,valid_to=nullif(p_payload->>'valid_to','')::date,
      publication_status=p_payload->>'publication_status',website_enabled=coalesce((p_payload->>'website_enabled')::boolean,false),website_cta_enabled=coalesce((p_payload->>'website_cta_enabled')::boolean,true),is_public=v_publish,is_archived=coalesce((p_payload->>'is_archived')::boolean,false),
      sort_order=coalesce(nullif(p_payload->>'sort_order','')::integer,100),readiness_issues=coalesce(p_payload->'readiness_issues','[]'),publication_notes=nullif(p_payload->>'publication_notes',''),published_at=case when v_publish then now() end,archived_at=case when coalesce((p_payload->>'is_archived')::boolean,false) then now() end,
      metadata=coalesce(v_old.metadata,'{}')||coalesce(p_payload->'metadata','{}')||jsonb_build_object('pricing_snapshot',p_pricing_snapshot),updated_by=p_actor_user_id,updated_at=now()
    where id=v_old.id returning * into v_saved;
  else
    if v_old.id is not null and v_old.publication_status='published' then
      update public.public_contract_offers
      set publication_status='superseded',is_public=false,is_archived=true,website_enabled=false,website_cta_enabled=false,archived_at=now(),updated_by=p_actor_user_id,updated_at=now()
      where id=v_old.id;
    end if;
    insert into public.public_contract_offers(company_id,version_series_id,version_number,supersedes_offer_id,offer_code,public_name,public_description,product_code,contract_type,billing_model,customer_type,price_plan_id,price_plan_version_id,price_book_id,campaign_version_id,legal_bundle_id,
      monthly_fee_sek,invoice_fee_sek,markup_ore_per_kwh,spot_markup_ore_per_kwh,variable_fee_ore_per_kwh,fixed_price_ore_per_kwh,green_fee_mode,green_fee_value,electricity_certificate_ore_per_kwh,start_fee_sek,administration_fee_sek,break_fee_sek,portfolio_management_fee_ore_per_kwh,discount_value,discount_unit,discount_months,vat_rate,terms_version,terms_url,public_price_text,binding_months,notice_months,automatic_renewal,power_of_attorney_required,spot_weight_percent,portfolio_weight_percent,fixed_weight_percent,price_area,price_areas,valid_from,valid_to,publication_status,website_enabled,website_cta_enabled,is_public,is_archived,sort_order,readiness_issues,publication_notes,published_at,archived_at,metadata,created_by,updated_by)
    values(p_company_id,v_series,v_version,v_old.id,v_actual_code,p_payload->>'public_name',nullif(p_payload->>'public_description',''),coalesce(nullif(p_payload->>'product_code',''),'electricity'),p_payload->>'contract_type',p_payload->>'billing_model',p_payload->>'customer_type',(v_pricing->>'price_plan_id')::uuid,(v_pricing->>'price_plan_version_id')::uuid,(v_pricing->>'price_book_id')::uuid,nullif(p_payload->>'campaign_version_id','')::uuid,nullif(p_payload->>'legal_bundle_id','')::uuid,
      nullif(p_payload->>'monthly_fee_sek','')::numeric,nullif(p_payload->>'invoice_fee_sek','')::numeric,nullif(p_payload->>'markup_ore_per_kwh','')::numeric,nullif(p_payload->>'spot_markup_ore_per_kwh','')::numeric,nullif(p_payload->>'variable_fee_ore_per_kwh','')::numeric,nullif(p_payload->>'fixed_price_ore_per_kwh','')::numeric,nullif(p_payload->>'green_fee_mode',''),nullif(p_payload->>'green_fee_value','')::numeric,nullif(p_payload->>'electricity_certificate_ore_per_kwh','')::numeric,nullif(p_payload->>'start_fee_sek','')::numeric,nullif(p_payload->>'administration_fee_sek','')::numeric,nullif(p_payload->>'break_fee_sek','')::numeric,nullif(p_payload->>'portfolio_management_fee_ore_per_kwh','')::numeric,nullif(p_payload->>'discount_value','')::numeric,nullif(p_payload->>'discount_unit',''),nullif(p_payload->>'discount_months','')::integer,v_vat_rate,nullif(p_payload->>'terms_version',''),nullif(p_payload->>'terms_url',''),p_payload->>'public_price_text',nullif(p_payload->>'binding_months','')::integer,nullif(p_payload->>'notice_months','')::integer,coalesce((p_payload->>'automatic_renewal')::boolean,false),coalesce((p_payload->>'power_of_attorney_required')::boolean,true),coalesce(nullif(p_payload->>'spot_weight_percent','')::numeric,100),coalesce(nullif(p_payload->>'portfolio_weight_percent','')::numeric,0),coalesce(nullif(p_payload->>'fixed_weight_percent','')::numeric,0),nullif(p_payload->>'price_area',''),coalesce(array(select jsonb_array_elements_text(coalesce(p_pricing_snapshot->'price_areas','[]'::jsonb))),'{}'::text[]),nullif(p_payload->>'valid_from','')::date,nullif(p_payload->>'valid_to','')::date,p_payload->>'publication_status',coalesce((p_payload->>'website_enabled')::boolean,false),coalesce((p_payload->>'website_cta_enabled')::boolean,true),v_publish,coalesce((p_payload->>'is_archived')::boolean,false),coalesce(nullif(p_payload->>'sort_order','')::integer,100),coalesce(p_payload->'readiness_issues','[]'),nullif(p_payload->>'publication_notes',''),case when v_publish then now() end,case when coalesce((p_payload->>'is_archived')::boolean,false) then now() end,coalesce(p_payload->'metadata','{}')||jsonb_build_object('pricing_snapshot',p_pricing_snapshot),p_actor_user_id,p_actor_user_id)
    returning * into v_saved;
  end if;

  v_publication_id:=public.gridex_sync_public_offer_to_canonical(v_saved.id);
  select * into v_cpv from public.contract_publication_versions where id=v_publication_id;
  select * into v_saved from public.public_contract_offers where id=v_saved.id;
  return jsonb_build_object('offer',to_jsonb(v_saved),'pricing',v_pricing,'contract_publication_version_id',v_publication_id,'offer_reference',v_cpv.offer_reference,'created_new_version',v_old.id is not null and v_old.publication_status='published');
end $$;

revoke all on function public.gridex_upsert_public_contract_offer(uuid,uuid,text,jsonb,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.gridex_upsert_public_contract_offer(uuid,uuid,text,jsonb,jsonb,uuid) to service_role;

DO $public_offer_vat_backfill$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.public_contract_offers
    WHERE vat_rate < 0 OR vat_rate > 100
  ) THEN
    RAISE EXCEPTION USING errcode = '23514',
      message = 'public_contract_offers_vat_rate_unconvertible';
  END IF;

  PERFORM set_config('gridex.public_offer_write', 'on', true);
  UPDATE public.public_contract_offers
  SET vat_rate = vat_rate / 100
  WHERE vat_rate > 1 AND vat_rate <= 100;
  PERFORM set_config('gridex.public_offer_write', '', true);
END
$public_offer_vat_backfill$;

DO $public_offer_vat_check$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.public_contract_offers'::regclass
      AND conname = 'public_contract_offers_vat_rate_fraction_check'
  ) THEN
    ALTER TABLE public.public_contract_offers
      ADD CONSTRAINT public_contract_offers_vat_rate_fraction_check
      CHECK (vat_rate IS NULL OR (vat_rate >= 0 AND vat_rate <= 1)) NOT VALID;
  END IF;
END
$public_offer_vat_check$;

ALTER TABLE public.public_contract_offers
  VALIDATE CONSTRAINT public_contract_offers_vat_rate_fraction_check;

COMMIT;
