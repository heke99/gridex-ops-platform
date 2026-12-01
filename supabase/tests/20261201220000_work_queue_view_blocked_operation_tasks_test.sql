-- OPS-1711-67: a blocked customer_operation_task is shown by the work-queue view; a completed one is not.
begin;
create extension if not exists pgtap with schema extensions;
select plan(4);

alter table public.customers disable trigger all;
alter table public.customer_operation_tasks disable trigger all;
set local session_replication_role = replica;
insert into public.companies(id, name) values ('00000000-0000-4000-8000-0000000000c1', 'OPS-67');
set local session_replication_role = origin;
insert into public.customers(id, company_id, full_name, status, source)
values ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', 'Kund', 'active', 'manual');
insert into public.customer_operation_tasks(id, company_id, customer_id, task_type, status, title) values
 ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000d1', 'manual_customer_document_check', 'blocked', 'Blockerad'),
 ('00000000-0000-4000-8000-0000000000e2', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000d1', 'manual_customer_document_check', 'open', 'Öppen'),
 ('00000000-0000-4000-8000-0000000000e3', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000d1', 'manual_customer_document_check', 'completed', 'Klar');

select ok(exists(select from public.gridex_work_queue_v where id = '00000000-0000-4000-8000-0000000000e1'), 'blocked task is in the work queue');
select ok(exists(select from public.gridex_work_queue_v where id = '00000000-0000-4000-8000-0000000000e2'), 'open task is still in the work queue');
select ok(not exists(select from public.gridex_work_queue_v where id = '00000000-0000-4000-8000-0000000000e3'), 'completed task is not in the work queue');
select is((select reloptions from pg_class where oid = 'public.gridex_work_queue_v'::regclass), array['security_invoker=true'], 'the view stays security invoker');

select * from finish();
rollback;
