-- Endast för den lokala kopian i cron-prov.mjs. Syntetiska värden, inga kunduppgifter.
create schema prov;
create table prov.companies as table public.companies with no data;
insert into prov.companies(id) select md5('c'||i)::uuid id from generate_series(0,11) i;
create table prov.rows as
select i, md5('c'||(i%12))::uuid c, md5('id'||i)::uuid id,
  now() - i * interval '10 minutes' as at
from generate_series(1,12000) i;
create table prov.ediel_sla_timers as table public.ediel_sla_timers with no data;
insert into prov.ediel_sla_timers(id,company_id,ediel_message_id,timer_type,status,due_at,updated_at,payload)
select id,case when i%701<>0 then c end,id,'aperak_due',
 case when i%10=0 then 'expired' when i%7=0 then 'open' when i%17=0 then 'warning'
 when i%23=0 then 'critical' when i%41=0 then 'cancelled' else 'resolved' end,
 at+interval '30 min',at,case when i%433=0 then '{"expiryHistoryPending":"v1"}'::jsonb else '{}'::jsonb end
from prov.rows;
create table prov.ediel_messages as table public.ediel_messages with no data;
insert into prov.ediel_messages(id,company_id,environment,direction,message_family,status,created_at,raw_payload,message_sent_at)
select id,c,case when i%31=0 then 'test' else 'production' end,
 case when i%13=0 or i%11=0 or i%79=0 then 'inbound' else 'outbound' end,
 case when i%13=0 then 'APERAK' when i%11=0 then 'UTILTS' else 'PRODAT' end,
 case when i%13=0 or i%11=0 or i%79=0 then 'received' when i%157=0 and i<=ACTIVE_WINDOW then 'queued' else 'sent' end,
 at,'syntetisk',case when (i%157<>0 or i>ACTIVE_WINDOW) and i%13<>0 and i%11<>0 and i%79<>0 then at end
from prov.rows;
update prov.ediel_messages set message_code='Z04' where direction='inbound' and message_family='PRODAT';
create table prov.ediel_outbox as table public.ediel_outbox with no data;
insert into prov.ediel_outbox(id,company_id,environment,ediel_message_id,message_family,status,updated_at,created_at)
select id,c,'production',id,'PRODAT',case when i%157=0 and i<=ACTIVE_WINDOW then 'queued' when i%89=0 then 'failed' else 'sent' end,at,at
from prov.rows where i%13<>0 and i%11<>0 and i%79<>0;
create table prov.customer_operation_tasks as table public.customer_operation_tasks with no data;
insert into prov.customer_operation_tasks(id,company_id,created_at,due_at,task_type,status,metadata)
select id,c,at,at+interval '30 min',
 case when i%5=0 then 'ediel_actor_test_watch' when i%79=0 then 'ediel_supply_reception' when i%13=0 then 'ediel_answer_review' else 'manual_review' end,
 case when (i%91=0 or i%79=0) and i<=ACTIVE_WINDOW then 'open' when i%113=0 then 'cancelled' else 'completed' end,
 jsonb_build_object('kind','held_message','eventKey','held:'||id,'edielMessageId',id,'lastResortMessageId',id,'createdBy','ediel_supply_reception','lastResortTaskKey','notice:'||id)
from prov.rows;
create table prov.ediel_manual_review_items as table public.ediel_manual_review_items with no data;
insert into prov.ediel_manual_review_items(id,company_id,ediel_message_id,issue_type,status,created_at,updated_at)
select id,c,id,case when i%17=0 then 'ediel_withdrawal_watch' else 'manual_review' end,
 case when i%3=0 then 'open' else 'resolved' end,at,at from prov.rows;
create table prov.ediel_inbound_cases as table public.ediel_inbound_cases with no data;
insert into prov.ediel_inbound_cases(id,company_id,ediel_message_id,message_code,status,created_at)
select id,c,id,case when i%13=0 then 'Z04' else 'Z03' end,
 case when i%23=0 then 'pending_review' else 'resolved' end,at from prov.rows;
create table prov.outbound_requests as table public.outbound_requests with no data;
insert into prov.outbound_requests(id,company_id,status,sent_at,acknowledged_at)
select id,c,'sent',at,case when i%97<>0 then at + interval '1 minute' end from prov.rows;
create table prov.manual_email_outbox as table public.manual_email_outbox with no data;
insert into prov.manual_email_outbox(id,company_id,status,external_delivery,next_attempt_at,queued_at)
select id,c,case when i%11=0 then 'queued' else 'sent' end,i%17<>0,
 case when i%13=0 then at else now()+interval '1 hour' end,at from prov.rows;
create table prov.tenant_email_outbox as table public.tenant_email_outbox with no data;
insert into prov.tenant_email_outbox(id,company_id,status,email_type,next_attempt_at,created_at)
select id,c,case when i%11=0 then 'queued' else 'sent' end,
 case when i%29=0 then 'ops.alarm' else 'prov' end,
 case when i%13<>0 then at else now()+interval '1 hour' end,at from prov.rows;
create table prov.manual_communication_mailboxes as table public.manual_communication_mailboxes with no data;
insert into prov.manual_communication_mailboxes(id,company_id,mailbox_type,environment,imap_host,is_active,is_verified)
select id,id,'general_manual_operations','production','example.invalid',true,true from prov.companies;
-- Återskapa samtliga ordinarie index på tabellkopiorna.
do $$
declare idx record;
begin
 for idx in select indexdef from pg_indexes where schemaname='public' and left(indexname,7)<>'cron43_'
 and tablename in (select tablename from pg_tables where schemaname='prov')
 loop execute replace(idx.indexdef,' ON public.', ' ON prov.'); end loop;
end
$$;
