-- Uppskattad förbrukning på faktura när mätvärden saknas, och rättelse på nästa faktura när riktiga värden kommit.
-- Tabellerna ligger i det slutna schemat gridex_billing_source och nås bara genom funktionerna nedan.
BEGIN;

-- Inställningar per bolag. En ny rad per ändring är också ändringsloggen.
CREATE TABLE gridex_billing_source.estimate_settings (
 company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
 revision integer NOT NULL CHECK (revision>0),
 settings jsonb NOT NULL,
 changed_by uuid NOT NULL,
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (company_id,revision)
);

-- Uppgifter om årsförbrukning, med varifrån de kommer. Rader ändras aldrig; den senaste per källa gäller.
CREATE TABLE gridex_billing_source.annual_consumption_statements (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
 customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
 metering_point_id uuid NOT NULL REFERENCES public.metering_points(id) ON DELETE CASCADE,
 source text NOT NULL CHECK (source IN ('grid_owner','contract','customer','template')),
 annual_kwh numeric NOT NULL CHECK (annual_kwh>0 AND annual_kwh<=100000000),
 source_message_id uuid,
 note text,
 created_by uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX annual_consumption_statements_point_idx ON gridex_billing_source.annual_consumption_statements(company_id,metering_point_id,customer_id,created_at DESC);
CREATE UNIQUE INDEX annual_consumption_statements_message_uidx ON gridex_billing_source.annual_consumption_statements(company_id,metering_point_id,customer_id,source_message_id) WHERE source_message_id IS NOT NULL;

CREATE TABLE gridex_billing_source.consumption_estimates (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
 customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
 metering_point_id uuid NOT NULL REFERENCES public.metering_points(id) ON DELETE CASCADE,
 supply_period_id uuid NOT NULL,
 contract_id uuid NOT NULL,
 period_start timestamptz NOT NULL,
 period_end timestamptz NOT NULL,
 method text NOT NULL CHECK (method IN ('same_period_last_year','recent_four_weeks','recent_months_seasonal','annual_consumption_profile')),
 source text NOT NULL CHECK (source IN ('history','grid_owner','contract','customer','template')),
 basis jsonb NOT NULL,
 settings_revision integer NOT NULL,
 intervals jsonb NOT NULL,
 estimated_kwh numeric NOT NULL,
 content_sha256 text NOT NULL,
 created_by uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK (period_end>period_start),
 UNIQUE (company_id,metering_point_id,period_start,period_end,content_sha256)
);

-- En version per ny uppsättning riktiga värden. Skillnaden mot originalfakturan räknas alltid från början.
CREATE TABLE gridex_billing_source.estimate_corrections (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
 customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
 original_underlay_id uuid NOT NULL REFERENCES public.billing_underlays(id) ON DELETE CASCADE,
 revision integer NOT NULL,
 value_key text NOT NULL,
 billed_kwh numeric NOT NULL,
 actual_kwh numeric NOT NULL,
 amounts jsonb NOT NULL,
 basis jsonb NOT NULL,
 created_by uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE (company_id,original_underlay_id,revision)
);

CREATE TABLE gridex_billing_source.estimate_correction_applications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
 correction_id uuid NOT NULL REFERENCES gridex_billing_source.estimate_corrections(id) ON DELETE CASCADE,
 original_underlay_id uuid NOT NULL REFERENCES public.billing_underlays(id) ON DELETE CASCADE,
 pricing_run_id uuid NOT NULL REFERENCES public.pricing_runs(id) ON DELETE CASCADE,
 vat_rate numeric NOT NULL,
 amount_ex_vat numeric NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE (company_id,pricing_run_id,original_underlay_id,vat_rate)
);
CREATE INDEX estimate_correction_applications_original_idx ON gridex_billing_source.estimate_correction_applications(company_id,original_underlay_id);

DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['estimate_settings','annual_consumption_statements','consumption_estimates','estimate_corrections','estimate_correction_applications'] LOOP
  EXECUTE format('ALTER TABLE gridex_billing_source.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE gridex_billing_source.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON gridex_billing_source.%I FROM PUBLIC,anon,authenticated,service_role',t);
 END LOOP;
END $$;

-- Raderna är underlag för pengar och ändras aldrig. De försvinner bara tillsammans med den kund, det bolag eller det underlag de hör till.
CREATE FUNCTION gridex_billing_source.reject_estimate_mutation_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF TG_OP='DELETE' AND pg_trigger_depth()>1 THEN RETURN old; END IF;
 RAISE EXCEPTION 'estimate_evidence_is_append_only' USING ERRCODE='23514';
END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['estimate_settings','annual_consumption_statements','consumption_estimates','estimate_corrections','estimate_correction_applications'] LOOP
  EXECUTE format('CREATE TRIGGER immutable_update_delete BEFORE UPDATE OR DELETE ON gridex_billing_source.%I FOR EACH ROW EXECUTE FUNCTION gridex_billing_source.reject_estimate_mutation_v1()',t);
  EXECUTE format('CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON gridex_billing_source.%I FOR EACH STATEMENT EXECUTE FUNCTION gridex_billing_source.reject_estimate_mutation_v1()',t);
 END LOOP;
END $$;

CREATE FUNCTION gridex_billing_source.require_estimate_service_v1() RETURNS void
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF coalesce(current_setting('role',true),'')<>'service_role' AND current_user<>'service_role' AND session_user<>'service_role' THEN
  RAISE EXCEPTION 'service_role_required' USING ERRCODE='42501'; END IF;
END $$;

-- Den som anges som utförare ska höra till bolaget eller vara plattformsadministratör, som i månadskörningen.
-- Nattjobb utan person anger ingen utförare.
CREATE FUNCTION gridex_billing_source.require_underlay_actor_v1(p_company uuid,p_actor uuid) RETURNS void
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF p_actor IS NOT NULL AND public.canonical_actor_is_platform_admin(p_actor) IS NOT TRUE AND NOT EXISTS(SELECT FROM public.company_memberships m
  WHERE m.company_id=p_company AND m.user_id=p_actor AND m.status='active' AND m.is_active) THEN
  RAISE EXCEPTION 'billing_underlay_actor_forbidden' USING ERRCODE='42501'; END IF;
END $$;

-- Plattformens förval för alla bolag. Värdena är antaganden, inte officiella uppgifter. En ny version används först när den
-- har ett eget godkännande för exakt samma innehåll. Till dess gäller den senaste godkända versionen.
CREATE TABLE gridex_billing_source.estimate_template_versions (
 version integer PRIMARY KEY CHECK (version>0),
 settings jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE gridex_billing_source.estimate_template_approvals (
 version integer PRIMARY KEY REFERENCES gridex_billing_source.estimate_template_versions(version),
 content_sha256 text NOT NULL CHECK (content_sha256~'^[0-9a-f]{64}$'),
 approved_on date NOT NULL,
 approved_by_role text NOT NULL CHECK (approved_by_role='platform_owner'),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO gridex_billing_source.estimate_template_versions(version,settings)
 VALUES(1,'{"privateAnnualKwh":5000,"privateApartmentAnnualKwh":2000,"businessAnnualKwh":20000,"maxConsecutiveMonths":2,"waitDays":10}');
-- Plattformens ägare godkände version 1 den 31 december 2026. Företag kräver ändå att en medarbetare bekräftar värdet för kunden.
INSERT INTO gridex_billing_source.estimate_template_approvals(version,content_sha256,approved_on,approved_by_role)
 SELECT v.version,encode(sha256(convert_to(v.settings::text,'UTF8')),'hex'),DATE '2026-12-31','platform_owner' FROM gridex_billing_source.estimate_template_versions v WHERE v.version=1;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['estimate_template_versions','estimate_template_approvals'] LOOP
  EXECUTE format('ALTER TABLE gridex_billing_source.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE gridex_billing_source.%I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON gridex_billing_source.%I FROM PUBLIC,anon,authenticated,service_role',t);
  EXECUTE format('CREATE TRIGGER immutable_update_delete BEFORE UPDATE OR DELETE ON gridex_billing_source.%I FOR EACH ROW EXECUTE FUNCTION gridex_billing_source.reject_estimate_mutation_v1()',t);
  EXECUTE format('CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON gridex_billing_source.%I FOR EACH STATEMENT EXECUTE FUNCTION gridex_billing_source.reject_estimate_mutation_v1()',t);
 END LOOP;
END $$;

-- Bolagets egna sparade värden gäller före plattformens godkända förval. Saknas båda används ingen schablon.
-- Högst två månader i rad uppskattas, även om ett äldre värde skulle säga mer.
CREATE FUNCTION gridex_billing_source.estimate_settings_v1(p_company uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 SELECT '{"privateAnnualKwh":5000,"privateApartmentAnnualKwh":2000,"businessAnnualKwh":20000,"maxConsecutiveMonths":2,"waitDays":10}'::jsonb
  ||coalesce(p.settings,'{}'::jsonb)||coalesce(s.settings,'{}'::jsonb)
  ||jsonb_build_object('revision',coalesce(s.revision,0),'templatesApproved',s.revision IS NOT NULL OR p.version IS NOT NULL,'templateVersion',CASE WHEN s.revision IS NULL THEN p.version END,
   'maxConsecutiveMonths',least(coalesce((coalesce(s.settings,p.settings)->>'maxConsecutiveMonths')::integer,2),2))
 FROM (SELECT 1) one LEFT JOIN LATERAL (SELECT x.settings,x.revision FROM gridex_billing_source.estimate_settings x
  WHERE x.company_id=p_company ORDER BY x.revision DESC LIMIT 1) s ON true
 LEFT JOIN LATERAL (SELECT v.version,v.settings FROM gridex_billing_source.estimate_template_versions v JOIN gridex_billing_source.estimate_template_approvals a ON a.version=v.version
  AND a.content_sha256=encode(sha256(convert_to(v.settings::text,'UTF8')),'hex') ORDER BY v.version DESC LIMIT 1) p ON true
$$;

CREATE FUNCTION public.gridex_read_estimate_settings_v1(p_company_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 PERFORM gridex_billing_source.require_estimate_service_v1();
 IF p_company_id IS NULL THEN RAISE EXCEPTION 'estimate_company_required' USING ERRCODE='22023'; END IF;
 RETURN gridex_billing_source.estimate_settings_v1(p_company_id)||jsonb_build_object('log',(
  SELECT coalesce(jsonb_agg(jsonb_build_object('revision',l.revision,'settings',l.settings,'changedBy',l.changed_by,'changedByName',(SELECT coalesce(nullif(btrim(p.full_name),''),p.email) FROM public.user_profiles p WHERE p.id=l.changed_by),'changedAt',l.changed_at) ORDER BY l.revision DESC),'[]'::jsonb)
  FROM (SELECT * FROM gridex_billing_source.estimate_settings x WHERE x.company_id=p_company_id ORDER BY x.revision DESC LIMIT 20) l));
END $$;

CREATE FUNCTION public.gridex_save_estimate_settings_v1(p_company_id uuid,p_actor_user_id uuid,p_expected_revision integer,p_settings jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE k text; v jsonb; v_now jsonb; v_clean jsonb:='{}'::jsonb; v_limits constant jsonb:='{"privateAnnualKwh":[1,1000000],"privateApartmentAnnualKwh":[1,1000000],"businessAnnualKwh":[1,100000000],"maxConsecutiveMonths":[1,2],"waitDays":[1,60]}';
BEGIN
 PERFORM gridex_billing_source.require_estimate_service_v1();
 IF public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'billing.settings.manage') IS NOT TRUE THEN
  RAISE EXCEPTION 'estimate_settings_forbidden' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_settings) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(p_settings))<>5 THEN
  RAISE EXCEPTION 'estimate_settings_invalid' USING ERRCODE='22023'; END IF;
 FOR k IN SELECT jsonb_object_keys(v_limits) LOOP
  v:=p_settings->k;
  IF jsonb_typeof(v) IS DISTINCT FROM 'number' OR (p_settings->>k)::numeric<>trunc((p_settings->>k)::numeric)
   OR (p_settings->>k)::numeric NOT BETWEEN (v_limits#>>ARRAY[k,'0'])::numeric AND (v_limits#>>ARRAY[k,'1'])::numeric THEN
   RAISE EXCEPTION 'estimate_settings_invalid' USING ERRCODE='22023'; END IF;
  v_clean:=v_clean||jsonb_build_object(k,v);
 END LOOP;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_company_id::text||':estimate-settings',0));
 v_now:=gridex_billing_source.estimate_settings_v1(p_company_id);
 IF (v_now->>'revision')::integer IS DISTINCT FROM p_expected_revision THEN RAISE EXCEPTION 'estimate_settings_revision_conflict' USING ERRCODE='40001'; END IF;
 IF v_now-ARRAY['revision','templatesApproved','templateVersion']=v_clean THEN RETURN v_now; END IF;
 INSERT INTO gridex_billing_source.estimate_settings(company_id,revision,settings,changed_by) VALUES(p_company_id,p_expected_revision+1,v_clean,p_actor_user_id);
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,old_values,new_values)
 VALUES(p_company_id,p_actor_user_id,'company',p_company_id::text,'billing.estimate_settings_saved',v_now,v_clean||jsonb_build_object('revision',p_expected_revision+1));
 RETURN gridex_billing_source.estimate_settings_v1(p_company_id);
