-- Mätvärden via mejl. När nätägaren säger nej till vår begäran, eller inte svarar, följs
-- begäran i ETT ärende per mätpunkt och period. Mejlet går genom den befintliga
-- mejlkedjan (grid_owner_information_requests och manual_email_outbox).

create table public.metering_mail_settings (
  company_id uuid primary key references public.companies(id) on delete cascade,
  sending_enabled boolean not null default false,
  changed_by uuid,
  changed_at timestamptz not null default now()
);

create table public.metering_request_cases (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  customer_site_id uuid,
  metering_point_id uuid not null,
  grid_owner_id uuid,
  data_request_id uuid not null,
  environment text not null default 'test' check (environment in ('test', 'production')),
  period_start timestamptz not null,
  period_end timestamptz not null,
  resolution text not null check (resolution in ('month', 'day', 'hour', 'quarter_hour')),
  status text not null default 'pagar' check (status in ('pagar', 'behover_atgard', 'vantar_pa_svar', 'lost')),
  step text not null default 'begart' check (step in ('begart', 'nekat', 'mejlat', 'svar', 'granska', 'klart')),
  decision text not null default 'oklart' check (decision in ('mejla', 'ratta_forst', 'oklart', 'inget_svar', 'handlaggare')),
  reason_text text,
  action_code text,
  action_text text,
  mail_requested_at timestamptz,
  mail_requested_by uuid,
  information_request_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid,
  resolution_note text,
  reopened_at timestamptz,
  checked_at timestamptz,
  -- Personalen har bett om det som saknas. Tomt igen när mejlet ligger i kön.
  supplement_requested_at timestamptz,
  constraint metering_request_cases_period_check check (period_end > period_start),
  constraint metering_request_cases_resolved_check check ((status = 'lost') = (resolved_at is not null)),
  constraint metering_request_cases_one_per_period unique (company_id, metering_point_id, period_start, period_end)
);
create index metering_request_cases_open_idx on public.metering_request_cases (checked_at nulls first) where status <> 'lost';
create index metering_request_cases_customer_idx on public.metering_request_cases (company_id, customer_id, created_at desc);
create unique index metering_request_cases_information_uidx on public.metering_request_cases (company_id, information_request_id) where information_request_id is not null;

create table public.metering_request_case_events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  case_id uuid not null references public.metering_request_cases(id) on delete cascade,
  source_key text not null,
  step text not null check (step in ('begart', 'nekat', 'mejlat', 'svar', 'granska', 'klart')),
  message text not null,
  actor_user_id uuid,
  occurred_at timestamptz not null default now(),
  constraint metering_request_case_events_once unique (company_id, case_id, source_key)
);

create table public.metering_mail_proposals (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  case_id uuid not null references public.metering_request_cases(id) on delete cascade,
  inbound_message_id uuid not null,
  mime_part integer,
  file_name text,
  file_sha256 text not null,
  status text not null default 'forslag' check (status in ('forslag', 'kan_inte_anvandas', 'godkant', 'avvisat')),
  value_rows jsonb not null default '[]'::jsonb check (jsonb_typeof(value_rows) = 'array'),
  rows_hash text not null,
  issues jsonb not null default '[]'::jsonb check (jsonb_typeof(issues) = 'array'),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid,
  decision_note text,
  constraint metering_mail_proposals_once unique (company_id, case_id, inbound_message_id, file_sha256)
);
create index metering_mail_proposals_company_idx on public.metering_mail_proposals (company_id, case_id);

-- En begäran som inte går att läsa eller behandla väntar, så att den aldrig tar platsen för andra.
create table public.metering_mail_deferrals (
  company_id uuid not null references public.companies(id) on delete cascade,
  request_id uuid not null references public.grid_owner_data_requests(id) on delete cascade,
  source_key text not null,
  attempts integer not null default 1,
  retry_at timestamptz not null,
  primary key (company_id, request_id, source_key)
);

-- Skillnaden när nätägarens senare Ediel-värden ersätter ett godkänt mejlvärde.
create table public.metering_mail_value_differences (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  mail_value_id uuid not null,
  constraint metering_mail_value_differences_once unique (company_id, mail_value_id),
  metering_point_id uuid not null,
  period_start timestamptz not null,
  period_end timestamptz not null,
  mail_kwh numeric not null,
  ediel_kwh numeric not null,
  created_at timestamptz not null default now()
);
create index metering_mail_value_differences_point_idx on public.metering_mail_value_differences (company_id, metering_point_id, period_start);
create index metering_values_current_mail_idx on public.metering_values (company_id, metering_point_id, period_start)
  where source_system = 'mejl' and is_current;

