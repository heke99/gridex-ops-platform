begin read only;
with owners as (select platform_market_actor_id as actor, ediel_id eid,has_grid_owner_role and not is_gas_actor and not is_dummy_or_test_actor ok from public.actor_electricity_scope_classification_v where is_electricity_grid_owner_scope is true and ediel_id not in ('91100','91109','91999','65999','123456')),
ids as (select actor_id,identifier_value from public.platform_actor_identifiers where lower(identifier_type) in ('edielid','ediel_id','ediel')),
scope as (select c.*,o.actor,o.eid,o.ok, exists(select from owners where eid=c.ediel_id) eid_present,
(c.certificate_type='unknown' and c.status='missing' and c.raw_certificate_pem is null and c.fingerprint_sha256 is null and c.valid_from is null and c.valid_to is null and c.issuer is null) empty_lookup,
now()>=c.valid_from and now()<c.valid_to and c.issuer ilike '%ediel ca v3%' valid_time_v3
from public.platform_actor_certificates c left join owners o on o.actor=c.actor_id where c.environment='production' and c.purpose='encryption'), displaced as (
 select s.*, (select count(*) from ids i where i.actor_id=s.actor_id) nids,(select min(i.identifier_value) from ids i where i.actor_id=s.actor_id) actual from scope s where s.actor is null and s.eid_present and not s.empty_lookup)
select array_agg(distinct actual order by actual) ids, array_agg(distinct ediel_id order by ediel_id) net_ids, 
count(*) filter(where metadata->>'source'='directory_cache_sync' and (metadata#>>'{route,ediel_id}')=actual and metadata#>>'{route,actor_id}'=actor_id::text and metadata#>>'{cacheDiagnostics,edifactPartyId}'=ediel_id and source='expisoft_ldap' and actual<>ediel_id and nids=1) confirmed, 
count(*) filter(where actual in (select eid from owners)) as overlap, 
count(*) filter(where exists(select from public.platform_actor_routes x where x.actor_id=d.actor_id and x.party_id=d.actual and x.environment='production' and x.message_family='PRODAT' and x.status='active' and x.auto_send_allowed and x.is_verified)) live_auto,
count(*) filter(where exists(select from public.platform_actor_routes x where x.actor_id=d.actor_id and x.party_id=d.actual and x.environment='production' and x.message_family='PRODAT' and x.status='active' and x.auto_send_allowed and x.is_verified) and valid_to>now()) live_auto_dated
from displaced d;rollback;
