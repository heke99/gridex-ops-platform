-- /teckna-avtal has no login and no API client, so integration_api_rate_limit_check (which needs an
-- active API client) never covered it: one source could fill a company with draft customers and
-- review tasks. Same fixed-window counter, per company, form and hashed network address.
-- The counters hold no address, only its digest, and are removed after two hours.

begin;

create table if not exists public.public_form_rate_limit_buckets (
  company_id uuid not null references public.companies(id) on delete cascade,
  form text not null check (form in ('external_contract')),
  source_key text not null check (source_key ~ '^[0-9a-f]{64}$'),
  window_started_at timestamptz not null,
  request_count integer not null default 0 check (request_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (company_id, form, source_key, window_started_at)
);
create index if not exists public_form_rate_limit_buckets_window_idx on public.public_form_rate_limit_buckets(window_started_at);

alter table public.public_form_rate_limit_buckets enable row level security;
alter table public.public_form_rate_limit_buckets force row level security;
revoke all on table public.public_form_rate_limit_buckets from public, anon, authenticated, service_role;
comment on table public.public_form_rate_limit_buckets is
  'Short-lived counters for public forms without login. Written only by gridex_public_form_rate_limit_check_v1.';

create or replace function public.gridex_public_form_rate_limit_check_v1(
  p_company_id uuid, p_form text, p_source_key text, p_limit integer, p_window_seconds integer default 3600
) returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'pg_temp'
as $function$
declare
  v_window integer := greatest(1, least(coalesce(p_window_seconds, 3600), 3600));
  v_start timestamptz;
  v_count integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'public_form_rate_limit_service_role_required';
  end if;
  if p_company_id is null or p_form is null or p_source_key is null or coalesce(p_limit, 0) <= 0 then
    raise exception using errcode = '22023', message = 'public_form_rate_limit_input_invalid';
  end if;
  v_start := to_timestamp(floor(extract(epoch from clock_timestamp()) / v_window) * v_window);
  insert into public.public_form_rate_limit_buckets as b (company_id, form, source_key, window_started_at, request_count, updated_at)
  values (p_company_id, p_form, p_source_key, v_start, 1, clock_timestamp())
  on conflict (company_id, form, source_key, window_started_at)
  do update set request_count = b.request_count + 1, updated_at = clock_timestamp()
  returning b.request_count into v_count;
  if v_count = 1 then
    delete from public.public_form_rate_limit_buckets where window_started_at < clock_timestamp() - interval '2 hours';
  end if;
  return jsonb_build_object('allowed', v_count <= p_limit, 'request_count', v_count, 'limit', p_limit,
    'reset_at', v_start + make_interval(secs => v_window));
end $function$;

revoke all on function public.gridex_public_form_rate_limit_check_v1(uuid, text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.gridex_public_form_rate_limit_check_v1(uuid, text, text, integer, integer) to service_role;

commit;