END $$;

CREATE FUNCTION gridex_billing_source.require_estimate_point_v1(p_company uuid,p_customer uuid,p_point uuid) RETURNS void
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog' AS $$
BEGIN
 -- Kunden ska ha eller ha haft leverans på anläggningen i samma bolag.
 IF NOT EXISTS(SELECT FROM public.customer_supply_periods s JOIN public.customers c ON c.id=s.customer_id AND c.company_id=s.company_id
   JOIN public.metering_points m ON m.id=s.metering_point_id AND m.company_id=s.company_id
  WHERE (s.company_id,s.customer_id,s.metering_point_id)=(p_company,p_customer,p_point)) THEN
  RAISE EXCEPTION 'estimate_point_not_found' USING ERRCODE='P0002'; END IF;
END $$;

-- Samma kedja av original, mottagning och senaste bedömning måste styrka både anläggningen
-- och årsvärdet. Läs QTY 31 i den första LIN-gruppen som i parseInboundProdatBusinessData.
CREATE FUNCTION gridex_billing_source.verified_annual_source_v1(p_company uuid,p_customer uuid,p_point uuid,p_message uuid,p_kwh numeric) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 SELECT EXISTS(
  SELECT FROM public.ediel_messages e
  JOIN public.metering_points p ON (p.company_id,p.id)=(e.company_id,e.metering_point_id)
  JOIN gridex_received_sources.sources s ON (s.company_id,s.source_message_id,s.environment)=(e.company_id,e.id,e.environment)
  JOIN gridex_ediel_inbound_receptions.receptions r ON (r.company_id,r.source_message_id,r.environment,r.inbound_email_message_id)
   =(e.company_id,e.id,e.environment,e.inbound_email_message_id)
  JOIN gridex_received_sources.validation_assessments a ON (a.company_id,a.source_message_id,a.environment,a.source_payload_hash)
   =(s.company_id,s.source_message_id,s.environment,s.payload_hash)
  JOIN gridex_received_sources.prodat_application_facets f ON (f.company_id,f.source_message_id,f.environment,f.source_payload_hash,f.assessment_id)
   =(a.company_id,a.source_message_id,a.environment,a.source_payload_hash,a.id)
  WHERE (e.company_id,e.id,e.customer_id,e.metering_point_id)=(p_company,p_message,p_customer,p_point)
   AND e.environment='production' AND e.direction='inbound' AND e.message_family='PRODAT' AND e.message_standard='edifact' AND e.failure_reason IS NULL
   AND s.origin='database_insert' AND s.message_code=e.message_code AND s.source_received_at=e.message_received_at AND s.raw_payload=e.raw_payload
   AND r.classification='first_reception' AND r.canonical_payload_hash=s.payload_hash AND r.received_payload_hash=s.payload_hash
   AND NOT gridex_ediel_technical_ack.from_test_system_v1(e.raw_payload)
   AND NOT EXISTS(SELECT FROM gridex_received_sources.validation_assessments newer WHERE newer.company_id=e.company_id AND newer.previous_assessment_id=a.id)
   AND a.facts_text::jsonb->>'syntaxDecision'='accepted' AND a.facts_text::jsonb->>'functionalDecision'='accepted'
   AND f.application_facts_text::jsonb->>'headerDecision'='accepted'
   AND EXISTS(SELECT FROM jsonb_array_elements(f.application_facts_text::jsonb->'objects') o
    WHERE o->>'objectId'=p.metering_point_id AND o->>'applicationDecision'='accepted')
   AND (WITH segments AS (
     SELECT x, count(*) FILTER(WHERE x->>'tag' IN ('LIN','UNT')) OVER(ORDER BY n) AS part
     FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(gridex_received_sources.z02_readable_wire_v1(
       gridex_received_sources.received_prodat_spacing_v1(e.raw_payload)))) WITH ORDINALITY AS wire(x,n)
    ) SELECT count(*) FILTER(WHERE x->>'tag'='UNB' AND coalesce(x#>>'{elements,11,0}','') IN ('','0'))=1
      AND bool_or(part=1 AND x->>'tag'='LIN' AND x#>>'{elements,3,0}'=p.metering_point_id)
      AND count(*) FILTER(WHERE part=1 AND x->>'tag'='QTY' AND x#>>'{elements,1,0}'='31')=1
      AND bool_or(part=1 AND x->>'tag'='QTY' AND x#>>'{elements,1,0}'='31'
       AND coalesce(x#>>'{elements,1,2}','KWH')='KWH'
       AND CASE WHEN x#>>'{elements,1,1}' ~ '^[0-9]{1,15}$' THEN (x#>>'{elements,1,1}')::numeric END=p_kwh)
    FROM segments)
 )
$$;

-- p_actor_user_id NULL gäller bara uppgiften i nätägarens eget meddelande.
CREATE FUNCTION public.gridex_save_annual_consumption_v1(p_company_id uuid,p_customer_id uuid,p_metering_point_id uuid,p_source text,p_annual_kwh numeric,p_actor_user_id uuid,p_note text DEFAULT NULL,p_source_message_id uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_id uuid;
BEGIN
 PERFORM gridex_billing_source.require_estimate_service_v1();
 IF p_annual_kwh IS NULL OR NOT (p_annual_kwh>0 AND p_annual_kwh<=100000000) OR p_source IS NULL OR p_source NOT IN ('grid_owner','contract','customer','template')
  OR char_length(coalesce(p_note,''))>500 THEN RAISE EXCEPTION 'annual_consumption_invalid' USING ERRCODE='22023'; END IF;
 IF p_source='template' AND (gridex_billing_source.estimate_settings_v1(p_company_id)->>'templatesApproved')::boolean IS NOT TRUE THEN
  RAISE EXCEPTION 'estimate_templates_unapproved' USING ERRCODE='23514'; END IF;
 IF p_actor_user_id IS NULL THEN
  IF p_source<>'grid_owner' OR p_source_message_id IS NULL THEN
   RAISE EXCEPTION 'annual_consumption_actor_required' USING ERRCODE='42501'; END IF;
 ELSIF public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'billing_underlay.write') IS NOT TRUE THEN
  RAISE EXCEPTION 'annual_consumption_forbidden' USING ERRCODE='42501'; END IF;
 PERFORM gridex_billing_source.require_estimate_point_v1(p_company_id,p_customer_id,p_metering_point_id);
 IF p_source_message_id IS NOT NULL AND NOT EXISTS(SELECT FROM public.ediel_messages e WHERE (e.company_id,e.id,e.customer_id,e.metering_point_id)=(p_company_id,p_source_message_id,p_customer_id,p_metering_point_id)) THEN
  RAISE EXCEPTION 'annual_consumption_message_not_found' USING ERRCODE='P0002'; END IF;
 IF p_source_message_id IS NOT NULL AND (p_source<>'grid_owner' OR NOT gridex_billing_source.verified_annual_source_v1(
   p_company_id,p_customer_id,p_metering_point_id,p_source_message_id,p_annual_kwh)) THEN
  RAISE EXCEPTION 'annual_consumption_message_unverified' USING ERRCODE='23514'; END IF;
 INSERT INTO gridex_billing_source.annual_consumption_statements(company_id,customer_id,metering_point_id,source,annual_kwh,source_message_id,note,created_by)
 VALUES(p_company_id,p_customer_id,p_metering_point_id,p_source,p_annual_kwh,p_source_message_id,nullif(btrim(p_note),''),p_actor_user_id)
 ON CONFLICT DO NOTHING RETURNING id INTO v_id;
 IF v_id IS NULL THEN SELECT s.id INTO v_id FROM gridex_billing_source.annual_consumption_statements s
  WHERE (s.company_id,s.metering_point_id,s.customer_id,s.source_message_id)=(p_company_id,p_metering_point_id,p_customer_id,p_source_message_id); END IF;
 UPDATE public.customer_operation_tasks t SET status='done',resolved_at=now(),updated_at=now(),updated_by=coalesce(p_actor_user_id,t.updated_by),
  metadata=t.metadata||jsonb_build_object('annualConsumptionStatementId',v_id)
 WHERE (t.company_id,t.customer_id,t.metering_point_id)=(p_company_id,p_customer_id,p_metering_point_id) AND t.task_type='annual_consumption_missing'
  AND t.status IN ('open','in_progress','blocked','action_required');
 IF p_actor_user_id IS NOT NULL THEN INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,new_values)
  VALUES(p_company_id,p_actor_user_id,'metering_point',p_metering_point_id::text,'billing.annual_consumption_saved',jsonb_build_object('source',p_source,'annualKwh',p_annual_kwh,'statementId',v_id)); END IF;
 RETURN v_id;
END $$;

-- Öppnar högst en uppgift per anläggning, slag och period.
CREATE FUNCTION gridex_billing_source.open_estimate_task_v1(p_company uuid,p_customer uuid,p_point uuid,p_type text,p_key text,p_title text,p_description text,p_metadata jsonb,p_actor uuid) RETURNS uuid
LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
DECLARE v_id uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(concat_ws(':','estimate-task',p_company,p_customer,p_point,p_type,p_key),0));
 SELECT t.id INTO v_id FROM public.customer_operation_tasks t WHERE (t.company_id,t.customer_id,t.metering_point_id,t.task_type)=(p_company,p_customer,p_point,p_type)
  AND t.metadata->>'estimateKey'=p_key ORDER BY t.created_at DESC LIMIT 1;
 IF FOUND THEN RETURN v_id; END IF;
 INSERT INTO public.customer_operation_tasks(company_id,customer_id,site_id,metering_point_id,task_type,status,priority,title,description,metadata,created_by,updated_by)
 SELECT p_company,p_customer,coalesce(m.customer_site_id,m.site_id),p_point,p_type,'open','high',p_title,p_description,
  coalesce(p_metadata,'{}'::jsonb)||jsonb_build_object('source','consumption_estimate','estimateKey',p_key),p_actor,p_actor
 FROM public.metering_points m WHERE (m.company_id,m.id)=(p_company,p_point) RETURNING id INTO v_id;
 RETURN v_id;
END $$;

-- Förutsättningarna för en uppskattning: tidsfrist, påminnelse, antal månader i rad och årsförbrukning med källa.
CREATE FUNCTION gridex_billing_source.estimate_streak_v1(p_company_id uuid,p_customer_id uuid,p_metering_point_id uuid,v_month date) RETURNS integer
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 -- Serien bryts bara av en månad med riktiga värden: ett beräknat underlag utan uppskattning, eller en uppskattning som är
 -- rättad med riktiga värden. En månad som stannade i väntan på mätvärden bryter den inte. Även senare månader räknas.
 WITH months AS (
  SELECT make_date(u.underlay_year,u.underlay_month,1) AS month,bool_or(b.source_basis ? 'estimate'
    AND NOT EXISTS(SELECT FROM gridex_billing_source.estimate_corrections c WHERE c.company_id=u.company_id AND c.original_underlay_id=u.id)) AS estimated
  FROM public.billing_underlays u JOIN gridex_billing_source.underlay_bindings b ON b.underlay_id=u.id AND b.company_id=u.company_id
  WHERE (u.company_id,u.customer_id,u.metering_point_id)=(p_company_id,p_customer_id,p_metering_point_id) AND u.energy_direction='consumption' AND gridex_billing_source.is_live_underlay_v1(u)
   AND (b.source_basis ? 'estimate' OR coalesce(u.missing_values_count,0)=0) AND make_date(u.underlay_year,u.underlay_month,1)<>v_month GROUP BY 1
 ), limits AS (
  SELECT coalesce(max(m.month) FILTER (WHERE NOT m.estimated AND m.month<v_month),'-infinity') AS lower,coalesce(min(m.month) FILTER (WHERE NOT m.estimated AND m.month>v_month),'infinity') AS upper FROM months m
 ) SELECT count(*)::integer FROM months m,limits l WHERE m.estimated AND m.month>l.lower AND m.month<l.upper;
$$;

-- Ett skickat mejl räknas som påminnelse, men ett svar som väntar på granskning
-- måste avgöras först. Förslaget kan redan finnas innan arbetaren hunnit byta steg.
CREATE FUNCTION gridex_billing_source.estimate_mail_review_v1(p_company uuid,p_customer uuid,p_point uuid,p_start timestamptz,p_end timestamptz) RETURNS boolean
LANGUAGE sql VOLATILE SET search_path TO 'pg_catalog' AS $$
 SELECT EXISTS(
  SELECT FROM public.metering_request_cases c
  WHERE (c.company_id,c.customer_id,c.metering_point_id)=(p_company,p_customer,p_point)
   AND c.environment='production' AND c.status<>'lost' AND c.period_start<p_end AND c.period_end>p_start
   AND (c.step IN ('svar','granska') OR EXISTS(
    SELECT FROM public.metering_mail_proposals p
    WHERE (p.company_id,p.case_id)=(c.company_id,c.id) AND p.status IN ('forslag','kan_inte_anvandas')
   ))
 );
$$;

CREATE FUNCTION public.gridex_read_estimate_basis_v1(p_company_id uuid,p_customer_id uuid,p_metering_point_id uuid,p_start timestamptz,p_end timestamptz,p_actor_user_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE s jsonb; v_from date; v_month date; v_streak integer; v_annual jsonb; v_unconfirmed jsonb; v_type text; v_apartment boolean; v_reminded boolean; v_label text; v_key text; v_facts jsonb;
BEGIN
 PERFORM gridex_billing_source.require_estimate_service_v1();
 PERFORM gridex_billing_source.require_underlay_actor_v1(p_company_id,p_actor_user_id);
 IF p_start IS NULL OR p_end IS NULL OR p_end<=p_start THEN RAISE EXCEPTION 'estimate_period_invalid' USING ERRCODE='22023'; END IF;
 PERFORM gridex_billing_source.require_estimate_point_v1(p_company_id,p_customer_id,p_metering_point_id);
 s:=gridex_billing_source.estimate_settings_v1(p_company_id);
 v_from:=(p_start AT TIME ZONE 'Europe/Stockholm')::date;
 v_month:=date_trunc('month',v_from)::date;
 v_key:=to_char(v_month,'YYYY-MM');
 v_label:=coalesce((SELECT m.metering_point_id FROM public.metering_points m WHERE m.id=p_metering_point_id),'okänd');
 SELECT CASE WHEN coalesce(c.customer_type,'private')='private' THEN 'private' ELSE 'business' END,nullif(btrim(c.apartment_number),'') IS NOT NULL
 INTO v_type,v_apartment FROM public.customers c WHERE (c.company_id,c.id)=(p_company_id,p_customer_id);
 -- Sparade uppgifter med känt ursprung: nätägaren först, sedan avtalet, sedan kunden och sist en schablon som en medarbetare
 -- har bekräftat. Årsförbrukningen på anläggningen kan komma från en webbansökan, en import eller ett API-anrop. Den räknas
 -- som kundens egen uppgift, och för ett företag måste en medarbetare bekräfta den.
 SELECT jsonb_build_object('source',q.source,'annualKwh',q.kwh,'statementId',q.id,'statedAt',q.at) INTO v_annual FROM (
  SELECT a.source,a.annual_kwh AS kwh,a.id,a.created_at AS at,CASE a.source WHEN 'grid_owner' THEN 1 WHEN 'contract' THEN 2 WHEN 'customer' THEN 3 ELSE 4 END AS rank
  FROM gridex_billing_source.annual_consumption_statements a WHERE (a.company_id,a.customer_id,a.metering_point_id)=(p_company_id,p_customer_id,p_metering_point_id)
   AND ((a.source_message_id IS NULL AND (a.source<>'grid_owner' OR a.created_by IS NOT NULL))
    OR (a.source_message_id IS NOT NULL AND a.source='grid_owner' AND gridex_billing_source.verified_annual_source_v1(
      a.company_id,a.customer_id,a.metering_point_id,a.source_message_id,a.annual_kwh)))
   AND (a.source<>'template' OR (s->>'templatesApproved')::boolean)
 ) q ORDER BY q.rank,q.at DESC,q.id LIMIT 1;
 SELECT jsonb_build_object('source','customer','annualKwh',q.kwh) INTO v_unconfirmed FROM (
  SELECT m.estimated_annual_consumption_kwh AS kwh,1 AS rank FROM public.metering_points m WHERE (m.company_id,m.id)=(p_company_id,p_metering_point_id) AND m.customer_id=p_customer_id
  UNION ALL SELECT x.annual_consumption_kwh,2 FROM public.metering_points m JOIN public.customer_sites x ON x.id=coalesce(m.customer_site_id,m.site_id) AND x.company_id=m.company_id
   WHERE (m.company_id,m.id)=(p_company_id,p_metering_point_id) AND x.customer_id=p_customer_id
 ) q WHERE q.kwh>0 AND q.kwh<=100000000 ORDER BY q.rank LIMIT 1;
 IF v_annual IS NULL AND v_type='private' THEN v_annual:=v_unconfirmed; END IF;
 v_facts:=jsonb_build_object('settings',s,'customerType',v_type,'annual',v_annual,'unconfirmedAnnual',v_unconfirmed,
  'templateKwh',CASE WHEN (s->>'templatesApproved')::boolean IS NOT TRUE THEN NULL WHEN v_type='business' THEN s->'businessAnnualKwh' WHEN v_apartment THEN s->'privateApartmentAnnualKwh' ELSE s->'privateAnnualKwh' END);
 IF gridex_billing_source.estimate_mail_review_v1(p_company_id,p_customer_id,p_metering_point_id,p_start,p_end) THEN
  RETURN v_facts||jsonb_build_object('state','mail_review');
 END IF;
 IF now()<(((p_end AT TIME ZONE 'Europe/Stockholm')::date+(s->>'waitDays')::integer)::timestamp AT TIME ZONE 'Europe/Stockholm') THEN
  RETURN v_facts||jsonb_build_object('state','waiting_deadline','waitUntil',(p_end AT TIME ZONE 'Europe/Stockholm')::date+(s->>'waitDays')::integer);
 END IF;
 -- En begäran som är sänd till nätägaren efter periodens slut, eller en avslutad uppgift om påminnelse, räknas.
 v_reminded:=EXISTS(SELECT FROM public.grid_owner_data_requests r WHERE (r.company_id,r.customer_id,r.metering_point_id)=(p_company_id,p_customer_id,p_metering_point_id)
   AND r.sent_at<=now() AND r.request_scope IN ('meter_values','billing_underlay') AND r.sent_at>=p_end
   AND (r.requested_period_start IS NULL OR r.requested_period_start<(p_end AT TIME ZONE 'Europe/Stockholm')::date)
   AND (r.requested_period_end IS NULL OR r.requested_period_end>=v_from))
  OR EXISTS(SELECT FROM public.customer_operation_tasks t WHERE (t.company_id,t.customer_id,t.metering_point_id,t.task_type)=(p_company_id,p_customer_id,p_metering_point_id,'metering_reminder_required')
   AND t.metadata->>'estimateKey'=v_key AND t.status IN ('done','completed'));
 IF NOT v_reminded AND to_regclass('public.metering_request_cases') IS NOT NULL THEN
  EXECUTE 'SELECT EXISTS(SELECT FROM public.metering_request_cases c JOIN public.metering_request_case_events e ON e.case_id=c.id AND e.company_id=c.company_id
    JOIN public.manual_email_outbox m ON m.company_id=c.company_id AND m.request_id=c.information_request_id
     AND m.recipient_resolution->>''metering_case_id''=c.id::text AND e.source_key=''mejlat:''||m.id::text
    WHERE c.company_id=$1 AND c.metering_point_id=$2 AND c.customer_id=$5 AND c.environment=''production''
     AND c.period_start<$4 AND c.period_end>$3 AND e.step=''mejlat'' AND e.occurred_at BETWEEN $4 AND now()
     AND m.status=''sent'' AND m.external_delivery AND m.sent_at BETWEEN $4 AND now()
     AND coalesce(m.delivery_status,'''') NOT IN (''bounced'',''suppressed'',''complained'',''failed'',''delivery_uncertain''))'
   INTO v_reminded USING p_company_id,p_metering_point_id,p_start,p_end,p_customer_id;
 END IF;
 IF NOT v_reminded THEN
  PERFORM gridex_billing_source.open_estimate_task_v1(p_company_id,p_customer_id,p_metering_point_id,'metering_reminder_required',v_key,'Påminn nätägaren om mätvärden',
   format('Mätvärden för %s saknas för anläggning %s och ingen begäran till nätägaren är sänd. Begär värdena eller påminn nätägaren och markera uppgiften som klar. Kommer inga värden faktureras uppskattad förbrukning nästa gång fakturorna förbereds.',v_key,v_label),
   jsonb_build_object('billingMonth',v_key),p_actor_user_id);
  RETURN v_facts||jsonb_build_object('state','waiting_reminder');
 END IF;
 v_streak:=gridex_billing_source.estimate_streak_v1(p_company_id,p_customer_id,p_metering_point_id,v_month);
 IF v_streak>=(s->>'maxConsecutiveMonths')::integer THEN
  PERFORM gridex_billing_source.open_estimate_task_v1(p_company_id,p_customer_id,p_metering_point_id,'metering_estimate_limit_reached',v_key,'Mätvärden saknas för flera månader i rad',
   format('Anläggning %s har redan fakturerats på uppskattad förbrukning i %s månader utan riktiga mätvärden emellan. Månaden %s faktureras inte förrän nätägaren har skickat mätvärden. Kontakta nätägaren.',v_label,v_streak,v_key),
   jsonb_build_object('billingMonth',v_key,'months',v_streak),p_actor_user_id);
  RETURN v_facts||jsonb_build_object('state','limit_reached','months',v_streak);
 END IF;
 RETURN v_facts||jsonb_build_object('state','ready','monthsBefore',v_streak);
END $$;

-- Företag utan historik och årsförbrukning: en medarbetare anger eller bekräftar innan fakturan går vidare.
CREATE FUNCTION public.gridex_request_annual_consumption_v1(p_company_id uuid,p_customer_id uuid,p_metering_point_id uuid,p_billing_month text,p_template_kwh numeric,p_unconfirmed_kwh numeric DEFAULT NULL,p_actor_user_id uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 PERFORM gridex_billing_source.require_estimate_service_v1();
 PERFORM gridex_billing_source.require_underlay_actor_v1(p_company_id,p_actor_user_id);
 PERFORM gridex_billing_source.require_estimate_point_v1(p_company_id,p_customer_id,p_metering_point_id);
 IF p_billing_month IS NULL OR p_billing_month!~'^\d{4}-(0[1-9]|1[0-2])$' THEN RAISE EXCEPTION 'estimate_period_invalid' USING ERRCODE='22023'; END IF;
 RETURN gridex_billing_source.open_estimate_task_v1(p_company_id,p_customer_id,p_metering_point_id,'annual_consumption_missing',p_billing_month,'Ange företagets årsförbrukning',
  'Företagskunden saknar tidigare mätvärden och en bekräftad årsförbrukning. Begär årsförbrukningen från nätägaren eller fråga kunden, och ange den under Fakturainställningar → Uppskattad förbrukning. '
   ||CASE WHEN p_unconfirmed_kwh IS NOT NULL THEN format('Kunden, ett importerat register eller ett anslutet system har uppgett %s kWh per år. Kontrollera uppgiften och bekräfta den där. ',trim_scale(p_unconfirmed_kwh))
    WHEN p_template_kwh IS NOT NULL THEN format('Finns ingen uppgift kan schablonen %s kWh per år bekräftas eller ändras där. ',trim_scale(p_template_kwh)) ELSE '' END
   ||format('Fakturan för %s väntar.',p_billing_month),
  jsonb_build_object('billingMonth',p_billing_month,'templateKwh',p_template_kwh,'unconfirmedKwh',p_unconfirmed_kwh),p_actor_user_id);
END $$;

CREATE FUNCTION public.gridex_save_consumption_estimate_v1(p_company_id uuid,p_estimate jsonb,p_actor_user_id uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE v_id uuid; v_start timestamptz:=(p_estimate->>'periodStart')::timestamptz; v_end timestamptz:=(p_estimate->>'periodEnd')::timestamptz; v_total numeric; v_time tstzmultirange; v_count integer; v_length interval; v_hash text; v_basis jsonb; v_source text:=p_estimate->>'source';
BEGIN
 PERFORM gridex_billing_source.require_estimate_service_v1();
 PERFORM gridex_billing_source.require_underlay_actor_v1(p_company_id,p_actor_user_id);
 IF jsonb_typeof(p_estimate->'intervals') IS DISTINCT FROM 'array' OR jsonb_array_length(p_estimate->'intervals') NOT BETWEEN 1 AND 3200 THEN RAISE EXCEPTION 'estimate_intervals_invalid' USING ERRCODE='22023'; END IF;
 SELECT sum((i.value->>'quantity_kwh')::numeric),range_agg(tstzrange((i.value->>'period_start')::timestamptz,(i.value->>'period_end')::timestamptz,'[)')),count(*),
  sum((i.value->>'period_end')::timestamptz-(i.value->>'period_start')::timestamptz) INTO v_total,v_time,v_count,v_length FROM jsonb_array_elements(p_estimate->'intervals') i;
 IF v_total IS NULL OR v_total<0 OR isempty(v_time) OR NOT v_time<@tstzmultirange(tstzrange(v_start,v_end,'[)'))
  OR EXISTS(SELECT FROM jsonb_array_elements(p_estimate->'intervals') i WHERE (i.value->>'quantity_kwh')::numeric<0 OR (i.value->>'period_end')::timestamptz<=(i.value->>'period_start')::timestamptz)
  OR v_length IS DISTINCT FROM (SELECT sum(upper(r)-lower(r)) FROM unnest(v_time) r) THEN RAISE EXCEPTION 'estimate_intervals_invalid' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT FROM public.customer_supply_periods s WHERE (s.company_id,s.id,s.customer_id,s.metering_point_id,s.contract_id)=(p_company_id,(p_estimate->>'supplyPeriodId')::uuid,(p_estimate->>'customerId')::uuid,(p_estimate->>'meteringPointId')::uuid,(p_estimate->>'contractId')::uuid)
   AND s.status IN ('active','confirmed_by_grid_owner','ending','ended') AND s.start_date::timestamp AT TIME ZONE 'Europe/Stockholm'<=v_start
   AND (s.end_date IS NULL OR (s.end_date+1)::timestamp AT TIME ZONE 'Etc/GMT-1'>=v_end)) THEN RAISE EXCEPTION 'estimate_outside_supply' USING ERRCODE='23514'; END IF;
 v_basis:=public.gridex_read_estimate_basis_v1(p_company_id,(p_estimate->>'customerId')::uuid,(p_estimate->>'meteringPointId')::uuid,v_start,v_end,p_actor_user_id);
 IF v_basis->>'state'='mail_review' THEN RAISE EXCEPTION 'estimate_mail_review' USING ERRCODE='23514'; END IF;
 IF v_basis->>'state' IS DISTINCT FROM 'ready' OR (v_basis#>>'{settings,revision}') IS DISTINCT FROM (p_estimate->>'settingsRevision') THEN
  RAISE EXCEPTION 'estimate_basis_changed' USING ERRCODE='23514'; END IF;
 -- En schablon för ett företag måste vara bekräftad av en medarbetare; då finns den som en sparad uppgift.
 IF v_source<>'history' AND NOT (v_basis#>>'{annual,source}' IS NOT DISTINCT FROM v_source AND (v_basis#>>'{annual,annualKwh}')::numeric IS NOT DISTINCT FROM (p_estimate#>>'{basis,annualKwh}')::numeric)
  AND NOT (v_source='template' AND (v_basis#>>'{settings,templatesApproved}')::boolean IS TRUE AND v_basis->'annual'='null'::jsonb AND v_basis->>'customerType'='private' AND (v_basis->>'templateKwh')::numeric IS NOT DISTINCT FROM (p_estimate#>>'{basis,annualKwh}')::numeric) THEN
  RAISE EXCEPTION 'estimate_annual_basis_required' USING ERRCODE='23514'; END IF;
 v_hash:=encode(sha256(convert_to((p_estimate-'createdAt')::text,'UTF8')),'hex');
 INSERT INTO gridex_billing_source.consumption_estimates(company_id,customer_id,metering_point_id,supply_period_id,contract_id,period_start,period_end,method,source,basis,settings_revision,intervals,estimated_kwh,content_sha256,created_by)
 VALUES(p_company_id,(p_estimate->>'customerId')::uuid,(p_estimate->>'meteringPointId')::uuid,(p_estimate->>'supplyPeriodId')::uuid,(p_estimate->>'contractId')::uuid,v_start,v_end,
  p_estimate->>'method',v_source,coalesce(p_estimate->'basis','{}'::jsonb),(p_estimate->>'settingsRevision')::integer,p_estimate->'intervals',v_total,v_hash,p_actor_user_id)
 ON CONFLICT (company_id,metering_point_id,period_start,period_end,content_sha256) DO NOTHING RETURNING id INTO v_id;
 IF v_id IS NULL THEN SELECT e.id INTO STRICT v_id FROM gridex_billing_source.consumption_estimates e
  WHERE (e.company_id,e.metering_point_id,e.period_start,e.period_end,e.content_sha256)=(p_company_id,(p_estimate->>'meteringPointId')::uuid,v_start,v_end,v_hash); END IF;
 RETURN v_id;
END $$;

-- Underlagets uppskattade rader ska vara exakt den sparade uppskattningens delar över 0 kWh, och bara fylla det som saknas.
CREATE FUNCTION gridex_billing_source.underlay_estimate_basis_v1(p_company uuid,p_underlay jsonb,p_items jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path TO 'pg_catalog' AS $$
DECLARE v_month date; e gridex_billing_source.consumption_estimates%rowtype; v_start timestamptz:=(p_underlay->>'billing_period_start')::timestamptz; v_end timestamptz:=(p_underlay->>'billing_period_end')::timestamptz; v_est tstzmultirange; v_real tstzmultirange; v_system text;
BEGIN
 IF NOT coalesce(p_underlay->>'source_system','') LIKE '%consumption_estimate%' AND NOT coalesce(p_underlay->'payload','{}'::jsonb) ? 'estimate'
  AND NOT EXISTS(SELECT FROM jsonb_array_elements(p_items) i WHERE i.value->>'source_normalized_metering_value_id' IS NULL) THEN RETURN NULL; END IF;
 SELECT * INTO e FROM gridex_billing_source.consumption_estimates x WHERE x.company_id=p_company AND x.id=(p_underlay#>>'{payload,estimate,id}')::uuid;
 IF NOT FOUND OR e.customer_id::text IS DISTINCT FROM p_underlay->>'customer_id' OR e.metering_point_id::text IS DISTINCT FROM p_underlay->>'metering_point_id'
  OR e.supply_period_id::text IS DISTINCT FROM p_underlay->>'supply_period_id' OR e.contract_id::text IS DISTINCT FROM p_underlay->>'contract_id'
  OR (e.period_start,e.period_end) IS DISTINCT FROM (v_start,v_end) OR p_underlay->>'energy_direction' IS DISTINCT FROM 'consumption' THEN
  RAISE EXCEPTION 'billing_underlay_estimate_mismatch' USING ERRCODE='23514'; END IF;
 v_month:=date_trunc('month',v_start AT TIME ZONE 'Europe/Stockholm')::date;
 IF v_month IS DISTINCT FROM make_date((p_underlay->>'underlay_year')::integer,(p_underlay->>'underlay_month')::integer,1) THEN
  RAISE EXCEPTION 'billing_underlay_estimate_mismatch' USING ERRCODE='23514'; END IF;
 -- Förberedelser kan löpa parallellt. Läs om serien när vi har samma lås som hela månadskörningen.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_company::text||':billing-underlay-batch',0));
 -- Svaret kan ha kommit efter att uppskattningen sparades. Lås ärendena
 -- före den sista läsningen så att de inte kan ändras under bindningen.
 PERFORM c.id FROM public.metering_request_cases c
  WHERE (c.company_id,c.customer_id,c.metering_point_id)=(p_company,e.customer_id,e.metering_point_id)
   AND c.environment='production' AND c.period_start<v_end AND c.period_end>v_start
  ORDER BY c.id FOR UPDATE;
 IF gridex_billing_source.estimate_mail_review_v1(p_company,e.customer_id,e.metering_point_id,v_start,v_end) THEN
  RAISE EXCEPTION 'billing_underlay_estimate_mail_review' USING ERRCODE='23514',
   DETAIL=jsonb_build_object('companyId',p_company,'customerId',e.customer_id,'meteringPointId',e.metering_point_id,'estimateId',e.id)::text;
 END IF;
 IF gridex_billing_source.estimate_streak_v1(p_company,e.customer_id,e.metering_point_id,v_month)
   >=(gridex_billing_source.estimate_settings_v1(p_company)->>'maxConsecutiveMonths')::integer THEN
  RAISE EXCEPTION 'billing_underlay_estimate_limit_reached' USING ERRCODE='23514',
   DETAIL=jsonb_build_object('companyId',p_company,'customerId',e.customer_id,'meteringPointId',e.metering_point_id,'estimateId',e.id)::text;
 END IF;
 IF EXISTS((SELECT (i.value->>'period_start')::timestamptz,(i.value->>'period_end')::timestamptz,(i.value->>'quantity_kwh')::numeric FROM jsonb_array_elements(p_items) i WHERE i.value->>'source_normalized_metering_value_id' IS NULL)
   EXCEPT ALL (SELECT (i.value->>'period_start')::timestamptz,(i.value->>'period_end')::timestamptz,(i.value->>'quantity_kwh')::numeric FROM jsonb_array_elements(e.intervals) i WHERE (i.value->>'quantity_kwh')::numeric>0))
  OR EXISTS((SELECT (i.value->>'period_start')::timestamptz,(i.value->>'period_end')::timestamptz,(i.value->>'quantity_kwh')::numeric FROM jsonb_array_elements(e.intervals) i WHERE (i.value->>'quantity_kwh')::numeric>0)
   EXCEPT ALL (SELECT (i.value->>'period_start')::timestamptz,(i.value->>'period_end')::timestamptz,(i.value->>'quantity_kwh')::numeric FROM jsonb_array_elements(p_items) i WHERE i.value->>'source_normalized_metering_value_id' IS NULL))
  OR EXISTS(SELECT FROM jsonb_array_elements(p_items) i WHERE i.value->>'source_normalized_metering_value_id' IS NULL AND ((i.value->>'quantity')::numeric IS DISTINCT FROM (i.value->>'quantity_kwh')::numeric OR i.value->>'unit' IS DISTINCT FROM 'kWh')) THEN
  RAISE EXCEPTION 'billing_underlay_estimate_items_mismatch' USING ERRCODE='23514'; END IF;
 SELECT range_agg(tstzrange((i.value->>'period_start')::timestamptz,(i.value->>'period_end')::timestamptz,'[)')) INTO v_est FROM jsonb_array_elements(e.intervals) i;
 SELECT coalesce(range_agg(tstzrange((i.value->>'period_start')::timestamptz,(i.value->>'period_end')::timestamptz,'[)')),'{}'::tstzmultirange) INTO v_real
 FROM jsonb_array_elements(p_items) i WHERE i.value->>'source_normalized_metering_value_id' IS NOT NULL;
 v_system:=CASE WHEN isempty(v_real) THEN 'consumption_estimate' ELSE 'normalized_metering_values+consumption_estimate' END;
 IF v_est && v_real OR v_est+v_real IS DISTINCT FROM tstzmultirange(tstzrange(v_start,v_end,'[)')) OR p_underlay->>'source_system' IS DISTINCT FROM v_system THEN
  RAISE EXCEPTION 'billing_underlay_estimate_coverage_mismatch' USING ERRCODE='23514'; END IF;
 RETURN jsonb_build_object('id',e.id,'method',e.method,'source',e.source,'kwh',e.estimated_kwh,'contentSha256',e.content_sha256,'settingsRevision',e.settings_revision);
END $$;

-- Ändringarna i de befintliga funktionerna. Varje ställe måste finnas exakt en gång.
CREATE FUNCTION pg_temp.patch(p_function regprocedure,p_pairs text[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text:=pg_get_functiondef(p_function); i integer;
BEGIN
 FOR i IN 1..array_length(p_pairs,1) LOOP
  IF cardinality(string_to_array(d,p_pairs[i][1]))<>2 THEN RAISE EXCEPTION 'estimate_prerequisite_changed: % (%)',p_function,i; END IF;
  d:=replace(d,p_pairs[i][1],p_pairs[i][2]);
 END LOOP;
 EXECUTE d;
END $$;

SELECT pg_temp.patch('public.gridex_store_billing_underlay(uuid,jsonb,jsonb,uuid)',ARRAY[
 ARRAY[$a$ start_at:=(p_underlay->>'billing_period_start')::timestamptz;end_at:=$a$,$b$ PERFORM gridex_billing_source.require_underlay_actor_v1(p_company_id,p_actor_user_id);
 start_at:=(p_underlay->>'billing_period_start')::timestamptz;end_at:=$b$],
 ARRAY['i integer:=0;replaced_id uuid;','i integer:=0;replaced_id uuid;estimate jsonb;all_items jsonb:=p_items;'],
 ARRAY[$a$ IF jsonb_array_length(p_items)=0 OR (SELECT$a$,$b$ -- Uppskattade rader prövas mot den sparade uppskattningen. Resten av funktionen prövar bara riktiga mätvärden.
 estimate:=gridex_billing_source.underlay_estimate_basis_v1(p_company_id,p_underlay,p_items);
 IF estimate IS NOT NULL THEN
  p_items:=coalesce((SELECT jsonb_agg(value) FROM jsonb_array_elements(p_items) WHERE value->>'source_normalized_metering_value_id' IS NOT NULL),'[]'::jsonb);
  total:=(estimate->>'kwh')::numeric;
 END IF;
 IF (jsonb_array_length(p_items)=0 AND estimate IS NULL) OR (SELECT$b$],
 ARRAY[$a$'start',start_at,'end',end_at);
 IF jsonb_array_length($a$,$b$'start',start_at,'end',end_at);
 IF estimate IS NOT NULL THEN source_basis:=source_basis||jsonb_build_object('estimate',estimate); END IF;
 IF jsonb_array_length($b$],
 ARRAY[$a$  IF gridex_billing_source.invoice_stands_v1(p_company_id,u.id) THEN RETURN u.id; END IF;
  -- Rättade$a$,$b$  IF gridex_billing_source.invoice_stands_v1(p_company_id,u.id) THEN RETURN u.id; END IF;
  -- En fakturerad uppskattning byts aldrig mot en ny uppskattning. Den rättas när riktiga värden finns.
  IF estimate IS NOT NULL AND prior.source_basis ? 'estimate' AND gridex_billing_source.underlay_finance_hold_v1(p_company_id,u.id) IS NOT NULL THEN RETURN u.id; END IF;
  -- Rättade$b$],
 ARRAY[$a$prior.source_basis->'values' IS NOT DISTINCT FROM source_basis->'values'$a$,$b$prior.source_basis->'values' IS NOT DISTINCT FROM source_basis->'values' AND prior.source_basis->'estimate' IS NOT DISTINCT FROM source_basis->'estimate'$b$],
 ARRAY[$a$before_source_v2(p_company_id,p_underlay,p_items,p_actor_user_id);
 INSERT$a$,$b$before_source_v2(p_company_id,p_underlay,all_items,p_actor_user_id);
 INSERT$b$]]);

SELECT pg_temp.patch('public.gridex_billing_underlay_item_gate_guard()',ARRAY[
 ARRAY[$a$  if new.source_normalized_metering_value_id is null then raise$a$,$b$  if new.source_normalized_metering_value_id is null and exists (
    select from public.billing_underlays b
    join gridex_billing_source.consumption_estimates e on e.company_id=b.company_id and e.id::text=b.payload#>>'{estimate,id}'
      and e.customer_id=b.customer_id and e.metering_point_id=b.metering_point_id and e.supply_period_id=b.supply_period_id
    where b.id=new.billing_underlay_id and b.company_id=new.company_id and b.source_system in ('consumption_estimate','normalized_metering_values+consumption_estimate')
      and new.source_table='consumption_estimate' and new.period_start>=e.period_start and new.period_end<=e.period_end
  ) then return new; end if;
  if new.source_normalized_metering_value_id is null then raise$b$]]);

SELECT pg_temp.patch('gridex_billing_source.lock_ordinary_invoice_pricing_source_v1(uuid,uuid,boolean)',ARRAY[
 ARRAY[$a$  IF coalesce(cardinality(sources),0)=0 THEN$a$,$b$  IF sources IS NULL AND binding.source_basis ? 'estimate' THEN sources:='{}'; END IF;
  IF cardinality(sources) IS NULL OR (cardinality(sources)=0 AND NOT binding.source_basis ? 'estimate') THEN$b$]]);

SELECT pg_temp.patch('gridex_billing_source.name_replacements_v1(uuid,uuid[],uuid[],uuid)',ARRAY[
 ARRAY[$a$s.source_system='normalized_metering_values'$a$,$b$s.source_system IN ('normalized_metering_values','consumption_estimate','normalized_metering_values+consumption_estimate')$b$]]);

-- Uppskattade rader har inget mätvärde att låsa.
SELECT pg_temp.patch('gridex_billing_source.replace_before_batch_v1(uuid,jsonb,uuid)',ARRAY[
 ARRAY[$a$THEN c->'items' ELSE '[]'::jsonb END) i),$a$,$b$THEN c->'items' ELSE '[]'::jsonb END) i WHERE i.value->>'source_normalized_metering_value_id' IS NOT NULL),$b$]]);
-- En uppskattning med andra datum, till exempel före en flytt, ersätts som ett vanligt månadsunderlag. Villkoret står på två ställen.
DO $$ DECLARE f regprocedure:='gridex_billing_source.replace_before_batch_v1(uuid,jsonb,uuid)'; d text:=pg_get_functiondef(f); old_text text:='(b.source_system=''normalized_metering_values'''; BEGIN
 IF cardinality(string_to_array(d,old_text))<>3 THEN RAISE EXCEPTION 'estimate_prerequisite_changed: %',f; END IF;
 EXECUTE replace(d,old_text,'(b.source_system IN (''normalized_metering_values'',''consumption_estimate'',''normalized_metering_values+consumption_estimate'')');
END $$;

-- En fakturerad uppskattning rättas på nästa faktura och ska inte spärras av att de riktiga värdena kommer. Det gäller även
-- när ett riktigt värde i en delvis uppskattad månad ändras. Annars kunde samma skillnad både rättas och krediteras.
SELECT pg_temp.patch('gridex_billing_source.capture_correction_v1()',ARRAY[
 ARRAY[$a$ ) hit ORDER BY hit.underlay_id$a$,$b$ ) hit WHERE NOT EXISTS(SELECT FROM gridex_billing_source.underlay_bindings e WHERE e.underlay_id=hit.underlay_id AND e.source_basis ? 'estimate'
   AND gridex_billing_source.underlay_finance_hold_v1(new.company_id,e.underlay_id) IS NOT NULL)
 ORDER BY hit.underlay_id$b$]]);
-- Kundens slutliga rättelse har inget journalfört värde, men beslutet ska kunna sparas i samma ärende.
SELECT pg_temp.patch('public.gridex_decide_billing_underlay_correction_v1(uuid,uuid,uuid,text,text,text)',ARRAY[
 ARRAY[$a$ OR NOT (EXISTS(SELECT FROM gridex_billing_source.correction_journal j WHERE (j.company_id,j.underlay_id)=(p_company_id,u.id))$a$,
  $b$ OR NOT (EXISTS(SELECT FROM gridex_billing_source.correction_journal j WHERE (j.company_id,j.underlay_id)=(p_company_id,u.id))
   OR EXISTS(SELECT FROM gridex_billing_source.estimate_corrections c WHERE c.company_id=p_company_id AND c.original_underlay_id=u.id AND c.id::text=t.metadata->>'estimateCorrectionId')$b$]]);
SELECT pg_temp.patch('gridex_billing_source.settle_source_underlay_v1(uuid,uuid,text,text,uuid)',ARRAY[
 ARRAY[$a$WHERE s.company_id=p_company AND s.underlay_id=ANY(review) AND NOT EXISTS$a$,$b$WHERE s.company_id=p_company AND s.underlay_id=ANY(review) AND NOT s.source_basis ? 'estimate' AND NOT EXISTS$b$]]);
SELECT pg_temp.patch('gridex_billing_source.open_correction_task_v1(public.billing_underlays,public.billing_underlays,text)',ARRAY[
 ARRAY[$a$ SELECT to_char(min(lower(r)) AT TIME ZONE 'Europe/Stockholm','YYYY-MM-DD HH24:MI')||' till '||to_char(max(upper(r)) AT TIME ZONE 'Europe/Stockholm','YYYY-MM-DD HH24:MI')
  INTO v_new_period$a$,$b$ IF p_reason IN ('invoiced','exported','locked') AND EXISTS(SELECT FROM gridex_billing_source.underlay_bindings b WHERE b.company_id=p_old.company_id AND b.underlay_id=p_old.id AND b.source_basis ? 'estimate')
  AND NOT EXISTS(SELECT FROM gridex_billing_source.correction_journal j WHERE j.company_id=p_old.company_id AND j.underlay_id=p_old.id) THEN RETURN NULL; END IF;
 SELECT to_char(min(lower(r)) AT TIME ZONE 'Europe/Stockholm','YYYY-MM-DD HH24:MI')||' till '||to_char(max(upper(r)) AT TIME ZONE 'Europe/Stockholm','YYYY-MM-DD HH24:MI')
  INTO v_new_period$b$]]);

-- Rättelser ------------------------------------------------------------------------------------------

-- En krediterad faktura gäller inte längre, varken som original eller som bärare av en rättelse. Fakturan kan ha hunnit
-- krediteras innan beslutet i ärendet är sparat.
CREATE FUNCTION gridex_billing_source.underlay_credited_v1(p_company uuid,p_underlay uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 SELECT EXISTS(SELECT FROM gridex_billing_source.correction_decisions d WHERE d.company_id=p_company AND d.underlay_id=p_underlay AND d.decision='credited')
  OR EXISTS(SELECT FROM public.customer_invoices i WHERE (i.company_id,i.billing_underlay_id)=(p_company,p_underlay) AND i.status='credited')
  OR EXISTS(SELECT FROM gridex_billing_source.grouped_invoice_status_v1(p_company,p_underlay) g WHERE g.status='credited')
$$;

-- Ett belopp räknas som uttaget så länge fakturans pris är låst och underlaget varken är ersatt eller krediterat.
CREATE FUNCTION gridex_billing_source.estimate_correction_applied_v1(p_company uuid,p_original uuid,p_vat_rate numeric) RETURNS numeric
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 SELECT coalesce(sum(a.amount_ex_vat),0) FROM gridex_billing_source.estimate_correction_applications a
 JOIN public.pricing_runs r ON (r.company_id,r.id)=(a.company_id,a.pricing_run_id) AND r.status='locked'
 JOIN public.billing_underlays u ON (u.company_id,u.id)=(r.company_id,r.billing_underlay_id) AND u.billing_block_reason IS DISTINCT FROM 'billing_underlay_replaced'
  AND NOT gridex_billing_source.underlay_credited_v1(u.company_id,u.id)
 WHERE a.company_id=p_company AND a.original_underlay_id=p_original AND a.vat_rate=p_vat_rate
$$;

CREATE FUNCTION gridex_billing_source.correctable_estimate_v1(u public.billing_underlays) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 SELECT gridex_billing_source.is_live_underlay_v1(u)
  AND EXISTS(SELECT FROM gridex_billing_source.underlay_bindings b WHERE b.company_id=u.company_id AND b.underlay_id=u.id AND b.source_basis ? 'estimate')
  AND EXISTS(SELECT FROM public.pricing_runs r WHERE (r.company_id,r.billing_underlay_id)=(u.company_id,u.id) AND r.status='locked')
  AND NOT gridex_billing_source.underlay_credited_v1(u.company_id,u.id)
$$;

-- Vad rättelserna av originalet ska bli tillsammans. Är originalet krediterat eller ersatt debiteras månaden om på riktiga
-- värden. Då ska inget av de tidigare rättelserna finnas kvar, och det som redan är uttaget återförs.
CREATE FUNCTION gridex_billing_source.estimate_correction_target_v1(o public.billing_underlays,p_vat_rate numeric) RETURNS numeric
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 SELECT CASE WHEN gridex_billing_source.correctable_estimate_v1(o) THEN coalesce((SELECT (a.value->>'amountExVat')::numeric
  FROM (SELECT x.amounts FROM gridex_billing_source.estimate_corrections x WHERE x.company_id=o.company_id AND x.original_underlay_id=o.id ORDER BY x.revision DESC LIMIT 1) c
  CROSS JOIN LATERAL jsonb_array_elements(c.amounts) a WHERE (a.value->>'vatRate')::numeric=p_vat_rate),0) ELSE 0 END
$$;

-- Fakturerade uppskattningar som kan rättas, med det låsta priset som ska jämföras.
CREATE FUNCTION public.gridex_read_correctable_estimates_v1(p_company_id uuid,p_before_month text,p_customer_id uuid DEFAULT NULL,p_metering_point_id uuid DEFAULT NULL,p_after_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 PERFORM gridex_billing_source.require_estimate_service_v1();
 IF p_company_id IS NULL OR p_before_month IS NULL OR p_before_month!~'^\d{4}-(0[1-9]|1[0-2])$' THEN RAISE EXCEPTION 'estimate_period_invalid' USING ERRCODE='22023'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(q.entry ORDER BY q.id),'[]'::jsonb) FROM (
  SELECT u.id,jsonb_build_object('underlayId',u.id,'customerId',u.customer_id,'meteringPointId',u.metering_point_id,'supplyPeriodId',u.supply_period_id,'contractId',u.contract_id,
   'periodStart',b.source_basis->>'start','periodEnd',b.source_basis->>'end','billedKwh',u.total_kwh::text,'pricingRunId',r.id,
   'valueKey',(SELECT c.value_key FROM gridex_billing_source.estimate_corrections c WHERE c.company_id=u.company_id AND c.original_underlay_id=u.id ORDER BY c.revision DESC LIMIT 1),
   'lines',(SELECT coalesce(jsonb_agg(jsonb_build_object('amountExVat',l.amount_ex_vat,'vatRate',l.vat_rate,'metadata',l.metadata) ORDER BY l.id),'[]'::jsonb) FROM public.pricing_preview_lines l WHERE (l.company_id,l.pricing_run_id)=(r.company_id,r.id))) AS entry
  FROM public.billing_underlays u JOIN public.pricing_runs r ON (r.company_id,r.billing_underlay_id)=(u.company_id,u.id) AND r.status='locked'
   JOIN gridex_billing_source.underlay_bindings b ON (b.company_id,b.underlay_id)=(u.company_id,u.id)
  WHERE u.company_id=p_company_id AND u.source_system IN ('consumption_estimate','normalized_metering_values+consumption_estimate')
   AND make_date(u.underlay_year,u.underlay_month,1)<(p_before_month||'-01')::date
   AND (p_customer_id IS NULL OR u.customer_id=p_customer_id) AND (p_metering_point_id IS NULL OR u.metering_point_id=p_metering_point_id)
   AND (p_after_id IS NULL OR u.id>p_after_id) AND gridex_billing_source.correctable_estimate_v1(u)
  ORDER BY u.id LIMIT 200) q);
END $$;

CREATE FUNCTION public.gridex_save_estimate_correction_v1(p_company_id uuid,p_original_underlay_id uuid,p_value_ids uuid[],p_value_key text,p_actual_kwh numeric,p_amounts jsonb,p_basis jsonb,p_actor_user_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE u public.billing_underlays%rowtype; b gridex_billing_source.underlay_bindings%rowtype; last gridex_billing_source.estimate_corrections%rowtype; v_time tstzmultirange; v_length interval; v_sum numeric; v_count integer; v_id uuid;
BEGIN
 PERFORM gridex_billing_source.require_estimate_service_v1();
 PERFORM gridex_billing_source.require_underlay_actor_v1(p_company_id,p_actor_user_id);
 PERFORM pg_advisory_xact_lock(hashtextextended('estimate-correction:'||p_company_id::text||':'||p_original_underlay_id::text,0));
 SELECT * INTO u FROM public.billing_underlays x WHERE (x.company_id,x.id)=(p_company_id,p_original_underlay_id) FOR SHARE;
 IF NOT FOUND OR NOT gridex_billing_source.correctable_estimate_v1(u) THEN RAISE EXCEPTION 'estimate_correction_original_unavailable' USING ERRCODE='23514'; END IF;
 SELECT * INTO STRICT b FROM gridex_billing_source.underlay_bindings x WHERE (x.company_id,x.underlay_id)=(p_company_id,u.id);
 IF p_value_key IS NULL OR p_value_key!~'^[0-9a-f]{64}$' OR jsonb_typeof(p_amounts) IS DISTINCT FROM 'array' OR coalesce(cardinality(p_value_ids),0)=0
  OR EXISTS(SELECT FROM jsonb_array_elements(p_amounts) a WHERE jsonb_typeof(a.value->'vatRate') IS DISTINCT FROM 'number' OR jsonb_typeof(a.value->'amountExVat') IS DISTINCT FROM 'number'
    OR (a.value->>'amountExVat')::numeric<>round((a.value->>'amountExVat')::numeric,2) OR (a.value->>'vatRate')::numeric NOT BETWEEN 0 AND 1)
  OR (SELECT count(DISTINCT (a.value->>'vatRate')::numeric) FROM jsonb_array_elements(p_amounts) a)<>jsonb_array_length(p_amounts) THEN
  RAISE EXCEPTION 'estimate_correction_invalid' USING ERRCODE='22023'; END IF;
 -- Bara gällande, godkända värden för samma kund, anläggning och leverans, och för hela perioden utan luckor.
 SELECT count(*),sum(n.quantity_kwh),range_agg(tstzrange(n.period_start,n.period_end,'[)')),sum(n.period_end-n.period_start) INTO v_count,v_sum,v_time,v_length
 FROM public.normalized_metering_values n WHERE n.company_id=p_company_id AND n.id=ANY(p_value_ids) AND n.revision_status='current' AND n.billing_status='billable' AND n.billing_gate_status='eligible'
  AND (n.customer_id,n.metering_point_id,n.supply_period_id)=(u.customer_id,u.metering_point_id,u.supply_period_id) AND n.direction IN ('consumption','net_consumption') AND n.quantity_kwh>=0;
 IF v_count<>cardinality(p_value_ids) OR v_sum IS DISTINCT FROM p_actual_kwh
  OR v_time IS DISTINCT FROM tstzmultirange(tstzrange((b.source_basis->>'start')::timestamptz,(b.source_basis->>'end')::timestamptz,'[)'))
  OR v_length IS DISTINCT FROM (b.source_basis->>'end')::timestamptz-(b.source_basis->>'start')::timestamptz
  OR EXISTS(SELECT FROM jsonb_array_elements(gridex_billing_source.bases_v1(p_company_id,p_value_ids,true,true)) e WHERE gridex_billing_source.basis_entry_v1(e.value)->'qualified' IS DISTINCT FROM 'true'::jsonb
    OR gridex_billing_source.basis_entry_v1(e.value)->'quality' IS DISTINCT FROM 'null'::jsonb OR gridex_billing_source.basis_entry_v1(e.value)->'qualityEstablished' IS DISTINCT FROM 'true'::jsonb) THEN
  RAISE EXCEPTION 'estimate_correction_values_incomplete' USING ERRCODE='23514'; END IF;
 SELECT * INTO last FROM gridex_billing_source.estimate_corrections c WHERE c.company_id=p_company_id AND c.original_underlay_id=u.id ORDER BY c.revision DESC LIMIT 1;
 IF last.value_key=p_value_key THEN RETURN jsonb_build_object('id',last.id,'revision',last.revision,'created',false); END IF;
 INSERT INTO gridex_billing_source.estimate_corrections(company_id,customer_id,original_underlay_id,revision,value_key,billed_kwh,actual_kwh,amounts,basis,created_by)
 VALUES(p_company_id,u.customer_id,u.id,coalesce(last.revision,0)+1,p_value_key,u.total_kwh,p_actual_kwh,p_amounts,coalesce(p_basis,'{}'::jsonb),p_actor_user_id) RETURNING id INTO v_id;
 RETURN jsonb_build_object('id',v_id,'revision',coalesce(last.revision,0)+1,'created',true);
END $$;

-- Kunden har slutat och fått sin sista faktura: ingen kommande faktura kan bära rättelsen. En medarbetare gör slutlig
-- kredit och ny debitering i det befintliga flödet. Högst ett ärende per rättelse.
CREATE FUNCTION public.gridex_open_final_estimate_corrections_v1(p_company_id uuid,p_actor_user_id uuid DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE r record; v_opened integer:=0;
BEGIN
 PERFORM gridex_billing_source.require_estimate_service_v1();
 PERFORM gridex_billing_source.require_underlay_actor_v1(p_company_id,p_actor_user_id);
 IF p_company_id IS NULL THEN RAISE EXCEPTION 'estimate_company_required' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('estimate-final:'||p_company_id::text,0));
 FOR r IN SELECT u.*,c.id AS correction_id,c.actual_kwh FROM public.billing_underlays u
  JOIN LATERAL (SELECT * FROM gridex_billing_source.estimate_corrections x WHERE x.company_id=u.company_id AND x.original_underlay_id=u.id ORDER BY x.revision DESC LIMIT 1) c ON true
  WHERE u.company_id=p_company_id AND gridex_billing_source.correctable_estimate_v1(u)
   AND EXISTS(SELECT FROM jsonb_array_elements(c.amounts) a WHERE (a.value->>'amountExVat')::numeric<>gridex_billing_source.estimate_correction_applied_v1(u.company_id,u.id,(a.value->>'vatRate')::numeric))
   AND NOT EXISTS(SELECT FROM public.customer_operation_tasks t WHERE t.company_id=u.company_id AND t.task_type='billing_underlay_correction_review' AND t.metadata->>'estimateCorrectionId'=c.id::text)
   AND NOT EXISTS(SELECT FROM public.customer_supply_periods s CROSS JOIN LATERAL generate_series(
      greatest(date_trunc('month',s.start_date::timestamp),make_date(u.underlay_year,u.underlay_month,1)::timestamp+interval '1 month'),
      coalesce(s.end_date::timestamp,make_date(u.underlay_year,u.underlay_month,1)::timestamp+interval '100 years'),interval '1 month') m(month)
     WHERE (s.company_id,s.customer_id)=(u.company_id,u.customer_id) AND s.status IN ('active','confirmed_by_grid_owner','ending','ended')
      AND NOT EXISTS(SELECT FROM public.billing_underlays w JOIN public.pricing_runs p ON (p.company_id,p.billing_underlay_id)=(w.company_id,w.id) AND p.status='locked'
       WHERE (w.company_id,w.customer_id)=(u.company_id,u.customer_id) AND make_date(w.underlay_year,w.underlay_month,1)=m.month::date AND gridex_billing_source.is_live_underlay_v1(w)))
  ORDER BY u.id LOOP
  INSERT INTO public.customer_operation_tasks(company_id,customer_id,site_id,metering_point_id,task_type,status,priority,title,description,metadata,created_by,updated_by)
  VALUES(p_company_id,r.customer_id,coalesce(r.customer_site_id,r.site_id),r.metering_point_id,'billing_underlay_correction_review','open','high','Slutlig rättelse av uppskattad förbrukning',
   format('Kunden har slutat och får ingen mer faktura. %s fakturerades på %s kWh, helt eller delvis uppskattat. Riktiga mätvärden visar %s kWh. Kreditera fakturan och debitera om med de riktiga värdena, så får kunden en slutlig rättelse.',
    to_char(make_date(r.underlay_year,r.underlay_month,1),'YYYY-MM'),trim_scale(r.total_kwh),trim_scale(r.actual_kwh)),
   jsonb_build_object('source','billing_underlay_correction','reasonCategory','billing_underlay_correction','reason',coalesce(gridex_billing_source.underlay_finance_hold_v1(p_company_id,r.id),'locked'),'billingUnderlayId',r.id,'correctedUnderlayId',NULL,
    'existingKwh',r.total_kwh,'correctedKwh',r.actual_kwh,'billingYear',r.underlay_year,'billingMonth',r.underlay_month,'nextAction','Kreditera fakturan och debitera om med de riktiga värdena.','estimateCorrectionId',r.correction_id),p_actor_user_id,p_actor_user_id);
  v_opened:=v_opened+1;
 END LOOP;
 RETURN v_opened;
END $$;

-- Rättelserna som hör till underlagets faktura: anläggningens första underlag i månaden, annars kundens första underlag när
-- anläggningen har slutat. Bara ett underlag per månad bär en rättelse. En återföring får ligga på månadens egen omdebitering.
CREATE FUNCTION public.gridex_read_estimate_corrections_for_underlay_v1(p_company_id uuid,p_underlay_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE t public.billing_underlays%rowtype;
BEGIN
 PERFORM gridex_billing_source.require_estimate_service_v1();
 SELECT * INTO t FROM public.billing_underlays x WHERE (x.company_id,x.id)=(p_company_id,p_underlay_id);
 IF NOT FOUND THEN RAISE EXCEPTION 'billing_underlay_not_found_for_tenant' USING ERRCODE='P0002'; END IF;
 IF t.energy_direction<>'consumption' OR t.settlement_type<>'invoice' THEN RETURN '[]'::jsonb; END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('correctionId',c.id,'originalUnderlayId',o.id,'revision',c.revision,'billingMonth',to_char(make_date(o.underlay_year,o.underlay_month,1),'YYYY-MM'),
   'billedKwh',trim_scale(c.billed_kwh)::text,'actualKwh',trim_scale(c.actual_kwh)::text,'partlyApplied',q.applied<>0,'reversal',NOT q.standing,
   'vatRate',q.rate,'remainingExVat',q.target-q.applied) ORDER BY o.underlay_year,o.underlay_month,o.id,q.rate),'[]'::jsonb)
  FROM public.billing_underlays o
  JOIN LATERAL (SELECT * FROM gridex_billing_source.estimate_corrections x WHERE x.company_id=o.company_id AND x.original_underlay_id=o.id ORDER BY x.revision DESC LIMIT 1) c ON true
  CROSS JOIN LATERAL (SELECT r.rate,gridex_billing_source.correctable_estimate_v1(o) AS standing,gridex_billing_source.estimate_correction_target_v1(o,r.rate) AS target,
    gridex_billing_source.estimate_correction_applied_v1(o.company_id,o.id,r.rate) AS applied
   FROM (SELECT (a.value->>'vatRate')::numeric AS rate FROM jsonb_array_elements(c.amounts) a UNION SELECT p.vat_rate FROM gridex_billing_source.estimate_correction_applications p WHERE p.company_id=o.company_id AND p.original_underlay_id=o.id) r) q
  WHERE (o.company_id,o.customer_id)=(p_company_id,t.customer_id) AND o.id<>t.id AND q.target<>q.applied
   AND ((o.underlay_year,o.underlay_month)<(t.underlay_year,t.underlay_month) OR (NOT q.standing AND (o.underlay_year,o.underlay_month)=(t.underlay_year,t.underlay_month)))
   AND ((o.metering_point_id=t.metering_point_id AND NOT EXISTS(SELECT FROM public.billing_underlays w WHERE (w.company_id,w.customer_id,w.metering_point_id,w.underlay_year,w.underlay_month,w.energy_direction)
      =(t.company_id,t.customer_id,t.metering_point_id,t.underlay_year,t.underlay_month,'consumption') AND w.settlement_type='invoice' AND gridex_billing_source.is_live_underlay_v1(w) AND w.id<t.id
      AND NOT EXISTS(SELECT FROM public.pricing_runs p WHERE (p.company_id,p.billing_underlay_id)=(w.company_id,w.id) AND p.status='locked'))) OR (o.metering_point_id<>t.metering_point_id AND
    NOT EXISTS(SELECT FROM public.customer_supply_periods s WHERE (s.company_id,s.customer_id,s.metering_point_id)=(o.company_id,o.customer_id,o.metering_point_id)
     AND s.status IN ('active','confirmed_by_grid_owner','ending','ended') AND (s.end_date IS NULL OR s.end_date>=t.billing_period_start))
    AND NOT EXISTS(SELECT FROM public.billing_underlays w WHERE (w.company_id,w.customer_id,w.underlay_year,w.underlay_month,w.energy_direction)=(t.company_id,t.customer_id,t.underlay_year,t.underlay_month,'consumption')
     AND w.settlement_type='invoice' AND gridex_billing_source.is_live_underlay_v1(w) AND w.id<t.id
      AND NOT EXISTS(SELECT FROM public.pricing_runs p WHERE (p.company_id,p.billing_underlay_id)=(w.company_id,w.id) AND p.status='locked')))));
END $$;

-- När fakturans pris låses tas rättelsen ut. Samma rättelse kan därför inte hamna på två fakturor.
CREATE FUNCTION gridex_billing_source.claim_estimate_corrections_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE l record; o public.billing_underlays%rowtype; c gridex_billing_source.estimate_corrections%rowtype; v_rate numeric; v_left numeric;
BEGIN
 FOR l IN SELECT x.id,x.amount_ex_vat,x.vat_rate,x.metadata->'estimate_correction' AS ref FROM public.pricing_preview_lines x
  WHERE (x.company_id,x.pricing_run_id)=(new.company_id,new.id) AND x.metadata ? 'estimate_correction' ORDER BY x.metadata#>>'{estimate_correction,originalUnderlayId}',x.id LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('estimate-correction:'||new.company_id::text||':'||(l.ref->>'originalUnderlayId'),0));
  SELECT * INTO o FROM public.billing_underlays x WHERE (x.company_id,x.id)=(new.company_id,(l.ref->>'originalUnderlayId')::uuid);
  SELECT * INTO c FROM gridex_billing_source.estimate_corrections x WHERE x.company_id=new.company_id AND x.original_underlay_id=o.id ORDER BY x.revision DESC LIMIT 1;
  v_rate:=l.vat_rate;
  v_left:=gridex_billing_source.estimate_correction_target_v1(o,v_rate)-gridex_billing_source.estimate_correction_applied_v1(new.company_id,o.id,v_rate);
  -- Ett avdrag får delas upp på flera fakturor, ett tillägg tas ut på en gång.
  IF c.id IS NULL OR c.id::text IS DISTINCT FROM l.ref->>'correctionId' OR o.customer_id IS DISTINCT FROM new.customer_id
   OR l.amount_ex_vat=0 OR NOT ((v_left<0 AND l.amount_ex_vat BETWEEN v_left AND 0) OR (v_left>0 AND l.amount_ex_vat=v_left)) THEN
   RAISE EXCEPTION 'estimate_correction_already_applied' USING ERRCODE='23514',DETAIL='Rättelsen har redan tagits ut eller har ändrats.',HINT='Räkna om priset och lås det igen.'; END IF;
  INSERT INTO gridex_billing_source.estimate_correction_applications(company_id,correction_id,original_underlay_id,pricing_run_id,vat_rate,amount_ex_vat)
  VALUES(new.company_id,c.id,o.id,new.id,v_rate,l.amount_ex_vat);
  IF v_left=l.amount_ex_vat AND gridex_billing_source.correctable_estimate_v1(o) THEN
   UPDATE public.customer_operation_tasks t SET status='done',resolved_at=now(),updated_at=now(),metadata=t.metadata||jsonb_build_object('resolvedByEstimateCorrectionId',c.id)
   WHERE t.company_id=new.company_id AND t.task_type='billing_underlay_correction_review' AND t.metadata->>'billingUnderlayId'=o.id::text AND t.status IN ('open','in_progress','blocked','action_required')
    AND NOT EXISTS(SELECT FROM jsonb_array_elements(c.amounts) a WHERE (a.value->>'vatRate')::numeric<>v_rate AND (a.value->>'amountExVat')::numeric<>gridex_billing_source.estimate_correction_applied_v1(new.company_id,o.id,(a.value->>'vatRate')::numeric));
  END IF;
 END LOOP;
 RETURN NULL;
END $$;
CREATE TRIGGER claim_estimate_corrections AFTER UPDATE OF status ON public.pricing_runs
 FOR EACH ROW WHEN (new.status='locked' AND old.status IS DISTINCT FROM 'locked') EXECUTE FUNCTION gridex_billing_source.claim_estimate_corrections_v1();

-- Listan under Mätvärden: var uppskattning används, varför och hur långt rättelsen har kommit.
CREATE FUNCTION public.gridex_list_consumption_estimates_v1(p_company_id uuid,p_customer_id uuid DEFAULT NULL,p_limit integer DEFAULT 200) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE hidden jsonb;
BEGIN
 PERFORM gridex_billing_source.require_estimate_service_v1();
 IF p_company_id IS NULL THEN RAISE EXCEPTION 'estimate_company_required' USING ERRCODE='22023'; END IF;
 hidden:=public.gridex_protected_customer_ids_v1(p_company_id);
 RETURN jsonb_build_object('estimates',(SELECT coalesce(jsonb_agg(q.entry ORDER BY q.y DESC,q.m DESC,q.id),'[]'::jsonb) FROM (
   SELECT u.id,u.underlay_year y,u.underlay_month m,jsonb_build_object('underlayId',u.id,'customerId',u.customer_id,'customerName',CASE WHEN hidden ? k.id::text THEN 'Begränsade uppgifter' ELSE coalesce(nullif(k.company_name,''),nullif(k.full_name,''),k.customer_number) END,
    'meteringPoint',CASE WHEN hidden ? k.id::text THEN '—' ELSE p.metering_point_id END,'billingMonth',to_char(make_date(u.underlay_year,u.underlay_month,1),'YYYY-MM'),'method',e.method,'source',e.source,'estimatedKwh',e.estimated_kwh,'totalKwh',u.total_kwh,
    'invoiced',gridex_billing_source.underlay_finance_hold_v1(u.company_id,u.id) IS NOT NULL,'actualKwh',c.actual_kwh,
    'corrected',c.id IS NOT NULL AND NOT EXISTS(SELECT FROM jsonb_array_elements(c.amounts) a WHERE (a.value->>'amountExVat')::numeric<>gridex_billing_source.estimate_correction_applied_v1(u.company_id,u.id,(a.value->>'vatRate')::numeric))) AS entry
   FROM public.billing_underlays u JOIN gridex_billing_source.underlay_bindings b ON b.underlay_id=u.id AND b.company_id=u.company_id AND b.source_basis ? 'estimate'
   JOIN gridex_billing_source.consumption_estimates e ON e.company_id=u.company_id AND e.id=(b.source_basis#>>'{estimate,id}')::uuid
   JOIN public.customers k ON k.id=u.customer_id AND k.company_id=u.company_id JOIN public.metering_points p ON p.id=u.metering_point_id AND p.company_id=u.company_id
   LEFT JOIN LATERAL (SELECT * FROM gridex_billing_source.estimate_corrections x WHERE x.company_id=u.company_id AND x.original_underlay_id=u.id ORDER BY x.revision DESC LIMIT 1) c ON true
   WHERE u.company_id=p_company_id AND (p_customer_id IS NULL OR u.customer_id=p_customer_id) AND gridex_billing_source.is_live_underlay_v1(u)
   ORDER BY u.underlay_year DESC,u.underlay_month DESC,u.id LIMIT least(greatest(p_limit,1),500)) q),
  'missing',(SELECT coalesce(jsonb_agg(jsonb_build_object('taskId',t.id,'customerId',t.customer_id,'meteringPointId',t.metering_point_id,'customerName',CASE WHEN hidden ? k.id::text THEN 'Begränsade uppgifter' ELSE coalesce(nullif(k.company_name,''),nullif(k.full_name,''),k.customer_number) END,
    'meteringPoint',CASE WHEN hidden ? k.id::text THEN '—' ELSE p.metering_point_id END,'billingMonth',t.metadata->>'billingMonth','templateKwh',t.metadata->'templateKwh','unconfirmedKwh',t.metadata->'unconfirmedKwh','type',t.task_type,'description',
     CASE WHEN hidden ? k.id::text THEN CASE t.task_type
      WHEN 'metering_reminder_required' THEN 'Påminn nätägaren om mätvärden.'
      WHEN 'annual_consumption_missing' THEN 'Ange eller bekräfta årsförbrukningen.'
      ELSE 'Kontakta nätägaren. Mätvärden saknas för flera månader i rad.' END ELSE t.description END) ORDER BY t.created_at,t.id),'[]'::jsonb)
   FROM public.customer_operation_tasks t JOIN public.customers k ON k.id=t.customer_id AND k.company_id=t.company_id JOIN public.metering_points p ON p.id=t.metering_point_id AND p.company_id=t.company_id
   WHERE t.company_id=p_company_id AND (p_customer_id IS NULL OR t.customer_id=p_customer_id) AND t.task_type IN ('annual_consumption_missing','metering_reminder_required','metering_estimate_limit_reached')
    AND t.status IN ('open','in_progress','blocked','action_required')));
END $$;

DO $$ DECLARE f regprocedure; BEGIN
 FOR f IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE (n.nspname='gridex_billing_source' AND p.proname IN (
   'verified_annual_source_v1','estimate_mail_review_v1','estimate_streak_v1','require_underlay_actor_v1','underlay_credited_v1','reject_estimate_mutation_v1','estimate_correction_target_v1','require_estimate_service_v1','estimate_settings_v1','require_estimate_point_v1','open_estimate_task_v1','underlay_estimate_basis_v1','estimate_correction_applied_v1','correctable_estimate_v1','claim_estimate_corrections_v1'))
  OR (n.nspname='public' AND p.proname IN ('gridex_read_estimate_settings_v1','gridex_save_estimate_settings_v1','gridex_save_annual_consumption_v1','gridex_read_estimate_basis_v1','gridex_request_annual_consumption_v1',
   'gridex_save_consumption_estimate_v1','gridex_read_correctable_estimates_v1','gridex_save_estimate_correction_v1','gridex_open_final_estimate_corrections_v1','gridex_read_estimate_corrections_for_underlay_v1','gridex_list_consumption_estimates_v1')) LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',f);
  IF f::text NOT LIKE 'gridex_billing_source.%' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',f); END IF;
 END LOOP;
END $$;

-- Filen skapar läsare av meddelandereferenser. Räkna om registret över äldre referenser sist, som provet kräver.
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
