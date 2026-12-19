-- Company customer-service sender per company (owner decision B, 2026-12-19).
--
-- public.company_email_settings already holds each company's own sender name,
-- sender address, reply-to and the provider domain verification
-- (lib/email/companyEmailSettings.ts, lib/email/domainVerification.ts). The
-- application sends from it only when the domain is verified and otherwise
-- falls back to the platform sender. This migration makes the database refuse
-- the states in which a company could send as an address that is not its own
-- verified one:
--
--   1. Domain and sender address are stored trimmed and in lower case.
--   2. Changing the domain resets any started or completed verification
--      (not_started, no verified_at/provider domain id, platform fallback).
--   3. A verified row's sender address must lie on its verified domain.
--   4. A domain that another company (outside the same legal entity:
--      coalesce(legal_company_id, id)) has under verification or verified
--      cannot be put under verification or verified. Without this a second
--      company could adopt an already verified provider domain and send as
--      the first company. Serialised per domain with an advisory lock.
--   5. Signed-in users (anon/authenticated, i.e. direct PostgREST writes) may
--      not start or complete a verification or set the provider domain id:
--      only the server, after the provider has answered, does that.
--
-- Existing rows are not rewritten. A pre-existing conflicting row is only
-- refused when it is written next (for example at the next verification
-- check), never silently changed.
begin;
set local lock_timeout = '3s';

create or replace function public.gridex_company_email_sender_identity_guard_v1()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_signed_in boolean := current_user in ('anon', 'authenticated');
  v_domain_changed boolean;
  v_claim boolean;
begin
  new.domain := nullif(lower(btrim(coalesce(new.domain, ''))), '');
  new.sender_email := nullif(lower(btrim(coalesce(new.sender_email, ''))), '');

  v_domain_changed := tg_op = 'UPDATE' and new.domain is distinct from old.domain;

  if v_domain_changed and new.verification_status in ('pending_dns', 'verified', 'failed')
     and new.verified_at is not distinct from old.verified_at
     and new.provider_domain_id is not distinct from old.provider_domain_id then
    new.verification_status := 'not_started';
    new.verified_at := null;
    new.provider_domain_id := null;
    if new.sender_mode = 'verified_domain' then
      new.sender_mode := 'fallback_platform_sender';
    end if;
  end if;

  v_claim := new.verification_status in ('pending_dns', 'verified') and (
    tg_op = 'INSERT' or v_domain_changed or new.verification_status is distinct from old.verification_status);

  if v_signed_in and (
       (v_claim)
    or (tg_op = 'INSERT' and new.provider_domain_id is not null)
    or (tg_op = 'UPDATE' and new.provider_domain_id is distinct from old.provider_domain_id and new.provider_domain_id is not null)
    or (tg_op = 'UPDATE' and new.verified_at is distinct from old.verified_at and new.verified_at is not null)
    or (new.sender_mode = 'verified_domain' and (tg_op = 'INSERT' or old.sender_mode is distinct from 'verified_domain'))) then
    raise exception using errcode = '42501', message = 'company_email_verification_server_only';
  end if;

  if new.verification_status = 'verified' and (
       new.domain is null or new.sender_email is null
    or split_part(new.sender_email, '@', 2) is distinct from new.domain) then
    raise exception using errcode = '23514', message = 'company_email_sender_outside_verified_domain';
  end if;

  if v_claim and new.domain is not null then
    perform pg_advisory_xact_lock(hashtextextended('company_email_domain:' || new.domain, 0));
    if exists (
      select 1
        from public.company_email_settings s
        join public.companies other on other.id = s.company_id
        join public.companies mine on mine.id = new.company_id
       where s.domain = new.domain
         and s.company_id <> new.company_id
         and s.verification_status in ('pending_dns', 'verified')
         and coalesce(other.legal_company_id, other.id) <> coalesce(mine.legal_company_id, mine.id)
    ) then
      raise exception using errcode = '23505', message = 'company_email_domain_claimed_by_other_company';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.gridex_company_email_sender_identity_guard_v1() from public, anon, authenticated;

drop trigger if exists company_email_settings_sender_identity_guard on public.company_email_settings;
create trigger company_email_settings_sender_identity_guard
  before insert or update on public.company_email_settings
  for each row execute function public.gridex_company_email_sender_identity_guard_v1();

create index if not exists company_email_settings_domain_claim_idx
  on public.company_email_settings (domain)
  where domain is not null and verification_status in ('pending_dns', 'verified');

commit;
