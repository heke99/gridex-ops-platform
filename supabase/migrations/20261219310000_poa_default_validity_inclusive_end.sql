-- One standard for "12 months" of fullmakt validity (owner decision
-- 2026-12-19): from the start day through the day BEFORE the same date 12
-- months later (2027-01-15 -> last day 2028-01-14). The explicit validity
-- choice (20261219260000, gridex_poa_validity_resolve_v1) and the signing
-- functions already end "start + N months - 1 day"; the default rule of
-- 20261219180000 ended on the same date (2028-01-15). This forward migration
-- replaces only the default-rule trigger function; 20261219180000 is not
-- changed.
--
-- gridex_power_of_attorney_default_validity_v1 (BEFORE INSERT OR UPDATE):
--   unchanged except the last valid day is the Europe/Stockholm calendar date
--   of the acceptance plus 12 months minus one day (lag 1930:173 clamp first:
--   2028-02-29 + 12 months = 2029-02-28, last day 2029-02-27), and new records
--   carry rule '12_months_from_acceptance_inclusive'.
--   * A validity_default marker already recorded on a row (rule
--     '12_months_from_acceptance') is kept as it is: the function still
--     preserves the old marker and never rewrites it.
--
-- Existing rows: no backfill. Production holds no fullmakter. A row that got
-- the earlier rule keeps its recorded end date and marker; its acceptance
-- record (acceptance_parties) and audit trail already name that date.
begin;
set local lock_timeout = '3s';

create or replace function public.gridex_power_of_attorney_default_validity_v1()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_ended constant text[] := array['revoked', 'annulled', 'replaced', 'superseded', 'expired', 'rejected'];
  v_payload jsonb := case when jsonb_typeof(new.evidence_payload) = 'object' then new.evidence_payload else '{}'::jsonb end;
  v_old_marker jsonb := case when tg_op = 'UPDATE' and jsonb_typeof(old.evidence_payload) = 'object'
    then old.evidence_payload->'validity_default' end;
  v_accepted timestamptz := coalesce(new.accepted_at, new.signed_at);
  v_old_source text;
  v_end date;
begin
  if tg_op = 'UPDATE' then
    v_old_source := lower(coalesce(nullif(btrim(coalesce(old.source, '')), ''), btrim(coalesce(old.evidence_payload->>'source', ''))));
  end if;

  if v_accepted is not null
     and new.valid_to is null and new.valid_until is null
     and lower(btrim(coalesce(new.status, ''))) <> all (v_ended)
     and (tg_op = 'INSERT' or v_old_source is distinct from 'ops_online_signature') then
    v_end := ((v_accepted at time zone 'Europe/Stockholm')::date + interval '12 months' - interval '1 day')::date;
    new.valid_to := v_end;
    new.valid_until := v_end;
    new.expires_at := public.gridex_poa_validity_end_v1(v_end, v_end);
    v_payload := v_payload || jsonb_build_object('validity_default', coalesce(v_old_marker, jsonb_build_object(
      'schema', 'gridex_poa_default_validity_v1',
      'rule', '12_months_from_acceptance_inclusive',
      'calendar', 'Europe/Stockholm',
      'accepted_at', v_accepted,
      'valid_to', v_end)));
  elsif v_old_marker is not null then
    -- Recorded once by this trigger; a later write can neither replace nor drop it.
    v_payload := v_payload || jsonb_build_object('validity_default', v_old_marker);
  else
    -- Only this trigger records the rule. A caller-supplied value is never kept.
    v_payload := v_payload - 'validity_default';
  end if;

  -- A non-object payload is left as it is unless the rule has something to record.
  if jsonb_typeof(new.evidence_payload) = 'object' or v_payload <> '{}'::jsonb then
    new.evidence_payload := v_payload;
  end if;
  return new;
end
$$;

comment on function public.gridex_power_of_attorney_default_validity_v1() is
  'A fullmakt accepted without an end date is valid from the Stockholm acceptance date through the day before the same date 12 months later: sets valid_to, valid_until and expires_at and records evidence_payload.validity_default (20261219180000, inclusive end 20261219310000).';

revoke all on function public.gridex_power_of_attorney_default_validity_v1() from public, anon, authenticated;

commit;
