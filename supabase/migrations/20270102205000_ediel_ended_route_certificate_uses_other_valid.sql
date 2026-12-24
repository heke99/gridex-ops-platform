-- r4456 TR.14: ett utgånget certifikat på rutten stoppar inte längre PRODAT och UTILTS i produktion när
-- mottagaren har ett annat giltigt. Databasen avgör bara om sändningen får fortsätta. Vilka certifikat som
-- används avgörs vid krypteringen, som också läser spärrlistan. Kräver 20270102201000.
BEGIN;
SET LOCAL lock_timeout='5s';

-- Samma villkor som koden har för en rad som får användas: egen eller plattformens delade, rätt mottagare,
-- miljö och användning, giltig nu och varken spärrad eller avstängd.
CREATE FUNCTION gridex_certificate_trust.valid_recipient_certificates_v1(p_company_id uuid,p_environment text,p_receiver_ediel_id text) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT x.id FROM public.ediel_certificates x
 CROSS JOIN LATERAL (SELECT greatest(x.valid_from,x.certificate_valid_from) AS starts,least(x.valid_to,x.certificate_valid_to) AS ends) t
 WHERE (x.company_id=p_company_id OR (x.company_id IS NULL AND x.scope='platform_shared'))
  AND x.usage='outbound_recipient' AND x.purpose IN ('encryption','both')
  AND x.owner_ediel_id=p_receiver_ediel_id AND x.environment=p_environment
  AND t.starts<=now() AND t.ends>now()
  AND NOT gridex_certificate_trust.recipient_revocation_known_v1(p_company_id,x)
  AND (lower(btrim(x.status)) IN ('valid','active','renewal_available','expiring','expires_soon','critical','not_yet_valid')
   OR (lower(btrim(x.status))='validation_failed' AND coalesce(x.last_validation_at,x.created_at)<t.starts))
  AND NOT EXISTS(SELECT FROM unnest(ARRAY[x.encryption_status,x.metadata->>'crlStatus',x.metadata->>'crl_status']) s
   WHERE lower(btrim(s)) IN ('revoked','suspended','inactive','invalid','pending_identifier','archived','deleted'))
$$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.valid_recipient_certificates_v1(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;

-- Bara ett mottagarcertifikat för samma mottagare kan ersättas av ett annat. Har alla mottagarens certifikat
-- gått ut går PRODAT vidare hit, men klartext kräver fortfarande larm och prövas av stage_v1. UTILTS hålls.
CREATE FUNCTION gridex_certificate_trust.ended_route_certificate_may_pass_v1(p_company_id uuid,p_certificate_id uuid,p_family text,p_receiver_ediel_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM gridex_certificate_trust.recipient_certificates_v1(p_company_id,p_receiver_ediel_id) x WHERE x.certificate_id=p_certificate_id)
  AND NOT EXISTS(SELECT FROM public.ediel_certificates x CROSS JOIN LATERAL unnest(ARRAY[x.status,x.encryption_status]) s
   WHERE x.id=p_certificate_id AND lower(btrim(s)) IN ('suspended','inactive','invalid','pending_identifier'))
  AND (EXISTS(SELECT FROM gridex_certificate_trust.valid_recipient_certificates_v1(p_company_id,'production',p_receiver_ediel_id))
   OR (p_family='PRODAT' AND NOT EXISTS(SELECT FROM gridex_certificate_trust.recipient_certificates_v1(p_company_id,p_receiver_ediel_id) x WHERE NOT x.ended)))
$$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.ended_route_certificate_may_pass_v1(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE
 target constant regprocedure:='gridex_ediel_readiness.capture_before_route_dependencies_v1(uuid,uuid,uuid,text,text,text,text,uuid,text,text)'::regprocedure;
 previous constant text:=$old$ IF EXISTS(SELECT FROM public.ediel_certificates c WHERE c.company_id=p_company_id AND c.id IN (r.certificate_id,r.receiver_certificate_id)
   AND ((c.certificate_valid_from IS NOT NULL AND c.certificate_valid_from>now()) OR (c.certificate_valid_to IS NOT NULL AND c.certificate_valid_to<=now()))) THEN$old$;
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
  IS DISTINCT FROM '3c19c287aa42107885bb9117032f2545023e2fa2bd7065b65f1d772a014faec0'
 THEN RAISE EXCEPTION 'ediel_capture_route_dependencies_prerequisite_changed' USING ERRCODE='55000'; END IF;
 EXECUTE replace(pg_get_functiondef(target),previous,$new$ IF EXISTS(SELECT FROM public.ediel_certificates c WHERE c.company_id=p_company_id AND c.id IN (r.certificate_id,r.receiver_certificate_id)
   AND ((c.certificate_valid_from IS NOT NULL AND c.certificate_valid_from>now()) OR (c.certificate_valid_to IS NOT NULL AND c.certificate_valid_to<=now()))
   AND NOT gridex_certificate_trust.ended_route_certificate_may_pass_v1(p_company_id,c.id,p_family,coalesce(r.receiver_ediel_id,m.receiver_ediel_id))) THEN$new$);
END $migration$;
COMMIT;
