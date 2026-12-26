-- r4456 25.14: en superadmin kan intyga att bolagets aktörstester är godkända, utan skärmbild, resultat eller datum.
-- Intyget är en egen rad med vem, när och vilka uppgifter det gäller. Det skrivs aldrig i portalens bevis.
-- Migreringen skapar inget intyg och aktiverar inget bolag.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE TABLE gridex_ediel_readiness.production_attestations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
 actor_role text NOT NULL CHECK (actor_role IN ('supplier','esco')),
 message_family text NOT NULL CHECK (message_family IN ('PRODAT','UTILTS')),
 attested_by uuid NOT NULL,
 attested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 identity jsonb NOT NULL CHECK (nullif(identity->>'legalEdielId','') IS NOT NULL),
 bindings jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(bindings)='array'),
 reference text CHECK (length(reference) BETWEEN 1 AND 500),
 note text CHECK (length(note) BETWEEN 1 AND 500),
 tested_on date CHECK (isfinite(tested_on)),
 held_digest text,
 settled_at timestamptz,
 ended_at timestamptz,
 ended_by uuid,
 ended_reason text,
 CONSTRAINT production_attestations_ended_check CHECK ((ended_at IS NULL)=(ended_reason IS NULL) AND (ended_at IS NOT NULL OR ended_by IS NULL))
);
CREATE UNIQUE INDEX production_attestations_one_active_uidx ON gridex_ediel_readiness.production_attestations (company_id,actor_role,message_family) WHERE ended_at IS NULL;
CREATE INDEX production_attestations_company_idx ON gridex_ediel_readiness.production_attestations (company_id,attested_at DESC);
ALTER TABLE gridex_ediel_readiness.production_attestations ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_readiness.production_attestations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_ediel_readiness.production_attestations FROM PUBLIC,anon,authenticated,service_role;
COMMENT ON TABLE gridex_ediel_readiness.production_attestations IS 'Intygat av superadmin utan bilaga. Skrivs bara av funktioner. Ett intyg avslutas och ändras inte. Det är inget bevis från Edielportalen.';

-- Vem, när och vad är låst. Ett värde som saknades får läggas till, men ett värde som finns får inte bytas.
CREATE FUNCTION gridex_ediel_readiness.keep_attestation_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF OLD.ended_at IS NOT NULL OR (OLD.settled_at IS NOT NULL AND NEW.settled_at IS DISTINCT FROM OLD.settled_at)
  OR to_jsonb(NEW)-ARRAY['identity','bindings','settled_at','ended_at','ended_by','ended_reason'] IS DISTINCT FROM to_jsonb(OLD)-ARRAY['identity','bindings','settled_at','ended_at','ended_by','ended_reason']
  OR NOT NEW.bindings @> OLD.bindings
  OR EXISTS(SELECT FROM jsonb_each(OLD.identity) o WHERE CASE jsonb_typeof(o.value) WHEN 'array' THEN (NEW.identity->o.key @> o.value) IS NOT TRUE ELSE NEW.identity->o.key IS DISTINCT FROM o.value END) THEN
  RAISE EXCEPTION 'ediel_attestation_locked' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER production_attestations_history BEFORE UPDATE ON gridex_ediel_readiness.production_attestations FOR EACH ROW EXECUTE FUNCTION gridex_ediel_readiness.keep_attestation_v1();

