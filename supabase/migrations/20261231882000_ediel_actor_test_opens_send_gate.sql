-- 1.16e. Ägarens beslut 2026-12-24: ett bolag med godkända aktörstester i Edielportalen, godkända av en superadmin i
-- systemet, får full produktion för de godkända rollerna när de tekniska kontrollerna är gröna.
--
-- Kontrollen av varje meddelande krävde ett bevis per kod, som ingen del av systemet kan registrera. Nu duger också ett
-- gällande aktörstest för samma bolag, roll och meddelandetyp.
--
-- * Bevis per kod gäller som förut.
-- * Alla andra kontroller per meddelande är oförändrade och prövas först: regelpaket, profil, rutt, certifikat, adress,
--   Ediel-id, ombud, roll, fullmakt, driftsättning och register. Spärren för nya affärer (NY.68) ändras inte och slås inte på.
-- * Bolaget måste vara aktivt och i drift, den första sändningen godkänd och sändlåset släppt.
-- * Koder som kräver en egen överenskommelse öppnas inte av aktörstestet.
-- * AI-listor omfattas inte. De har inget aktörstest.
SET lock_timeout = '5s';

DO $migration$
BEGIN
  IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p WHERE p.oid = 'public.ediel_scoped_capability_readiness_v1(uuid,uuid,uuid,text,text,text,text,uuid,text,text)'::regprocedure) <> 'c160db0b06e835b9198f03550e328ced'
    OR (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p WHERE p.oid = 'public.ediel_require_scoped_capability_for_message_v1(uuid,uuid)'::regprocedure) <> '581ef8bebab68072f538ee410fb4fbc7' THEN
    RAISE EXCEPTION 'scoped_capability_predecessor_required' USING ERRCODE = '55000';
  END IF;
END $migration$;

