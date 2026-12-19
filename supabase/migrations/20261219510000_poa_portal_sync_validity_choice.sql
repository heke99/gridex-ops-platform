-- Fullmakt validity chosen through the customer-portal sync API (owner
-- decision 2026-12-19: the sync accepts the same validity choice as the
-- website and partner APIs). Forward only; replaces no applied migration.
--
-- POST /api/v1/customer/sync (lib/customer-portal/tenantSync.ts) writes its
-- fullmakt without the source column; the row is recognised by
-- evidence_payload.source = 'customer_portal_api', which only that writer
-- sets. gridex_poa_api_validity_v1 (20261219420000) applies only to the
-- website_api and partner_api sources and to inserts, and the sync also
-- completes an open draft row by update, so the sync gets its own check here
-- with the same functions:
--
-- gridex_poa_portal_sync_validity_v1 (BEFORE INSERT OR UPDATE OF
-- evidence_payload, accepted_at; named so it runs right after
-- powers_of_attorney_api_validity_choice_tg and before
-- powers_of_attorney_sync_default_validity_tg):
--   * applies only to sync rows (evidence_payload.source customer_portal_api,
--     source column not website_api/partner_api) that carry
--     evidence_payload.validity_choice; without a choice nothing changes;
--   * on update, only when the choice or the acceptance time changes: a later
--     write that keeps both (evidence completion, status changes) is not
--     re-judged here;
--   * the choice must be in its frozen form and its start may not be before
--     the Stockholm day the customer accepted (poa_validity_invalid);
--   * valid_from/valid_to are resolved from the Stockholm acceptance day with
--     gridex_poa_validity_resolve_v1; a passed last day is refused
--     (poa_validity_elapsed). A row without an end gets the resolved dates and
--     expires_at; a row that already carries dates must carry exactly the
--     resolved ones (poa_validity_mismatch).
begin;
set local lock_timeout = '3s';

create function public.gridex_poa_portal_sync_validity_v1()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_payload jsonb := case when jsonb_typeof(new.evidence_payload) = 'object' then new.evidence_payload else '{}'::jsonb end;
  v_old_choice jsonb;
  v_choice jsonb;
  v_signed_on date;
  v_resolved jsonb;
  v_from date;
  v_to date;
begin
  if lower(btrim(coalesce(new.source, ''))) in ('website_api', 'partner_api')
     or lower(btrim(coalesce(v_payload->>'source', ''))) <> 'customer_portal_api'
     or not (v_payload ? 'validity_choice')
     or jsonb_typeof(v_payload->'validity_choice') = 'null' then
    return new;
  end if;
  if jsonb_typeof(v_payload->'validity_choice') <> 'object' then
    raise exception using errcode = '22023', message = 'poa_validity_invalid';
  end if;
  v_choice := v_payload->'validity_choice';
  if tg_op = 'UPDATE' then
    v_old_choice := case when jsonb_typeof(old.evidence_payload) = 'object' then old.evidence_payload->'validity_choice' end;
    if v_old_choice is not distinct from v_choice and old.accepted_at is not distinct from new.accepted_at then
      return new;
    end if;
  end if;

  v_signed_on := (coalesce(new.accepted_at, new.signed_at, clock_timestamp()) at time zone 'Europe/Stockholm')::date;
  -- Only the frozen form is stored, and a chosen start is never before the acceptance day.
  if public.gridex_poa_validity_choice_v1(v_choice, v_signed_on) is distinct from v_choice then
    raise exception using errcode = '22023', message = 'poa_validity_invalid';
  end if;
  -- Raises poa_validity_elapsed (23514) when the chosen last day has passed.
  v_resolved := public.gridex_poa_validity_resolve_v1(v_choice, v_signed_on);
  v_from := (v_resolved->>'valid_from')::date;
  v_to := (v_resolved->>'valid_to')::date;

  if new.valid_to is null and new.valid_until is null then
    new.valid_from := v_from;
    new.valid_to := v_to;
    new.valid_until := v_to;
    new.expires_at := public.gridex_poa_validity_end_v1(v_to, v_to);
  elsif new.valid_from is distinct from v_from
     or coalesce(new.valid_to, new.valid_until) is distinct from v_to
     or (new.valid_until is not null and new.valid_until is distinct from v_to) then
    raise exception using errcode = '22023', message = 'poa_validity_mismatch';
  end if;
  return new;
end
$$;

comment on function public.gridex_poa_portal_sync_validity_v1() is
  'Customer-portal sync fullmakt (evidence_payload.source customer_portal_api): applies or verifies evidence_payload.validity_choice against gridex_poa_validity_resolve_v1 from the Stockholm acceptance day (20261219510000).';
revoke all on function public.gridex_poa_portal_sync_validity_v1() from public, anon, authenticated;

create trigger powers_of_attorney_api_validity_portal_sync_tg
  before insert or update of evidence_payload, accepted_at on public.powers_of_attorney
  for each row execute function public.gridex_poa_portal_sync_validity_v1();

commit;