CREATE FUNCTION gridex_ediel_readiness.has_production_role_v1(p_company_id uuid,p_actor_role text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT EXISTS(SELECT FROM public.tenant_actor_roles t WHERE t.company_id=p_company_id AND t.environment='production'
  AND gridex_ediel_readiness.new_business_role_v1(t.role_code)=p_actor_role AND t.valid_from<=now() AND (t.valid_to IS NULL OR t.valid_to>now()))
$$;

-- Uppgifterna som ett intyg binds till. Det som inte går att avgöra tas inte med, så att det kan bindas när det har registrerats.
CREATE FUNCTION gridex_ediel_readiness.attestable_identity_v1(p_company_id uuid,p_actor_role text,p_message_family text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE c jsonb:=gridex_ediel_readiness.current_portal_identity_v1(p_company_id,p_actor_role,p_message_family)-'takenAt';
BEGIN
 -- Ombudet finns men saknar fullmakt för rollen. Då är det inte klart vem som blir avsändare.
 IF c->'transportAgentEdielId'='null' AND EXISTS(SELECT FROM public.tenant_counterparty_relations r WHERE r.company_id=p_company_id AND r.environment='production'
   AND r.relation_type='ediel_transport_agent' AND r.is_enabled AND r.valid_from<=now() AND (r.valid_to IS NULL OR r.valid_to>now())) THEN
  c:=c-ARRAY['transportAgentEdielId','unbEdielIds'];
 END IF;
 IF jsonb_typeof(c->'unbEdielIds')='array' THEN c:=c||jsonb_build_object('unbId',split_part(c#>>'{unbEdielIds,0}',':',1)); END IF;
 -- Utan rutt eller avsändarinställning finns ingen subadress att binda.
 IF NOT c ? 'unbSubaddresses' THEN c:=c-'unbEdielIds'; END IF;
 RETURN c-'unbSubaddresses';
END $$;

-- Det gällande intyget jämfört med dagens uppgifter. System och version jämförs inte här: bara en människa som ändrar dem
-- avslutar intyget (ediel_save_portal_system_v1). En driftsättning, regelutgåva eller migrering gör det aldrig.
CREATE FUNCTION gridex_ediel_readiness.attestation_state_v1(p_company_id uuid,p_actor_role text,p_message_family text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE a gridex_ediel_readiness.production_attestations%rowtype; c jsonb;
BEGIN
 SELECT x.* INTO a FROM gridex_ediel_readiness.production_attestations x WHERE x.company_id=p_company_id AND x.actor_role=p_actor_role AND x.message_family=p_message_family AND x.ended_at IS NULL;
 IF NOT FOUND THEN RETURN NULL; END IF;
 c:=gridex_ediel_readiness.attestable_identity_v1(p_company_id,p_actor_role,p_message_family);
 RETURN jsonb_build_object('id',a.id,'attestedAt',a.attested_at,'identity',a.identity,'current',c,
  'different',(SELECT coalesce(jsonb_agg(k ORDER BY k),'[]') FROM (
    SELECT 'actorRole' AS k WHERE NOT gridex_ediel_readiness.has_production_role_v1(p_company_id,p_actor_role)
    UNION ALL SELECT k FROM unnest(ARRAY['legalEdielId','transportAgentEdielId','unbId']) k WHERE a.identity ? k AND c ? k AND a.identity->k IS DISTINCT FROM c->k
    UNION ALL SELECT k FROM unnest(ARRAY['unbEdielIds','edielAddresses']) k WHERE a.identity ? k AND c ? k AND NOT (a.identity->k) @> (c->k)) d),
  'unresolved',(SELECT coalesce(jsonb_agg(k ORDER BY k),'[]') FROM unnest(ARRAY['legalEdielId','transportAgentEdielId','unbId','edielAddresses','systemName']) k WHERE NOT c ? k AND NOT (k='systemName' AND a.identity ? k)));
END $$;

CREATE FUNCTION gridex_ediel_readiness.end_attestation_v1(p_id uuid,p_actor_user_id uuid,p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE a gridex_ediel_readiness.production_attestations%rowtype;
BEGIN
 UPDATE gridex_ediel_readiness.production_attestations x SET ended_at=clock_timestamp(),ended_by=p_actor_user_id,ended_reason=p_reason WHERE x.id=p_id AND x.ended_at IS NULL RETURNING x.* INTO a;
 IF NOT FOUND THEN RETURN; END IF;
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata) VALUES(a.company_id,p_actor_user_id,'ediel_production_attestation',a.id::text,'ediel_production_attestation_ended',
  jsonb_build_object('actorRole',a.actor_role,'messageFamily',a.message_family,'reason',p_reason));
END $$;

-- Avslutar intyg vars uppgifter har ändrats och binder det första värde som registreras för en uppgift som saknades.
CREATE FUNCTION gridex_ediel_readiness.sync_attestations_v1(p_company_id uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE a gridex_ediel_readiness.production_attestations%rowtype; s jsonb; c jsonb; diff jsonb; bound jsonb; added jsonb; item text; who uuid; ended integer:=0;
BEGIN
 FOR a IN SELECT x.* FROM gridex_ediel_readiness.production_attestations x WHERE x.ended_at IS NULL AND (p_company_id IS NULL OR x.company_id=p_company_id) ORDER BY x.company_id,x.id FOR UPDATE LOOP
  s:=gridex_ediel_readiness.attestation_state_v1(a.company_id,a.actor_role,a.message_family);c:=s->'current';diff:=s->'different';bound:=a.identity;added:='[]';
  -- Innan bolaget är i drift läggs rutterna upp. En ny subadress till samma id hör då till det som ska fyllas i.
  IF a.settled_at IS NULL AND diff ? 'unbEdielIds' AND NOT diff ? 'unbId' THEN
   diff:=diff-'unbEdielIds';bound:=bound||jsonb_build_object('unbEdielIds',(SELECT jsonb_agg(DISTINCT v) FROM jsonb_array_elements((a.identity->'unbEdielIds')||(c->'unbEdielIds')) v));
   added:=added||jsonb_build_array(jsonb_build_object('key','unbEdielIds','value',bound->'unbEdielIds'));
  END IF;
  IF jsonb_array_length(diff)>0 THEN
   PERFORM gridex_ediel_readiness.end_attestation_v1(a.id,NULL,CASE WHEN diff ? 'actorRole' THEN 'Rollen finns inte längre i produktion.' WHEN diff ? 'edielAddresses' THEN 'Ediel-adressen har ändrats.'
     WHEN diff ? 'legalEdielId' THEN 'Bolagets Ediel-id har ändrats.' ELSE 'Ombudet eller id i UNB har ändrats.' END||' Nytt intyg krävs.');
   ended:=ended+1;CONTINUE;
  END IF;
  FOREACH item IN ARRAY ARRAY['transportAgentEdielId','unbId','unbEdielIds','edielAddresses','systemName'] LOOP
   IF bound ? item OR NOT c ? item THEN CONTINUE; END IF;
   bound:=bound||jsonb_build_object(item,c->item);
   IF item='systemName' THEN bound:=bound||jsonb_build_object('systemVersion',c->'systemVersion'); END IF;
   added:=added||jsonb_build_array(jsonb_build_object('key',item,'value',c->item));
  END LOOP;
  IF jsonb_array_length(added)>0 THEN
   SELECT jsonb_agg(v||jsonb_build_object('boundAt',clock_timestamp(),'registeredBy',CASE v->>'key'
      WHEN 'edielAddresses' THEN (SELECT coalesce(b.updated_by,b.created_by) FROM public.ediel_mailboxes b WHERE b.environment='production' AND b.is_active AND (b.company_id=a.company_id OR b.company_id IS NULL)
        AND v->'value' ? lower(btrim(b.email_address)) ORDER BY b.company_id NULLS LAST,b.updated_at DESC LIMIT 1)
      WHEN 'systemName' THEN (SELECT g.system_changed_by FROM public.ediel_new_business_gate_settings g)
      ELSE (SELECT coalesce(r.updated_by,r.created_by) FROM public.ediel_route_profiles r WHERE r.company_id=a.company_id AND r.environment='production' ORDER BY r.updated_at DESC,r.id LIMIT 1) END)) INTO added
    FROM jsonb_array_elements(added) v;
   UPDATE gridex_ediel_readiness.production_attestations x SET identity=bound,bindings=x.bindings||added WHERE x.id=a.id;
   SELECT (v->>'registeredBy')::uuid INTO who FROM jsonb_array_elements(added) v WHERE v->>'registeredBy' IS NOT NULL LIMIT 1;
   INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata) VALUES(a.company_id,who,'ediel_production_attestation',a.id::text,'ediel_production_attestation_value_bound',
    jsonb_build_object('actorRole',a.actor_role,'messageFamily',a.message_family,'added',added));
  END IF;
  -- Ett bolag som redan är i drift utan låst avsändarprofil väntar inte på något.
  IF a.settled_at IS NULL AND EXISTS(SELECT FROM public.ediel_production_state p WHERE p.company_id=a.company_id AND p.state='live' AND p.first_live_send_approved_at IS NOT NULL)
   AND NOT EXISTS(SELECT FROM public.ediel_actor_settings k WHERE k.company_id=a.company_id AND k.environment='production' AND k.is_active
     AND gridex_ediel_readiness.new_business_role_v1(k.actor_role)=a.actor_role AND k.production_send_lock_enabled AND NOT k.first_production_send_approved) THEN
   UPDATE gridex_ediel_readiness.production_attestations x SET settled_at=clock_timestamp() WHERE x.id=a.id;
  END IF;
 END LOOP;
 RETURN ended;
END $$;

-- Den gamla funktionen läser bara portalens bevis och är oförändrad. Den nya har samma namn som förut och räknar också intyget,
-- så varje kontroll som frågar efter ett godkänt aktörstest får samma svar.
ALTER FUNCTION gridex_ediel_readiness.new_business_status_v1(uuid,text,text,jsonb) RENAME TO portal_evidence_status_v1;
CREATE FUNCTION gridex_ediel_readiness.new_business_status_v1(p_company_id uuid,p_actor_role text,p_message_family text,p_message jsonb DEFAULT NULL::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
 base jsonb:=gridex_ediel_readiness.portal_evidence_status_v1(p_company_id,p_actor_role,p_message_family,p_message);
 v_role text:=gridex_ediel_readiness.new_business_role_v1(p_actor_role); s jsonb; ids jsonb; v_from text:=p_message->>'smtpFrom'; v_reason text; v_text text; v_differs jsonb:='[]'; v_unresolved jsonb:='[]';
BEGIN
 s:=gridex_ediel_readiness.attestation_state_v1(p_company_id,v_role,p_message_family);
 IF s IS NULL OR jsonb_array_length(s->'different')>0 THEN RETURN base; END IF;
 -- Ett bevis som var godkänt redan före intyget gäller i första hand.
 IF base->>'status'='approved' AND EXISTS(SELECT FROM public.ediel_agt_readiness r WHERE r.company_id=p_company_id AND r.message_family=p_message_family
   AND gridex_ediel_readiness.new_business_role_v1(r.actor_role)=v_role AND r.portal_status='approved' AND r.evidence_approved_at<=(s->>'attestedAt')::timestamptz) THEN RETURN base; END IF;
 IF p_message ? 'unbSender' THEN
  ids:=coalesce(s#>'{current,unbEdielIds}',s#>'{identity,unbEdielIds}',gridex_ediel_readiness.current_portal_identity_v1(p_company_id,v_role,p_message_family)->'unbEdielIds','[]');
 END IF;
 IF jsonb_array_length(s->'unresolved')>0 THEN
  v_reason:='identity_unresolved';v_unresolved:=s->'unresolved';v_text:='Intygat av superadmin utan bilaga. Uppgifter saknas i drift.';
 ELSIF p_message->>'unbSender' IS NOT NULL AND NOT ids ? (p_message->>'unbSender') THEN
  v_reason:='identity_differs_from_evidence';v_differs:='["unbEdielId"]';v_text:='Filens avsändare omfattas inte av intyget.';
 ELSIF v_from IS NOT NULL AND gridex_ediel_readiness.mail_address_v1(v_from) IS NULL THEN
  v_reason:='sender_address_missing';v_text:='Mejlets avsändaradress saknas. Den måste vara den Ediel-adress som intyget gäller.';
 ELSIF v_from IS NOT NULL AND NOT (s#>'{current,edielAddresses}') ? gridex_ediel_readiness.mail_address_v1(v_from) THEN
  v_reason:='sender_address_differs_from_evidence';v_differs:='["edielAddress"]';v_text:='Mejlet sänds från en annan adress än den Ediel-adress som intyget gäller.';
 ELSE
  RETURN base||jsonb_build_object('outcome','tillåt','proceed',true,'status','approved','reasonCode','approved','basis','attested','attestationId',s->'id','message','Intygat av superadmin utan bilaga.',
   'approvedAt',s->'attestedAt','lapsedAt',NULL,'deadlineAt',NULL,'evidenceAfter',NULL,'evidenceReference','intyg:'||(s->>'id'),'missing','[]'::jsonb,'differs','[]'::jsonb,'unresolved','[]'::jsonb);
 END IF;
 IF base->>'status'='approved' THEN RETURN base; END IF;
 RETURN base||jsonb_build_object('reasonCode',v_reason,'basis','attested','attestationId',s->'id','message',v_text,'missing','["production_identity"]'::jsonb,'differs',v_differs,'unresolved',v_unresolved);
END $$;

CREATE OR REPLACE FUNCTION gridex_ediel_readiness.approved_actor_tests_v1(p_company_id uuid) RETURNS TABLE(actor_role text,message_family text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT x.role,x.family FROM (SELECT gridex_ediel_readiness.new_business_role_v1(a.actor_role) AS role,a.message_family AS family FROM public.ediel_agt_readiness a
  WHERE a.company_id=p_company_id AND a.portal_status='approved' AND a.evidence_approved_at IS NOT NULL AND a.message_family IN ('PRODAT','UTILTS')
  UNION SELECT t.actor_role,t.message_family FROM gridex_ediel_readiness.production_attestations t WHERE t.company_id=p_company_id AND t.ended_at IS NULL) x
 WHERE x.role IS NOT NULL AND gridex_ediel_readiness.new_business_status_v1(p_company_id,x.role,x.family)->>'status'='approved'
$$;

-- Plattformens gemensamma prov. Ett intyg har inget datum och ingen referens om superadmin inte har angett det.
ALTER TABLE gridex_ediel_readiness.platform_evidence DROP CONSTRAINT platform_evidence_decision_check, DROP CONSTRAINT platform_evidence_check;
ALTER TABLE gridex_ediel_readiness.platform_evidence ADD CONSTRAINT platform_evidence_decision_check CHECK (decision IN ('approved','revoked','attested')),
 ADD CONSTRAINT platform_evidence_check CHECK (CASE decision
  WHEN 'revoked' THEN nullif(btrim(reason),'') IS NOT NULL
  WHEN 'attested' THEN valid_until IS NULL AND (tested_at IS NULL OR (isfinite(tested_at) AND tested_at<=decided_at))
  ELSE nullif(btrim(external_reference),'') IS NOT NULL AND nullif(btrim(document_reference),'') IS NOT NULL AND tested_at IS NOT NULL AND isfinite(tested_at) AND tested_at<=decided_at
   AND (valid_until IS NULL OR (isfinite(valid_until) AND valid_until>decided_at)) END);

-- Beviset för den motorversion som körs. Annars det senaste intyget, som gäller tills en superadmin återkallar det. En ny version av systemet avslutar det inte.
CREATE FUNCTION gridex_ediel_readiness.platform_proof_v1(p_evidence_type text) RETURNS SETOF gridex_ediel_readiness.platform_evidence
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT c.* FROM (
  (SELECT x AS item,1 AS rank FROM gridex_ediel_readiness.platform_evidence x WHERE x.evidence_type=p_evidence_type AND x.engine_schema_version=public.canonical_current_ediel_engine_schema_version() ORDER BY x.position DESC LIMIT 1)
  UNION ALL
  (SELECT x,2 FROM gridex_ediel_readiness.platform_evidence x WHERE x.evidence_type=p_evidence_type AND x.decision='attested'
    AND NOT EXISTS(SELECT FROM gridex_ediel_readiness.platform_evidence y WHERE y.evidence_type=x.evidence_type AND y.decision='revoked' AND y.position>x.position) ORDER BY x.position DESC LIMIT 1)) v
 CROSS JOIN LATERAL (SELECT (v.item).*) c
 ORDER BY (c.decision IN ('approved','attested') AND (c.valid_until IS NULL OR c.valid_until>now())) DESC,v.rank LIMIT 1
$$;

DO $patch$
DECLARE p record; body text;
BEGIN
 FOR p IN SELECT * FROM (VALUES
  ('gridex_ediel_readiness.production_evidence_v1(uuid,boolean)',
   $a$  SELECT x.* INTO p FROM gridex_ediel_readiness.platform_evidence x
   WHERE x.evidence_type = wanted AND x.engine_schema_version = public.canonical_current_ediel_engine_schema_version() ORDER BY x.position DESC LIMIT 1;$a$,
   $b$  SELECT x.* INTO p FROM gridex_ediel_readiness.platform_proof_v1(wanted) x;$b$),
  ('gridex_ediel_readiness.production_evidence_v1(uuid,boolean)',$a$WHEN p.decision <> 'approved' THEN 'revoked'$a$,$b$WHEN p.decision = 'revoked' THEN 'revoked'$b$),
  ('gridex_ediel_readiness.production_evidence_v1(uuid,boolean)',
   $a$  items := items || jsonb_build_object('type', wanted, 'status', status, 'source', 'platform', 'reference', p.external_reference, 'document', p.document_reference,
   'testedAt', p.tested_at, 'approvedAt', p.decided_at, 'validUntil', p.valid_until, 'faults', '[]'::jsonb);$a$,
   $b$  items := items || (jsonb_build_object('type', wanted, 'status', status, 'source', 'platform', 'reference', p.external_reference, 'document', p.document_reference,
   'testedAt', p.tested_at, 'approvedAt', p.decided_at, 'validUntil', p.valid_until, 'faults', '[]'::jsonb) || CASE WHEN p.decision = 'attested' THEN '{"basis":"attested"}' ELSE '{}' END::jsonb);$b$),
  ('gridex_ediel_readiness.production_evidence_v1(uuid,boolean)',
   $a$jsonb_agg(jsonb_build_object('actorRole', t.actor_role, 'messageFamily', t.message_family) ORDER BY$a$,
   $b$jsonb_agg(jsonb_build_object('actorRole', t.actor_role, 'messageFamily', t.message_family) || CASE WHEN gridex_ediel_readiness.new_business_status_v1(p_company_id, t.actor_role, t.message_family) ->> 'basis' = 'attested' THEN '{"basis":"attested"}' ELSE '{}' END::jsonb ORDER BY$b$),
  ('gridex_ediel_readiness.production_evidence_v1(uuid,boolean)',
   $a$NOT p_approving AND EXISTS(SELECT FROM public.ediel_agt_readiness a WHERE a.company_id = p_company_id AND a.message_family IN ('PRODAT', 'UTILTS')
  AND coalesce(a.evidence_approved_at, a.previously_approved_at) IS NOT NULL);$a$,
   $b$NOT p_approving AND (EXISTS(SELECT FROM public.ediel_agt_readiness a WHERE a.company_id = p_company_id AND a.message_family IN ('PRODAT', 'UTILTS')
  AND coalesce(a.evidence_approved_at, a.previously_approved_at) IS NOT NULL) OR EXISTS(SELECT FROM gridex_ediel_readiness.production_attestations a WHERE a.company_id = p_company_id AND a.settled_at IS NOT NULL));$b$),
  ('gridex_ediel_readiness.actor_test_send_proof_v1(uuid,uuid,text,text,text,text)',$a$ RETURN proof;$a$,
   $b$ RETURN coalesce((SELECT t.id FROM gridex_ediel_readiness.production_attestations t WHERE t.company_id=p_company_id AND t.actor_role=v_role AND t.message_family=p_family AND t.ended_at IS NULL
   AND gridex_ediel_readiness.new_business_status_v1(p_company_id,v_role,p_family)->>'attestationId'=t.id::text),proof);$b$),
  ('gridex_ediel_readiness.reconcile_portal_identity_v1(uuid,boolean)',$a$ RETURN lapsed;$a$,$b$ PERFORM gridex_ediel_readiness.sync_attestations_v1(p_company_id);
 RETURN lapsed;$b$),
  ('public.ediel_register_portal_status_v1(uuid,uuid,text,text,jsonb)',$a$IF gridex_ediel_readiness.new_business_status_v1(p_company_id,v_role,p_message_family)->>'outcome'='tillåt'$a$,
   $b$IF gridex_ediel_readiness.portal_evidence_status_v1(p_company_id,v_role,p_message_family)->>'outcome'='tillåt'$b$),
  ('public.ediel_save_portal_system_v1(uuid,text,text,text)',$a$ affected:=gridex_ediel_readiness.reconcile_portal_identity_v1(NULL,true);$a$,
   $b$ affected:=gridex_ediel_readiness.end_system_attestations_v1(p_message_family,v_name,v_version,p_actor_user_id);
 affected:=affected+gridex_ediel_readiness.reconcile_portal_identity_v1(NULL,true);$b$),
  ('public.ediel_new_business_overview_v1(uuid)',$a$    'systems',jsonb_build_object($a$,
   $b$    'attested',(SELECT jsonb_object_agg(f.family,(SELECT count(*) FROM gridex_ediel_readiness.production_attestations t WHERE t.message_family=f.family AND t.ended_at IS NULL AND t.identity ? 'systemName')) FROM unnest(ARRAY['PRODAT','UTILTS']) f(family)),
    'systems',jsonb_build_object($b$),
  ('public.ediel_production_activation_options_v1(uuid,uuid,text)',$a$THEN missing:=missing||'actor_test_not_approved'::text; END IF;$a$,
   $b$THEN missing:=missing||CASE WHEN decision->>'basis'='attested' THEN ARRAY(SELECT 'attested_'||k FROM jsonb_array_elements_text(decision->'unresolved') k) ELSE ARRAY['actor_test_not_approved'] END; END IF;$b$),
  ('public.ediel_production_activation_options_v1(uuid,uuid,text)',$a$  result:=result||jsonb_build_array(jsonb_build_object($a$,
   $b$  result:=result||jsonb_build_array(CASE WHEN decision ? 'basis' THEN jsonb_build_object('basis',decision->'basis') ELSE '{}' END||jsonb_build_object($b$)
 ) v(signature,old_text,new_text) LOOP
  body:=pg_get_functiondef(p.signature::regprocedure);
  IF (length(body)-length(replace(body,p.old_text,'')))/length(p.old_text)<>1 THEN RAISE EXCEPTION 'r4456_655001_unexpected_predecessor:%',p.signature; END IF;
  EXECUTE replace(body,p.old_text,p.new_text);
 END LOOP;
END $patch$;

-- En människa har ändrat det registrerade systemet eller versionen.
CREATE FUNCTION gridex_ediel_readiness.end_system_attestations_v1(p_message_family text,p_name text,p_version text,p_actor_user_id uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE item uuid; ended integer:=0;
BEGIN
 FOR item IN SELECT x.id FROM gridex_ediel_readiness.production_attestations x WHERE x.message_family=p_message_family AND x.ended_at IS NULL AND x.identity ? 'systemName'
   AND (x.identity->>'systemName',x.identity->>'systemVersion') IS DISTINCT FROM (p_name,p_version) ORDER BY x.company_id,x.id LOOP
  PERFORM gridex_ediel_readiness.end_attestation_v1(item,p_actor_user_id,'Systemet eller versionen har ändrats. Nytt intyg krävs.');ended:=ended+1;
 END LOOP;
 RETURN ended;
END $$;

-- Portalen visar något annat än Godkänd efter intyget. Då gäller portalen.
CREATE FUNCTION gridex_ediel_readiness.end_contradicted_attestation_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE item uuid;
BEGIN
 FOR item IN SELECT x.id FROM gridex_ediel_readiness.production_attestations x WHERE x.company_id=NEW.company_id AND x.ended_at IS NULL
   AND x.actor_role=gridex_ediel_readiness.new_business_role_v1(NEW.actor_role) AND x.message_family=NEW.message_family LOOP
  PERFORM gridex_ediel_readiness.end_attestation_v1(item,NEW.created_by,NEW.reason);
 END LOOP;
 RETURN NULL;
END $$;
CREATE TRIGGER ediel_attestation_contradicted AFTER INSERT ON public.ediel_retest_invalidations FOR EACH ROW WHEN (NEW.source_type='portal_status_change') EXECUTE FUNCTION gridex_ediel_readiness.end_contradicted_attestation_v1();

-- Rollen och ombudet kan bytas i två steg i samma transaktion. Därför prövas de när transaktionen är klar.
CREATE FUNCTION gridex_ediel_readiness.attested_role_changed_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 PERFORM gridex_ediel_readiness.sync_attestations_v1(x.company_id) FROM (SELECT OLD.company_id UNION SELECT NEW.company_id) x WHERE x.company_id IS NOT NULL;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER ediel_attested_role_changed AFTER INSERT OR UPDATE OR DELETE ON public.tenant_actor_roles DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gridex_ediel_readiness.attested_role_changed_v1();
CREATE CONSTRAINT TRIGGER ediel_attested_agent_changed AFTER INSERT OR UPDATE OR DELETE ON public.tenant_counterparty_relations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION gridex_ediel_readiness.attested_role_changed_v1();

-- Avsändarens godkännande bygger på intyget och faller med det, som för ett bevis.
CREATE TRIGGER withdraw_sender_test AFTER UPDATE ON gridex_ediel_readiness.production_attestations FOR EACH ROW WHEN (OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL) EXECUTE FUNCTION gridex_ediel_readiness.withdraw_sender_test_v1();

-- När bolaget har gått i drift är intyget förbrukat som uppdrag att aktivera. En senare paus eller spärr kräver ett nytt tryck.
CREATE FUNCTION gridex_ediel_readiness.settle_attestations_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 UPDATE gridex_ediel_readiness.production_attestations x SET settled_at=clock_timestamp() WHERE x.company_id=NEW.company_id AND x.ended_at IS NULL AND x.settled_at IS NULL;
 RETURN NULL;
END $$;
CREATE TRIGGER ediel_attestations_settled AFTER INSERT OR UPDATE OF state,dry_run_id,first_live_send_approved_at ON public.ediel_production_state
 FOR EACH ROW WHEN (NEW.state='live' AND NEW.first_live_send_approved_at IS NOT NULL) EXECUTE FUNCTION gridex_ediel_readiness.settle_attestations_v1();

-- Jämför det som visades med det som gäller när superadmin trycker. Sparas inte.
CREATE FUNCTION gridex_ediel_readiness.attestation_digest_v1(p_company_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT md5(string_agg(r||f||gridex_ediel_readiness.has_production_role_v1(p_company_id,r)::text||gridex_ediel_readiness.attestable_identity_v1(p_company_id,r,f)::text,'|' ORDER BY r,f))
 FROM unnest(ARRAY['supplier','esco']) r CROSS JOIN unnest(ARRAY['PRODAT','UTILTS']) f
$$;

CREATE FUNCTION public.ediel_attest_production_v1(p_actor_user_id uuid,p_company_id uuid,p_selection text[],p_shown_digest text,p_details jsonb,p_platform text[],p_held_digest text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
 item record; v_identity jsonb; saved uuid; attested integer:=0; proofs text[]:=ARRAY[]::text[]; wanted text; live boolean; tested date; n integer;
 v_reference text:=nullif(btrim(p_details->>'reference'),''); v_note text:=nullif(btrim(p_details->>'note'),'');
BEGIN
 IF NOT coalesce(gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id),false) THEN RAISE EXCEPTION 'ediel_attestation_requires_super_admin' USING ERRCODE='42501'; END IF;
 PERFORM FROM public.companies c WHERE c.id=p_company_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'tenant_not_found' USING ERRCODE='22023'; END IF;
 BEGIN tested:=nullif(btrim(p_details->>'testedOn'),'')::date;EXCEPTION WHEN data_exception THEN RAISE EXCEPTION 'ediel_attestation_input_invalid' USING ERRCODE='22023'; END;
 IF tested IS NOT NULL AND (NOT isfinite(tested) OR tested>(now() AT TIME ZONE 'Europe/Stockholm')::date) OR length(v_reference)>500 OR length(v_note)>500
  OR NOT coalesce(p_platform,ARRAY[]::text[]) <@ ARRAY['TGT','RESTORE_REPLAY'] THEN RAISE EXCEPTION 'ediel_attestation_input_invalid' USING ERRCODE='22023'; END IF;
 IF coalesce(cardinality(p_selection),0)=0 OR NOT p_selection <@ ARRAY['supplier|PRODAT','supplier|UTILTS','esco|PRODAT','esco|UTILTS'] THEN RAISE EXCEPTION 'ediel_attestation_role_required' USING ERRCODE='22023'; END IF;
 -- En ändring som har börjat gälla noteras först.
 PERFORM gridex_ediel_readiness.reconcile_portal_identity_v1(p_company_id,false);
 IF p_shown_digest IS DISTINCT FROM gridex_ediel_readiness.attestation_digest_v1(p_company_id) THEN RAISE EXCEPTION 'ediel_attestation_identity_changed' USING ERRCODE='55000'; END IF;
 live:=EXISTS(SELECT FROM public.ediel_production_state s WHERE s.company_id=p_company_id AND s.state='live' AND s.first_live_send_approved_at IS NOT NULL);
 -- Före driften ersätter det nya valet det gamla. I drift rörs inte det som redan är godkänt.
 IF NOT live THEN
  PERFORM gridex_ediel_readiness.end_attestation_v1(x.id,p_actor_user_id,'Ersatt av ett nytt intyg.') FROM gridex_ediel_readiness.production_attestations x WHERE x.company_id=p_company_id AND x.ended_at IS NULL;
 END IF;
 FOR item IN SELECT DISTINCT split_part(v,'|',1) AS role,split_part(v,'|',2) AS family FROM unnest(p_selection) v ORDER BY 1,2 LOOP
  IF NOT gridex_ediel_readiness.has_production_role_v1(p_company_id,item.role) THEN RAISE EXCEPTION 'ediel_attestation_role_missing' USING ERRCODE='23514'; END IF;
  v_identity:=gridex_ediel_readiness.attestable_identity_v1(p_company_id,item.role,item.family);
  IF nullif(v_identity->>'legalEdielId','') IS NULL THEN RAISE EXCEPTION 'ediel_attestation_ediel_id_missing' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT FROM gridex_ediel_readiness.production_attestations x WHERE x.company_id<>p_company_id AND x.ended_at IS NULL AND x.identity->>'legalEdielId'=v_identity->>'legalEdielId')
   OR EXISTS(SELECT FROM public.tenant_actor_identifiers i WHERE i.company_id<>p_company_id AND i.environment='production' AND i.identifier_type='EdielId' AND btrim(i.identifier_value)=v_identity->>'legalEdielId'
     AND i.valid_from<=now() AND (i.valid_to IS NULL OR i.valid_to>now())) THEN RAISE EXCEPTION 'ediel_attestation_belongs_to_other_company' USING ERRCODE='23514'; END IF;
  IF live AND gridex_ediel_readiness.new_business_status_v1(p_company_id,item.role,item.family)->>'status'='approved' THEN CONTINUE; END IF;
  PERFORM gridex_ediel_readiness.end_attestation_v1(x.id,p_actor_user_id,'Ersatt av ett nytt intyg.') FROM gridex_ediel_readiness.production_attestations x
   WHERE x.company_id=p_company_id AND x.actor_role=item.role AND x.message_family=item.family AND x.ended_at IS NULL;
  INSERT INTO gridex_ediel_readiness.production_attestations(company_id,actor_role,message_family,attested_by,identity,reference,note,tested_on,held_digest)
   VALUES(p_company_id,item.role,item.family,p_actor_user_id,v_identity,v_reference,v_note,tested,nullif(p_held_digest,'')) RETURNING id INTO saved;
  attested:=attested+1;
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,new_values,metadata) VALUES(p_company_id,p_actor_user_id,'ediel_production_attestation',saved::text,'ediel_production_attested',
   jsonb_build_object('actorRole',item.role,'messageFamily',item.family,'identity',v_identity,'reference',v_reference,'note',v_note,'testedOn',tested),jsonb_build_object('basis','Intygat av superadmin utan bilaga'));
 END LOOP;
 FOREACH wanted IN ARRAY coalesce(p_platform,ARRAY[]::text[]) LOOP
  CONTINUE WHEN wanted=ANY(proofs) OR EXISTS(SELECT FROM gridex_ediel_readiness.platform_proof_v1(wanted) x WHERE x.decision IN ('approved','attested') AND (x.valid_until IS NULL OR x.valid_until>now()));
  INSERT INTO gridex_ediel_readiness.platform_evidence(evidence_type,decision,engine_schema_version,external_reference,tested_at,reason,decided_by)
   VALUES(wanted,'attested',public.canonical_current_ediel_engine_schema_version(),v_reference,tested::timestamp AT TIME ZONE 'Europe/Stockholm',coalesce(v_note,'Intygat av superadmin utan bilaga.'),p_actor_user_id) RETURNING id INTO saved;
  proofs:=proofs||wanted;
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata) VALUES(NULL,p_actor_user_id,'ediel_platform_evidence',saved::text,'ediel_platform_evidence_attested',jsonb_build_object('type',wanted));
 END LOOP;
 PERFORM gridex_ediel_readiness.sync_attestations_v1(p_company_id);
 SELECT count(*) INTO n FROM gridex_ediel_readiness.production_attestations x WHERE x.company_id=p_company_id AND x.ended_at IS NULL AND x.settled_at IS NULL;
 RETURN jsonb_build_object('companyId',p_company_id,'attested',attested,'platform',to_jsonb(proofs),'pending',n>0);
END $$;

CREATE FUNCTION public.ediel_withdraw_attestation_v1(p_actor_user_id uuid,p_company_id uuid,p_reason text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE item uuid; ended integer:=0; v_reason text:=nullif(btrim(p_reason),'');
BEGIN
 IF NOT coalesce(gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id),false) THEN RAISE EXCEPTION 'ediel_attestation_requires_super_admin' USING ERRCODE='42501'; END IF;
 IF v_reason IS NULL OR length(v_reason)>500 THEN RAISE EXCEPTION 'ediel_attestation_reason_required' USING ERRCODE='22023'; END IF;
 PERFORM FROM public.companies c WHERE c.id=p_company_id FOR UPDATE;
 FOR item IN SELECT x.id FROM gridex_ediel_readiness.production_attestations x WHERE x.company_id=p_company_id AND x.ended_at IS NULL ORDER BY x.id LOOP
  PERFORM gridex_ediel_readiness.end_attestation_v1(item,p_actor_user_id,'Återtaget: '||v_reason);ended:=ended+1;
 END LOOP;
 IF ended=0 THEN RAISE EXCEPTION 'ediel_attestation_missing' USING ERRCODE='23514'; END IF;
 RETURN ended;
END $$;

CREATE FUNCTION public.ediel_production_attestation_view_v1(p_actor_user_id uuid,p_company_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF NOT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id),false) THEN RAISE EXCEPTION 'ediel_production_activation_forbidden' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('companyId',p_company_id,'mayAttest',gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id),'digest',gridex_ediel_readiness.attestation_digest_v1(p_company_id),
  'items',(SELECT coalesce(jsonb_agg(jsonb_build_object('actorRole',r,'messageFamily',f,'identity',gridex_ediel_readiness.current_portal_identity_v1(p_company_id,r,f)-'takenAt'-'unbSubaddresses',
     'approved',d->>'status'='approved','basis',d->'basis') ORDER BY r DESC,f),'[]')
    FROM unnest(ARRAY['supplier','esco']) r CROSS JOIN unnest(ARRAY['PRODAT','UTILTS']) f CROSS JOIN LATERAL (SELECT gridex_ediel_readiness.new_business_status_v1(p_company_id,r,f) AS d) s
    WHERE gridex_ediel_readiness.has_production_role_v1(p_company_id,r)),
  'platform',(SELECT jsonb_agg(jsonb_build_object('type',w,'met',p.id IS NOT NULL,'basis',CASE WHEN p.decision='attested' THEN 'attested' END) ORDER BY w DESC) FROM unnest(ARRAY['TGT','RESTORE_REPLAY']) w
    LEFT JOIN LATERAL (SELECT x.id,x.decision FROM gridex_ediel_readiness.platform_proof_v1(w) x WHERE x.decision IN ('approved','attested') AND (x.valid_until IS NULL OR x.valid_until>now())) p ON true),
  'attestations',(SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY h."attestedAt" DESC,h.id),'[]') FROM (SELECT a.id,a.actor_role AS "actorRole",a.message_family AS "messageFamily",a.attested_at AS "attestedAt",
     coalesce(nullif(btrim(u.full_name),''),u.email) AS "attestedByName",a.identity,a.reference,a.note,a.tested_on AS "testedOn",a.settled_at AS "settledAt",a.ended_at AS "endedAt",a.ended_reason AS "endedReason",a.held_digest AS "heldDigest",
     coalesce(nullif(btrim(e.full_name),''),e.email) AS "endedByName",
     (SELECT coalesce(jsonb_agg(b-'registeredBy'||jsonb_build_object('registeredByName',(SELECT coalesce(nullif(btrim(q.full_name),''),q.email) FROM public.user_profiles q WHERE q.id::text=b->>'registeredBy'))),'[]') FROM jsonb_array_elements(a.bindings) b) AS bindings
    FROM gridex_ediel_readiness.production_attestations a LEFT JOIN public.user_profiles u ON u.id=a.attested_by LEFT JOIN public.user_profiles e ON e.id=a.ended_by
    WHERE a.company_id=p_company_id ORDER BY (a.ended_at IS NULL) DESC,a.attested_at DESC,a.id LIMIT 24) h));
END $$;

-- Bolag som har ett intyg men inte är i drift än. Läses när en uppgift har sparats och av en befintlig bakgrundskörning.
CREATE FUNCTION public.ediel_pending_production_attestations_v1(p_company_id uuid) RETURNS TABLE(company_id uuid,actor_user_id uuid,selection text[],held_digest text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 PERFORM gridex_ediel_readiness.sync_attestations_v1(p_company_id);
 RETURN QUERY SELECT x.company_id,(array_agg(x.attested_by ORDER BY x.attested_at DESC,x.id))[1],array_agg(x.actor_role||'|'||x.message_family ORDER BY x.actor_role DESC,x.message_family),(array_agg(x.held_digest ORDER BY x.attested_at DESC,x.id))[1]
  FROM gridex_ediel_readiness.production_attestations x LEFT JOIN public.ediel_production_state s ON s.company_id=x.company_id
  WHERE x.ended_at IS NULL AND x.settled_at IS NULL AND (p_company_id IS NULL OR x.company_id=p_company_id) AND s.state IS DISTINCT FROM 'paused' AND s.state IS DISTINCT FROM 'retired'
   AND gridex_ediel_readiness.actor_is_super_admin_v1(x.attested_by)
  GROUP BY x.company_id ORDER BY min(x.attested_at),x.company_id;
END $$;

-- Sidorna som visar aktörstesten per bolag läser portalens rader. Här får de också intygen.
CREATE FUNCTION public.ediel_attested_actor_tests_v1(p_company_ids uuid[]) RETURNS TABLE(company_id uuid,actor_role text,message_family text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT x.company_id,x.actor_role,x.message_family FROM gridex_ediel_readiness.production_attestations x WHERE x.company_id=ANY(p_company_ids) AND x.ended_at IS NULL
  AND gridex_ediel_readiness.new_business_status_v1(x.company_id,x.actor_role,x.message_family)->>'basis'='attested'
  AND gridex_ediel_readiness.new_business_status_v1(x.company_id,x.actor_role,x.message_family)->>'status'='approved' ORDER BY 1,2,3
$$;

DO $grants$
DECLARE f text;
BEGIN
 FOR f IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE (n.nspname='gridex_ediel_readiness' AND p.proname=ANY(ARRAY['keep_attestation_v1','has_production_role_v1','attestable_identity_v1',
   'attestation_state_v1','end_attestation_v1','sync_attestations_v1','new_business_status_v1','portal_evidence_status_v1','platform_proof_v1','end_system_attestations_v1','end_contradicted_attestation_v1','attested_role_changed_v1','settle_attestations_v1','attestation_digest_v1']))
   OR (n.nspname='public' AND p.proname=ANY(ARRAY['ediel_attest_production_v1','ediel_withdraw_attestation_v1','ediel_production_attestation_view_v1','ediel_pending_production_attestations_v1','ediel_attested_actor_tests_v1'])) LOOP
  EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM PUBLIC,anon,authenticated,service_role';
  IF f NOT LIKE 'gridex_ediel_readiness.%' THEN EXECUTE 'GRANT EXECUTE ON FUNCTION '||f||' TO service_role'; END IF;
 END LOOP;
END $grants$;
COMMIT;
