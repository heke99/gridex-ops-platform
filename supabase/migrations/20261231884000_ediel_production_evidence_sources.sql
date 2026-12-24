-- 1.16e. Var bevisen för produktion kommer ifrån (ägarens beslut).
--
-- * AGT läses ur det aktörstest som en superadmin har godkänt för bolaget.
-- * SHADOW_PRODUCTION är den godkända provkörningen.
-- * LIVE_TENANT_INTEGRITY mäter systemet själv när bolaget godkänns. Går det inte att mäta är beviset inte uppfyllt.
-- * TGT och RESTORE_REPLAY gäller hela plattformen. De registreras en gång av en superadmin. Ett bevis som har sparats för ett
--   bolag blir inte ett plattformsbevis.
-- * LIMITED_PILOT är inte längre ett krav.
-- Inget annat krav ändras, och ett bevis som saknas eller har gått ut stoppar som förut.
SET lock_timeout = '5s';

DO $migration$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public.canonical_ediel_production_evidence_readiness(uuid)', 'd2f8c1c3794df3b5d06705936f31587c'),
    ('public.gridex_company_go_live_readiness(uuid)', '0c86ba3ddacecb3ff2d485c2e3ab06f8'),
    ('public.ediel_record_company_gate_readiness_v1(uuid,text,text,uuid)', '0074da52a4dd0b5b9f9e0af32c4c27bb'),
    ('public.ediel_record_scoped_capability_evidence_v1(uuid,uuid,uuid,text,text,text,text,uuid,text,text,text,uuid[],timestamp with time zone)', '0c355038b9c31406300e3b92bec097cd'),
    ('public.canonical_transition_ediel_production(uuid,text,bigint,uuid,uuid,uuid,text,uuid,text)', '9160258b9d948ee72678ef014debd950')) x(routine, known) LOOP
    IF (SELECT md5(p.prosrc) FROM pg_catalog.pg_proc p WHERE p.oid = to_regprocedure(r.routine)) IS DISTINCT FROM r.known THEN
      RAISE EXCEPTION 'production_evidence_predecessor_required:%', r.routine USING ERRCODE = '55000';
    END IF;
  END LOOP;
END $migration$;

-- Plattformens bevis. Tabellen har inget bolag och kan bara innehålla de två typer som gäller plattformen.
CREATE TABLE gridex_ediel_readiness.platform_evidence (
  position bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  evidence_type text NOT NULL CHECK (evidence_type IN ('TGT', 'RESTORE_REPLAY')),
  decision text NOT NULL CHECK (decision IN ('approved', 'revoked')),
  engine_schema_version text NOT NULL,
  external_reference text,
  document_reference text,
  tested_at timestamptz,
  valid_until timestamptz,
  reason text,
  decided_by uuid NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT now(),
  CHECK (CASE decision WHEN 'revoked' THEN nullif(btrim(reason), '') IS NOT NULL ELSE
    nullif(btrim(external_reference), '') IS NOT NULL AND nullif(btrim(document_reference), '') IS NOT NULL AND tested_at IS NOT NULL
    AND isfinite(tested_at) AND tested_at <= decided_at AND (valid_until IS NULL OR (isfinite(valid_until) AND valid_until > decided_at)) END)
);
ALTER TABLE gridex_ediel_readiness.platform_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_ediel_readiness.platform_evidence FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_ediel_readiness.platform_evidence FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION gridex_ediel_readiness.platform_evidence_append_only_v1() RETURNS trigger LANGUAGE plpgsql SET search_path TO 'pg_catalog' AS $$
BEGIN RAISE EXCEPTION 'platform_evidence_is_append_only' USING ERRCODE = '42501'; END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.platform_evidence_append_only_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER platform_evidence_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON gridex_ediel_readiness.platform_evidence
FOR EACH STATEMENT EXECUTE FUNCTION gridex_ediel_readiness.platform_evidence_append_only_v1();