-- Bara serverns egna funktioner läser och skriver. Personalens läsning går genom OPS, som prövar bolag och roll.
alter table public.metering_mail_settings enable row level security;
revoke all on public.metering_mail_settings from public, anon, authenticated, service_role;
grant select on public.metering_mail_settings to service_role;
create policy metering_mail_settings_service on public.metering_mail_settings for all to service_role using (true) with check (true);
alter table public.metering_request_cases enable row level security;
revoke all on public.metering_request_cases from public, anon, authenticated, service_role;
grant select on public.metering_request_cases to service_role;
create policy metering_request_cases_service on public.metering_request_cases for all to service_role using (true) with check (true);
alter table public.metering_request_case_events enable row level security;
revoke all on public.metering_request_case_events from public, anon, authenticated, service_role;
grant select on public.metering_request_case_events to service_role;
create policy metering_request_case_events_service on public.metering_request_case_events for all to service_role using (true) with check (true);
alter table public.metering_mail_proposals enable row level security;
revoke all on public.metering_mail_proposals from public, anon, authenticated, service_role;
grant select on public.metering_mail_proposals to service_role;
create policy metering_mail_proposals_service on public.metering_mail_proposals for all to service_role using (true) with check (true);
alter table public.metering_mail_deferrals enable row level security;
revoke all on public.metering_mail_deferrals from public, anon, authenticated, service_role;
grant select on public.metering_mail_deferrals to service_role;
create policy metering_mail_deferrals_service on public.metering_mail_deferrals for all to service_role using (true) with check (true);
alter table public.metering_mail_value_differences enable row level security;
revoke all on public.metering_mail_value_differences from public, anon, authenticated, service_role;
grant select on public.metering_mail_value_differences to service_role;
create policy metering_mail_value_differences_service on public.metering_mail_value_differences for all to service_role using (true) with check (true);
grant insert, update on public.metering_request_cases, public.metering_mail_proposals to service_role;
grant insert on public.metering_request_case_events to service_role;

-- Vem får handlägga? Superadmin alltid. Bolagsägarens roll ger bara läsning här; har personen
-- även en roll som handlägger mätvärden gäller den. Övriga rättigheter ändras inte.
create function public.gridex_metering_mail_superadmin_v1(p_actor_user_id uuid, p_company_id uuid)
returns boolean language sql stable security definer set search_path to 'pg_catalog' as $$
  select coalesce(p_actor_user_id is not null and public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'metering.write') and (
    exists (select 1 from public.admin_users au where au.user_id = p_actor_user_id and coalesce(au.is_active, true)
      and public.gridex_normalize_platform_role(au.role) = 'super_admin')
    or exists (select 1 from public.user_roles ur left join public.roles r on r.id = ur.role_id
      where ur.user_id = p_actor_user_id and ur.company_id is null and coalesce(ur.is_active, true) and coalesce(ur.status, 'active') = 'active'
        and public.gridex_normalize_platform_role(coalesce(ur.role, r.key, r.name)) = 'super_admin')), false)
$$;
create function public.gridex_metering_mail_can_handle_v1(p_actor_user_id uuid, p_company_id uuid)
returns boolean language sql stable security definer set search_path to 'pg_catalog' as $$
  with held as (
    select lower(coalesce(r.key, r.name)) in ('company_admin', 'company_owner', 'owner', 'tenant_admin', 'bolagsansvarig') as owner_role,
      exists (select 1 from public.role_permissions rp join public.permissions p on p.id = rp.permission_id
        where rp.role_id = r.id and coalesce(rp.effect, 'allow') = 'allow' and coalesce(p.key, p.name) = 'metering.write') as handles
    from public.user_roles ur join public.roles r on r.id = ur.role_id and coalesce(r.is_active, true)
    where ur.user_id = p_actor_user_id and ur.company_id = p_company_id and coalesce(ur.is_active, true) and coalesce(ur.status, 'active') = 'active'
  )
  select public.gridex_metering_mail_superadmin_v1(p_actor_user_id, p_company_id)
    or coalesce(public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'metering.write')
      and (not exists (select 1 from held where owner_role) or exists (select 1 from held where handles and not owner_role)
        -- Databasen tillåter en aktiv roll per person och bolag. En bolagsägare som även handlägger har därför
        -- behörigheten tilldelad personligen i bolaget.
        or exists (select 1 from public.user_permissions up left join public.permissions p on p.id = up.permission_id
          where up.user_id = p_actor_user_id and up.company_id = p_company_id and up.is_active and up.status = 'active' and up.effect = 'allow'
            and coalesce(p.key, up.permission_key) = 'metering.write')), false)
$$;

-- Riktig utsändning är avstängd för varje bolag tills superadmin slår på den.
create function public.gridex_metering_mail_set_sending_v1(p_company_id uuid, p_actor_user_id uuid, p_enabled boolean)
returns boolean language plpgsql security definer set search_path to 'pg_catalog' as $$
declare v_old boolean;
begin
  if p_enabled is null or not public.gridex_metering_mail_superadmin_v1(p_actor_user_id, p_company_id) then
    raise exception using errcode = '42501', message = 'metering_mail_forbidden'; end if;
  select sending_enabled into v_old from public.metering_mail_settings where company_id = p_company_id for update;
  insert into public.metering_mail_settings(company_id, sending_enabled, changed_by) values (p_company_id, p_enabled, p_actor_user_id)
    on conflict (company_id) do update set sending_enabled = excluded.sending_enabled, changed_by = excluded.changed_by, changed_at = now();
  insert into public.audit_logs(company_id, actor_user_id, entity_type, entity_id, action, old_values, new_values)
    values (p_company_id, p_actor_user_id, 'metering_mail_settings', p_company_id::text, 'metering_mail_sending_changed',
      jsonb_build_object('sending_enabled', coalesce(v_old, false)), jsonb_build_object('sending_enabled', p_enabled));
  return p_enabled;
end $$;

