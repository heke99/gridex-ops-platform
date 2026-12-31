-- Privat läsning för publishedRecipientEvidence.ts efter 79258 + v4.
-- Kräver previous_electricity_stops innan första anropet.
-- Ingen RPC, inga nya rättigheter. Ingen tillit eller sändrätt uppstår här.
-- Kör varje läsning i en egen kort transaktion, aldrig över ett nätanrop.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION gridex_certificate_trust.registry_ca_evidence_v1(p_scope jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='2s' AS $$
DECLARE
 company uuid; owner_id_arg uuid; plan uuid; path_id uuid;
 receiver text:=p_scope->>'receiverEdielId'; family_arg text:=p_scope->>'family';
 address_arg text:=p_scope->>'address'; sub text:=p_scope->>'subaddress'; ca_wire_arg text:=p_scope->>'routeSha256';
 committed record; transition jsonb; live_actor uuid; checked_at timestamptz; roots jsonb; fingerprints jsonb;
 root_end timestamptz; leaf_end timestamptz; binding jsonb; hashes jsonb; families jsonb; item jsonb;
BEGIN
 company:=(p_scope->>'companyId')::uuid; owner_id_arg:=(p_scope->>'ownerId')::uuid;
 plan:=(p_scope->>'planId')::uuid; path_id:=(p_scope->>'routeId')::uuid;
 IF (current_setting('transaction_isolation')='read committed'
   AND company IS NOT NULL AND owner_id_arg IS NOT NULL AND plan IS NOT NULL AND path_id IS NOT NULL
   AND receiver ~ '^[0-9]{5}$' AND receiver NOT IN ('91100','91109','91999','65999')
   AND family_arg IN ('PRODAT','UTILTS') AND ca_wire_arg ~ '^[0-9a-f]{64}$'
   AND address_arg=lower(btrim(address_arg)) AND address_arg<>'' AND (sub IS NULL OR sub<>'')
   AND p_scope=jsonb_build_object('environment','production','companyId',company,'ownerId',owner_id_arg,
     'planId',plan,'routeId',path_id,'receiverEdielId',receiver,'family',family_arg,'address',address_arg,
     'subaddress',sub,'routeSha256',ca_wire_arg)) IS NOT TRUE THEN RETURN NULL; END IF;

 -- Samma låsordning som 79260. 79247 prövar verklig EL-källa, aktuell
 -- originalfil, normaliserad post, importkvitto, bolag och rätt nätägare.
 LOCK TABLE gridex_certificate_trust.ca_root_decisions,gridex_certificate_trust.ca_root_revocations IN SHARE MODE NOWAIT;
 IF gridex_registry_import.published_route_hold_v1(company,path_id,owner_id_arg,plan) IS NOT NULL THEN RETURN NULL; END IF;
 LOCK TABLE public.grid_owners,public.actor_registry_conflicts,public.grid_owner_verification_reviews,
   public.ediel_certificates,public.ediel_parties,gridex_certificate_trust.recipient_revocations,
   gridex_certificate_trust.authority_versions,gridex_certificate_trust.platform_recipient_proposals,
   gridex_certificate_trust.platform_recipient_decisions,gridex_certificate_trust.crl_sources,
   gridex_certificate_trust.crl_snapshots,gridex_certificate_trust.platform_crl_sources,
   gridex_certificate_trust.platform_crl_snapshots IN SHARE MODE NOWAIT;
 SELECT x.actor_id INTO STRICT live_actor
 FROM gridex_certificate_trust.platform_recipient_routes_v1(receiver,company) x
 JOIN public.platform_actor_routes r ON r.id=x.route_id AND r.actor_id=x.actor_id
 JOIN public.companies c ON c.id=company AND c.status='active' AND c.is_active AND NOT c.is_paused
   AND c.lifecycle_status NOT IN ('suspended','closing','closed')
   AND c.archived_at IS NULL AND c.closed_at IS NULL AND c.suspended_at IS NULL
 WHERE x.route_id=path_id AND x.owner_id=owner_id_arg AND x.family=family_arg
   AND x.address=address_arg AND x.subaddress IS NOT DISTINCT FROM sub
   AND r.party_id=receiver AND r.interchange_party_id=receiver
   AND gridex_certificate_trust.ca_route_digest_v1(receiver,r)=ca_wire_arg;

 -- Ett filbeslut utan det bekräftade utfallet och den verkliga
 -- importjournalen är otillräckligt. Inga provkörningar räknas.
 SELECT d.id,d.source_sha256,prior.plan_id,prior.last_sha,
    w.effects#>'{0,previousElectricityHolds}' AS previous_effects,w.effects#>'{0,legacyAutoHolds}' holds,
    (w.effects#>'{0,ownerResults,owners}')->receiver AS reviewed, b.result->'routeIds' AS imported
 INTO STRICT committed
 FROM gridex_registry_import.electricity_sources s
 JOIN gridex_registry_import.publication_plans pp ON pp.id=s.plan_id
 JOIN gridex_registry_import.xml_file_decisions d ON d.id=pp.decision_id AND d.actor_user_id=s.installed_by
 JOIN gridex_registry_import.write_decisions a ON a.decision_id=d.id AND a.actor_user_id=d.actor_user_id
 JOIN gridex_registry_import.write_previews w ON w.id=a.proposal_id AND w.preview_id=d.preview_id
 JOIN gridex_registry_import.batches b ON b.source_sha256=d.source_sha256 AND b.normalized_sha256=w.records_sha256
   AND b.actor_user_id=d.actor_user_id AND b.source_kind='companies_xml'
 JOIN public.audit_logs l ON l.company_id IS NULL AND l.actor_user_id=d.actor_user_id
    AND l.entity_type='platform_actor_import_run' AND l.entity_id=b.ui_run_id::text
    AND l.action='registry_electricity_source_committed'
    AND l.metadata @> jsonb_build_object('previewId',d.preview_id,'decisionId',d.id,'planId',s.plan_id,
      'bindingSha256',w.binding_sha256,'sourceSha256',d.source_sha256,'recordsSha256',w.records_sha256,
      'importRunId',b.import_run_id)
 LEFT JOIN LATERAL (
    SELECT s0.plan_id,d0.source_sha256 AS last_sha FROM gridex_registry_import.electricity_sources s0
    JOIN gridex_registry_import.publication_plans p0 ON p0.id=s0.plan_id
    JOIN gridex_registry_import.xml_file_decisions d0 ON d0.id=p0.decision_id
    WHERE s0.file_time<s.file_time ORDER BY s0.file_time DESC LIMIT 1
 ) prior ON true
 WHERE s.plan_id=plan AND d.source_sha256 ~ '^[0-9a-f]{64}$' AND w.records_sha256 ~ '^[0-9a-f]{64}$'
   AND a.confirmed_at>=greatest(w.shown_at,d.approved_at) AND a.confirmed_at<b.created_at
   AND b.created_at<=s.installed_at AND s.installed_at<=clock_timestamp()
   AND b.result @> '{"errors":0,"conflicts":0,"reusedExistingRun":false}'::jsonb
   AND jsonb_typeof(b.result->'routeIds')='array'
   AND w.binding_sha256=encode(sha256(convert_to(jsonb_build_array('gridex/registry-write/v1',
      d.actor_user_id,d.preview_id,d.source_sha256,d.snapshot_sha256,d.plan_sha256,
      w.records_sha256,w.effects)::text,'UTF8')),'hex')
   AND jsonb_array_length(w.effects)=1 AND w.effects#>'{0,version}'='4'::jsonb
   AND jsonb_typeof(w.effects#>'{0,legacyAutoHolds}')='array'
 FOR SHARE OF l NOWAIT;
 IF (committed.reviewed->'reason'='null'::jsonb AND jsonb_array_length(committed.reviewed->'after')=1
   AND committed.reviewed#>>'{after,0,actor}'=receiver AND committed.reviewed#>>'{after,0,edielId}'=receiver
   AND (committed.reviewed->'families') ? family_arg AND (committed.reviewed#>'{after,0,routes}') ? ca_wire_arg)
   IS NOT TRUE THEN RETURN NULL; END IF;

 -- Kontrollera beslutet mot den föregående installationen och varje
 -- bevarad spärr. Ingen historisk sändrätt ärvs av ett nytt underlag.
 transition:=committed.previous_effects;
 IF (transition->>'newSha256'=committed.source_sha256
   AND transition->'priorPlanId'=coalesce(to_jsonb(committed.plan_id),'null'::jsonb)
   AND transition->'previousSha256'=coalesce(to_jsonb(committed.last_sha),'null'::jsonb)
   AND jsonb_typeof(transition->'stops')='array' AND jsonb_typeof(transition->'results')='array'
   AND (committed.plan_id IS NOT NULL OR transition->'stops'='[]'::jsonb)
   AND jsonb_array_length(transition->'stops')=jsonb_array_length(transition->'results')
   AND jsonb_array_length(transition->'stops')=(
      SELECT count(DISTINCT (h->>'routeId')::uuid) FROM jsonb_array_elements(transition->'stops') h)
   AND jsonb_array_length(transition->'stops')=(
      SELECT count(*) FROM gridex_registry_import.previous_electricity_stops t
      WHERE t.incoming_sha256=committed.source_sha256)
 ) IS NOT TRUE THEN RETURN NULL; END IF;
 IF EXISTS(
   SELECT FROM jsonb_array_elements(transition->'stops') h
   FULL JOIN jsonb_array_elements(transition->'results') x ON x->'routeId'=h->'routeId'
   WHERE h IS NULL OR x IS NULL OR x->'oldRightRetained' IS DISTINCT FROM 'false'::jsonb
      OR h#>'{held,autoSend}' IS DISTINCT FROM 'false'::jsonb
      OR h#>'{held,verified}' IS DISTINCT FROM 'false'::jsonb
      OR (CASE WHEN x->>'disposition'='no_replacement' THEN x->'replacement'='null'::jsonb
               ELSE x->>'disposition' IN ('same_id_new_wire','separate_route')
                 AND x#>'{replacement,autoSend}'='false'::jsonb END) IS NOT TRUE
      OR NOT EXISTS(
         SELECT FROM gridex_registry_import.previous_electricity_stops t
         WHERE t.prior_plan=committed.plan_id AND t.incoming_sha256=committed.source_sha256
            AND t.previous_sha256=committed.last_sha AND t.route_id::text=h->>'routeId'
            AND t.actor_id::text=h->>'actorId' AND t.reason=h->>'reason'
            AND t.old_wire=h->>'oldWireSha256' AND t.old_address=h->>'address')
 ) THEN RETURN NULL; END IF;

 checked_at:=clock_timestamp();
 SELECT jsonb_agg(jsonb_build_object('decisionId',d.id,'version',d.version,'rootSha256',d.root_sha256)
      ORDER BY d.version),min(d.valid_to)
 INTO roots,root_end FROM gridex_certificate_trust.ca_root_decisions d
 WHERE d.environment='production' AND d.approved_at<=checked_at AND d.valid_from<=checked_at AND d.valid_to>checked_at
   AND NOT EXISTS(SELECT FROM gridex_certificate_trust.ca_root_revocations t WHERE t.decision_id=d.id)
 HAVING count(*) BETWEEN 1 AND 2 AND count(*)=count(DISTINCT d.version) AND count(*)=count(DISTINCT d.root_sha256)
   AND bool_and((d.version IN ('v2','v3') AND d.root_sha256=encode(sha256(d.root_der),'hex')
     AND gridex_certificate_trust.ca_root_fields_v1(d.root_der,d.valid_from,d.valid_to,d.version)) IS TRUE);
 IF roots IS NULL THEN RETURN NULL; END IF;

 -- Hela mängden per Ediel-id. Varken mejladress, en särskild familj
 -- eller ett önskat fingeravtryck får minska underlaget.
 SELECT jsonb_agg(gridex_certificate_trust.certificate_fingerprint_v1(c) ORDER BY c.id),
    min(least(c.valid_to,c.certificate_valid_to))
 INTO fingerprints,leaf_end FROM public.ediel_certificates c
 WHERE c.company_id IS NULL AND c.scope='platform_shared' AND c.environment='production'
   AND c.owner_ediel_id=receiver AND c.usage='outbound_recipient' AND c.purpose IN ('encryption','both')
   AND c.status IN ('valid','active','renewal_available','expiring','expires_soon','critical','not_yet_valid')
   AND greatest(c.valid_from,c.certificate_valid_from)<=checked_at
   AND least(c.valid_to,c.certificate_valid_to)>checked_at
 HAVING count(*) BETWEEN 1 AND 16 AND count(*)=count(DISTINCT gridex_certificate_trust.certificate_fingerprint_v1(c))
    AND bool_and(gridex_certificate_trust.recipient_revocation_known_v1(NULL,c) IS FALSE
             AND gridex_certificate_trust.recipient_revocation_known_v1(company,c) IS FALSE);
 IF fingerprints IS NULL OR EXISTS(SELECT FROM public.ediel_certificates c WHERE c.company_id=company
      AND c.environment='production' AND c.owner_ediel_id=receiver AND c.usage='outbound_recipient'
      AND (EXISTS(SELECT FROM unnest(ARRAY[c.status,c.encryption_status]) state
          WHERE lower(btrim(state)) IN ('suspended','inactive','invalid','pending_identifier','validation_failed'))
        OR (fingerprints ? gridex_certificate_trust.certificate_fingerprint_v1(c)
          AND EXISTS(SELECT FROM unnest(ARRAY[c.status,c.encryption_status,c.metadata->>'crlStatus',c.metadata->>'crl_status']) state
          WHERE lower(btrim(state))='revoked'))))
 THEN RETURN NULL; END IF;
 binding:=gridex_certificate_trust.platform_recipient_binding_v1(receiver,fingerprints,false);
 IF (binding->>'actorId'=live_actor::text AND binding->>'ownerId'=owner_id_arg::text
    AND jsonb_array_length(binding->'recipients')=jsonb_array_length(fingerprints)
    AND jsonb_array_length(binding->'routes') BETWEEN 1 AND 2
    AND binding->'routes' @> jsonb_build_array(jsonb_build_object(
       'registryId',path_id,'family',family_arg,'address',address_arg,'subaddress',sub))
    AND (SELECT jsonb_agg(v->'fingerprintSha256' ORDER BY i) FROM jsonb_array_elements(binding->'recipients')
      WITH ORDINALITY AS rows_in(v,i))=fingerprints) IS NOT TRUE THEN RETURN NULL; END IF;

 -- Även en andra familj (TR.11) måste ingå i samma bekräftade efterbild.
 -- Ett äldre spärrat väg-id får aldrig följa med. Andra ägare berörs inte.
 FOR item IN SELECT value FROM jsonb_array_elements(binding->'routes') LOOP
   IF (committed.imported ? (item->>'registryId')) IS NOT TRUE
     OR EXISTS(SELECT FROM jsonb_array_elements(committed.holds) h
       WHERE (h->>'routeId')::uuid IS NULL OR (h->>'routeId')::uuid=(item->>'registryId')::uuid
         OR h->>'reason' IS DISTINCT FROM 'legacy_market_unverified'
         OR h#>'{after,autoSend}' IS DISTINCT FROM 'false'::jsonb)
     -- Ett oförändrat id kan dölja en utbytt väg. Kräv just den nya
     -- verifierade adressen för varje berörd familj i hela bindningen.
     -- 79259 kontrollerar separat köpostens tillkomsttid före leverans.
     OR EXISTS(
       SELECT FROM jsonb_array_elements(transition->'stops') h
       JOIN jsonb_array_elements(transition->'results') x ON x->'routeId'=h->'routeId'
       WHERE (h->'routeId'=item->'registryId' OR
          (h->>'edielId'=receiver AND h->'family'=item->'family')) AND NOT EXISTS(
         SELECT FROM public.platform_actor_routes r
         WHERE r.id::text=item->>'registryId' AND r.actor_id=live_actor AND h->>'actorId'=r.actor_id::text
           AND h->>'edielId'=receiver AND h->'family'=item->'family' AND h->>'reason'='changed_wire'
           AND h->>'oldWireSha256'<>h->>'candidateWireSha256'
           AND h->>'candidateWireSha256'=gridex_certificate_trust.ca_route_digest_v1(receiver,r)
           AND x->>'disposition'=CASE WHEN h->'routeId'=item->'registryId'
             THEN 'same_id_new_wire' ELSE 'separate_route' END
           AND x->'replacement'=jsonb_build_object('status','active','verified',true,'autoSend',false,
             'wireSha256',h->>'candidateWireSha256','address',r.communication_address,
             'subaddress',r.subaddress,'reference',r.application_reference)))
     OR gridex_registry_import.published_route_hold_v1(company,(item->>'registryId')::uuid,owner_id_arg,plan) IS NOT NULL
     OR ((item->>'family'='PRODAT' OR item->>'registryId'=path_id::text)
       AND NOT EXISTS(SELECT FROM jsonb_array_elements(binding->'recipients') leaf
           WHERE leaf->'registryIds' ? (item->>'registryId') AND leaf->'addresses' ? (item->>'address')))
   THEN RETURN NULL; END IF;
 END LOOP;
 SELECT jsonb_agg(q.digest ORDER BY q.digest),jsonb_agg(q.family ORDER BY q.family)
 INTO hashes,families FROM (
    SELECT gridex_certificate_trust.ca_route_digest_v1(receiver,r) AS digest,x.family
    FROM gridex_certificate_trust.platform_recipient_routes_v1(receiver,company) x
    JOIN public.platform_actor_routes r ON r.id=x.route_id AND r.actor_id=x.actor_id
    WHERE x.owner_id=owner_id_arg AND x.actor_id=live_actor AND r.party_id=receiver AND r.interchange_party_id=receiver
      AND binding->'routes' @> jsonb_build_array(jsonb_build_object('registryId',r.id,
        'family',x.family,'address',x.address,'subaddress',x.subaddress))
 ) q HAVING count(*)=jsonb_array_length(binding->'routes') AND count(*)=count(DISTINCT q.family);
 IF hashes IS DISTINCT FROM committed.reviewed#>'{after,0,routes}'
    OR families IS DISTINCT FROM committed.reviewed->'families'
    OR least(root_end,leaf_end)<=clock_timestamp() THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('scope',p_scope,'sourceSha256',committed.source_sha256,
      'fileDecisionId',committed.id,'roots',roots,'binding',binding);
EXCEPTION WHEN no_data_found OR too_many_rows OR data_exception OR lock_not_available THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.registry_ca_evidence_v1(jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- Servern behåller den första läsningen privat för den enda jämförelsen.
-- Kräv samma kvitto, hela rotmängden och samma blad även efter PKIX.
-- Ingen klient får lämna någon av parametrarna. 79260 prövar på nytt
-- varje koppling mellan blad och rot. Denna funktion verifierar inte PKIX.
CREATE FUNCTION gridex_certificate_trust.registry_ca_compare_v1(p_snapshot jsonb,p_expected jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='2s' AS $$
DECLARE
 failed constant jsonb:='{"previewOnly":true,"sendAuthorized":false,"approved":false,"comparison":"held"}';
 s jsonb:=p_snapshot->'scope'; fresh jsonb;
BEGIN
 IF jsonb_typeof(s) IS DISTINCT FROM 'object' THEN RETURN failed; END IF;
 fresh:=gridex_certificate_trust.registry_ca_evidence_v1(s);
 IF fresh IS NULL OR fresh IS DISTINCT FROM p_snapshot OR fresh->'binding' IS DISTINCT FROM p_expected->'binding'
   OR jsonb_typeof(p_expected->'leaves') IS DISTINCT FROM 'array'
   OR EXISTS(SELECT FROM jsonb_array_elements(p_expected->'leaves') leaf WHERE NOT EXISTS(
      SELECT FROM jsonb_array_elements(fresh->'roots') root WHERE root=leaf-ARRAY['id','fingerprintSha256']))
 THEN RETURN failed; END IF;
 RETURN gridex_certificate_trust.registry_ca_review_v1((s->>'companyId')::uuid,(s->>'ownerId')::uuid,
    (s->>'planId')::uuid,(s->>'routeId')::uuid,s->>'receiverEdielId',s->>'family',
    s->>'address',s->>'subaddress',p_expected);
EXCEPTION WHEN no_data_found OR too_many_rows OR data_exception OR lock_not_available THEN RETURN failed;
END $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.registry_ca_compare_v1(jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
