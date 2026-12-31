-- En ny nätägarväg får inte användas för sändning förrän en superadmin har godkänt den. Nattjobbets spärr i
-- 20270120679261 är oförändrad och öppnar aldrig en sådan väg själv. Här finns det uttryckliga beslutet.
-- Listan räknas med samma kontroller som nattjobbet, som om godkännandet redan fanns, och allt återställs.
-- För PRODAT krävs dessutom ett registrerat och giltigt mottagarcertifikat från en godkänd utfärdare.
-- Beslutet gäller exakt den granskade listan. Det öppnar inget bolag och skickar inget.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE TABLE gridex_registry_import.send_approvals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 batch_id uuid NOT NULL,
 route_id uuid NOT NULL,
 actor_id uuid NOT NULL,
 receiver_ediel_id text NOT NULL CHECK(receiver_ediel_id ~ '^[0-9]{5}$'),
 family text NOT NULL CHECK(family IN ('PRODAT','UTILTS')),
 route_sha256 text NOT NULL CHECK(route_sha256 ~ '^[0-9a-f]{64}$'),
 evidence_digest text CHECK(evidence_digest ~ '^[0-9a-f]{64}$'),
 plan_id uuid NOT NULL REFERENCES gridex_registry_import.publication_plans(id),
 list_sha256 text NOT NULL CHECK(list_sha256 ~ '^[0-9a-f]{64}$'),
 approved_by uuid NOT NULL,
 approved_at timestamptz NOT NULL,
 CHECK((family='PRODAT')=(evidence_digest IS NOT NULL)),
 UNIQUE(list_sha256,route_id)
);
CREATE INDEX send_approvals_route_idx ON gridex_registry_import.send_approvals(route_id,approved_at DESC);
CREATE INDEX send_approvals_plan_idx ON gridex_registry_import.send_approvals(plan_id);
ALTER TABLE gridex_registry_import.send_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_registry_import.send_approvals FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_registry_import.send_approvals FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_send_approval BEFORE UPDATE OR DELETE OR TRUNCATE ON gridex_registry_import.send_approvals
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_certificate_trust.immutable_v1();
INSERT INTO public.platform_table_classification(table_name,kind,rationale,null_company_meaning,classified_by)
 VALUES('gridex_registry_import.send_approvals','platform_shared','Superadmins beslut om vilka av registrets nätägarvägar som får användas för sändning. Gäller hela plattformen och innehåller inga bolagsuppgifter.',NULL,'migration:20270120680241');

-- Anroparen har kontrollerat superadmin. Låsen gäller tills transaktionen är klar.
CREATE FUNCTION gridex_registry_import.send_review_v1() RETURNS jsonb
 LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE plan record; items jsonb; sending uuid[]; lists boolean;
