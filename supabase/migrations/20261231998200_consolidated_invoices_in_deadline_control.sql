-- Samlingsfakturor räknas i bevakningen av slutfaktura och fakturaintervall (granskningsfynd mot 20261231890200).
--
-- En samlingsfaktura har inget eget underlag på fakturan: dess underlag, perioder och avtal ligger i
-- gridex_invoice_groups.sources. Bevakningen läste bara fakturans eget underlag, så slutfakturabevakningen stängdes inte
-- och personalen fick larm om fakturor som redan var utfärdade. Nu läses båda från samma funktion.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- What the issued invoices of one customer cover: one row per billing underlay, with its own period, metering point and
-- contract. An invoice in the test environment is not issued to the customer.
create function gridex_billing_source.issued_invoice_underlays_v1(p_company_id uuid, p_customer_id uuid)
returns table (invoice_id uuid, metering_point_id uuid, contract_id uuid, period_start date, period_end date)
language sql stable set search_path = pg_catalog, pg_temp as $body$
  select i.id, u.metering_point_id, coalesce(i.customer_contract_id, i.contract_id), i.period_start, i.period_end
    from public.customer_invoices i
    left join public.billing_underlays u on u.id = i.billing_underlay_id and u.company_id = i.company_id
    left join public.invoice_export_items e on e.id = i.invoice_export_item_id and e.company_id = i.company_id
   where i.company_id = p_company_id and i.customer_id = p_customer_id
     and i.status in ('issued', 'sent', 'paid', 'overdue', 'credited') and e.environment is distinct from 'test'
     and not exists (select from gridex_invoice_groups.drafts d where d.company_id = i.company_id and d.invoice_id = i.id)
  union all
  select i.id, u.metering_point_id, coalesce((s.snapshot->>'contractId')::uuid, u.contract_id),
         (s.snapshot->>'periodStart')::date, (s.snapshot->>'periodEnd')::date
    from public.customer_invoices i
    join gridex_invoice_groups.drafts d on d.company_id = i.company_id and d.invoice_id = i.id and d.environment = 'production'
    join gridex_invoice_groups.sources s on s.company_id = i.company_id and s.invoice_id = i.id
    join public.billing_underlays u on u.id = s.billing_underlay_id and u.company_id = s.company_id
   where i.company_id = p_company_id and i.customer_id = p_customer_id
     and i.status in ('issued', 'sent', 'paid', 'overdue', 'credited')
$body$;
revoke all on function gridex_billing_source.issued_invoice_underlays_v1(uuid, uuid) from public, anon, authenticated, service_role;

create or replace function public.gridex_final_invoice_is_issued_v1(
  p_company_id uuid, p_customer_id uuid, p_contract_id uuid, p_metering_point_id uuid, p_last_billing_day date
) returns boolean language sql stable security definer set search_path = pg_catalog, pg_temp as $body$
  select exists (
    select from gridex_billing_source.issued_invoice_underlays_v1(p_company_id, p_customer_id) b
     where b.period_start <= p_last_billing_day and b.period_end >= p_last_billing_day
       and case when p_metering_point_id is not null then b.metering_point_id = p_metering_point_id
                when p_contract_id is not null then b.contract_id = p_contract_id
                else false end)
$body$;

create or replace function public.gridex_invoice_cadence_candidates_v1(p_company_id uuid, p_today date)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $body$
begin
  if p_company_id is null or p_today is null then
    raise exception 'invoice_deadline_scope_required' using errcode = '22023';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('supply_period_id', c.id, 'customer_id', c.customer_id, 'metering_point_id', c.metering_point_id,
             'contract_id', c.contract_id, 'delivery_start', c.delivery_start, 'last_issued_on', c.last_issued_on,
             'consumer', c.consumer) order by c.id)
      from (
        select p.id, p.customer_id, p.metering_point_id, coalesce(p.customer_contract_id, p.contract_id) as contract_id,
               coalesce(p.actual_start_date, p.start_date) as delivery_start, invoice.issued_on as last_issued_on,
               customer.customer_type is distinct from 'business' as consumer
          from public.customer_supply_periods p
          join public.customers customer on customer.id = p.customer_id and customer.company_id = p.company_id
          left join lateral (
            select max((i.issued_at at time zone 'Europe/Stockholm')::date) as issued_on
              from public.customer_invoices i
              join gridex_billing_source.issued_invoice_underlays_v1(p.company_id, p.customer_id) b on b.invoice_id = i.id
             where i.company_id = p.company_id and b.metering_point_id = p.metering_point_id
          ) invoice on true
         where p.company_id = p_company_id and p.status in ('active', 'confirmed_by_grid_owner')
           and coalesce(p.actual_start_date, p.start_date) <= p_today
           -- An ended delivery is watched by the final invoice instead.
           and coalesce(p.actual_end_date, p.end_date, p_today) >= p_today
           and greatest(coalesce(p.actual_start_date, p.start_date), coalesce(invoice.issued_on, '-infinity'::date)) <= p_today - 60
      ) c), '[]'::jsonb);
end;
$body$;

commit;
