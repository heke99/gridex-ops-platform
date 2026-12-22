-- Samlad åtgärdsplan 3.3 N11, N14 och N19 (ellagen (1997:857) 9 kap. 15, 18 och 18 b §§):
-- beskedet om nytt pris när bindningstiden löper ut.
--
-- 1. Sista dag för beskedet. Ett förlängt avtal löper tills vidare, så ett nytt pris är en
--    villkorsändring: kunden ska få ett särskilt meddelande senast två månader före (18 b §)
--    och informationen inför slutet ska lämnas 90 till 60 dagar före (15 §). Sista dagen är
--    därför den tidigaste av två kalendermånader och 60 dagar före bindningstidens slut,
--    samma regel för privatkund och företag (gridex_contract_renewal_notice_last_day_v1, samma
--    regel i lib/contract-renewals/noticeDeadline.ts). Tidigast 90 dagar före. Bolagets
--    ledtid 65-90 dagar (standard 75) ligger alltid före den dagen, som är högst 62 dagar före.
--    Gränsen gäller i utskickslistan, prisvalet, låsningen och faktureringens kontroll av
--    beskedet (gridex_check_contract_renewal_price_notice_v1 via gridex_contract_renewal_price_notice_v2).
-- 2. Skälet till prisändringen (18 b §) är obligatoriskt. Bolaget anger det vid prisvalet
--    (gridex_choose_contract_renewal_price_v2); standardvalet använder ägarens sparade skäl. Utan
--    skäl låses inget pris ('price_change_reason_missing'); systemet hittar aldrig på ett skäl.
--    Den tidigare valfunktionen utan skäl (v1) kan inte längre köras.
-- 3. Beskedets underlag får leveransens startdatum (EIFS 2024:2 3 kap. 8 §, avtalssammanfattning).
-- 4. N19: inloggade användares direkta läsning av beskeden och prisvalen tas bort. Appen läser
--    dem bara via service_role-funktionerna. Spärren för kunder med skyddade personuppgifter som
--    finns i ops-dev (protected_customer_select_guard) saknas i repots migreringar och återskapas
--    inte här; utan läsrätt finns inget för den att begränsa på de här tabellerna.
--
-- 5. F2 (ägarens beslut 2026-12-22): bolaget väljer nytt fast pris eller RÖRLIGT MÅNADSPRIS efter
--    bindningstiden, per avtal ('variable_monthly') eller som standard (renewal_default_kind). Priset
--    kommer från bolagets publicerade produkt med rörligt månadspris för elområdet; tim- och
--    kvartspris kan inte väljas. Produkten byts bara när den frysta avtalstext kunden signerade säger
--    att det kan ske (gridex_contract_renewal_variable_allowed_v1); annars blockeras valet och en
--    uppgift skapas. Ingen ny bindningstid skapas.
-- 6. Får kunden inte beskedet i tid gäller inte det nya priset. Från bindningstidens slut fortsätter
--    då det gamla priset (gridex_continue_contract_old_price_v1) i stället för att faktureringen
--    hålls, om den signerade texten säger det (gridex_contract_old_price_continues_v1). Prisversionen 'contract_old_price_continued_v1' gäller från slutet. Finns redan
--    en låst men inte meddelad ny prisversion den dagen får den i stället valid_from dagen före
--    (en prisversion per avtal och dag); den nya används då aldrig och
--    effective_on i snapshot_json är den dag den tar över (lib/contract-renewals/renewalPrice.ts).
-- 7. Mixavtal med rörlig och fast andel: samma val för den fasta andelen (nytt fast elpris eller
--    rörligt månadspris). Andelarna, påslaget och månadsavgiften kopieras oförändrade från den
--    prisversion kunden har (gridex_contract_renewal_mixed_terms_v1), så ingen produkt väljs och
--    bolagets fastprisprodukt används aldrig (dess pris kan innehålla påslag som mixavtalet redan
--    har). En egen mening i den signerade texten krävs för rörligt pris på den fasta andelen.
--    En mix som inte kan läsas exakt (förvaltad andel, rabatt, tim- eller kvartspris) hanteras av personalen.
--
-- Funktionerna är omskapade från sina senaste versioner (20261224790000 och 20261224820000);
-- bara det som beskrivs ovan är ändrat. Befintliga rättigheter på dem behålls.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table public.contract_renewal_price_decisions
  add column price_change_reason text
    check (price_change_reason is null or char_length(btrim(price_change_reason)) between 10 and 500);
comment on column public.contract_renewal_price_decisions.price_change_reason is
  'Bolagets skäl till det nya priset, som kunden får i beskedet (ellagen 9 kap. 18 b §).';
alter table public.company_contract_renewal_settings
  add column renewal_price_change_reason text
    check (renewal_price_change_reason is null or char_length(btrim(renewal_price_change_reason)) between 10 and 500);
comment on column public.company_contract_renewal_settings.renewal_price_change_reason is
  'Skälet till prisändringen när standardvalet används utan bolagets eget val; anges av ägaren.';

alter table public.contract_renewal_price_decisions
  drop constraint contract_renewal_price_decisions_blocked_reason_check,
  add constraint contract_renewal_price_decisions_blocked_reason_check check (blocked_reason is null or blocked_reason in (
    'no_default_price', 'area_product_ambiguous', 'price_area_unknown', 'notice_sent_without_price', 'notice_deadline_passed',
    'invoiced_after_effective_date', 'price_version_after_effective_date_exists', 'price_change_reason_missing',
    'variable_not_in_contract', 'no_default_variable_product', 'variable_product_ambiguous', 'variable_product_unsupported',
    'mixed_share_choice_required')),
  -- Rader från före den här migreringen kontrolleras inte i efterhand; låsningen stoppar dem utan skäl.
  add constraint contract_renewal_price_decisions_reason_check
    check (status not in ('decided', 'locked') or price_change_reason is not null) not valid;

alter table public.company_contract_renewal_settings
  add column renewal_default_kind text not null default 'fixed' check (renewal_default_kind in ('fixed', 'variable_monthly')),
  add column renewal_variable_option_id uuid,
  add constraint company_contract_renewal_settings_variable_option_fkey
    foreign key (company_id, renewal_variable_option_id) references public.contract_price_options(company_id, id);
comment on column public.company_contract_renewal_settings.renewal_default_kind is
  'F2: vad ett fastprisavtal får efter bindningstiden utan bolagets eget val: nytt fast pris eller rörligt månadspris.';

alter table public.contract_renewal_price_decisions
  add column spot_markup_ore_per_kwh numeric(14, 6),
  add column variable_terms jsonb check (variable_terms is null or (jsonb_typeof(variable_terms) = 'object' and pg_column_size(variable_terms) < 32000)),
  add column continued_snapshot_id uuid,
  add constraint contract_renewal_price_decisions_continued_snapshot_id_key unique (company_id, continued_snapshot_id),
  add column mixed_share_terms jsonb check (mixed_share_terms is null or (jsonb_typeof(mixed_share_terms) = 'object' and pg_column_size(mixed_share_terms) < 32000)),
  drop constraint contract_renewal_price_decisions_choice_check,
  add constraint contract_renewal_price_decisions_choice_check check (choice is null or choice in ('new_prices', 'area_product', 'variable_monthly')),
  drop constraint contract_renewal_price_decisions_state_check,
  add constraint contract_renewal_price_decisions_state_check check (
    (choice is null) = (decided_by is null)
    and (choice is null or (choice = 'variable_monthly') = (fixed_price_ore_per_kwh is null))
    and ((choice is not distinct from 'variable_monthly' and mixed_share_terms is null) = (variable_terms is not null))
    and ((choice is not distinct from 'variable_monthly') = (spot_markup_ore_per_kwh is not null))
    and (choice is distinct from 'variable_monthly' or (price_option_id is null) = (mixed_share_terms is not null))
    and (mixed_share_terms is null or (choice is distinct from 'area_product' and monthly_fee_sek is null))
    and (choice is distinct from 'area_product' or (price_option_id is not null and area_price_id is not null and monthly_fee_sek is null))
    and (status not in ('decided', 'locked') or choice is not null)
    and ((status = 'locked') = (locked_at is not null))
    and (status <> 'locked' or (successor_snapshot_id is not null and locked_on is not null))
    and ((status = 'blocked') = (blocked_reason is not null)));
comment on column public.contract_renewal_price_decisions.variable_terms is
  'F2: den publicerade rörliga produktens prisdelar när valet gjordes (base_components, price_components).';
comment on column public.contract_renewal_price_decisions.mixed_share_terms is
  'Mixavtal: den fasta andelens storlek och de oförändrade prisdelarna; valet gäller bara den fasta andelen.';
comment on column public.contract_renewal_price_decisions.continued_snapshot_id is
  'Prisversionen som låter det gamla priset fortsätta när kunden inte fick besked om ett nytt pris i tid.';

revoke select on table public.contract_renewal_notices from authenticated;
revoke select on table public.contract_renewal_price_decisions from authenticated;

-- Sista dagen kunden kan få beskedet: den tidigaste av två kalendermånader och 60 dagar före.
create function public.gridex_contract_renewal_notice_last_day_v1(p_term_end_on date)
returns date
language sql immutable strict
set search_path = pg_catalog, pg_temp
as $body$
  select least(p_term_end_on - 60, (p_term_end_on - interval '2 months')::date)
$body$;
revoke all on function public.gridex_contract_renewal_notice_last_day_v1(date) from public, anon, authenticated;
grant execute on function public.gridex_contract_renewal_notice_last_day_v1(date) to service_role;

-- F2: kundens signerade avtalstext säger att priset efter bindningstiden kan bli rörligt månadspris.
-- Bara den frysta texten i den senaste signerade begäran räknas. Samma mening som i
-- lib/contract-renewals/renewalPermission.ts och avtalsmallarna; utan den byts produkten aldrig.
create function public.gridex_contract_renewal_variable_allowed_v1(p_company_id uuid, p_contract_id uuid)
returns boolean
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $body$
  select coalesce((
    select strpos(r.contract_document::text, case c.contract_type
             when 'fixed' then 'Elpriset efter bindningstiden är antingen ett nytt fast elpris eller ett rörligt månadspris.'
             when 'mixed' then 'Elpriset för den fasta andelen efter bindningstiden är antingen ett nytt fast elpris eller ett rörligt månadspris.' end) > 0
      from public.customer_contract_signature_requests r
      join public.customer_contracts c on c.company_id = r.company_id and c.id = r.customer_contract_id
     where r.company_id = p_company_id and r.customer_contract_id = p_contract_id
       and r.used_at is not null and r.revoked_at is null
     order by r.used_at desc, r.id
     limit 1), false)
$body$;
revoke all on function public.gridex_contract_renewal_variable_allowed_v1(uuid, uuid) from public, anon, authenticated;
grant execute on function public.gridex_contract_renewal_variable_allowed_v1(uuid, uuid) to service_role;

-- F2: kundens signerade avtalstext säger att det tidigare priset fortsätter när beskedet inte kom i
-- tid. Samma mening som i lib/contract-renewals/renewalPermission.ts och avtalsmallarna. Äldre text
-- som inte säger det: priset fortsätter inte av sig självt, utan personalen beslutar.
create function public.gridex_contract_old_price_continues_v1(p_company_id uuid, p_contract_id uuid)
returns boolean
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $body$
  select coalesce((
    select strpos(r.contract_document::text, 'Det tidigare priset gäller då tills tiden i ett nytt meddelande har löpt ut.') > 0
      from public.customer_contract_signature_requests r
     where r.company_id = p_company_id and r.customer_contract_id = p_contract_id
       and r.used_at is not null and r.revoked_at is null
     order by r.used_at desc, r.id
     limit 1), false)