BEGIN
 LOCK TABLE gridex_registry_import.electricity_sources,gridex_certificate_trust.ca_root_revocations IN SHARE MODE;
 LOCK TABLE public.platform_actor_roles,public.platform_actor_routes IN SHARE ROW EXCLUSIVE MODE;
 LOCK TABLE public.platform_market_actors,public.platform_actor_identifiers,public.platform_actor_certificates,public.ediel_certificates IN SHARE MODE;
 SELECT s.plan_id,s.file_time,p.publication,d.source_sha256 INTO plan
 FROM gridex_registry_import.electricity_sources s JOIN gridex_registry_import.publication_plans p ON p.id=s.plan_id
 JOIN gridex_registry_import.xml_file_decisions d ON d.id=p.decision_id ORDER BY s.file_time DESC LIMIT 1;
 IF plan.plan_id IS NULL THEN RETURN NULL; END IF;
 -- Båda utfärdarnas spärrlistor måste vara hämtade och kontrollerade innan något nytt får godkännas.
 lists:=gridex_certificate_trust.issuer_lists_ready_v1() IS TRUE;
 SELECT array_agg(r.id) INTO sending FROM public.platform_actor_routes r WHERE r.auto_send_allowed;

 -- Prövningen görs som om vägarna redan var godkända. Den inre transaktionen återställs alltid.
 BEGIN
  UPDATE public.platform_actor_routes r SET auto_send_allowed=true
  FROM gridex_registry_import.route_market_current c
  WHERE c.route_id=r.id AND c.source_sha256=plan.source_sha256 AND r.environment='production' AND r.registry_market='EL'
   AND r.message_family IN ('PRODAT','UTILTS') AND r.is_verified AND r.status='active' AND NOT r.auto_send_allowed;
  WITH declared AS (
   SELECT e->>'edielId' AS receiver,e->>'family' AS family,e->>'status'='candidate' AS usable
   FROM jsonb_array_elements(plan.publication->'routes') e WHERE e->>'family' IN ('PRODAT','UTILTS')
  ), found AS MATERIALIZED (
   SELECT d.*,r.communication_address AS address,r.id AS route_id,r.actor_id,count(r.id) OVER (PARTITION BY d.receiver,d.family) AS n,
    (r.is_verified AND r.status='active') IS TRUE AS verified,
    CASE WHEN r.id IS NOT NULL THEN gridex_certificate_trust.ca_route_digest_v1(d.receiver,r) END AS route_sha256,
    CASE WHEN r.is_verified AND r.status='active' THEN gridex_registry_import.nightly_auto_hold_v1(r.id) END AS hold,
    CASE WHEN r.is_verified AND r.status='active' AND d.family='PRODAT'
     THEN gridex_certificate_trust.registered_recipient_evidence_v1(r.id) END AS evidence
   FROM declared d LEFT JOIN (public.platform_actor_routes r JOIN gridex_registry_import.route_market_current c
     ON c.route_id=r.id AND c.source_sha256=plan.source_sha256)
    ON r.party_id=d.receiver AND r.message_family=d.family AND r.environment='production' AND r.registry_market='EL'
  ), ready AS MATERIALIZED (
   SELECT v.route_id,v.readiness_status,v.match_status,upper(coalesce(v.subaddress,''))='GAS' AS gas
   FROM public.platform_actor_send_readiness_v v WHERE v.route_id IN (SELECT f.route_id FROM found f)
  ), judged AS (
   SELECT f.*,a.name,prior.id AS prior_id,
    coalesce(f.route_id=ANY(sending),false) AND (CASE WHEN f.family='UTILTS' THEN coalesce(prior.route_sha256=f.route_sha256,true)
      ELSE prior.route_sha256=f.route_sha256 AND prior.evidence_digest=f.evidence->>'digest' END) IS TRUE AS approved,
    CASE WHEN NOT f.usable THEN 'register_entry_unclear' WHEN f.route_id IS NULL THEN 'address_not_published'
     WHEN f.n>1 THEN 'address_ambiguous' WHEN NOT f.verified OR v.match_status IS DISTINCT FROM 'verified' THEN 'owner_not_verified'
     WHEN f.hold IS NOT NULL OR v.gas THEN 'register_changed'
     WHEN f.family='PRODAT' AND f.evidence->>'status' IS DISTINCT FROM 'ready' THEN coalesce(nullif(f.evidence->>'reason','registration_missing'),
      -- Ett registrerat certifikat gäller den adress det hämtades för. Efter ett adressbyte måste det granskas.
      CASE WHEN EXISTS(SELECT FROM gridex_certificate_trust.existing_leaves_v1(f.receiver) c
        WHERE lower(btrim(c.metadata->>'lookupMail')) NOT IN (lower(btrim(f.address)),f.receiver||'@ediel.se')) THEN 'certificate_address_changed'
       ELSE 'registration_missing' END)
     WHEN f.family='PRODAT' AND (f.evidence->>'digest' ~ '^[0-9a-f]{64}$') IS NOT TRUE THEN 'registration_missing'
     WHEN v.readiness_status IS DISTINCT FROM 'ready_for_auto_send' THEN 'details_missing' END AS reason
   FROM found f LEFT JOIN ready v ON v.route_id=f.route_id LEFT JOIN public.platform_market_actors a ON a.id=f.actor_id
   LEFT JOIN LATERAL (SELECT s.* FROM gridex_registry_import.send_approvals s WHERE s.route_id=f.route_id
     ORDER BY s.approved_at DESC,s.id LIMIT 1) prior ON true
  ), listed AS (
   SELECT j.receiver,j.family,j.name,j.route_id,j.actor_id,j.route_sha256,j.evidence,j.prior_id,j.approved,
    CASE WHEN j.reason IS NULL AND NOT j.approved AND NOT lists THEN 'issuer_lists_missing' ELSE j.reason END AS reason FROM judged j
  )
  SELECT jsonb_agg(jsonb_build_object('receiver',j.receiver,'family',j.family,'name',j.name,'reason',j.reason,
    'state',CASE WHEN j.reason IS NOT NULL THEN 'held' WHEN j.approved THEN 'approved' ELSE 'ready' END,
    'routeId',j.route_id,'actorId',j.actor_id,'routeSha256',j.route_sha256,'digest',CASE WHEN j.family='PRODAT' THEN j.evidence->>'digest' END,
    'prior',j.prior_id) ORDER BY j.receiver,j.family,j.route_id) INTO items FROM listed j;
  RAISE EXCEPTION 'send_review_restored' USING ERRCODE='GX241';
 EXCEPTION WHEN SQLSTATE 'GX241' THEN NULL;
 END;
 RETURN jsonb_build_object('planId',plan.plan_id,'fileTime',plan.file_time,'items',coalesce(items,'[]'::jsonb),
  -- Föregående beslut ingår, så att en väg som har stängts och är klar igen kräver ett nytt beslut.
  'listSha256',encode(sha256(convert_to(jsonb_build_array('gridex/send-approval/v1',plan.plan_id,(SELECT jsonb_agg(
     jsonb_build_array(i->'routeId',i->'family',i->'routeSha256',i->'digest',i->'prior') ORDER BY i->>'routeId')
     FROM jsonb_array_elements(coalesce(items,'[]'::jsonb)) i WHERE i->>'state'='ready'))::text,'UTF8')),'hex'));
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.send_review_v1() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.ediel_grid_owner_send_review_v1(p_actor_user_id uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='5s' SET statement_timeout='60s' AS $$
DECLARE review jsonb;
BEGIN
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor_user_id);
 review:=gridex_registry_import.send_review_v1();
 IF review IS NULL THEN RETURN NULL; END IF;
 RETURN (review-'items')||jsonb_build_object(
  'items',(SELECT coalesce(jsonb_agg(i-ARRAY['routeId','actorId','routeSha256','digest','prior'] ORDER BY n),'[]'::jsonb)
    FROM jsonb_array_elements(review->'items') WITH ORDINALITY x(i,n)),
  'last',(SELECT jsonb_build_object('approvedBy',s.approved_by,'approvedAt',s.approved_at,'count',
     (SELECT count(*) FROM gridex_registry_import.send_approvals t WHERE t.batch_id=s.batch_id))
    FROM gridex_registry_import.send_approvals s ORDER BY s.approved_at DESC,s.id LIMIT 1));
