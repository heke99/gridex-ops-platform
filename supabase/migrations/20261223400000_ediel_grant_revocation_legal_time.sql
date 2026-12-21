-- r443 rad 194 (E20): återkallelsens juridiska tid och källa. revoked_at visar bara när
-- systemet stoppade åtkomsten, så fördröjningen mot den juridiska tidpunkten gick inte
-- att räkna ut. Framåtmigrering:
-- - ediel_grant_revocation_bases: högst en rad per återkallat tillstånd med juridisk
--   tidpunkt, handlingen den bygger på och vem som registrerade den. Raden ändras aldrig.
--   Egen tabell med avsikt: hela raden och kolumnlistan i ediel_data_access_grants ingår i
--   sparade bevis och fingeravtryck (gridex_ediel_ack_replay.current_service_grant_set_v2,
--   gridex_ediel_readiness.capture). Nya kolumner där skulle ogiltigförklara dem;
-- - ediel_service_administration_command_v1 är identisk med supabase/schema.sql utöver
--   grenen revoke_grant: den tar emot de två uppgifterna i `fields`, vid återkallelsen
--   eller i efterhand. Uppgifterna är frivilliga, så saknat underlag kan aldrig fördröja
--   att åtkomsten stoppas. En framtida tidpunkt nekas: källan anger inte att en
--   återkallelse får registreras i förväg;
-- - äldre återkallelser fylls inte i. Deras juridiska tid är okänd.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE TABLE IF NOT EXISTS public.ediel_grant_revocation_bases (
  grant_id uuid PRIMARY KEY REFERENCES public.ediel_data_access_grants (id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies (id) ON DELETE CASCADE,
  effective_at timestamptz NOT NULL CHECK (isfinite(effective_at)),
  source_reference text NOT NULL CHECK (source_reference = btrim(source_reference) AND length(source_reference) BETWEEN 1 AND 500),
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ediel_grant_revocation_bases_company_idx ON public.ediel_grant_revocation_bases (company_id);

COMMENT ON TABLE public.ediel_grant_revocation_bases IS 'E20: when a revocation took legal effect according to its source. ediel_data_access_grants.revoked_at is when this system stopped access; the difference is the delay. Written only by ediel_service_administration_command_v1, never changed.';

-- Som ediel_data_access_grants: ingen sessionsläsning, bara tjänstens läsväg.
ALTER TABLE public.ediel_grant_revocation_bases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ediel_grant_revocation_bases FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ediel_grant_revocation_bases FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.ediel_grant_revocation_bases TO service_role;
DROP POLICY IF EXISTS ediel_grant_revocation_bases_company_guard ON public.ediel_grant_revocation_bases;
CREATE POLICY ediel_grant_revocation_bases_company_guard ON public.ediel_grant_revocation_bases
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (public.gridex_can_read_company(company_id)) WITH CHECK (public.gridex_can_read_company(company_id));
DROP POLICY IF EXISTS ediel_grant_revocation_bases_service ON public.ediel_grant_revocation_bases;
CREATE POLICY ediel_grant_revocation_bases_service ON public.ediel_grant_revocation_bases
  AS PERMISSIVE FOR ALL TO service_role USING (true) WITH CHECK (true);

INSERT INTO public.platform_table_classification (table_name, kind, rationale, null_company_meaning, classified_by)
VALUES ('ediel_grant_revocation_bases', 'tenant',
  'Återkallelsens juridiska tid och källa per tillstånd (E20); company_id är bolaget som gav tillståndet.', NULL,
  'migration:20261223400000')
ON CONFLICT (table_name) DO NOTHING;

-- Ersätt bara den fångade kroppen eller kör om på denna migrerings resultat.
DO $pin$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc
    WHERE oid = 'public.ediel_service_administration_command_v1(uuid,uuid,jsonb)'::regprocedure
      AND prosecdef
      AND encode(sha256(convert_to(prosrc, 'UTF8')), 'hex') IN (
        '5c0863421c04d31722d02cbfd0c8c7b9d60f2a87dd7a674d21b2628fafd6bec0',
        '0bd2dd31bf69730b0484e59c84cbb2d2f8103aec44979d47ce73f406bea4d275')
  ) THEN
    RAISE EXCEPTION 'ediel_grant_revocation_prerequisite_changed' USING ERRCODE = '55000';
  END IF;
END
$pin$;

CREATE OR REPLACE FUNCTION public.ediel_service_administration_command_v1(p_company_id uuid, p_actor_user_id uuid, p_input jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE action text;v_command_id uuid;fields jsonb;allowed text[];a public.ediel_service_assignments%rowtype;g public.ediel_data_access_grants%rowtype;
 n_a public.ediel_service_assignments%rowtype;n_e public.ediel_service_evidence%rowtype;n_g public.ediel_data_access_grants%rowtype;
 prior gridex_service_administration.commands%rowtype;result jsonb;expected_version bigint;detail_text text;message_text text;l public.ediel_assignment_permission_links%rowtype;permission public.metering_permissions%rowtype;
 b public.ediel_grant_revocation_bases%rowtype;n_b public.ediel_grant_revocation_bases%rowtype;
BEGIN
 PERFORM gridex_service_permission.lock_request_writer_v1();
 PERFORM u.id FROM public.user_profiles u WHERE u.id=p_actor_user_id FOR SHARE;
 PERFORM m.user_id FROM public.company_memberships m WHERE m.company_id=p_company_id AND m.user_id=p_actor_user_id FOR SHARE;
 IF p_company_id IS NULL OR p_actor_user_id IS NULL OR NOT EXISTS(SELECT FROM public.user_profiles u WHERE u.id=p_actor_user_id AND u.user_status='active') OR NOT EXISTS(SELECT FROM public.company_memberships m WHERE m.company_id=p_company_id AND m.user_id=p_actor_user_id AND m.status='active' AND m.is_active AND m.accepted_at IS NOT NULL) OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'metering.write') IS NOT TRUE THEN RAISE EXCEPTION 'ediel_service_administration_actor_forbidden' USING ERRCODE='42501';END IF;
 IF jsonb_typeof(p_input) IS DISTINCT FROM 'object' OR EXISTS(SELECT FROM jsonb_object_keys(p_input) k WHERE k NOT IN ('action','commandId','assignmentId','expectedVersion','grantId','expectedGrantVersion','fields')) THEN RAISE EXCEPTION 'ediel_service_command_shape_required';END IF;
 action:=p_input->>'action';v_command_id:=(p_input->>'commandId')::uuid;fields:=coalesce(p_input->'fields','{}');
 IF v_command_id IS NULL OR (action IN ('create_assignment','stage_evidence','create_grant','revoke_grant','approve_assignment','publish_grant')) IS NOT TRUE OR jsonb_typeof(fields) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'ediel_service_command_shape_required';END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ediel_service_command:'||v_command_id::text,0));
 SELECT * INTO prior FROM gridex_service_administration.commands c WHERE c.command_id=v_command_id FOR SHARE;
 IF FOUND THEN IF prior.company_id IS DISTINCT FROM p_company_id OR prior.actor_user_id IS DISTINCT FROM p_actor_user_id OR prior.input IS DISTINCT FROM p_input THEN RAISE EXCEPTION 'ediel_service_command_scope_conflict';END IF;RETURN prior.result;END IF;
 IF action='create_assignment' THEN
  IF p_input ? 'assignmentId' OR p_input ? 'expectedVersion' OR p_input ? 'grantId' THEN RAISE EXCEPTION 'ediel_service_create_scope_invalid';END IF;
  allowed:=ARRAY['beneficiary_company_id','provider_actor_id','actor_profile_id','customer_id','dso_actor_id','environment','mode','purpose','object_ids','product_ids','field_sets','data_start','data_end','valid_from','valid_to'];
  IF EXISTS(SELECT FROM jsonb_object_keys(fields) k WHERE NOT(k=ANY(allowed))) THEN RAISE EXCEPTION 'ediel_service_assignment_field_forbidden';END IF;
  n_a:=jsonb_populate_record(NULL::public.ediel_service_assignments,fields);
  -- These are administrative draft ownership checks; they grant no market or
  -- beneficiary permission and do not certify the referenced external actor.
  PERFORM x.id FROM public.customers x WHERE x.id=n_a.customer_id AND x.company_id=p_company_id FOR SHARE;IF NOT FOUND THEN RAISE EXCEPTION 'ediel_service_customer_not_owned';END IF;
  PERFORM x.id FROM public.tenant_ediel_profiles x WHERE x.id=n_a.actor_profile_id AND x.company_id=p_company_id AND x.environment=n_a.environment FOR SHARE;IF NOT FOUND THEN RAISE EXCEPTION 'ediel_service_profile_not_owned';END IF;
  PERFORM x.id FROM public.tenant_actor_identifiers x WHERE x.company_id=p_company_id AND x.environment=n_a.environment AND x.actor_id=n_a.provider_actor_id AND x.identifier_type='EdielId' AND x.valid_from<=now() AND (x.valid_to IS NULL OR x.valid_to>now()) FOR SHARE;IF NOT FOUND THEN RAISE EXCEPTION 'ediel_service_legal_provider_not_owned';END IF;
  INSERT INTO public.ediel_service_assignments(company_id,beneficiary_company_id,provider_actor_id,actor_profile_id,customer_id,dso_actor_id,environment,mode,purpose,object_ids,product_ids,field_sets,data_start,data_end,valid_from,valid_to,status)
   VALUES(p_company_id,n_a.beneficiary_company_id,n_a.provider_actor_id,n_a.actor_profile_id,n_a.customer_id,n_a.dso_actor_id,n_a.environment,n_a.mode,n_a.purpose,n_a.object_ids,n_a.product_ids,n_a.field_sets,n_a.data_start,n_a.data_end,n_a.valid_from,n_a.valid_to,'held') RETURNING * INTO a;
  result:=jsonb_build_object('status','held','assignmentId',a.id,'assignmentVersion',a.version,'missing',jsonb_build_array('authentic_current_owner_approvals_and_scoped_readiness'));
 ELSE
  expected_version:=(p_input->>'expectedVersion')::bigint;
  IF p_input->>'assignmentId' IS NULL OR expected_version IS NULL OR expected_version<1 THEN RAISE EXCEPTION 'ediel_service_assignment_version_required';END IF;
  SELECT * INTO STRICT a FROM public.ediel_service_assignments WHERE company_id=p_company_id AND id=(p_input->>'assignmentId')::uuid;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(a.company_id::text||':'||a.environment||':'||a.provider_actor_id::text||':'||a.customer_id::text||':'||a.dso_actor_id::text||':'||a.mode,0));
  SELECT * INTO STRICT a FROM public.ediel_service_assignments WHERE company_id=p_company_id AND id=(p_input->>'assignmentId')::uuid FOR UPDATE;
  IF a.version IS DISTINCT FROM expected_version THEN RAISE EXCEPTION 'ediel_service_assignment_stale';END IF;
  IF action='approve_assignment' THEN
   IF fields<>'{}'::jsonb OR p_input ? 'grantId' OR a.status IS DISTINCT FROM 'held' THEN RAISE EXCEPTION 'ediel_service_approval_scope_invalid';END IF;
   -- Only actual preexisting verified owner evidence can approve this scope.
   -- A held assessment rolls this status/history write back atomically.
   BEGIN
    UPDATE public.ediel_service_assignments SET status='active' WHERE company_id=p_company_id AND id=a.id RETURNING * INTO a;
    result:=public.ediel_service_assignment_assessment_v1(p_company_id,a.id);
    IF result->>'status' IS DISTINCT FROM 'authorized' THEN RAISE EXCEPTION 'ediel_service_assignment_approval_held' USING DETAIL=result::text;END IF;
    result:=result||jsonb_build_object('status','approved_waiting_permission','accessGranted',false);
   EXCEPTION WHEN SQLSTATE 'P0001' THEN
    GET STACKED DIAGNOSTICS detail_text=PG_EXCEPTION_DETAIL,message_text=MESSAGE_TEXT;
    IF message_text IS DISTINCT FROM 'ediel_service_assignment_approval_held' THEN RAISE;END IF;
    result:=detail_text::jsonb;
   END;
  ELSIF action='stage_evidence' THEN
   IF p_input ? 'grantId' THEN RAISE EXCEPTION 'ediel_service_evidence_scope_invalid';END IF;
   allowed:=ARRAY['kind','source_reference','source_sha256','source_version','valid_from','valid_to','transport_relation_id','transport_actor_id','permission_agreement_reference','permission_requested_method','permission_network_contract_start','permission_network_contract_end','permission_purpose_code','permission_reporting_frequency','permission_request_grid_area','permission_reporting_term_kind','permission_customer_classification','permission_termination_reason','permission_termination_at'];
   IF EXISTS(SELECT FROM jsonb_object_keys(fields) k WHERE NOT(k=ANY(allowed))) THEN RAISE EXCEPTION 'ediel_service_evidence_approval_field_forbidden';END IF;
   n_e:=jsonb_populate_record(NULL::public.ediel_service_evidence,fields);
   IF n_e.kind='transport_mandate' THEN PERFORM r.id FROM public.tenant_counterparty_relations r WHERE r.company_id=p_company_id AND r.id=n_e.transport_relation_id AND r.counterparty_actor_id=n_e.transport_actor_id AND r.environment=a.environment AND r.relation_type='ediel_transport_agent' FOR SHARE;IF NOT FOUND THEN RAISE EXCEPTION 'ediel_service_transport_relation_not_owned';END IF;END IF;
   INSERT INTO public.ediel_service_evidence(company_id,assignment_id,kind,source_reference,source_sha256,source_version,valid_from,valid_to,status,transport_relation_id,transport_actor_id,permission_agreement_reference,permission_requested_method,permission_network_contract_start,permission_network_contract_end,permission_purpose_code,permission_reporting_frequency,permission_request_grid_area,permission_reporting_term_kind,permission_customer_classification,permission_termination_reason,permission_termination_at)
    VALUES(p_company_id,a.id,n_e.kind,n_e.source_reference,n_e.source_sha256,n_e.source_version,n_e.valid_from,n_e.valid_to,'pending',n_e.transport_relation_id,n_e.transport_actor_id,n_e.permission_agreement_reference,n_e.permission_requested_method,n_e.permission_network_contract_start,n_e.permission_network_contract_end,n_e.permission_purpose_code,n_e.permission_reporting_frequency,n_e.permission_request_grid_area,n_e.permission_reporting_term_kind,n_e.permission_customer_classification,n_e.permission_termination_reason,n_e.permission_termination_at) RETURNING * INTO n_e;
   result:=jsonb_build_object('status','pending','assignmentId',a.id,'assignmentVersion',a.version,'evidenceId',n_e.id,'approvalGranted',false);
  ELSIF action='create_grant' THEN
   IF p_input ? 'grantId' THEN RAISE EXCEPTION 'ediel_service_grant_scope_invalid';END IF;
   allowed:=ARRAY['permission_link_id','object_ids','product_ids','fields','data_start','data_end','valid_from','valid_to'];
   IF EXISTS(SELECT FROM jsonb_object_keys(fields) k WHERE NOT(k=ANY(allowed))) THEN RAISE EXCEPTION 'ediel_service_grant_field_forbidden';END IF;
   n_g:=jsonb_populate_record(NULL::public.ediel_data_access_grants,fields);
   INSERT INTO public.ediel_data_access_grants(company_id,beneficiary_company_id,assignment_id,permission_link_id,object_ids,product_ids,fields,purpose,data_start,data_end,valid_from,valid_to,status)
    VALUES(p_company_id,a.beneficiary_company_id,a.id,n_g.permission_link_id,n_g.object_ids,n_g.product_ids,n_g.fields,a.purpose,n_g.data_start,n_g.data_end,n_g.valid_from,n_g.valid_to,'held') RETURNING * INTO g;
   result:=jsonb_build_object('status','held','assignmentId',a.id,'assignmentVersion',a.version,'grantId',g.id,'grantVersion',g.version,'accessGranted',false);
  ELSE
   IF (action<>'revoke_grant' AND fields<>'{}'::jsonb) OR p_input->>'grantId' IS NULL THEN RAISE EXCEPTION 'ediel_service_revoke_scope_invalid';END IF;
   IF (p_input->>'expectedGrantVersion')::bigint IS NULL OR (p_input->>'expectedGrantVersion')::bigint<1 THEN RAISE EXCEPTION 'ediel_grant_version_required';END IF;
   SELECT * INTO STRICT g FROM public.ediel_data_access_grants WHERE company_id=p_company_id AND assignment_id=a.id AND id=(p_input->>'grantId')::uuid FOR UPDATE;
   IF g.version IS DISTINCT FROM (p_input->>'expectedGrantVersion')::bigint THEN RAISE EXCEPTION 'ediel_grant_version_stale';END IF;
   IF action='publish_grant' THEN
    IF g.status IS DISTINCT FROM 'held' OR g.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'ediel_revoked_grant_requires_new_basis';END IF;
    result:=public.ediel_service_assignment_assessment_v1(p_company_id,a.id);
    IF result->>'status' IS DISTINCT FROM 'authorized' THEN RETURN result;END IF;
    SELECT * INTO STRICT l FROM public.ediel_assignment_permission_links WHERE company_id=p_company_id AND id=g.permission_link_id AND assignment_id=a.id FOR SHARE;
    SELECT * INTO STRICT permission FROM public.metering_permissions WHERE company_id=p_company_id AND id=l.permission_id FOR SHARE;
    PERFORM x.id FROM public.metering_permission_sites x WHERE x.company_id=p_company_id AND x.metering_permission_id=permission.id ORDER BY x.id FOR SHARE;
    IF (permission.status IN ('active','approved','partially_approved')) IS NOT TRUE OR permission.customer_id IS DISTINCT FROM a.customer_id OR gridex_service_administration.permission_matches_assignment_v1(a,permission) IS NOT TRUE THEN RETURN jsonb_build_object('status','held','missing',jsonb_build_array('current_source_approved_market_permission'));END IF;
    IF g.valid_from>now() OR (g.valid_to IS NOT NULL AND g.valid_to<=now()) OR g.beneficiary_company_id IS DISTINCT FROM a.beneficiary_company_id OR g.purpose IS DISTINCT FROM a.purpose OR NOT(g.object_ids<@a.object_ids AND g.product_ids<@a.product_ids AND g.fields<@a.field_sets) OR g.data_start<a.data_start OR (a.data_end IS NOT NULL AND (g.data_end IS NULL OR g.data_end>a.data_end)) THEN RAISE EXCEPTION 'ediel_grant_basis_changed';END IF;
    IF EXISTS(SELECT FROM unnest(g.object_ids) object_id CROSS JOIN unnest(g.product_ids) product_id WHERE NOT EXISTS(SELECT FROM public.metering_permission_sites x WHERE x.company_id=p_company_id AND x.metering_permission_id=permission.id AND x.customer_id=a.customer_id AND x.facility_id=object_id AND x.status IN ('approved','active') AND x.metadata->>'source'='inbound_prodat_z14' AND x.metadata->>'edielMessageId'=coalesce(permission.inbound_z14_message_id,permission.source_z14_message_id)::text AND x.metadata->>'mode'=CASE a.mode WHEN 'V' THEN 'S17' ELSE 'S18' END AND x.metadata->>'product'=product_id AND x.start_at IS NOT NULL AND g.data_start>=x.start_at AND (x.end_at IS NULL OR (g.data_end IS NOT NULL AND g.data_end<=x.end_at)))) THEN RETURN jsonb_build_object('status','held','missing',jsonb_build_array('explicit_approved_object_product_period'));END IF;
    UPDATE public.ediel_data_access_grants SET status='active' WHERE company_id=p_company_id AND id=g.id RETURNING * INTO g;
    result:=jsonb_build_object('status','active','assignmentId',a.id,'assignmentVersion',a.version,'grantId',g.id,'grantVersion',g.version,'accessGranted',true);
   ELSE
   -- E20: revoked_at is when the system stopped access. The legal time and its
   -- source are separate facts: given together or not at all, never in advance,
   -- registrable afterwards, and never changed once recorded.
   IF fields<>'{}'::jsonb THEN
    IF jsonb_typeof(fields->'revocation_effective_at') IS DISTINCT FROM 'string' OR jsonb_typeof(fields->'revocation_source_reference') IS DISTINCT FROM 'string'
     OR EXISTS(SELECT FROM jsonb_object_keys(fields) k WHERE k NOT IN ('revocation_effective_at','revocation_source_reference'))
     OR fields->>'revocation_effective_at' !~ '(Z|[+-][0-9]{2}:[0-9]{2})$' OR length(btrim(fields->>'revocation_source_reference')) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'ediel_grant_revocation_basis_required';END IF;
    n_b.effective_at:=(fields->>'revocation_effective_at')::timestamptz;n_b.source_reference:=btrim(fields->>'revocation_source_reference');
    IF NOT isfinite(n_b.effective_at) OR n_b.effective_at>clock_timestamp() THEN RAISE EXCEPTION 'ediel_grant_revocation_time_not_reached';END IF;
   END IF;
   IF g.status<>'revoked' THEN UPDATE public.ediel_data_access_grants SET status='revoked',revoked_at=now() WHERE id=g.id AND company_id=p_company_id RETURNING * INTO g;END IF;
   IF fields<>'{}'::jsonb THEN
    INSERT INTO public.ediel_grant_revocation_bases(grant_id,company_id,effective_at,source_reference,recorded_by) VALUES(g.id,p_company_id,n_b.effective_at,n_b.source_reference,p_actor_user_id) ON CONFLICT(grant_id) DO NOTHING;
   END IF;
   SELECT * INTO b FROM public.ediel_grant_revocation_bases x WHERE x.company_id=p_company_id AND x.grant_id=g.id;
   IF fields<>'{}'::jsonb AND (b.effective_at,b.source_reference) IS DISTINCT FROM (n_b.effective_at,n_b.source_reference) THEN RAISE EXCEPTION 'ediel_grant_revocation_basis_immutable';END IF;
   result:=jsonb_build_object('status','revoked','assignmentId',a.id,'assignmentVersion',a.version,'grantId',g.id,'grantVersion',g.version,'accessGranted',false,'revokedAt',g.revoked_at,'revocationEffectiveAt',b.effective_at,'revocationSourceReference',b.source_reference);
   END IF;
  END IF;
 END IF;
 INSERT INTO gridex_service_administration.commands(command_id,company_id,actor_user_id,input,result) VALUES(v_command_id,p_company_id,p_actor_user_id,p_input,result);
 RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.ediel_service_administration_command_v1(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_service_administration_command_v1(uuid, uuid, jsonb) TO service_role;
