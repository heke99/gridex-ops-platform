-- Nätägarregistret. En felande post ska inte spärra nästa nätägare.
-- En timmes väntetid gäller bara samma kö, aktör och underlag. Varken
-- feltexter eller uppgifter ur filen sparas. Avbrott och systemfel avbryter som tidigare.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;
DO $guard$
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
     WHERE oid='public.ediel_settle_registry_grid_owners_v1(uuid)'::regprocedure)
   NOT IN ('b7bbccd9791c4d17a79946e41ef606ff41317cb49a9c68da20bc669105a65f45',
           'bba2f0369c09acd03bb57a92080403e00c19c7b7412f482772134be4f694cf94') THEN
   RAISE EXCEPTION 'registry_settle_predecessor_changed';
 END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc
     WHERE oid='public.ediel_recheck_registry_grid_owners_v1(uuid)'::regprocedure)
   NOT IN ('41d001b99a3dc90c605b217db825f8b7baa89fe257eeb9b6a099b922eb24add5',
           '3a8295b20e338aa5a31cb7073063bae46e559bce183979bb14b46176fcc55dea') THEN
   RAISE EXCEPTION 'registry_recheck_predecessor_changed';
 END IF;

END $guard$;

CREATE TABLE IF NOT EXISTS gridex_registry_import.owner_queue_failures (
 queue text NOT NULL CHECK (queue IN ('settlement','certificate','metering_only')),
 actor_id uuid NOT NULL REFERENCES public.platform_market_actors(id) ON DELETE CASCADE,
 source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
 basis text NOT NULL, error_state text NOT NULL CHECK (error_state ~ '^[0-9A-Z]{5}$'),
 failed_at timestamptz NOT NULL, retry_at timestamptz NOT NULL,
 PRIMARY KEY (queue,actor_id)
);
ALTER TABLE gridex_registry_import.owner_queue_failures ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_registry_import.owner_queue_failures FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_registry_import.owner_queue_failures FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO public.platform_table_classification(table_name,kind,rationale,null_company_meaning,classified_by)
 VALUES('gridex_registry_import.owner_queue_failures','system','Tid för nytt försök vid fel i nätägarregistret.',NULL,'migration:20270120680682')
 ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.ediel_settle_registry_grid_owners_v1(p_person uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='5s' AS $$
DECLARE
 old_retired integer; old_contacts integer; old_verified integer; old_held integer;
 file record; item record; d record; prior public.grid_owners%ROWTYPE; source_actor uuid;
 reason text; retired integer:=0; contacts integer:=0; verified integer:=0; held integer:=0; moved jsonb; area_ids jsonb; c integer;
 stamp timestamptz; changed boolean; seen text; list jsonb; again timestamptz; waiting uuid[]; waiting_for text; per_call constant integer:=2;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role' THEN
  RAISE EXCEPTION 'ediel_registry_service_required' USING ERRCODE='42501';
 END IF;
 IF p_person IS NOT NULL AND public.canonical_actor_is_platform_admin(p_person) IS NOT TRUE THEN
  RAISE EXCEPTION 'ediel_registry_platform_actor_required' USING ERRCODE='42501';
 END IF;
 SELECT * INTO file FROM gridex_registry_import.governing_registry_file_v1();
 IF file.source_sha256 IS NULL THEN RETURN jsonb_build_object('status','no_file'); END IF;
 -- Samma fil och oförändrade rader sedan den senaste kontrollen: inget att göra.
 seen:=gridex_registry_import.registry_owner_inputs_v1();
 IF EXISTS(SELECT FROM gridex_registry_import.owner_settlement_checks k WHERE k.source_sha256=file.source_sha256 AND k.inputs=seen
   AND k.look_again_at>clock_timestamp()) THEN RETURN jsonb_build_object('status','idle'); END IF;
 -- Samma tidpunkt styr både urval och tid för nästa kontroll.
 stamp:=clock_timestamp();
 SELECT jsonb_agg(to_jsonb(w) ORDER BY w.legal) INTO list FROM gridex_registry_import.registry_owner_work_v1(file.source_sha256) w
 WHERE NOT EXISTS (SELECT FROM gridex_registry_import.owner_queue_failures f WHERE f.queue='settlement'
  AND f.actor_id=w.actor_id AND f.source_sha256=file.source_sha256 AND f.basis=w.owner_id::text AND f.retry_at>stamp);
 IF list IS NULL THEN
  SELECT least(min((g.verification_metadata#>>'{registry_settlement,retryAt}')::timestamptz),stamp+interval '20 hours') INTO again FROM public.grid_owners g
   WHERE g.company_id IS NULL AND g.verification_metadata#>>'{registry_settlement,source}'=file.source_sha256
    AND (g.verification_metadata#>>'{registry_settlement,retryAt}')::timestamptz>stamp;
  -- En tom lista under väntetiden får inte gömma nästa försök i tjugo timmar.
  SELECT least(again,min(f.retry_at)) INTO again FROM gridex_registry_import.owner_queue_failures f
   WHERE f.queue='settlement' AND f.source_sha256=file.source_sha256 AND f.retry_at>stamp;
  INSERT INTO gridex_registry_import.owner_settlement_checks(source_sha256,inputs,checked_at,look_again_at)
   VALUES(file.source_sha256,seen,stamp,again)
   ON CONFLICT(only_one) DO UPDATE SET source_sha256=excluded.source_sha256,inputs=excluded.inputs,checked_at=excluded.checked_at,look_again_at=excluded.look_again_at;
  RETURN jsonb_build_object('status','idle');
 END IF;
 -- Den som publicerade filen står för den. Annars samma person som i den automatiska certifikatkontrollen.
 source_actor:=coalesce(p_person,
  CASE WHEN public.canonical_actor_is_platform_admin(file.actor_user_id) THEN file.actor_user_id END,
  gridex_certificate_trust.automatic_reviewer_v1());
 IF source_actor IS NULL OR public.canonical_actor_is_platform_admin(source_actor) IS NOT TRUE THEN
  RETURN jsonb_build_object('status','no_reviewer');
 END IF;

 -- Samma låsordning som vid inläsning och verifiering.
 PERFORM gridex_registry_import.lock_import_graph_v1();
 LOCK TABLE public.platform_market_actors,public.platform_actor_roles,public.platform_actor_routes,
  public.platform_actor_certificates,gridex_registry_import.market_current,gridex_registry_import.route_market_current
  IN SHARE ROW EXCLUSIVE MODE;
 PERFORM pg_advisory_xact_lock(hashtextextended('ediel_registry_atomic_apply_v1',0));
 LOCK TABLE public.grid_owners IN SHARE ROW EXCLUSIVE MODE;
 LOCK TABLE gridex_registry_import.batches IN SHARE MODE;
 -- Har något ändrats sedan listan räknades görs den om i nästa anrop.
 IF gridex_registry_import.registry_owner_inputs_v1()<>seen
   OR (SELECT f.source_sha256 FROM gridex_registry_import.governing_registry_file_v1() f) IS DISTINCT FROM file.source_sha256 THEN
  RETURN jsonb_build_object('status','done','retired',0,'contacts',0,'verified',0,'held',0,'more',true);
 END IF;

 FOR item IN SELECT w.* FROM jsonb_array_elements(list) WITH ORDINALITY e(x,n)
   CROSS JOIN LATERAL jsonb_to_record(e.x) w(owner_id uuid,actor_id uuid,legal text,duplicates uuid[],new_contact jsonb) WHERE e.n<=per_call ORDER BY e.n LOOP
  stamp:=clock_timestamp(); changed:=false; waiting:='{}'; waiting_for:=NULL;
  -- En återställd deltransaktion återställer inte lokala räknare.
  old_retired:=retired; old_contacts:=contacts; old_verified:=verified; old_held:=held;
  BEGIN
  SELECT * INTO STRICT prior FROM public.grid_owners WHERE id=item.owner_id FOR UPDATE;

  FOR d IN SELECT * FROM public.grid_owners g WHERE g.id=ANY(item.duplicates) AND g.company_id IS NULL ORDER BY g.id FOR UPDATE LOOP
   -- Nyckeln i namnet, organisationsnumret och kopplingen till kartan byts, så att ingen fråga längre räknar
   -- raden som en andra nätägare. Raden och dess tidigare värden finns kvar.
   -- Allt för dubbletten lyckas tillsammans eller inte alls.
   BEGIN
   moved:=gridex_registry_import.move_grid_owner_cases_v1(d.id,item.owner_id);
   -- Kartans nätägare kan bara ha en post. Har registerposten redan en flyttas bara nätområdena dit.
   IF d.platform_grid_owner_id IS NOT NULL THEN
    UPDATE public.grid_owners SET platform_grid_owner_id=NULL WHERE id=d.id;
    IF (SELECT platform_grid_owner_id FROM public.grid_owners WHERE id=item.owner_id) IS NULL
      AND NOT EXISTS(SELECT FROM public.platform_grid_owners p WHERE p.ops_grid_owner_id=item.owner_id) THEN
     UPDATE public.grid_owners SET platform_grid_owner_id=d.platform_grid_owner_id WHERE id=item.owner_id;
     UPDATE public.platform_grid_owners p SET ops_grid_owner_id=item.owner_id,updated_at=stamp
      WHERE p.id=d.platform_grid_owner_id AND p.ops_grid_owner_id IS NOT DISTINCT FROM d.id;
     GET DIAGNOSTICS c=ROW_COUNT;
     IF c>0 THEN moved:=moved||jsonb_build_object('platform_grid_owners.ops_grid_owner_id',jsonb_build_object('gemensam',jsonb_build_array(d.platform_grid_owner_id))); END IF;
    ELSE
     WITH areas AS (UPDATE public.platform_grid_areas x SET grid_owner_id=p.id,updated_at=stamp
      FROM public.platform_grid_owners p WHERE p.ops_grid_owner_id=item.owner_id AND x.grid_owner_id=d.platform_grid_owner_id RETURNING x.id)
      SELECT jsonb_agg(m.id ORDER BY m.id) INTO area_ids FROM areas m;
     IF area_ids IS NOT NULL THEN moved:=moved||jsonb_build_object('platform_grid_areas.grid_owner_id',jsonb_build_object('gemensam',area_ids)); END IF;
    END IF;
   END IF;
   UPDATE public.grid_owners g SET name=btrim(d.name,E' \t\r\n')||' (ersatt av '||item.legal||')',org_number=NULL,organization_number=NULL,
     is_active=false,lifecycle_status='deprecated',manual_review_required=true,
     manual_review_reason='Ersatt av registrets post '||item.legal||'.',updated_by=source_actor,updated_at=stamp,
     verification_metadata=g.verification_metadata||jsonb_build_object('replaced_by_registry',jsonb_build_object(
      'gridOwnerId',item.owner_id,'edielId',item.legal,'source',file.source_sha256,'at',stamp,'name',d.name,
      'orgNumber',d.org_number,'organizationNumber',d.organization_number,'mapOwnerId',d.platform_grid_owner_id,
      'reviewReason',d.manual_review_reason))
    WHERE g.id=d.id;
   UPDATE public.grid_owner_verification_reviews v SET status='resolved',resolved_at=stamp
    WHERE v.grid_owner_id=d.id AND v.status IN ('open','acknowledged');
   INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,metadata)
    VALUES(NULL,source_actor,'grid_owners',d.id::text,'registry_duplicate_grid_owner_retired',
     jsonb_build_object('name',d.name,'isActive',d.is_active,'orgNumber',d.org_number,'organizationNumber',d.organization_number,'mapOwnerId',d.platform_grid_owner_id),
     jsonb_build_object('replacedBy',item.owner_id,'edielId',item.legal),
     jsonb_build_object('automatic',p_person IS NULL,'sourceSha256',file.source_sha256,'moved',moved));
   retired:=retired+1; changed:=true;
   EXCEPTION WHEN OTHERS THEN
    -- Avbrott och fel i själva koden ska synas. Resten betyder att något öppet inte fick flyttas.
    IF SQLSTATE LIKE '40%' OR SQLSTATE LIKE '53%' OR SQLSTATE LIKE '57%' OR SQLSTATE LIKE 'XX%' OR (SQLSTATE LIKE '42%' AND SQLSTATE<>'42501') THEN RAISE; END IF;
    waiting:=waiting||d.id; waiting_for:=CASE WHEN SQLERRM ~ '^[a-z0-9_:]{1,120}$' THEN SQLERRM ELSE 'sqlstate:'||SQLSTATE END;
   END;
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
   WHEN cardinality(waiting)>0 THEN 'open_case'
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
     'waiting',CASE WHEN cardinality(waiting)>0 THEN to_jsonb(waiting) END,'waitingFor',waiting_for,
     'retryAt',CASE WHEN reason='open_case' THEN stamp+interval '1 hour' WHEN reason IS NOT NULL THEN stamp+interval '20 hours' END)))
   WHERE g.id=item.owner_id;
   DELETE FROM gridex_registry_import.owner_queue_failures f WHERE f.actor_id=item.actor_id AND f.queue='settlement';
  EXCEPTION WHEN OTHERS THEN
   -- Avbrott, låsordning, kodfel och saknad behörighet hör inte till en enskild nätägare.
   IF left(SQLSTATE,2) IN ('08','28','40','42','53','54','57','58','XX') THEN RAISE; END IF;
   INSERT INTO gridex_registry_import.owner_queue_failures(queue,actor_id,source_sha256,basis,error_state,failed_at,retry_at)
    VALUES('settlement',item.actor_id,file.source_sha256,item.owner_id::text,SQLSTATE,stamp,stamp+interval '1 hour')
    ON CONFLICT(queue,actor_id) DO UPDATE SET source_sha256=excluded.source_sha256,basis=excluded.basis,
     error_state=excluded.error_state,failed_at=excluded.failed_at,retry_at=excluded.retry_at;
   retired:=old_retired; contacts:=old_contacts; verified:=old_verified; held:=old_held+1;
  END;
 END LOOP;
 RETURN jsonb_build_object('status','done','retired',retired,'contacts',contacts,'verified',verified,'held',held,
  'more',jsonb_array_length(list)>per_call);
END $$;
REVOKE ALL ON FUNCTION public.ediel_settle_registry_grid_owners_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_settle_registry_grid_owners_v1(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.ediel_recheck_registry_grid_owners_v1(p_person uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='5s' AS $$
DECLARE
 ready public.grid_owners%ROWTYPE;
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
 IF NOT EXISTS(SELECT FROM gridex_registry_import.registry_owner_recheck_v1(file.source_sha256,file.ui_run_id) w
   WHERE NOT EXISTS (SELECT FROM gridex_registry_import.owner_queue_failures f WHERE f.queue=w.kind
    AND f.actor_id=w.actor_id AND f.source_sha256=file.source_sha256 AND f.basis=w.basis AND f.retry_at>clock_timestamp())) THEN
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

 FOR item IN SELECT * FROM gridex_registry_import.registry_owner_recheck_v1(file.source_sha256,file.ui_run_id) w
   WHERE NOT EXISTS (SELECT FROM gridex_registry_import.owner_queue_failures f WHERE f.queue=w.kind
    AND f.actor_id=w.actor_id AND f.source_sha256=file.source_sha256 AND f.basis=w.basis AND f.retry_at>clock_timestamp()) LIMIT per_call+1 LOOP
  n:=n+1;
  IF n>per_call THEN more:=true; EXIT; END IF;
  stamp:=clock_timestamp(); reason:=NULL;
  BEGIN
  BEGIN
   -- Granskningarna stängs bara om verifieringen går igenom. Annars återställs allt.
   UPDATE public.grid_owner_verification_reviews v SET status='resolved',resolved_at=stamp,
     metadata=v.metadata||jsonb_build_object('resolved_by_registry',jsonb_build_object('source',file.source_sha256,'reason','utilts_only'))
    WHERE v.id=ANY(item.reviews);
   UPDATE public.platform_actor_import_issues i SET status='resolved',resolved_at=stamp,
     metadata=i.metadata||jsonb_build_object('resolved_by_registry',jsonb_build_object('source',file.source_sha256,'reason','utilts_only'))
    WHERE i.id=ANY(item.issues);
   outcome:=public.ediel_verify_registry_grid_owner_v1(source_actor,item.actor_id);
   -- Ett certifikat betyder inte att leverantörsbyte öppnades.
   SELECT * INTO STRICT ready FROM public.grid_owners g WHERE g.id=(outcome->>'gridOwnerId')::uuid
     AND g.company_id IS NULL AND g.environment='production' AND g.platform_market_actor_id=item.actor_id AND g.ediel_id=item.legal;
   IF ready.supplier_switch_ready IS NOT TRUE AND ready.utilts_ready_for_metering_flow IS NOT TRUE THEN
    RAISE EXCEPTION 'ediel_registry_grid_owner_not_ready';
   END IF;
   IF item.kind='metering_only' AND (ready.supplier_switch_ready OR ready.prodat_ready_for_customer_flow OR ready.verified_for_customer_flow) THEN
    RAISE EXCEPTION 'ediel_registry_metering_only_required';
   END IF;
   INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values,metadata)
    VALUES(NULL,source_actor,'grid_owners',outcome->>'gridOwnerId',
     CASE item.kind WHEN 'certificate' THEN 'registry_grid_owner_certificate_rechecked' ELSE 'registry_grid_owner_opened_for_metering' END,
     jsonb_build_object('openReviews',item.reviews,'openImportIssues',item.issues),
     jsonb_build_object('supplierSwitch',ready.supplier_switch_ready IS TRUE,'routeIds',outcome->'routeIds'),
     jsonb_build_object('automatic',p_person IS NULL,'edielId',item.legal,'sourceSha256',file.source_sha256,'basis',item.basis,'changedAt',stamp));
  EXCEPTION WHEN raise_exception THEN
   IF SQLERRM !~ '^ediel_registry_[a-z_]+$' THEN RAISE; END IF;
   reason:=SQLERRM;
  END;
  INSERT INTO gridex_registry_import.owner_rechecks(actor_id,source_sha256,kind,basis,reason,checked_at,retry_at)
   VALUES(item.actor_id,file.source_sha256,item.kind,item.basis,reason,stamp,stamp+interval '20 hours')
   ON CONFLICT(actor_id) DO UPDATE SET source_sha256=excluded.source_sha256,kind=excluded.kind,basis=excluded.basis,
    reason=excluded.reason,checked_at=excluded.checked_at,retry_at=excluded.retry_at;
   DELETE FROM gridex_registry_import.owner_queue_failures f WHERE f.actor_id=item.actor_id AND f.queue=item.kind;
  EXCEPTION WHEN OTHERS THEN
   -- Avbrott, låsordning, kodfel och saknad behörighet hör inte till en enskild nätägare.
   IF left(SQLSTATE,2) IN ('08','28','40','42','53','54','57','58','XX') THEN RAISE; END IF;
   INSERT INTO gridex_registry_import.owner_queue_failures(queue,actor_id,source_sha256,basis,error_state,failed_at,retry_at)
    VALUES(item.kind,item.actor_id,file.source_sha256,item.basis,SQLSTATE,stamp,stamp+interval '1 hour')
    ON CONFLICT(queue,actor_id) DO UPDATE SET source_sha256=excluded.source_sha256,basis=excluded.basis,
     error_state=excluded.error_state,failed_at=excluded.failed_at,retry_at=excluded.retry_at;
   reason:='database_error';
  END;
  IF reason IS NOT NULL THEN held:=held+1;
  ELSIF ready.supplier_switch_ready IS TRUE THEN switching:=switching+1;
  ELSE metering:=metering+1; END IF;
 END LOOP;
 RETURN jsonb_build_object('status','done','switching',switching,'metering',metering,'held',held,'more',more);
END $$;
REVOKE ALL ON FUNCTION public.ediel_recheck_registry_grid_owners_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_recheck_registry_grid_owners_v1(uuid) TO service_role;
COMMIT;
