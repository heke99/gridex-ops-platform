-- Nätägare som publiceringen stoppade prövas igen när hindret är borta. Gäller alla nätägare och kommande filer.
-- 1. Certifikat saknades: prövas igen när ett giltigt krypteringscertifikat har registrerats.
-- 2. Filen har uttryckligen bara UTILTS: de gamla granskningarna om saknad PRODAT-väg stängs med historik och
--    nätägaren öppnas för mätvärden. Leverantörsbyte förblir stängt. Får filen en PRODAT-väg gäller den vanliga vägen.
-- Själva prövningen är den vanliga. Ingen sändrätt ges. Saknar filen väg, eller har nätägaren fler roller, händer ingenting.
-- Installationen ändrar inga uppgifter. Servern kör funktionen var femte minut och direkt efter en publicering.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;
DO $guard$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='public.ediel_verify_registry_grid_owner_v1(uuid,uuid)'::regprocedure)
   IS DISTINCT FROM 'e8ed85f3da032e4d1d91848a6569a6d2' THEN RAISE EXCEPTION 'grid_owner_verification_predecessor_required'; END IF;
 IF to_regprocedure('public.ediel_settle_registry_grid_owners_v1(uuid)') IS NULL
   OR to_regprocedure('gridex_registry_import.governing_registry_file_v1()') IS NULL THEN RAISE EXCEPTION 'registry_settlement_predecessor_required'; END IF;
END $guard$;

-- Senaste nya prövningen per nätägare, så att samma läge inte prövas i varje körning.
CREATE TABLE gridex_registry_import.owner_rechecks (
 actor_id uuid PRIMARY KEY REFERENCES public.platform_market_actors(id) ON DELETE CASCADE,
 source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[0-9a-f]{64}$'),
 kind text NOT NULL CHECK(kind IN ('certificate','metering_only')),
 basis text NOT NULL,
 reason text CHECK(reason ~ '^[a-z_]{1,100}$'),
 checked_at timestamptz NOT NULL,
 retry_at timestamptz NOT NULL
);
ALTER TABLE gridex_registry_import.owner_rechecks ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_registry_import.owner_rechecks FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_registry_import.owner_rechecks FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO public.platform_table_classification(table_name,kind,rationale,null_company_meaning,classified_by)
 VALUES('gridex_registry_import.owner_rechecks','system','Senaste nya prövningen av de delade nätägare som registerfilen stoppade. Innehåller inga kunduppgifter.',NULL,'migration:20270120680671');

