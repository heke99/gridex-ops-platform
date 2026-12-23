-- Ägarbeslut 2026-12-19: en fullmakt som en partner laddar upp via partner-API:t
-- ger samma rättigheter som övriga fullmakter: leverantörsbytet och inhämtning
-- av uppgifter (kund- och anläggningsuppgifter från nätägaren, inklusive att
-- begära anläggnings-id, och nuvarande avtal från nuvarande elleverantör med
-- bindning, uppsägning och när kunden kan byta). Anger partnern att kunden även
-- gett rätt till anläggningsuppslag tillkommer mätvärden.
--
-- Före den här migreringen sparade partnervägarna (enkel och core POST av
-- fullmakt, samt fullmakten i gridex_create_partner_contract_v1) bara
-- scope = 'supplier_switch' utan fryst omfattningslista. Fullmakten gav då inga
-- rättigheter alls, och personalens verifiering nekade den ("Signerad
-- fullmaktsscope saknas").
--
-- gridex_partner_poa_scope_snapshot_v1 (BEFORE INSERT på powers_of_attorney,
-- bara source = 'partner_api'):
--   * scope 'supplier_switch' får den frysta listan ['supplier_switch'], eller
--     ['supplier_switch','facility_information_lookup'] när partnern anger
--     anläggningsuppslag (evidence_payload.scope_declaration.
--     facility_information_lookup, eller för avtalsregistreringen den
--     transaktionslokala inställningen gridex.partner_poa_facility_lookup som
--     gridex_create_partner_contract_with_poa_scope_v1 sätter);
--   * en rad som redan bär en lista måste bära exakt den listan
--     (partner_poa_scope_snapshot_mismatch); partnern kan aldrig skriva fler
--     rättigheter än beslutet ger;
--   * en flyttfullmakt (scope 'move_out') får ingen lista och inga
--     informationsrättigheter; anläggningsuppslag med flytt nekas, och en rad med
--     transaction_type MOVE_OUT får aldrig scope 'supplier_switch' (OPS-1811-25);
--   * underlaget anges ärligt: scope_summary.source och
--     evidence_payload.scope_declaration säger att listan är partnerns
--     angivelse för partnerns uppladdade dokument (dokumentets sha256), inte
--     Gridex signerade text. fullmakt_snapshot (signerad Gridex-text) lämnas tom.
-- Rättigheterna följer av listan med samma regel som överallt
-- (gridex_protect_authorization_scope_coverage, 20260720110000, och
-- insert-kontrollen 20261219520000): en behörighet som personalen skapar vid
-- verifiering får exakt de flaggor listan ger.
--
-- Uppdateringar berörs inte: listan är oföränderlig efter insert
-- (gridex_protect_signed_poa_scope). Befintliga rader ändras inte; produktionen
-- har inga fullmakter.
--
-- Fullmaktens rad i avtalsregistreringen byggs av
-- gridex_create_partner_contract_v1. Dess kropp jämförs med väntad sha256; har
-- den ändrats stoppas migreringen i stället för att raden byggs på ett okänt sätt.
begin;
set local lock_timeout = '3s';

do $check$
declare
  v_hash text;
begin
  select encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') into strict v_hash
    from pg_proc p where p.oid = 'public.gridex_create_partner_contract_v1(uuid,uuid,jsonb)'::regprocedure;
  if v_hash is distinct from 'b14adb6ba8b4f2ebe518872b0d88715a720db7522d6bca267ab613b90e52ec76' then
    raise exception 'partner_contract_poa_insert_preimage_changed' using errcode = '55000';
  end if;
  if to_regprocedure('public.gridex_create_partner_contract_with_poa_validity_v1(uuid,uuid,jsonb,jsonb)') is null then
    raise exception 'partner_contract_poa_validity_function_missing' using errcode = '55000';
  end if;
end $check$;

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
  v_given := case when jsonb_typeof(new.signed_scope_snapshot) = 'array' then new.signed_scope_snapshot else '[]'::jsonb end;

  if lower(btrim(coalesce(new.scope, ''))) <> 'supplier_switch' then
    -- A move-out (or any other) partner fullmakt keeps its own scope and no list.
    if v_lookup then
      raise exception using errcode = '22023', message = 'partner_poa_facility_lookup_requires_switch';
    end if;
    if jsonb_array_length(v_given) > 0 then
      raise exception using errcode = '23514', message = 'partner_poa_scope_snapshot_mismatch';
    end if;
    return new;
  end if;
  if v_transaction = 'MOVE_OUT' then
    raise exception using errcode = '23514', message = 'partner_poa_move_out_scope_mismatch';
  end if;

  v_expected := case when v_lookup then '["supplier_switch", "facility_information_lookup"]'::jsonb else '["supplier_switch"]'::jsonb end;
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
  'Partner API fullmakt (owner decision 2026-12-19): freezes the scope list ["supplier_switch"] (+ "facility_information_lookup" when the partner declares it) as declared by the partner for its uploaded document; refuses any other list and switch scope for a move-out (20261219570000).';
revoke all on function public.gridex_partner_poa_scope_snapshot_v1() from public, anon, authenticated;

drop trigger if exists powers_of_attorney_partner_scope_snapshot_tg on public.powers_of_attorney;
create trigger powers_of_attorney_partner_scope_snapshot_tg
  before insert on public.powers_of_attorney
  for each row execute function public.gridex_partner_poa_scope_snapshot_v1();

-- The partner contract registration with the partner's facility-lookup
-- declaration for the fullmakt it creates. The declaration is read from
-- p_payload.power_of_attorney.facility_information_lookup, handed to the
-- trigger above for this transaction only, and the stored list is read back.
create or replace function public.gridex_create_partner_contract_with_poa_scope_v1(
  p_company_id uuid, p_api_client_id uuid, p_payload jsonb, p_poa_validity jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_declared jsonb := p_payload #> '{power_of_attorney,facility_information_lookup}';
  v_lookup boolean := false;
  v_result jsonb;
  v_reference text;
  v_snapshot jsonb;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'partner_api_service_role_required';
  end if;
  if v_declared is not null and jsonb_typeof(v_declared) <> 'null' then
    if jsonb_typeof(v_declared) <> 'boolean' then
      raise exception using errcode = '22023', message = 'partner_poa_scope_declaration_invalid';
    end if;
    v_lookup := (v_declared #>> '{}')::boolean;
  end if;
  perform set_config('gridex.partner_poa_facility_lookup', v_lookup::text, true);
  v_result := public.gridex_create_partner_contract_with_poa_validity_v1(p_company_id, p_api_client_id, p_payload, p_poa_validity);
  perform set_config('gridex.partner_poa_facility_lookup', '', true);
  v_reference := v_result #>> '{power_of_attorney,power_of_attorney_reference}';
  if v_reference is null then
    return v_result;
  end if;
  select p.signed_scope_snapshot into v_snapshot
    from public.powers_of_attorney p
   where p.company_id = p_company_id and p.power_of_attorney_reference = v_reference;
  if not found or (v_lookup and not coalesce(v_snapshot ? 'facility_information_lookup', false)) then
    raise exception using errcode = '55000', message = 'partner_api_poa_scope_readback_mismatch';
  end if;
  return v_result;
end
$$;

comment on function public.gridex_create_partner_contract_with_poa_scope_v1(uuid, uuid, jsonb, jsonb) is
  'gridex_create_partner_contract_with_poa_validity_v1 with the partner''s facility-lookup declaration for the fullmakt it creates (20261219570000).';
revoke all on function public.gridex_create_partner_contract_with_poa_scope_v1(uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.gridex_create_partner_contract_with_poa_scope_v1(uuid, uuid, jsonb, jsonb) to service_role;

commit;
