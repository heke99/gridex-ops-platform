-- OPS-1811B-13: the billing gate's contract coverage starts at the contract's actual or
-- confirmed start, or else at the confirmed supply period's start. The planned start
-- (starts_at) is preview information and no longer decides which delivered values are billable.
-- The TypeScript underlay gate (contractCoversSegment) uses the same order.
BEGIN;
DO $change$
DECLARE
  target regprocedure := 'public.gridex_set_metering_billing_gate(uuid,uuid,uuid,jsonb)'::regprocedure;
  body text;
  definition text;
  body_hash text;
  old_1 constant text := $old_1$   OR nullif(coalesce(to_jsonb(ct)->>'starts_at',to_jsonb(ct)->>'start_date'),'') IS NULL
   OR (left(coalesce(to_jsonb(ct)->>'starts_at',to_jsonb(ct)->>'start_date'),10)::date::timestamp AT TIME ZONE 'Europe/Stockholm')>n.period_start$old_1$;
  new_1 constant text := $new_1$   OR (coalesce(ct.actual_start_date,ct.actual_start_at,ct.confirmed_start_date,ct.confirmed_start_at,
        ct.grid_owner_confirmed_start_at,ct.ediel_confirmed_start_at,sp.actual_start_date,sp.start_date)::timestamp
       AT TIME ZONE 'Europe/Stockholm')>n.period_start$new_1$;
BEGIN
  SELECT p.prosrc, pg_get_functiondef(p.oid) INTO STRICT body,definition
  FROM pg_proc p WHERE p.oid=target;
  body_hash:=encode(extensions.digest(convert_to(body,'UTF8'),'sha256'),'hex');
  IF body_hash='7d602cdde62b42edc8d291ec023f3acae22ec3b29eccba5772a55de3f8728cf5' THEN RETURN; END IF;
  IF body_hash IS DISTINCT FROM '2112184718f5a75cc26f7dd250134c857da9fe69e2d80a884d16265a6630cdaa' THEN
    RAISE EXCEPTION 'billing_gate_confirmed_start_preimage_changed:public.gridex_set_metering_billing_gate' USING ERRCODE='55000';
  END IF;
  IF strpos(definition,old_1)=0 THEN
    RAISE EXCEPTION 'billing_gate_confirmed_start_anchor_missing:public.gridex_set_metering_billing_gate' USING ERRCODE='55000';
  END IF;
  definition:=replace(definition,old_1,new_1);
  EXECUTE definition;
  SELECT p.prosrc INTO STRICT body FROM pg_proc p WHERE p.oid=target;
  IF encode(extensions.digest(convert_to(body,'UTF8'),'sha256'),'hex') IS DISTINCT FROM '7d602cdde62b42edc8d291ec023f3acae22ec3b29eccba5772a55de3f8728cf5' THEN
    RAISE EXCEPTION 'billing_gate_confirmed_start_postimage_changed:public.gridex_set_metering_billing_gate' USING ERRCODE='55000';
  END IF;
END $change$;
COMMIT;
