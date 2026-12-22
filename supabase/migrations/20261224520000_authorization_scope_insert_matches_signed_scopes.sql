-- AVT-026 och AVT-067 (ägarbeslut 2026-12-19): en fullmakt från kunden omfattar
-- leverantörsbytet och inhämtning av uppgifter (kunduppgifter och anläggnings-id
-- från nätägaren, nuvarande avtal med bindning, uppsägning och tidigaste
-- bytesdag från nuvarande elleverantör). Rättigheterna behålls som de är.
--
-- Inventeringen visade att varje väg som ger en fullmakt (onlinesignering,
-- fullmaktslänk, webben, partner, portalsynk, uppladdning) redan sätter samma
-- flaggor för samma signerade omfattning. Ingen väg ger färre eller fler. Den
-- här migreringen låser det: en ny rad i authorization_scopes med signerad
-- omfattning måste ha exakt de flaggor som omfattningen ger, enligt samma regel
-- som redan gäller vid uppdatering (gridex_protect_authorization_scope_coverage,
-- 20260720110000). En rad utan signerad omfattning påverkas inte. Befintliga rader
-- ändras inte.
--
-- Regeln jämförs med den befintliga uppdateringsregelns kropp (sha256). Har den
-- regeln ändrats stoppas migreringen i stället för att två regler glider isär.
begin;

do $check$
declare
  v_hash text;
begin
  select encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') into strict v_hash
    from pg_proc p where p.oid = 'public.gridex_protect_authorization_scope_coverage()'::regprocedure;
  if v_hash is distinct from '97188905e9d75089cc7f98cab7b10c612a9c1f992fbdf3934205be45fe98a98d' then
    raise exception 'authorization_scope_coverage_rule_preimage_changed' using errcode = '55000';
  end if;
end $check$;

create or replace function public.gridex_authorization_scope_insert_coverage_v1()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if jsonb_typeof(new.signed_scope_snapshot) = 'array' and jsonb_array_length(new.signed_scope_snapshot) > 0
     and (coalesce(new.covers_grid_owner_data, false) is distinct from (new.signed_scope_snapshot ?| array['grid_owner_data','facility_information_lookup','supplier_switch'])
       or coalesce(new.covers_current_supplier_contract, false) is distinct from (new.signed_scope_snapshot ?| array['current_supplier_contract','supplier_switch'])
       or coalesce(new.covers_metering_data, false) is distinct from (new.signed_scope_snapshot ?| array['metering_data','facility_information_lookup'])) then
    raise exception using errcode = '23514', message = 'authorization_scope_coverage_must_match_signed_scopes';
  end if;
  return new;
end;
$$;

comment on function public.gridex_authorization_scope_insert_coverage_v1() is
  'AVT-026/AVT-067: a new authorization scope with a signed scope snapshot carries exactly the coverage that snapshot gives (same rule as gridex_protect_authorization_scope_coverage). Rows without a snapshot are not affected.';

revoke all on function public.gridex_authorization_scope_insert_coverage_v1() from public, anon, authenticated;

drop trigger if exists authorization_scopes_insert_coverage_tg on public.authorization_scopes;
create trigger authorization_scopes_insert_coverage_tg
  before insert on public.authorization_scopes
  for each row execute function public.gridex_authorization_scope_insert_coverage_v1();

commit;