-- Nätägare där hindret i publiceringens kvitto är borta. Bara läsning.
CREATE FUNCTION gridex_registry_import.registry_owner_recheck_v1(p_source text,p_ui_run uuid)
RETURNS TABLE(actor_id uuid,legal text,kind text,basis text,reviews uuid[],issues uuid[])
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 WITH receipt AS MATERIALIZED (
  SELECT k->>'edielId' legal,k->>'reason' reason,l.created_at FROM (
   SELECT metadata,created_at FROM public.audit_logs WHERE company_id IS NULL AND entity_type='platform_actor_import_run' AND entity_id=p_ui_run::text
    AND action='imported_grid_owners_verified' AND metadata->>'sourceSha256'=p_source ORDER BY created_at DESC LIMIT 1) l
  CROSS JOIN LATERAL jsonb_array_elements(l.metadata->'decisions') k WHERE k->>'reason' IN ('certificate','readiness','manual_review')
 ), stopped AS MATERIALIZED (
  SELECT a.id,t.legal,t.reason,b.created_at loaded_at,b.import_run_id,
   EXISTS(SELECT FROM jsonb_array_elements(m.record->'routes') r WHERE r->>'environment'='production' AND r->>'messageFamily'='PRODAT') AS prodat,
   EXISTS(SELECT FROM jsonb_array_elements(m.record->'routes') r WHERE r->>'environment'='production' AND r->>'messageFamily'='UTILTS') AS utilts
  FROM receipt t JOIN public.platform_actor_identifiers i ON i.identifier_type='EdielId' AND i.identifier_value=t.legal AND i.is_verified
  JOIN public.platform_market_actors a ON a.id=i.actor_id
  JOIN gridex_registry_import.market_current c ON c.actor_id=a.id AND c.market='EL' AND c.source_sha256=p_source
  JOIN gridex_registry_import.market_records m ON m.actor_id=c.actor_id AND m.market=c.market AND m.source_sha256=c.source_sha256
  JOIN gridex_registry_import.batches b ON b.source_sha256=p_source
  WHERE a.status='active' AND a.match_status<>'needs_review' AND a.country_code='SE' AND NOT a.not_seen_in_latest_import
   AND m.record->>'edielId'=t.legal AND m.record->'roles'='["grid_owner"]'::jsonb AND t.legal NOT IN ('91100','91109')
   AND NOT gridex_unattributed_intake.own_party_v1(t.legal)
   AND NOT EXISTS(SELECT FROM gridex_registry_import.market_current o WHERE o.actor_id=a.id AND o.market<>'EL')
   -- Publiceringen prövade rollerna. Den bedömningen gäller bara medan de är oförändrade.
   AND NOT EXISTS(SELECT FROM public.platform_actor_roles r WHERE r.actor_id=a.id AND greatest(r.created_at,r.updated_at)>t.created_at)
 ), work AS (
  SELECT s.id,s.legal,'certificate' AS kind,x.fingerprint AS basis,'{}'::uuid[] AS reviews,'{}'::uuid[] AS issues
  FROM stopped s CROSS JOIN LATERAL (
   -- Samma krav på certifikatet som i verifieringen.
   SELECT c.fingerprint_sha256 fingerprint FROM public.platform_actor_certificates c
   WHERE c.actor_id=s.id AND (c.ediel_id=s.legal OR c.ediel_id IS NULL) AND c.environment='production' AND c.purpose='encryption'
    AND c.status IN ('valid','expires_soon') AND nullif(btrim(c.raw_certificate_pem),'') IS NOT NULL AND nullif(btrim(c.fingerprint_sha256),'') IS NOT NULL
    AND (c.valid_from IS NULL OR c.valid_from<=clock_timestamp()) AND c.valid_to>clock_timestamp()
   ORDER BY c.valid_to DESC,c.id LIMIT 1) x
  WHERE s.reason IN ('certificate','readiness') AND s.prodat
   AND NOT EXISTS(SELECT FROM public.grid_owners g WHERE g.company_id IS NULL AND g.platform_market_actor_id=s.id AND g.supplier_switch_ready)
  UNION ALL
  SELECT s.id,s.legal,'metering_only',p_source,coalesce(v.ids,'{}'),coalesce(q.ids,'{}')
  FROM stopped s
  LEFT JOIN LATERAL (SELECT array_agg(v.id ORDER BY v.id) ids FROM public.grid_owner_verification_reviews v
   WHERE (v.platform_market_actor_id=s.id OR v.grid_owner_id IN (SELECT g.id FROM public.grid_owners g WHERE g.company_id IS NULL AND g.platform_market_actor_id=s.id))
    AND v.severity='blocking' AND v.status IN ('open','acknowledged') AND v.created_at<s.loaded_at
    AND v.issue_type IN ('missing_prodat_route','needs_route') AND v.metadata->'verification_reasons'='["missing_prodat_route"]'::jsonb) v ON true
  LEFT JOIN LATERAL (SELECT array_agg(i.id ORDER BY i.id) ids FROM public.platform_actor_import_issues i
   WHERE i.actor_id=s.id AND i.severity='blocking' AND i.status IN ('open','acknowledged') AND i.created_at<s.loaded_at
    AND i.issue_type='manual_route_review') q ON true
  WHERE s.reason='manual_review' AND s.utilts AND NOT s.prodat AND (v.ids IS NOT NULL OR q.ids IS NOT NULL)
   -- Kvittots granskningsskäl säger inte om rad och elnätstillhörighet hann prövas. Kontrollera dem därför här.
   AND NOT EXISTS(SELECT FROM public.actor_registry_import_items i WHERE i.import_run_id=s.import_run_id AND i.matched_actor_id=s.id AND i.review_required)
   AND EXISTS(SELECT FROM public.actor_electricity_scope_classification_v e WHERE e.platform_market_actor_id=s.id
    AND e.is_electricity_grid_owner_scope AND NOT e.is_dummy_or_test_actor AND NOT e.is_gas_actor)
   AND NOT EXISTS(SELECT FROM public.platform_actor_roles r WHERE r.actor_id=s.id AND r.is_active AND r.actor_role NOT IN ('grid_owner','other'))
   AND NOT EXISTS(SELECT FROM public.platform_actor_routes r WHERE r.actor_id=s.id AND r.environment='production' AND r.message_family='PRODAT'
    AND r.status NOT IN ('blocked','inactive') AND NOT gridex_registry_import.retired_el_route_v1(r))
   AND NOT EXISTS(SELECT FROM public.grid_owners g WHERE g.company_id IS NULL AND g.platform_market_actor_id=s.id AND g.utilts_ready_for_metering_flow)
 )
 SELECT w.id,w.legal,w.kind,w.basis,w.reviews,w.issues FROM work w
 WHERE NOT EXISTS(SELECT FROM gridex_registry_import.owner_rechecks k WHERE k.actor_id=w.id AND k.source_sha256=p_source
  AND k.kind=w.kind AND k.basis=w.basis AND k.retry_at>clock_timestamp())
 ORDER BY w.legal
