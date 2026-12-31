BEGIN; CREATE SCHEMA IF NOT EXISTS private;
create or replace function private.gridex_normalize_fixed_area_snapshot_v1(p_snapshot jsonb)
returns jsonb
language sql
immutable
security invoker
set search_path to 'pg_catalog'
as $$
with input as (
  select coalesce(p_snapshot,'{}'::jsonb) s,
         upper(nullif(coalesce(p_snapshot->>'price_area',p_snapshot->>'priceArea'),'')) selected_area
), arrays as (
  select s,selected_area,
         case
           when jsonb_typeof(s->'base_price_components_snapshot')='array' then s->'base_price_components_snapshot'
           when jsonb_typeof(s->'base_components')='array' then s->'base_components'
           else null
         end arr
  from input
), elems as (
  select a.s,a.selected_area,e.value,e.ord,
         lower(coalesce(e.value->>'source_type',e.value->>'sourceType','')) source_type,
         upper(nullif(coalesce(e.value->>'price_area',e.value->>'priceArea'),'')) component_area
  from arrays a
  left join lateral jsonb_array_elements(coalesce(a.arr,'[]'::jsonb)) with ordinality e(value,ord) on true
), selected_fixed as (
  select min(ord) ord
  from elems
  where source_type='fixed'
    and component_area=selected_area
    and selected_area in ('SE1','SE2','SE3','SE4')
), kept as (
  select e.*
  from elems e cross join selected_fixed f
  where e.value is not null
    and (
      e.source_type<>'fixed'
      or e.component_area is null
      or (e.component_area=e.selected_area and e.ord=f.ord)
    )
), rebuilt as (
  select coalesce(jsonb_agg(value order by ord),'[]'::jsonb) arr
  from kept
)
select case
  when p_snapshot is null then '{}'::jsonb
  when coalesce((select selected_area from arrays),'') not in ('SE1','SE2','SE3','SE4')
       or (select arr from arrays) is null then p_snapshot
  else
    (p_snapshot || jsonb_build_object('base_price_components_snapshot',(select arr from rebuilt)))
    || case when p_snapshot ? 'base_components'
            then jsonb_build_object('base_components',(select arr from rebuilt))
            else '{}'::jsonb end
end;
$$;
COMMIT;