$body$;
revoke all on function public.gridex_contract_old_price_continues_v1(uuid, uuid) from public, anon, authenticated;
grant execute on function public.gridex_contract_old_price_continues_v1(uuid, uuid) to service_role;

-- Avtalet fortsätter tills vidare efter bindningstiden: det förlängs automatiskt, eller (F2) det är ett
-- fastprisavtal eller en mix med fast andel utan automatisk förlängning, sparat utan slutdatum
-- (20261224882000), vars signerade text säger både vilket pris som följer och att det tidigare priset gäller
-- tills ett besked löpt ut. Utan de meningarna upphör avtalet och personalen beslutar.
create function public.gridex_contract_runs_on_after_binding_v1(contract public.customer_contracts)
returns boolean
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $body$
  select contract.ends_at is null and coalesce(contract.binding_months, 0) > 0
    and (coalesce(contract.auto_renew_enabled, false)
         or (contract.contract_type in ('fixed', 'mixed')
             and public.gridex_contract_renewal_variable_allowed_v1(contract.company_id, contract.id)
             and public.gridex_contract_old_price_continues_v1(contract.company_id, contract.id)))
$body$;
revoke all on function public.gridex_contract_runs_on_after_binding_v1(public.customer_contracts) from public, anon, authenticated;
grant execute on function public.gridex_contract_runs_on_after_binding_v1(public.customer_contracts) to service_role;

-- F2: bolagets publicerade produkt med rörligt månadspris för elområdet på en dag, med produktens
-- frysta prisdelar. Den valda standardprodukten går först, annars den enda produkten (eller den enda
-- som är markerad som standard). kind: found | none | ambiguous | unsupported. En produkt som inte
-- kan beskrivas exakt (procentavgift, rabatt, villkorat eller obligatoriskt tillägg) väljs inte.
-- Engångs- och händelseavgifter följer inte med: avtalet tecknas inte på nytt.
create function public.gridex_resolve_contract_renewal_variable_product_v1(
  p_company_id uuid, p_price_area text, p_on date, p_customer_type text, p_preferred_option_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, pg_temp
as $body$
declare
  v_ids uuid[];
  v_defaults uuid[];
  v_id uuid;
  v_source text := 'default_area_product';
  v_option public.contract_price_options%rowtype;
  v_snapshot jsonb;
  v_components jsonb;
begin
  if p_company_id is null or p_on is null or p_price_area is null or p_price_area not in ('SE1', 'SE2', 'SE3', 'SE4') then
    return jsonb_build_object('kind', 'none');
  end if;
  select array_agg(o.id), array_agg(o.id) filter (where o.is_default) into v_ids, v_defaults
    from public.contract_price_options o
    join public.price_plan_versions v on v.id = o.price_plan_version_id and v.company_id = o.company_id
    join public.contract_publication_versions pv on pv.id = o.contract_publication_version_id
    join public.contract_product_versions cv on cv.id = o.contract_product_version_id
   where o.company_id = p_company_id and o.contract_type = 'variable_monthly' and o.status = 'active'
     and v.status = 'published' and pv.status = 'published' and pv.energy_direction = 'consumption'
     and cv.contract_type = 'variable_monthly'
     and (coalesce(cardinality(cv.price_areas), 0) = 0 or p_price_area = any (cv.price_areas))
     and (o.valid_from is null or o.valid_from <= p_on) and (o.valid_to is null or o.valid_to >= p_on)
     and (v.valid_from is null or v.valid_from <= p_on) and (v.valid_to is null or v.valid_to >= p_on)
     and (o.customer_type is null or o.customer_type = 'both' or o.customer_type = p_customer_type)
     and (cv.customer_type = 'both' or cv.customer_type = p_customer_type);
  if p_preferred_option_id is not null and p_preferred_option_id = any (v_ids) then
    v_id := p_preferred_option_id;
    v_source := 'default_settings';
  elsif coalesce(cardinality(v_ids), 0) = 0 then
    return jsonb_build_object('kind', 'none');
  elsif cardinality(v_ids) = 1 then
    v_id := v_ids[1];
  elsif coalesce(cardinality(v_defaults), 0) = 1 then
    v_id := v_defaults[1];
  else
    return jsonb_build_object('kind', 'ambiguous', 'count', cardinality(v_ids));
  end if;

  select * into strict v_option from public.contract_price_options o where o.id = v_id and o.company_id = p_company_id;
  select v.snapshot_json into v_snapshot from public.price_plan_versions v
   where v.id = v_option.price_plan_version_id and v.company_id = p_company_id;
  if v_snapshot->>'contract_type' is distinct from 'variable_monthly'
     or coalesce(v_snapshot->>'interval_resolution', 'monthly') <> 'monthly'
     or coalesce(v_snapshot->>'energy_direction', 'consumption') <> 'consumption'
     or jsonb_typeof(v_snapshot->'base_components') is distinct from 'array'
     or jsonb_typeof(v_snapshot->'price_components') is distinct from 'array' then
    return jsonb_build_object('kind', 'unsupported', 'option_id', v_id);
  end if;
  if jsonb_array_length(v_snapshot->'base_components') = 0
     or exists (select 1 from jsonb_array_elements(v_snapshot->'base_components') b
              where b->>'source_type' is distinct from 'spot' or coalesce(nullif(b->>'weight_percent', '')::numeric, 100) <> 100)
     or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(v_snapshot->'commercial_components') = 'array'
                                                        then v_snapshot->'commercial_components' else '[]'::jsonb end) c
                 where coalesce(c->>'selection_policy', 'mandatory') in ('mandatory', 'conditional'))
     or exists (select 1 from jsonb_array_elements(v_snapshot->'price_components') c
                 where coalesce(c->>'calculation_inclusion', 'included') <> 'excluded'
                   and coalesce(c->>'unit', '') not in ('sek_once', 'sek_contract', 'sek_event')
                   and (coalesce(c->>'calculation_inclusion', 'included') = 'conditional'
                        or jsonb_typeof(c->'amount') is distinct from 'number'
                        or coalesce(c->>'component_type', '') || coalesce(c->>'calculation_type', '') || coalesce(c->>'component_code', '') ~* 'discount|rabatt'
                        or coalesce(c->>'unit', '') not in ('ore_per_kwh', 'sek_per_kwh', 'sek_month', 'sek_invoice')
                        or (c->>'unit' = 'sek_invoice' and (c->>'amount')::numeric <> 0)
                        or coalesce(c->>'name', '') = '' or coalesce(c->>'component_code', '') = ''))
     or (select count(*) <> count(distinct c->>'component_code') from jsonb_array_elements(v_snapshot->'price_components') c
          where coalesce(c->>'unit', '') not in ('sek_once', 'sek_contract', 'sek_event')
            and coalesce(c->>'calculation_inclusion', 'included') <> 'excluded') then
    return jsonb_build_object('kind', 'unsupported', 'option_id', v_id);
  end if;
  select coalesce(jsonb_agg(c || '{"status": "active"}'::jsonb order by ord), '[]'::jsonb) into v_components
    from jsonb_array_elements(v_snapshot->'price_components') with ordinality x(c, ord)
   where coalesce(c->>'calculation_inclusion', 'included') <> 'excluded'
     and coalesce(c->>'unit', '') not in ('sek_once', 'sek_contract', 'sek_event');
  return jsonb_build_object('kind', 'found', 'source', v_source, 'option_id', v_id, 'product_name', v_option.customer_name,
    'option_reference', v_option.option_reference, 'price_plan_version_id', v_option.price_plan_version_id,
    'monthly_fee_sek', (select round(coalesce(sum((c->>'amount')::numeric), 0), 2) from jsonb_array_elements(v_components) c
                         where c->>'unit' = 'sek_month'),
    'spot_markup_ore_per_kwh', (select round(coalesce(sum((c->>'amount')::numeric * case when c->>'unit' = 'sek_per_kwh' then 100 else 1 end), 0), 6)
                                  from jsonb_array_elements(v_components) c where c->>'unit' in ('ore_per_kwh', 'sek_per_kwh')),
    'terms', jsonb_build_object('price_plan_version_id', v_option.price_plan_version_id,
      'base_components', jsonb_build_array(jsonb_build_object('source_type', 'spot', 'label', 'Medelspotpris', 'weight_percent', 100, 'price_area', p_price_area)),
      'price_components', v_components));
end
$body$;
revoke all on function public.gridex_resolve_contract_renewal_variable_product_v1(uuid, text, date, text, uuid) from public, anon, authenticated;
grant execute on function public.gridex_resolve_contract_renewal_variable_product_v1(uuid, text, date, text, uuid) to service_role;

-- Mixavtal: den prisversion kunden har före en dag, läst exakt: en rörlig andel (månadspris) och en
-- fast andel, som tillsammans är 100 procent, och de prisdelar som fortsätter (utan engångsavgifter).
-- Null när den inte kan läsas exakt; då väljs inget pris automatiskt.
create function public.gridex_contract_renewal_mixed_terms_v1(p_company_id uuid, p_contract_id uuid, p_before date, p_price_area text)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $body$
  with version as (
    select s.id, coalesce(s.snapshot_json->>'interval_resolution', 'monthly') as resolution,
           case when jsonb_typeof(s.base_price_components_snapshot) = 'array' and s.base_price_components_snapshot <> '[]'::jsonb
                then s.base_price_components_snapshot
                when jsonb_typeof(s.snapshot_json->'base_price_components_snapshot') = 'array'
                then s.snapshot_json->'base_price_components_snapshot' else '[]'::jsonb end as bases,
           case when jsonb_typeof(s.price_components_snapshot) = 'array' and s.price_components_snapshot <> '[]'::jsonb
                then s.price_components_snapshot
                when jsonb_typeof(s.snapshot_json->'price_components_snapshot') = 'array'
                then s.snapshot_json->'price_components_snapshot' else '[]'::jsonb end as components
      from public.customer_contracts c
      join public.contract_price_snapshots s on s.company_id = c.company_id and s.contract_id = c.id
     where c.company_id = p_company_id and c.id = p_contract_id and c.contract_type = 'mixed'
       and s.valid_from < p_before and s.source not in ('contract_renewal_price_v1', 'contract_old_price_continued_v1')
     order by (s.id = c.contract_price_snapshot_id) desc, s.valid_from desc, s.created_at desc
     limit 1
  ), shares as (
    select v.id,
           array_agg(b) filter (where b->>'source_type' = 'fixed') as fixed,
           array_agg(b) filter (where b->>'source_type' = 'spot') as spot,
           count(*) as parts
      from version v
      cross join lateral jsonb_array_elements(v.bases) b
     where jsonb_typeof(b) = 'object' and (b->>'price_area' is null or b->>'price_area' = p_price_area)
     group by v.id
  ), kept as (
    select v.id, coalesce(jsonb_agg(c order by ord) filter (where c is not null), '[]'::jsonb) as components
      from version v
      left join lateral jsonb_array_elements(v.components) with ordinality x(c, ord)
        on coalesce(c->>'unit', '') not in ('sek_once', 'sek_contract', 'sek_event') and coalesce(c->>'calculation_type', '') <> 'fixed_once'
     group by v.id
  )
  select jsonb_build_object('price_snapshot_id', v.id,
           'fixed_weight_percent', s.fixed[1]->'weight_percent', 'spot_weight_percent', s.spot[1]->'weight_percent',
           'fixed_price_sek_per_kwh', s.fixed[1]->'fixed_price_sek_per_kwh', 'price_components', k.components)
    from version v join shares s on s.id = v.id join kept k on k.id = v.id
   where p_price_area is not null and v.resolution in ('monthly', 'mixed')
     and s.parts = 2 and cardinality(s.fixed) = 1 and cardinality(s.spot) = 1
     and case when jsonb_typeof(s.fixed[1]->'weight_percent') = 'number' and jsonb_typeof(s.spot[1]->'weight_percent') = 'number'
                   and jsonb_typeof(s.fixed[1]->'fixed_price_sek_per_kwh') = 'number'
              then (s.fixed[1]->>'weight_percent')::numeric > 0 and (s.spot[1]->>'weight_percent')::numeric > 0
                   and (s.fixed[1]->>'weight_percent')::numeric + (s.spot[1]->>'weight_percent')::numeric = 100
                   and (s.fixed[1]->>'fixed_price_sek_per_kwh')::numeric > 0
              else false end
     and jsonb_array_length(k.components) > 0
     and not exists (select 1 from jsonb_array_elements(k.components) c
                      where jsonb_typeof(c->'amount') is distinct from 'number'
                         or coalesce(c->>'unit', '') not in ('ore_per_kwh', 'sek_per_kwh', 'sek_month', 'sek_invoice')
                         or btrim(coalesce(c->>'name', '')) = ''
                         or c->>'valid_to' is not null
                         or coalesce(c->>'component_type', '') || coalesce(c->>'calculation_type', '') || coalesce(c->>'component_code', '') || (c->>'name') ~* 'discount|rabatt')
