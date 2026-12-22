-- Ägarbeslut F2 (2026-12-22), tillägg: fastprisavtal och mix med fast andel utan automatisk förlängning.
--
-- Ett sådant avtal fick bindningstidens slut som slutdatum (ends_at). Fortsatte leveransen, vilket den gör
-- enligt lag tills kunden bytt eller sagt upp, saknades avtal och pris och perioden blev ofakturerad.
-- Nya avtal sparas nu utan slutdatum. Efter bindningen gäller samma regel som för avtal som förlängs, men
-- bara när texten kunden signerade säger det (gridex_contract_runs_on_after_binding_v1, 20261222880000):
-- nytt fast pris eller rörligt månadspris efter besked i tid, annars det tidigare priset. Ingen ny
-- bindningstid. Saknas meningarna räknas avtalet som ett avtal som upphör: personalen får uppgiften om
-- informationen inför avtalsslutet, och faktureringen efter bindningen hålls för beslut.
-- Befintliga rader ändras inte: ett signerat avtals slutdatum är låst, och ett osignerat behåller sitt.
begin;
set local lock_timeout = '5s';

do $pre$
declare
  body_hash text;
begin
  select encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') into strict body_hash
    from pg_proc p where p.oid = 'public.gridex_customer_contracts_auto_renew_guard()'::regprocedure;
  if body_hash <> '4afce59ae8ff487c602d5f7ad7affefdc3bb5de942e357b0aa4d34a85a0cf54c' then
    raise exception 'contract_runs_on_guard_preimage_changed:%', body_hash using errcode = '55000';
  end if;
end
$pre$;

-- Har avtalet ett fast pris eller en fast andel? Speglas av contractHasFixedShare i
-- lib/customer-contracts/contractTerm.ts. En mix vars andelar inte kan läsas räknas inte.
create function public.gridex_contract_has_fixed_share_v1(p_contract_type text, p_price_snapshot jsonb)
returns boolean
language sql immutable
set search_path = pg_catalog
as $body$
  select coalesce(p_contract_type = 'fixed' or (p_contract_type = 'mixed'
    and (jsonb_path_exists(p_price_snapshot, '$.** ? (@.source_type == "fixed" && @.weight_percent.double() > 0)')
      or jsonb_path_exists(p_price_snapshot, '$.** ? (@.fixed_weight_percent.double() > 0)'))), false)
$body$;
revoke all on function public.gridex_contract_has_fixed_share_v1(text, jsonb) from public, anon;
-- Spärren körs som den roll som skriver raden.
grant execute on function public.gridex_contract_has_fixed_share_v1(text, jsonb) to authenticated, service_role;

create or replace function public.gridex_customer_contracts_auto_renew_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public','auth','extensions'
AS $function$
declare
  v_binding_months integer;
  v_auto_renew_months integer;
  v_bound_until date;
  v_notice_until date;
  v_follows_binding boolean := false;
