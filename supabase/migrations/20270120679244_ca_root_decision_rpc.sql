-- Enbart serveranrop för beslutshistorik. Servern hämtar och validerar
-- kandidatens X.509, binder användarens id och hämtar aldrig DER från formuläret.
-- record_ca_root_v1 och revoke_ca_root_v1 tar låset och prövar aktuell
-- superadmin i samma transaktion. Listan gör samma kontroll, även om den är tom.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION public.ediel_record_ca_root_decision_v1(
 p_actor_user_id uuid,p_environment text,p_version text,p_verified_sha256 text,
 p_source_reference text,p_verified_at timestamptz,p_independent boolean,p_candidates jsonb
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT gridex_certificate_trust.record_ca_root_v1(
  p_actor_user_id,p_environment,p_version,p_verified_sha256,p_source_reference,p_verified_at,p_independent,p_candidates)
$$;
REVOKE ALL ON FUNCTION public.ediel_record_ca_root_decision_v1(uuid,text,text,text,text,timestamptz,boolean,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_record_ca_root_decision_v1(uuid,text,text,text,text,timestamptz,boolean,jsonb)
 TO service_role;

CREATE FUNCTION public.ediel_list_ca_root_decisions_v1(p_actor_user_id uuid,p_environment text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor_user_id);
 IF (p_environment IN ('test','production')) IS NOT TRUE THEN
  RAISE EXCEPTION 'ca_root_environment_invalid';
 END IF;
 RETURN (SELECT coalesce(jsonb_agg(gridex_certificate_trust.ca_root_receipt_v1(d.id)
   ORDER BY d.approved_at DESC,d.id),'[]'::jsonb)
   FROM gridex_certificate_trust.ca_root_decisions d WHERE d.environment=p_environment);
END $$;
REVOKE ALL ON FUNCTION public.ediel_list_ca_root_decisions_v1(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_list_ca_root_decisions_v1(uuid,text) TO service_role;

CREATE FUNCTION public.ediel_revoke_ca_root_decision_v1(
 p_actor_user_id uuid,p_environment text,p_version text,p_decision_id uuid,p_root_sha256 text,p_reason text
) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT gridex_certificate_trust.revoke_ca_root_v1(
  p_actor_user_id,p_environment,p_version,p_decision_id,p_root_sha256,p_reason)
$$;
REVOKE ALL ON FUNCTION public.ediel_revoke_ca_root_decision_v1(uuid,text,text,uuid,text,text)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_revoke_ca_root_decision_v1(uuid,text,text,uuid,text,text) TO service_role;

COMMIT;