$$;
REVOKE ALL ON FUNCTION gridex_registry_import.registry_owner_recheck_v1(text,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.ediel_recheck_registry_grid_owners_v1(p_person uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='5s' AS $$
DECLARE
 file record; item record; source_actor uuid; outcome jsonb; reason text; stamp timestamptz; n integer:=0;
 switching integer:=0; metering integer:=0; held integer:=0; more boolean:=false; per_call constant integer:=2;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role' THEN
  RAISE EXCEPTION 'ediel_registry_service_required' USING ERRCODE='42501';
 END IF;
 IF p_person IS NOT NULL AND public.canonical_actor_is_platform_admin(p_person) IS NOT TRUE THEN
  RAISE EXCEPTION 'ediel_registry_platform_actor_required' USING ERRCODE='42501';
 END IF;
 SELECT * INTO file FROM gridex_registry_import.governing_registry_file_v1();
 IF file.source_sha256 IS NULL THEN RETURN jsonb_build_object('status','no_file'); END IF;
 -- Utan arbete tas inga lås.
 IF NOT EXISTS(SELECT FROM gridex_registry_import.registry_owner_recheck_v1(file.source_sha256,file.ui_run_id)) THEN
  RETURN jsonb_build_object('status','idle');
 END IF;
 source_actor:=coalesce(p_person,
  CASE WHEN public.canonical_actor_is_platform_admin(file.actor_user_id) THEN file.actor_user_id END,
  gridex_certificate_trust.automatic_reviewer_v1());
 IF source_actor IS NULL OR public.canonical_actor_is_platform_admin(source_actor) IS NOT TRUE THEN
  RETURN jsonb_build_object('status','no_reviewer');
 END IF;

 -- Samma låsordning som vid inläsning och verifiering. Fil och arbete läses om under låsen.
 PERFORM gridex_registry_import.lock_import_graph_v1();
 LOCK TABLE public.platform_market_actors,public.platform_actor_roles,public.platform_actor_routes,
  public.platform_actor_certificates,gridex_registry_import.market_current,gridex_registry_import.route_market_current
  IN SHARE ROW EXCLUSIVE MODE;
 PERFORM pg_advisory_xact_lock(hashtextextended('ediel_registry_atomic_apply_v1',0));
 LOCK TABLE public.grid_owners IN SHARE ROW EXCLUSIVE MODE;
 LOCK TABLE public.grid_owner_verification_reviews,public.platform_actor_import_issues IN SHARE ROW EXCLUSIVE MODE;
 LOCK TABLE gridex_registry_import.batches IN SHARE MODE;
 SELECT * INTO file FROM gridex_registry_import.governing_registry_file_v1();
 IF file.source_sha256 IS NULL THEN RETURN jsonb_build_object('status','no_file'); END IF;

 FOR item IN SELECT * FROM gridex_registry_import.registry_owner_recheck_v1(file.source_sha256,file.ui_run_id) LIMIT per_call+1 LOOP
  n:=n+1;
  IF n>per_call THEN more:=true; EXIT; END IF;
  stamp:=clock_timestamp(); reason:=NULL;
  BEGIN
   -- Granskningarna stängs bara om verifieringen går igenom. Annars återställs allt.
   UPDATE public.grid_owner_verification_reviews v SET status='resolved',resolved_at=stamp,
     metadata=v.metadata||jsonb_build_object('resolved_by_registry',jsonb_build_object('source',file.source_sha256,'reason','utilts_only'))
    WHERE v.id=ANY(item.reviews);
   UPDATE public.platform_actor_import_issues i SET status='resolved',resolved_at=stamp,
     metadata=i.metadata||jsonb_build_object('resolved_by_registry',jsonb_build_object('source',file.source_sha256,'reason','utilts_only'))
    WHERE i.id=ANY(item.issues);
   outcome:=public.ediel_verify_registry_grid_owner_v1(source_actor,item.actor_id);
   IF item.kind='metering_only' AND EXISTS(SELECT FROM public.grid_owners g WHERE g.id=(outcome->>'gridOwnerId')::uuid
     AND (g.supplier_switch_ready OR g.prodat_ready_for_customer_flow OR g.verified_for_customer_flow)) THEN
    RAISE EXCEPTION 'ediel_registry_metering_only_required';
   END IF;
   INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,metadata)
    VALUES(NULL,source_actor,'grid_owners',outcome->>'gridOwnerId',
     CASE item.kind WHEN 'certificate' THEN 'registry_grid_owner_certificate_rechecked' ELSE 'registry_grid_owner_opened_for_metering' END,
     jsonb_build_object('openReviews',item.reviews,'openImportIssues',item.issues),
     jsonb_build_object('supplierSwitch',item.kind='certificate','routeIds',outcome->'routeIds'),
     jsonb_build_object('automatic',p_person IS NULL,'edielId',item.legal,'sourceSha256',file.source_sha256,'basis',item.basis,'changedAt',stamp));
  EXCEPTION WHEN raise_exception THEN
   IF SQLERRM !~ '^ediel_registry_[a-z_]+$' THEN RAISE; END IF;
   reason:=SQLERRM;
  END;
  IF reason IS NOT NULL THEN held:=held+1; ELSIF item.kind='certificate' THEN switching:=switching+1; ELSE metering:=metering+1; END IF;
  INSERT INTO gridex_registry_import.owner_rechecks(actor_id,source_sha256,kind,basis,reason,checked_at,retry_at)
   VALUES(item.actor_id,file.source_sha256,item.kind,item.basis,reason,stamp,stamp+interval '20 hours')
   ON CONFLICT(actor_id) DO UPDATE SET source_sha256=excluded.source_sha256,kind=excluded.kind,basis=excluded.basis,
    reason=excluded.reason,checked_at=excluded.checked_at,retry_at=excluded.retry_at;
 END LOOP;
 RETURN jsonb_build_object('status','done','switching',switching,'metering',metering,'held',held,'more',more);
END $$;
REVOKE ALL ON FUNCTION public.ediel_recheck_registry_grid_owners_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_recheck_registry_grid_owners_v1(uuid) TO service_role;
COMMIT;
