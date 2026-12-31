-- STOP. Evidence aggregation only. This query cannot authorize, change or remove a record.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path=pg_catalog;
SET LOCAL timezone='UTC';
SET LOCAL statement_timeout='15s';
SET LOCAL lock_timeout='2s';
with owners as (select platform_market_actor_id as actor, ediel_id eid,has_grid_owner_role and not is_gas_actor and not is_dummy_or_test_actor ok from public.actor_electricity_scope_classification_v where is_electricity_grid_owner_scope is true and ediel_id not in ('91100','91109','91999','65999','123456')),
ids as (select actor_id,identifier_value from public.platform_actor_identifiers where lower(identifier_type) in ('edielid','ediel_id','ediel')),
scope as (select c.*,o.actor,o.eid,o.ok, exists(select from owners where eid=c.ediel_id) eid_present,
(c.certificate_type='unknown' and c.status='missing' and c.raw_certificate_pem is null and c.fingerprint_sha256 is null and c.valid_from is null and c.valid_to is null and c.issuer is null) empty_lookup,
now()>=c.valid_from and now()<c.valid_to and c.issuer ilike '%ediel ca v3%' valid_time_v3
from public.platform_actor_certificates c left join owners o on o.actor=c.actor_id where c.environment='production' and c.purpose='encryption'), displaced as (
 select s.*, (select count(*) from ids i where i.actor_id=s.actor_id) nids,(select min(i.identifier_value) from ids i where i.actor_id=s.actor_id) actual from scope s where s.actor is null and s.eid_present and not s.empty_lookup)
, conflicts as (
 select d.*, (
  metadata->>'source'='directory_cache_sync' and (metadata#>>'{route,ediel_id}')=actual
  and metadata#>>'{route,actor_id}'=actor_id::text and metadata#>>'{cacheDiagnostics,edifactPartyId}'=ediel_id
  and source='expisoft_ldap' and actual<>ediel_id and nids=1
 ) is true corroborated,
 exists(select from public.platform_actor_routes x where x.actor_id=d.actor_id and x.party_id=d.actual
   and x.environment='production' and x.message_family='PRODAT' and x.status='active'
   and x.auto_send_allowed and x.is_verified) auto_path,
 exists(select from public.platform_actor_readiness_checks r where r.certificate_id=d.id) journal
 from displaced d
), both_sides as (
 select actual eid from conflicts where corroborated union select ediel_id from conflicts where corroborated
)
select 'STOP' as outcome, false as any_change_authorized,
 coalesce((select encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='ecef8d5e6071438cf569a8039ffb88ba074a899914d8d4eeca9e330a1ec0cf6d'
   from pg_proc p where oid=to_regprocedure('public.gridex_refresh_actor_certificate_statuses(text)')),false) as exact_79273,
 count(*) as candidates, count(distinct id) as distinct_rows, count(*) filter(where corroborated) as confirmed,
 count(*) filter(where valid_time_v3) as dated_v3, count(*) filter(where auto_path) as auto_path_rows,
 count(*) filter(where auto_path and valid_time_v3) as auto_path_dated_v3,
 count(*) filter(where journal) as linked_rows, (select count(*) from both_sides) as identifiers,
 (select count(*) from public.platform_actor_send_readiness_v r where r.ediel_id in (select eid from both_sides)
   and r.environment='production' and r.message_family='PRODAT' and r.readiness_status='ready_for_auto_send') as visible_ready,
 (select count(*) from both_sides t where not exists(
   select from public.ediel_certificates c where c.owner_ediel_id=t.eid and c.usage='outbound_recipient'
    and c.company_id is null and c.scope='platform_shared' and c.purpose in ('encryption','both')
    and c.environment='production' and c.status not in ('archived','deleted'))) as no_shared_row,
 encode(sha256(convert_to(string_agg(id::text||':'||encode(sha256(convert_to(to_jsonb(conflicts)::text,'UTF8')),'hex'),
   ',' order by id),'UTF8')),'hex') as scope_sha256
from conflicts;
ROLLBACK;
