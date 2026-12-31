-- Kontroll vid båda journalernas sista överlämning. Även gamla köposter
-- måste prövas mot aktuell publicerad elkälla. Inga nya sändrätter.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION gridex_registry_import.require_published_dispatch_v1(p_company uuid,p_message uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE
 m public.ediel_messages%ROWTYPE;
 v_bound_source jsonb;
 plan uuid;
 registry uuid;
 owner_id uuid;
 reason text;
BEGIN
 SELECT * INTO m FROM public.ediel_messages WHERE company_id=p_company AND id=p_message FOR SHARE;
 IF NOT FOUND THEN
   IF NOT EXISTS(SELECT FROM gridex_registry_import.electricity_sources) THEN RETURN; END IF;
   RAISE EXCEPTION 'ediel_registry_message_scope_required';
 END IF;
 -- Mottagning, test, kvittenser (inklusive UTILTS-ERR) och rapportering
 -- omfattas inte av kontrollen av utgående förfrågningar till nätägare.
 IF m.direction<>'outbound' OR m.environment<>'production'
   OR NOT (m.message_family='PRODAT' OR (m.message_family='UTILTS' AND upper(btrim(m.message_code))='E73'))
 THEN RETURN; END IF;

 -- Samma ordning som route_source_v1 före lås på den installerade källan.
 -- En första samtidig installation får inte passera en pågående prövning.
 IF current_setting('transaction_isolation')<>'read committed' THEN
  RAISE EXCEPTION 'ediel_registry_current_snapshot_required';
 END IF;
 PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();
 LOCK TABLE public.platform_market_actors,public.platform_actor_roles,public.platform_actor_routes,
   public.platform_actor_certificates,gridex_registry_import.market_current,gridex_registry_import.route_market_current
   IN SHARE MODE;
 LOCK TABLE public.grid_owners,public.actor_registry_conflicts,public.grid_owner_verification_reviews,
   public.company_market_party_routes,gridex_registry_import.electricity_sources IN SHARE MODE;
 SELECT plan_id INTO plan FROM gridex_registry_import.electricity_sources ORDER BY file_time DESC LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;

 -- Kräver befintlig prövning av sparad profil, kanal, adress och den
 -- faktiskt skapade filens UNB och NAD. En omappad väg kan annars ge NULL.
 v_bound_source:=gridex_registry_import.require_message_market_v1(p_company,p_message);
 registry:=(v_bound_source->>'routeId')::uuid;
 IF registry IS NULL OR v_bound_source->>'legalEdielId' IS DISTINCT FROM m.receiver_ediel_id
   OR (m.unb_receiver_id IS NOT NULL AND m.unb_receiver_id IS DISTINCT FROM m.receiver_ediel_id)
   OR (nullif(m.unb_receiver_subaddress,'') IS NOT NULL AND m.unb_receiver_subaddress IS DISTINCT FROM m.receiver_sub_address)
 THEN RAISE EXCEPTION 'ediel_registry_publication_recipient_required'; END IF;

 -- En och samma bolagsbundna profil och kanal ska fortfarande välja
 -- samma nätägare, juridiska mottagare och registerväg. Ingen reservväg.
 SELECT r.grid_owner_id INTO owner_id
 FROM public.communication_routes r
 JOIN public.ediel_route_profiles p ON p.company_id=r.company_id AND p.communication_route_id=r.id
 WHERE r.company_id=p_company AND r.id=m.communication_route_id AND p.id=m.route_profile_id
  AND r.is_active AND r.environment_type='production' AND r.route_group='grid_owner' AND r.market_party_role='grid_owner'
  AND r.counterparty_ediel_id=m.receiver_ediel_id AND r.target_email=m.receiver_email AND r.endpoint=m.receiver_email
  AND p.is_active AND p.is_enabled AND p.is_production_ready AND p.production_mode='live'
  AND p.is_test_route IS NOT TRUE AND p.is_production_route IS NOT FALSE
  AND p.receiver_email=m.receiver_email AND p.smtp_to=m.receiver_email
  AND p.counterparty_ediel_id=m.receiver_ediel_id
  AND (m.route_version IS NULL OR m.route_version=p.route_version)
  AND EXISTS(
    SELECT FROM public.platform_actor_routes path
    JOIN public.actor_electricity_scope_classification_v scope ON scope.platform_market_actor_id=path.actor_id
    WHERE path.id=registry AND path.actor_id::text=v_bound_source->>'actorId' AND path.auto_send_allowed
      AND scope.is_electricity_grid_owner_scope AND NOT scope.is_dummy_or_test_actor AND NOT scope.is_gas_actor
      AND NOT EXISTS(SELECT FROM public.platform_actor_roles role WHERE role.actor_id=path.actor_id AND role.is_active
        AND role.actor_role IN ('ediel_portal','test_counterparty','grid_owner_in_agt_context','system_supplier'))
  )
  AND (m.grid_owner_id IS NULL OR m.grid_owner_id=r.grid_owner_id)
  AND (m.resolved_grid_owner_id IS NULL OR m.resolved_grid_owner_id=r.grid_owner_id)
  AND (m.message_family<>'UTILTS' OR m.grid_owner_id=r.grid_owner_id)
  AND EXISTS(
    SELECT FROM public.company_market_party_routes x
    WHERE x.company_id=p_company AND x.route_profile_id=p.id AND x.active
    HAVING count(*)=1 AND bool_and((x.communication_route_id=r.id AND x.environment='production'
      AND x.platform_actor_route_id=registry AND x.market_party_id::text=v_bound_source->>'actorId'
      AND x.message_family=m.message_family AND (x.message_code IS NULL OR x.message_code=m.message_code)) IS TRUE)
  )
 FOR SHARE OF r,p;
 IF owner_id IS NULL THEN RAISE EXCEPTION 'ediel_registry_publication_route_required'; END IF;

 reason:=gridex_registry_import.published_route_hold_v1(p_company,registry,owner_id,plan);
 IF reason IS NOT NULL THEN
  RAISE EXCEPTION 'ediel_registry_publication_held' USING DETAIL=reason;
 END IF;

 -- Samma fullständiga, tidigare beslut och just den publicering som
 -- genomfördes. Ett filkvitto, en senare manuell markering eller en
 -- godkänd annan familj får inte upphäva en spärr i ägarens efterbild.
 IF NOT EXISTS(
   SELECT FROM gridex_registry_import.electricity_sources s
   JOIN gridex_registry_import.publication_plans pp ON pp.id=s.plan_id
   JOIN gridex_registry_import.xml_file_decisions d ON d.id=pp.decision_id AND d.actor_user_id=s.installed_by
   JOIN gridex_registry_import.write_decisions a ON a.decision_id=d.id AND a.actor_user_id=d.actor_user_id
   JOIN gridex_registry_import.write_previews w ON w.id=a.proposal_id AND w.preview_id=d.preview_id
   JOIN gridex_registry_import.batches b ON b.source_sha256=d.source_sha256 AND b.normalized_sha256=w.records_sha256
     AND b.actor_user_id=d.actor_user_id AND b.source_kind='companies_xml'
   JOIN public.platform_actor_routes path ON path.id=registry AND path.party_id=m.receiver_ediel_id
   CROSS JOIN LATERAL (SELECT (w.effects#>'{0,ownerResults,owners}')->m.receiver_ediel_id AS item,
       w.effects#>'{0,previousElectricityHolds}' AS previous) reviewed
   LEFT JOIN LATERAL (
     SELECT s0.plan_id,d0.source_sha256 FROM gridex_registry_import.electricity_sources s0
     JOIN gridex_registry_import.publication_plans p0 ON p0.id=s0.plan_id
     JOIN gridex_registry_import.xml_file_decisions d0 ON d0.id=p0.decision_id
     WHERE s0.file_time<s.file_time ORDER BY s0.file_time DESC LIMIT 1
   ) prior ON true
   WHERE s.plan_id=plan AND b.source_sha256=v_bound_source->>'sourceSha256'
     AND a.confirmed_at>=greatest(w.shown_at,d.approved_at) AND a.confirmed_at<b.created_at
     AND b.created_at<=s.installed_at
     AND w.binding_sha256=encode(sha256(convert_to(jsonb_build_array('gridex/registry-write/v1',
        d.actor_user_id,d.preview_id,d.source_sha256,d.snapshot_sha256,d.plan_sha256,
        w.records_sha256,w.effects)::text,'UTF8')),'hex')
     AND jsonb_array_length(w.effects)=1 AND w.effects#>'{0,version}'='4'::jsonb
     -- Föregående elfil och kandidat ska vara just de som omprövats.
     AND reviewed.previous->>'newSha256'=d.source_sha256
     AND reviewed.previous->'priorPlanId'=coalesce(to_jsonb(prior.plan_id),'null'::jsonb)
     AND reviewed.previous->'previousSha256'=coalesce(to_jsonb(prior.source_sha256),'null'::jsonb)
     AND CASE WHEN jsonb_typeof(reviewed.previous->'stops')='array'
               AND jsonb_typeof(reviewed.previous->'results')='array' THEN
       (prior.plan_id IS NOT NULL OR reviewed.previous->'stops'='[]'::jsonb)
       AND jsonb_array_length(reviewed.previous->'stops')=jsonb_array_length(reviewed.previous->'results')
       AND jsonb_array_length(reviewed.previous->'stops')=(
         SELECT count(DISTINCT lower(h->>'routeId')) FROM jsonb_array_elements(reviewed.previous->'stops') h)
       AND NOT EXISTS (
         SELECT FROM jsonb_array_elements(reviewed.previous->'stops') h
         FULL JOIN jsonb_array_elements(reviewed.previous->'results') x ON x->>'routeId'=h->>'routeId'
         WHERE h IS NULL OR x IS NULL OR x->'oldRightRetained' IS DISTINCT FROM 'false'::jsonb
           OR h#>'{held,autoSend}' IS DISTINCT FROM 'false'::jsonb OR h#>'{held,verified}' IS DISTINCT FROM 'false'::jsonb
           OR (x->'replacement' IS DISTINCT FROM 'null'::jsonb AND x#>'{replacement,autoSend}' IS DISTINCT FROM 'false'::jsonb)
           -- Ett återanvänt id räcker aldrig. Den nya vägen måste vara
           -- prövad separat och den köade filen avse det nya underlaget.
           OR ((lower(h->>'routeId')=registry::text OR
                (h->>'edielId'=m.receiver_ediel_id AND h->>'family'=m.message_family)) AND (
                h->>'actorId'=path.actor_id::text AND h->>'edielId'=m.receiver_ediel_id AND h->>'family'=m.message_family
                AND h->>'reason'='changed_wire' AND h->>'oldWireSha256'<>h->>'candidateWireSha256'
                AND h->>'candidateWireSha256'=gridex_certificate_trust.ca_route_digest_v1(m.receiver_ediel_id,path)
                AND x->>'disposition'=CASE WHEN lower(h->>'routeId')=registry::text
                                            THEN 'same_id_new_wire' ELSE 'separate_route' END
                AND x->'replacement'=jsonb_build_object('status','active','verified',true,'autoSend',false,
                    'wireSha256',h->>'candidateWireSha256','address',path.communication_address,
                    'subaddress',path.subaddress,'reference',path.application_reference)
                AND m.created_at>s.installed_at) IS NOT TRUE)
       ) ELSE false END
     -- Även en senare oförändrad fil får inte återväcka ett gammalt
     -- köbeslut för samma part och familj efter en tidigare spärr.
     AND NOT EXISTS(
       SELECT FROM gridex_registry_import.electricity_sources s1
       JOIN gridex_registry_import.publication_plans p1 ON p1.id=s1.plan_id
       JOIN gridex_registry_import.write_decisions a1 ON a1.decision_id=p1.decision_id
       JOIN gridex_registry_import.write_previews w1 ON w1.id=a1.proposal_id
       WHERE s1.file_time<s.file_time AND s1.installed_at>=m.created_at
         AND w1.effects#>'{0,previousElectricityHolds,stops}' @>
             jsonb_build_array(jsonb_build_object('edielId',m.receiver_ediel_id,'family',m.message_family)))
     -- Äldre vägar utan marknad är en separat spärr. Den valda vägen får
     -- inte själv finnas på listan, inte heller för äldre köposter.
     AND CASE WHEN jsonb_typeof(w.effects#>'{0,legacyAutoHolds}')='array' THEN NOT EXISTS(
       SELECT FROM jsonb_array_elements(w.effects#>'{0,legacyAutoHolds}') h
       WHERE (h->>'routeId') IS NULL OR lower(h->>'routeId')=registry::text
         OR h->>'reason' IS DISTINCT FROM 'legacy_market_unverified'
         OR h#>'{after,autoSend}' IS DISTINCT FROM 'false'::jsonb
     ) ELSE false END
     AND reviewed.item->'reason'='null'::jsonb AND (reviewed.item->'families') ? m.message_family
     AND jsonb_array_length(reviewed.item->'after')=1
     AND reviewed.item#>>'{after,0,actor}'=m.receiver_ediel_id
     AND reviewed.item#>>'{after,0,edielId}'=m.receiver_ediel_id
     AND (reviewed.item#>'{after,0,routes}') ? gridex_certificate_trust.ca_route_digest_v1(m.receiver_ediel_id,path)
     AND EXISTS(SELECT FROM public.audit_logs l WHERE l.company_id IS NULL AND l.actor_user_id=d.actor_user_id
        AND l.entity_type='platform_actor_import_run' AND l.entity_id=b.ui_run_id::text
        AND l.action='registry_electricity_source_committed'
        AND l.metadata @> jsonb_build_object('previewId',d.preview_id,'decisionId',d.id,'planId',s.plan_id,
          'bindingSha256',w.binding_sha256,'sourceSha256',d.source_sha256,'recordsSha256',w.records_sha256,
          'importRunId',b.import_run_id))
 ) THEN RAISE EXCEPTION 'ediel_registry_dispatch_decision_required'; END IF;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.require_published_dispatch_v1(uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role;

-- Bevara journalernas OID, privilegier och alla tidigare villkor. Ändra
-- endast delen som faktiskt ska lämna över ett nytt försök. Observe,
-- release och återläsning av ett tidigare kvitto måste fortsätta fungera.
DO $guard$
DECLARE
 spec record;
 target regprocedure;
 old_body text;
 marker text:=E'\n END IF;\n RETURN r;';
 check_sql text:=$insert$
  PERFORM gridex_registry_import.require_published_dispatch_v1((p_input->>'companyId')::uuid,(p_input->>'messageId')::uuid);$insert$;
BEGIN
 FOR spec IN SELECT * FROM (VALUES
   ('gridex_ediel_transport.mutate_v1(jsonb)',
    '7269362fbc307010126ca3fd52149bca45609b73f5912042d5268f4a2b9d7d25',
    'a9e1ac4f4c8b2ba37c9f615e48f41e7b111989322acd84c124e27005044fefda'),
   ('gridex_outbound_dispatch.mutate_v1(jsonb)',
    'e83326283dbc8e9e9d76bb38bf52214fb2d787022e7b42bf9173e05ad16083e6',
    '2f22928266dab27a7da0666b19b1077156ff00727685bc84cec7600fc97a72c6')
 ) q(fn,before_sha,after_sha) LOOP
  target:=spec.fn::regprocedure;
  SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') INTO STRICT old_body FROM pg_proc WHERE oid=target;
  IF old_body=spec.after_sha THEN CONTINUE; END IF;
  IF old_body<>spec.before_sha THEN RAISE EXCEPTION 'ediel_registry_dispatch_predecessor_changed'; END IF;
  EXECUTE replace(pg_get_functiondef(target),marker,check_sql||marker);
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
     IS DISTINCT FROM spec.after_sha THEN RAISE EXCEPTION 'ediel_registry_dispatch_install_failed'; END IF;
 END LOOP;
END $guard$;
COMMIT;