begin
  -- QB22 (owner decision 2026-12-20): every new contract binds from its supply start;
  -- an existing contract keeps its NULL marker and its stored values.
  if tg_op = 'INSERT' then
    new.binding_start_basis := 'supply_start';
  elsif new.binding_start_basis is distinct from old.binding_start_basis then
    raise exception using errcode = '55000', message = 'customer_contract_binding_start_basis_immutable';
  end if;

  v_binding_months := coalesce(new.binding_months, 0);
  v_auto_renew_months := coalesce(new.auto_renew_term_months, new.binding_months);

  if new.auto_renew_enabled and (v_auto_renew_months is null or v_auto_renew_months <= 0) then
    raise exception 'auto_renew_term_months or binding_months must be set when auto_renew_enabled=true';
  end if;

  if new.termination_reason is not null and new.termination_notice_date is null then
    raise exception 'termination_notice_date is required when termination_reason is set';
  end if;

  -- Agreement evidence and withdrawal/termination notice may legitimately be
  -- recorded before a future supply start date. starts_at is a delivery date,
  -- not an agreement timestamp.

  -- The canonical state machine validates delivered operation using the
  -- operational actual_start_date. Signed commercial starts_at stays frozen.
  -- A pre-delivery termination legitimately has no delivered start date.
  if new.status = 'active' and new.actual_start_date is null then
    raise exception 'actual_start_date is required when status is active';
  end if;

  if new.green_fee_mode = 'none' and coalesce(new.green_fee_value, 0) <> 0 then
    raise exception 'green_fee_value must be null or 0 when green_fee_mode = none';
  end if;

  if new.starts_at is not null and new.ends_at is not null and new.ends_at < new.starts_at then
    raise exception 'ends_at cannot be earlier than starts_at';
  end if;

  -- Binding/notice effects after signing belong to operational supply periods.
  -- Do not derive a new frozen commercial end date after the signed-row guard.
  if tg_op = 'UPDATE' then
    if old.status in ('signed','active','terminated','cancelled','expired')
      or old.signed_at is not null or old.locked_at is not null then
      return new;
    end if;
    -- QB22: an unsigned supply-start contract whose end is its binding end (fixed term)
    -- follows a moved supply start or binding length.
    if new.binding_start_basis = 'supply_start'
      and old.ends_at is not null and new.ends_at is not distinct from old.ends_at
      and old.termination_notice_date is null and new.termination_notice_date is null
      and not coalesce(old.auto_renew_enabled, false)
      and old.ends_at = public.gridex_contract_binding_ends_on_v1(old) then
      new.ends_at := null;
      v_follows_binding := true;
    end if;
  end if;

  -- AVT-037: one rule for the binding end and the notice-period end. QB22: the binding
  -- starts at gridex_contract_binding_start_v1 (starts_at for an existing contract).
  v_bound_until := public.gridex_contract_binding_end_v1(
    public.gridex_contract_binding_start_v1(new), nullif(v_binding_months, 0));
  -- As before, a notice without a positive notice period derives no end here.
  v_notice_until := case when coalesce(new.notice_days, 0) > 0 or coalesce(new.notice_months, 0) > 0
    then public.gridex_contract_notice_period_end_v1(
      new.termination_notice_date, nullif(new.notice_days, 0), new.notice_months) end;

  -- AVT-016: the binding end is the contract's last day only for a fixed term
  -- (binding without automatic renewal) or once a notice has been registered.
  if new.ends_at is null then
    if new.termination_notice_date is not null then
      new.ends_at := greatest(v_bound_until, v_notice_until);
    -- F2: en ny, osignerad rad med fast pris eller fast andel får inget slutdatum av bindningen. Leveransen
    -- fortsätter efter den, och den signerade texten avgör vilket pris som gäller. En rad som redan har
    -- slutdatum, eller som skapas redan signerad (import), behandlas som förut.
    elsif not coalesce(new.auto_renew_enabled, false) and (v_follows_binding
      or (tg_op = 'INSERT' and (new.signed_at is not null
        or new.status in ('signed', 'active', 'terminated', 'cancelled', 'expired')))
      or not public.gridex_contract_has_fixed_share_v1(new.contract_type, new.price_snapshot)) then
      new.ends_at := v_bound_until;
    end if;
  elsif new.termination_notice_date is not null then
    new.ends_at := greatest(new.ends_at, v_bound_until, v_notice_until);
  end if;

  if new.status in ('terminated', 'expired') and new.ends_at is null then
    new.ends_at := greatest(v_bound_until, v_notice_until, new.starts_at);
  end if;

  if new.starts_at is not null and new.ends_at is not null and new.ends_at < new.starts_at then
    raise exception 'ends_at cannot be earlier than starts_at';
  end if;

  return new;
end;
$function$;

create or replace function public.gridex_cancel_stale_contract_renewal_notices_v1(p_today date, p_limit integer)
returns integer
language plpgsql security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
declare
  v_count integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'contract_renewal_notice_service_role_required';
  end if;
  with stale as (
    select n.id,
           case
             when c.id is null or c.status not in ('signed', 'active') then 'contract_not_active'
             when c.termination_notice_date is not null then 'contract_terminated'
             when n.kind in ('binding_end_notice', 'renewal_confirmation') and not public.gridex_contract_runs_on_after_binding_v1(c)
               then 'contract_not_renewing'
             when n.kind = 'fixed_term_end_notice' and c.ends_at is null
               and (coalesce(c.binding_months, 0) <= 0 or public.gridex_contract_runs_on_after_binding_v1(c)) then 'contract_not_fixed_term'
             when (case when c.ends_at is null then public.gridex_contract_binding_ends_on_v1(c)
                        else (c.ends_at::timestamptz at time zone 'Europe/Stockholm')::date end)
                  is distinct from n.term_end_on then 'term_end_moved'
             when n.kind = 'term_end_reminder' and p_today > n.due_by then 'window_passed'
           end as reason
      from public.contract_renewal_notices n
      left join public.customer_contracts c on c.id = n.contract_id and c.company_id = n.company_id
     where n.status in ('scheduled', 'held_unverified_sender', 'failed', 'manual_review_required')
     order by n.due_by, n.id
     limit greatest(1, least(coalesce(p_limit, 500), 2000))
  ), cancelled as (
    update public.contract_renewal_notices n
       set status = 'cancelled', held_reason = s.reason, updated_at = statement_timestamp()
      from stale s
     where n.id = s.id and s.reason is not null
    returning n.*
  ), audited as (
    insert into public.audit_logs (company_id, actor_user_id, actor_type, system_actor, entity_type, entity_id, action,
      old_values, new_values, metadata, request_id, correlation_id, resource_type, resource_id, previous_status, new_status)
    select x.company_id, null, 'system', 'contract_renewal_notices', 'contract_renewal_notice', x.id::text,
           'contract_renewal_notice.status_changed', null, jsonb_build_object('status', 'cancelled'),
           jsonb_build_object('kind', x.kind, 'contract_id', x.contract_id, 'term_end_on', x.term_end_on, 'held_reason', x.held_reason),
           gen_random_uuid()::text, 'contract-renewal-notice:' || x.id::text, 'contract_renewal_notice', x.id::text, null, 'cancelled'
      from cancelled x
    returning 1
  )
  select count(*) into v_count from audited;
  return v_count;
