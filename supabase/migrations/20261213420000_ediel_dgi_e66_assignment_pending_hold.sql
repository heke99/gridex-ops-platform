-- EDIEL G2-DGI-HOLD följd av ägarbeslut M-06 (2026-12-11). Bara framåt.
-- periodic_reason_projection_v1 (20261211000600) gav ediel_periodic_reason_object_period_not_assigned (E50)
-- även när objektets uppdrag täcker produkt, period och giltighet men väntar på godkännande (status held).
-- Enligt M-06 hålls en sådan DGI-E66 internt: funktionen ger då ediel_periodic_reason_assignment_pending_approval,
-- som läsaren gridex_read_periodic_dgi_e66_reason_v1 lägger i holdReason och som TS-ledet
-- (lib/ediel/utilts/periodicReasonGuide.ts) gör till internal_review utan UTILTS-ERR. Ett avslaget
-- (revoked/ended) uppdrag och ett uppdrag som inte täcker period eller giltighet ger E50 som förut.
-- Skyddat förkroppsmönster: prosrc-sha256, prolang, prorettype, prosecdef, proconfig och ACL pinnas;
-- predikatet måste förekomma exakt en gång; endast prosrc ändras.
DO $migration$
DECLARE
  function_id pg_catalog.regprocedure;
  before_update pg_catalog.pg_proc%ROWTYPE;
  after_update pg_catalog.pg_proc%ROWTYPE;
  definition text;
  updated_body text;
  signature CONSTANT text := 'gridex_ediel_services.periodic_reason_projection_v1(uuid,text,uuid)';
  body_sha256 CONSTANT text := '519c67f9d56979722660cfb909bbe172abbb859b4b3523792072903e0588e62b';
  old_branch CONSTANT text := '    RAISE EXCEPTION ''ediel_periodic_reason_object_period_not_assigned'' USING ERRCODE=''42501'';';
  new_branch CONSTANT text := '    IF EXISTS(SELECT FROM public.ediel_service_assignments x WHERE x.company_id=c AND x.environment=env
     AND x.provider_actor_id::text=ctx->>''legalActorId'' AND x.actor_profile_id::text=ctx#>>''{facts,profile,id}''
     AND x.status=''held'' AND x.valid_from<=now() AND (x.valid_to IS NULL OR now()<x.valid_to)
     AND point=ANY(x.object_ids) AND product=ANY(x.product_ids) AND v_start>=x.data_start AND (x.data_end IS NULL OR v_end<=x.data_end)) THEN
     RAISE EXCEPTION ''ediel_periodic_reason_assignment_pending_approval'' USING ERRCODE=''42501'';
    END IF;
    RAISE EXCEPTION ''ediel_periodic_reason_object_period_not_assigned'' USING ERRCODE=''42501'';';
BEGIN
  function_id := pg_catalog.to_regprocedure(signature);
  IF function_id IS NULL THEN
    RAISE EXCEPTION 'ediel_dgi_pending_hold_prerequisite_missing: %', signature USING ERRCODE = '55000';
  END IF;
  SELECT * INTO STRICT before_update FROM pg_catalog.pg_proc WHERE oid = function_id;
  IF before_update.prokind IS DISTINCT FROM 'f'
    OR before_update.prolang IS DISTINCT FROM (SELECT oid FROM pg_catalog.pg_language WHERE lanname = 'plpgsql')
    OR before_update.prorettype IS DISTINCT FROM 'pg_catalog.jsonb'::pg_catalog.regtype
    OR before_update.prosecdef IS DISTINCT FROM true
    OR before_update.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog', 'TimeZone=UTC']
    OR before_update.proacl IS NULL
    OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(before_update.proacl) acl
      WHERE acl.privilege_type = 'EXECUTE' AND (acl.grantee = 0
        OR acl.grantee IN (SELECT oid FROM pg_catalog.pg_roles WHERE rolname IN ('anon', 'authenticated'))))
    OR pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(before_update.prosrc, 'UTF8')), 'hex')
      IS DISTINCT FROM body_sha256
  THEN
    RAISE EXCEPTION 'ediel_dgi_pending_hold_prerequisite_changed: %', signature USING ERRCODE = '55000';
  END IF;
  IF length(before_update.prosrc) - length(replace(before_update.prosrc, old_branch, '')) <> length(old_branch) THEN
    RAISE EXCEPTION 'ediel_dgi_pending_hold_predicate_changed: %', signature USING ERRCODE = '55000';
  END IF;
  updated_body := replace(before_update.prosrc, old_branch, new_branch);
  definition := pg_catalog.pg_get_functiondef(function_id);
  IF length(definition) - length(replace(definition, before_update.prosrc, '')) <> length(before_update.prosrc) THEN
    RAISE EXCEPTION 'ediel_dgi_pending_hold_definition_changed: %', signature USING ERRCODE = '55000';
  END IF;
  EXECUTE replace(definition, before_update.prosrc, updated_body);
  SELECT * INTO STRICT after_update FROM pg_catalog.pg_proc WHERE oid = function_id;
  IF after_update.prosrc IS DISTINCT FROM updated_body
    OR (to_jsonb(after_update) - 'prosrc') IS DISTINCT FROM (to_jsonb(before_update) - 'prosrc') THEN
    RAISE EXCEPTION 'ediel_dgi_pending_hold_authority_changed: %', signature USING ERRCODE = '55000';
  END IF;
END
$migration$;
