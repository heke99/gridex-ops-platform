-- Contract review 2026-12-17: AVT-075, AVT-077, AVT-078 (database preflight).
--
-- The worker re-checks the case, its fullmakt and the attachment bytes in
-- application code right before the provider call. This trigger is the atomic
-- preflight on the reservation itself (status -> 'sending' for external
-- delivery): a manual e-mail can only be reserved when
--   * it is bound to a case in the same company,
--   * that case carries a fullmakt of the same company and customer whose
--     facility columns agree with each other and with the case facility,
--   * a first request carries exactly one authorised archived extract of that
--     fullmakt whose locked hash equals the fullmakt's archive record, and
--   * a reminder/escalation carries no attachment at all.
-- A violation raises 23514; the worker dead-letters the row and puts the case
-- on review (it never retries a guard rejection).
--
-- Forward only. It does not replace the existing site-owner trigger.

create or replace function public.gridex_assert_manual_outbox_fullmakt_binding_v1()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_request record;
  v_poa record;
  v_attachments jsonb;
  v_attachment jsonb;
  v_follow_up boolean;
begin
  if new.status is distinct from 'sending'
     or coalesce(new.external_delivery, false) is not true
     or old.status is not distinct from 'sending' then
    return new;
  end if;

  if new.request_id is null then
    raise exception using errcode = '23514', message = 'manual_outbox_requires_bound_case',
      detail = 'An external manual e-mail must belong to a case in the same company.';
  end if;

  select r.id, r.company_id, r.customer_id, r.customer_site_id, r.poa_id
    into v_request
    from public.grid_owner_information_requests r
   where r.id = new.request_id
     and r.company_id = new.company_id;
  if not found then
    raise exception using errcode = '23514', message = 'manual_outbox_requires_bound_case',
      detail = 'The linked case does not exist in the same company.';
  end if;

  if v_request.poa_id is null then
    raise exception using errcode = '23514', message = 'manual_outbox_requires_case_fullmakt',
      detail = 'Every manual grid-owner or supplier letter states that a fullmakt applies.';
  end if;

  select p.id, p.company_id, p.customer_id, p.site_id, p.customer_site_id, p.metadata
    into v_poa
    from public.powers_of_attorney p
   where p.id = v_request.poa_id
     and p.company_id = v_request.company_id;
  if not found
     or v_poa.customer_id is distinct from v_request.customer_id
     or v_request.customer_site_id is null
     or (v_poa.site_id is not null and v_poa.customer_site_id is not null and v_poa.site_id <> v_poa.customer_site_id)
     or coalesce(v_poa.site_id, v_poa.customer_site_id) is distinct from v_request.customer_site_id then
    raise exception using errcode = '23514', message = 'manual_outbox_requires_fullmakt_for_case_facility',
      detail = 'The fullmakt must belong to the same company, customer and facility as the case.';
  end if;

  v_attachments := coalesce(new.attachments, '[]'::jsonb);
  if jsonb_typeof(v_attachments) <> 'array' then
    raise exception using errcode = '23514', message = 'manual_outbox_requires_one_authorised_fullmakt_extract';
  end if;
  v_follow_up := nullif(btrim(coalesce(new.recipient_resolution ->> 'follow_up_kind', '')), '') is not null;

  if v_follow_up then
    if jsonb_array_length(v_attachments) <> 0 then
      raise exception using errcode = '23514', message = 'manual_outbox_follow_up_must_not_attach_files',
        detail = 'A reminder refers to the earlier send and carries no attachment.';
    end if;
    return new;
  end if;

  if jsonb_array_length(v_attachments) <> 1 then
    raise exception using errcode = '23514', message = 'manual_outbox_requires_one_authorised_fullmakt_extract',
      detail = 'A first request carries exactly one attachment: the archived fullmakt extract.';
  end if;
  v_attachment := v_attachments -> 0;
  if v_attachment ->> 'kind' is distinct from 'power_of_attorney_archived_pdf'
     or v_attachment ->> 'poa_id' is distinct from v_request.poa_id::text
     or coalesce(v_attachment ->> 'expected_sha256', '') !~ '^[a-f0-9]{64}$'
     or v_attachment ->> 'expected_sha256' is distinct from (v_poa.metadata #>> '{document_archive,sha256}')
     or v_attachment ->> 'poa_document_path' is distinct from (v_poa.metadata #>> '{document_archive,path}') then
    raise exception using errcode = '23514', message = 'manual_outbox_requires_one_authorised_fullmakt_extract',
      detail = 'The attachment must be the archived extract of the case fullmakt with the locked archive hash.';
  end if;

  return new;
end;
$$;


drop trigger if exists manual_email_outbox_fullmakt_binding_tg on public.manual_email_outbox;
create trigger manual_email_outbox_fullmakt_binding_tg
  before update of status on public.manual_email_outbox
  for each row execute function public.gridex_assert_manual_outbox_fullmakt_binding_v1();
