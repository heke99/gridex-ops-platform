-- Certifikatkontrollen körs av servern i stället för av en öppen webbläsare. Här finns bara turordningen, låset och spåret.
-- Själva prövningen är oförändrad och görs av samma funktioner som förut, en mottagare i taget.
-- En automatisk körning använder den superadministratör som har godkänt en gällande utfärdare, och bara så länge personen
-- fortfarande är aktiv superadministratör. Utan en sådan person eller utan godkänd utfärdare händer ingenting.
-- Ingenting godkänns, ingen sändväg öppnas och inget skickas.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE TABLE gridex_certificate_trust.recipient_checks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 plan_id uuid NOT NULL,
 receiver_ediel_id text NOT NULL CHECK(receiver_ediel_id ~ '^[0-9]{5}$'),
 -- Det bolag vars regler prövningen kördes med. Resultatet gäller alla bolag.
 checked_via_company_id uuid NOT NULL,
 actor_user_id uuid NOT NULL,
 -- schedule: servern startade. person: en superadministratör klickade.
 started_by text NOT NULL CHECK(started_by IN ('schedule','person')),
 started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 finished_at timestamptz,
 outcome text CHECK(outcome IN ('checked','held','unclear','interrupted')),
 reason text CHECK(reason ~ '^[a-z_]{1,60}$'),
 registration_id uuid REFERENCES gridex_certificate_trust.registry_recipient_registrations(id),
 -- Senast en gällande koppling sågs igen utan ny prövning.
 confirmed_at timestamptz,
 CHECK((finished_at IS NULL)=(outcome IS NULL))
);
-- Högst en prövning åt gången på hela plattformen.
CREATE UNIQUE INDEX recipient_checks_one_open ON gridex_certificate_trust.recipient_checks((true)) WHERE finished_at IS NULL;
CREATE INDEX recipient_checks_receiver ON gridex_certificate_trust.recipient_checks(receiver_ediel_id,started_at DESC);
CREATE INDEX recipient_checks_registration ON gridex_certificate_trust.recipient_checks(registration_id);
ALTER TABLE gridex_certificate_trust.recipient_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_certificate_trust.recipient_checks FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_certificate_trust.recipient_checks FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO public.platform_table_classification(table_name,kind,rationale,null_company_meaning,classified_by)
 VALUES('gridex_certificate_trust.recipient_checks','platform_shared','Turordning och spår för kontrollen av nätägarnas gemensamma certifikat. Gäller hela plattformen och innehåller inga kunduppgifter.',NULL,'migration:20270120680628');

-- Den som har godkänt en gällande utfärdare och fortfarande är aktiv superadministratör. Samma krav som i lock_ca_root_v1.
CREATE FUNCTION gridex_certificate_trust.automatic_reviewer_v1() RETURNS uuid
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT d.verified_by FROM gridex_certificate_trust.current_issuers_v1() d JOIN auth.users u ON u.id=d.verified_by
 WHERE u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp())
  AND coalesce(u.raw_app_meta_data->>'system_account','false')='false'
  AND gridex_ediel_readiness.actor_is_super_admin_v1(d.verified_by)
 ORDER BY d.approved_at DESC,d.id LIMIT 1
$$;

CREATE FUNCTION gridex_certificate_trust.automatic_check_open_v1(p_actor uuid,p_company uuid,p_receiver text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM gridex_certificate_trust.recipient_checks k WHERE k.finished_at IS NULL AND k.started_by='schedule'
  AND k.actor_user_id=p_actor AND k.checked_via_company_id=p_company AND k.receiver_ediel_id=p_receiver)
$$;

