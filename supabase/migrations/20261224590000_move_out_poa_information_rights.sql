-- Ägarbeslut 2026-12-19: en flyttfullmakt (scope 'move_out', från alla källor)
-- ger samma informationsrättigheter som en bytesfullmakt:
--   * kund- och anläggningsuppgifter från nätägaren, inklusive att begära
--     anläggnings-id (covers_grid_owner_data);
--   * kundens nuvarande avtal hos nuvarande elleverantör, inklusive bindning och
--     uppsägning, och när kunden kan flytta (covers_current_supplier_contract).
-- Mätvärden (covers_metering_data) tillkommer bara när fullmakten även anger
-- anläggningsuppslag (facility_information_lookup), som för byte. En
-- flyttfullmakt ger aldrig rätt till leverantörsbyte: bytet kräver fortfarande
-- scope 'supplier_switch' (gridex_supplier_switch_power_of_attorney_v1 och
-- kodens kontroller är oförändrade).
--
-- Regeln är densamma överallt (lib/customers/poaPurposes.ts):
--   grid_owner_data           <- grid_owner_data | facility_information_lookup | supplier_switch | move_out
--   current_supplier_contract <- current_supplier_contract | supplier_switch | move_out
--   metering_data             <- metering_data | facility_information_lookup
--
-- Tre funktioner ersätts, var och en först efter kontroll av sin nuvarande kropp
-- (sha256 av prosrc). Har någon ändrats stoppas migreringen i stället för att
-- reglerna glider isär:
--   1. gridex_protect_authorization_scope_coverage (uppdateringsregeln,
--      20260720110000): första signerade listan måste ge exakt flaggorna.
--   2. gridex_authorization_scope_insert_coverage_v1 (insert-kontrollen,
--      20261219520000): ny rad med signerad lista får exakt flaggorna.
--   3. gridex_partner_poa_scope_snapshot_v1 (partnerfullmakt, 20261219570000):
--      en flyttfullmakt från partnern får nu den frysta listan ['move_out'], eller
--      ['move_out','facility_information_lookup'] när partnern anger
--      anläggningsuppslag, med samma angivna underlag som en bytesfullmakt
--      (partnerns uppgift om eget dokument, dokumentets sha256). En flytt får
--      aldrig scope 'supplier_switch' (OPS-1811-25) och ett byte aldrig scope
--      'move_out'. Andra scope än byte och flytt får ingen lista, som förut.
--
-- Befintliga rader ändras inte. Partnerns flyttfullmakter från före den här
-- migreringen saknar lista och ger fortfarande inga rättigheter (personalens
-- verifiering kräver en signerad lista). Övriga källor (webben, portalsynk,
-- uppladdning, onlinesignering, fullmaktslänk) skapar i dag inga
-- flyttfullmakter; får de det gäller samma regel. Den kanoniska
-- registreringen (gridex_onboard_customer_graph_core) räknar inte 'move_out' och
-- stoppas därför av insert-kontrollen om en sådan lista någonsin skickas dit,
-- i stället för att ge fel flaggor.
begin;
set local lock_timeout = '3s';

do $check$
declare
  v_expected constant jsonb := jsonb_build_object(
    'gridex_protect_authorization_scope_coverage()', '97188905e9d75089cc7f98cab7b10c612a9c1f992fbdf3934205be45fe98a98d',
    'gridex_authorization_scope_insert_coverage_v1()', '0bd84f2015207c82ab8ce0e7af62e13d0ea0769f42abe7541d5aa0c056c1ab3b',
    'gridex_partner_poa_scope_snapshot_v1()', 'daca1bcd0e556bbf914f7555fe77815f320063c9229cc80d7c33399e3eb8d8b7');
  v_replaced constant jsonb := jsonb_build_object(
    'gridex_protect_authorization_scope_coverage()', '51e96ec28346f1a9b876ef21037655a415bca4c78885155f473e644d89701b8a',
    'gridex_authorization_scope_insert_coverage_v1()', '3bb7d382ccd3255c5c9c20e221e2395e494e1f8e02881de2e408bcf25d0ea8cc',
    'gridex_partner_poa_scope_snapshot_v1()', 'a24d1d9ab9fa8efb92bb0648e9df8f5bd1f068c5b08b34e980ceb0237a335515');
  v_name text;
  v_hash text;
