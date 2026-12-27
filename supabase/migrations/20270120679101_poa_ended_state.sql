-- OPS 1c. Check the final row after main's normalisation and stamp triggers.
-- Keep the existing function, signing requirements, audit and RLS intact.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE FUNCTION public.gridex_keep_ended_power_of_attorney_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE
  elapsed boolean := least(OLD.expires_at,
    public.gridex_poa_validity_end_v1(OLD.valid_to,OLD.valid_until)) <= statement_timestamp();
BEGIN
  IF (OLD.status IN ('revoked','expired','rejected','replaced','annulled','superseded')
      AND NEW.status IS DISTINCT FROM OLD.status)
     OR (OLD.revoked_at IS NOT NULL AND (
         NEW.revoked_at IS DISTINCT FROM OLD.revoked_at OR
         (NEW.status IS DISTINCT FROM OLD.status AND NEW.status <> 'revoked')))
     OR (elapsed AND (
         (NEW.status IS DISTINCT FROM OLD.status AND NEW.status NOT IN ('expired','revoked'))
         OR NEW.valid_to IS DISTINCT FROM OLD.valid_to
         OR NEW.valid_until IS DISTINCT FROM OLD.valid_until
         OR NEW.expires_at IS DISTINCT FROM OLD.expires_at)) THEN
    RAISE EXCEPTION 'power_of_attorney_ended' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.gridex_keep_ended_power_of_attorney_v1() FROM PUBLIC,anon,authenticated,service_role;

CREATE TRIGGER powers_of_attorney_terminal_guard_tg BEFORE UPDATE ON public.powers_of_attorney
  FOR EACH ROW EXECUTE FUNCTION public.gridex_keep_ended_power_of_attorney_v1();
COMMIT;