-- Mottagarna i gällande publicering och det senaste försöket för var och en.
CREATE FUNCTION gridex_certificate_trust.recipient_check_list_v1()
RETURNS TABLE(plan_id uuid,place bigint,receiver text,usable boolean,wire text,route_id uuid,actor_id uuid,
 last_id uuid,last_plan uuid,last_at timestamptz,seen_at timestamptz,last_outcome text,last_reason text,tries bigint)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 WITH plan AS (
  SELECT s.plan_id,p.publication,d.source_sha256 FROM gridex_registry_import.electricity_sources s
  JOIN gridex_registry_import.publication_plans p ON p.id=s.plan_id
  JOIN gridex_registry_import.xml_file_decisions d ON d.id=p.decision_id ORDER BY s.file_time DESC LIMIT 1)
 SELECT plan.plan_id,e.n,e.t->>'edielId',
  (e.t->>'status'='candidate' AND e.t->>'edielId' ~ '^[0-9]{5}$' AND e.t->>'edielId' NOT IN ('91100','91109','91999','65999')) IS TRUE,
  e.t->>'routeSha256',r.route_id,r.actor_id,k.id,k.plan_id,k.started_at,greatest(k.started_at,k.confirmed_at),k.outcome,k.reason,
  (SELECT count(*) FROM gridex_certificate_trust.recipient_checks h WHERE h.receiver_ediel_id=e.t->>'edielId'
    AND h.started_at>clock_timestamp()-interval '24 hours')
 FROM plan CROSS JOIN LATERAL jsonb_array_elements(plan.publication->'routes') WITH ORDINALITY AS e(t,n)
 LEFT JOIN LATERAL (
  SELECT min(x.id::text)::uuid AS route_id,min(x.actor_id::text)::uuid AS actor_id FROM public.platform_actor_routes x
  JOIN gridex_registry_import.route_market_current c ON c.route_id=x.id AND c.source_sha256=plan.source_sha256
  WHERE x.party_id=e.t->>'edielId' AND x.message_family='PRODAT' AND x.environment='production' AND x.registry_market='EL'
   AND x.is_verified AND x.status='active' HAVING count(*)=1) r ON true
 LEFT JOIN LATERAL (SELECT h.* FROM gridex_certificate_trust.recipient_checks h
  WHERE h.receiver_ediel_id=e.t->>'edielId' ORDER BY h.started_at DESC,h.id LIMIT 1) k ON true
 WHERE e.t->>'family'='PRODAT'
$$;

-- Gäller kopplingen redan? Samma villkor som i preview_v1. Kvittot gäller oavsett vilket bolag som körde kontrollen.
CREATE FUNCTION gridex_certificate_trust.recipient_check_done_v1(p_receiver text,p_route uuid,p_actor uuid,p_wire text) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN p_route IS NULL OR gridex_certificate_trust.existing_recipient_v1(p_receiver,NULL)<>'current' THEN false
  ELSE gridex_certificate_trust.current_receipt_v1(p_receiver,p_route,p_actor,p_wire) END
$$;

-- Nästa mottagare. p_person är tom för schemat. En hållen mottagare prövas igen efter ett dygn. Ett oklart försök får göras om
-- efter en timme, högst tre gånger på ett dygn. Vid ett klick räcker en timme, samma gräns som katalogen har per adress.
CREATE FUNCTION public.ediel_recipient_check_next_v1(p_person uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='2s' SET statement_timeout='60s' AS $$
DECLARE who uuid; via uuid; one record; hit record; found_one boolean:=false; opened uuid; now_at timestamptz;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('gridex/ediel-recipient-check',0));
 -- Servern avbryter ett anrop efter fem minuter och en databasfråga efter ytterligare en. Tio minuter ger marginal.
 UPDATE gridex_certificate_trust.recipient_checks SET finished_at=clock_timestamp(),outcome='interrupted'
  WHERE finished_at IS NULL AND started_at<clock_timestamp()-interval '10 minutes';
 IF EXISTS(SELECT FROM gridex_certificate_trust.recipient_checks WHERE finished_at IS NULL) THEN RETURN '{"status":"busy"}'; END IF;
 IF NOT EXISTS(SELECT FROM gridex_certificate_trust.current_issuers_v1()) THEN RETURN '{"status":"no_issuer"}'; END IF;
 who:=coalesce(p_person,gridex_certificate_trust.automatic_reviewer_v1());
 IF who IS NULL THEN RETURN '{"status":"no_reviewer"}'; END IF;
 PERFORM gridex_certificate_trust.lock_ca_root_v1(who);
 now_at:=clock_timestamp();
 FOR one IN SELECT l.* FROM gridex_certificate_trust.recipient_check_list_v1() l
  WHERE l.usable AND (l.last_at IS NULL OR (l.last_at<now_at-interval '1 hour' AND l.seen_at<now_at-interval '1 hour'
   AND (l.last_plan<>l.plan_id OR l.seen_at<now_at-interval '24 hours'
    OR (p_person IS NOT NULL AND l.last_outcome<>'checked')
    OR (l.last_outcome IN ('unclear','interrupted') AND l.tries<3))))
  ORDER BY (l.last_plan IS NOT DISTINCT FROM l.plan_id),l.last_at NULLS FIRST,l.place
 LOOP
  IF NOT gridex_certificate_trust.recipient_check_done_v1(one.receiver,one.route_id,one.actor_id,one.wire) THEN hit:=one; found_one:=true; EXIT; END IF;
  UPDATE gridex_certificate_trust.recipient_checks SET confirmed_at=now_at WHERE id=one.last_id;
 END LOOP;
 IF NOT found_one THEN RETURN '{"status":"idle"}'; END IF;
 -- Helst ett bolag utan egna uppgifter om nätägaren, så att ett bolags egna stopp inte håller kvar det gemensamma svaret.
 SELECT c.id INTO via FROM public.companies c
 WHERE c.status='active' AND c.is_active AND NOT c.is_paused AND c.lifecycle_status NOT IN ('suspended','closing','closed')
  AND c.archived_at IS NULL AND c.closed_at IS NULL AND c.suspended_at IS NULL
 ORDER BY EXISTS(SELECT FROM public.ediel_certificates x WHERE x.company_id=c.id AND x.owner_ediel_id=hit.receiver)
   OR EXISTS(SELECT FROM public.grid_owners g WHERE g.company_id=c.id AND (g.ediel_id=hit.receiver OR g.platform_market_actor_id=hit.actor_id))
   OR EXISTS(SELECT FROM public.actor_registry_conflicts q WHERE q.company_id=c.id AND q.actor_id=hit.actor_id AND q.status IN ('open','acknowledged')),
  c.created_at,c.id LIMIT 1;
 IF via IS NULL THEN RETURN '{"status":"no_company"}'; END IF;
 INSERT INTO gridex_certificate_trust.recipient_checks(plan_id,receiver_ediel_id,checked_via_company_id,actor_user_id,started_by)
  VALUES(hit.plan_id,hit.receiver,via,who,CASE WHEN p_person IS NULL THEN 'schedule' ELSE 'person' END) RETURNING id INTO opened;
 RETURN jsonb_build_object('status','claimed','checkId',opened,'receiver',hit.receiver,'companyId',via,'actorUserId',who);
