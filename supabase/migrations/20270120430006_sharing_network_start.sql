-- r4456: SV.10, D26. Only linked V assignments reach the window check.
-- Keep unlinked V, existing requests, timing rules and sending functions unchanged.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

DO $pin$
DECLARE
  target regprocedure := 'public.gridex_energy_sharing_request_state_v1(uuid,uuid)'::regprocedure;
  definition text;
  properties jsonb;
BEGIN
  SELECT pg_get_functiondef(oid), to_jsonb(p)-'prosrc' INTO STRICT definition, properties FROM pg_proc p
  WHERE oid=target AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='475cce2cbc63044e7356d13f37303c9a52d301b4c4df224b3134a10af75860f8';
  definition := replace(definition, $old$  v_start date;
  v_window jsonb;$old$, $new$  v_start date;
  v_network_start date;
  v_window jsonb;$new$);
  EXECUTE replace(definition, $old$    v_window := public.gridex_energy_sharing_start_window_v1(v_start, v_day, public.gridex_energy_sharing_network_start_v1(p_company_id, p_assignment_id));$old$, $new$    v_network_start := public.gridex_energy_sharing_network_start_v1(p_company_id, p_assignment_id);
    IF v_network_start IS NULL THEN
      v_missing := array_append(v_missing, 'energy_sharing_network_start_missing');
    END IF;
    v_window := public.gridex_energy_sharing_start_window_v1(v_start, v_day, v_network_start);$new$);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE oid=target AND to_jsonb(p)-'prosrc'=properties
    AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='08725d766e7fba05f7705c0d298f7afff726402ed78e33dfa41917c45a079406') THEN
    RAISE EXCEPTION 'energy_sharing_network_start_patch_mismatch';
  END IF;
END
$pin$;
COMMIT;