-- Koder som kräver en egen överenskommelse med motparten. E73 står inte här, för dess avtal prövas vid varje sändning.
CREATE OR REPLACE FUNCTION gridex_ediel_readiness.requires_own_agreement_v1(p_family text, p_code text, p_subtype text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 SELECT coalesce(p_family='PRODAT' AND (p_code||':'||coalesce(p_subtype,'')) IN ('Z03:H','Z04:H','Z05:H','Z08:LK')
  OR p_family='UTILTS' AND p_code IN ('E72','E74','S06','S07'),true)
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.requires_own_agreement_v1(text,text,text) FROM PUBLIC, anon, authenticated;

-- Aktörstestet som räcker för meddelandet, eller NULL. Den som anropar har redan prövat meddelandet i capture.
CREATE OR REPLACE FUNCTION gridex_ediel_readiness.actor_test_send_proof_v1(p_company_id uuid, p_message_id uuid, p_actor_role text, p_family text, p_code text, p_subtype text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE m public.ediel_messages%rowtype; v_role text:=gridex_ediel_readiness.new_business_role_v1(p_actor_role); wire_sender text; mail_from text; proof uuid;
BEGIN
 IF v_role IS NULL OR p_family IS NULL OR p_family NOT IN ('PRODAT','UTILTS') OR gridex_ediel_readiness.requires_own_agreement_v1(p_family,p_code,p_subtype) THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT FROM public.companies c JOIN public.ediel_production_state s ON s.company_id=c.id JOIN public.ediel_send_locks l ON l.company_id=c.id AND l.environment='production'
   WHERE c.id=p_company_id AND c.status='active' AND s.state='live' AND s.first_live_send_approved_at IS NOT NULL AND l.locked IS FALSE AND l.status<>'active') THEN RETURN NULL; END IF;
 SELECT x.* INTO m FROM public.ediel_messages x WHERE x.id=p_message_id AND x.company_id=p_company_id AND x.environment='production' AND x.direction='outbound' AND x.message_family=p_family;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT max((t#>>'{elements,2,0}')||coalesce(':'||nullif(t#>>'{elements,2,2}',''),'')) INTO wire_sender
  FROM jsonb_array_elements(coalesce(gridex_utilts_binding.wire_tokens_v1(m.raw_payload),'[]')) t WHERE t->>'tag'='UNB';
 IF wire_sender IS NULL THEN RETURN NULL; END IF;
 -- Ruttens brevlåda är avsändaren när rutten har en. Annars prövas bolagets adresser i registrets jämförelse.
 SELECT b.email_address INTO mail_from FROM public.ediel_route_profiles r JOIN public.ediel_mailboxes b ON b.id=r.mailbox_id WHERE r.id=m.route_profile_id AND r.company_id=p_company_id;
 IF gridex_ediel_readiness.new_business_status_v1(p_company_id,v_role,p_family,jsonb_build_object('unbSender',wire_sender,'smtpFrom',mail_from))->>'status' IS DISTINCT FROM 'approved' THEN RETURN NULL; END IF;
 SELECT x.id INTO proof FROM public.ediel_agt_readiness x WHERE x.company_id=p_company_id AND x.message_family=p_family AND gridex_ediel_readiness.new_business_role_v1(x.actor_role)=v_role
  AND x.portal_status='approved' AND x.evidence_approved_at IS NOT NULL ORDER BY (x.actor_role=v_role) DESC,x.id LIMIT 1;
 RETURN proof;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.actor_test_send_proof_v1(uuid,uuid,text,text,text,text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ediel_scoped_capability_readiness_v1(p_company_id uuid, p_message_id uuid, p_legal_actor_id uuid, p_actor_role text, p_family text, p_code text, p_subtype text, p_assignment_id uuid, p_release_sha text, p_rulepack_hash text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'gridex_ediel_readiness'
    AS $$
DECLARE current_evidence jsonb; proof gridex_ediel_readiness.evidence%rowtype; actor_test uuid;
BEGIN
 current_evidence:=gridex_ediel_readiness.capture(p_company_id,p_message_id,p_legal_actor_id,p_actor_role,p_family,p_code,p_subtype,p_assignment_id,p_release_sha,p_rulepack_hash);
 SELECT * INTO proof FROM gridex_ediel_readiness.evidence WHERE company_id=p_company_id AND scope=current_evidence->'scope' AND dependency_hash=current_evidence->>'dependencyHash' AND expires_at>clock_timestamp() ORDER BY verified_at DESC,id LIMIT 1;
 -- Evidence revocation/expiry is re-read, not cached in the immutable proof.
 IF FOUND AND NOT EXISTS(SELECT FROM jsonb_array_elements(proof.certification_records) old LEFT JOIN public.ediel_certification_evidence live ON live.id=(old->>'id')::uuid AND live.company_id=p_company_id
    WHERE live.id IS NULL OR to_jsonb(live) IS DISTINCT FROM old OR live.status<>'passed'
      OR (live.evidence_type='AGT' AND gridex_ediel_readiness.agt_current_for_agent_change(p_company_id,p_actor_role,p_family,live.tested_at) IS NOT TRUE)
      OR (live.approved_at BETWEEN live.tested_at AND clock_timestamp()) IS NOT TRUE
      OR NOT isfinite(live.tested_at) OR NOT isfinite(live.approved_at)
      OR NOT isfinite(live.valid_until)
      OR (live.valid_until IS NOT NULL AND live.valid_until<=clock_timestamp())) THEN
  RETURN current_evidence||jsonb_build_object('ready',true,'evidenceId',proof.id,'expiresAt',proof.expires_at);
 END IF;
 -- Kontrollerna i capture är redan godkända här. Det godkända aktörstestet ersätter bara beviset per kod. Det läses om varje gång.
 actor_test:=gridex_ediel_readiness.actor_test_send_proof_v1(p_company_id,p_message_id,p_actor_role,p_family,p_code,p_subtype);
 IF actor_test IS NOT NULL THEN
  RETURN current_evidence||jsonb_build_object('ready',true,'evidenceId',actor_test,'expiresAt',clock_timestamp()+interval '5 minutes','evidenceKind','actor_test');
 END IF;
 RETURN current_evidence||jsonb_build_object('ready',false,'evidenceId',NULL,'expiresAt',NULL);
END $$;

CREATE OR REPLACE FUNCTION public.ediel_require_scoped_capability_for_message_v1(p_company_id uuid, p_message_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'gridex_ediel_readiness'
    AS $$
DECLARE m public.ediel_messages%rowtype; proof gridex_ediel_readiness.evidence%rowtype; release_sha text; current_evidence jsonb; derived jsonb;
BEGIN
 IF p_company_id IS NULL OR p_message_id IS NULL THEN RAISE EXCEPTION 'ediel_scoped_capability_evidence_required'; END IF;
 SELECT * INTO m FROM public.ediel_messages WHERE id=p_message_id AND company_id=p_company_id FOR SHARE;
 IF NOT FOUND OR m.direction<>'outbound' THEN RAISE EXCEPTION 'ediel_scoped_capability_evidence_required'; END IF;
 IF m.environment<>'production' OR m.message_family IN ('CONTRL','APERAK','UTILTS_ERR') OR (m.message_family='UTILTS' AND m.message_code='ERR') THEN RETURN; END IF;
 IF m.message_family NOT IN ('PRODAT','UTILTS','AI_LIST') THEN RETURN; END IF;
 derived:=gridex_ediel_readiness.source_scope(m);
 SELECT r.capability_fingerprint INTO release_sha FROM public.platform_release_receipts r WHERE r.environment='production' AND r.status='verified' AND r.verified_at IS NOT NULL AND r.capability_fingerprint IS NOT NULL ORDER BY r.verified_at DESC,r.recorded_at DESC,r.id LIMIT 1 FOR SHARE;
 FOR proof IN SELECT e.* FROM gridex_ediel_readiness.evidence e WHERE e.company_id=p_company_id AND e.scope->>'actorId'=derived->>'actorId'
  AND e.scope->>'actorRole'=derived->>'actorRole' AND e.scope->>'family'=derived->>'family' AND e.scope->>'code'=derived->>'code'
  AND e.scope->>'subtype' IS NOT DISTINCT FROM derived->>'subtype' AND e.scope->>'assignmentId' IS NOT DISTINCT FROM derived->>'assignmentId'
  AND e.expires_at>clock_timestamp() ORDER BY e.verified_at DESC,e.id LOOP
  BEGIN
   current_evidence:=public.ediel_scoped_capability_readiness_v1(p_company_id,m.id,(derived->>'actorId')::uuid,derived->>'actorRole',derived->>'family',derived->>'code',derived->>'subtype',(derived->>'assignmentId')::uuid,release_sha,CASE WHEN m.message_family='AI_LIST' THEN proof.dependencies->>'rulepackHash' ELSE m.rule_pack_checksum END);
   IF current_evidence->'ready'='true'::jsonb THEN RETURN; END IF;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN CONTINUE;
  END;
 END LOOP;
 -- Utan bevis per kod prövas samma kontroller en gång, med det godkända aktörstestet som grund.
 IF m.message_family IN ('PRODAT','UTILTS') THEN
  BEGIN
   current_evidence:=public.ediel_scoped_capability_readiness_v1(p_company_id,m.id,(derived->>'actorId')::uuid,derived->>'actorRole',derived->>'family',derived->>'code',derived->>'subtype',(derived->>'assignmentId')::uuid,release_sha,m.rule_pack_checksum);
   IF current_evidence->'ready'='true'::jsonb THEN RETURN; END IF;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN NULL;
  END;
 END IF;
 RAISE EXCEPTION 'ediel_scoped_capability_evidence_required';
END $$;
