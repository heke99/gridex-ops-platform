-- Den senast inlästa och publicerade registerfilen gäller för de delade nätägarposterna.
-- 1. En delad dubblett utan Ediel-id pensioneras när den entydigt är samma nätägare som en registerpost.
-- 2. En avvikande kontaktuppgift ersätts av filens uppgift. Gammalt och nytt värde, källa och tid sparas.
-- 3. Öppna ärenden flyttas med anläggningen och mätpunkten. Kan något öppet inte flyttas väntar dubbletten.
-- 4. Därefter körs den vanliga verifieringen. Certifikatkontroll, sändgodkännande och bolagens egna rader är orörda.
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

-- Den fil som gäller: den senast publicerade, och bara när den också är den senast inlästa.
-- Utan publicering finns ingen fil som gäller och inget ändras.
CREATE OR REPLACE FUNCTION gridex_registry_import.governing_registry_file_v1()
RETURNS TABLE(source_sha256 text,actor_user_id uuid,ui_run_id uuid) LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT b.source_sha256,b.actor_user_id,b.ui_run_id FROM (
  SELECT d.source_sha256 FROM gridex_registry_import.electricity_sources s
  JOIN gridex_registry_import.publication_plans p ON p.id=s.plan_id
  JOIN gridex_registry_import.xml_file_decisions d ON d.id=p.decision_id
  ORDER BY s.file_time DESC LIMIT 1
 ) published JOIN gridex_registry_import.batches b ON b.source_sha256=published.source_sha256
 WHERE b.source_kind='companies_xml' AND b.created_at<=clock_timestamp() AND b.result->>'errors'='0'
  AND NOT EXISTS(SELECT FROM gridex_registry_import.batches n WHERE n.source_kind='companies_xml'
   AND n.source_sha256<>b.source_sha256 AND n.created_at>=b.created_at)
$$;
REVOKE ALL ON FUNCTION gridex_registry_import.governing_registry_file_v1() FROM PUBLIC,anon,authenticated,service_role;

-- Minne av den senaste kontrollen som inte hittade något att göra. En enda rad.
CREATE TABLE gridex_registry_import.owner_settlement_checks (
 only_one boolean PRIMARY KEY DEFAULT true CHECK(only_one),
 source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[0-9a-f]{64}$'),
 inputs text NOT NULL,
 checked_at timestamptz NOT NULL,
 look_again_at timestamptz NOT NULL
);
ALTER TABLE gridex_registry_import.owner_settlement_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_registry_import.owner_settlement_checks FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_registry_import.owner_settlement_checks FROM PUBLIC,anon,authenticated,service_role;
INSERT INTO public.platform_table_classification(table_name,kind,rationale,null_company_meaning,classified_by)
 VALUES('gridex_registry_import.owner_settlement_checks','system','Minne av den senaste kontrollen av de delade nätägarna mot registerfilen. Innehåller inga kunduppgifter.',NULL,'migration:20270120680670');

-- Ändras så snart en rad som listan nedan läser har lagts till, ändrats eller tagits bort.
CREATE OR REPLACE FUNCTION gridex_registry_import.registry_owner_inputs_v1()
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT concat_ws(' ',
  (SELECT count(*)||':'||coalesce(sum(xmin::text::bigint),0) FROM public.grid_owners WHERE company_id IS NULL),
  (SELECT count(*)||':'||coalesce(sum(xmin::text::bigint),0) FROM public.platform_grid_owners),
  (SELECT count(*)||':'||coalesce(sum(xmin::text::bigint),0) FROM public.platform_market_actors),
  (SELECT count(*)||':'||coalesce(sum(xmin::text::bigint),0) FROM public.platform_actor_identifiers),
  (SELECT count(*)||':'||coalesce(sum(xmin::text::bigint),0) FROM public.platform_actor_routes),
  (SELECT count(*)||':'||coalesce(sum(xmin::text::bigint),0) FROM gridex_registry_import.market_current),
  (SELECT count(*)||':'||coalesce(sum(xmin::text::bigint),0) FROM gridex_registry_import.route_market_current))
$$;
REVOKE ALL ON FUNCTION gridex_registry_import.registry_owner_inputs_v1() FROM PUBLIC,anon,authenticated,service_role;

