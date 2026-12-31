begin read only;
set local statement_timeout='5s';
with c as materialized (
 select id from public.companies where production_ediel_id='21660' and is_active
), co as materialized (select id from c where (select count(*) from c)=1)
, pending as (select o.company_id,o.domain_event_id from public.event_outbox o join co on o.company_id=co.id join public.domain_events e on e.id=o.domain_event_id and e.company_id=co.id where e.event_type='contract.closed' and o.status='queued' and o.destination_type='webhook' and o.destination_key='contract.closed' and o.sent_at is null)
select (select count(*) from pending) n,
(select count(*) from public.event_outbox o join pending p using(company_id,domain_event_id) where o.destination_key='webhook_fanout_v1') related_fanout,
(select count(*) from public.webhook_deliveries d join pending p using(company_id,domain_event_id)) related_deliveries;rollback;
