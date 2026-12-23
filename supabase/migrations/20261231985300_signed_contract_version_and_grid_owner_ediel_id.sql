-- Två uppgifter som leverantörsbytet kräver men som registreringen aldrig skrev:
-- 1. Avtalets version. Vid undertecknandet sparas signed_version, men avtal från kundregistreringen saknar
--    egen contract_version och får kolumnens förval 'v1' (20261223900000). Bytet kräver att de två är lika och
--    stannade därför på ett giltigt undertecknat avtal. Bara förvalet ersätts, och bara när avtalet undertecknas.
-- 2. Nätägarens Ediel-id på mätpunkten. Bytet läser det därifrån, men bara grid_owner_id sparades.
begin;
set local lock_timeout = '5s';

create function public.gridex_customer_contract_signed_version_v1() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if coalesce(new.contract_version, 'v1') = 'v1' and nullif(new.signed_version, '') is not null
     and (tg_op = 'INSERT' or old.signed_version is null) then
    new.contract_version := new.signed_version;
  end if;
  return new;
end $$;
revoke all on function public.gridex_customer_contract_signed_version_v1() from public, anon, authenticated, service_role;
create trigger aa_customer_contracts_signed_version before insert or update of signed_version on public.customer_contracts
  for each row execute function public.gridex_customer_contract_signed_version_v1();

create function public.gridex_metering_point_grid_owner_ediel_id_v1() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if new.grid_owner_id is null then return new; end if;
  if nullif(new.grid_owner_ediel_id, '') is null
     or (tg_op = 'UPDATE' and new.grid_owner_id is distinct from old.grid_owner_id
         and new.grid_owner_ediel_id is not distinct from old.grid_owner_ediel_id) then
    new.grid_owner_ediel_id := (select nullif(btrim(g.ediel_id), '') from public.grid_owners g
                                 where g.id = new.grid_owner_id and (g.company_id is null or g.company_id = new.company_id));
  end if;
  return new;
end $$;
revoke all on function public.gridex_metering_point_grid_owner_ediel_id_v1() from public, anon, authenticated, service_role;
create trigger aa_metering_points_grid_owner_ediel_id before insert or update of grid_owner_id, grid_owner_ediel_id on public.metering_points
  for each row execute function public.gridex_metering_point_grid_owner_ediel_id_v1();

-- Mätpunkter som redan har en nätägare. Undertecknade avtal ändras inte i efterhand här.
update public.metering_points p set grid_owner_ediel_id = btrim(g.ediel_id)
  from public.grid_owners g
 where g.id = p.grid_owner_id and (g.company_id is null or g.company_id = p.company_id)
   and nullif(p.grid_owner_ediel_id, '') is null and nullif(btrim(g.ediel_id), '') is not null;
commit;
