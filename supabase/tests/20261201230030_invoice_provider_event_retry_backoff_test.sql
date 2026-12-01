-- API-198: needs_review/failed provider events wait an exponentially growing delay from processed_at
-- (doubling per attempt, max 24 h) and stop after the attempt cap; the operator's explicit reprocess
-- has its own tenant-scoped path that skips the wait. Tenant filter, SKIP LOCKED and age limit remain.
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

set local session_replication_role = replica;
-- Schema-only databases lack the seeded retention catalog row the provider-event triggers read.
insert into gridex_ediel_retention.finance_class_catalog values
  ('invoice_provider_event_body','public','invoice_provider_events','id',array['payload'],'ediel.retention.invoice_copy_evidence','provider_event','redact_finance_copy_body')
  on conflict do nothing;
insert into public.companies(id, name, status, is_active) values
  ('74000000-0000-4000-8000-000000000001', 'API-198 Tenant A', 'active', true),
  ('74000000-0000-4000-8000-000000000002', 'API-198 Tenant B', 'active', true);
-- Tenant A: 50 older needs_review rows that were just retried, one newer failed row retried long ago.
insert into public.invoice_provider_events(id, company_id, provider, event_type, status, environment, received_at, processed_at, attempt_count)
select ('75000000-0000-4000-8000-'||lpad(g::text,12,'0'))::uuid, '74000000-0000-4000-8000-000000000001', 'nordfin', 'invoice.state',
       'needs_review', 'test', now()-interval '10 days'+g*interval '1 second', now()-interval '1 minute', 1
  from generate_series(1,50) g;
insert into public.invoice_provider_events(id, company_id, provider, event_type, status, environment, received_at, processed_at, attempt_count) values
  ('75100000-0000-4000-8000-000000000001','74000000-0000-4000-8000-000000000001','nordfin','invoice.state','failed','test', now()-interval '1 day', now()-interval '20 minutes', 1),
  -- attempt 3 waits 60 min: 40 min since processed_at is still too early
  ('75100000-0000-4000-8000-000000000002','74000000-0000-4000-8000-000000000001','nordfin','invoice.state','failed','test', now()-interval '1 day', now()-interval '40 minutes', 3),
  -- attempt 10 would be 15 min*2^9 but is capped at 24 h; 25 h later it is due except that the cap stops it
  ('75100000-0000-4000-8000-000000000003','74000000-0000-4000-8000-000000000001','nordfin','invoice.state','needs_review','test', now()-interval '2 days', now()-interval '25 hours', 8),
  -- attempt 7: 15 min*2^6 = 16 h; 17 h later it is due
  ('75100000-0000-4000-8000-000000000004','74000000-0000-4000-8000-000000000001','nordfin','invoice.state','needs_review','test', now()-interval '2 days', now()-interval '17 hours', 7),
  -- outside the age limit
  ('75100000-0000-4000-8000-000000000005','74000000-0000-4000-8000-000000000001','nordfin','invoice.state','failed','test', now()-interval '40 days', now()-interval '30 days', 1),
  -- tenant B, due
  ('75200000-0000-4000-8000-000000000001','74000000-0000-4000-8000-000000000002','nordfin','invoice.state','failed','test', now()-interval '1 day', now()-interval '1 day', 1),
  -- legacy row without processed_at is due
  ('75100000-0000-4000-8000-000000000006','74000000-0000-4000-8000-000000000001','nordfin','invoice.state','needs_review','test', now()-interval '3 days', null, 0);
set local session_replication_role = origin;

create temporary table claimed on commit drop as
  select id from public.gridex_claim_invoice_provider_events('74000000-0000-4000-8000-000000000001', array['needs_review','failed'], 50, gen_random_uuid(), 30);

select ok(exists(select from claimed where id='75100000-0000-4000-8000-000000000001'), 'newer failed row is claimed despite 50 older review rows');
select ok(not exists(select from claimed where id::text like '75000000-%'), 'just-retried review rows wait for their next attempt time');
select ok(not exists(select from claimed where id='75100000-0000-4000-8000-000000000002'), 'wait doubles per attempt (attempt 3 waits 60 minutes)');
select ok(exists(select from claimed where id='75100000-0000-4000-8000-000000000004'), 'a due row with attempts left is claimed');
select ok(not exists(select from claimed where id='75100000-0000-4000-8000-000000000003'), 'an exhausted row is not selected again');
select ok(exists(select from claimed where id='75100000-0000-4000-8000-000000000006'), 'a legacy row without processed_at is due');
select ok(not exists(select from claimed where id='75100000-0000-4000-8000-000000000005'), 'age limit is preserved');
select ok(not exists(select from claimed where id::text like '75200000-%'), 'tenant filter is preserved');

select is((select status from public.invoice_provider_events where id='75100000-0000-4000-8000-000000000003'), 'needs_review', 'exhausted case stays visible as needs_review');

-- Operator: explicit reprocess bypasses the wait (and the cap) for its own company only.
create temporary table operator_claimed on commit drop as
  select id from public.gridex_claim_invoice_provider_events_for_operator_v1('74000000-0000-4000-8000-000000000001', 100, gen_random_uuid(), 30);
select ok((select count(*) from operator_claimed where id::text like '75000000-%') = 50
  and exists(select from operator_claimed where id='75100000-0000-4000-8000-000000000002')
  and exists(select from operator_claimed where id='75100000-0000-4000-8000-000000000003'),
  'operator reprocess claims waiting and exhausted rows directly');
select ok(not exists(select from operator_claimed where id::text like '75200000-%')
  and not exists(select from operator_claimed where id='75100000-0000-4000-8000-000000000005'),
  'operator reprocess keeps tenant filter and age limit');
select throws_ok($$select * from public.gridex_claim_invoice_provider_events_for_operator_v1(null, 10, gen_random_uuid(), 30)$$,
  '22023', null, 'operator reprocess requires a company');

select * from finish();
rollback;