-- Lösa, öppna igen och avvisa. Ärendet raderas aldrig.
create function public.gridex_metering_mail_decide_v1(p_company_id uuid, p_case_id uuid, p_actor_user_id uuid, p_decision text, p_note text, p_proposal_id uuid default null)
returns void language plpgsql security definer set search_path to 'pg_catalog' as $$
declare c public.metering_request_cases; v_note text := nullif(btrim(left(coalesce(p_note, ''), 1000)), ''); v_message text;
begin
  if not public.gridex_metering_mail_can_handle_v1(p_actor_user_id, p_company_id) then
    raise exception using errcode = '42501', message = 'metering_mail_forbidden'; end if;
  select * into c from public.metering_request_cases where id = p_case_id and company_id = p_company_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'metering_mail_case_not_found'; end if;
  if p_decision in ('los', 'avvisa') and coalesce(length(v_note), 0) < 3 then raise exception using errcode = '23514', message = 'metering_mail_note_required'; end if;
  if p_decision = 'los' then
    if c.status = 'lost' then return; end if;
    update public.metering_request_cases set status = 'lost', step = 'klart', resolved_at = now(), resolved_by = p_actor_user_id, resolution_note = v_note,
      action_code = null, action_text = null, updated_at = clock_timestamp() where id = c.id;
    v_message := 'Ärendet löstes: ' || v_note;
  elsif p_decision = 'oppna' then
    if c.status <> 'lost' then return; end if;
    update public.metering_request_cases set status = 'behover_atgard', step = case when information_request_id is null then 'begart' else 'svar' end,
      resolved_at = null, resolved_by = null, resolution_note = null, reopened_at = now(), action_code = 'oppnat_igen',
      action_text = 'Ärendet har öppnats igen. Välj vad som ska göras.', updated_at = clock_timestamp() where id = c.id;
    v_message := 'Ärendet öppnades igen.' || coalesce(' ' || v_note, '');
  elsif p_decision = 'avvisa' then
    update public.metering_mail_proposals set status = 'avvisat', decided_at = now(), decided_by = p_actor_user_id, decision_note = v_note
      where id = p_proposal_id and case_id = c.id and company_id = p_company_id and status in ('forslag', 'kan_inte_anvandas');
    if not found then raise exception using errcode = '23514', message = 'metering_mail_proposal_not_open'; end if;
    if c.status <> 'lost' then
      update public.metering_request_cases set status = 'behover_atgard', step = 'svar', action_code = 'be_om_ny_fil',
        action_text = 'Värdena godkändes inte. Välj Be om det som saknas, så skickas en ny begäran till nätägaren.', updated_at = clock_timestamp() where id = c.id;
    end if;
    v_message := 'Värdena från mejlet avvisades: ' || v_note;
  else raise exception using errcode = '22023', message = 'metering_mail_decision_unknown'; end if;
  insert into public.metering_request_case_events(company_id, case_id, source_key, step, message, actor_user_id)
    values (p_company_id, c.id, p_decision || ':' || gen_random_uuid(), case p_decision when 'los' then 'klart' when 'avvisa' then 'granska' else 'begart' end, v_message, p_actor_user_id);
end $$;

-- Mätvärden per månad och källa för kundkortet, räknat i databasen så att tusentals kvartar inte hämtas.
create function public.gridex_metering_mail_value_sources_v1(p_company_id uuid, p_customer_id uuid)
returns jsonb language sql stable security definer set search_path to 'pg_catalog' as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.month desc, x."meteringPointId", x.source), '[]'::jsonb) from (
    select m.metering_point_id as "meteringPointId", to_char(m.period_start at time zone 'Europe/Stockholm', 'YYYY-MM') as month,
      case when m.source_system = 'mejl' then 'mejl' when m.source_ediel_message_id is not null then 'ediel' else 'annan' end as source,
      count(*)::int as count, sum(m.value_kwh)::text as kwh, min(m.period_start) as "from", max(m.period_end) as "to"
    from public.metering_values m where m.company_id = p_company_id and m.customer_id = p_customer_id and m.is_current and m.revision_status = 'current'
      and m.status is distinct from 'quarantined' and m.period_start > now() - interval '14 months' and m.value_kwh is not null
    group by 1, 2, 3 limit 300) x
$$;

-- Vad saknas fortfarande för perioden? Grövre värden än begärt räknas inte.
create function public.gridex_metering_mail_coverage_v1(p_company_id uuid, p_case_id uuid)
returns jsonb language sql stable security definer set search_path to 'pg_catalog' as $$
  with c as (select * from public.metering_request_cases where id = p_case_id and company_id = p_company_id),
  v as (
    select mv.source_system = 'mejl' as mail, tstzrange(mv.period_start, mv.period_end, '[)') as span
      from c join public.metering_values mv on mv.company_id = c.company_id and mv.metering_point_id = c.metering_point_id
     where mv.is_current and mv.revision_status = 'current' and mv.status is distinct from 'quarantined'
       and mv.period_start < c.period_end and mv.period_end > c.period_start and mv.value_kwh is not null
       and case c.resolution when 'quarter_hour' then mv.period_end - mv.period_start <= interval '15 minutes'
             when 'hour' then mv.period_end - mv.period_start <= interval '1 hour'
             when 'day' then mv.period_end - mv.period_start <= interval '25 hours' else true end
  ), left_over as (
    select tstzmultirange(tstzrange(c.period_start, c.period_end, '[)')) - coalesce((select range_agg(span) from v), '{}'::tstzmultirange) as missing,
           tstzmultirange(tstzrange(c.period_start, c.period_end, '[)')) - coalesce((select range_agg(span) from v where not mail), '{}'::tstzmultirange) as missing_ediel
      from c)
  select jsonb_build_object('complete', isempty(missing), 'edielComplete', isempty(missing_ediel),
    'missing', coalesce((select jsonb_agg(jsonb_build_array(lower(r), upper(r)) order by lower(r)) from unnest(missing) r), '[]'::jsonb)) from left_over
