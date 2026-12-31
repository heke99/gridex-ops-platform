begin read only;set local statement_timeout='5s';with c as (select id from public.companies where production_ediel_id='21660' and is_active),business as (
select distinct x.actor_id from public.ediel_route_profiles p join public.platform_actor_routes x on x.id::text=p.metadata->>'platform_actor_route_id'
where p.company_id in (select id from c) and p.environment='production' and p.is_active is not false and p.message_family in ('PRODAT','UTILTS')), allids as (
select i.identifier_value as v,i.actor_id from public.platform_actor_identifiers i join public.platform_market_actors a on a.id=i.actor_id and a.status='active' where i.identifier_type='EdielId' and i.is_verified and (i.valid_from is null or i.valid_from<=current_date) and (i.valid_to is null or i.valid_to>=current_date) and i.identifier_value ~ '^[0-9]{5}$'
), byactor as (select actor_id,count(*) n from allids group by actor_id), byid as (select v,count(*) n from allids group by v)
select (select count(*) from c) companies, (select count(*) from business) linked_actors,
array_agg(v order by v) filter(where byactor.n=1 and byid.n=1 and b.actor_id is not null) ids,
array_agg(v order by v) filter(where byactor.n=1 and byid.n=1 and b.actor_id is null) unlinked,
array_agg(v order by v) filter(where byactor.n>1 or byid.n>1) ambiguous from allids x join byactor using(actor_id) join byid using(v) left join business b on x.actor_id=b.actor_id;rollback;
