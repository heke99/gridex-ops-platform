-- Den senast inlästa och publicerade registerfilen gäller för de delade nätägarposterna.
-- 1. En delad dubblett utan Ediel-id pensioneras när den entydigt är samma nätägare som en registerpost.
-- 2. En avvikande kontaktuppgift ersätts av filens uppgift. Gammalt och nytt värde, källa och tid sparas.
-- 3. Därefter körs den vanliga verifieringen. Certifikatkontroll, sändgodkännande och bolagens egna rader är orörda.
-- Installationen ändrar inga uppgifter. Servern kör funktionen var femte minut och direkt efter en publicering.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;
DO $guard$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='public.ediel_verify_registry_grid_owner_v1(uuid,uuid)'::regprocedure)
   IS DISTINCT FROM 'e8ed85f3da032e4d1d91848a6569a6d2' THEN RAISE EXCEPTION 'grid_owner_verification_predecessor_required'; END IF;
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='public.gridex_grid_owner_name_key(text)'::regprocedure)
   IS DISTINCT FROM '5f153f65d46dad9aa6b61d21ad558cae' THEN RAISE EXCEPTION 'grid_owner_name_key_predecessor_required'; END IF;
END $guard$;

-- Den fil som gäller. En äldre fil ger aldrig något svar här, även om den lästs in på nytt.
CREATE OR REPLACE FUNCTION gridex_registry_import.governing_registry_file_v1()
RETURNS TABLE(source_sha256 text,actor_user_id uuid,ui_run_id uuid) LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 WITH published AS (
  SELECT d.source_sha256 FROM gridex_registry_import.electricity_sources s
  JOIN gridex_registry_import.publication_plans p ON p.id=s.plan_id
  JOIN gridex_registry_import.xml_file_decisions d ON d.id=p.decision_id
  ORDER BY s.file_time DESC LIMIT 1
 )
 SELECT b.source_sha256,b.actor_user_id,b.ui_run_id FROM gridex_registry_import.batches b
 WHERE b.source_kind='companies_xml' AND b.created_at<=clock_timestamp() AND b.result->>'errors'='0'
  AND NOT EXISTS(SELECT FROM gridex_registry_import.batches n WHERE n.source_kind='companies_xml'
   AND n.source_sha256<>b.source_sha256 AND n.created_at>=b.created_at)
  AND NOT EXISTS(SELECT FROM published p WHERE p.source_sha256<>b.source_sha256)
$$;
REVOKE ALL ON FUNCTION gridex_registry_import.governing_registry_file_v1() FROM PUBLIC,anon,authenticated,service_role;