$$;

-- Bolaget har valt att bara göra interna utkast till fakturor. Då kontaktas aldrig nätägaren via mejl,
-- oavsett om bolagets mejl är på. Valet sparas av fakturainställningarna och tas bort när det stängs av.
create function public.gridex_metering_mail_internal_drafts_v1(p_company_id uuid)
returns boolean language sql stable security definer set search_path to 'pg_catalog' as $$
  select coalesce((select c.billing_settings #>> '{monthly_drafts,mode}' = 'internal' from public.companies c where c.id = p_company_id), false)
$$;

-- Ett enda svar på frågan om mejlet får gå. Samma prövning när det köas och när det skickas.
create function public.gridex_metering_mail_block_v1(p_company_id uuid, p_case_id uuid)
returns text language plpgsql stable security definer set search_path to 'pg_catalog' as $$
declare c public.metering_request_cases; r public.grid_owner_data_requests; v_match jsonb;
begin
  select * into c from public.metering_request_cases where id = p_case_id and company_id = p_company_id;
  if not found then return 'arende_saknas'; end if;
  if c.status = 'lost' then return 'arendet_lost'; end if;
  select * into r from public.grid_owner_data_requests where id = c.data_request_id and company_id = c.company_id
    and customer_id = c.customer_id and metering_point_id = c.metering_point_id;
  if not found then return 'arende_saknas'; end if;
  if r.status = 'cancelled' then return 'begaran_stoppad'; end if;
  if (public.gridex_metering_mail_coverage_v1(p_company_id, p_case_id) ->> 'complete')::boolean then return 'varden_finns'; end if;
  if public.gridex_metering_mail_internal_drafts_v1(p_company_id) then return 'interna_utkast'; end if;
  if exists (select 1 from public.customer_sites s where s.id = c.customer_site_id and s.company_id = c.company_id and s.protected_identity)
    or public.gridex_protected_customer_ids_v1(c.company_id) @> to_jsonb(array[c.customer_id::text]) then return 'skyddad_kund'; end if;
  v_match := public.gridex_metering_supply_period_match_v1(c.company_id, c.metering_point_id, c.period_start, c.period_end);
  if v_match ->> 'status' is distinct from 'matched' or v_match ->> 'customerId' is distinct from c.customer_id::text then return 'leverans_saknas'; end if;
  if exists (
    select 1 from public.customer_supply_periods sp join public.customer_contracts k
      on k.id = coalesce(sp.contract_id, sp.customer_contract_id) and k.company_id = sp.company_id
     where sp.id = (v_match ->> 'supplyPeriodId')::uuid
       and (k.withdrawal_requested_at is not null or k.termination_reason = 'customer_withdrawal'
         or exists (select 1 from public.customer_cases w where w.company_id = k.company_id and w.customer_id = k.customer_id
           and w.customer_contract_id = k.id and w.case_type = 'withdrawal' and w.status <> 'cancelled'))) then return 'kunden_angrat'; end if;
  if not exists (select 1 from public.metering_points p where p.id = c.metering_point_id and p.company_id = c.company_id
    and p.customer_id = c.customer_id and p.grid_owner_id is not distinct from c.grid_owner_id) then return 'natagare_andrad'; end if;
  if public.gridex_customer_processing_restricted_v1(c.company_id, c.customer_id, 'communications') then return 'behandling_begransad'; end if;
  -- Nätägaren har svarat. Inget mejl går förrän en person har valt att be om det som saknas. Det gäller även ett svar som ännu inte har lästs.
  if c.step in ('svar', 'granska') or exists (select 1 from public.manual_inbound_messages m where m.company_id = c.company_id and m.request_id = c.information_request_id
    and not exists (select 1 from public.metering_request_case_events e where e.company_id = c.company_id and e.case_id = c.id and e.source_key = 'svar:' || m.id)) then return 'svar_finns'; end if;
  return null;
end $$;

create function public.gridex_metering_mail_outbox_guard_v1() returns trigger
language plpgsql security definer set search_path to 'pg_catalog' as $$
declare c public.metering_request_cases; v_block text;
begin
  if new.request_id is null or new.status not in ('queued', 'sending') then return new; end if;
  if not exists (select 1 from public.grid_owner_information_requests q where q.id = new.request_id and q.company_id = new.company_id
    and q.request_type = 'metering_values_request') then return new; end if;
  select * into c from public.metering_request_cases where company_id = new.company_id and information_request_id = new.request_id;
  if not found then raise exception using errcode = '23514', message = 'metering_mail_case_required'; end if;
  if not coalesce((select s.sending_enabled from public.metering_mail_settings s where s.company_id = new.company_id), false) then
    raise exception using errcode = '23514', message = 'metering_mail_sending_disabled'; end if;
  if c.environment <> 'production' and new.recipient_resolution ->> 'resolution_mode' is distinct from 'safe_recipient_override' then
    raise exception using errcode = '23514', message = 'metering_mail_test_case'; end if;
  v_block := public.gridex_metering_mail_block_v1(new.company_id, c.id);
  if v_block is not null then raise exception using errcode = '23514', message = 'metering_mail_blocked:' || v_block; end if;
  return new;
end $$;
create trigger metering_mail_outbox_guard before insert or update of status, request_id, company_id on public.manual_email_outbox
  for each row execute function public.gridex_metering_mail_outbox_guard_v1();

-- En begäran om mätvärden är knuten till sitt ärende (period), inte bara till anläggningen.
-- Övriga begärandens nycklar är oförändrade.
create or replace function public.gridex_set_grid_owner_request_idempotency_key() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  if new.customer_site_id is not null and new.customer_id is not null and new.company_id is not null then
    new.idempotency_key := encode(
      extensions.digest(
        concat_ws(':',new.company_id::text,new.customer_id::text,new.customer_site_id::text,coalesce(new.request_type,'unknown'),coalesce(new.grid_owner_id::text,'unresolved'),
          case when new.request_type='metering_values_request' then nullif(new.metadata->>'metering_case_id','') end),
        'sha256'
      ),
      'hex'
    );
  end if;
  return new;
end;
$$;
create unique index grid_owner_information_requests_metering_case_uidx on public.grid_owner_information_requests (company_id, (metadata ->> 'metering_case_id'))
  where request_type = 'metering_values_request' and metadata ->> 'metering_case_id' is not null;

create function public.gridex_metering_mail_open_case_v1(p_company_id uuid, p_data_request_id uuid, p_start timestamptz, p_end timestamptz,
  p_resolution text, p_environment text, p_decision text, p_reason text)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog' as $$
declare r public.grid_owner_data_requests; c public.metering_request_cases;
begin
  if public.gridex_metering_mail_internal_drafts_v1(p_company_id) then raise exception using errcode = '23514', message = 'metering_mail_internal_drafts'; end if;
  select * into r from public.grid_owner_data_requests where id = p_data_request_id and company_id = p_company_id
    and request_scope = 'meter_values' and metering_point_id is not null;
  if not found then raise exception using errcode = 'P0002', message = 'metering_mail_request_not_found'; end if;
  insert into public.metering_request_cases(company_id, customer_id, customer_site_id, metering_point_id, grid_owner_id, data_request_id,
    environment, period_start, period_end, resolution, status, step, decision, reason_text)
  select p_company_id, r.customer_id, coalesce(r.site_id, p.customer_site_id, p.site_id), r.metering_point_id, coalesce(r.grid_owner_id, p.grid_owner_id), r.id,
    p_environment, p_start, p_end, p_resolution, 'behover_atgard', case when p_decision in ('inget_svar', 'handlaggare') then 'begart' else 'nekat' end, p_decision, p_reason
  from public.metering_points p where p.id = r.metering_point_id and p.company_id = p_company_id
  on conflict on constraint metering_request_cases_one_per_period do nothing;
  select * into c from public.metering_request_cases where company_id = p_company_id and metering_point_id = r.metering_point_id
    and period_start = p_start and period_end = p_end for update;
  if not found then raise exception using errcode = 'P0002', message = 'metering_mail_point_not_found'; end if;
  if c.customer_id <> r.customer_id then raise exception using errcode = '23514', message = 'metering_mail_customer_mismatch'; end if;
  insert into public.metering_request_case_events(company_id, case_id, source_key, step, message, occurred_at)
    values (p_company_id, c.id, 'begart:' || r.id, 'begart', 'Mätvärden begärdes av nätägaren.', coalesce(r.sent_at, r.requested_at, now()))
    on conflict do nothing;
  return to_jsonb(c);
end $$;

-- Verifierade nej och obesvarade begäranden som inte har registrerats än.
-- Bolagen turas om, så att ett bolag med många begäranden aldrig stänger ute de andra.
create function public.gridex_metering_mail_candidates_v1(p_limit integer)
returns jsonb language sql stable security definer set search_path to 'pg_catalog' as $$
  with sent as (
    select m.id, m.company_id, m.environment, m.ack_outcome, m.related_message_id, coalesce(m.message_sent_at, m.created_at) as sent_at,
      coalesce(m.grid_owner_data_request_id, (select o.source_id from public.outbound_requests o where o.id = m.outbound_request_id
        and o.company_id = m.company_id and o.source_type = 'grid_owner_data_request')) as request_id
    from public.ediel_messages m
    where m.direction = 'outbound' and m.message_family = 'UTILTS' and m.message_code = 'E73' and m.company_id is not null
      and m.created_at > now() - interval '120 days'
      and not public.gridex_metering_mail_internal_drafts_v1(m.company_id)
  ), refused as (
    select s.company_id, s.request_id, s.environment, a.id as answer_id, a.message_family as answer_family, a.raw_payload as answer_raw,
      coalesce(a.message_received_at, a.created_at) as at, s.sent_at
    from sent s join public.ediel_messages a on a.id = s.related_message_id and a.company_id = s.company_id and a.direction = 'inbound'
      and a.environment = s.environment and a.message_family in ('APERAK', 'CONTRL', 'UTILTS_ERR')
    join public.grid_owner_data_requests r on r.id = s.request_id and r.company_id = s.company_id and r.request_scope = 'meter_values'
      and r.metering_point_id is not null and r.status <> 'cancelled'
    where s.ack_outcome = 'negative'
      and not exists (select 1 from public.metering_request_case_events e where e.company_id = s.company_id and e.source_key = 'nej:' || a.id)
      and not exists (select 1 from public.metering_mail_deferrals d where d.company_id = s.company_id and d.request_id = s.request_id and d.source_key = 'nej:' || a.id and d.retry_at > now())
    order by row_number() over (partition by s.company_id order by coalesce(a.message_received_at, a.created_at), a.id), at limit p_limit
  ), rejected_file as (
    -- Nätägaren svarade, men filen eller en del av den kunde inte godkännas. Ärendet skapas när filen besvaras.
    select i.company_id, r.id as request_id, i.environment, i.source_message_id as answer_id, 'FIL'::text as answer_family, null::text as answer_raw,
      i.created_at as at, coalesce(r.sent_at, r.created_at) as sent_at
    from public.ediel_unresolved_items i join public.grid_owner_data_requests r on r.id::text = i.extracted_identifiers ->> 'dataRequestId'
      and r.company_id = i.company_id and r.request_scope = 'meter_values' and r.metering_point_id is not null and r.status <> 'cancelled'
    where i.extracted_identifiers ->> 'reason' = 'e66_request_series_rejected' and i.status in ('open', 'manual_review', 'in_review') and i.source_message_id is not null
      and not public.gridex_metering_mail_internal_drafts_v1(i.company_id)
      and not exists (select 1 from public.metering_request_case_events e where e.company_id = i.company_id and e.source_key = 'nej:' || i.source_message_id)
      and not exists (select 1 from public.metering_mail_deferrals d where d.company_id = i.company_id and d.request_id = r.id and d.source_key = 'nej:' || i.source_message_id and d.retry_at > now())
    order by row_number() over (partition by i.company_id order by i.created_at, i.id), i.created_at limit p_limit
  ), silent as (
    select * from (select distinct on (r.id) r.company_id, r.id as request_id, s.environment, null::uuid as answer_id, null::text as answer_family, null::text as answer_raw,
      null::timestamptz as at, s.sent_at
    from public.grid_owner_data_requests r join sent s on s.request_id = r.id and s.company_id = r.company_id
    where r.request_scope = 'meter_values' and r.metering_point_id is not null and r.status = 'sent' and s.ack_outcome is distinct from 'negative'
      and s.sent_at < now() - interval '5 days'
      and not exists (select 1 from public.metering_request_cases c where c.company_id = r.company_id and c.data_request_id = r.id)
      and not exists (select 1 from public.metering_mail_deferrals d where d.company_id = r.company_id and d.request_id = r.id and d.source_key = 'tyst' and d.retry_at > now())
    order by r.id, s.sent_at desc) q
    order by row_number() over (partition by q.company_id order by q.sent_at, q.request_id), q.sent_at limit p_limit
  )
  select coalesce(jsonb_agg(to_jsonb(x) || jsonb_build_object('request', to_jsonb(r)) order by x.at nulls last, x.sent_at), '[]'::jsonb)
  from (select * from refused union all select * from rejected_file union all select * from silent) x
  join public.grid_owner_data_requests r on r.id = x.request_id and r.company_id = x.company_id
$$;

-- Första försöket görs om efter en timme, sedan allt glesare och högst en gång per dygn.
create function public.gridex_metering_mail_defer_v1(p_company_id uuid, p_data_request_id uuid, p_source_key text, p_unreadable boolean)
returns integer language sql security definer set search_path to 'pg_catalog' as $$
  insert into public.metering_mail_deferrals as d (company_id, request_id, source_key, retry_at)
  select r.company_id, r.id, p_source_key, now() + case when p_unreadable then interval '24 hours' else interval '1 hour' end
    from public.grid_owner_data_requests r where r.id = p_data_request_id and r.company_id = p_company_id
  on conflict (company_id, request_id, source_key) do update set attempts = d.attempts + 1,
    retry_at = now() + case when p_unreadable then interval '24 hours' else least(interval '1 hour' * power(2, least(d.attempts, 5)), interval '24 hours') end
  returning attempts
$$;

-- Avvisande svar som bara stoppade utskicket lämnade begäran öppen. Den ska också visa nej.
create function public.gridex_metering_mail_mark_refused_v1(p_company_id uuid, p_case_id uuid, p_data_request_id uuid, p_reason text)
returns void language sql security definer set search_path to 'pg_catalog' as $$
  update public.grid_owner_data_requests r set status = 'failed', failed_at = coalesce(r.failed_at, now()), failure_reason = p_reason, updated_at = now()
  where r.id = p_data_request_id and r.company_id = p_company_id and r.status in ('pending', 'sent', 'failed')
    and coalesce(r.response_payload ->> 'e66CoverageState', '') not in ('complete', 'partial', 'unverified')
    and exists (select 1 from public.metering_request_cases c where c.id = p_case_id and c.company_id = p_company_id and c.metering_point_id = r.metering_point_id)
$$;

-- Godkännande av ett förslag. Allt eller inget; bara det som personen såg.
create function public.gridex_approve_metering_mail_proposal_v1(p_company_id uuid, p_proposal_id uuid, p_actor_user_id uuid, p_rows_hash text)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog' as $$
declare p public.metering_mail_proposals; c public.metering_request_cases; v_row jsonb; v_start timestamptz; v_end timestamptz;
  v_saved integer := 0; v_skipped integer := 0; v_match jsonb; v_cover jsonb; v_direction text; v_point public.metering_points;
begin
  if not public.gridex_metering_mail_can_handle_v1(p_actor_user_id, p_company_id) then
    raise exception using errcode = '42501', message = 'metering_mail_forbidden'; end if;
  -- Samma ordning som när nätägarens egna värden sparas, så att de aldrig korsar varandra.
  perform gridex_utilts_binding.lock_storage_graph_v1();
  select * into p from public.metering_mail_proposals where id = p_proposal_id and company_id = p_company_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'metering_mail_proposal_not_found'; end if;
  select * into strict c from public.metering_request_cases where id = p.case_id and company_id = p_company_id for update;
  if p.status = 'godkant' then return jsonb_build_object('saved', 0, 'already', true); end if;
  if p.status <> 'forslag' or p.rows_hash is distinct from p_rows_hash or jsonb_array_length(p.value_rows) = 0
    or exists (select 1 from jsonb_array_elements(p.issues) i where i ->> 'severity' = 'stopp') then
    raise exception using errcode = '23514', message = 'metering_mail_proposal_not_approvable'; end if;
  v_match := public.gridex_metering_supply_period_match_v1(p_company_id, c.metering_point_id, c.period_start, c.period_end);
  if v_match ->> 'status' is distinct from 'matched' or v_match ->> 'customerId' is distinct from c.customer_id::text then
    raise exception using errcode = '23514', message = 'metering_mail_supply_missing'; end if;
  select * into strict v_point from public.metering_points where id = c.metering_point_id and company_id = p_company_id;
  v_direction := case when coalesce(v_point.product_direction, v_point.measurement_type) = 'production' then 'production' else 'consumption' end;
  for v_row in select value from jsonb_array_elements(p.value_rows) loop
    v_start := (v_row ->> 'start')::timestamptz; v_end := (v_row ->> 'end')::timestamptz;
    if v_start < c.period_start or v_end > c.period_end or v_end <= v_start or (v_row ->> 'kwh')::numeric is null then
      raise exception using errcode = '23514', message = 'metering_mail_row_invalid'; end if;
    -- Nätägarens Ediel-värden går alltid före.
    if exists (select 1 from public.metering_values m where m.company_id = p_company_id and m.metering_point_id = c.metering_point_id and m.is_current
      and m.source_system is distinct from 'mejl' and m.status is distinct from 'quarantined' and m.period_start < v_end and m.period_end > v_start) then
      v_skipped := v_skipped + 1; continue; end if;
    if exists (select 1 from public.metering_values m where m.company_id = p_company_id and m.metering_point_id = c.metering_point_id and m.is_current
      and m.source_system = 'mejl' and m.period_start < v_end and m.period_end > v_start and (m.period_start, m.period_end) <> (v_start, v_end)) then
      raise exception using errcode = '23514', message = 'metering_mail_overlap'; end if;
    perform public.gridex_ingest_metering_value_atomic(jsonb_build_object(
      'company_id', p_company_id, 'customer_id', c.customer_id, 'site_id', coalesce(v_point.site_id, v_point.customer_site_id),
      'customer_site_id', coalesce(v_point.customer_site_id, v_point.site_id), 'metering_point_id', c.metering_point_id, 'grid_owner_id', c.grid_owner_id,
      'source_request_id', c.data_request_id, 'reading_type', v_direction, 'direction', v_direction, 'unit', 'kWh', 'value_kwh', v_row ->> 'kwh',
      'quality_code', null, 'read_at', v_end, 'period_start', v_start, 'period_end', v_end, 'source_system', 'mejl',
      'source_transaction_reference', 'mejl:' || p.id, 'resolution', case c.resolution when 'quarter_hour' then 'PT15M' when 'hour' then 'PT60M' when 'day' then 'P1D' else 'P1M' end,
      'canonical_dedupe_key', concat_ws('|', p_company_id, c.metering_point_id, to_char(v_start at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        to_char(v_end at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), v_direction, 'mejl'),
      'raw_payload', jsonb_build_object('source', 'mejl', 'proposalId', p.id, 'caseId', c.id, 'inboundMessageId', p.inbound_message_id, 'fileSha256', p.file_sha256, 'fileName', p.file_name),
      'created_by', p_actor_user_id));
    v_saved := v_saved + 1;
  end loop;
  update public.metering_mail_proposals set status = 'godkant', decided_at = now(), decided_by = p_actor_user_id where id = p.id;
  insert into public.metering_request_case_events(company_id, case_id, source_key, step, message, actor_user_id)
    values (p_company_id, c.id, 'godkant:' || p.id, 'granska', v_saved || ' värden från mejl godkändes.' ||
      case when v_skipped > 0 then ' ' || v_skipped || ' hoppades över eftersom nätägarens egna värden redan finns.' else '' end, p_actor_user_id)
    on conflict do nothing;
  v_cover := public.gridex_metering_mail_coverage_v1(p_company_id, c.id);
  if (v_cover ->> 'complete')::boolean then
    update public.metering_request_cases set status = 'lost', step = 'klart', resolved_at = now(), resolved_by = p_actor_user_id,
      action_code = null, action_text = null, resolution_note = 'Värdena från mejlet är godkända.', reopened_at = null, updated_at = clock_timestamp() where id = c.id;
    -- Mejlbegäran avslutas i samma steg, så att ingen påminnelse kan gå efter godkännandet.
    update public.manual_email_outbox set status = 'failed', last_error_code = 'metering_case_stopped', next_attempt_at = null, updated_at = now()
      where company_id = p_company_id and request_id = c.information_request_id and status in ('queued', 'blocked_tenant_state');
    update public.grid_owner_information_requests set status = 'completed', dispatch_status = 'completed', completed_at = now(), next_follow_up_at = null, updated_at = now()
      where company_id = p_company_id and id = c.information_request_id and status not in ('completed', 'cancelled');
  else
    update public.metering_request_cases set status = 'behover_atgard', step = 'granska', action_code = 'delar_saknas',
      action_text = 'Värden saknas fortfarande för delar av perioden. Välj Be om det som saknas, så skickas en ny begäran till nätägaren.', resolved_at = null, resolved_by = null, updated_at = clock_timestamp() where id = c.id;
  end if;
  return jsonb_build_object('saved', v_saved, 'skipped', v_skipped, 'complete', v_cover -> 'complete');
end $$;

-- Nätägarens Ediel-värde ersätter godkända mejlvärden först när det täcker hela mejlvärdets tid.
create function public.gridex_metering_mail_replaced_by_ediel_v1() returns trigger
language plpgsql security definer set search_path to 'pg_catalog' as $$
declare m record; v_kwh numeric; v_span tstzmultirange;
begin
  for m in select * from public.metering_values x where x.company_id = new.company_id and x.metering_point_id = new.metering_point_id
      and x.source_system = 'mejl' and x.is_current and x.direction = new.direction and x.period_start < new.period_end and x.period_end > new.period_start
      order by x.period_start for update loop
    select range_agg(tstzrange(e.period_start, e.period_end, '[)')), sum(e.value_kwh) into v_span, v_kwh
      from public.metering_values e where e.company_id = new.company_id and e.metering_point_id = new.metering_point_id and e.is_current
        and e.direction = m.direction and e.source_ediel_message_id is not null and e.status is distinct from 'quarantined'
        and e.period_start < m.period_end and e.period_end > m.period_start;
    if v_span is null or not v_span @> tstzrange(m.period_start, m.period_end, '[)') then continue; end if;
    if new.period_start < m.period_start or new.period_end > m.period_end then
      -- Ett grövre Ediel-värde jämförs mot summan av mejlvärdena och skrivs på varje rad med sin andel.
      select new.value_kwh * extract(epoch from m.period_end - m.period_start)::numeric / extract(epoch from new.period_end - new.period_start)::numeric into v_kwh;
    end if;
    update public.metering_values set is_current = false, value_status = 'replaced', revision_status = 'replaced', replaced_by_value_id = new.id,
      correction_reason = 'Nätägarens Ediel-värde ersatte värdet från mejl.' where id = m.id;
    update public.normalized_metering_values set revision_status = 'replaced', status = 'replaced', replaced_by_value_id = new.id, updated_at = now()
      where company_id = new.company_id and source_metering_value_id = m.id and revision_status = 'current';
    insert into public.metering_mail_value_differences(company_id, mail_value_id, metering_point_id, period_start, period_end, mail_kwh, ediel_kwh)
      values (new.company_id, m.id, new.metering_point_id, m.period_start, m.period_end, m.value_kwh, v_kwh) on conflict (company_id, mail_value_id) do nothing;
  end loop;
  return null;
end $$;
create trigger metering_mail_replaced_by_ediel after insert on public.metering_values for each row
  when (new.source_ediel_message_id is not null and new.is_current and new.status is distinct from 'quarantined')
  execute function public.gridex_metering_mail_replaced_by_ediel_v1();

-- Ärendet om en fil som inte godkändes stängs först när hela perioden har värden, oavsett hur de kom.
create function public.gridex_metering_mail_close_rejected_files_v1()
returns integer language sql security definer set search_path to 'pg_catalog' as $$
  with done as (
    update public.ediel_unresolved_items i set status = 'resolved', resolution_status = 'values_received', resolved_at = now(), updated_at = now()
    from public.metering_request_case_events e
    where i.extracted_identifiers ->> 'reason' = 'e66_request_series_rejected' and i.status in ('open', 'manual_review', 'in_review')
      and e.company_id = i.company_id and e.source_key = 'nej:' || i.source_message_id
      and (public.gridex_metering_mail_coverage_v1(e.company_id, e.case_id) ->> 'complete')::boolean
    returning 1)
  select count(*)::integer from done
$$;

-- Bara nycklar över bolagsgränsen. Själva ärendena läses sedan bolag för bolag.
create function public.gridex_metering_mail_open_cases_v1(p_limit integer)
returns jsonb language sql stable security definer set search_path to 'pg_catalog' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'company_id', c.company_id) order by c.checked_at nulls first, c.id), '[]'::jsonb)
  from (select id, company_id, checked_at from public.metering_request_cases where status <> 'lost'
    order by checked_at nulls first, id limit least(greatest(p_limit, 1), 1000)) c
