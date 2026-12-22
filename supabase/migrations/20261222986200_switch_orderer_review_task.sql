-- Ägarbeslut 2026-12-22: har den som beställde ett leverantörsbyte inte längre behörighet, får bolagets personal en uppgift
-- att öppna kunden och starta bytet. Högst en öppen uppgift per anläggning. Den stängs när en behörig har startat bytet:
-- av bytesjobbet i appen, eller här när bytet läggs in för hand på kundkortet eller skickas.
begin;
set local search_path = public, pg_catalog;

create unique index customer_operation_tasks_switch_orderer_open_uidx on public.customer_operation_tasks (company_id, site_id)
  where task_type = 'switch_orderer_review' and status in ('open', 'in_progress', 'blocked');

create function public.gridex_close_switch_orderer_review_v1() returns trigger
language plpgsql security definer set search_path to 'pg_catalog', 'pg_temp' as $$
begin
  if new.submitted_at is not null or (tg_op = 'INSERT' and new.created_by is not null
     and coalesce(public.gridex_actor_has_company_permission(new.created_by, new.company_id, 'switching.write'), false)) then
    update public.customer_operation_tasks t
       set status = 'done', resolved_at = statement_timestamp(), updated_at = statement_timestamp(), updated_by = coalesce(new.updated_by, new.created_by)
     where t.company_id = new.company_id and t.customer_id = new.customer_id and t.site_id = coalesce(new.site_id, new.customer_site_id)
       and t.task_type = 'switch_orderer_review' and t.status in ('open', 'in_progress', 'blocked');
  end if;
  return null;
end $$;
revoke all on function public.gridex_close_switch_orderer_review_v1() from public, anon, authenticated, service_role;
create trigger supplier_switch_requests_close_orderer_review_v1 after insert or update of submitted_at on public.supplier_switch_requests
  for each row execute function public.gridex_close_switch_orderer_review_v1();

commit;
