-- OPS-1811-16: explicit SMTP 4xx = transient refusal with backoff and a safe new attempt;
-- 5xx/unknown are not scheduled; no release without a due refusal, a new claimed lease and an
-- identical sealed binding (no double send). Rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

set local session_replication_role = replica;
alter table public.ediel_outbox enable always trigger ediel_transient_refusal_outbox_fence;

create temporary table ids(k text primary key, v uuid) on commit drop;
insert into ids select k, gen_random_uuid() from unnest(array['company','m1','m2','m3','m4','o1','o2','o3','o4','a1','a2','a3','a4','s1','s2','actor']) k;
create function pg_temp.id(text) returns uuid language sql as $$ select v from ids where k=$1 $$;

insert into public.companies(id, name, status, is_active) values (pg_temp.id('company'), 'OPS-1811-16', 'active', true);
insert into public.ediel_messages(id, company_id, environment, direction, message_family, message_code)
  select pg_temp.id(m), pg_temp.id('company'), 'production', 'outbound', 'UTILTS', 'UTILTS_UNKNOWN' from unnest(array['m1','m2','m3','m4']) m;
insert into public.ediel_outbox(id, company_id, environment, ediel_message_id, lock_key, status, current_send_attempt_id, locked_by, locked_at)
  select pg_temp.id(o), pg_temp.id('company'), 'production', pg_temp.id(m), 'lock-'||o, 'sending', pg_temp.id('s1'), 'worker-1', now()
    from (values ('o1','m1'),('o2','m2'),('o3','m3'),('o4','m4')) v(o,m);

create function pg_temp.attempt(p_a text, p_m text, p_o text, p_code integer, p_observed timestamptz) returns void language sql as $$
  insert into gridex_ediel_transport.attempts(id, message_id, company_id, environment, actor_user_id, owner, binding, entered_at, observed_at, classification, provider_result)
  values (pg_temp.id(p_a), pg_temp.id(p_m), pg_temp.id('company'), 'production', pg_temp.id('actor'),
    jsonb_build_object('kind','worker','outboxId',pg_temp.id(p_o),'sendAttemptId',pg_temp.id('s1'),'workerId','worker-1'),
    jsonb_build_object('originalHash','h','payloadHash','p','payloadLength',1,'routeId','r','from','f@x','to','t@x','encoding','7bit','mimeMode','plain'),
    p_observed - interval '1 second', p_observed, 'explicit_negative', jsonb_build_object('error', jsonb_build_object('responseCode', p_code)));
  insert into gridex_ediel_transport.reservations(message_id, attempt_id, state) values (pg_temp.id(p_m), pg_temp.id(p_a), 'observed');
$$;
select pg_temp.attempt('a1','m1','o1',450, now() - interval '10 minutes');  -- due
select pg_temp.attempt('a2','m2','o2',421, now());                         -- not yet due
select pg_temp.attempt('a3','m3','o3',550, now());                         -- permanent
-- m4 already has 5 transient refusals: the next 4xx is exhausted.
select pg_temp.attempt('a4','m4','o4',451, now());
insert into gridex_ediel_transport.attempts(id, message_id, company_id, environment, actor_user_id, owner, binding)
  select gen_random_uuid(), pg_temp.id('m4'), pg_temp.id('company'), 'production', pg_temp.id('actor'), '{}', '{}' from generate_series(1,5);
insert into gridex_ediel_transport.transient_refusals_v1(attempt_id, message_id, company_id, environment, outbox_id, smtp_code, retry_number, observed_at, not_before, consumed_at)
  select x.id, x.message_id, x.company_id, 'production', pg_temp.id('o4'), 451, row_number() over (order by x.id), now()-interval '2 hours', now()-interval '1 hour', now()
    from gridex_ediel_transport.attempts x where x.message_id=pg_temp.id('m4') and x.id<>pg_temp.id('a4');

