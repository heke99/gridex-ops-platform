-- Owner decision 2026-12-19 (multi-facility fullmakt), database preflight.
--
-- A fullmakt within the same company and customer covers ALL of that
-- customer's facilities. It must not be refused merely because it covers
-- several facilities. Each external manual e-mail is still bound to the ONE
-- facility of its case.
--
-- Redefines the reservation guard from 20261219150000 (AVT-075/077/078). The
-- facility link of the case fullmakt is read as follows:
--   * site_id and customer_site_id both set and different    -> refused
--   * the frozen acceptance record (20261219130000,
--     evidence_payload.acceptance_parties.facility.site_id) names another
--     facility than the row                                 -> refused
--   * a facility link (site_id or customer_site_id)          -> that facility only
--   * no facility link but a metering point                  -> refused (point-bound,
--                                                               not customer-wide)
--   * no facility link and no metering point                 -> customer-wide: covers
--     the case facility only when that facility belongs to the same company
--     and customer now (row locked FOR SHARE until the reservation commits)
-- When the queued row records which facility the use is for
-- (recipient_resolution.poa_facility_use), it must name this case's facility
-- and fullmakt. Attachment rules are unchanged.
--
-- Forward only. The trigger from 20261219150000 keeps its name and now runs
-- the redefined function.

create or replace function public.gridex_assert_manual_outbox_fullmakt_binding_v1()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_request record;
  v_poa record;
  v_bound_site uuid;
  v_accepted_site text;
  v_use jsonb;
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

  select p.id, p.company_id, p.customer_id, p.site_id, p.customer_site_id, p.metering_point_id, p.metadata, p.evidence_payload
    into v_poa
    from public.powers_of_attorney p
   where p.id = v_request.poa_id
     and p.company_id = v_request.company_id;
  if not found
     or v_request.customer_id is null
     or v_poa.customer_id is distinct from v_request.customer_id
     or v_request.customer_site_id is null
     or (v_poa.site_id is not null and v_poa.customer_site_id is not null and v_poa.site_id <> v_poa.customer_site_id) then
    raise exception using errcode = '23514', message = 'manual_outbox_requires_fullmakt_for_case_facility',
      detail = 'The fullmakt must belong to the same company and customer as the case and its facility fields must agree.';
  end if;

  v_bound_site := coalesce(v_poa.site_id, v_poa.customer_site_id);
  if v_poa.evidence_payload #>> '{acceptance_parties,schema}' = 'gridex_poa_acceptance_parties_v1' then
    v_accepted_site := lower(nullif(btrim(coalesce(v_poa.evidence_payload #>> '{acceptance_parties,facility,site_id}', '')), ''));
    if v_accepted_site is distinct from lower(v_bound_site::text) then
      raise exception using errcode = '23514', message = 'manual_outbox_requires_fullmakt_for_case_facility',
        detail = 'The facility frozen at acceptance contradicts the facility fields of the fullmakt.';
    end if;
  end if;

  if v_bound_site is not null then
    if v_bound_site <> v_request.customer_site_id then
      raise exception using errcode = '23514', message = 'manual_outbox_requires_fullmakt_for_case_facility',
        detail = 'A facility-bound fullmakt covers only its own facility.';
    end if;
  else
    if v_poa.metering_point_id is not null then
      raise exception using errcode = '23514', message = 'manual_outbox_requires_fullmakt_for_case_facility',
        detail = 'A fullmakt bound to a metering point without a facility is not customer-wide.';
    end if;
    perform 1
       from public.customer_sites s
      where s.id = v_request.customer_site_id
        and s.company_id = v_request.company_id
        and s.customer_id = v_request.customer_id
      for share;
    if not found then
      raise exception using errcode = '23514', message = 'manual_outbox_requires_fullmakt_for_case_facility',
        detail = 'A customer-wide fullmakt covers only facilities of the same company and customer.';
    end if;
  end if;

  v_use := new.recipient_resolution -> 'poa_facility_use';
  if v_use is not null and jsonb_typeof(v_use) <> 'null'
     and (jsonb_typeof(v_use) <> 'object'
       or lower(coalesce(v_use ->> 'customer_site_id', '')) is distinct from lower(v_request.customer_site_id::text)
       or lower(coalesce(v_use ->> 'poa_id', '')) is distinct from lower(v_request.poa_id::text)) then
    raise exception using errcode = '23514', message = 'manual_outbox_facility_use_mismatch',
      detail = 'The recorded use must name the facility and fullmakt of this case.';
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
