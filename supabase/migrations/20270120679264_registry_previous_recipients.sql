-- Behåll befintlig kontroll av aktiva produktionsadresser på båda journalerna.
-- Pröva även äldre adresser vid förberedelse och direkt före leveransförsöket.
-- Inga nya rättigheter, utskick eller ändringar av tidigare meddelanden.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION gridex_registry_import.refuse_previous_test_recipient_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_to text;
BEGIN
 IF NEW.environment IS DISTINCT FROM 'test' THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='events' THEN
   SELECT a.binding->>'to' INTO STRICT v_to FROM gridex_outbound_dispatch.attempts a
     WHERE a.id=NEW.attempt_id AND a.message_id=NEW.message_id
       AND a.company_id=NEW.company_id AND a.environment=NEW.environment;
 ELSE
   v_to:=NEW.binding->>'to';
 END IF;
 -- Samma undantag som i refuse_test_to_real_party_v1. En ensam adress
 -- till testsystemet eller en kvittens med eget inkommande testoriginal.
 IF lower(btrim(v_to))='91100@ediel.se' OR EXISTS(
   SELECT FROM public.ediel_messages m JOIN public.ediel_messages o ON o.id=m.related_message_id
     AND o.direction='inbound' AND o.environment='test' AND o.company_id=m.company_id
   WHERE m.id=NEW.message_id AND m.company_id=NEW.company_id AND m.environment='test'
     AND m.direction='outbound' AND m.message_family IN ('CONTRL','APERAK','UTILTS_ERR'))
 THEN RETURN NEW; END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN
   RAISE EXCEPTION 'ediel_registry_current_snapshot_required';
 END IF;
 -- Samma låsordning som vid filbyte. Adressuppslaget efter låset ser
 -- även en publicering som hunnit slutföras efter att försöket skapades.
 LOCK TABLE public.platform_actor_routes,gridex_registry_import.electricity_sources IN SHARE MODE;
 IF EXISTS(SELECT FROM public.platform_actor_routes r
     WHERE r.environment='production' AND r.status='active' AND r.is_verified
       AND nullif(btrim(r.communication_address),'') IS NOT NULL
       AND position(lower(btrim(r.communication_address)) IN lower(coalesce(v_to,'')))>0)
 OR EXISTS(
   -- Alla tidigare publiceringar, även när en annan fil nu är aktuell.
   -- Läs den då visade adressen oberoende av dagens väg, aktör och status.
   SELECT FROM gridex_registry_import.electricity_sources s
   JOIN gridex_registry_import.publication_plans pp ON pp.id=s.plan_id
   JOIN gridex_registry_import.xml_file_decisions d ON d.id=pp.decision_id AND d.actor_user_id=s.installed_by
     AND d.generated_at=s.file_time
   JOIN gridex_registry_import.write_decisions a ON a.decision_id=d.id AND a.actor_user_id=d.actor_user_id
   JOIN gridex_registry_import.write_previews w ON w.id=a.proposal_id AND w.preview_id=d.preview_id
   JOIN gridex_registry_import.batches b ON b.source_sha256=d.source_sha256 AND b.normalized_sha256=w.records_sha256
     AND b.actor_user_id=d.actor_user_id AND b.source_kind='companies_xml'
   WHERE a.confirmed_at>=greatest(w.shown_at,d.approved_at) AND a.confirmed_at<b.created_at
     AND b.created_at<=s.installed_at AND jsonb_array_length(w.effects)=1
     AND w.effects#>'{0,version}' IN ('3'::jsonb,'4'::jsonb)
     AND (
       EXISTS(SELECT FROM jsonb_array_elements(CASE WHEN jsonb_typeof(w.effects#>'{0,legacyAutoHolds}')='array'
              THEN w.effects#>'{0,legacyAutoHolds}' ELSE '[]'::jsonb END) h
         WHERE h->>'reason'='legacy_market_unverified' AND h#>>'{before,status}'='active'
           AND h#>>'{after,status}'='needs_review' AND h#>'{after,autoSend}'='false'::jsonb
           AND jsonb_typeof(h->'address')='string' AND nullif(btrim(h->>'address'),'') IS NOT NULL
           AND position(lower(btrim(h->>'address')) IN lower(coalesce(v_to,'')))>0)
       OR (w.effects#>'{0,version}'='4'::jsonb AND w.effects#>>'{0,previousElectricityHolds,newSha256}'=d.source_sha256
         AND EXISTS(
           -- En stoppad elväg kan få samma id med helt nya uppgifter.
           -- Testspärren följer den gamla adressen i det bekräftade beslutet.
           SELECT FROM jsonb_array_elements(CASE WHEN jsonb_typeof(w.effects#>'{0,previousElectricityHolds,stops}')='array'
             THEN w.effects#>'{0,previousElectricityHolds,stops}' ELSE '[]'::jsonb END) h
           WHERE jsonb_typeof(h->'address')='string' AND nullif(btrim(h->>'address'),'') IS NOT NULL
             AND position(lower(btrim(h->>'address')) IN lower(coalesce(v_to,'')))>0))
     )
     AND w.binding_sha256=encode(sha256(convert_to(jsonb_build_array('gridex/registry-write/v1',
        d.actor_user_id,d.preview_id,d.source_sha256,d.snapshot_sha256,d.plan_sha256,
        w.records_sha256,w.effects)::text,'UTF8')),'hex')
     AND EXISTS(SELECT FROM public.audit_logs l WHERE l.company_id IS NULL AND l.actor_user_id=d.actor_user_id
        AND l.entity_type='platform_actor_import_run' AND l.entity_id=b.ui_run_id::text
        AND l.action='registry_electricity_source_committed'
        AND l.metadata @> jsonb_build_object('previewId',d.preview_id,'decisionId',d.id,'planId',s.plan_id,
          'bindingSha256',w.binding_sha256,'sourceSha256',d.source_sha256,'recordsSha256',w.records_sha256,
          'importRunId',b.import_run_id))
 ) THEN
   RAISE EXCEPTION 'ediel_production_recipient_in_test' USING ERRCODE='23514',
     HINT='Ett testmeddelande är adresserat till en motparts riktiga adress. Utskicket stoppas.';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.refuse_previous_test_recipient_v1()
 FROM PUBLIC,anon,authenticated,service_role;

CREATE TRIGGER registry_previous_test_recipient BEFORE INSERT OR UPDATE OF entered_at
 ON gridex_ediel_transport.attempts FOR EACH ROW
 EXECUTE FUNCTION gridex_registry_import.refuse_previous_test_recipient_v1();
CREATE TRIGGER registry_previous_test_recipient BEFORE INSERT
 ON gridex_outbound_dispatch.attempts FOR EACH ROW
 EXECUTE FUNCTION gridex_registry_import.refuse_previous_test_recipient_v1();
CREATE TRIGGER registry_previous_test_recipient BEFORE INSERT
 ON gridex_outbound_dispatch.events FOR EACH ROW WHEN (NEW.kind='provider_call_entered')
 EXECUTE FUNCTION gridex_registry_import.refuse_previous_test_recipient_v1();

COMMIT;