END $$;
REVOKE ALL ON FUNCTION public.ediel_grid_owner_send_review_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_grid_owner_send_review_v1(uuid) TO service_role;

CREATE FUNCTION public.ediel_grid_owner_send_approve_v1(p_actor_user_id uuid,p_plan_id uuid,p_list_sha256 text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='5s' SET statement_timeout='120s' AS $$
DECLARE review jsonb; batch uuid:=gen_random_uuid(); at_time constant timestamptz:=clock_timestamp(); one record; n integer; opened integer;
BEGIN
 -- Låset gör att två superadministratörer, eller ett dubbelklick, prövas i tur och ordning.
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor_user_id);
 IF (p_plan_id IS NOT NULL AND p_list_sha256 ~ '^[0-9a-f]{64}$') IS NOT TRUE THEN RAISE EXCEPTION 'grid_owner_send_list_required' USING ERRCODE='22023'; END IF;
 SELECT s.batch_id,s.approved_by,s.approved_at,count(*) AS total INTO one FROM gridex_registry_import.send_approvals s
  WHERE s.list_sha256=p_list_sha256 AND s.plan_id=p_plan_id GROUP BY 1,2,3;
 IF FOUND THEN RETURN jsonb_build_object('status','approved','batchId',one.batch_id,'approvedBy',one.approved_by,'approvedAt',one.approved_at,'count',one.total,'repeated',true); END IF;
 review:=gridex_registry_import.send_review_v1();
 IF review IS NULL OR review->>'planId' IS DISTINCT FROM p_plan_id::text OR review->>'listSha256' IS DISTINCT FROM p_list_sha256
  OR NOT review->'items' @> '[{"state":"ready"}]' THEN RETURN '{"status":"changed"}'; END IF;

 INSERT INTO gridex_registry_import.send_approvals(batch_id,route_id,actor_id,receiver_ediel_id,family,route_sha256,evidence_digest,plan_id,list_sha256,approved_by,approved_at)
 SELECT batch,(i->>'routeId')::uuid,(i->>'actorId')::uuid,i->>'receiver',i->>'family',i->>'routeSha256',i->>'digest',p_plan_id,p_list_sha256,p_actor_user_id,at_time
 FROM jsonb_array_elements(review->'items') i WHERE i->>'state'='ready';
 GET DIAGNOSTICS n=ROW_COUNT;
 UPDATE public.platform_actor_routes r SET auto_send_allowed=true,updated_at=at_time,
  metadata=coalesce(r.metadata,'{}'::jsonb)||jsonb_build_object('auto_send_enabled_at',at_time,'auto_send_enabled_by','superadmin','auto_send_enabled_reason','grid_owner_send_approved','sendApprovalId',s.id)
 FROM gridex_registry_import.send_approvals s WHERE s.batch_id=batch AND s.route_id=r.id;
 GET DIAGNOSTICS opened=ROW_COUNT;
 IF opened<>n THEN RAISE EXCEPTION 'grid_owner_send_approval_incomplete'; END IF;
 -- Samma beslut gäller mottagarens granskade certifikat. Har något ändrats avbryts allt.
 FOR one IN SELECT s.id,s.route_id,s.evidence_digest FROM gridex_registry_import.send_approvals s WHERE s.batch_id=batch AND s.family='PRODAT' ORDER BY s.route_id LOOP
  IF gridex_certificate_trust.approve_registered_recipient_v1(p_actor_user_id,one.id,one.route_id,one.evidence_digest) IS NULL
  THEN RAISE EXCEPTION 'grid_owner_send_approval_incomplete'; END IF;
 END LOOP;
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)
 VALUES(NULL,p_actor_user_id,'grid_owner_send_approval',batch::text,'grid_owner_routes_approved_for_sending',
  jsonb_build_object('planId',p_plan_id,'listSha256',p_list_sha256,'count',n));
 RETURN jsonb_build_object('status','approved','batchId',batch,'approvedBy',p_actor_user_id,'approvedAt',at_time,'count',n,'repeated',false);
END $$;
REVOKE ALL ON FUNCTION public.ediel_grid_owner_send_approve_v1(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_grid_owner_send_approve_v1(uuid,uuid,text) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
