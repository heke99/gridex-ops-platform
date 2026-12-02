-- Ported from PR #944 (finding 20261029-3f1a8ab1/claude-track5/002), FK part only.
-- The canonical schema already carries the partner/health columns and indexes,
-- but webhook_subscriptions.api_client_id still references
-- integration_api_clients(id) alone, so a subscription can point at another
-- tenant's API client. Replace the global FK with the tenant-composite FK on
-- (company_id, api_client_id) -> integration_api_clients(company_id, id),
-- backed by integration_api_clients_company_id_id_uidx. ON DELETE SET NULL
-- clears only api_client_id. Forward-only and idempotent.

do $$
declare
  v_legacy record;
begin
  for v_legacy in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.webhook_subscriptions'::regclass
      and c.contype = 'f'
      and c.confrelid = 'public.integration_api_clients'::regclass
      and c.conname <> 'webhook_subscriptions_company_api_client_fkey'
      and c.conkey = array[(
        select a.attnum from pg_attribute a
        where a.attrelid = 'public.webhook_subscriptions'::regclass and a.attname = 'api_client_id'
      )]::smallint[]
  loop
    execute format('alter table public.webhook_subscriptions drop constraint %I', v_legacy.conname);
  end loop;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.webhook_subscriptions'::regclass
      and conname = 'webhook_subscriptions_company_api_client_fkey'
  ) then
    alter table public.webhook_subscriptions
      add constraint webhook_subscriptions_company_api_client_fkey
      foreign key (company_id, api_client_id)
      references public.integration_api_clients(company_id, id)
      on delete set null (api_client_id)
      not valid;
  end if;
end
$$;

-- Validated separately: an existing cross-tenant link fails the migration
-- instead of staying undetected.
alter table public.webhook_subscriptions
  validate constraint webhook_subscriptions_company_api_client_fkey;