create temporary table r(k text primary key, v jsonb) on commit drop;
insert into r values ('a1', gridex_ediel_transport.schedule_transient_refusal_v1(pg_temp.id('a1'), pg_temp.id('m1')));
select is((select v#>>'{transientRefusal,smtpCode}' from r where k='a1'), '450', '4xx is scheduled as a transient refusal');
select is((select v#>>'{transientRefusal,retryNumber}' from r where k='a1'), '1', 'first transient refusal');
select ok((select status='queued' and locked_by is null and last_error='ediel_smtp_transient_refusal_retry_wait' from public.ediel_outbox where id=pg_temp.id('o1')),
  'the lease is released to queued in the same transaction');
select is(gridex_ediel_transport.schedule_transient_refusal_v1(pg_temp.id('a1'), pg_temp.id('m1'))#>>'{transientRefusal,notBefore}',
  (select v#>>'{transientRefusal,notBefore}' from r where k='a1'), 'replayed observation is idempotent');

select is(gridex_ediel_transport.schedule_transient_refusal_v1(pg_temp.id('a3'), pg_temp.id('m3')), '{}'::jsonb, '5xx is not scheduled');
select is((select status from public.ediel_outbox where id=pg_temp.id('o3')), 'sending', '5xx leaves the outbox to the worker (failed)');
select is(gridex_ediel_transport.schedule_transient_refusal_v1(pg_temp.id('a4'), pg_temp.id('m4'))#>>'{transientRefusalExhausted,smtpCode}', '451',
  'the sixth transient refusal is exhausted');

-- Backoff: the not yet due refusal keeps its row out of a new claim.
select gridex_ediel_transport.schedule_transient_refusal_v1(pg_temp.id('a2'), pg_temp.id('m2'));
update public.ediel_outbox set status='sending', current_send_attempt_id=pg_temp.id('s2'), locked_by='worker-2' where id=pg_temp.id('o2');
select is((select status from public.ediel_outbox where id=pg_temp.id('o2')), 'queued', 'claim before not_before is suppressed');
select ok((select not_before = observed_at + interval '1 minute' from gridex_ediel_transport.transient_refusals_v1 where attempt_id=pg_temp.id('a2')),
  'first backoff is one minute');

-- Due refusal: a new claim of the same outbox may enter.
update public.ediel_outbox set status='sending', current_send_attempt_id=pg_temp.id('s2'), locked_by='worker-2' where id=pg_temp.id('o1');
select is((select status from public.ediel_outbox where id=pg_temp.id('o1')), 'sending', 'claim after not_before is allowed');

create function pg_temp.prep(p_send text, p_worker text, p_payload text) returns jsonb language sql as $$
  select jsonb_build_object('action','prepare','messageId',pg_temp.id('m1'),'companyId',pg_temp.id('company'),'environment','production',
    'owner',jsonb_build_object('kind','worker','outboxId',pg_temp.id('o1'),'sendAttemptId',pg_temp.id(p_send),'workerId',p_worker),
    'binding',jsonb_build_object('originalHash','h','payloadHash',p_payload,'payloadLength',1,'routeId','r','from','f@x','to','t@x','encoding','7bit','mimeMode','plain'))
$$;
select throws_ok($$select gridex_ediel_transport.release_transient_refusal_v1(pg_temp.prep('s2','worker-2','other'))$$,
  '55000', 'transient_refusal_retry_not_authorized', 'a changed sealed binding cannot reuse the refusal');
select throws_ok($$select gridex_ediel_transport.release_transient_refusal_v1(pg_temp.prep('s1','worker-1','p'))$$,
  '55000', 'transient_refusal_retry_not_authorized', 'the old lease cannot release (no double send)');
select throws_ok($$select gridex_ediel_transport.release_transient_refusal_v1(jsonb_set(pg_temp.prep('s2','worker-2','p'),'{messageId}',to_jsonb(pg_temp.id('m2')::text)))$$,
  '55000', 'transient_refusal_retry_not_authorized', 'a not yet due refusal cannot release');
select is(gridex_ediel_transport.release_transient_refusal_v1(pg_temp.prep('s2','worker-2','p')), pg_temp.id('a1'),
  'the new claimed lease with an identical binding releases the observed reservation');
select is((select state from gridex_ediel_transport.reservations where message_id=pg_temp.id('m1')), 'released', 'reservation released for the new attempt');

select ok((select prosrc like '%gridex_ediel_transport.transient_refusal_mutate_v1(p_input)%' from pg_proc
  where oid='gridex_ediel_transport.mutate_v1(jsonb)'::regprocedure), 'the transport wrapper routes non-LOCAL messages through the transient-refusal owner');

select * from finish();
rollback;