-- Registrerar eller återkallar ett plattformsbevis. Bara en superadmin. Raden är revisionsspåret och kan inte ändras.
CREATE FUNCTION public.ediel_register_platform_evidence_v1(p_actor_user_id uuid, p_evidence_type text, p_decision text, p_external_reference text,
  p_document_reference text, p_tested_at timestamptz, p_valid_until timestamptz, p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE saved uuid;
BEGIN
 IF NOT coalesce(gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id), false) THEN RAISE EXCEPTION 'ediel_platform_evidence_forbidden' USING ERRCODE = '42501'; END IF;
 INSERT INTO gridex_ediel_readiness.platform_evidence(evidence_type, decision, engine_schema_version, external_reference, document_reference, tested_at, valid_until, reason, decided_by)
 VALUES (p_evidence_type, p_decision, public.canonical_current_ediel_engine_schema_version(), nullif(btrim(p_external_reference), ''), nullif(btrim(p_document_reference), ''),
  p_tested_at, p_valid_until, nullif(btrim(p_reason), ''), p_actor_user_id) RETURNING id INTO saved;
 RETURN saved;
END $$;
REVOKE ALL ON FUNCTION public.ediel_register_platform_evidence_v1(uuid,text,text,text,text,timestamptz,timestamptz,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_register_platform_evidence_v1(uuid,text,text,text,text,timestamptz,timestamptz,text) TO service_role;

-- Samma kontroller som scripts/sql/verify-live-tenant-integrity.sql. Ändrar inget. Ett fel i mätningen räknas som underkänt.
CREATE FUNCTION gridex_ediel_readiness.measure_tenant_integrity_v1() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE faults text[] := '{}'; name text; ready boolean; fingerprint text; blockers text[]; found text[];
BEGIN
 FOREACH name IN ARRAY ARRAY['customers','customer_sites','metering_points','customer_contracts','ediel_messages','ediel_outbox','metering_values',
   'billing_underlays','customer_invoices','grid_owner_information_requests','manual_email_outbox'] LOOP
  IF NOT EXISTS (SELECT FROM pg_class c WHERE c.oid = to_regclass('public.' || name) AND c.relrowsecurity AND c.relforcerowsecurity) THEN
   faults := faults || ('rls_missing:' || name);
  END IF;
 END LOOP;
 IF EXISTS (SELECT FROM public.ediel_messages WHERE company_id IS NULL) THEN faults := faults || 'tenantless_rows:ediel_messages'::text; END IF;
 IF EXISTS (SELECT FROM public.ediel_outbox WHERE company_id IS NULL) THEN faults := faults || 'tenantless_rows:ediel_outbox'::text; END IF;
 IF EXISTS (SELECT FROM public.billing_underlays WHERE company_id IS NULL) THEN faults := faults || 'tenantless_rows:billing_underlays'::text; END IF;
 SELECT v.is_ready, v.schema_fingerprint, v.blocking_issues INTO ready, fingerprint, blockers FROM public.gridex_runtime_schema_capabilities_v3 v;
 IF ready IS NOT TRUE OR fingerprint IS NULL OR fingerprint !~ '^[a-f0-9]{64}$' OR cardinality(coalesce(blockers, '{}')) > 0 THEN
  faults := faults || ('runtime_schema_not_ready:' || coalesce(array_to_string(blockers, ','), ''));
 END IF;
 IF to_regprocedure('public.resolve_canonical_ediel_rule_pack(text,text,text,text,text,date)') IS NULL THEN faults := faults || 'function_missing:resolve_canonical_ediel_rule_pack'::text; END IF;
 IF to_regprocedure('public.gridex_claim_billing_automation_jobs(text,integer)') IS NULL THEN faults := faults || 'function_missing:gridex_claim_billing_automation_jobs'::text; END IF;
 SELECT array_agg(DISTINCT 'broad_grant:' || c.relname ORDER BY 'broad_grant:' || c.relname) INTO found
 FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) g
 WHERE c.oid IN (SELECT to_regclass('public.' || t) FROM unnest(ARRAY['ediel_messages','ediel_outbox','metering_values','billing_underlays','customer_invoices']) t)
  AND g.grantee IN (SELECT 0::oid UNION ALL SELECT r.oid FROM pg_roles r WHERE r.rolname IN ('anon', 'authenticated'))
  AND g.privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER');
 faults := faults || coalesce(found, '{}');
 RETURN jsonb_build_object('passed', cardinality(faults) = 0, 'measuredAt', now(), 'faults', to_jsonb(faults));
