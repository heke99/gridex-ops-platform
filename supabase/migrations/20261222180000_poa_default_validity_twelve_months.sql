-- A fullmakt without an end date is valid for 12 months from the customer's
-- acceptance (owner decision D5, 2026-12-19). Forward only; replaces no applied
-- migration.
--
-- The rule lives in the database so every writer (website, portal, partner API,
-- online signing, staff, imports) gets it:
--
-- gridex_power_of_attorney_default_validity_v1 (BEFORE INSERT OR UPDATE):
--   when a fullmakt carries an acceptance (accepted_at, else signed_at), has no
--   end date (valid_to and valid_until both empty) and has not ended, the last
--   valid day becomes the Europe/Stockholm calendar date of the acceptance plus
--   12 months (lag 1930:173: the day with the same number in the final month,
--   or the month's last day). valid_to and valid_until both get that day, the
--   columns every reader and the expiry sweep use, and expires_at gets the
--   matching instant from gridex_poa_validity_end_v1 (the start of the next
--   Stockholm day). evidence_payload.validity_default records that the end came
--   from this rule; it is written only by this trigger and never changes.
--   * An end date given by the writer is kept as given.
--   * Clearing the end date of an accepted fullmakt applies the rule again.
--   * An ended fullmakt (revoked, annulled, replaced, superseded, expired,
--     rejected) is never changed.
--   * An online-signature original (source ops_online_signature) gets the rule
--     when it is inserted. Afterwards its capture is immutable
--     (gridex_protect_online_signature_poa_capture_v1), so an update never
--     changes its validity here either.
--
-- Trigger order (BEFORE triggers of one event fire in name order):
--   ... online_capture_guard, revocation_stamp, signed_scope_immutable,
--   sync_default_validity (this), sync_expires_at, terminal_guard,
--   verified_before_signed, zz_freeze_acceptance_parties.
-- So the acceptance freeze (20261219130000) records the computed validity, and
-- the terminal guard (20261219110000) checks the final row.
--
-- Existing rows: production holds no fullmakter. Accepted, not ended rows
-- without an end date are given the rule by touching valid_to/valid_until, so
-- the same trigger, the scope materialization and the audit trigger run. A
-- legacy online-signature original keeps its immutable capture and is counted
-- in a notice instead.
begin;
set local lock_timeout = '3s';

create function public.gridex_power_of_attorney_default_validity_v1()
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
    v_end := ((v_accepted at time zone 'Europe/Stockholm')::date + interval '12 months')::date;
    new.valid_to := v_end;
    new.valid_until := v_end;
    new.expires_at := public.gridex_poa_validity_end_v1(v_end, v_end);
    v_payload := v_payload || jsonb_build_object('validity_default', coalesce(v_old_marker, jsonb_build_object(
      'schema', 'gridex_poa_default_validity_v1',
      'rule', '12_months_from_acceptance',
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
  'A fullmakt accepted without an end date is valid through the Stockholm acceptance date plus 12 months: sets valid_to, valid_until and expires_at and records evidence_payload.validity_default (20261219180000).';

revoke all on function public.gridex_power_of_attorney_default_validity_v1() from public, anon, authenticated;

create trigger powers_of_attorney_sync_default_validity_tg
  before insert or update on public.powers_of_attorney
  for each row execute function public.gridex_power_of_attorney_default_validity_v1();

do $$
declare
  v_updated integer;
  v_online integer;
begin
  update public.powers_of_attorney
     set valid_to = null, valid_until = null
   where coalesce(accepted_at, signed_at) is not null
     and valid_to is null and valid_until is null
     and lower(btrim(coalesce(status, ''))) <> all (array['revoked', 'annulled', 'replaced', 'superseded', 'expired', 'rejected'])
     and lower(coalesce(nullif(btrim(coalesce(source, '')), ''), btrim(coalesce(evidence_payload->>'source', '')))) <> 'ops_online_signature';
  get diagnostics v_updated = row_count;

  select count(*) into v_online
    from public.powers_of_attorney
   where coalesce(accepted_at, signed_at) is not null
     and valid_to is null and valid_until is null
     and lower(btrim(coalesce(status, ''))) <> all (array['revoked', 'annulled', 'replaced', 'superseded', 'expired', 'rejected']);

  raise notice 'gridex_poa_default_validity: % fullmakter got the 12-month rule; % immutable online-signature originals without an end date left for review',
    v_updated, v_online;
end
$$;

commit;
