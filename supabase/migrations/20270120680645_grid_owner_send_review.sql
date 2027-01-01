-- Sändningslistan är ett läsprov. Godkännandet använder fortfarande den låsta
-- prövningen i send_review_v1 och kräver samma fil och samma lista.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- Bedömningen nedan följer de här versionerna av behörighets- och källkontrollerna.
DO $guard$
DECLARE f record;
BEGIN
 FOR f IN SELECT * FROM (VALUES
  ('public.ediel_grid_owner_send_review_v1(uuid)','b015cbe95a1ef5e935b82f6c25bad446'),
  ('gridex_certificate_trust.lock_ca_root_v1(uuid)','66228d6c8d01f2a6fbfb83de32305515'),
  ('gridex_registry_import.send_review_v1()','19ede61c036fc9391b21076d5c34bb53'),
  ('gridex_registry_import.nightly_auto_hold_v1(uuid)','5eee37cfcc720e1ccf695262ecfa43a1'),
  ('gridex_registry_import.electricity_source_hold_v1(uuid,text,text,text,text)','0dc800eacfa8031d134fadd24ee77454')
 ) AS expected(signature,body_hash)
 LOOP
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=f.signature::regprocedure) IS DISTINCT FROM f.body_hash THEN
   RAISE EXCEPTION 'unexpected definition of %',f.signature;
  END IF;
 END LOOP;
END $guard$;

-- Även en rad utan koppling till aktören kan innehålla en spärr. De fyra
-- alternativa träffarna i verified_grid_owner_binding_v1 saknade index.
CREATE INDEX grid_owners_review_ediel_idx ON public.grid_owners USING hash (btrim(ediel_id)) WHERE environment='production';
CREATE INDEX grid_owners_review_name_idx ON public.grid_owners USING hash (public.gridex_grid_owner_name_key(name)) WHERE environment='production';
CREATE INDEX grid_owners_review_org_idx ON public.grid_owners USING hash (translate(org_number,' -','')) WHERE environment='production';
CREATE INDEX grid_owners_review_organization_idx ON public.grid_owners USING hash (translate(organization_number,' -','')) WHERE environment='production';
CREATE INDEX platform_actor_routes_recipient_idx ON public.platform_actor_routes USING hash (party_id)
 WHERE environment='production' AND registry_market='EL';

-- Ta fram möjliga nätägare innan källan och spärrarna kontrolleras. UNION
-- räknar varje id en gång även när flera nycklar stämmer. Det ursprungliga
-- villkoret, även för lokala spärrar utan aktörs-id, prövas sedan oförändrat.
DO $bind$
DECLARE
 fn regprocedure := 'gridex_ediel_readiness.verified_grid_owner_binding_v1(uuid,uuid,uuid)'::regprocedure;
 definition text := pg_get_functiondef(fn);
 anchor text := ' JOIN public.grid_owners g ON g.environment=';
 candidates text := $sql$
 JOIN LATERAL (
   SELECT id FROM public.grid_owners WHERE environment='production' AND platform_market_actor_id=a.id
   UNION SELECT id FROM public.grid_owners WHERE environment='production' AND btrim(ediel_id)=r.party_id
   UNION SELECT id FROM public.grid_owners WHERE environment='production'
     AND public.gridex_grid_owner_name_key(name)=public.gridex_grid_owner_name_key(a.name)
   UNION SELECT id FROM public.grid_owners WHERE environment='production' AND translate(org_number,' -','')=translate(a.org_number,' -','')
   UNION SELECT id FROM public.grid_owners WHERE environment='production' AND translate(organization_number,' -','')=translate(a.org_number,' -','')
 ) hits ON true
 JOIN public.grid_owners g ON g.id=hits.id AND g.environment=$sql$;
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=fn) IS DISTINCT FROM 'f6274e8bf89749ab0f267856d2e21e37'
   OR strpos(definition,anchor)=0 THEN
  RAISE EXCEPTION 'unexpected definition of %',fn;
 END IF;
 EXECUTE replace(definition,anchor,candidates);
END $bind$;