EXCEPTION WHEN OTHERS THEN
 RETURN jsonb_build_object('passed', false, 'measuredAt', now(), 'faults', jsonb_build_array('could_not_run'));
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.measure_tenant_integrity_v1() FROM PUBLIC, anon, authenticated, service_role;

-- De fem bevisen för ett bolag, med källa. p_approving: bolaget ska godkännas nu, och allt prövas mot dagens uppgifter.
-- Annars gäller provkörningen och mätningen från godkännandet. Plattformsbevisen prövas alltid mot det som gäller nu.
CREATE FUNCTION gridex_ediel_readiness.production_evidence_v1(p_company_id uuid, p_approving boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
 items jsonb := '[]'; s public.ediel_production_state%rowtype; run public.ediel_go_live_events%rowtype; p gridex_ediel_readiness.platform_evidence%rowtype;
 measured jsonb; tests jsonb; wanted text; status text; snapshot uuid; retest boolean;
BEGIN
 SELECT x.* INTO s FROM public.ediel_production_state x WHERE x.company_id = p_company_id;

 FOREACH wanted IN ARRAY ARRAY['TGT', 'RESTORE_REPLAY'] LOOP
  SELECT x.* INTO p FROM gridex_ediel_readiness.platform_evidence x
   WHERE x.evidence_type = wanted AND x.engine_schema_version = public.canonical_current_ediel_engine_schema_version() ORDER BY x.position DESC LIMIT 1;
  status := CASE WHEN p.id IS NULL THEN 'missing' WHEN p.decision <> 'approved' THEN 'revoked' WHEN p.valid_until <= now() THEN 'expired' ELSE 'met' END;
  items := items || jsonb_build_object('type', wanted, 'status', status, 'source', 'platform', 'reference', p.external_reference, 'document', p.document_reference,
   'testedAt', p.tested_at, 'approvedAt', p.decided_at, 'validUntil', p.valid_until, 'faults', '[]'::jsonb);
 END LOOP;

 SELECT jsonb_agg(jsonb_build_object('actorRole', t.actor_role, 'messageFamily', t.message_family) ORDER BY t.actor_role, t.message_family) INTO tests
  FROM gridex_ediel_readiness.approved_actor_tests_v1(p_company_id) t;
 -- Ett bolag i drift som måste göra om sitt test får fortsatt sända kvittenser. Affärsmeddelanden stoppas var för sig
 -- (ediel_require_scoped_capability_for_message_v1) tills ett nytt test är godkänt.
 retest := tests IS NULL AND NOT p_approving AND EXISTS(SELECT FROM public.ediel_agt_readiness a WHERE a.company_id = p_company_id AND a.message_family IN ('PRODAT', 'UTILTS')
  AND coalesce(a.evidence_approved_at, a.previously_approved_at) IS NOT NULL);
 items := items || jsonb_build_object('type', 'AGT', 'status', CASE WHEN tests IS NULL AND NOT retest THEN 'missing' ELSE 'met' END, 'source', 'actor_test', 'tests', coalesce(tests, '[]'),
  'faults', CASE WHEN retest THEN '["actor_test_must_be_renewed"]' ELSE '[]' END::jsonb);

 IF p_approving THEN
  SELECT x.id INTO snapshot FROM public.ediel_configuration_snapshots x WHERE x.company_id = p_company_id ORDER BY x.snapshot_version DESC LIMIT 1;
  SELECT e.* INTO run FROM public.ediel_go_live_events e WHERE e.company_id = p_company_id AND e.event_type = 'production_dry_run' ORDER BY e.created_at DESC, e.id DESC LIMIT 1;
  status := CASE WHEN run.id IS NULL THEN 'missing' WHEN run.to_status IS NULL OR run.to_status NOT IN ('allowed', 'warning') THEN 'failed'
   WHEN coalesce(run.is_stale, false) OR run.configuration_snapshot_id IS DISTINCT FROM snapshot OR coalesce(run.expires_at, run.created_at + interval '24 hours') <= now() THEN 'expired' ELSE 'met' END;
 ELSE
  SELECT e.* INTO run FROM public.ediel_go_live_events e WHERE e.id = s.dry_run_id AND e.company_id = p_company_id AND e.event_type = 'production_dry_run';
  status := CASE WHEN run.id IS NULL THEN 'missing' WHEN run.to_status IS NULL OR run.to_status NOT IN ('allowed', 'warning') THEN 'failed' ELSE 'met' END;
 END IF;
 items := items || jsonb_build_object('type', 'SHADOW_PRODUCTION', 'status', status, 'source', 'dry_run', 'reference', run.id, 'testedAt', run.created_at, 'faults', '[]'::jsonb);

 IF NOT p_approving THEN
  SELECT e.metadata INTO measured FROM public.ediel_go_live_events e WHERE e.company_id = p_company_id AND e.event_type = 'production_tenant_integrity_measured'
   AND e.created_at >= s.approved_at ORDER BY e.created_at DESC, e.id DESC LIMIT 1;
 END IF;
 -- Ett bolag som gick i drift innan mätningen fanns mäts nu.
 measured := coalesce(measured, gridex_ediel_readiness.measure_tenant_integrity_v1());
 items := items || jsonb_build_object('type', 'LIVE_TENANT_INTEGRITY', 'status', CASE WHEN measured->'passed' = 'true' THEN 'met' ELSE 'failed' END, 'source', 'measured',
  'testedAt', measured->'measuredAt', 'faults', coalesce(measured->'faults', '[]'));
 RETURN items;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.production_evidence_v1(uuid,boolean) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION gridex_ediel_readiness.evidence_summary_v1(p_items jsonb) RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
 SELECT jsonb_build_object(
  'ready', count(*) FILTER (WHERE i->>'status' = 'met') = 5 AND count(*) = 5,
  -- Provkörningen görs efter kontrollen. Kontrollen får därför inte kräva den.
  'ready_for_dry_run', count(*) FILTER (WHERE i->>'status' = 'met' OR i->>'type' = 'SHADOW_PRODUCTION') = 5 AND count(*) = 5,
  'engine_schema_version', public.canonical_current_ediel_engine_schema_version(), 'pilot_required', false,
  'passed', coalesce(jsonb_agg(i->>'type' ORDER BY i->>'type') FILTER (WHERE i->>'status' = 'met'), '[]'),
  'missing', coalesce(jsonb_agg(i->>'type' ORDER BY i->>'type') FILTER (WHERE i->>'status' <> 'met'), '[]'), 'items', p_items)
 FROM jsonb_array_elements(p_items) i
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.evidence_summary_v1(jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Samma svar som förut, plus källan för varje bevis. Används av kontrollen, aktiveringen och varje sändning.
CREATE OR REPLACE FUNCTION public.canonical_ediel_production_evidence_readiness(p_company_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
 SELECT gridex_ediel_readiness.evidence_summary_v1(gridex_ediel_readiness.production_evidence_v1(p_company_id,
  NOT EXISTS(SELECT FROM public.ediel_production_state s WHERE s.company_id = p_company_id AND s.state = 'live')))
$$;
REVOKE ALL ON FUNCTION public.canonical_ediel_production_evidence_readiness(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.canonical_ediel_production_evidence_readiness(uuid) TO service_role;

CREATE FUNCTION pg_temp.replace_once(p_routine text, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE definition text := pg_catalog.pg_get_functiondef(p_routine::regprocedure);
BEGIN
  IF (length(definition) - length(replace(definition, p_old, ''))) / length(p_old) <> 1 THEN
    RAISE EXCEPTION 'production_evidence_predecessor_required:%', p_routine USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition, p_old, p_new);
END $$;

DO $migration$
DECLARE
  transition CONSTANT text := 'public.canonical_transition_ediel_production(uuid,text,bigint,uuid,uuid,uuid,text,uuid,text)';
BEGIN
  -- Deklarationen först. Varje byte skapar funktionen på nytt, och Postgres kontrollerar innehållet varje gång.
  PERFORM pg_temp.replace_once(transition, $old$  v_result jsonb;
begin
$old$, $new$  v_result jsonb;
  v_evidence jsonb;
begin
$new$);
  -- Vid godkännandet prövas allt mot dagens uppgifter, och mätningen sparas tillsammans med övergången.
  PERFORM pg_temp.replace_once(transition, $old$    if coalesce((public.canonical_ediel_production_evidence_readiness(p_company_id)->>'ready')::boolean, false) is not true then
      raise exception 'ediel_production_evidence_not_ready:%', public.canonical_ediel_production_evidence_readiness(p_company_id)->'missing';
    end if;
$old$, $new$    v_evidence := gridex_ediel_readiness.evidence_summary_v1(gridex_ediel_readiness.production_evidence_v1(p_company_id, true));
    if coalesce((v_evidence->>'ready')::boolean, false) is not true then
      raise exception 'ediel_production_evidence_not_ready:%', v_evidence->'missing';
    end if;
$new$);
  PERFORM pg_temp.replace_once(transition, $old$  perform set_config('gridex.ediel_production_going_live', '', true);
$old$, $new$  perform set_config('gridex.ediel_production_going_live', '', true);
  if p_target_state = 'live' then
    insert into public.ediel_go_live_events(company_id, event_type, to_status, actor_user_id, readiness_check_id, configuration_snapshot_id, metadata)
    select p_company_id, 'production_tenant_integrity_measured', 'passed', p_actor_user_id, p_readiness_check_id, p_configuration_snapshot_id,
      jsonb_build_object('passed', true, 'measuredAt', i->'testedAt', 'faults', '[]'::jsonb, 'stateVersion', v_result->'state_version', 'evidence', v_evidence->'items')
    from jsonb_array_elements(v_evidence->'items') i where i->>'type' = 'LIVE_TENANT_INTEGRITY';
  end if;
$new$);
  PERFORM pg_temp.replace_once('public.gridex_company_go_live_readiness(uuid)', $old$(v_evidence ->> 'ready')::boolean$old$, $new$(v_evidence ->> 'ready_for_dry_run')::boolean$new$);
  -- LIMITED_PILOT är inte längre ett krav.
  PERFORM pg_temp.replace_once('public.ediel_record_company_gate_readiness_v1(uuid,text,text,uuid)', $old$  IF p_environment = 'production' THEN
    SELECT EXISTS (SELECT FROM public.ediel_messages m WHERE m.company_id = p_company_id AND m.environment = 'production'
      AND m.direction = 'outbound' AND m.status = 'sent') INTO pilot_required;
    IF pilot_required THEN
      SELECT EXISTS (SELECT FROM public.ediel_certification_evidence e WHERE e.company_id = p_company_id AND e.environment = 'production'
        AND e.evidence_type = 'LIMITED_PILOT' AND e.status = 'passed' AND (e.valid_until IS NULL OR e.valid_until > now())
        AND e.metadata->>'writer' = 'limited_pilot_v1') INTO ok;
      checks := checks || jsonb_build_object('id', 'limited_pilot', 'ok', ok, 'action', 'record_limited_pilot_evidence');
    END IF;
  END IF;
$old$, '');
  PERFORM pg_temp.replace_once('public.ediel_record_company_gate_readiness_v1(uuid,text,text,uuid)', ' pilot_required boolean;', '');
  PERFORM pg_temp.replace_once('public.ediel_record_scoped_capability_evidence_v1(uuid,uuid,uuid,text,text,text,text,uuid,text,text,text,uuid[],timestamp with time zone)',
    $old$ IF EXISTS(SELECT FROM public.ediel_messages WHERE company_id=p_company_id AND environment='production' AND direction='outbound' AND message_family=p_family AND message_code=p_code AND status='sent') THEN required:=required||'LIMITED_PILOT'::text; END IF;
$old$, '');
END $migration$;
DROP FUNCTION pg_temp.replace_once(text,text,text);