$body$;
revoke all on function public.gridex_contract_renewal_mixed_terms_v1(uuid, uuid, date, text) from public, anon, authenticated;
grant execute on function public.gridex_contract_renewal_mixed_terms_v1(uuid, uuid, date, text) to service_role;

create or replace function public.gridex_contract_renewal_price_scope_v1(p_company_id uuid, p_contract_id uuid)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
  select jsonb_build_object(
           'company_id', c.company_id, 'contract_id', c.id, 'customer_id', c.customer_id,
           'effective_on', e.ends_on,
           'price_area', case when upper(btrim(coalesce(c.price_area_used, ''))) in ('SE1', 'SE2', 'SE3', 'SE4')
                              then upper(btrim(c.price_area_used)) end,
           'customer_type', case when cu.customer_type = 'private' then 'private' else 'business' end,
           'lead_days', coalesce(s.notice_lead_days, 75),
           'choice_lead_days', coalesce(s.renewal_choice_lead_days, 30),
           'preferred_option_id', s.renewal_price_option_id,
           'default_price_change_reason', s.renewal_price_change_reason,
           'default_kind', coalesce(s.renewal_default_kind, 'fixed'),
           'preferred_variable_option_id', s.renewal_variable_option_id,
           'contract_type', c.contract_type, 'mixed_share_terms', m.terms,
           'variable_allowed', public.gridex_contract_renewal_variable_allowed_v1(c.company_id, c.id),
           'lock_on', e.ends_on - coalesce(s.notice_lead_days, 75),
           'reminder_on', e.ends_on - coalesce(s.notice_lead_days, 75) - coalesce(s.renewal_choice_lead_days, 30),
           'choice_due_by', e.ends_on - coalesce(s.notice_lead_days, 75) - 1)
    from public.customer_contracts c
    join public.customers cu on cu.id = c.customer_id and cu.company_id = c.company_id
    left join public.company_contract_renewal_settings s on s.company_id = c.company_id
    cross join lateral (select public.gridex_contract_binding_ends_on_v1(c) as ends_on) e
    cross join lateral (select case when c.contract_type = 'mixed' then
      public.gridex_contract_renewal_mixed_terms_v1(c.company_id, c.id, e.ends_on, upper(btrim(c.price_area_used))) end as terms) m
   where c.company_id = p_company_id and c.id = p_contract_id
     and c.status in ('signed', 'active') and c.termination_notice_date is null
     and public.gridex_contract_runs_on_after_binding_v1(c)
     and (c.contract_type = 'fixed' or m.terms is not null) and e.ends_on is not null
$body$;

