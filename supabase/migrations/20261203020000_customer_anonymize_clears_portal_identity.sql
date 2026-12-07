-- GDPR erasure (owner decision 2026-12-02, docs/gdpr/erasure-flow.md).
--
-- gridex_anonymize_customer_v1 (20261002214000) was never called and had two
-- defects:
--   1. It set customer_portal_accounts.verified_identity_snapshot to NULL,
--      a NOT NULL column, so it failed for every customer with a portal account.
--   2. It left personal data behind: customer_portal_identities.email and the
--      verified identifier hash, customer_internal_notes.note, and the free
--      metadata/reason fields on the customer and its contacts, addresses,
--      portal accounts and identities.
--
-- This forward keeps the signature, grants, every gate (service role, tenant,
-- legal hold, active customer, ongoing supply, unsettled invoices, retention
-- period) and the audit row. It additionally clears the fields above. An
-- already anonymised customer whose personal fields came back (for example a
-- row restored from a backup) is scrubbed again; the original anonymized_at and
-- anonymized_by are kept. customers.metadata is emptied in the same UPDATE, so
-- the partner customer-event trigger does not emit for the anonymisation.
-- Accounting and evidence tables are still not modified.

create or replace function public.gridex_anonymize_customer_v1(
  p_company_id uuid,
  p_customer_id uuid,
  p_actor_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'extensions', 'pg_catalog', 'pg_temp'
as $function$
declare
  v_customer public.customers%rowtype;
  v_retention_until date;
  v_label text := 'Anonymiserad kund';
  v_rescrub boolean := false;
  p_today date := current_date;
begin
  if auth.role() <> 'service_role' then
    raise exception using errcode = '42501', message = 'customer_anonymize_service_role_required';
  end if;
  if p_company_id is null or p_customer_id is null or p_actor_user_id is null then
    raise exception using errcode = '22023', message = 'customer_anonymize_payload_invalid';
  end if;

  select * into v_customer
  from public.customers
  where id = p_customer_id and company_id = p_company_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'customer_not_found_for_tenant';
  end if;

  if v_customer.anonymized_at is not null then
    v_rescrub := v_customer.first_name is not null or v_customer.last_name is not null
      or v_customer.personal_number is not null or v_customer.identity_number is not null
      or v_customer.org_number is not null or v_customer.organization_number is not null
      or v_customer.email is not null or v_customer.invoice_email is not null or v_customer.phone is not null
      or v_customer.apartment_number is not null or v_customer.billing_street is not null
      or v_customer.billing_postal_code is not null or v_customer.billing_city is not null
      or exists (select 1 from public.customer_contacts x where x.customer_id = p_customer_id and x.company_id = p_company_id
                   and (x.name is not null or x.email is not null or x.phone is not null))
      or exists (select 1 from public.customer_portal_accounts x where x.customer_id = p_customer_id and x.company_id = p_company_id
                   and (x.email is not null or x.user_email is not null or x.is_active))
      or exists (select 1 from public.customer_portal_identities x where x.customer_id = p_customer_id and x.company_id = p_company_id
                   and (x.email is not null or x.verified_identifier_hash is not null or x.status not in ('disabled', 'rejected')));
    if not v_rescrub then
      return jsonb_build_object('already_anonymized', true, 'anonymized_at', v_customer.anonymized_at);
    end if;
  end if;
  if v_customer.legal_hold then
    raise exception using errcode = '23514', message = 'customer_anonymize_legal_hold',
      detail = coalesce(v_customer.legal_hold_reason, '');
  end if;
  if v_customer.status not in ('archived', 'moved', 'inactive', 'terminated') then
    raise exception using errcode = '23514', message = 'customer_anonymize_customer_still_active';
  end if;
  if exists (
    select 1 from public.customer_supply_periods p
    where p.customer_id = p_customer_id
      and p.status in ('active', 'confirmed_by_grid_owner')
      and (coalesce(p.actual_end_date, p.end_date) is null or coalesce(p.actual_end_date, p.end_date) >= p_today)
  ) then
    raise exception using errcode = '23514', message = 'customer_anonymize_supply_ongoing';
  end if;
  if exists (
    select 1 from public.customer_invoices i
    where i.customer_id = p_customer_id
      and i.status in ('draft', 'issued', 'sent', 'overdue', 'failed')
  ) then
    raise exception using errcode = '23514', message = 'customer_anonymize_unsettled_invoices';
  end if;

  v_retention_until := public.gridex_customer_retention_until_v1(p_customer_id);
  if v_retention_until is not null and p_today < v_retention_until then
    raise exception using errcode = '23514', message = 'customer_anonymize_retention_period_active',
      detail = v_retention_until::text;
  end if;

  update public.customers
  set first_name = null,
      last_name = null,
      full_name = v_label,
      name = v_label,
      company_name = case when company_name is null then null else v_label end,
      personal_number = null,
      identity_number = null,
      org_number = null,
      organization_number = null,
      email = null,
      invoice_email = null,
      phone = null,
      apartment_number = null,
      billing_street = null,
      billing_postal_code = null,
      billing_city = null,
      metadata = '{}'::jsonb,
      archive_reason = null,
      lifecycle_status_reason = null,
      anonymized_at = coalesce(anonymized_at, now()),
      anonymized_by = coalesce(anonymized_by, p_actor_user_id),
      data_retention_note = 'Personuppgifter anonymiserade efter utgången lagringstid (' || v_retention_until::text || ').',
      updated_at = now()
  where id = p_customer_id and company_id = p_company_id;

  update public.customer_contacts
  set name = null, email = null, phone = null, title = null, metadata = '{}'::jsonb,
      updated_at = now()
  where customer_id = p_customer_id and company_id = p_company_id;

  update public.customer_addresses
  set street_1 = null, street_2 = null, postal_code = null, city = null, metadata = '{}'::jsonb, is_active = false,
      updated_at = now()
  where customer_id = p_customer_id and company_id = p_company_id;

  update public.customer_portal_accounts
  set email = null, user_email = null, verified_identity_snapshot = '{}'::jsonb, metadata = '{}'::jsonb, is_active = false,
      updated_at = now()
  where customer_id = p_customer_id and company_id = p_company_id;

  update public.customer_portal_identities
  set email = null, verified_identifier_hash = null, metadata = '{}'::jsonb, status = 'disabled',
      updated_at = now()
  where customer_id = p_customer_id and company_id = p_company_id;

  update public.customer_internal_notes
  set body = '[Anteckning borttagen vid anonymisering]', note = null, metadata = '{}'::jsonb
  where customer_id = p_customer_id and company_id = p_company_id;

  insert into public.audit_logs (actor_user_id, company_id, entity_type, entity_id, action, metadata)
  values (
    p_actor_user_id, p_company_id, 'customer', p_customer_id::text,
    case when v_rescrub then 'customer.anonymization_reapplied' else 'customer.anonymized' end,
    jsonb_build_object(
      'label', case when v_rescrub then 'Anonymisering återapplicerad på återkomna personuppgifter'
                    else 'Anonymiserade kund efter lagringstid' end,
      'retention_until', v_retention_until,
      'retained', 'Fakturor, avtal, signeringsbevis och Ediel-meddelanden behålls oförändrade.'
    )
  );

  return jsonb_build_object('already_anonymized', false, 'rescrubbed', v_rescrub, 'retention_until', v_retention_until);
end
$function$;

revoke all on function public.gridex_anonymize_customer_v1(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.gridex_anonymize_customer_v1(uuid, uuid, uuid) to service_role;