-- Delade registerposter som har något att göra enligt filen. Bara läsning.
CREATE OR REPLACE FUNCTION gridex_registry_import.registry_owner_work_v1(p_source text)
RETURNS TABLE(owner_id uuid,actor_id uuid,legal text,org text,duplicates uuid[],new_contact jsonb,verify boolean)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 WITH declared AS MATERIALIZED (
  -- Hela filen räknas, även rader som inte kunde läsas in. Två möjliga nätägare är aldrig entydigt.
  SELECT row_number() OVER () AS n,r.legal,r.org,r.name_key,count(*) OVER (PARTITION BY r.legal) AS same_legal FROM (
   SELECT x->>'edielId' legal,translate(x->>'orgNumber',' -','') org,public.gridex_grid_owner_name_key(x->>'name') name_key
   FROM gridex_registry_import.normalized_batches b CROSS JOIN LATERAL jsonb_array_elements(b.records) x
   WHERE b.source_sha256=p_source AND x->>'market'='EL' AND x->'roles' ? 'grid_owner') r
 ), shared AS MATERIALIZED (
  SELECT g.id,nullif(btrim(g.ediel_id),'') legal,public.gridex_grid_owner_name_key(g.name) name_key,
   ARRAY(SELECT DISTINCT translate(o,' -','') FROM unnest(ARRAY[g.org_number,g.organization_number]) o WHERE nullif(btrim(o),'') IS NOT NULL) orgs,
   g.platform_market_actor_id,g.platform_grid_owner_id,g.verification_metadata->'registry_settlement' AS earlier,
   count(*) OVER (PARTITION BY nullif(btrim(g.ediel_id),'')) AS same_legal,
   g.is_active AND g.lifecycle_status='active' AND NOT g.excluded_from_electricity_scope
    AND g.actor_registry_status NOT IN ('blocked','excluded_from_electricity_scope') AS open,
   g.verified_for_customer_flow OR g.supplier_switch_ready OR g.prodat_ready_for_customer_flow OR g.utilts_ready_for_metering_flow
    OR g.actor_registry_status='verified' OR g.verification_status='verified' OR g.verified_at IS NOT NULL OR g.source_verified_at IS NOT NULL AS own_verification
  FROM public.grid_owners g WHERE g.company_id IS NULL AND g.environment='production'
 ), targets AS MATERIALIZED (
  SELECT g.id,a.id actor_id,g.legal,translate(a.org_number,' -','') org,public.gridex_grid_owner_name_key(a.name) name_key,g.earlier
  FROM gridex_registry_import.market_current c
  JOIN gridex_registry_import.market_records m ON m.actor_id=c.actor_id AND m.market=c.market AND m.source_sha256=c.source_sha256
  JOIN public.platform_market_actors a ON a.id=c.actor_id
  JOIN shared g ON g.legal=m.record->>'edielId' AND g.same_legal=1
  JOIN declared f ON f.legal=g.legal AND f.same_legal=1
  WHERE c.market='EL' AND c.source_sha256=p_source AND m.record->>'countryCode'='SE' AND m.record->'roles' ? 'grid_owner'
   AND g.legal ~ '^[0-9]{5}$' AND g.legal NOT IN ('91100','91109')
   AND a.status='active' AND a.match_status<>'needs_review' AND a.country_code='SE' AND NOT a.not_seen_in_latest_import
   AND translate(a.org_number,' -','') ~ '^[0-9]{10}$' AND translate(m.record->>'orgNumber',' -','')=translate(a.org_number,' -','')
   AND g.open AND (g.platform_market_actor_id IS NULL OR g.platform_market_actor_id=a.id)
   AND g.orgs <@ ARRAY[translate(a.org_number,' -','')]
   AND EXISTS(SELECT FROM public.platform_actor_identifiers i WHERE i.actor_id=a.id AND i.identifier_type='EdielId'
     AND i.identifier_value=g.legal AND i.is_verified)
 ), candidates AS MATERIALIZED (
  SELECT d.id,d.name_key,d.orgs,nullif(btrim(p.ediel_id),'') map_legal,translate(nullif(btrim(p.org_number),''),' -','') map_org
  FROM shared d LEFT JOIN public.platform_grid_owners p ON p.id=d.platform_grid_owner_id
  WHERE d.legal IS NULL AND d.platform_market_actor_id IS NULL AND d.open AND NOT d.own_verification AND nullif(d.name_key,'') IS NOT NULL
 ), in_file AS (
  -- Entydigt betyder exakt en rad i filen med samma namn eller organisationsnummer.
  SELECT h.id,min(h.legal) legal FROM (
   SELECT d.id,f.n,f.legal FROM candidates d JOIN declared f ON f.name_key=d.name_key
   UNION SELECT d.id,f.n,f.legal FROM candidates d CROSS JOIN LATERAL unnest(d.orgs) o JOIN declared f ON f.org=o) h
  GROUP BY h.id HAVING count(*)=1
 ), registered AS (
  SELECT h.id,array_agg(h.other) AS others FROM (
   SELECT d.id,x.id other FROM candidates d JOIN shared x ON x.name_key=d.name_key WHERE x.legal IS NOT NULL
   UNION SELECT d.id,x.id FROM candidates d CROSS JOIN LATERAL unnest(d.orgs) o
    JOIN (SELECT s.id,unnest(s.orgs) org FROM shared s WHERE s.legal IS NOT NULL) x ON x.org=o) h
  GROUP BY h.id
 ), pairs AS (
  SELECT t.id,array_agg(d.id ORDER BY d.id) AS duplicates
  FROM candidates d JOIN in_file f ON f.id=d.id JOIN targets t ON t.legal=f.legal LEFT JOIN registered r ON r.id=d.id
  WHERE d.orgs <@ ARRAY[t.org] AND (d.name_key=t.name_key OR t.org=ANY(d.orgs))
   AND coalesce(d.map_legal,t.legal)=t.legal AND coalesce(d.map_org,t.org)=t.org AND coalesce(r.others,ARRAY[t.id]) <@ ARRAY[t.id]
   -- En dubblett med ett öppet ärende som inte kunde flyttas prövas igen när väntetiden är slut.
   AND NOT coalesce(t.earlier->>'source'=p_source AND (t.earlier->>'retryAt')::timestamptz>clock_timestamp()
    AND t.earlier->'waiting' ? d.id::text,false)
  GROUP BY t.id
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
  SELECT t.*,coalesce(p.duplicates,'{}'::uuid[]) AS duplicates,nullif(k.item,'{}') AS new_contact,
   -- Ett tidigare försök för samma fil prövas igen efter en tid, till exempel när certifikatet har kommit.
   -- När en människa har spärrat posten prövas den inte om.
   coalesce(t.earlier->>'source'=p_source AND nullif(t.earlier->>'retryAt','')::timestamptz<=clock_timestamp(),false) AS retry
  FROM targets t JOIN contacts k ON k.id=t.id LEFT JOIN pairs p ON p.id=t.id
 )
 SELECT w.id,w.actor_id,w.legal,w.org,w.duplicates,w.new_contact,w.retry
 FROM work w WHERE cardinality(w.duplicates)>0 OR w.new_contact IS NOT NULL OR w.retry
 ORDER BY w.legal