-- Delade registerposter som har något att göra enligt filen. Bara läsning.
CREATE OR REPLACE FUNCTION gridex_registry_import.registry_owner_work_v1(p_source text)
RETURNS TABLE(owner_id uuid,actor_id uuid,legal text,org text,duplicates uuid[],new_contact jsonb,verify boolean)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 WITH declared AS MATERIALIZED (
  -- Hela filen räknas, även rader som inte kunde läsas in. Två möjliga nätägare är aldrig entydigt.
  SELECT x->>'edielId' legal,translate(x->>'orgNumber',' -','') org,public.gridex_grid_owner_name_key(x->>'name') name_key
  FROM gridex_registry_import.normalized_batches n CROSS JOIN LATERAL jsonb_array_elements(n.records) x
  WHERE n.source_sha256=p_source AND x->>'market'='EL' AND x->'roles' ? 'grid_owner'
 ), shared AS MATERIALIZED (
  SELECT g.id,nullif(btrim(g.ediel_id),'') legal,public.gridex_grid_owner_name_key(g.name) name_key,
   ARRAY(SELECT DISTINCT translate(n,' -','') FROM unnest(ARRAY[g.org_number,g.organization_number]) n WHERE nullif(btrim(n),'') IS NOT NULL) orgs,
   g.platform_market_actor_id,g.platform_grid_owner_id,
   g.is_active AND g.lifecycle_status='active' AND NOT g.excluded_from_electricity_scope
    AND g.actor_registry_status NOT IN ('blocked','excluded_from_electricity_scope') AS open,
   g.verified_for_customer_flow OR g.supplier_switch_ready OR g.prodat_ready_for_customer_flow OR g.utilts_ready_for_metering_flow
    OR g.actor_registry_status='verified' OR g.verification_status='verified' OR g.verified_at IS NOT NULL OR g.source_verified_at IS NOT NULL AS own_verification
  FROM public.grid_owners g WHERE g.company_id IS NULL AND g.environment='production'
 ), targets AS MATERIALIZED (
  SELECT g.id,a.id actor_id,m.record->>'edielId' legal,translate(a.org_number,' -','') org,public.gridex_grid_owner_name_key(a.name) name_key
  FROM gridex_registry_import.market_current c
  JOIN gridex_registry_import.market_records m ON m.actor_id=c.actor_id AND m.market=c.market AND m.source_sha256=c.source_sha256
  JOIN public.platform_market_actors a ON a.id=c.actor_id
  JOIN shared g ON g.legal=m.record->>'edielId'
  WHERE c.market='EL' AND c.source_sha256=p_source AND m.record->>'countryCode'='SE' AND m.record->'roles' ? 'grid_owner'
   AND m.record->>'edielId' ~ '^[0-9]{5}$' AND m.record->>'edielId' NOT IN ('91100','91109')
   AND a.status='active' AND a.match_status<>'needs_review' AND a.country_code='SE' AND NOT a.not_seen_in_latest_import
   AND translate(a.org_number,' -','') ~ '^[0-9]{10}$' AND translate(m.record->>'orgNumber',' -','')=translate(a.org_number,' -','')
   AND g.open AND (g.platform_market_actor_id IS NULL OR g.platform_market_actor_id=a.id)
   AND g.orgs <@ ARRAY[translate(a.org_number,' -','')]
   AND (SELECT count(*) FROM shared x WHERE x.legal=g.legal)=1
   AND (SELECT count(*) FROM declared d WHERE d.legal=g.legal)=1
   AND EXISTS(SELECT FROM public.platform_actor_identifiers i WHERE i.actor_id=a.id AND i.identifier_type='EdielId'
     AND i.identifier_value=g.legal AND i.is_verified)
 ), pairs AS (
  SELECT t.id,d.id duplicate_id FROM targets t JOIN shared d ON d.id<>t.id
  LEFT JOIN public.platform_grid_owners p ON p.id=d.platform_grid_owner_id
  WHERE d.legal IS NULL AND d.platform_market_actor_id IS NULL AND d.open AND NOT d.own_verification AND d.orgs <@ ARRAY[t.org]
   AND (d.name_key=t.name_key OR t.org=ANY(d.orgs)) AND nullif(d.name_key,'') IS NOT NULL
   AND (nullif(btrim(p.ediel_id),'') IS NULL OR btrim(p.ediel_id)=t.legal)
   AND (nullif(btrim(p.org_number),'') IS NULL OR translate(p.org_number,' -','')=t.org)
   AND (SELECT count(*) FROM declared x WHERE x.name_key=d.name_key OR x.org=ANY(d.orgs))=1
   AND EXISTS(SELECT FROM declared x WHERE x.legal=t.legal AND (x.name_key=d.name_key OR x.org=ANY(d.orgs)))
   AND NOT EXISTS(SELECT FROM shared x WHERE x.legal IS NOT NULL AND x.id<>t.id AND (x.name_key=d.name_key OR x.orgs && d.orgs))
 ), routes AS (
  -- Filens egen väg, oförändrad sedan inläsningen. Flera vägar eller en ogiltig adress ger ingen uppgift.
  SELECT t.id,r.message_family,count(*) n,min(r.communication_address) address,min(nullif(btrim(r.subaddress),'')) sub
  FROM targets t JOIN public.platform_actor_routes r ON r.actor_id=t.actor_id AND r.environment='production' AND r.registry_market='EL'
   AND r.message_family IN ('PRODAT','UTILTS') AND r.status NOT IN ('blocked','inactive')
  JOIN gridex_registry_import.route_market_current c ON c.route_id=r.id AND c.source_sha256=p_source
  JOIN gridex_registry_import.route_market_sources z ON z.route_id=r.id AND z.source_sha256=c.source_sha256 AND z.actor_id=t.actor_id
   AND z.market='EL' AND z.wire_tuple=gridex_registry_import.route_tuple_v1(r)
  WHERE r.party_id=t.legal AND r.interchange_party_id=t.legal AND lower(r.communication_type)='smtp'
   AND r.communication_address ~ '^[^[:space:]@<>;,]+@[^[:space:]@<>;,]+\.[^[:space:]@<>;,]+$'
   AND NOT r.metadata @> '{"sourceTargetConflict":true}'
  GROUP BY t.id,r.message_family
 ), contacts AS (
  -- Adress och underadress hör ihop. Saknar filen vägen behålls det sparade värdet och posten stoppas som förut.
  SELECT g.id,jsonb_strip_nulls(jsonb_build_object(
   'prodat',CASE WHEN p.n=1 AND (lower(nullif(btrim(g.communication_email),''))<>lower(p.address)
      OR (nullif(btrim(g.default_prodat_subaddress),'') IS NOT NULL AND btrim(g.default_prodat_subaddress) IS DISTINCT FROM p.sub))
     THEN jsonb_build_object('address',p.address,'subaddress',coalesce(p.sub,'')) END,
   'utilts',CASE WHEN u.n=1 AND nullif(btrim(g.default_utilts_subaddress),'') IS NOT NULL AND btrim(g.default_utilts_subaddress) IS DISTINCT FROM u.sub
     THEN jsonb_build_object('subaddress',coalesce(u.sub,'')) END)) AS item
  FROM public.grid_owners g JOIN targets t ON t.id=g.id
  LEFT JOIN routes p ON p.id=t.id AND p.message_family='PRODAT' LEFT JOIN routes u ON u.id=t.id AND u.message_family='UTILTS'
 ), work AS (
  SELECT t.*,ARRAY(SELECT p.duplicate_id FROM pairs p WHERE p.id=t.id ORDER BY 1) AS duplicates,nullif(k.item,'{}') AS new_contact,
   -- Ett tidigare försök för samma fil prövas igen efter ett dygn, till exempel när certifikatet har kommit.
   -- När en människa har spärrat posten prövas den inte om.
   g.verification_metadata->'registry_settlement'->>'source'=p_source
    AND nullif(g.verification_metadata->'registry_settlement'->>'retryAt','')::timestamptz<=clock_timestamp() AS retry
  FROM targets t JOIN public.grid_owners g ON g.id=t.id JOIN contacts k ON k.id=t.id
 )
 SELECT w.id,w.actor_id,w.legal,w.org,w.duplicates,w.new_contact,coalesce(w.retry,false)
 FROM work w WHERE cardinality(w.duplicates)>0 OR w.new_contact IS NOT NULL OR w.retry
 ORDER BY w.legal
