-- Owner decision 2026-12-20 (plan 8.1 answer 6, row 25v): the separate consent
-- to quarter-hour pricing is always collected and sent, and it appears in the
-- contracts, for every contract whose price or settlement uses quarter-hour
-- (or hourly) values, whatever its contract_type.
--
-- Until now gridex_require_dynamic_price_consent_v1 (20261219160000) only
-- looked at contract_type (and a price_resolution column that
-- customer_contracts does not have). A `mixed` contract whose spot leg is
-- priced per quarter-hour carries that only in its price snapshot
-- (interval_resolution, lib/pricing/contractPricingVersioning.ts) and could be
-- signed without consent.
--
-- * gridex_price_consent_interval_v1(snapshot) = priceSnapshotConsentInterval
--   and gridex_requires_quarter_hour_price_consent_v1(type, snapshots) =
--   quarterHourPriceConsentRequirement (lib/pricing/quarterHourPriceConsent.ts).
--   Parity test: __tests__/quarter-hour-price-consent-sql.test.ts.
-- * The trigger reads the contract's own price_snapshot, its price plan
--   version's snapshot_json and its frozen contract price snapshot, each only
--   in the contract's company.
-- * Partner API contracts created already signed (agreement.accepted_at) can
--   carry the consent: gridex_create_partner_contract_with_price_consent_v1
--   checks it against the current risk version and hands it, transaction-local
--   and bound to company and API client, to the trigger, which records it as a
--   dynamic_price_consent legal record (channel partner_api) for exactly that
--   new contract before the row is stored.
-- * The trigger body is replaced only from its exact current body (sha256 of
--   pg_proc.prosrc) and the result is pinned. Applies to new transitions to
--   signed/active; existing contracts are not read or changed.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $guard$
declare
  v_sha text;
begin
  select encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') into v_sha
  from pg_proc p where p.oid = to_regprocedure('public.gridex_require_dynamic_price_consent_v1()');
  if v_sha is distinct from '3199cae937e80ae7bab3b15e54babf3981cc7e2c80465dc71d7f4869547e1abe' then
    raise exception 'quarter_hour_price_consent_trigger_body_changed:%', coalesce(v_sha, 'missing') using errcode = '55000';
  end if;
end
$guard$;

create or replace function public.gridex_price_consent_interval_v1(p_snapshot jsonb)
returns text language sql immutable set search_path = pg_catalog
as $body$
  with c(v) as (
    select lower(btrim(x)) from unnest(array[
      p_snapshot->>'interval_resolution',
      p_snapshot#>>'{pricing,interval_resolution}',
      p_snapshot->>'spot_interval_resolution',
      p_snapshot->>'resolution',
      p_snapshot#>>'{production,resolution}'
    ]) as x
    where jsonb_typeof(p_snapshot) = 'object'
  )
  select case
    when exists (select 1 from c where v in ('quarterly','quarter_hour','quarter-hour','quarter','pt15m','15min','15','kvart','kvartspris')) then 'quarter_hour'
    when exists (select 1 from c where v in ('hourly','hour','pt60m','pt1h','60','tim','timpris')) then 'hour'
  end
$body$;

create or replace function public.gridex_requires_quarter_hour_price_consent_v1(p_contract_type text, p_snapshots jsonb)
returns boolean language sql immutable set search_path = pg_catalog
as $body$
  select public.gridex_is_dynamic_price_contract_v1(p_contract_type, null)
      or exists (
        select 1 from jsonb_array_elements(case when jsonb_typeof(p_snapshots) = 'array' then p_snapshots else '[]'::jsonb end) s(v)
        where public.gridex_price_consent_interval_v1(s.v) is not null
      )
$body$;