-- Beskedet i tid: skickat från 90 dagar före till sista dagen, med exakt priset och månadsavgiften.
create function public.gridex_contract_renewal_price_notice_v2(
  p_company_id uuid, p_contract_id uuid, p_effective_on date, p_fixed_price_ore_per_kwh numeric, p_monthly_fee_sek numeric,
  p_spot_markup_ore_per_kwh numeric)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
  select coalesce((
    select jsonb_build_object('notice_status', n.status, 'notice_sent_on', d.sent_on,
             'notice_in_time', coalesce(d.in_time, false),
             'notice_stated', coalesce(d.in_time
                                       and (d.price = p_fixed_price_ore_per_kwh
                                            or (p_fixed_price_ore_per_kwh is null and d.price is null and d.markup = p_spot_markup_ore_per_kwh))
                                       and d.fee = coalesce(p_monthly_fee_sek, 0), false))
      from public.contract_renewal_notices n
      cross join lateral (select s.sent_on, s.price, s.fee, s.markup,
        s.sent_on between p_effective_on - 90 and public.gridex_contract_renewal_notice_last_day_v1(p_effective_on) as in_time from (select
        case when n.status <> 'sent' then null
             when n.channel = 'post' and n.details->>'posted_on' ~ '^\d{4}-\d{2}-\d{2}$' then (n.details->>'posted_on')::date
             else (n.sent_at at time zone 'Europe/Stockholm')::date end as sent_on,
        case when jsonb_typeof(n.details#>'{renewal_price,fixed_price_ore_per_kwh}') = 'number'
             then (n.details#>>'{renewal_price,fixed_price_ore_per_kwh}')::numeric end as price,
        case when jsonb_typeof(n.details#>'{renewal_price,monthly_fee_sek}') = 'number'
             then (n.details#>>'{renewal_price,monthly_fee_sek}')::numeric else 0 end as fee,
        case when jsonb_typeof(n.details#>'{renewal_price,spot_markup_ore_per_kwh}') = 'number'
             then (n.details#>>'{renewal_price,spot_markup_ore_per_kwh}')::numeric end as markup) s) d
     where n.company_id = p_company_id and n.contract_id = p_contract_id
       and n.kind = 'binding_end_notice' and n.term_end_on = p_effective_on),
    jsonb_build_object('notice_status', null, 'notice_sent_on', null, 'notice_in_time', false, 'notice_stated', false))
$body$;

create function public.gridex_contract_renewal_price_notice_block_v2(
  p_company_id uuid, p_contract_id uuid, p_effective_on date, p_today date, p_fixed_price_ore_per_kwh numeric, p_monthly_fee_sek numeric,
  p_spot_markup_ore_per_kwh numeric)
returns text
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $body$
  select case
           when (f.notice->>'notice_stated')::boolean then null
           when f.notice->>'notice_status' = 'sent' and (f.notice->>'notice_in_time')::boolean then 'notice_sent_without_price'
           when f.notice->>'notice_status' = 'sent' or p_today > public.gridex_contract_renewal_notice_last_day_v1(p_effective_on) then 'notice_deadline_passed'
         end
    from (select public.gridex_contract_renewal_price_notice_v2(p_company_id, p_contract_id, p_effective_on,
                   p_fixed_price_ore_per_kwh, p_monthly_fee_sek, p_spot_markup_ore_per_kwh) as notice) f
$body$;

create or replace function public.gridex_list_contract_renewal_price_work_v1(
  p_today date, p_limit integer, p_company_id uuid default null, p_include_settled boolean default false)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
  select coalesce(jsonb_agg(to_jsonb(d) order by d.lock_on, d.contract_id), '[]'::jsonb) from (
    select (sc.scope->>'company_id')::uuid as company_id, (sc.scope->>'customer_id')::uuid as customer_id,
           c.id as contract_id, (sc.scope->>'effective_on')::date as effective_on,
           (sc.scope->>'reminder_on')::date as reminder_on, (sc.scope->>'choice_due_by')::date as choice_due_by,
           (sc.scope->>'lock_on')::date as lock_on, sc.scope->>'price_area' as price_area,
           sc.scope->>'customer_type' as customer_type, (sc.scope->>'preferred_option_id')::uuid as preferred_option_id,
           c.contract_name, c.contract_number, c.customer_contract_reference,
           coalesce(nullif(btrim(cu.full_name), ''), nullif(btrim(cu.company_name), '')) as customer_name,
           dc.id as decision_id, dc.status as decision_status, dc.choice, dc.decided_by, dc.fixed_price_ore_per_kwh,
           dc.monthly_fee_sek, dc.product_name, dc.reminder_sent_at, dc.reminder_task_id, dc.blocking_task_id,
           dc.blocked_reason, dc.price_change_reason, dc.spot_markup_ore_per_kwh, dc.variable_terms, dc.continued_snapshot_id,
           sc.scope->>'contract_type' as contract_type, coalesce(dc.mixed_share_terms, sc.scope->'mixed_share_terms') as mixed_share_terms,
           (sc.scope->>'variable_allowed')::boolean as variable_allowed, sc.scope->>'default_kind' as default_kind, dc.locked_on, dc.successor_snapshot_id,
           public.gridex_contract_renewal_notice_last_day_v1((sc.scope->>'effective_on')::date) as last_choice_on, nt.notice->>'notice_status' as notice_status,
           (nt.notice->>'notice_sent_on')::date as notice_sent_on, (nt.notice->>'notice_stated')::boolean as notice_stated,
           case when dc.status is distinct from 'locked' and dc.status is distinct from 'cancelled' then
             public.gridex_contract_renewal_price_notice_block_v2(c.company_id, c.id, (sc.scope->>'effective_on')::date, p_today,
               dc.fixed_price_ore_per_kwh, dc.monthly_fee_sek, dc.spot_markup_ore_per_kwh) end as notice_block
      from public.customer_contracts c
      cross join lateral (select public.gridex_contract_renewal_price_scope_v1(c.company_id, c.id) as scope) sc
      join public.customers cu on cu.id = c.customer_id and cu.company_id = c.company_id
      left join public.contract_renewal_price_decisions dc
        on dc.company_id = c.company_id and dc.contract_id = c.id and dc.effective_on = (sc.scope->>'effective_on')::date
      cross join lateral (select public.gridex_contract_renewal_price_notice_v2(c.company_id, c.id,
        (sc.scope->>'effective_on')::date, dc.fixed_price_ore_per_kwh, dc.monthly_fee_sek, dc.spot_markup_ore_per_kwh) as notice) nt
     where (p_company_id is null or c.company_id = p_company_id)
       and c.contract_type in ('fixed', 'mixed') and c.ends_at is null
       and sc.scope is not null
       and p_today >= (sc.scope->>'reminder_on')::date
       and p_today <= (sc.scope->>'effective_on')::date + 365
       and (p_include_settled or dc.id is null or dc.status in ('awaiting_company', 'decided', 'blocked'))
     order by (sc.scope->>'lock_on')::date, c.id
     limit greatest(1, least(coalesce(p_limit, 200), 1000))) d
$body$;

create or replace function public.gridex_check_contract_renewal_price_notice_v1(p_company_id uuid, p_snapshot_id uuid)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
as $body$
  select public.gridex_contract_renewal_price_notice_v2(d.company_id, d.contract_id, d.effective_on,
           d.fixed_price_ore_per_kwh, d.monthly_fee_sek, d.spot_markup_ore_per_kwh)
         || jsonb_build_object('company_id', d.company_id, 'contract_id', d.contract_id,
              'snapshot_id', d.successor_snapshot_id, 'effective_on', d.effective_on)
    from public.contract_renewal_price_decisions d
   where d.company_id = p_company_id and d.successor_snapshot_id = p_snapshot_id and d.status = 'locked'
$body$;

create or replace function public.gridex_get_contract_renewal_price_decision_v1(p_company_id uuid, p_contract_id uuid)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
  select to_jsonb(d) || public.gridex_contract_renewal_price_notice_v2(d.company_id, d.contract_id, d.effective_on,
           d.fixed_price_ore_per_kwh, d.monthly_fee_sek, d.spot_markup_ore_per_kwh)
    from public.contract_renewal_price_decisions d
    join public.customer_contracts c on c.company_id = d.company_id and c.id = d.contract_id
   where d.company_id = p_company_id and d.contract_id = p_contract_id
     and d.effective_on = public.gridex_contract_binding_ends_on_v1(c)
     and d.status <> 'cancelled'
$body$;

revoke all on function public.gridex_contract_renewal_price_notice_v2(uuid, uuid, date, numeric, numeric, numeric) from public, anon, authenticated;
grant execute on function public.gridex_contract_renewal_price_notice_v2(uuid, uuid, date, numeric, numeric, numeric) to service_role;
revoke all on function public.gridex_contract_renewal_price_notice_block_v2(uuid, uuid, date, date, numeric, numeric, numeric) from public, anon, authenticated;
grant execute on function public.gridex_contract_renewal_price_notice_block_v2(uuid, uuid, date, date, numeric, numeric, numeric) to service_role;
-- Ersatta av v2 ovan; de hade den gamla gränsen (60 dagar) och kände inte till rörligt månadspris.
drop function public.gridex_contract_renewal_price_notice_block_v1(uuid, uuid, date, date, numeric, numeric);
drop function public.gridex_contract_renewal_price_notice_v1(uuid, uuid, date, numeric, numeric);

create or replace function public.gridex_audit_contract_renewal_price_v1(
  p_row public.contract_renewal_price_decisions, p_action text, p_actor_user_id uuid, p_old jsonb, p_previous_status text)
returns void
language sql security definer
set search_path = pg_catalog, pg_temp
as $body$
  insert into public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action,
    old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id, previous_status, new_status)
  values (p_row.company_id, p_actor_user_id, case when p_actor_user_id is null then 'system' else 'user' end,
    case when p_actor_user_id is null then 'contract_renewal_prices' end,
    'contract_renewal_price_decision', p_row.id::text, p_action, p_old,
    jsonb_build_object('status', p_row.status, 'choice', p_row.choice, 'decided_by', p_row.decided_by,
      'fixed_price_ore_per_kwh', p_row.fixed_price_ore_per_kwh, 'monthly_fee_sek', p_row.monthly_fee_sek,
      'price_option_id', p_row.price_option_id, 'area_price_id', p_row.area_price_id, 'product_name', p_row.product_name,
      'blocked_reason', p_row.blocked_reason, 'price_change_reason', p_row.price_change_reason,
      'spot_markup_ore_per_kwh', p_row.spot_markup_ore_per_kwh, 'continued_snapshot_id', p_row.continued_snapshot_id, 'successor_snapshot_id', p_row.successor_snapshot_id),
    jsonb_build_object('contract_id', p_row.contract_id, 'customer_id', p_row.customer_id, 'effective_on', p_row.effective_on,
      'price_area', p_row.price_area, 'lock_on', p_row.lock_on, 'rule', 'QB23-renewal-pricing'),
    gen_random_uuid()::text, 'contract-renewal-price:' || p_row.id::text, 'contract_renewal_price_decision', p_row.id::text,
    p_previous_status, p_row.status)
$body$;

-- Bolagets prisval med obligatoriskt skäl (tidigare gridex_choose_contract_renewal_price_v1).
create function public.gridex_choose_contract_renewal_price_v2(
  p_company_id uuid, p_actor_user_id uuid, p_contract_id uuid, p_effective_on date, p_choice text,
  p_fixed_price_ore_per_kwh numeric, p_monthly_fee_sek numeric, p_price_option_id uuid, p_today date,
  p_price_change_reason text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
declare
  v_scope jsonb;
  v_before public.contract_renewal_price_decisions%rowtype;
  v_row public.contract_renewal_price_decisions%rowtype;
  v_product jsonb;
  v_effective date;
  v_block text;
  v_reason text := btrim(coalesce(p_price_change_reason, ''));
  v_mixed jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'contract_renewal_price_service_role_required';
  end if;
  if p_company_id is null or p_actor_user_id is null or p_contract_id is null or p_effective_on is null or p_today is null then
    raise exception using errcode = '22023', message = 'contract_renewal_price_scope_required';
  end if;
  if public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'pricing.write') is not true then
    raise exception using errcode = '42501', message = 'contract_renewal_price_permission_required';
  end if;
  v_scope := public.gridex_contract_renewal_price_scope_v1(p_company_id, p_contract_id);
  if v_scope is null then
    raise exception using errcode = '23514', message = 'contract_renewal_price_contract_not_eligible';
  end if;
  v_mixed := nullif(v_scope->'mixed_share_terms', 'null'::jsonb);
  v_effective := (v_scope->>'effective_on')::date;
  if p_effective_on <> v_effective then
    raise exception using errcode = '23514', message = 'contract_renewal_price_effective_date_mismatch';
  end if;
  if p_choice is null or p_choice not in ('new_prices', 'area_product', 'variable_monthly') then
    raise exception using errcode = '22023', message = 'contract_renewal_price_choice_invalid';
  end if;
  if char_length(v_reason) not between 10 and 500 then
    raise exception using errcode = '22023', message = 'contract_renewal_price_reason_required';
  end if;
  if p_choice = 'new_prices' then
    if p_fixed_price_ore_per_kwh is null or p_fixed_price_ore_per_kwh <= 0 or p_fixed_price_ore_per_kwh > 1000
       or p_fixed_price_ore_per_kwh <> round(p_fixed_price_ore_per_kwh, 4) then
      raise exception using errcode = '22023', message = 'contract_renewal_price_fixed_price_invalid';
    end if;
    if p_monthly_fee_sek is not null and (p_monthly_fee_sek < 0 or p_monthly_fee_sek > 10000
       or p_monthly_fee_sek <> round(p_monthly_fee_sek, 2)) then
      raise exception using errcode = '22023', message = 'contract_renewal_price_monthly_fee_invalid';
    end if;
    if p_price_option_id is not null then
      raise exception using errcode = '22023', message = 'contract_renewal_price_choice_invalid';
    end if;
    if v_mixed is not null and p_monthly_fee_sek is not null then
      raise exception using errcode = '22023', message = 'contract_renewal_price_mixed_fee_unchanged';
    end if;
  elsif p_choice = 'variable_monthly' and v_mixed is not null then
    -- The fixed share follows the monthly spot price; no product, markup or fee is chosen.
    if p_fixed_price_ore_per_kwh is not null or p_monthly_fee_sek is not null or p_price_option_id is not null then
      raise exception using errcode = '22023', message = 'contract_renewal_price_choice_invalid';
    end if;
    if (v_scope->>'variable_allowed')::boolean is not true then
      raise exception using errcode = '23514', message = 'contract_renewal_price_variable_not_in_contract';
    end if;
    v_product := jsonb_build_object('spot_markup_ore_per_kwh', 0, 'product_name', 'Mixpris');
  elsif p_choice = 'variable_monthly' then
    if p_fixed_price_ore_per_kwh is not null or p_monthly_fee_sek is not null then
      raise exception using errcode = '22023', message = 'contract_renewal_price_choice_invalid';
    end if;
    if (v_scope->>'variable_allowed')::boolean is not true then
      raise exception using errcode = '23514', message = 'contract_renewal_price_variable_not_in_contract';
    end if;
    v_product := public.gridex_resolve_contract_renewal_variable_product_v1(p_company_id, v_scope->>'price_area', v_effective,
      v_scope->>'customer_type', coalesce(p_price_option_id, (v_scope->>'preferred_variable_option_id')::uuid));
    if v_product->>'kind' is distinct from 'found' or (p_price_option_id is not null and (v_product->>'option_id')::uuid <> p_price_option_id) then
      raise exception using errcode = '23514', message = 'contract_renewal_price_variable_product_unavailable';
    end if;
  else
    if v_mixed is not null or p_price_option_id is null or p_fixed_price_ore_per_kwh is not null or p_monthly_fee_sek is not null then
      raise exception using errcode = '22023', message = 'contract_renewal_price_choice_invalid';
    end if;
    v_product := public.gridex_resolve_contract_renewal_area_product_v1(p_company_id, v_scope->>'price_area', v_effective,
      v_scope->>'customer_type', p_price_option_id);
    if v_product->>'kind' is distinct from 'found' or (v_product->>'option_id')::uuid <> p_price_option_id then
      raise exception using errcode = '23514', message = 'contract_renewal_price_area_product_unavailable';
    end if;
  end if;

  insert into public.contract_renewal_price_decisions (company_id, customer_id, contract_id, effective_on, price_area,
    choice_due_by, lock_on)
  values (p_company_id, (v_scope->>'customer_id')::uuid, p_contract_id, v_effective, v_scope->>'price_area',
    (v_scope->>'choice_due_by')::date, (v_scope->>'lock_on')::date)
  on conflict (company_id, contract_id, effective_on) do nothing;
  select * into strict v_before from public.contract_renewal_price_decisions
   where company_id = p_company_id and contract_id = p_contract_id and effective_on = v_effective for update;
  if v_before.status in ('locked', 'cancelled') then
    raise exception using errcode = '55000', message = 'contract_renewal_price_locked';
  end if;
  v_block := public.gridex_contract_renewal_price_notice_block_v2(p_company_id, p_contract_id, v_effective, p_today,
    case when p_choice = 'new_prices' then p_fixed_price_ore_per_kwh else (v_product->>'fixed_price_ore_per_kwh')::numeric end,
    case p_choice when 'new_prices' then p_monthly_fee_sek when 'variable_monthly' then (v_product->>'monthly_fee_sek')::numeric end,
    (v_product->>'spot_markup_ore_per_kwh')::numeric);
  if v_block is not null then
    raise exception using errcode = '55000', message = 'contract_renewal_price_' || v_block;
  end if;

  update public.contract_renewal_price_decisions
     set status = 'decided', choice = p_choice, decided_by = 'company',
         fixed_price_ore_per_kwh = case when p_choice = 'new_prices' then p_fixed_price_ore_per_kwh
                                        else (v_product->>'fixed_price_ore_per_kwh')::numeric end,
         monthly_fee_sek = case p_choice when 'new_prices' then p_monthly_fee_sek
                                         when 'variable_monthly' then (v_product->>'monthly_fee_sek')::numeric end,
         spot_markup_ore_per_kwh = (v_product->>'spot_markup_ore_per_kwh')::numeric, variable_terms = v_product->'terms',
         mixed_share_terms = v_mixed,
         price_option_id = case when p_choice <> 'new_prices' then (v_product->>'option_id')::uuid end,
         area_price_id = case when p_choice = 'area_product' then (v_product->>'area_price_id')::uuid end,
         product_name = v_product->>'product_name',
         price_change_reason = v_reason, blocked_reason = null, decided_at = statement_timestamp(), decided_by_user_id = p_actor_user_id,
         details = details || jsonb_build_object('option_reference', v_product->>'option_reference',
           'area_price_reference', v_product->>'area_price_reference'),
         updated_at = statement_timestamp()
   where id = v_before.id
  returning * into v_row;
  perform public.gridex_audit_contract_renewal_price_v1(v_row, 'contract_renewal_price.chosen', p_actor_user_id,
    jsonb_build_object('status', v_before.status, 'choice', v_before.choice, 'decided_by', v_before.decided_by,
      'fixed_price_ore_per_kwh', v_before.fixed_price_ore_per_kwh, 'monthly_fee_sek', v_before.monthly_fee_sek,
      'price_option_id', v_before.price_option_id, 'price_change_reason', v_before.price_change_reason),
    v_before.status);
  return to_jsonb(v_row);
end
$body$;

revoke all on function public.gridex_choose_contract_renewal_price_v2(uuid, uuid, uuid, date, text, numeric, numeric, uuid, date, text)
  from public, anon, authenticated;
grant execute on function public.gridex_choose_contract_renewal_price_v2(uuid, uuid, uuid, date, text, numeric, numeric, uuid, date, text)
  to service_role;
revoke all on function public.gridex_choose_contract_renewal_price_v1(uuid, uuid, uuid, date, text, numeric, numeric, uuid, date)
  from public, anon, authenticated, service_role;

create or replace function public.gridex_lock_contract_renewal_price_v1(
  p_company_id uuid, p_contract_id uuid, p_effective_on date, p_today date, p_blocking_task_id uuid,
  p_actor_user_id uuid default null)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
declare
  v_scope jsonb;
  v_before public.contract_renewal_price_decisions%rowtype;
  v_row public.contract_renewal_price_decisions%rowtype;
  v_contract public.customer_contracts%rowtype;
  v_original public.contract_price_snapshots%rowtype;
  v_product jsonb;
  v_block text;
  v_new_id uuid;
  v_price numeric;
  v_base jsonb;
  v_components jsonb;
  v_json jsonb;
  v_area text;
  v_default_reason text;
  v_mixed jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'contract_renewal_price_service_role_required';
  end if;
  if p_company_id is null or p_contract_id is null or p_effective_on is null or p_today is null then
    raise exception using errcode = '22023', message = 'contract_renewal_price_scope_required';
  end if;
  v_scope := public.gridex_contract_renewal_price_scope_v1(p_company_id, p_contract_id);
  if v_scope is null then
    raise exception using errcode = '23514', message = 'contract_renewal_price_contract_not_eligible';
  end if;
  if p_effective_on <> (v_scope->>'effective_on')::date then
    raise exception using errcode = '23514', message = 'contract_renewal_price_effective_date_mismatch';
  end if;
  v_area := v_scope->>'price_area';
  v_mixed := nullif(v_scope->'mixed_share_terms', 'null'::jsonb);
  v_default_reason := nullif(btrim(v_scope->>'default_price_change_reason'), '');
  insert into public.contract_renewal_price_decisions (company_id, customer_id, contract_id, effective_on, price_area,
    choice_due_by, lock_on)
  values (p_company_id, (v_scope->>'customer_id')::uuid, p_contract_id, p_effective_on, v_area,
    (v_scope->>'choice_due_by')::date, (v_scope->>'lock_on')::date)
  on conflict (company_id, contract_id, effective_on) do nothing;
  select * into strict v_before from public.contract_renewal_price_decisions
   where company_id = p_company_id and contract_id = p_contract_id and effective_on = p_effective_on for update;
  if v_before.status = 'locked' then
    return to_jsonb(v_before) || jsonb_build_object('unchanged', true);
  end if;
  if v_before.status = 'cancelled' then
    raise exception using errcode = '55000', message = 'contract_renewal_price_cancelled';
  end if;
  v_row := v_before;

  if v_row.choice is not null then
    -- A choice locks from the start of the notice window (staff may send the notice early).
    if p_today < p_effective_on - 90 then
      raise exception using errcode = '55000', message = 'contract_renewal_price_not_due';
    end if;
  else
    if p_today < (v_scope->>'lock_on')::date then
      raise exception using errcode = '55000', message = 'contract_renewal_price_not_due';
    end if;
  end if;

  -- The customer notice first: without it no price, chosen or default, may start to apply.
  v_block := public.gridex_contract_renewal_price_notice_block_v2(p_company_id, p_contract_id, p_effective_on, p_today,
    v_row.fixed_price_ore_per_kwh, v_row.monthly_fee_sek, v_row.spot_markup_ore_per_kwh);
  if v_block is null and v_row.choice is null then
    if v_area is null then
      v_block := 'price_area_unknown';
    elsif v_mixed is not null then
      -- The company's fixed-price product is never used for the fixed share of a mix.
      v_block := case when v_scope->>'default_kind' = 'fixed' then 'mixed_share_choice_required'
                      when (v_scope->>'variable_allowed')::boolean is not true then 'variable_not_in_contract'
                      when v_default_reason is null then 'price_change_reason_missing' end;
      if v_block is null then
        update public.contract_renewal_price_decisions
           set choice = 'variable_monthly', decided_by = 'default_settings', fixed_price_ore_per_kwh = null, monthly_fee_sek = null,
               spot_markup_ore_per_kwh = 0, mixed_share_terms = v_mixed, product_name = 'Mixpris',
               price_change_reason = v_default_reason, decided_at = statement_timestamp(), decided_by_user_id = null,
               updated_at = statement_timestamp()
         where id = v_row.id
        returning * into v_row;
      end if;
    elsif v_scope->>'default_kind' = 'variable_monthly' then
      -- F2: the company's default is the variable monthly price; only when the signed contract says so.
      v_product := public.gridex_resolve_contract_renewal_variable_product_v1(p_company_id, v_area, p_effective_on,
        v_scope->>'customer_type', (v_scope->>'preferred_variable_option_id')::uuid);
      v_block := case when (v_scope->>'variable_allowed')::boolean is not true then 'variable_not_in_contract'
                      when v_product->>'kind' = 'none' then 'no_default_variable_product'
                      when v_product->>'kind' = 'ambiguous' then 'variable_product_ambiguous'
                      when v_product->>'kind' is distinct from 'found' then 'variable_product_unsupported'
                      when v_default_reason is null then 'price_change_reason_missing' end;
      if v_block is null then
        update public.contract_renewal_price_decisions
           set choice = 'variable_monthly', decided_by = 'default_settings', fixed_price_ore_per_kwh = null,
               monthly_fee_sek = (v_product->>'monthly_fee_sek')::numeric,
               spot_markup_ore_per_kwh = (v_product->>'spot_markup_ore_per_kwh')::numeric, variable_terms = v_product->'terms',
               price_option_id = (v_product->>'option_id')::uuid, area_price_id = null, product_name = v_product->>'product_name',
               price_change_reason = v_default_reason, decided_at = statement_timestamp(), decided_by_user_id = null,
               details = details || jsonb_build_object('option_reference', v_product->>'option_reference'),
               updated_at = statement_timestamp()
         where id = v_row.id
        returning * into v_row;
      end if;
    else
      v_product := public.gridex_resolve_contract_renewal_area_product_v1(p_company_id, v_area, p_effective_on,
        v_scope->>'customer_type', (v_scope->>'preferred_option_id')::uuid);
      if v_product->>'kind' = 'found' and v_default_reason is null then
        -- The customer must be told why the price changes (9 kap. 18 b §); no reason is made up.
        v_block := 'price_change_reason_missing';
      elsif v_product->>'kind' = 'found' then
        update public.contract_renewal_price_decisions
           set choice = 'area_product', decided_by = v_product->>'source',
               fixed_price_ore_per_kwh = (v_product->>'fixed_price_ore_per_kwh')::numeric, monthly_fee_sek = null,
               price_option_id = (v_product->>'option_id')::uuid, area_price_id = (v_product->>'area_price_id')::uuid,
               product_name = v_product->>'product_name', price_change_reason = v_default_reason, decided_at = statement_timestamp(), decided_by_user_id = null,
               details = details || jsonb_build_object('option_reference', v_product->>'option_reference',
                 'area_price_reference', v_product->>'area_price_reference'),
               updated_at = statement_timestamp()
         where id = v_row.id
        returning * into v_row;
      elsif v_product->>'kind' = 'ambiguous' then
        v_block := 'area_product_ambiguous';
      else
        v_block := 'no_default_price';
      end if;
    end if;
  end if;

  if v_block is null and v_row.price_change_reason is null then
    if v_row.decided_by in ('default_settings', 'default_area_product') and v_default_reason is not null then
      update public.contract_renewal_price_decisions
         set price_change_reason = v_default_reason, updated_at = statement_timestamp()
       where id = v_row.id
      returning * into v_row;
    else
      v_block := 'price_change_reason_missing';
    end if;
  end if;

  -- A mix is locked with the shares, markup and fee the choice was made on; a contract that is no longer the same is not.
  if v_block is null and v_row.mixed_share_terms is distinct from v_mixed then
    v_block := 'price_version_after_effective_date_exists';
  end if;

  -- A variable choice made while the signed text allowed it is checked again before it applies.
  if v_block is null and v_row.choice = 'variable_monthly' and (v_scope->>'variable_allowed')::boolean is not true then
    v_block := 'variable_not_in_contract';
  end if;

  if v_block is null then
    -- Never change an invoiced period: no exported or locked underlay and no invoice of the
    -- contract may cover a day on or after the effective date (underlay ends are exclusive).
    if exists (select 1 from public.billing_underlays u
                where u.company_id = p_company_id and u.contract_id = p_contract_id
                  and u.billing_period_end > p_effective_on
                  and (u.invoice_export_locked_at is not null or u.exported_at is not null or u.invoice_export_run_id is not null))
       or exists (select 1 from public.customer_invoices i
                   where i.company_id = p_company_id
                     and (i.contract_id = p_contract_id or i.customer_contract_id = p_contract_id
                          or i.billing_underlay_id in (select u.id from public.billing_underlays u
                                                        where u.company_id = p_company_id and u.contract_id = p_contract_id))
                     and coalesce(i.period_end, i.period_start) >= p_effective_on
                     and coalesce(i.status, '') not in ('cancelled', 'void', 'voided', 'deleted', 'rejected')) then
      v_block := 'invoiced_after_effective_date';
    elsif exists (select 1 from public.contract_price_snapshots s
                   where s.company_id = p_company_id and s.contract_id = p_contract_id
                     and (s.valid_from >= p_effective_on or s.source = 'contract_old_price_continued_v1')) then
      v_block := 'price_version_after_effective_date_exists';
    end if;
  end if;

  if v_block is not null then
    update public.contract_renewal_price_decisions
       set status = 'blocked', blocked_reason = v_block, blocking_task_id = coalesce(p_blocking_task_id, blocking_task_id),
           updated_at = statement_timestamp()
     where id = v_row.id
    returning * into v_row;
    if v_before.status is distinct from 'blocked' or v_before.blocked_reason is distinct from v_block then
      perform public.gridex_audit_contract_renewal_price_v1(v_row, 'contract_renewal_price.blocked', p_actor_user_id,
        jsonb_build_object('status', v_before.status, 'blocked_reason', v_before.blocked_reason), v_before.status);
    end if;
    return to_jsonb(v_row) || jsonb_build_object('unchanged', false);
  end if;

  -- The successor price version. Copies the bound version's VAT, direction and channel facts.
  select * into v_contract from public.customer_contracts c where c.company_id = p_company_id and c.id = p_contract_id for update;
  select * into v_original from public.contract_price_snapshots s
   where s.company_id = p_company_id and s.contract_id = p_contract_id and s.valid_from < p_effective_on
   order by (s.id = v_contract.contract_price_snapshot_id) desc, s.valid_from desc, s.created_at desc
   limit 1;
  v_price := v_row.fixed_price_ore_per_kwh;
  v_base := jsonb_build_array(jsonb_build_object('source_type', 'fixed', 'label', 'Fast pris', 'weight_percent', 100,
    'fixed_price_sek_per_kwh', round(v_price / 100, 6), 'price_area', v_area));
  v_components := case when v_row.monthly_fee_sek is not null and v_row.monthly_fee_sek > 0 then
      jsonb_build_array(jsonb_build_object('name', 'Månadsavgift', 'component_code', 'monthly_fee',
        'component_type', 'fixed_monthly_fee', 'calculation_type', 'fixed_monthly', 'unit', 'sek_month',
        'status', 'active', 'amount', v_row.monthly_fee_sek, 'metadata', jsonb_build_object('lifecycle', 'per_month')))
    else
      jsonb_build_array(jsonb_build_object('name', 'Fakturaavgift', 'component_code', 'invoice_fee',
        'component_type', 'invoice_fee', 'calculation_type', 'per_invoice', 'unit', 'sek_invoice',
        'status', 'active', 'amount', 0, 'metadata', jsonb_build_object('lifecycle', 'per_invoice')))
    end;
  if v_mixed is not null then
    v_base := jsonb_build_array(
      jsonb_build_object('source_type', 'spot', 'label', 'Rörlig andel', 'weight_percent', v_mixed->'spot_weight_percent', 'price_area', v_area),
      case when v_row.choice = 'variable_monthly'
           then jsonb_build_object('source_type', 'spot', 'label', 'Tidigare fast andel, rörligt månadspris',
                  'weight_percent', v_mixed->'fixed_weight_percent', 'price_area', v_area)
           else jsonb_build_object('source_type', 'fixed', 'label', 'Fast andel', 'weight_percent', v_mixed->'fixed_weight_percent',
                  'fixed_price_sek_per_kwh', round(v_price / 100, 6), 'price_area', v_area) end);
    v_components := v_mixed->'price_components';
  elsif v_row.choice = 'variable_monthly' then
    v_base := v_row.variable_terms->'base_components';
    v_components := v_row.variable_terms->'price_components';
    if jsonb_array_length(v_components) = 0 then
      -- Never an empty list: the insert trigger would copy the old contract's fees into it.
      v_components := jsonb_build_array(jsonb_build_object('name', 'Fakturaavgift', 'component_code', 'invoice_fee',
        'component_type', 'invoice_fee', 'calculation_type', 'per_invoice', 'unit', 'sek_invoice',
        'status', 'active', 'amount', 0, 'metadata', jsonb_build_object('lifecycle', 'per_invoice')));
    end if;
  end if;
  v_json := jsonb_strip_nulls(jsonb_build_object(
    'snapshot_schema', 'gridex_contract_renewal_price_v1',
    'source', 'contract_renewal_price_v1',
    'pricing_model', case when v_mixed is not null then 'mixed' when v_row.choice = 'variable_monthly' then 'spot' else 'fixed' end,
    'contract_type', case when v_mixed is not null then 'mixed' when v_row.choice = 'variable_monthly' then 'variable_monthly' else 'fixed' end,
    'price_area', v_area,
    'fixed_price_ore_per_kwh', v_price,
    -- A mix keeps its markup in price_components_snapshot.
    'spot_markup_ore_per_kwh', case when v_mixed is null then v_row.spot_markup_ore_per_kwh end,
    -- Not price_plan_version_id: that key is the signed contract's own version (insert trigger).
    'renewal_price_plan_version_id', v_row.variable_terms->>'price_plan_version_id',
    'monthly_fee_sek', v_row.monthly_fee_sek,
    'vat_rate', coalesce(v_original.snapshot_json->'vat_rate', to_jsonb(v_contract.vat_rate), to_jsonb(0.25)),
    'energy_direction', coalesce(v_original.snapshot_json->>'energy_direction', v_contract.energy_direction, 'consumption'),
    'interval_resolution', case when v_mixed is not null or v_row.choice = 'variable_monthly' then 'monthly' else v_original.snapshot_json->>'interval_resolution' end,
    'invoice_delivery_method', coalesce(v_original.invoice_delivery_method, v_original.snapshot_json->>'invoice_delivery_method'),
    'renewal_decision_id', v_row.id,
    'renewal_choice', v_row.choice,
    'renewal_decided_by', v_row.decided_by,
    'effective_on', p_effective_on,
    'previous_price_snapshot_id', v_original.id,
    'price_option_id', v_row.price_option_id,
    'area_price_id', v_row.area_price_id,
    'price_option_reference', v_row.details->>'option_reference',
    'area_price_reference', v_row.details->>'area_price_reference',
    'product_name', v_row.product_name,
    'base_price_components_snapshot', v_base,
    'price_components_snapshot', v_components));
  v_new_id := gen_random_uuid();
  update public.contract_renewal_price_decisions
     set successor_snapshot_id = v_new_id, locking_txid = txid_current(), status = 'decided', blocked_reason = null,
         updated_at = statement_timestamp()
   where id = v_row.id;
  insert into public.contract_price_snapshots (id, company_id, contract_id, customer_id, pricing_model,
    base_price_components_snapshot, price_components_snapshot, snapshot_json, valid_from, valid_to, source,
    contract_number, customer_number, snapshot_schema_version)
  values (v_new_id, p_company_id, p_contract_id, v_row.customer_id, v_json->>'pricing_model', v_base, v_components, v_json,
    p_effective_on, null, 'contract_renewal_price_v1', coalesce(v_original.contract_number, v_contract.contract_number),
    coalesce(v_original.customer_number, v_contract.customer_number), 'gridex_contract_renewal_price_v1');
  update public.contract_renewal_price_decisions
     set status = 'locked', locked_at = statement_timestamp(), locked_on = p_today, updated_at = statement_timestamp()
   where id = v_row.id
  returning * into v_row;

  perform public.gridex_audit_contract_renewal_price_v1(v_row, 'contract_renewal_price.locked', p_actor_user_id,
    jsonb_build_object('status', v_before.status, 'choice', v_before.choice, 'decided_by', v_before.decided_by), v_before.status);
  insert into public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action,
    old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id, previous_status, new_status)
  values (p_company_id, p_actor_user_id, case when p_actor_user_id is null then 'system' else 'user' end,
    case when p_actor_user_id is null then 'contract_renewal_prices' end, 'customer_contract', p_contract_id::text,
    'customer_contract.renewal_price_applied',
    jsonb_build_object('price_snapshot_id', v_original.id,
      'fixed_price_ore_per_kwh', coalesce(v_original.snapshot_json->'fixed_price_ore_per_kwh', to_jsonb(v_contract.fixed_price_ore_per_kwh))),
    jsonb_build_object('price_snapshot_id', v_new_id, 'fixed_price_ore_per_kwh', v_price, 'monthly_fee_sek', v_row.monthly_fee_sek,
      'spot_markup_ore_per_kwh', v_row.spot_markup_ore_per_kwh, 'effective_on', p_effective_on, 'choice', v_row.choice, 'decided_by', v_row.decided_by),
    jsonb_build_object('renewal_price_decision_id', v_row.id, 'legal_note',
      'Price after the binding end, stated in the 12 kap. 11 § notice before it takes effect.'),
    gen_random_uuid()::text, 'customer-contract:' || p_contract_id::text, 'customer_contract', p_contract_id::text, null, null);
  return to_jsonb(v_row) || jsonb_build_object('unchanged', false);
end
$body$;

-- Only the lock function writes a renewal successor, and only the continuation function below writes
-- the version that keeps the old price.
create or replace function public.gridex_contract_renewal_price_snapshot_origin_v1()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $body$
begin
  if new.source in ('contract_renewal_price_v1', 'contract_old_price_continued_v1') and (
    auth.role() is distinct from 'service_role' or new.valid_to is not null
    or not exists (
      select 1 from public.contract_renewal_price_decisions d
       where d.company_id = new.company_id and d.contract_id = new.contract_id
         and d.customer_id = new.customer_id and d.locking_txid = txid_current()
         and new.snapshot_json->>'renewal_decision_id' = d.id::text
         and case when new.source = 'contract_renewal_price_v1' then
               d.successor_snapshot_id = new.id and d.effective_on = new.valid_from and d.status = 'decided'
               and case when d.mixed_share_terms is not null then new.pricing_model = 'mixed'
                          and (new.snapshot_json->>'fixed_price_ore_per_kwh')::numeric is not distinct from d.fixed_price_ore_per_kwh
                        when d.choice = 'variable_monthly' then new.pricing_model = 'spot'
                          and new.snapshot_json->>'contract_type' = 'variable_monthly'
                          and (new.snapshot_json->>'spot_markup_ore_per_kwh')::numeric = d.spot_markup_ore_per_kwh
                        else new.pricing_model = 'fixed'
                          and (new.snapshot_json->>'fixed_price_ore_per_kwh')::numeric = d.fixed_price_ore_per_kwh end
             else d.continued_snapshot_id = new.id
               and new.valid_from = d.effective_on - case when d.successor_snapshot_id is null then 0 else 1 end
               and (new.snapshot_json->>'effective_on')::date = d.effective_on
               and new.pricing_model = case when d.mixed_share_terms is null then 'fixed' else 'mixed' end end)) then
    raise exception using errcode = '42501', message = 'contract_renewal_price_snapshot_origin_required';
  end if;
  return new;
end
$body$;

-- Avtal vars bindningstid har löpt ut utan att kunden fick besked om ett nytt pris i tid.
create function public.gridex_list_contract_old_price_work_v1(p_today date, p_limit integer)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
  select coalesce(jsonb_agg(to_jsonb(d) order by d.effective_on, d.contract_id), '[]'::jsonb) from (
    select c.company_id, c.id as contract_id, (sc.scope->>'effective_on')::date as effective_on
      from public.customer_contracts c
      cross join lateral (select public.gridex_contract_renewal_price_scope_v1(c.company_id, c.id) as scope) sc
      left join public.contract_renewal_price_decisions dc
        on dc.company_id = c.company_id and dc.contract_id = c.id and dc.effective_on = (sc.scope->>'effective_on')::date
     where c.contract_type in ('fixed', 'mixed') and c.ends_at is null and sc.scope is not null
       and p_today between (sc.scope->>'effective_on')::date and (sc.scope->>'effective_on')::date + 365
       and public.gridex_contract_old_price_continues_v1(c.company_id, c.id)
       and dc.continued_snapshot_id is null and dc.status is distinct from 'cancelled'
       and (public.gridex_contract_renewal_price_notice_v2(c.company_id, c.id, (sc.scope->>'effective_on')::date,
              dc.fixed_price_ore_per_kwh, dc.monthly_fee_sek, dc.spot_markup_ore_per_kwh)->>'notice_stated')::boolean is not true
       and not exists (select 1 from public.contract_price_snapshots s
                        where s.company_id = c.company_id and s.contract_id = c.id
                          and s.valid_from >= (sc.scope->>'effective_on')::date and s.id is distinct from dc.successor_snapshot_id)
     order by (sc.scope->>'effective_on')::date, c.id
     limit greatest(1, least(coalesce(p_limit, 200), 1000))) d
$body$;

-- Det gamla priset fortsätter från bindningstidens slut när kunden inte fick besked om ett nytt pris
-- i tid (F2). Körs tidigast den dag bindningstiden har löpt ut. Skriver aldrig om en fakturerad period, och en
-- gång skriven gäller den: ett brev som registreras i efterhand höjer inte priset bakåt i tiden.
create function public.gridex_continue_contract_old_price_v1(p_company_id uuid, p_contract_id uuid, p_effective_on date, p_today date)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
declare
  v_scope jsonb;
  v_before public.contract_renewal_price_decisions%rowtype;
  v_row public.contract_renewal_price_decisions%rowtype;
  v_contract public.customer_contracts%rowtype;
  v_original public.contract_price_snapshots%rowtype;
  v_price numeric;
  v_components jsonb;
  v_base jsonb;
  v_id uuid := gen_random_uuid();
  v_mixed jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'contract_renewal_price_service_role_required';
  end if;
  if p_company_id is null or p_contract_id is null or p_effective_on is null or p_today is null then
    raise exception using errcode = '22023', message = 'contract_renewal_price_scope_required';
  end if;
  v_scope := public.gridex_contract_renewal_price_scope_v1(p_company_id, p_contract_id);
  if v_scope is null then
    raise exception using errcode = '23514', message = 'contract_renewal_price_contract_not_eligible';
  end if;
  if p_effective_on <> (v_scope->>'effective_on')::date then
    raise exception using errcode = '23514', message = 'contract_renewal_price_effective_date_mismatch';
  end if;
  if not public.gridex_contract_old_price_continues_v1(p_company_id, p_contract_id) then
    raise exception using errcode = '23514', message = 'contract_old_price_not_in_contract';
  end if;
  if p_today < p_effective_on then
    raise exception using errcode = '55000', message = 'contract_renewal_price_not_due';
  end if;
  insert into public.contract_renewal_price_decisions (company_id, customer_id, contract_id, effective_on, price_area,
    choice_due_by, lock_on, status, blocked_reason)
  values (p_company_id, (v_scope->>'customer_id')::uuid, p_contract_id, p_effective_on, v_scope->>'price_area',
    (v_scope->>'choice_due_by')::date, (v_scope->>'lock_on')::date, 'blocked', 'notice_deadline_passed')
  on conflict (company_id, contract_id, effective_on) do nothing;
  select * into strict v_before from public.contract_renewal_price_decisions
   where company_id = p_company_id and contract_id = p_contract_id and effective_on = p_effective_on for update;
  if v_before.continued_snapshot_id is not null then
    return to_jsonb(v_before) || jsonb_build_object('unchanged', true);
  end if;
  if (public.gridex_contract_renewal_price_notice_v2(p_company_id, p_contract_id, p_effective_on, v_before.fixed_price_ore_per_kwh,
        v_before.monthly_fee_sek, v_before.spot_markup_ore_per_kwh)->>'notice_stated')::boolean then
    raise exception using errcode = '55000', message = 'contract_old_price_customer_notified';
  end if;
  if exists (select 1 from public.billing_underlays u
              where u.company_id = p_company_id and u.contract_id = p_contract_id and u.billing_period_end > p_effective_on
                and (u.invoice_export_locked_at is not null or u.exported_at is not null or u.invoice_export_run_id is not null))
     or exists (select 1 from public.customer_invoices i
                 where i.company_id = p_company_id
                   and (i.contract_id = p_contract_id or i.customer_contract_id = p_contract_id
                        or i.billing_underlay_id in (select u.id from public.billing_underlays u
                                                      where u.company_id = p_company_id and u.contract_id = p_contract_id))
                   and coalesce(i.period_end, i.period_start) >= p_effective_on
                   and coalesce(i.status, '') not in ('cancelled', 'void', 'voided', 'deleted', 'rejected')) then
    raise exception using errcode = '55000', message = 'contract_old_price_already_invoiced';
  end if;
  if exists (select 1 from public.contract_price_snapshots s
              where s.company_id = p_company_id and s.contract_id = p_contract_id and s.valid_from >= p_effective_on
                and s.id is distinct from v_before.successor_snapshot_id) then
    raise exception using errcode = '55000', message = 'contract_old_price_later_version_exists';
  end if;

  select * into v_contract from public.customer_contracts c where c.company_id = p_company_id and c.id = p_contract_id for update;
  select * into v_original from public.contract_price_snapshots s
   where s.company_id = p_company_id and s.contract_id = p_contract_id and s.valid_from < p_effective_on
   order by (s.id = v_contract.contract_price_snapshot_id) desc, s.valid_from desc, s.created_at desc
   limit 1;
  v_base := case when jsonb_array_length(coalesce(v_original.base_price_components_snapshot, '[]'::jsonb)) > 0
                 then v_original.base_price_components_snapshot else v_original.snapshot_json->'base_price_components_snapshot' end;
  v_components := case when jsonb_array_length(coalesce(v_original.price_components_snapshot, '[]'::jsonb)) > 0
                       then v_original.price_components_snapshot else v_original.snapshot_json->'price_components_snapshot' end;
  -- One-off fees belong to the signing and are not charged again.
  if jsonb_typeof(v_components) = 'array' then
    select coalesce(jsonb_agg(c order by ord), '[]'::jsonb) into v_components
      from jsonb_array_elements(v_components) with ordinality x(c, ord)
     where coalesce(c->>'unit', '') not in ('sek_once', 'sek_contract', 'sek_event') and coalesce(c->>'calculation_type', '') <> 'fixed_once';
  end if;
  v_mixed := nullif(v_scope->'mixed_share_terms', 'null'::jsonb);
  -- The price the customer has today, from the price version itself; the contract's column only without one.
  v_price := coalesce(
    (select case when count(*) = 1 then max((b->>'fixed_price_sek_per_kwh')::numeric) * 100 end
       from jsonb_array_elements(case when jsonb_typeof(v_base) = 'array' then v_base else '[]'::jsonb end) b
      where b->>'source_type' in ('fixed', 'manual') and jsonb_typeof(b->'fixed_price_sek_per_kwh') = 'number'
        and (b->>'price_area' is null or b->>'price_area' = v_scope->>'price_area')),
    case when jsonb_typeof(v_original.snapshot_json->'fixed_price_ore_per_kwh') = 'number'
         then (v_original.snapshot_json->>'fixed_price_ore_per_kwh')::numeric end,
    case when v_mixed is null then v_contract.fixed_price_ore_per_kwh end);
  if v_original.id is null or v_price is null or v_price <= 0 or v_scope->>'price_area' is null then
    raise exception using errcode = '55000', message = 'contract_old_price_unknown';
  end if;
  if jsonb_typeof(v_components) is distinct from 'array' or jsonb_array_length(v_components) = 0 then
    v_components := case when coalesce((v_original.snapshot_json->>'monthly_fee_sek')::numeric, v_contract.monthly_fee_sek, 0) > 0 then
        jsonb_build_array(jsonb_build_object('name', 'Månadsavgift', 'component_code', 'monthly_fee',
          'component_type', 'fixed_monthly_fee', 'calculation_type', 'fixed_monthly', 'unit', 'sek_month', 'status', 'active',
          'amount', coalesce((v_original.snapshot_json->>'monthly_fee_sek')::numeric, v_contract.monthly_fee_sek),
          'metadata', jsonb_build_object('lifecycle', 'per_month')))
      else jsonb_build_array(jsonb_build_object('name', 'Fakturaavgift', 'component_code', 'invoice_fee',
          'component_type', 'invoice_fee', 'calculation_type', 'per_invoice', 'unit', 'sek_invoice', 'status', 'active',
          'amount', 0, 'metadata', jsonb_build_object('lifecycle', 'per_invoice'))) end;
  end if;
  v_base := jsonb_build_array(jsonb_build_object('source_type', 'fixed', 'label', 'Fast pris', 'weight_percent', 100,
    'fixed_price_sek_per_kwh', v_price / 100, 'price_area', v_scope->>'price_area'));
  if v_mixed is not null then
    v_components := v_mixed->'price_components';
    v_base := jsonb_build_array(
      jsonb_build_object('source_type', 'spot', 'label', 'Rörlig andel', 'weight_percent', v_mixed->'spot_weight_percent',
        'price_area', v_scope->>'price_area'),
      jsonb_build_object('source_type', 'fixed', 'label', 'Fast andel', 'weight_percent', v_mixed->'fixed_weight_percent',
        'fixed_price_sek_per_kwh', v_price / 100, 'price_area', v_scope->>'price_area'));
  end if;

  update public.contract_renewal_price_decisions
     set continued_snapshot_id = v_id, mixed_share_terms = coalesce(mixed_share_terms, v_mixed), locking_txid = txid_current(), updated_at = statement_timestamp()
   where id = v_before.id
  returning * into v_row;
  insert into public.contract_price_snapshots (id, company_id, contract_id, customer_id, pricing_model,
    base_price_components_snapshot, price_components_snapshot, snapshot_json, valid_from, valid_to, source,
    contract_number, customer_number, snapshot_schema_version)
  values (v_id, p_company_id, p_contract_id, v_row.customer_id, case when v_mixed is null then 'fixed' else 'mixed' end, v_base, v_components,
    jsonb_strip_nulls(jsonb_build_object('snapshot_schema', 'gridex_contract_renewal_price_v1',
      'source', 'contract_old_price_continued_v1',
      'pricing_model', case when v_mixed is null then 'fixed' else 'mixed' end, 'contract_type', case when v_mixed is null then 'fixed' else 'mixed' end,
      'price_area', v_scope->>'price_area', 'fixed_price_ore_per_kwh', v_price,
      'vat_rate', coalesce(v_original.snapshot_json->'vat_rate', to_jsonb(v_contract.vat_rate), to_jsonb(0.25)),
      'energy_direction', coalesce(v_original.snapshot_json->>'energy_direction', v_contract.energy_direction, 'consumption'),
      'interval_resolution', case when v_mixed is null then v_original.snapshot_json->>'interval_resolution' else 'monthly' end,
      'invoice_delivery_method', coalesce(v_original.invoice_delivery_method, v_original.snapshot_json->>'invoice_delivery_method'),
      'renewal_decision_id', v_row.id, 'effective_on', p_effective_on, 'previous_price_snapshot_id', v_original.id,
      'base_price_components_snapshot', v_base, 'price_components_snapshot', v_components)),
    p_effective_on - case when v_before.successor_snapshot_id is null then 0 else 1 end, null, 'contract_old_price_continued_v1', coalesce(v_original.contract_number, v_contract.contract_number),
    coalesce(v_original.customer_number, v_contract.customer_number), 'gridex_contract_renewal_price_v1');
  perform public.gridex_audit_contract_renewal_price_v1(v_row, 'contract_renewal_price.old_price_continued', null,
    jsonb_build_object('price_snapshot_id', v_original.id, 'successor_snapshot_id', v_before.successor_snapshot_id), v_before.status);
  return to_jsonb(v_row) || jsonb_build_object('unchanged', false, 'fixed_price_ore_per_kwh_continued', v_price);
end
$body$;
revoke all on function public.gridex_list_contract_old_price_work_v1(date, integer) from public, anon, authenticated;
grant execute on function public.gridex_list_contract_old_price_work_v1(date, integer) to service_role;
revoke all on function public.gridex_continue_contract_old_price_v1(uuid, uuid, date, date) from public, anon, authenticated;
grant execute on function public.gridex_continue_contract_old_price_v1(uuid, uuid, date, date) to service_role;

create or replace function public.gridex_list_due_contract_renewal_notices_v1(
  p_today date, p_limit integer, p_company_id uuid default null, p_contract_id uuid default null,
  p_include_early boolean default false)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
  with settings as (
    select co.id as company_id,
           coalesce(s.reminder_enabled, true) as reminder_enabled,
           coalesce(s.reminder_days_before_end, 30) as reminder_days,
           coalesce(s.notice_lead_days, 75) as lead_days,
           s.follow_on_product_name, s.follow_on_price_reference, s.follow_on_description, s.follow_on_notice_months
      from public.companies co
      left join public.company_contract_renewal_settings s on s.company_id = co.id
     where p_company_id is null or co.id = p_company_id
  ), base as (
    select c.*,
           case when c.ends_at is not null then 'fixed_term'
                when coalesce(c.binding_months, 0) > 0 and not public.gridex_contract_runs_on_after_binding_v1(c) then 'fixed_term'
                else 'renewing' end as source,
           case when c.ends_at is null then public.gridex_contract_binding_ends_on_v1(c)
                else (c.ends_at::timestamptz at time zone 'Europe/Stockholm')::date end as term_end_on
      from public.customer_contracts c
     where c.company_id is not null and c.customer_id is not null
       and c.status in ('signed', 'active') and c.termination_notice_date is null
       and (p_company_id is null or c.company_id = p_company_id)
       and (p_contract_id is null or c.id = p_contract_id)
       and ((c.ends_at is null and coalesce(c.binding_months, 0) > 0 and (c.auto_renew_enabled or c.contract_type in ('fixed', 'mixed'))) or c.ends_at is not null)
  ), candidates as (
    select b.*, s.reminder_enabled, s.reminder_days, s.lead_days, s.follow_on_product_name,
           s.follow_on_price_reference, s.follow_on_description, s.follow_on_notice_months,
           k.kind, k.window_from, k.due_by, k.scheduled_on
      from base b
      join settings s on s.company_id = b.company_id
      cross join lateral (values
        ('binding_end_notice'::text, b.term_end_on - 90,
          public.gridex_contract_renewal_notice_last_day_v1(b.term_end_on), b.term_end_on - s.lead_days),
        ('renewal_confirmation'::text, b.term_end_on, b.term_end_on + 30, b.term_end_on),
        ('term_end_reminder'::text, b.term_end_on - s.reminder_days, b.term_end_on - 1, b.term_end_on - s.reminder_days)
      ) as k(kind, window_from, due_by, scheduled_on)
     where b.term_end_on is not null
       and p_today between k.window_from and k.due_by
       and (k.kind = 'term_end_reminder' or b.source = 'renewing')
       and (k.kind <> 'term_end_reminder' or s.reminder_enabled)
       and (k.kind <> 'binding_end_notice' or p_include_early or p_today >= k.scheduled_on)
  )
  select coalesce(jsonb_agg(to_jsonb(d) order by d.due_by, d.contract_id, d.kind), '[]'::jsonb) from (
    select x.company_id, x.customer_id, x.id as contract_id, x.kind, x.source, x.term_end_on, x.window_from,
           x.due_by, x.scheduled_on, n.id as notice_id, n.status as notice_status, n.operator_task_id,
           cu.customer_type, coalesce(nullif(btrim(cu.full_name), ''), nullif(btrim(cu.company_name), '')) as customer_name,
           cu.email as customer_email, cu.invoice_email as customer_invoice_email,
           x.invoice_email as contract_invoice_email,
           x.contract_name, x.contract_number, x.customer_contract_reference, x.contract_type,
           x.binding_months, case when x.auto_renew_enabled then x.auto_renew_term_months end as auto_renew_term_months, x.notice_days, x.notice_months, x.break_fee_sek,
           x.fixed_price_ore_per_kwh, x.spot_markup_ore_per_kwh, x.markup_ore_per_kwh, x.monthly_fee_sek, x.vat_rate,
           coalesce(x.actual_start_date, (x.starts_at::timestamptz at time zone 'Europe/Stockholm')::date) as supply_start_on,
           x.actual_start_date is not null as supply_started,
           x.price_snapshot as contract_price_snapshot,
           ps.id as price_snapshot_id, ps.pricing_model as price_snapshot_pricing_model,
           ps.invoice_delivery_method as price_snapshot_invoice_delivery_method, ps.snapshot_json as price_snapshot_json,
           x.reminder_days, x.lead_days, x.follow_on_product_name, x.follow_on_price_reference, x.follow_on_description,
           x.follow_on_notice_months
      from candidates x
      join public.customers cu on cu.id = x.customer_id and cu.company_id = x.company_id
      left join public.contract_price_snapshots ps
        on ps.id = x.contract_price_snapshot_id and ps.company_id = x.company_id and ps.contract_id = x.id
      left join public.contract_renewal_notices n
        on n.company_id = x.company_id and n.contract_id = x.id and n.kind = x.kind and n.term_end_on = x.term_end_on
     where n.id is null
        or n.status in ('scheduled', 'held_unverified_sender', 'failed', 'manual_review_required')
        or (p_include_early and n.status = 'manual_post_required')
     order by x.due_by, x.id, x.kind
     limit greatest(1, least(coalesce(p_limit, 100), 500))) d
$body$;

create or replace function public.gridex_get_contract_notice_source_v1(p_company_id uuid, p_contract_id uuid)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
  with settings as (
    select coalesce(s.reminder_enabled, true) as reminder_enabled,
           coalesce(s.reminder_days_before_end, 30) as reminder_days,
           coalesce(s.notice_lead_days, 75) as lead_days,
           s.follow_on_product_name, s.follow_on_price_reference, s.follow_on_description, s.follow_on_notice_months
      from public.companies co
      left join public.company_contract_renewal_settings s on s.company_id = co.id
     where co.id = p_company_id
  ), base as (
    select c.*,
           case when c.ends_at is not null then 'fixed_term'
                when coalesce(c.binding_months, 0) > 0 and not public.gridex_contract_runs_on_after_binding_v1(c) then 'fixed_term'
                else 'renewing' end as source,
           case when c.ends_at is null then public.gridex_contract_binding_ends_on_v1(c)
                else (c.ends_at::timestamptz at time zone 'Europe/Stockholm')::date end as term_end_on
      from public.customer_contracts c
     where c.company_id = p_company_id and c.id = p_contract_id and c.customer_id is not null
  )
  select to_jsonb(d) from (
    select x.company_id, x.customer_id, x.id as contract_id, x.source, x.term_end_on, x.status,
           x.auto_renew_enabled, (x.termination_notice_date::timestamptz at time zone 'Europe/Stockholm')::date as termination_notice_date,
           cu.customer_type, coalesce(nullif(btrim(cu.full_name), ''), nullif(btrim(cu.company_name), '')) as customer_name,
           cu.email as customer_email, cu.invoice_email as customer_invoice_email,
           x.invoice_email as contract_invoice_email,
           x.contract_name, x.contract_number, x.customer_contract_reference, x.contract_type,
           x.binding_months, case when x.auto_renew_enabled then x.auto_renew_term_months end as auto_renew_term_months, x.notice_days, x.notice_months, x.break_fee_sek,
           x.fixed_price_ore_per_kwh, x.spot_markup_ore_per_kwh, x.markup_ore_per_kwh, x.monthly_fee_sek, x.vat_rate,
           coalesce(x.actual_start_date, (x.starts_at::timestamptz at time zone 'Europe/Stockholm')::date) as supply_start_on,
           x.actual_start_date is not null as supply_started,
           x.price_snapshot as contract_price_snapshot,
           ps.id as price_snapshot_id, ps.pricing_model as price_snapshot_pricing_model,
           ps.invoice_delivery_method as price_snapshot_invoice_delivery_method, ps.snapshot_json as price_snapshot_json,
           st.reminder_days, st.lead_days, st.follow_on_product_name, st.follow_on_price_reference, st.follow_on_description,
           st.follow_on_notice_months,
           coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'status', n.status, 'channel', n.channel,
                       'due_by', n.due_by, 'sent_at', n.sent_at, 'operator_task_id', n.operator_task_id,
                       'communication_log_id', n.communication_log_id, 'details', n.details) order by n.kind)
                       from public.contract_renewal_notices n
                      where n.company_id = x.company_id and n.contract_id = x.id and n.term_end_on = x.term_end_on), '[]'::jsonb) as notices,
           coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'occurred_on', r.occurred_on, 'due_by', r.due_by,
                       'channel', r.details->>'channel', 'contract_ends_on', r.details->>'contractEndsOn',
                       'notice_reference', r.details->>'noticeReference', 'closed_at', r.closed_at) order by r.occurred_on, r.id)
                       from public.customer_legal_records r
                      where r.company_id = x.company_id and r.contract_id = x.id and r.kind = 'contract_end_notice'), '[]'::jsonb)
             as end_notice_records
      from base x
      cross join settings st
      join public.customers cu on cu.id = x.customer_id and cu.company_id = x.company_id
      left join public.contract_price_snapshots ps
        on ps.id = x.contract_price_snapshot_id and ps.company_id = x.company_id and ps.contract_id = x.id) d
