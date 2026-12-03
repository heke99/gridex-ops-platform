-- API-106: fresh Partner address resolution reuse lookup (gridex_get_fresh_partner_address_resolution_v1).
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

-- Fixture tenants only: a schema-only database lacks the seed rows that company insert triggers need.
set local session_replication_role = replica;
insert into public.companies(id, name, status, is_active) values
  ('74000000-0000-4000-8000-000000000001', 'API-106 Tenant A', 'active', true),
  ('74000000-0000-4000-8000-000000000002', 'API-106 Tenant B', 'active', true);
insert into public.integration_api_clients(id, company_id, name, key_prefix, secret_hash) values
  ('74100000-0000-4000-8000-000000000001', '74000000-0000-4000-8000-000000000001', 'A1', 'a1', 'x'),
  ('74100000-0000-4000-8000-000000000002', '74000000-0000-4000-8000-000000000001', 'A2', 'a2', 'x'),
  ('74100000-0000-4000-8000-000000000003', '74000000-0000-4000-8000-000000000002', 'B1', 'b1', 'x');
set local session_replication_role = origin;

create temporary table t(key text primary key, v jsonb) on commit drop;
insert into t values
  ('input', jsonb_build_object('companyId','74000000-0000-4000-8000-000000000001','street','Storgatan 1',
     'postalCode','11122','city','Stockholm','country','SE',
     'metadata',jsonb_build_object('source_channel','partner_api','partner_surface','business_v1'))),
  ('evidence', jsonb_build_object('addressEvidence',jsonb_build_object('key','storgatan 1|11122|stockholm|se'),'geodata',jsonb_build_object('v','g1')));
insert into t select 'resolution', jsonb_build_object(
  'company_id','74000000-0000-4000-8000-000000000001','resolution_status','grid_area_master_validated',
  'price_area','SE3','grid_area_code','STH','price_area_assurance_status','verified',
  'price_area_assurance_source','address_polygon','price_area_assurance_confidence',0.9,
  'price_area_candidate_count',1,'price_area_unique_count',1,'confidence',0.9,
  'input_snapshot',(select v from t where key='input'),
  'result_snapshot',jsonb_build_object('confidence',0.9,'priceAreaAssurance',jsonb_build_object('status','verified'),'automationAllowed',true,'priceArea','SE3'),
  'resolver_version','energy-resolver-test','resolved_at',now(),'expires_at',now()+interval '24 hours',
  'source_chain',jsonb_build_array('address','svk_arcgis_polygon'),'automation_allowed',true,'source_claims',jsonb_build_object('grid_area_code',null),
  'price_area_evidence','{}'::jsonb,'updated_at',now());

select has_function('public','gridex_get_fresh_partner_address_resolution_v1',
  array['uuid','uuid','numeric','jsonb','jsonb','text'],'lookup function exists');
select is((select prosecdef from pg_proc where proname='gridex_get_fresh_partner_address_resolution_v1'), true, 'SECURITY DEFINER');
select ok((select proconfig @> array['search_path=""'] from pg_proc where proname='gridex_get_fresh_partner_address_resolution_v1'), 'fixed empty search_path');
select ok(has_function_privilege('service_role','public.gridex_get_fresh_partner_address_resolution_v1(uuid,uuid,numeric,jsonb,jsonb,text)','EXECUTE'), 'service_role may execute');
select ok(not has_function_privilege('anon','public.gridex_get_fresh_partner_address_resolution_v1(uuid,uuid,numeric,jsonb,jsonb,text)','EXECUTE'), 'anon may not execute');
select ok(not has_function_privilege('authenticated','public.gridex_get_fresh_partner_address_resolution_v1(uuid,uuid,numeric,jsonb,jsonb,text)','EXECUTE'), 'authenticated may not execute');

create function pg_temp.lookup(company uuid, client uuid, evidence jsonb, input jsonb, version text default 'energy-resolver-test', ttl numeric default 24)
returns jsonb language sql as $$
  select public.gridex_get_fresh_partner_address_resolution_v1(company, client, ttl, evidence, input, version)
$$;

select is(pg_temp.lookup('74000000-0000-4000-8000-000000000001','74100000-0000-4000-8000-000000000001',
  (select v from t where key='evidence'),(select v from t where key='input')), null, 'no receipt yet: miss');

insert into t select 'saved', public.gridex_save_fresh_partner_address_resolution_v1(
  '74000000-0000-4000-8000-000000000001','74100000-0000-4000-8000-000000000001',24,
  (select v from t where key='evidence'),(select v from t where key='resolution'));
select is((select count(*)::int from public.customer_site_resolution where company_id='74000000-0000-4000-8000-000000000001'), 1, 'writer stored one resolution');

insert into t select 'hit', pg_temp.lookup('74000000-0000-4000-8000-000000000001','74100000-0000-4000-8000-000000000001',
  (select v from t where key='evidence'),(select v from t where key='input'));
select is((select v->>'resolutionId' from t where key='hit'), (select v->>'resolutionId' from t where key='saved'), 'same company, client, key and evidence reuse the receipt');
select is((select v#>>'{snapshot,priceArea}' from t where key='hit'), 'SE3', 'returns the stored result snapshot');

select is(pg_temp.lookup('74000000-0000-4000-8000-000000000001','74100000-0000-4000-8000-000000000002',
  (select v from t where key='evidence'),(select v from t where key='input')), null, 'another client of the same company: miss');
select throws_ok($$ select pg_temp.lookup('74000000-0000-4000-8000-000000000002','74100000-0000-4000-8000-000000000001',
  (select v from t where key='evidence'),(select v from t where key='input')) $$, '22023', null, 'another company with foreign input scope is rejected');
select is(pg_temp.lookup('74000000-0000-4000-8000-000000000002','74100000-0000-4000-8000-000000000003',
  (select v from t where key='evidence'),jsonb_set((select v from t where key='input'),'{companyId}','"74000000-0000-4000-8000-000000000002"')), null,
  'another company with its own client and identical address: miss');
select is(pg_temp.lookup('74000000-0000-4000-8000-000000000001','74100000-0000-4000-8000-000000000001',
  jsonb_set((select v from t where key='evidence'),'{geodata,v}','"g2"'),(select v from t where key='input')), null, 'changed address evidence: miss');
select is(pg_temp.lookup('74000000-0000-4000-8000-000000000001','74100000-0000-4000-8000-000000000001',
  (select v from t where key='evidence'),(select v from t where key='input'),'energy-resolver-other'), null, 'other resolver version: miss');

update public.customer_site_resolution set expires_at=now()-interval '1 second', resolved_at=now()-interval '2 seconds'
  where id=((select v->>'resolutionId' from t where key='saved'))::uuid;
update gridex_partner_address_receipts.entries set expires_at=now()-interval '1 second', resolved_at=now()-interval '2 seconds';
select is(pg_temp.lookup('74000000-0000-4000-8000-000000000001','74100000-0000-4000-8000-000000000001',
  (select v from t where key='evidence'),(select v from t where key='input')), null, 'expired receipt: miss');

set local session_replication_role = replica;
update public.integration_api_clients set status='revoked' where id='74100000-0000-4000-8000-000000000001';
set local session_replication_role = origin;
select throws_ok($$ select pg_temp.lookup('74000000-0000-4000-8000-000000000001','74100000-0000-4000-8000-000000000001',
  (select v from t where key='evidence'),(select v from t where key='input')) $$, '42501', null, 'inactive client is rejected');

select * from finish();
rollback;
