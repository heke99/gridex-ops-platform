-- Samlad åtgärdsplan N6: ett förlängt avtal med nytt pris kunde aldrig faktureras.
--
-- Den signerade prisversionen är låst och har öppet slut. Prisversionen efter bindningstiden (nytt pris
-- eller "gamla priset fortsätter") överlappar den därför i varje senare period, och perioden fick alltid
-- spärren price_timeline_invoice_review_required.
--
-- Kontrollen av prisversionerna (require_contract_price_timeline_v1) godtar nu att faktureringen anger en
-- enda prisversion när de andra är förklarade av avtalets eget förlängningsbeslut:
--   * från bindningstidens slut: det nya priset, bara om kunden fick beskedet i tid med exakt det priset,
--     eller versionen "gamla priset fortsätter" när den är registrerad;
--   * före bindningstidens slut: den tidigare versionen.
-- Allt annat är oförändrat: flera versioner i samma period ger spärren, och en version som inte är
-- förklarad ger 'billing_price_timeline_changed'. Redan sparade underlag och fakturor ändras inte.
-- gridex_store_billing_underlay ändras inte.
begin;
set local lock_timeout = '5s';

-- Är p_selected det pris som gäller hela perioden [p_start, p_end), och är varje annan prisversion som
-- överlappar perioden förklarad av avtalets förlängningsbeslut? Speglas av lib/billing/renewalPriceTimeline.ts.
create function gridex_billing_source.renewal_price_applies_v1(
  p_company uuid, p_contract uuid, p_selected uuid, p_start timestamptz, p_end timestamptz)
returns boolean
language sql stable
set search_path = pg_catalog
as $body$
  with period as (
    select (p_start at time zone 'Europe/Stockholm')::date as first_day,
           ((p_end - interval '1 microsecond') at time zone 'Europe/Stockholm')::date as last_day,
           -- En Edielmånad slutar vid midnatt normaltid, kl. 01 sommartid den första i nästa månad. Den
           -- timmen hör till månaden som slutar, så ett prisbyte den dagen gäller från nästa månad.
           case when date_trunc('day', p_end at time zone 'Etc/GMT-1') = p_end at time zone 'Etc/GMT-1'
                then (p_end at time zone 'Etc/GMT-1')::date - 1
                else ((p_end - interval '1 microsecond') at time zone 'Europe/Stockholm')::date end as last_priced_day
  ), versions as (
    select s.id, s.valid_from, d.effective_on,
           s.source in ('contract_renewal_price_v1', 'contract_old_price_continued_v1') as renewal,
           coalesce(case s.source
             when 'contract_old_price_continued_v1' then
               d.continued_snapshot_id = s.id and (s.snapshot_json->>'effective_on')::date = d.effective_on
             when 'contract_renewal_price_v1' then
               d.successor_snapshot_id = s.id and s.valid_from = d.effective_on and d.status = 'locked' end, false) as decided,
           coalesce(case s.source
             when 'contract_old_price_continued_v1' then true
             when 'contract_renewal_price_v1' then d.continued_snapshot_id is null
               and (public.gridex_contract_renewal_price_notice_v2(d.company_id, d.contract_id, d.effective_on,
                      d.fixed_price_ore_per_kwh, d.monthly_fee_sek, d.spot_markup_ore_per_kwh)->>'notice_stated')::boolean end, false) as applies
      from period p
      join public.contract_price_snapshots s
        on s.company_id = p_company and s.contract_id = p_contract and s.valid_from <= p.last_day
       and (s.valid_to is null or s.valid_to >= p.first_day)
      left join public.contract_renewal_price_decisions d
        on d.company_id = s.company_id and d.contract_id = s.contract_id and d.customer_id = s.customer_id
       and s.valid_to is null and s.snapshot_json->>'renewal_decision_id' = d.id::text
  ), latest as (
    select max(v.effective_on) as effective_on from versions v, period p where v.renewal and v.effective_on <= p.first_day
  )
  select coalesce(
    -- Bara förlängningsversioner från avtalets eget beslut, och högst en annan prisversion.
    bool_and(v.decided or not v.renewal)
    and count(*) filter (where v.renewal) > 0
    and count(*) filter (where not v.renewal) <= 1
    -- Priset byts inte inne i perioden.
    and not coalesce(bool_or(v.renewal and v.effective_on > p.first_day and v.effective_on <= p.last_priced_day), false)
    and case when max(l.effective_on) is null
             then coalesce(bool_or(v.id = p_selected and not v.renewal and v.valid_from <= p.first_day), false)
             else coalesce(bool_or(v.id = p_selected and v.renewal and v.applies and v.effective_on = l.effective_on), false)
                  and not coalesce(bool_or(not v.renewal and v.valid_from >= l.effective_on), false) end, false)
    from versions v cross join period p cross join latest l
$body$;
revoke all on function gridex_billing_source.renewal_price_applies_v1(uuid, uuid, uuid, timestamptz, timestamptz)
  from public, anon, authenticated, service_role;

do $patch$
declare
  target constant regprocedure :=
    'gridex_billing_source.require_contract_price_timeline_v1(uuid,uuid,uuid,timestamptz,timestamptz,jsonb)'::regprocedure;
  anchor constant text := $old$  IF v_observed IS DISTINCT FROM v_ids
  -- PT409$old$;
  explained constant text := $new$  -- N6: en enda angiven prisversion godtas när de andra är förklarade av avtalets förlängningsbeslut.
  IF v_observed IS DISTINCT FROM v_ids AND jsonb_array_length(v_ids)=1
   AND gridex_billing_source.renewal_price_applies_v1(p_company,p_contract,p_selected,v_start,v_end) THEN RETURN; END IF;
$new$;
  old record;
  candidate text;
begin
  select p.prosrc, pg_get_functiondef(p.oid) as definition, to_jsonb(p) - 'prosrc' as metadata
    into strict old from pg_proc p where p.oid = target;
  if encode(sha256(convert_to(old.prosrc, 'UTF8')), 'hex') <> '0cb456d9ebeb5f660c3d7e5c05b67f4a4f51b4a4a9b66696ba0d396230c9a276' then
    raise exception 'renewal_price_timeline_preimage_changed' using errcode = '55000';
  end if;
  candidate := replace(old.prosrc, anchor, explained || anchor);
  if length(candidate) <> length(old.prosrc) + length(explained) then
    raise exception 'renewal_price_timeline_anchor_missing' using errcode = '55000';
  end if;
  execute replace(old.definition, old.prosrc, candidate);
  if (select to_jsonb(p) - 'prosrc' from pg_proc p where p.oid = target) is distinct from old.metadata then
    raise exception 'renewal_price_timeline_metadata_changed' using errcode = '55000';
  end if;
end
$patch$;
commit;