CREATE OR REPLACE FUNCTION public.ediel_grid_owner_send_review_v1(p_actor_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog
SET timezone='UTC'
SET lock_timeout='5s'
SET statement_timeout='60s'
AS $read$
-- Samma roll, isoleringsnivå, radlås och personkontroll som i lock_ca_root_v1.
-- Ingen låsning av beslutstabellen för ändring.

BEGIN
 IF (current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role')
    OR current_setting('transaction_isolation')<>'read committed' OR p_actor_user_id IS NULL THEN
  RAISE EXCEPTION 'ca_root_super_admin_required' USING ERRCODE='42501';
 END IF;
 PERFORM FROM public.admin_users WHERE user_id=p_actor_user_id FOR SHARE;
 PERFORM FROM public.user_roles WHERE user_id=p_actor_user_id AND company_id IS NULL FOR SHARE;
 PERFORM FROM public.roles WHERE id IN (SELECT role_id FROM public.user_roles WHERE user_id=p_actor_user_id AND company_id IS NULL) FOR SHARE;
 PERFORM FROM auth.users WHERE id=p_actor_user_id AND deleted_at IS NULL
  AND (banned_until IS NULL OR banned_until<=clock_timestamp())
  AND coalesce(raw_app_meta_data->>'system_account','false')='false' FOR SHARE;
 IF NOT FOUND OR gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) IS NOT TRUE THEN
  RAISE EXCEPTION 'ca_root_super_admin_required' USING ERRCODE='42501';
 END IF;

 -- Alla källor, bedömningar och senaste beslut läses i samma ögonblicksbild.
 -- Den gamla prövningen satte tillfälligt auto_send_allowed på verifierade,
 -- aktiva vägar i filen. Flaggan styr varningar, inte readiness_status i vyn.
 RETURN (
  WITH plan AS MATERIALIZED (
   SELECT s.plan_id,s.file_time,p.publication,d.source_sha256,
     gridex_certificate_trust.issuer_lists_ready_v1() IS TRUE AS lists
   FROM gridex_registry_import.electricity_sources s JOIN gridex_registry_import.publication_plans p ON p.id=s.plan_id
   JOIN gridex_registry_import.xml_file_decisions d ON d.id=p.decision_id ORDER BY s.file_time DESC LIMIT 1
  ), declared AS MATERIALIZED (
   SELECT e->>'edielId' AS receiver,e->>'family' AS family,e->>'status'='candidate' AS usable,e->>'routeSha256' AS digest,n
   FROM plan CROSS JOIN LATERAL jsonb_array_elements(plan.publication->'routes') WITH ORDINALITY AS x(e,n)
   WHERE e->>'family' IN ('PRODAT','UTILTS')
  ), first_route AS (
   -- electricity_source_hold_v1 använder första träffen i filordning vid dubbletter.
   SELECT DISTINCT ON (receiver,family) receiver,family,usable,digest FROM declared ORDER BY receiver,family,n
  ), first_owner AS (
   SELECT DISTINCT ON (e->>'edielId') e->>'edielId' AS receiver,e->>'status'='candidate' AS usable
   FROM plan CROSS JOIN LATERAL jsonb_array_elements(plan.publication->'entries') WITH ORDINALITY AS x(e,n)
   WHERE e->>'role'='grid_owner' ORDER BY e->>'edielId',n
  ), matched AS MATERIALIZED (
   SELECT d.receiver,d.family,d.usable,r.communication_address AS address,r.id AS route_id,r.actor_id,
    count(r.id) OVER (PARTITION BY d.receiver,d.family) AS n,
    (r.is_verified AND r.status='active') IS TRUE AS verified,r.auto_send_allowed AS sending,
    r.interchange_party_id,gridex_registry_import.route_tuple_v1(r) AS wire,
    CASE WHEN r.id IS NOT NULL THEN gridex_certificate_trust.ca_route_digest_v1(d.receiver,r) END AS route_sha256,
    CASE WHEN r.is_verified AND r.status='active' AND d.family='PRODAT'
     THEN gridex_certificate_trust.registered_recipient_evidence_v1(r.id) END AS evidence
   FROM declared d LEFT JOIN (public.platform_actor_routes r JOIN gridex_registry_import.route_market_current c
     ON c.route_id=r.id AND c.source_sha256=(SELECT source_sha256 FROM plan))
    ON r.party_id=d.receiver AND r.message_family=d.family AND r.environment='production' AND r.registry_market='EL'
  ), found AS MATERIALIZED (
   -- Samma skäl till spärr som i nightly_auto_hold_v1 för en aktiv verifierad
   -- elväg i den aktuella filen. Båda listorna i publiceringen läses en gång.
   SELECT r.*,CASE WHEN r.verified AND gridex_registry_import.grid_owner_actor_v1(r.actor_id) THEN
     r.interchange_party_id IS DISTINCT FROM r.receiver
     OR NOT EXISTS(SELECT FROM public.platform_actor_roles x WHERE x.actor_id=r.actor_id AND x.actor_role='grid_owner' AND x.is_active)
     OR NOT EXISTS(SELECT FROM gridex_registry_import.route_market_sources z
        JOIN gridex_registry_import.market_current m ON m.actor_id=z.actor_id AND m.market=z.market AND m.source_sha256=z.source_sha256
        WHERE z.route_id=r.route_id AND z.actor_id=r.actor_id AND z.market='EL' AND z.source_sha256=(SELECT source_sha256 FROM plan)
          AND z.wire_tuple=r.wire)
     OR (r.receiver ~ '^[0-9]{5}$' AND r.receiver NOT IN ('91100','91109','91999','65999')) IS NOT TRUE
     OR o.usable IS NOT TRUE OR t.usable IS NOT TRUE OR t.digest IS DISTINCT FROM r.route_sha256
     OR (r.route_sha256 ~ '^[a-f0-9]{64}$') IS NOT TRUE
    ELSE false END AS held
   FROM matched r LEFT JOIN first_owner o USING(receiver) LEFT JOIN first_route t USING(receiver,family)
  ), ready AS MATERIALIZED (
   SELECT v.route_id,v.readiness_status,v.match_status,upper(coalesce(v.subaddress,''))='GAS' AS gas
   FROM public.platform_actor_send_readiness_v v WHERE v.route_id IN (SELECT f.route_id FROM found f)
  ), judged AS (
   SELECT f.*,a.name,prior.id AS prior_id,
    coalesce(f.sending,false) AND (CASE WHEN f.family='UTILTS' THEN coalesce(prior.route_sha256=f.route_sha256,true)
      ELSE prior.route_sha256=f.route_sha256 AND prior.evidence_digest=f.evidence->>'digest' END) IS TRUE AS approved,
    CASE WHEN NOT f.usable THEN 'register_entry_unclear' WHEN f.route_id IS NULL THEN 'address_not_published'
     WHEN f.n>1 THEN 'address_ambiguous' WHEN NOT f.verified OR v.match_status IS DISTINCT FROM 'verified' THEN 'owner_not_verified'
     WHEN f.held OR v.gas THEN 'register_changed'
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
    CASE WHEN j.reason IS NULL AND NOT j.approved AND NOT (SELECT lists FROM plan) THEN 'issuer_lists_missing' ELSE j.reason END AS reason FROM judged j
  ), raw AS MATERIALIZED (
  SELECT jsonb_agg(jsonb_build_object('receiver',j.receiver,'family',j.family,'name',j.name,'reason',j.reason,
    'state',CASE WHEN j.reason IS NOT NULL THEN 'held' WHEN j.approved THEN 'approved' ELSE 'ready' END,
    'routeId',j.route_id,'actorId',j.actor_id,'routeSha256',j.route_sha256,'digest',CASE WHEN j.family='PRODAT' THEN j.evidence->>'digest' END,
    'prior',j.prior_id) ORDER BY j.receiver,j.family,j.route_id) AS items FROM listed j

  ), review AS (
   SELECT jsonb_build_object('planId',plan.plan_id,'fileTime',plan.file_time,'items',coalesce(raw.items,'[]'::jsonb),
    'listSha256',encode(sha256(convert_to(jsonb_build_array('gridex/send-approval/v1',plan.plan_id,(SELECT jsonb_agg(
      jsonb_build_array(i->'routeId',i->'family',i->'routeSha256',i->'digest',i->'prior') ORDER BY i->>'routeId')
      FROM jsonb_array_elements(coalesce(raw.items,'[]'::jsonb)) i WHERE i->>'state'='ready'))::text,'UTF8')),'hex')) AS result
   FROM plan CROSS JOIN raw
  )
  SELECT (result-'items')||jsonb_build_object(
   'items',(SELECT coalesce(jsonb_agg(i-ARRAY['routeId','actorId','routeSha256','digest','prior'] ORDER BY n),'[]'::jsonb)
     FROM jsonb_array_elements(result->'items') WITH ORDINALITY x(i,n)),
   'last',(SELECT jsonb_build_object('approvedBy',s.approved_by,'approvedAt',s.approved_at,'count',
      (SELECT count(*) FROM gridex_registry_import.send_approvals t WHERE t.batch_id=s.batch_id))
     FROM gridex_registry_import.send_approvals s ORDER BY s.approved_at DESC,s.id LIMIT 1))
  FROM review
 );
END $read$;

COMMIT;
