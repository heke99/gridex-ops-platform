-- Kundresan: en signerad fullmakt kan omfatta flera av kundens anläggningar, men samma dokument kunde bara
-- registreras en gång per kund. Andra anläggningen nekades (23505) och avtalet blev kvar som ej signerat.
-- Dubblettskyddet gäller nu per anläggning. Fortfarande nekas:
--   samma dokument två gånger för samma anläggning,
--   samma dokument både för hela kunden och för en enskild anläggning,
--   ett dokument som redan är återkallat eller på annat sätt avslutat: det får inte nytt liv på en annan anläggning.
drop index if exists public.ux_poa_company_customer_document_hash;
create unique index ux_poa_company_customer_document_hash
  on public.powers_of_attorney (company_id, customer_id, document_hash,
    (coalesce(customer_site_id, site_id, '00000000-0000-0000-0000-000000000000'::uuid)))
  where document_hash is not null;

create or replace function gridex_private.poa_document_per_facility_v1()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_site uuid := coalesce(new.customer_site_id, new.site_id);
begin
  if new.document_hash is null or new.customer_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.document_hash is not distinct from old.document_hash
     and v_site is not distinct from coalesce(old.customer_site_id, old.site_id) then
    return new;
  end if;

  -- Two registrations of the same document at the same time are checked one after the other.
  perform pg_advisory_xact_lock(hashtextextended('poa-document:' || new.company_id::text || ':' || new.customer_id::text || ':' || new.document_hash, 0));

  if exists (
    select 1 from public.powers_of_attorney p
     where p.company_id = new.company_id and p.customer_id = new.customer_id and p.document_hash = new.document_hash and p.id <> new.id
       and (p.revoked_at is not null or lower(btrim(coalesce(p.status, ''))) in ('revoked', 'annulled', 'replaced', 'superseded', 'expired', 'rejected'))
  ) then
    raise exception using errcode = '23514', message = 'power_of_attorney_document_ended',
      detail = 'The document belongs to a fullmakt that has ended. A new fullmakt is required.';
  end if;

  if exists (
    select 1 from public.powers_of_attorney p
     where p.company_id = new.company_id and p.customer_id = new.customer_id and p.document_hash = new.document_hash and p.id <> new.id
       and (v_site is null or coalesce(p.customer_site_id, p.site_id) is null)
  ) then
    raise exception using errcode = '23505', constraint = 'ux_poa_company_customer_document_hash',
      message = 'power_of_attorney_document_already_registered',
      detail = 'The document is already registered for the whole customer or for a single facility.';
  end if;
  return new;
end;
$$;
revoke all on function gridex_private.poa_document_per_facility_v1() from public, anon, authenticated;

drop trigger if exists powers_of_attorney_document_per_facility_tg on public.powers_of_attorney;
create trigger powers_of_attorney_document_per_facility_tg
  before insert or update of document_hash, customer_site_id, site_id on public.powers_of_attorney
  for each row execute function gridex_private.poa_document_per_facility_v1();