begin
  for v_name in select jsonb_object_keys(v_expected) loop
    select encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') into v_hash
      from pg_proc p where p.oid = to_regprocedure('public.' || v_name);
    if v_hash is null then
      raise exception 'move_out_poa_rights_function_missing: %', v_name using errcode = '55000';
    end if;
    -- A rerun finds the bodies this migration writes (idempotent).
    if v_hash is distinct from v_expected->>v_name and v_hash is distinct from v_replaced->>v_name then
      raise exception 'move_out_poa_rights_preimage_changed: %', v_name using errcode = '55000';
    end if;
  end loop;
end $check$;

create or replace function public.gridex_protect_authorization_scope_coverage()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  -- Legacy rows may receive their first immutable snapshot once. The boolean
  -- coverage must then equal that snapshot exactly. After the snapshot exists,
  -- neither the snapshot nor any false->true coverage transition is allowed.
  -- A move-out fullmakt gives grid-owner data and the current contract, as a
  -- switch does (owner decision 2026-12-19, 20261219590000).
  if coalesce(jsonb_array_length(old.signed_scope_snapshot), 0) = 0
     and coalesce(jsonb_array_length(new.signed_scope_snapshot), 0) > 0 then
    if coalesce(new.covers_grid_owner_data, false) is distinct from (new.signed_scope_snapshot ?| array['grid_owner_data','facility_information_lookup','supplier_switch','move_out'])
       or coalesce(new.covers_current_supplier_contract, false) is distinct from (new.signed_scope_snapshot ?| array['current_supplier_contract','supplier_switch','move_out'])
       or coalesce(new.covers_metering_data, false) is distinct from (new.signed_scope_snapshot ?| array['metering_data','facility_information_lookup']) then
      raise exception 'Authorization coverage must match signed scope snapshot.' using errcode = '55000';
    end if;
    return new;
  end if;
  if old.signed_scope_snapshot is distinct from new.signed_scope_snapshot then
    raise exception 'Authorization signed scope snapshot is immutable.' using errcode = '55000';
  end if;
  if coalesce(new.covers_grid_owner_data, false) and not coalesce(old.covers_grid_owner_data, false) then
    raise exception 'Authorization coverage cannot be widened after signing.' using errcode = '55000';
  end if;
  if coalesce(new.covers_current_supplier_contract, false) and not coalesce(old.covers_current_supplier_contract, false) then
    raise exception 'Authorization coverage cannot be widened after signing.' using errcode = '55000';
  end if;
  if coalesce(new.covers_metering_data, false) and not coalesce(old.covers_metering_data, false) then
    raise exception 'Authorization coverage cannot be widened after signing.' using errcode = '55000';
  end if;
  return new;
end;
$$;

create or replace function public.gridex_authorization_scope_insert_coverage_v1()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  -- Same rule as gridex_protect_authorization_scope_coverage; move_out counts as a switch for information (20261219590000).
  if jsonb_typeof(new.signed_scope_snapshot) = 'array' and jsonb_array_length(new.signed_scope_snapshot) > 0
     and (coalesce(new.covers_grid_owner_data, false) is distinct from (new.signed_scope_snapshot ?| array['grid_owner_data','facility_information_lookup','supplier_switch','move_out'])
       or coalesce(new.covers_current_supplier_contract, false) is distinct from (new.signed_scope_snapshot ?| array['current_supplier_contract','supplier_switch','move_out'])
       or coalesce(new.covers_metering_data, false) is distinct from (new.signed_scope_snapshot ?| array['metering_data','facility_information_lookup'])) then
    raise exception using errcode = '23514', message = 'authorization_scope_coverage_must_match_signed_scopes';
  end if;
  return new;
end;
$$;

create or replace function public.gridex_partner_poa_scope_snapshot_v1()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_payload jsonb := case when jsonb_typeof(new.evidence_payload) = 'object' then new.evidence_payload else '{}'::jsonb end;
  v_declaration jsonb;
  v_declared jsonb;
  v_pending text;
  v_lookup boolean := false;
  v_transaction text;
  v_scope text;
  v_expected jsonb;
  v_given jsonb;
