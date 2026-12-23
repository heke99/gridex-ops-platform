-- Kundresan F25: mätpunkten som personalen registrerar på kundkortet fick aldrig sin nätområdeskod, trots att anläggningen har den.
-- Z03 och balansavtalets underlag kräver koden på mätpunkten, så leverantörsbytet stannade.
-- Saknas koden hämtas den från samma kunds anläggning, bara när mätpunkten och anläggningen har samma nätägare.
-- En kod som redan finns ändras aldrig.
begin;
create function public.gridex_metering_point_grid_area_from_site_v1() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if nullif(btrim(new.grid_area_code), '') is null and new.grid_owner_id is not null then
    new.grid_area_code := coalesce((select nullif(upper(btrim(s.grid_area_code)), '') from public.customer_sites s
      where s.id = coalesce(new.customer_site_id, new.site_id) and s.company_id = new.company_id
        and s.customer_id is not distinct from new.customer_id and s.grid_owner_id = new.grid_owner_id), new.grid_area_code);
  end if;
  return new;
end $$;
revoke all on function public.gridex_metering_point_grid_area_from_site_v1() from public, anon, authenticated, service_role;
create trigger aa_metering_points_grid_area_from_site before insert or update of grid_area_code, grid_owner_id, site_id, customer_site_id on public.metering_points
  for each row execute function public.gridex_metering_point_grid_area_from_site_v1();

update public.metering_points p set grid_area_code = upper(btrim(s.grid_area_code))
  from public.customer_sites s
 where s.id = coalesce(p.customer_site_id, p.site_id) and s.company_id = p.company_id and s.customer_id is not distinct from p.customer_id
   and s.grid_owner_id = p.grid_owner_id and nullif(btrim(p.grid_area_code), '') is null and nullif(btrim(s.grid_area_code), '') is not null;
commit;