$$;
REVOKE ALL ON FUNCTION gridex_registry_import.registry_owner_work_v1(text) FROM PUBLIC,anon,authenticated,service_role;

-- Flyttar anläggningar, mätpunkter och öppna ärenden från dubbletten till registerposten, för alla bolag på en gång.
-- Avslutade ärenden, mätvärden, lästa meddelanden och loggar är historik och ligger kvar.
-- Något öppet som inte får ändras ger ett fel. Då återställs allt och dubbletten väntar.
-- Svaret är id-listan per tabell och bolag, så att flytten kan följas och backas.
CREATE OR REPLACE FUNCTION gridex_registry_import.move_grid_owner_cases_v1(p_from uuid,p_to uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
 b record; r record; found_one boolean; ids jsonb; moved jsonb:='{}'; replaced jsonb:='{}'; fresh uuid; before public.customer_sites%ROWTYPE; after public.customer_sites%ROWTYPE;
BEGIN
 -- Bundet till originalet, godkänt för just den här posten eller på väg ut.
 FOR b IN SELECT * FROM (VALUES
  ('ediel_messages',$q$(x.grid_owner_id=$1 OR x.resolved_grid_owner_id=$1) AND x.status NOT IN ('failed','cancelled','validation_failed') AND (
    x.status NOT IN ('acknowledged','validated')
    OR EXISTS(SELECT FROM public.supplier_switch_requests s WHERE s.id=x.switch_request_id AND s.status NOT IN ('completed','rejected','cancelled_before_start'))
    OR EXISTS(SELECT FROM public.outbound_requests o WHERE o.id=x.outbound_request_id AND o.status NOT IN ('cancelled','confirmed','business_response_received','syntax_rejected','application_rejected','functional_rejected'))
    OR EXISTS(SELECT FROM public.grid_owner_data_requests q WHERE q.id=x.grid_owner_data_request_id AND q.status NOT IN ('received','cancelled')))$q$),
  ('manual_email_outbox',$q$x.request_id IN (SELECT q.id FROM public.grid_owner_information_requests q WHERE q.grid_owner_id=$1 AND q.status NOT IN ('completed','cancelled'))
    AND (x.status IN ('queued','sending','sent','delivery_uncertain') AND strpos(lower(x.idempotency_key),$1::text)>0)$q$),
  ('customer_operation_jobs',$q$(x.status IN ('running','delivery_uncertain') OR (x.job_type='apply_inbound_grid_owner_response' AND x.status NOT IN ('completed','failed','skipped','cancelled')))
    AND strpos(x.payload::text||x.request_snapshot::text,$1::text)>0$q$),
  ('communication_routes',$q$x.grid_owner_id=$1 AND x.is_active AND x.route_type='ediel_partner'$q$),
  ('grid_owner_contact_routes',$q$x.grid_owner_id=$1 AND x.status<>'inactive' AND x.auto_send_allowed$q$),
  ('grid_owner_termination_notice_channels',$q$x.grid_owner_id=$1 AND x.revoked_at IS NULL$q$),
  ('last_resort_roles',$q$x.grid_owner_id=$1 AND (x.valid_until IS NULL OR x.valid_until>=current_date)$q$),
  ('last_resort_area_sources',$q$x.grid_owner_id=$1 AND x.withdrawn_at IS NULL AND (x.valid_until IS NULL OR x.valid_until>=current_date)$q$),
  ('ediel_certificate_refresh_jobs',$q$x.grid_owner_id=$1 AND x.status IN ('queued','running')$q$),
  ('ediel_test_runs',$q$x.grid_owner_id=$1 AND x.status IN ('draft','running')$q$),
  ('actor_registry_conflicts',$q$x.grid_owner_id=$1 AND x.company_id IS NULL AND x.status IN ('open','acknowledged')$q$)
 ) v(tab,cond) LOOP
  EXECUTE format('SELECT EXISTS(SELECT FROM public.%I x WHERE %s)',b.tab,b.cond) INTO found_one USING p_from;
  IF found_one THEN RAISE EXCEPTION 'open_case:%',b.tab; END IF;
 END LOOP;

 -- Beslut om nätägare som ännu inte har lagts på en anläggning.
 EXECUTE $q$WITH m AS (UPDATE public.customer_site_resolution x SET grid_owner_id=$2 WHERE x.grid_owner_id=$1
   AND (x.expires_at IS NULL OR x.expires_at>clock_timestamp())
   AND NOT EXISTS(SELECT FROM public.customer_sites s WHERE s.resolution_id=x.id OR (s.id=x.customer_site_id AND s.resolution_id IS NOT NULL))
   RETURNING x.id,x.company_id) SELECT jsonb_object_agg(company_id,list) FROM (SELECT company_id,jsonb_agg(id ORDER BY id) list FROM m GROUP BY 1) g$q$
  INTO ids USING p_from,p_to;
 IF ids IS NOT NULL THEN moved:=moved||jsonb_build_object('customer_site_resolution.grid_owner_id',ids); END IF;
 -- En anläggning med ett beslut får byta nätägare bara genom ett nytt beslut. Det gamla beslutet ligger kvar.
 FOR r IN SELECT s.id AS site_id,to_jsonb(z) AS decision FROM public.customer_sites s
   JOIN public.customer_site_resolution z ON z.id=s.resolution_id AND z.company_id=s.company_id AND z.customer_site_id=s.id
   WHERE s.grid_owner_id=p_from AND z.grid_owner_id=p_from AND z.resolution_status<>'postal_suggested' ORDER BY s.id FOR UPDATE OF s LOOP
  SELECT * INTO STRICT before FROM public.customer_sites WHERE id=r.site_id;
  fresh:=gen_random_uuid();
  INSERT INTO public.customer_site_resolution SELECT * FROM jsonb_populate_record(NULL::public.customer_site_resolution,r.decision||jsonb_build_object(
   'id',fresh,'grid_owner_id',p_to,'grid_area_code',before.grid_area_code,'created_at',clock_timestamp(),'updated_at',clock_timestamp(),
   'result_snapshot',replace((r.decision->'result_snapshot')::text,p_from::text,p_to::text)::jsonb||jsonb_build_object('coordinates',
     coalesce(r.decision#>'{result_snapshot,coordinates}','{}')||jsonb_build_object('latitude',before.latitude,'longitude',before.longitude,
      'sweref99X',before.sweref99_x,'sweref99Y',before.sweref99_y))));
  UPDATE public.customer_sites SET resolution_id=fresh,grid_owner_id=p_to WHERE id=r.site_id RETURNING * INTO STRICT after;
  IF (after.grid_owner_id,after.grid_area_code,after.price_area_code,after.latitude,after.longitude,after.sweref99_x,after.sweref99_y)
    IS DISTINCT FROM (p_to,before.grid_area_code,before.price_area_code,before.latitude,before.longitude,before.sweref99_x,before.sweref99_y) THEN
   RAISE EXCEPTION 'open_case:customer_sites';
  END IF;
  UPDATE public.metering_points SET energy_resolution_id=fresh WHERE company_id=before.company_id AND energy_resolution_id=before.resolution_id;
  UPDATE public.grid_owner_information_requests SET resolution_id=fresh WHERE company_id=before.company_id AND resolution_id=before.resolution_id
   AND status NOT IN ('completed','cancelled');
  replaced:=jsonb_set(replaced,ARRAY[before.company_id::text],coalesce(replaced->before.company_id::text,'{}')
   ||jsonb_build_object(r.site_id,jsonb_build_object('from',before.resolution_id,'to',fresh)));
 END LOOP;
 IF replaced<>'{}' THEN moved:=moved||jsonb_build_object('customer_sites.resolution_id',replaced); END IF;

 FOR r IN SELECT * FROM (VALUES
  ('grid_area_mappings','grid_owner_id',NULL,'true'),
  ('customer_sites','grid_owner_id',NULL,'true'),
  ('customer_sites','selected_grid_owner_id',NULL,'true'),
  ('metering_points','grid_owner_id',NULL,'true'),
  ('supplier_switch_requests','grid_owner_id',NULL,$q$x.status NOT IN ('completed','rejected','cancelled_before_start')$q$),
  ('outbound_requests','grid_owner_id','payload',$q$x.status NOT IN ('cancelled','confirmed','business_response_received','syntax_rejected','application_rejected','functional_rejected')$q$),
  ('customer_info_requests','grid_owner_id',NULL,$q$x.status NOT IN ('completed','cancelled','rejected')$q$),
  ('grid_owner_information_requests','grid_owner_id',NULL,$q$x.status NOT IN ('completed','cancelled')$q$),
  ('grid_owner_data_requests','grid_owner_id',NULL,$q$x.status NOT IN ('received','cancelled')$q$),
  ('customer_operation_request_snapshots','grid_owner_id','snapshot','x.superseded_at IS NULL'),
  ('manual_inbound_messages','grid_owner_id',NULL,$q$x.resolution_status IN ('ambiguous','unmatched')
    OR x.request_id IN (SELECT i.id FROM public.grid_owner_information_requests i WHERE i.grid_owner_id=$2 AND i.status NOT IN ('completed','cancelled'))$q$),
  ('website_customer_applications','grid_owner_id',NULL,$q$x.status NOT IN ('completed','rejected','cancelled')$q$),
  ('facility_data_quality_issues','grid_owner_id',NULL,$q$x.status NOT IN ('resolved','ignored')$q$),
  ('metering_request_cases','grid_owner_id',NULL,$q$x.status<>'lost'$q$),
  ('metering_period_gaps','grid_owner_id',NULL,$q$x.status NOT IN ('resolved','ignored')$q$),
  ('metering_permissions','grid_owner_id',NULL,$q$x.status NOT IN ('ended','cancelled','rejected_active','rejected_passive_timeout')$q$),
  ('ediel_permission_cases','grid_owner_id',NULL,$q$x.status NOT IN ('ended','cancelled','closed','rejected','completed','expired','revoked')$q$),
  ('energy_service_permissions','grid_owner_id',NULL,$q$x.status NOT IN ('ended','cancelled','closed','rejected','completed','expired','revoked')$q$),
  ('customer_protected_identities','grid_owner_id',NULL,'x.revoked_at IS NULL'),
  ('grid_owner_access_agreements','grid_owner_id',NULL,$q$x.status NOT IN ('ended','cancelled','terminated','expired')$q$),
  ('billing_underlays','grid_owner_id',NULL,$q$x.status IN ('pending','received','validated')$q$),
  ('ai_list_imports','grid_owner_id',NULL,$q$x.approved_at IS NULL$q$),
  ('actor_registry_conflicts','grid_owner_id',NULL,$q$x.company_id IS NOT NULL AND x.status IN ('open','acknowledged')$q$),
  ('communication_routes','grid_owner_id',NULL,'x.is_active'),
  ('grid_owner_contact_routes','grid_owner_id',NULL,$q$x.status<>'inactive'$q$),
  ('grid_owner_contact_channels','grid_owner_id',NULL,$q$NOT EXISTS(SELECT FROM public.grid_owner_contact_channels y
    WHERE y.grid_owner_id=$2 AND y.channel_type=x.channel_type AND y.company_id IS NOT DISTINCT FROM x.company_id)$q$)
 ) v(tab,col,body,cond) LOOP
  EXECUTE format('WITH m AS (UPDATE public.%I x SET %I=$2%s WHERE x.%I=$1 AND (%s) RETURNING x.id,x.company_id)
   SELECT jsonb_object_agg(company,list) FROM (SELECT coalesce(company_id::text,%L) company,jsonb_agg(id ORDER BY id) list FROM m GROUP BY 1) g',
   r.tab,r.col,CASE WHEN r.body IS NOT NULL THEN format(',%1$I=replace(x.%1$I::text,$1::text,$2::text)::jsonb',r.body) ELSE '' END,r.col,r.cond,'gemensam')
   INTO ids USING p_from,p_to;
  IF ids IS NOT NULL THEN moved:=moved||jsonb_build_object(r.tab||'.'||r.col,ids); END IF;
 END LOOP;
 -- Väntande jobb och uppgifter pekar på nätägaren inne i sitt innehåll.
 WITH m AS (UPDATE public.customer_operation_jobs x SET payload=replace(x.payload::text,p_from::text,p_to::text)::jsonb,
    request_snapshot=replace(x.request_snapshot::text,p_from::text,p_to::text)::jsonb
   WHERE x.status IN ('queued','waiting_response','needs_review','blocked') AND strpos(x.payload::text||x.request_snapshot::text,p_from::text)>0
   RETURNING x.id,x.company_id)
  SELECT jsonb_object_agg(company_id,list) INTO ids FROM (SELECT company_id,jsonb_agg(id ORDER BY id) list FROM m GROUP BY 1) g;
 IF ids IS NOT NULL THEN moved:=moved||jsonb_build_object('customer_operation_jobs.payload',ids); END IF;
 WITH m AS (UPDATE public.customer_operation_tasks x SET metadata=jsonb_set(x.metadata,'{gridOwnerId}',to_jsonb(p_to))
   WHERE x.metadata->>'gridOwnerId'=p_from::text AND x.status NOT IN ('done','completed','cancelled') RETURNING x.id,x.company_id)
  SELECT jsonb_object_agg(company,list) INTO ids FROM (SELECT coalesce(company_id::text,'gemensam') company,jsonb_agg(id ORDER BY id) list FROM m GROUP BY 1) g;
 IF ids IS NOT NULL THEN moved:=moved||jsonb_build_object('customer_operation_tasks.metadata',ids); END IF;
 RETURN moved;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.move_grid_owner_cases_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.ediel_settle_registry_grid_owners_v1(p_person uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='5s' AS $$
DECLARE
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
 -- Listan räknas en gång och utan lås.
 SELECT jsonb_agg(to_jsonb(w) ORDER BY w.legal) INTO list FROM gridex_registry_import.registry_owner_work_v1(file.source_sha256) w;
 IF list IS NULL THEN
  stamp:=clock_timestamp();
  SELECT least(min((g.verification_metadata#>>'{registry_settlement,retryAt}')::timestamptz),stamp+interval '20 hours') INTO again FROM public.grid_owners g
   WHERE g.company_id IS NULL AND g.verification_metadata#>>'{registry_settlement,source}'=file.source_sha256
    AND (g.verification_metadata#>>'{registry_settlement,retryAt}')::timestamptz>stamp;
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
 END LOOP;
 RETURN jsonb_build_object('status','done','retired',retired,'contacts',contacts,'verified',verified,'held',held,
  'more',jsonb_array_length(list)>per_call);
END $$;
REVOKE ALL ON FUNCTION public.ediel_settle_registry_grid_owners_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_settle_registry_grid_owners_v1(uuid) TO service_role;
COMMIT;
