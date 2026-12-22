-- Förlängningsbesked: rättvis turordning mellan bolag, och inget besked om ett avtal som ändå upphör.
--
-- 1. Listan över förfallande besked tog de första raderna för alla bolag tillsammans, i fristordning. Rader som
--    hålls, misslyckas eller väntar på personal kommer tillbaka varje dag, så ett bolag med många olösta rader
--    kunde tränga undan andra bolags lagstadgade besked. Nu får varje bolag sin första rad, sedan sin andra och
--    så vidare. Inom bolaget: frist inom sju dagar, sedan nya besked, sedan de som väntat längst på nytt försök.
--    due_total säger hur många som förfallit, så att körningen kan varna när alla inte hanns med.
-- 2. Har kunden ett planerat avtalsbyte senast när bindningstiden löper ut, eller har kunden ångrat avtalet, ska
--    inget besked om att avtalet fortsätter skickas och inget nytt pris väljas. Öppna besked avbryts och deras
--    uppgifter markeras som stoppade. Faller bytet eller ångern bort kommer beskedet tillbaka nästa dag.
-- 3. Avbrytningen letade bara bland de första öppna raderna i fristordning; nu bland alla.
begin;
set local lock_timeout = '5s';
set local check_function_bodies = on;

create function public.gridex_contract_renewal_notice_stop_v1(p_company_id uuid, p_contract_id uuid, p_term_end_on date)
returns text language sql stable security definer set search_path = pg_catalog, pg_temp as $$
  select case
    when exists (select 1 from public.customer_supply_contract_changes x
                  where x.company_id = p_company_id and x.old_contract_id = p_contract_id and x.origin <> 'withdrawal'
                    and x.status in ('planned', 'applied') and x.effective_on <= p_term_end_on) then 'contract_changing'
    when exists (select 1 from public.customer_cases w
                  where w.company_id = p_company_id and w.customer_contract_id = p_contract_id
                    and w.case_type = 'withdrawal' and w.status not in ('resolved', 'cancelled', 'closed'))
      or exists (select 1 from public.customer_withdrawal_settlements s
                  where s.company_id = p_company_id and s.contract_id = p_contract_id
                    and s.status in ('open', 'charge', 'none')) then 'contract_withdrawn'
  end
$$;
revoke all on function public.gridex_contract_renewal_notice_stop_v1(uuid, uuid, date) from public, anon, authenticated, service_role;
comment on function public.gridex_contract_renewal_notice_stop_v1(uuid, uuid, date) is
  'Varför inget besked om fortsatt avtal ska lämnas: planerat avtalsbyte senast vid bindningstidens slut, eller ånger. Null när beskedet gäller.';

create index if not exists customer_supply_contract_changes_old_contract_idx
  on public.customer_supply_contract_changes (company_id, old_contract_id);

create function pg_temp.renewal_patch(p_function regprocedure, variadic p_pairs text[]) returns void
language plpgsql as $f$
declare v_def text := pg_get_functiondef(p_function);
begin
  for i in 1 .. array_length(p_pairs, 1) by 2 loop
    if (length(v_def) - length(replace(v_def, p_pairs[i], ''))) <> length(p_pairs[i]) then
      raise exception 'renewal_notice_preimage_changed:%:%', p_function, left(p_pairs[i], 60) using errcode = '55000';
    end if;
    v_def := replace(v_def, p_pairs[i], p_pairs[i + 1]);
  end loop;
  execute v_def;
end $f$;

do $patch$
declare
  due constant regprocedure := 'public.gridex_list_due_contract_renewal_notices_v1(date,integer,uuid,uuid,boolean)';
  stale constant regprocedure := 'public.gridex_cancel_stale_contract_renewal_notices_v1(date,integer)';
  price constant regprocedure := 'public.gridex_list_contract_renewal_price_work_v1(date,integer,uuid,boolean)';
