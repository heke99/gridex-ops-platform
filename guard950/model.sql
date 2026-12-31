-- Private negative-only model in an empty in-memory database.
-- The surrounding test begins and rolls back its transaction.
-- No connection to actual dispatch, messages, customer data or registry jobs.
create schema guard950;
revoke all on schema guard950 from public;
create table guard950.observations(
  row_id uuid not null, source_state bytea not null check(octet_length(source_state)=32),
  inventory_raw jsonb not null, binding_raw jsonb not null, evidence jsonb not null,
  observed_at timestamptz not null default clock_timestamp(),
  reason text not null default 'directory_cache_sync' check(reason='directory_cache_sync'),
  actor_party text not null check(actor_party ~ '^[0-9]{5}$'),
  cache_party text not null check(cache_party ~ '^[0-9]{5}$' and cache_party<>actor_party),
  primary key(row_id,source_state),
  check (source_state=sha256(convert_to(jsonb_build_array(inventory_raw,binding_raw,evidence)::text,'UTF8')))
);
revoke all on guard950.observations from public;
create function guard950.frozen() returns trigger language plpgsql set search_path=pg_catalog as $$
begin raise exception 'held_identity_immutable';end $$;
create trigger preserve before update or delete or truncate on guard950.observations
 for each statement execute function guard950.frozen();
-- A proof is supplied ONLY from a model of server-selected rows. These three
-- objects may never be obtained from a client, form, or unverified caller.
create function guard950.observe(inventory jsonb, binding jsonb, evidence jsonb)
returns void language plpgsql security invoker set search_path=pg_catalog as $$
declare
  a text := binding->>'ediel_id';
  b text := inventory->>'ediel_id';
  h bytea := sha256(convert_to(jsonb_build_array(inventory,binding,evidence)::text,'UTF8'));
begin
 if (
   inventory->>'environment'='production' and inventory->>'purpose'='encryption'
   and inventory->>'source'='expisoft_ldap' and inventory#>>'{metadata,source}'='directory_cache_sync'
   and inventory->>'actor_id'=binding->>'actor_id'
   and (inventory->>'actor_id')::uuid is not null
   and inventory#>'{metadata,route,actor_id}'=to_jsonb(binding->>'actor_id')
   and inventory#>'{metadata,route,ediel_id}'=to_jsonb(a)
   and inventory#>'{metadata,cacheDiagnostics,edifactPartyId}'=to_jsonb(b)
   and jsonb_typeof(inventory->'ediel_id')='string' and jsonb_typeof(binding->'ediel_id')='string'
   and binding->'identifiers'=jsonb_build_array(a) and binding->'verified'='true'::jsonb
   and a<>b and a ~ '^[0-9]{5}$' and b ~ '^[0-9]{5}$'
   and evidence->>'actor_party'=a and evidence->>'cache_party'=b
   and evidence->>'source_sha256' ~ '^[0-9a-f]{64}$'
   and evidence->'exact_source_binding'='true'::jsonb
 ) is not true then raise exception 'identity_conflict_review_required' using errcode='23514'; end if;
 insert into guard950.observations(row_id,source_state,inventory_raw,binding_raw,evidence,actor_party,cache_party)
 values((inventory->>'id')::uuid,h,inventory,binding,evidence,a,b)
 on conflict (row_id,source_state) do nothing;
end $$;
-- Keep both sides for as long as evidence exists, even after expiry,
-- corrections, removal from a later XML, change of address or new company.
create view guard950.held_ids as
 select actor_party as eid from guard950.observations
 union select cache_party from guard950.observations;
revoke all on guard950.held_ids from public;
-- Inputs below are a stand-in for an existing verified server classification
-- with the actual UNB, legal recipient, route and current scope already bound.
-- No claim of delivery authority, no override, no case marked resolved.
create function guard950.hold(
  server_class text, legal_id text, unb_id text, route_id_ediel text, binding_verified boolean)
returns text language plpgsql security invoker set search_path=pg_catalog as $$
begin
 if binding_verified is not true then return 'review_required'; end if;
 if server_class in ('inbound','test','technical_ack','metering_report','metering_request') then
   return 'original_checks_only';
 end if;
 if (legal_id ~ '^[0-9]{5}$' and unb_id ~ '^[0-9]{5}$' and route_id_ediel ~ '^[0-9]{5}$')
  is not true then return 'review_required'; end if;
 if exists(select from guard950.held_ids where eid in (legal_id,unb_id,route_id_ediel)) then
   if server_class='bound_prodat_response' then return 'response_conflict_requires_review'; end if;
   if server_class in ('prodat_new_business','automatic_route_application','certificate_application') then
     return 'identity_conflict';
   end if;
   return 'review_required';
 end if;
 if server_class in ('prodat_new_business','bound_prodat_response','automatic_route_application','certificate_application') then
   return 'original_checks_only';
 end if;
 return 'review_required';
end $$;
revoke all on all functions in schema guard950 from public;