$body$;

-- Standardvalet: fast pris eller rörligt månadspris, produkt och ägarens skäl. Kontrollerna (ägare, bolag, produkt, dagar) och revisionen av
-- produkt och dagar är de i gridex_update_contract_renewal_price_settings_v1.
create function public.gridex_update_contract_renewal_price_settings_v2(
  p_company_id uuid, p_actor_user_id uuid, p_default_kind text, p_price_option_id uuid, p_variable_option_id uuid,
  p_choice_lead_days integer, p_price_change_reason text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
declare
  v_reason text := nullif(btrim(coalesce(p_price_change_reason, '')), '');
  v_before public.company_contract_renewal_settings%rowtype;
  v_after public.company_contract_renewal_settings%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'contract_renewal_settings_service_role_required';
  end if;
  if v_reason is not null and char_length(v_reason) not between 10 and 500 then
    raise exception using errcode = '22023', message = 'contract_renewal_settings_reason_invalid';
  end if;
  if p_default_kind is null or p_default_kind not in ('fixed', 'variable_monthly') then
    raise exception using errcode = '22023', message = 'contract_renewal_settings_default_kind_invalid';
  end if;
  perform public.gridex_update_contract_renewal_price_settings_v1(p_company_id, p_actor_user_id, p_price_option_id, p_choice_lead_days);
  -- Bara en aktiv, publicerad produkt med rörligt månadspris i bolaget; aldrig tim- eller kvartspris.
  if p_variable_option_id is not null and not exists (
    select 1 from public.contract_price_options o
     where o.id = p_variable_option_id and o.company_id = p_company_id and o.contract_type = 'variable_monthly'
       and o.status = 'active' and o.contract_publication_version_id is not null) then
    raise exception using errcode = '23514', message = 'contract_renewal_settings_variable_option_invalid';
  end if;
  select * into v_before from public.company_contract_renewal_settings
   where company_id = p_company_id for update;
  update public.company_contract_renewal_settings
     set renewal_price_change_reason = v_reason, renewal_default_kind = p_default_kind,
         renewal_variable_option_id = p_variable_option_id, updated_by = p_actor_user_id, updated_at = statement_timestamp()
   where company_id = p_company_id
  returning * into v_after;
  if (v_before.renewal_price_change_reason, v_before.renewal_default_kind, v_before.renewal_variable_option_id)
     is distinct from (v_after.renewal_price_change_reason, v_after.renewal_default_kind, v_after.renewal_variable_option_id) then
    insert into public.audit_logs (company_id, actor_user_id, actor_type, entity_type, entity_id, action,
      old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id)
    values (p_company_id, p_actor_user_id, 'user', 'company_contract_renewal_settings', p_company_id::text,
      'contract_renewal_settings.price_default_updated',
      jsonb_build_object('renewal_price_change_reason', v_before.renewal_price_change_reason,
        'renewal_default_kind', v_before.renewal_default_kind, 'renewal_variable_option_id', v_before.renewal_variable_option_id),
      jsonb_build_object('renewal_price_change_reason', v_after.renewal_price_change_reason,
        'renewal_default_kind', v_after.renewal_default_kind, 'renewal_variable_option_id', v_after.renewal_variable_option_id), jsonb_build_object('source', 'contract_renewal_price_settings'),
      gen_random_uuid()::text, 'contract-renewal-settings:' || p_company_id::text,
      'company_contract_renewal_settings', p_company_id::text);
  end if;
  return to_jsonb(v_after);
end
$body$;
revoke all on function public.gridex_update_contract_renewal_price_settings_v2(uuid, uuid, text, uuid, uuid, integer, text) from public, anon, authenticated;
grant execute on function public.gridex_update_contract_renewal_price_settings_v2(uuid, uuid, text, uuid, uuid, integer, text) to service_role;

commit;