end
$body$;

create or replace function public.gridex_list_contract_term_overview_v1(
  p_company_id uuid, p_today date, p_horizon_days integer, p_limit integer, p_contract_id uuid default null)
returns jsonb
language sql stable security definer
set search_path = pg_catalog, pg_temp
set timezone to 'Europe/Stockholm'
as $body$
  with base as (
    select c.*,
           case when c.ends_at is not null then 'fixed_term'
                when coalesce(c.binding_months, 0) > 0 and not public.gridex_contract_runs_on_after_binding_v1(c) then 'fixed_term'
                else 'renewing' end as source,
           case when c.ends_at is null then public.gridex_contract_binding_ends_on_v1(c)
                else (c.ends_at::timestamptz at time zone 'Europe/Stockholm')::date end as term_end_on
      from public.customer_contracts c
     where c.company_id = p_company_id and c.customer_id is not null
       and c.status in ('signed', 'active')
       and (p_contract_id is null or c.id = p_contract_id)
       and ((c.ends_at is null and coalesce(c.binding_months, 0) > 0 and (c.auto_renew_enabled or c.contract_type in ('fixed', 'mixed'))) or c.ends_at is not null)
  )
  select coalesce(jsonb_agg(to_jsonb(d) order by d.term_end_on, d.contract_id), '[]'::jsonb) from (
    select b.company_id, b.customer_id, b.id as contract_id, b.source, b.term_end_on, b.contract_name, b.contract_number,
           b.customer_contract_reference, b.contract_type, b.binding_months, b.auto_renew_term_months, b.notice_days,
           b.notice_months, (b.termination_notice_date::timestamptz at time zone 'Europe/Stockholm')::date as termination_notice_date,
           b.status, b.auto_renew_enabled, b.break_fee_sek,
           coalesce(nullif(btrim(cu.full_name), ''), nullif(btrim(cu.company_name), '')) as customer_name, cu.customer_type,
           coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'status', n.status, 'channel', n.channel,
                       'due_by', n.due_by, 'sent_at', n.sent_at, 'held_reason', n.held_reason, 'operator_task_id', n.operator_task_id,
                       'communication_log_id', n.communication_log_id, 'reasons', n.details->'reasons', 'updated_at', n.updated_at)
                       order by n.kind)
                       from public.contract_renewal_notices n
                      where n.company_id = b.company_id and n.contract_id = b.id and n.term_end_on = b.term_end_on), '[]'::jsonb) as notices,
           (select jsonb_build_object('occurred_on', r.occurred_on, 'due_by', r.due_by, 'channel', r.details->>'channel',
                     'notice_reference', r.details->>'noticeReference')
              from public.customer_legal_records r
             where r.company_id = b.company_id and r.contract_id = b.id and r.kind = 'contract_end_notice'
             order by r.occurred_on desc limit 1) as end_notice_record
      from base b
      join public.customers cu on cu.id = b.customer_id and cu.company_id = b.company_id
     where b.term_end_on is not null
       and (p_contract_id is not null
            or b.term_end_on between p_today - 30 and p_today + greatest(1, least(coalesce(p_horizon_days, 120), 400)))
     order by b.term_end_on, b.id
     limit greatest(1, least(coalesce(p_limit, 200), 1000))) d
$body$;

-- Avtal som upphör: listan för informationen inför avtalsslut (9 kap. 15 §) tar även med avtal utan
-- lagrat slutdatum vars signerade text inte säger vad som gäller efter bindningen.
create or replace function public.gridex_list_due_contract_end_notices_v1(p_today date, p_limit integer)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET TimeZone TO 'Europe/Stockholm'
AS $body$
  SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.ends_on, d.contract_id), '[]'::jsonb) FROM (
    SELECT c.company_id, c.customer_id, c.id AS contract_id, t.ends_on, cu.email,
           coalesce(nullif(cu.full_name, ''), nullif(cu.company_name, '')) AS customer_name
      FROM public.customer_contracts c
      CROSS JOIN LATERAL (SELECT CASE WHEN c.ends_at IS NOT NULL THEN (c.ends_at::timestamptz AT TIME ZONE 'Europe/Stockholm')::date
        WHEN c.contract_type IN ('fixed', 'mixed') AND coalesce(c.binding_months, 0) > 0 AND NOT public.gridex_contract_runs_on_after_binding_v1(c)
          THEN public.gridex_contract_binding_ends_on_v1(c) END AS ends_on) t
      JOIN public.customers cu ON cu.id = c.customer_id AND cu.company_id = c.company_id
     WHERE c.company_id IS NOT NULL AND c.status IN ('signed', 'active') AND t.ends_on IS NOT NULL
       AND t.ends_on BETWEEN p_today + 60 AND p_today + 90
       AND NOT EXISTS (SELECT 1 FROM public.customer_legal_records r
                        WHERE r.company_id = c.company_id AND r.contract_id = c.id AND r.kind = 'contract_end_notice')
     ORDER BY t.ends_on, c.id
     LIMIT greatest(1, least(coalesce(p_limit, 50), 500))) d
$body$;

commit;
