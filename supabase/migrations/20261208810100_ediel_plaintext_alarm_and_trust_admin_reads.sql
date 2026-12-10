-- Steg 4 spår B: G2-TLS-KLARTEXT larmjournal (PRODAT i klartext över TLS när
-- mottagarcertifikat saknas, T 24.A r7 A.3.2.1) och bolagsavgränsade läsningar
-- för adminåtgärden (öppna förslag, CRL-larm, klartextlarm). Framåtmigrering.
BEGIN;
CREATE TABLE gridex_certificate_trust.plaintext_no_certificate_alarms (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES public.companies(id),
 environment text NOT NULL CHECK(environment IN ('test','production')),
 message_id uuid NOT NULL,
 receiver_ediel_id text NOT NULL CHECK(nullif(btrim(receiver_ediel_id),'') IS NOT NULL),
 message_family text NOT NULL CHECK(message_family='PRODAT'),
 mandatory_tls boolean NOT NULL CHECK(mandatory_tls),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(company_id,message_id)
);
ALTER TABLE gridex_certificate_trust.plaintext_no_certificate_alarms ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_certificate_trust.plaintext_no_certificate_alarms FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_certificate_trust.plaintext_no_certificate_alarms FROM PUBLIC,anon,authenticated,service_role,gridex_ediel_certificate_authority_owner;
CREATE TRIGGER plaintext_no_certificate_alarms_immutable BEFORE UPDATE OR DELETE ON gridex_certificate_trust.plaintext_no_certificate_alarms FOR EACH ROW EXECUTE FUNCTION gridex_certificate_trust.immutable_v1();

-- Skrivs av servern omedelbart innan klartextsändningen; idempotent per meddelande.
CREATE FUNCTION gridex_certificate_trust.plaintext_alarm_record_v1(p_company_id uuid,p_environment text,p_message_id uuid,p_receiver_ediel_id text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result uuid;
BEGIN
 IF p_company_id IS NULL OR p_message_id IS NULL THEN RAISE EXCEPTION 'ediel_plaintext_alarm_scope_required'; END IF;
 INSERT INTO gridex_certificate_trust.plaintext_no_certificate_alarms(company_id,environment,message_id,receiver_ediel_id,message_family,mandatory_tls)
 VALUES(p_company_id,p_environment,p_message_id,p_receiver_ediel_id,'PRODAT',true)
 ON CONFLICT(company_id,message_id) DO NOTHING RETURNING id INTO result;
 IF result IS NULL THEN SELECT id INTO result FROM gridex_certificate_trust.plaintext_no_certificate_alarms WHERE company_id=p_company_id AND message_id=p_message_id; END IF;
 RETURN result;
END $$;

-- Adminläsning: aktören kontrolleras mot bolaget i databasen (communication.write).
CREATE FUNCTION gridex_certificate_trust.admin_overview_v1(p_actor uuid,p_company_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT gridex_certificate_trust.actor_authorized_v2(p_actor,p_company_id) THEN RAISE EXCEPTION 'ediel_certificate_trust_config_actor_not_authorized' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object(
  'proposals',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'environment',p.environment,'receiverEdielId',p.receiver_ediel_id,'registerVersion',p.register_version,
     'proposedBy',p.proposed_by,'proposedAt',p.proposed_at,'validFrom',p.scope->>'validFrom','validTo',p.scope->>'validTo') ORDER BY p.proposed_at DESC),'[]'::jsonb)
   FROM gridex_certificate_trust.publication_proposals p WHERE p.company_id=p_company_id AND p.status='proposed'),
  'crlAlarms',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'code',a.code,'failedAt',a.failed_at,'url',s.url,'previousNextUpdate',a.previous_next_update) ORDER BY a.failed_at DESC),'[]'::jsonb)
   FROM (SELECT * FROM gridex_certificate_trust.crl_fetch_alarms WHERE company_id=p_company_id ORDER BY failed_at DESC LIMIT 200) a JOIN gridex_certificate_trust.crl_sources s ON s.id=a.source_id),
  'plaintextAlarms',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'messageId',x.message_id,'environment',x.environment,'receiverEdielId',x.receiver_ediel_id,'createdAt',x.created_at) ORDER BY x.created_at DESC),'[]'::jsonb)
   FROM (SELECT * FROM gridex_certificate_trust.plaintext_no_certificate_alarms WHERE company_id=p_company_id ORDER BY created_at DESC LIMIT 200) x));
END $$;

REVOKE ALL ON FUNCTION gridex_certificate_trust.plaintext_alarm_record_v1(uuid,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role,gridex_ediel_certificate_authority_owner;
REVOKE ALL ON FUNCTION gridex_certificate_trust.admin_overview_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role,gridex_ediel_certificate_authority_owner;
GRANT EXECUTE ON FUNCTION gridex_certificate_trust.plaintext_alarm_record_v1(uuid,text,uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION gridex_certificate_trust.admin_overview_v1(uuid,uuid) TO service_role;

CREATE FUNCTION public.gridex_ediel_plaintext_alarm_record_v1(p_company_id uuid,p_environment text,p_message_id uuid,p_receiver_ediel_id text) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN IF current_user<>'service_role' THEN RAISE EXCEPTION 'ediel_certificate_trust_service_required' USING ERRCODE='42501'; END IF;
 RETURN gridex_certificate_trust.plaintext_alarm_record_v1(p_company_id,p_environment,p_message_id,p_receiver_ediel_id); END $$;
CREATE FUNCTION public.gridex_ediel_certificate_trust_admin_overview_v1(p_actor_user_id uuid,p_company_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN IF current_user<>'service_role' THEN RAISE EXCEPTION 'ediel_certificate_trust_service_required' USING ERRCODE='42501'; END IF;
 RETURN gridex_certificate_trust.admin_overview_v1(p_actor_user_id,p_company_id); END $$;
REVOKE ALL ON FUNCTION public.gridex_ediel_plaintext_alarm_record_v1(uuid,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role,gridex_ediel_certificate_authority_owner;
REVOKE ALL ON FUNCTION public.gridex_ediel_certificate_trust_admin_overview_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role,gridex_ediel_certificate_authority_owner;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_plaintext_alarm_record_v1(uuid,text,uuid,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_certificate_trust_admin_overview_v1(uuid,uuid) TO service_role;
COMMIT;