$$;
REVOKE ALL ON FUNCTION gridex_registry_import.registry_owner_work_v1(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.ediel_settle_registry_grid_owners_v1(p_person uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='5s' AS $$
DECLARE
 file record; item record; d record; prior public.grid_owners%ROWTYPE; source_actor uuid;
 reason text; retired integer:=0; contacts integer:=0; verified integer:=0; held integer:=0; n integer:=0; moved jsonb; c integer;
 stamp timestamptz; changed boolean; per_call constant integer:=10;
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
 IF NOT EXISTS(SELECT FROM gridex_registry_import.registry_owner_work_v1(file.source_sha256)) THEN
  RETURN jsonb_build_object('status','idle');
 END IF;

 -- Samma låsordning som vid inläsning och verifiering. Filen läses om under låsen.
 PERFORM gridex_registry_import.lock_import_graph_v1();
 LOCK TABLE public.platform_market_actors,public.platform_actor_roles,public.platform_actor_routes,
  public.platform_actor_certificates,gridex_registry_import.market_current,gridex_registry_import.route_market_current
  IN SHARE ROW EXCLUSIVE MODE;
 PERFORM pg_advisory_xact_lock(hashtextextended('ediel_registry_atomic_apply_v1',0));
 LOCK TABLE public.grid_owners IN SHARE ROW EXCLUSIVE MODE;
 LOCK TABLE gridex_registry_import.batches IN SHARE MODE;
 SELECT * INTO file FROM gridex_registry_import.governing_registry_file_v1();
 IF file.source_sha256 IS NULL THEN RETURN jsonb_build_object('status','no_file'); END IF;
 -- Den som publicerade filen står för den. Annars samma person som i den automatiska certifikatkontrollen.
 source_actor:=coalesce(p_person,
  CASE WHEN public.canonical_actor_is_platform_admin(file.actor_user_id) THEN file.actor_user_id END,
  gridex_certificate_trust.automatic_reviewer_v1());
 IF source_actor IS NULL OR public.canonical_actor_is_platform_admin(source_actor) IS NOT TRUE THEN
  RETURN jsonb_build_object('status','no_reviewer');
 END IF;

 FOR item IN SELECT * FROM gridex_registry_import.registry_owner_work_v1(file.source_sha256) LIMIT per_call LOOP
  n:=n+1; stamp:=clock_timestamp(); changed:=false;
  SELECT * INTO STRICT prior FROM public.grid_owners WHERE id=item.owner_id FOR UPDATE;

  FOR d IN SELECT * FROM public.grid_owners g WHERE g.id=ANY(item.duplicates) AND g.company_id IS NULL ORDER BY g.id FOR UPDATE LOOP
   -- Nyckeln i namnet, organisationsnumret och kopplingen till kartan byts, så att ingen fråga längre räknar
   -- raden som en andra nätägare. Raden och dess tidigare värden finns kvar.
   moved:='{}';
   UPDATE public.grid_area_mappings x SET grid_owner_id=item.owner_id,updated_at=stamp WHERE x.grid_owner_id=d.id;
   GET DIAGNOSTICS c=ROW_COUNT; moved:=moved||jsonb_build_object('gridAreaMappings',c);
   UPDATE public.customer_sites x SET grid_owner_id=item.owner_id WHERE x.grid_owner_id=d.id;
   GET DIAGNOSTICS c=ROW_COUNT; moved:=moved||jsonb_build_object('customerSites',c);
   UPDATE public.customer_sites x SET selected_grid_owner_id=item.owner_id WHERE x.selected_grid_owner_id=d.id;
   GET DIAGNOSTICS c=ROW_COUNT; moved:=moved||jsonb_build_object('selectedCustomerSites',c);
   UPDATE public.metering_points x SET grid_owner_id=item.owner_id WHERE x.grid_owner_id=d.id;
   GET DIAGNOSTICS c=ROW_COUNT; moved:=moved||jsonb_build_object('meteringPoints',c);
   -- Kartans nätägare kan bara ha en post. Har registerposten redan en flyttas bara nätområdena dit.
   c:=0;
   IF d.platform_grid_owner_id IS NOT NULL THEN
    UPDATE public.grid_owners SET platform_grid_owner_id=NULL WHERE id=d.id;
    IF (SELECT platform_grid_owner_id FROM public.grid_owners WHERE id=item.owner_id) IS NULL
      AND NOT EXISTS(SELECT FROM public.platform_grid_owners p WHERE p.ops_grid_owner_id=item.owner_id) THEN
     UPDATE public.grid_owners SET platform_grid_owner_id=d.platform_grid_owner_id WHERE id=item.owner_id;
     UPDATE public.platform_grid_owners p SET ops_grid_owner_id=item.owner_id,updated_at=stamp
      WHERE p.id=d.platform_grid_owner_id AND p.ops_grid_owner_id IS NOT DISTINCT FROM d.id;
     GET DIAGNOSTICS c=ROW_COUNT; moved:=moved||jsonb_build_object('mapOwner',c);
    ELSE
     UPDATE public.platform_grid_areas x SET grid_owner_id=p.id,updated_at=stamp
      FROM public.platform_grid_owners p WHERE p.ops_grid_owner_id=item.owner_id AND x.grid_owner_id=d.platform_grid_owner_id;
     GET DIAGNOSTICS c=ROW_COUNT; moved:=moved||jsonb_build_object('gridAreas',c);
    END IF;
   END IF;
   UPDATE public.grid_owners g SET name=btrim(d.name,E' \t\r\n')||' (ersatt av '||item.legal||')',org_number=NULL,organization_number=NULL,
     is_active=false,lifecycle_status='deprecated',manual_review_required=true,
     manual_review_reason='Ersatt av registrets post '||item.legal||'.',updated_by=source_actor,updated_at=stamp,
     verification_metadata=g.verification_metadata||jsonb_build_object('replaced_by_registry',jsonb_build_object(
      'gridOwnerId',item.owner_id,'edielId',item.legal,'source',file.source_sha256,'at',stamp,'name',d.name,
      'orgNumber',d.org_number,'organizationNumber',d.organization_number,'mapOwnerId',d.platform_grid_owner_id,
      'reviewReason',d.manual_review_reason,'moved',moved))
    WHERE g.id=d.id;
   UPDATE public.grid_owner_verification_reviews v SET status='resolved',resolved_at=stamp
    WHERE v.grid_owner_id=d.id AND v.status IN ('open','acknowledged');
   INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,metadata)
    VALUES(NULL,source_actor,'grid_owners',d.id::text,'registry_duplicate_grid_owner_retired',
     jsonb_build_object('name',d.name,'isActive',d.is_active),
     jsonb_build_object('replacedBy',item.owner_id,'edielId',item.legal),
     jsonb_build_object('automatic',p_person IS NULL,'sourceSha256',file.source_sha256,'moved',moved));
   retired:=retired+1; changed:=true;
  END LOOP;

  IF item.new_contact IS NOT NULL THEN
   UPDATE public.grid_owners g SET
     communication_email=CASE WHEN item.new_contact ? 'prodat' THEN item.new_contact#>>'{prodat,address}' ELSE g.communication_email END,
     default_prodat_subaddress=CASE WHEN item.new_contact ? 'prodat' THEN nullif(item.new_contact#>>'{prodat,subaddress}','') ELSE g.default_prodat_subaddress END,
     default_utilts_subaddress=CASE WHEN item.new_contact ? 'utilts' THEN nullif(item.new_contact#>>'{utilts,subaddress}','') ELSE g.default_utilts_subaddress END,
     updated_by=source_actor,updated_at=stamp
    WHERE g.id=item.owner_id AND g.company_id IS NULL;
   INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,metadata)
    SELECT NULL,source_actor,'grid_owners',g.id::text,'registry_grid_owner_contact_replaced',
     jsonb_build_object('communicationEmail',prior.communication_email,'prodatSubaddress',prior.default_prodat_subaddress,'utiltsSubaddress',prior.default_utilts_subaddress),
     jsonb_build_object('communicationEmail',g.communication_email,'prodatSubaddress',g.default_prodat_subaddress,'utiltsSubaddress',g.default_utilts_subaddress),
     jsonb_build_object('automatic',p_person IS NULL,'edielId',item.legal,'sourceSha256',file.source_sha256,'changedAt',stamp)
    FROM public.grid_owners g WHERE g.id=item.owner_id;
   contacts:=contacts+1; changed:=true;
  END IF;

  -- Samma hinder som i den gemensamma bekräftelsen av importen. Resten prövas av den vanliga verifieringen.
  reason:=CASE
   WHEN gridex_unattributed_intake.own_party_v1(item.legal) THEN 'own_actor'
   -- Äldre roller prövades av publiceringen mot filen. Kvittot gäller bara samma fil och så länge rollerna är oförändrade.
   WHEN (EXISTS(SELECT FROM public.platform_actor_roles t WHERE t.actor_id=item.actor_id AND t.is_active AND t.actor_role<>'grid_owner')
      AND NOT EXISTS(SELECT FROM public.audit_logs l CROSS JOIN LATERAL jsonb_array_elements(l.metadata->'decisions') k
       WHERE l.company_id IS NULL AND l.entity_type='platform_actor_import_run' AND l.entity_id=file.ui_run_id::text
        AND l.action='imported_grid_owners_verified' AND l.metadata->>'sourceSha256'=file.source_sha256 AND k->>'edielId'=item.legal
        AND coalesce(k->>'reason','verified') IN ('verified','ambiguous','contact','certificate','readiness')
        AND NOT EXISTS(SELECT FROM public.platform_actor_roles t WHERE t.actor_id=item.actor_id
         AND greatest(t.created_at,t.updated_at)>l.created_at)))
     OR EXISTS(SELECT FROM gridex_registry_import.market_current m WHERE m.actor_id=item.actor_id AND m.market<>'EL') THEN 'multiple_roles'
   WHEN NOT EXISTS(SELECT FROM public.actor_electricity_scope_classification_v s WHERE s.platform_market_actor_id=item.actor_id
     AND s.is_electricity_grid_owner_scope AND NOT s.is_dummy_or_test_actor AND NOT s.is_gas_actor) THEN 'scope' END;
  IF reason IS NULL THEN
   BEGIN
    PERFORM public.ediel_verify_registry_grid_owner_v1(source_actor,item.actor_id);
   EXCEPTION WHEN raise_exception THEN
    -- Verifieringen är återställd. Dubbletten och kontaktuppgiften är ändå rättade.
    IF SQLERRM !~ '^ediel_registry_[a-z_]+$' THEN RAISE; END IF;
    reason:=SQLERRM;
   END;
  END IF;
  IF reason IS NULL THEN verified:=verified+1;
  ELSE
   held:=held+1;
   -- En ändrad adress får inte behålla ett tidigare klartecken. Den vanliga omräkningen avgör.
   IF changed THEN PERFORM gridex_registry_import.refresh_grid_owners_v1(item.actor_id); END IF;
  END IF;
  UPDATE public.grid_owners g SET verification_metadata=g.verification_metadata||jsonb_build_object('registry_settlement',
    jsonb_strip_nulls(jsonb_build_object('source',file.source_sha256,'at',stamp,'reason',reason,
     'retryAt',CASE WHEN reason IS NOT NULL THEN stamp+interval '20 hours' END)))
   WHERE g.id=item.owner_id;
 END LOOP;
 RETURN jsonb_build_object('status','done','retired',retired,'contacts',contacts,'verified',verified,'held',held,
  'more',EXISTS(SELECT FROM gridex_registry_import.registry_owner_work_v1(file.source_sha256)));
END $$;
REVOKE ALL ON FUNCTION public.ediel_settle_registry_grid_owners_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_settle_registry_grid_owners_v1(uuid) TO service_role;
COMMIT;
