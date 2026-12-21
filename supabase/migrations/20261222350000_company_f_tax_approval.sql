-- F-skatt per bolag (owner decision A, 2026-12-19).
--
-- Each company records whether it is "Godkänd för F-skatt", with an optional
-- approval date and verification note (for example "Kontrollerad mot
-- Skatteverket 2026-12-19"). NULL means "not set": the Capway seller details
-- then still fall back to the old connection setting `seller_f_tax_approved`
-- (lib/integrations/billing/capway/seller.ts). FALSE is an explicit "not
-- approved" and overrides that fallback.
--
-- F-skatt belongs to the legal entity. A workspace (legal_company_id set)
-- always mirrors its legal owner's values: a BEFORE trigger copies them onto
-- the workspace row, and an AFTER trigger on the owner propagates changes to
-- its workspaces. A workspace row can therefore never carry its own F-skatt
-- value, and the Capway issuer (the workspace row overlaid with the owner's
-- legal fields) prints the owner's approval.
--
-- Authenticated users only hold SELECT on public.companies; the staff action
-- writes through the service role after its company-settings guard.
begin;
set local lock_timeout = '3s';

alter table public.companies
  add column if not exists f_tax_approved boolean,
  add column if not exists f_tax_approved_on date,
  add column if not exists f_tax_verification_note text;

alter table public.companies
  drop constraint if exists companies_f_tax_note_length_check,
  add constraint companies_f_tax_note_length_check
    check (f_tax_verification_note is null or char_length(f_tax_verification_note) <= 500),
  drop constraint if exists companies_f_tax_date_requires_approval_check,
  add constraint companies_f_tax_date_requires_approval_check
    check (f_tax_approved_on is null or f_tax_approved is true);

comment on column public.companies.f_tax_approved is
  'Godkänd för F-skatt. NULL = inte angivet (Capway-anslutningens gamla inställning används som reserv), FALSE = uttryckligen inte godkänd. Arbetsytor speglar juridisk ägare.';
comment on column public.companies.f_tax_approved_on is
  'Datum då F-skattegodkännandet gäller från eller kontrollerades (valfritt).';
comment on column public.companies.f_tax_verification_note is
  'Valfri anteckning om hur F-skattegodkännandet verifierades.';

create or replace function public.gridex_company_f_tax_mirror_owner_v1()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_owner record;
begin
  if new.legal_company_id is null then
    return new;
  end if;
  select c.f_tax_approved, c.f_tax_approved_on, c.f_tax_verification_note
    into v_owner
    from public.companies c
   where c.id = new.legal_company_id;
  if found then
    new.f_tax_approved := v_owner.f_tax_approved;
    new.f_tax_approved_on := v_owner.f_tax_approved_on;
    new.f_tax_verification_note := v_owner.f_tax_verification_note;
  else
    new.f_tax_approved := null;
    new.f_tax_approved_on := null;
    new.f_tax_verification_note := null;
  end if;
  return new;
end;
$$;

create or replace function public.gridex_company_f_tax_propagate_to_workspaces_v1()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.legal_company_id is null and (
       new.f_tax_approved is distinct from old.f_tax_approved
    or new.f_tax_approved_on is distinct from old.f_tax_approved_on
    or new.f_tax_verification_note is distinct from old.f_tax_verification_note) then
    update public.companies w
       set f_tax_approved = new.f_tax_approved,
           f_tax_approved_on = new.f_tax_approved_on,
           f_tax_verification_note = new.f_tax_verification_note
     where w.legal_company_id = new.id;
  end if;
  return null;
end;
$$;

revoke all on function public.gridex_company_f_tax_mirror_owner_v1() from public, anon, authenticated;
revoke all on function public.gridex_company_f_tax_propagate_to_workspaces_v1() from public, anon, authenticated;

drop trigger if exists companies_f_tax_mirror_owner on public.companies;
create trigger companies_f_tax_mirror_owner
  before insert or update of f_tax_approved, f_tax_approved_on, f_tax_verification_note, legal_company_id
  on public.companies
  for each row execute function public.gridex_company_f_tax_mirror_owner_v1();

drop trigger if exists companies_f_tax_propagate_to_workspaces on public.companies;
create trigger companies_f_tax_propagate_to_workspaces
  after update of f_tax_approved, f_tax_approved_on, f_tax_verification_note
  on public.companies
  for each row execute function public.gridex_company_f_tax_propagate_to_workspaces_v1();

-- Existing workspaces take their owner's (still NULL) values.
update public.companies w
   set f_tax_approved = o.f_tax_approved
  from public.companies o
 where w.legal_company_id = o.id
   and w.f_tax_approved is distinct from o.f_tax_approved;

commit;
