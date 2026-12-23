-- Mätpunktens id i Ediel. Registreringen sparar kundens anläggnings-ID i metering_point_id men aldrig i
-- ediel_metering_point_id. Nätägarens bekräftelse av bytet (Z04) söker på det senare och lades därför åt sidan
-- för granskning, så leveransen startade inte. Bara ett giltigt 18-siffrigt id (med rätt kontrollsiffra) kopieras.
begin;
set local lock_timeout = '5s';

create function public.gridex_gsrn_or_null_v1(p_value text) returns text
language sql immutable set search_path = pg_catalog, pg_temp as $$
  select v from (select regexp_replace(coalesce(p_value, ''), '\s', '', 'g') as v) s
   where v ~ '^[0-9]{18}$'
     and (select sum(substr(v, i, 1)::integer * case when i % 2 = 1 then 3 else 1 end) from generate_series(1, 17) i) % 10
       = (10 - substr(v, 18, 1)::integer) % 10
$$;

create function public.gridex_metering_point_ediel_identity_v1() returns trigger
language plpgsql set search_path = pg_catalog, pg_temp as $$
declare registered text := coalesce(public.gridex_gsrn_or_null_v1(new.metering_point_id), public.gridex_gsrn_or_null_v1(new.meter_point_id));
begin
  if registered is null then return new; end if;
  if nullif(btrim(new.ediel_metering_point_id), '') is null
     -- Rättat anläggnings-ID: Ediel-id:t följer med när det var samma uppgift före rättningen.
     or (tg_op = 'UPDATE' and new.ediel_metering_point_id is not distinct from old.ediel_metering_point_id
         and old.ediel_metering_point_id = coalesce(public.gridex_gsrn_or_null_v1(old.metering_point_id), public.gridex_gsrn_or_null_v1(old.meter_point_id))) then
    new.ediel_metering_point_id := registered;
  end if;
  return new;
end $$;
revoke all on function public.gridex_metering_point_ediel_identity_v1() from public, anon, authenticated, service_role;
revoke all on function public.gridex_gsrn_or_null_v1(text) from public, anon;
grant execute on function public.gridex_gsrn_or_null_v1(text) to authenticated, service_role;
create trigger aa_metering_points_ediel_identity before insert or update of metering_point_id, meter_point_id, ediel_metering_point_id on public.metering_points
  for each row execute function public.gridex_metering_point_ediel_identity_v1();

update public.metering_points p
   set ediel_metering_point_id = coalesce(public.gridex_gsrn_or_null_v1(p.metering_point_id), public.gridex_gsrn_or_null_v1(p.meter_point_id))
 where nullif(btrim(p.ediel_metering_point_id), '') is null
   and coalesce(public.gridex_gsrn_or_null_v1(p.metering_point_id), public.gridex_gsrn_or_null_v1(p.meter_point_id)) is not null;
commit;