begin
  if lower(btrim(coalesce(new.source, ''))) <> 'partner_api' then
    return new;
  end if;

  -- The partner's declaration: evidence_payload.scope_declaration.facility_information_lookup.
  if v_payload ? 'scope_declaration' and jsonb_typeof(v_payload->'scope_declaration') <> 'null' then
    if jsonb_typeof(v_payload->'scope_declaration') <> 'object' then
      raise exception using errcode = '22023', message = 'partner_poa_scope_declaration_invalid';
    end if;
    v_declaration := v_payload->'scope_declaration';
    v_declared := v_declaration->'facility_information_lookup';
    if v_declared is not null and jsonb_typeof(v_declared) <> 'null' then
      if jsonb_typeof(v_declared) <> 'boolean' then
        raise exception using errcode = '22023', message = 'partner_poa_scope_declaration_invalid';
      end if;
      v_lookup := (v_declared #>> '{}')::boolean;
    end if;
  end if;
  -- The contract registration builds the row itself; its wrapper states the declaration here.
  v_pending := nullif(current_setting('gridex.partner_poa_facility_lookup', true), '');
  if v_pending is not null then
    if v_pending not in ('true', 'false') then
      raise exception using errcode = '22023', message = 'partner_poa_scope_declaration_invalid';
    end if;
    if v_declared is not null and jsonb_typeof(v_declared) = 'boolean' and v_lookup is distinct from v_pending::boolean then
      raise exception using errcode = '23514', message = 'partner_poa_scope_snapshot_mismatch';
    end if;
    v_lookup := v_pending::boolean;
  end if;

  v_transaction := upper(btrim(coalesce(v_payload->>'transaction_type', '')));
  v_scope := lower(btrim(coalesce(new.scope, '')));
  v_given := case when jsonb_typeof(new.signed_scope_snapshot) = 'array' then new.signed_scope_snapshot else '[]'::jsonb end;

  if v_scope not in ('supplier_switch', 'move_out') then
    -- Any other partner scope keeps its own scope and no list.
    if v_lookup then
      raise exception using errcode = '22023', message = 'partner_poa_facility_lookup_requires_switch';
    end if;
    if jsonb_array_length(v_given) > 0 then
      raise exception using errcode = '23514', message = 'partner_poa_scope_snapshot_mismatch';
    end if;
    return new;
  end if;
  -- A move-out never gets switch scope (OPS-1811-25), and a switch never move-out scope.
  if v_scope = 'supplier_switch' and v_transaction = 'MOVE_OUT' then
    raise exception using errcode = '23514', message = 'partner_poa_move_out_scope_mismatch';
  end if;
  if v_scope = 'move_out' and v_transaction = 'SWITCH' then
    raise exception using errcode = '23514', message = 'partner_poa_switch_scope_mismatch';
  end if;

  v_expected := jsonb_build_array(v_scope) || case when v_lookup then '["facility_information_lookup"]'::jsonb else '[]'::jsonb end;
  if jsonb_array_length(v_given) > 0 and (
       select coalesce(jsonb_agg(distinct lower(btrim(x.value)) order by lower(btrim(x.value))), '[]'::jsonb)
         from jsonb_array_elements_text(v_given) as x(value)
     ) is distinct from (
       select jsonb_agg(y.value order by y.value) from jsonb_array_elements_text(v_expected) as y(value)
     ) then
    raise exception using errcode = '23514', message = 'partner_poa_scope_snapshot_mismatch';
  end if;

  new.signed_scope_snapshot := v_expected;
  new.scope_summary := jsonb_build_object(
    'scopes', v_expected,
    'source', 'partner_uploaded_document',
    'scope_basis', 'partner_declared',
    'declared_by', 'partner_api'
  );
  new.evidence_payload := v_payload || jsonb_build_object('scope_declaration', jsonb_build_object(
    'schema', 'gridex_partner_poa_scope_declaration_v1',
    'declared_by', 'partner_api',
    'source', 'partner_uploaded_document',
    'gridex_signed_text', false,
    'document_sha256', new.document_hash,
    'facility_information_lookup', v_lookup,
    'scopes', v_expected
  ));
  return new;
end
$$;

comment on function public.gridex_partner_poa_scope_snapshot_v1() is
  'Partner API fullmakt (owner decision 2026-12-19): freezes the scope list as declared by the partner for its uploaded document: ["supplier_switch"] for a switch, ["move_out"] for a move-out, plus "facility_information_lookup" when the partner declares it; refuses any other list, switch scope for a move-out and move-out scope for a switch (20261219570000, 20261219590000).';
comment on function public.gridex_authorization_scope_insert_coverage_v1() is
  'AVT-026/AVT-067: a new authorization scope with a signed scope snapshot carries exactly the coverage that snapshot gives (same rule as gridex_protect_authorization_scope_coverage; move_out gives grid-owner data and the current contract, 20261219590000). Rows without a snapshot are not affected.';
revoke all on function public.gridex_partner_poa_scope_snapshot_v1() from public, anon, authenticated;
revoke all on function public.gridex_authorization_scope_insert_coverage_v1() from public, anon, authenticated;

commit;
