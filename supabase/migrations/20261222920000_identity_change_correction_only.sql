-- N17: the identity change flow only corrects a wrongly registered number of the same person or
-- company. It never moves a contract to another party (that needs a new customer and a new contract,
-- with identity check, price information and right of withdrawal: lagen 2005:59 2 kap., ellagen
-- 9 kap. / elmarknadslagen 12 kap.).
--
-- * gridex_decide_customer_identity_change_v1 refuses to apply a request recorded as a takeover and
--   requires the customer's own confirmation that the party is the same when the customer approves.
--   Such an older request can still be declined, cancelled and expired. Everything else in the
--   function (tenant scope, locks, expiry, staff authority, history and audit) is unchanged.
-- * New requests can no longer be recorded as takeovers.
-- Forward-only; changes no existing data, grant or policy.
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '120s';

DO $migration$
DECLARE
  v_before record;
  v_after record;
  v_body text;
  v_definition text;
  v_new constant text := $new$  -- Correction only: the contracts never move to another party through this function.
  IF p_outcome = 'applied' AND r.takeover_required THEN
    RAISE EXCEPTION 'identity_change_takeover_not_allowed' USING ERRCODE = '42501';
  END IF;
  IF p_outcome = 'applied' AND p_decided_by = 'customer'
     AND (p_acceptance->'confirmations'->>'same_party') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'identity_change_same_party_confirmation_required' USING ERRCODE = '42501';
  END IF;
$new$;
  v_old constant text := $old$  -- A takeover of binding contracts needs the new party's explicit acceptance of exactly the
  -- contracts and terms that were shown (same snapshot hash), each confirmation separately.
  IF p_outcome = 'applied' AND r.takeover_required THEN
    IF p_acceptance IS NULL
       OR p_acceptance->>'snapshot_sha256' IS DISTINCT FROM r.takeover_snapshot_sha256
       OR (p_acceptance->'confirmations'->>'identity') IS DISTINCT FROM 'true'
       OR (p_acceptance->'confirmations'->>'contracts') IS DISTINCT FROM 'true'
       OR (p_acceptance->'confirmations'->>'terms') IS DISTINCT FROM 'true' THEN
      RAISE EXCEPTION 'identity_change_takeover_acceptance_required' USING ERRCODE = '42501';
    END IF;
  END IF;
$old$;
BEGIN
  SELECT p.*, to_jsonb(p) - 'prosrc' AS metadata INTO STRICT v_before
    FROM pg_catalog.pg_proc p
   WHERE p.oid = 'public.gridex_decide_customer_identity_change_v1(uuid,uuid,text,text,uuid,jsonb)'::regprocedure;
  v_body := v_before.prosrc;
  IF position(v_new IN v_body) > 0 THEN
    RETURN;
  END IF;
  IF NOT v_before.prosecdef
     OR length(v_body) - length(replace(v_body, v_old, '')) <> length(v_old) THEN
    RAISE EXCEPTION 'identity_change_correction_only_predecessor_mismatch';
  END IF;
  v_body := replace(v_body, v_old, v_new);
  v_definition := pg_catalog.pg_get_functiondef(v_before.oid);
  IF length(v_definition) - length(replace(v_definition, v_before.prosrc, '')) <> length(v_before.prosrc) THEN
    RAISE EXCEPTION 'identity_change_correction_only_source_binding_failed';
  END IF;
  EXECUTE replace(v_definition, v_before.prosrc, v_body);

  SELECT p.*, to_jsonb(p) - 'prosrc' AS metadata INTO STRICT v_after
    FROM pg_catalog.pg_proc p WHERE p.oid = v_before.oid;
  IF v_after.metadata IS DISTINCT FROM v_before.metadata OR v_after.prosrc IS DISTINCT FROM v_body THEN
    RAISE EXCEPTION 'identity_change_correction_only_function_changed';
  END IF;
END
$migration$;

CREATE FUNCTION public.gridex_identity_change_correction_only_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'identity_change_takeover_not_allowed' USING ERRCODE = '42501';
END $$;
REVOKE ALL ON FUNCTION public.gridex_identity_change_correction_only_v1() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER customer_identity_change_requests_correction_only
  BEFORE INSERT ON public.customer_identity_change_requests
  FOR EACH ROW WHEN (NEW.takeover_required OR NEW.takeover_snapshot IS NOT NULL)
  EXECUTE FUNCTION public.gridex_identity_change_correction_only_v1();

COMMENT ON TABLE public.customer_identity_change_requests IS
  'F12/N17: corrections of a wrongly registered personal/organization number of the same party. Customers with contracts must approve via a single-use e-mail link (token hash only). Never a transfer of contracts to another party.';

COMMIT;