$$;
create function public.gridex_metering_mail_case_companies_v1()
returns jsonb language sql stable security definer set search_path to 'pg_catalog' as $$
  select coalesce(jsonb_agg(jsonb_build_object('company_id', c.company_id)), '[]'::jsonb)
  from (select distinct company_id from public.metering_request_cases) c
$$;

insert into public.platform_table_classification(table_name, kind, rationale, null_company_meaning, classified_by) values
  ('metering_mail_settings', 'tenant', 'Whether the company may send metering value requests by mail.', null, 'migration:20270120679850'),
  ('metering_request_cases', 'tenant', 'One case per metering point and period when metering values were refused or not answered.', null, 'migration:20270120679850'),
  ('metering_request_case_events', 'tenant', 'What happened in each metering value case.', null, 'migration:20270120679850'),
  ('metering_mail_proposals', 'tenant', 'Metering values read from a mail reply, waiting for or holding a decision by staff.', null, 'migration:20270120679850'),
  ('metering_mail_deferrals', 'tenant', 'When a request that could not be handled is tried again.', null, 'migration:20270120679850'),
  ('metering_mail_value_differences', 'tenant', 'The difference when the grid owner''s own value replaced a value from mail.', null, 'migration:20270120679850')
on conflict (table_name) do nothing;

do $grants$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'
    and (p.proname like 'gridex\_metering\_mail\_%' or p.proname = 'gridex_approve_metering_mail_proposal_v1') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $grants$;