create or replace function public.gridex_require_dynamic_price_consent_v1()
returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp
as $body$
DECLARE
  -- jsonb view of the row, so the rule does not depend on optional columns.
  v_row jsonb := to_jsonb(NEW);
  v_offer text := nullif(v_row->>'contract_publication_version_id', '');
  v_online boolean := coalesce(v_row#>>'{metadata,signature_method}', '') = 'secure_link_click';
  v_attempt text := nullif(v_row#>>'{metadata,signature_request_id}', '');
  v_snapshots jsonb := jsonb_build_array(coalesce(v_row->'price_snapshot', '{}'::jsonb));
  v_plan text := nullif(v_row->>'price_plan_version_id', '');
  v_frozen text := nullif(v_row->>'contract_price_snapshot_id', '');
  v_partner_text text;
  v_partner jsonb;
BEGIN
  IF NEW.company_id IS NULL OR coalesce(NEW.status, '') NOT IN ('signed', 'active') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IN ('signed', 'active') THEN RETURN NEW; END IF;
  IF v_plan IS NOT NULL THEN
    v_snapshots := v_snapshots || coalesce((SELECT jsonb_agg(p.snapshot_json) FROM public.price_plan_versions p
      WHERE p.id::text = v_plan AND p.company_id = NEW.company_id), '[]'::jsonb);
  END IF;
  IF v_frozen IS NOT NULL THEN
    v_snapshots := v_snapshots || coalesce((SELECT jsonb_agg(s.snapshot_json) FROM public.contract_price_snapshots s
      WHERE s.id::text = v_frozen AND s.company_id = NEW.company_id), '[]'::jsonb);
  END IF;
  IF NOT (public.gridex_is_dynamic_price_contract_v1(NEW.contract_type, v_row->>'price_resolution')
          OR public.gridex_requires_quarter_hour_price_consent_v1(NEW.contract_type, v_snapshots)) THEN
    RETURN NEW;
  END IF;
  -- A partner contract created already signed: the consent the partner sent
  -- with the agreement, checked by gridex_create_partner_contract_with_price_consent_v1
  -- in this transaction, for this company and API client only.
  IF TG_OP = 'INSERT' AND NOT v_online AND coalesce(v_row#>>'{metadata,source_channel}', '') = 'partner_api' THEN
    v_partner_text := nullif(current_setting('gridex.partner_price_consent', true), '');
    IF v_partner_text IS NOT NULL THEN
      BEGIN
        v_partner := v_partner_text::jsonb;
      EXCEPTION WHEN others THEN v_partner := NULL;
      END;
      IF jsonb_typeof(v_partner) = 'object'
         AND v_partner->>'company_id' = NEW.company_id::text
         AND v_partner->>'api_client_id' = v_row#>>'{metadata,api_client_id}'
         AND v_partner->>'risk_information_version' = public.gridex_dynamic_price_risk_version_v1()
         AND NEW.customer_id IS NOT NULL THEN
        PERFORM public.gridex_record_customer_legal_event_v1(NEW.company_id, 'dynamic_price_consent',
          jsonb_build_object('customerId', NEW.customer_id, 'contractId', NEW.id, 'occurredOn', v_partner->>'consented_on',
            'details', jsonb_strip_nulls(jsonb_build_object('riskInformationVersion', v_partner->>'risk_information_version',
              'channel', 'partner_api', 'offerVersion', v_offer)),
            'legalBasis', 'SFS 2026:1281 12 kap. 23-24 §§; ellagen 9 kap. 23 b §'),
          NULL);
      END IF;
    END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.customer_legal_records r
                  WHERE r.company_id = NEW.company_id AND r.contract_id = NEW.id AND r.customer_id = NEW.customer_id
                    AND r.kind = 'dynamic_price_consent' AND r.closed_at IS NULL
                    AND r.details->>'riskInformationVersion' = public.gridex_dynamic_price_risk_version_v1()
                    AND (v_offer IS NULL OR r.details->>'offerVersion' = v_offer)
                    AND (NOT v_online OR (r.details->>'channel' = 'online_signing'
                         AND (NOT (r.details ? 'attemptId') OR r.details->>'attemptId' = v_attempt)))) THEN
    RAISE EXCEPTION 'dynamic_price_consent_required' USING ERRCODE = '23514',
      HINT = 'Avtal med kvartspris eller timpris (pris eller avräkning per kvart eller timme) kräver kundens särskilda samtycke efter information om riskerna, för den risktext och det erbjudande som signeras.';
  END IF;
  RETURN NEW;
END;
$body$;

do $pin$
declare
  v_sha text;
begin
  select encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') into v_sha
  from pg_proc p where p.oid = to_regprocedure('public.gridex_require_dynamic_price_consent_v1()');
  if v_sha is distinct from 'a156f740d8c3f66e059fa4b92741adb52301796270364687c0143742648610dc' then
    raise exception 'quarter_hour_price_consent_trigger_body_unexpected:%', coalesce(v_sha, 'missing') using errcode = '55000';
  end if;
end
$pin$;

-- Partner API: create the contract (and fullmakt) with the customer's consent
-- to quarter-hour pricing. The consent must name the current risk version; it is
-- handed to the trigger only for this transaction and is cleared afterwards.
create or replace function public.gridex_create_partner_contract_with_price_consent_v1(
  p_company_id uuid, p_api_client_id uuid, p_payload jsonb, p_poa_validity jsonb, p_poa_facility_lookup boolean, p_price_consent jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_version text := nullif(btrim(coalesce(p_price_consent->>'risk_information_version', '')), '');
  v_on date;
  v_result jsonb;
begin
  if p_company_id is null or p_api_client_id is null then
    raise exception using errcode = '22023', message = 'partner_api_company_required';
  end if;
  if jsonb_typeof(p_price_consent) <> 'object' or p_price_consent->'accepted' is distinct from 'true'::jsonb or v_version is null then
    raise exception using errcode = '22023', message = 'dynamic_price_consent_required';
  end if;
  if v_version <> public.gridex_dynamic_price_risk_version_v1() then
    raise exception using errcode = '22023', message = 'dynamic_price_consent_outdated';
  end if;
  begin
    v_on := coalesce(nullif(p_price_consent->>'consented_on', '')::date, (statement_timestamp() at time zone 'Europe/Stockholm')::date);
  exception when others then
    raise exception using errcode = '22023', message = 'dynamic_price_consent_required';
  end;
  perform set_config('gridex.partner_price_consent', jsonb_build_object(
    'company_id', p_company_id, 'api_client_id', p_api_client_id, 'risk_information_version', v_version, 'consented_on', v_on)::text, true);
  if coalesce(p_poa_facility_lookup, false) then
    v_result := public.gridex_create_partner_contract_with_poa_scope_v1(p_company_id, p_api_client_id, p_payload, p_poa_validity);
  elsif p_poa_validity is not null then
    v_result := public.gridex_create_partner_contract_with_poa_validity_v1(p_company_id, p_api_client_id, p_payload, p_poa_validity);
  else
    v_result := public.gridex_create_partner_contract_v1(p_company_id, p_api_client_id, p_payload);
  end if;
  perform set_config('gridex.partner_price_consent', '', true);
  return v_result;
end
$$;

comment on function public.gridex_create_partner_contract_with_price_consent_v1(uuid, uuid, jsonb, jsonb, boolean, jsonb) is
  'Partner contract creation with the customer''s consent to quarter-hour pricing, recorded by the consent trigger for the new contract (20261219700000).';

revoke all on function public.gridex_price_consent_interval_v1(jsonb) from public, anon, authenticated;
revoke all on function public.gridex_requires_quarter_hour_price_consent_v1(text, jsonb) from public, anon, authenticated;
revoke all on function public.gridex_require_dynamic_price_consent_v1() from public, anon, authenticated;
revoke all on function public.gridex_create_partner_contract_with_price_consent_v1(uuid, uuid, jsonb, jsonb, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.gridex_price_consent_interval_v1(jsonb) to service_role;
grant execute on function public.gridex_requires_quarter_hour_price_consent_v1(text, jsonb) to service_role;
grant execute on function public.gridex_create_partner_contract_with_price_consent_v1(uuid, uuid, jsonb, jsonb, boolean, jsonb) to service_role;

notify pgrst, 'reload schema';

commit;