EXCEPTION WHEN lock_not_available THEN RETURN '{"status":"busy"}';
END $$;

-- Prövas före och efter varje steg i kontrollen, på samma sätt som inloggningen prövas när en person kör den.
CREATE FUNCTION public.ediel_recipient_check_scope_v1(p_check uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('actorUserId',k.actor_user_id,'companyId',k.checked_via_company_id)
 FROM gridex_certificate_trust.recipient_checks k
 WHERE k.id=p_check AND k.finished_at IS NULL AND k.started_at>clock_timestamp()-interval '10 minutes'
  AND gridex_ediel_readiness.actor_is_super_admin_v1(k.actor_user_id)
$$;

-- Avslutar försöket. Ett lyckat försök måste ha ett kvitto, och loggen säger om servern eller en person startade det.
CREATE FUNCTION public.ediel_recipient_check_finish_v1(p_check uuid,p_outcome text,p_reason text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='5s' AS $$
DECLARE k gridex_certificate_trust.recipient_checks%ROWTYPE; receipt uuid;
BEGIN
 IF p_outcome IS NULL OR p_outcome NOT IN ('checked','held','unclear') THEN RAISE EXCEPTION 'recipient_check_outcome_required' USING ERRCODE='22023'; END IF;
 SELECT * INTO k FROM gridex_certificate_trust.recipient_checks WHERE id=p_check AND finished_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT r.id INTO receipt FROM gridex_certificate_trust.registry_recipient_registrations r
 WHERE r.receiver_ediel_id=k.receiver_ediel_id AND r.company_id=k.checked_via_company_id AND r.registered_by=k.actor_user_id
  AND r.recorded_at>=k.started_at ORDER BY r.recorded_at DESC,r.id LIMIT 1;
 UPDATE gridex_certificate_trust.recipient_checks SET finished_at=clock_timestamp(),registration_id=receipt,
  outcome=CASE WHEN p_outcome='checked' AND receipt IS NULL AND p_reason IS DISTINCT FROM 'existing' THEN 'unclear' ELSE p_outcome END,
  reason=p_reason WHERE id=k.id;
 IF receipt IS NOT NULL THEN
  INSERT INTO public.audit_logs(company_id,actor_user_id,actor_type,system_actor,entity_type,entity_id,action,metadata,request_id,correlation_id,resource_type,resource_id)
  VALUES(NULL,CASE WHEN k.started_by='person' THEN k.actor_user_id END,CASE WHEN k.started_by='person' THEN 'user' ELSE 'system' END,
   CASE WHEN k.started_by='schedule' THEN 'ediel_recipient_check' END,'registry_recipient_registration',receipt::text,
   CASE WHEN k.started_by='person' THEN 'registry_recipient_checked' ELSE 'registry_recipient_checked_automatically' END,
   jsonb_build_object('receiverEdielId',k.receiver_ediel_id,'planId',k.plan_id,'checkId',k.id,'automatic',k.started_by='schedule')
    ||CASE WHEN k.started_by='schedule' THEN jsonb_build_object('issuerApprovedBy',k.actor_user_id) ELSE '{}'::jsonb END,
   gen_random_uuid(),k.id::text,'registry_recipient_registration',receipt::text);
 END IF;
 RETURN true;
END $$;

-- Läget för sidan. Bara en superadministratör får läsa, och inget bolag nämns.
CREATE FUNCTION public.ediel_recipient_check_overview_v1(p_actor_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET statement_timeout='60s' AS $$
BEGIN
 IF gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) IS NOT TRUE
 THEN RAISE EXCEPTION 'recipient_check_super_admin_required' USING ERRCODE='42501'; END IF;
 RETURN (WITH listed AS MATERIALIZED (
   SELECT l.*,l.usable AND gridex_certificate_trust.recipient_check_done_v1(l.receiver,l.route_id,l.actor_id,l.wire) AS done
   FROM gridex_certificate_trust.recipient_check_list_v1() l
  ), judged AS (
   SELECT l.*,NOT l.done AND (NOT l.usable OR (l.last_plan=l.plan_id AND l.last_outcome IS NOT NULL)) AS attention FROM listed l)
  SELECT jsonb_build_object('total',count(*),'done',count(*) FILTER (WHERE j.done),
   'waiting',count(*) FILTER (WHERE NOT j.done AND NOT j.attention),
   'issuer',EXISTS(SELECT FROM gridex_certificate_trust.current_issuers_v1()),
   'reviewer',gridex_certificate_trust.automatic_reviewer_v1() IS NOT NULL,
   'running',EXISTS(SELECT FROM gridex_certificate_trust.recipient_checks k WHERE k.finished_at IS NULL AND k.started_at>clock_timestamp()-interval '10 minutes'),
   'lastAt',(SELECT max(k.finished_at) FROM gridex_certificate_trust.recipient_checks k),
   'attention',coalesce(jsonb_agg(jsonb_build_object('receiver',j.receiver,'name',
      (SELECT min(a.name) FROM public.platform_actor_identifiers i JOIN public.platform_market_actors a ON a.id=i.actor_id
       WHERE i.identifier_type='EdielId' AND i.identifier_value=j.receiver),
     'reason',CASE WHEN NOT j.usable THEN 'register_unclear'
       WHEN j.last_reason='details_conflict' AND EXISTS(SELECT FROM public.ediel_certificates c WHERE c.owner_ediel_id=j.receiver AND c.company_id IS NULL
         AND c.environment='production' AND c.usage='outbound_recipient' AND least(c.valid_to,c.certificate_valid_to)>clock_timestamp()
         AND 'revoked' IN (lower(btrim(c.status)),lower(btrim(c.encryption_status)),lower(btrim(c.metadata->>'crlStatus')))) THEN 'certificate_revoked'
       ELSE coalesce(j.last_reason,'not_finished') END,
     'retry',j.usable AND j.last_outcome IN ('unclear','interrupted'),'checkedAt',CASE WHEN j.usable THEN j.last_at END) ORDER BY j.place)
     FILTER (WHERE j.attention),'[]'::jsonb)) FROM judged j);
END $$;

-- Kopia av den gällande funktionen. Bara loggradens avsändare är ändrad: en automatisk körning loggas som systemets.
DO $$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='public.ediel_register_recipient_lookup_v1(uuid,uuid,uuid,text,text,jsonb)'::pg_catalog.regprocedure)
   IS DISTINCT FROM 'e4e9d4f37aa44825c003549655c8b735' THEN RAISE EXCEPTION 'recipient_check_predecessor_required'; END IF;
END $$;
CREATE OR REPLACE FUNCTION public.ediel_register_recipient_lookup_v1(
 p_actor_user_id uuid,p_company_id uuid,p_route_id uuid,p_receiver text,p_evidence_sha256 text,p_verified jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='2s'
 SET statement_timeout='60s' AS $$
DECLARE receipt jsonb; changed uuid[]; audit_id uuid; existing text; source_table text; automatic boolean;
BEGIN
 -- Ett gammalt kvitto kan läsas igen men ger aldrig rätt att ändra metadata.
 receipt:=public.ediel_register_recipient_candidates_v1(p_actor_user_id,p_company_id,p_route_id,p_receiver,p_evidence_sha256,NULL);
 IF receipt IS NOT NULL OR p_verified IS NULL THEN RETURN receipt; END IF;
 existing:=gridex_certificate_trust.existing_recipient_v1(p_receiver,p_company_id);
 source_table:=CASE existing WHEN 'current' THEN 'ediel_certificates' ELSE 'platform_actor_certificates' END;
 changed:=gridex_certificate_trust.project_recipient_lookup_v1(p_actor_user_id,p_company_id,p_route_id,p_receiver);
 IF (p_verified#>>'{candidate,projection,method}'='lookup-v1'
    AND p_verified#>'{candidate,projection,metadataRepairs}'=to_jsonb(changed)) IS NOT TRUE
 THEN RAISE EXCEPTION 'directory_registration_scope_changed'; END IF;
 receipt:=public.ediel_register_recipient_candidates_v1(p_actor_user_id,p_company_id,p_route_id,p_receiver,p_evidence_sha256,
    p_verified#-'{candidate,projection,method}'#-'{candidate,projection,metadataRepairs}');
 IF (receipt->>'evidenceSha256'=p_evidence_sha256 AND receipt->>'registrationId' IS NOT NULL
    AND NOT EXISTS(SELECT FROM unnest(changed) k WHERE NOT EXISTS(
      SELECT FROM gridex_certificate_trust.registry_recipient_registrations r
      CROSS JOIN LATERAL jsonb_array_elements(r.leaves) v
      WHERE r.id::text=receipt->>'registrationId' AND r.evidence_sha256=p_evidence_sha256
        AND r.registered_by=p_actor_user_id AND r.company_id=p_company_id AND r.route_id=p_route_id
        AND r.receiver_ediel_id=p_receiver AND v->>'id'=k::text)))
 IS NOT TRUE THEN RAISE EXCEPTION 'directory_registration_receipt_required'; END IF;
 IF cardinality(changed)>0 THEN
   automatic:=gridex_certificate_trust.automatic_check_open_v1(p_actor_user_id,p_company_id,p_receiver);
   INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata,
       actor_type,system_actor,request_id,correlation_id,resource_type,resource_id)
   VALUES(NULL,CASE WHEN NOT automatic THEN p_actor_user_id END,source_table,receipt->>'registrationId',
       CASE existing WHEN 'current' THEN 'registry_recipient_lookup_address_corrected' ELSE 'registry_recipient_lookup_email_completed' END,
       jsonb_build_object('routeId',p_route_id,'receiverEdielId',p_receiver,'actorCertificateIds',changed,
          'registrationId',receipt->>'registrationId','evidenceSha256',p_evidence_sha256)
         ||CASE WHEN automatic THEN jsonb_build_object('automatic',true,'issuerApprovedBy',p_actor_user_id) ELSE '{}'::jsonb END
         ||CASE existing WHEN 'current' THEN jsonb_build_object('previousAddresses',(
           SELECT jsonb_object_agg(c.id,jsonb_build_object('from',c.metadata->'previousLookupMail','to',c.metadata->'lookupMail'))
           FROM public.ediel_certificates c WHERE c.id=ANY(changed))) ELSE '{}'::jsonb END,
       CASE WHEN automatic THEN 'system' ELSE 'user' END,CASE WHEN automatic THEN 'ediel_recipient_check' END,gen_random_uuid()::text,receipt->>'registrationId',source_table,receipt->>'registrationId')
   RETURNING id INTO STRICT audit_id;
 END IF;
 RETURN receipt;
END $$;

REVOKE ALL ON FUNCTION gridex_certificate_trust.automatic_reviewer_v1(),
 gridex_certificate_trust.automatic_check_open_v1(uuid,uuid,text),gridex_certificate_trust.recipient_check_list_v1(),
 gridex_certificate_trust.recipient_check_done_v1(text,uuid,uuid,text),
 public.ediel_recipient_check_next_v1(uuid),public.ediel_recipient_check_scope_v1(uuid),
 public.ediel_recipient_check_finish_v1(uuid,text,text),public.ediel_recipient_check_overview_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_recipient_check_next_v1(uuid),public.ediel_recipient_check_scope_v1(uuid),
 public.ediel_recipient_check_finish_v1(uuid,text,text),public.ediel_recipient_check_overview_v1(uuid) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