begin
  perform pg_temp.renewal_patch(due, $a$jsonb_agg(to_jsonb(d) order by d.due_by, d.contract_id, d.kind), '[]'::jsonb) from (
    select x.company_id,$a$, $a$jsonb_agg(to_jsonb(r) - 'queue_no' - 'queue_class' - 'last_try' order by r.queue_no, r.queue_class, r.last_try nulls first, r.due_by, r.contract_id, r.kind), '[]'::jsonb) from (
    select d.*, count(*) over () as due_total,
           row_number() over (partition by d.company_id order by d.queue_class, d.last_try nulls first, d.due_by, d.contract_id, d.kind) as queue_no
      from (
    select x.company_id,$a$,
    $a$           x.follow_on_notice_months
      from candidates x$a$, $a$           x.follow_on_notice_months,
           case when x.due_by <= p_today + 7 then 0 when coalesce(n.status, 'scheduled') in ('scheduled', 'cancelled') then 1 else 2 end as queue_class,
           case when coalesce(n.status, 'scheduled') not in ('scheduled', 'cancelled') then (n.updated_at at time zone 'Europe/Stockholm')::date end as last_try
      from candidates x$a$,
    $a$     where n.id is null
        or n.status in ('scheduled', 'held_unverified_sender', 'failed', 'manual_review_required')
        or (p_include_early and n.status = 'manual_post_required')
     order by x.due_by, x.id, x.kind
     limit greatest(1, least(coalesce(p_limit, 100), 500))) d$a$, $a$     where (n.id is null
        or n.status in ('scheduled', 'held_unverified_sender', 'failed', 'manual_review_required')
        or (n.status = 'cancelled' and n.held_reason in ('contract_changing', 'contract_withdrawn'))
        or (p_include_early and n.status = 'manual_post_required'))
       and public.gridex_contract_renewal_notice_stop_v1(x.company_id, x.id, x.term_end_on) is null) d
     order by queue_no, d.queue_class, d.last_try nulls first, d.due_by, d.contract_id, d.kind
     limit greatest(1, least(coalesce(p_limit, 100), 500))) r$a$);

  perform pg_temp.renewal_patch(stale, $a$  with stale as (
    select n.id,$a$, $a$  with stale as (
    select o.id, o.reason from (
    select n.id, n.due_by, n.status,$a$,
    $a$             when n.kind = 'term_end_reminder' and p_today > n.due_by then 'window_passed'
           end as reason$a$, $a$             when n.kind = 'term_end_reminder' and p_today > n.due_by then 'window_passed'
             when n.kind <> 'fixed_term_end_notice' then public.gridex_contract_renewal_notice_stop_v1(n.company_id, n.contract_id, n.term_end_on)
           end as reason$a$,
    $a$     where n.status in ('scheduled', 'held_unverified_sender', 'failed', 'manual_review_required')
     order by n.due_by, n.id$a$, $a$     where n.status in ('scheduled', 'held_unverified_sender', 'failed', 'manual_review_required', 'manual_post_required')
    ) o
     where o.reason is not null
       and (o.status <> 'manual_post_required' or o.reason in ('contract_changing', 'contract_withdrawn'))
     order by o.due_by, o.id$a$,
    $a$    returning n.*
  ), audited as ($a$, $a$    returning n.*
  ), stopped_tasks as (
    update public.customer_operation_tasks t
       set status = 'blocked', updated_at = statement_timestamp(),
           metadata = coalesce(t.metadata, '{}'::jsonb) || jsonb_build_object('stopped_by', x.held_reason),
           description = case x.held_reason
             when 'contract_changing' then 'Skicka inte beskedet: kunden har ett planerat avtalsbyte. Uppgiften uppdateras om bytet inte blir av.'
             else 'Skicka inte beskedet: kunden har ångrat avtalet. Uppgiften uppdateras om ångern inte gäller.' end
      from cancelled x
     where x.held_reason in ('contract_changing', 'contract_withdrawn')
       and t.id = x.operator_task_id and t.company_id = x.company_id and t.status in ('open', 'in_progress', 'blocked')
  ), audited as ($a$);

  perform pg_temp.renewal_patch(price, $a$jsonb_agg(to_jsonb(d) order by d.lock_on, d.contract_id), '[]'::jsonb) from ($a$,
    $a$jsonb_agg(to_jsonb(r) - 'queue_no' order by r.queue_no, r.lock_on, r.contract_id), '[]'::jsonb) from (
    select d.*, row_number() over (partition by d.company_id order by d.decision_status is not distinct from 'blocked', d.lock_on, d.contract_id) as queue_no
      from ($a$,
    $a$     order by (sc.scope->>'lock_on')::date, c.id
     limit greatest(1, least(coalesce(p_limit, 200), 1000))) d$a$,
    $a$       and public.gridex_contract_renewal_notice_stop_v1(c.company_id, c.id, (sc.scope->>'effective_on')::date) is null) d
     order by queue_no, d.lock_on, d.contract_id
     limit greatest(1, least(coalesce(p_limit, 200), 1000))) r$a$);
end $patch$;
drop function pg_temp.renewal_patch(regprocedure, text[]);

commit;
