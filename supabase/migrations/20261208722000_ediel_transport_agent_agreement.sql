-- Rättningsplanen 2026-12-07, steg 3 (spår C): ombudets avtal (G2-D-OMBUD-AVTAL).
-- EDI-avtal 2026 §2.2: ombud bara för aktör med EDI-avtal, mandat per roll och
-- omfattning; AGT s. 9 och beslut D7: byte av ombud kräver ny AGT.
-- Relationen ediel_transport_agent får EDI-avtal, mandat per roll och
-- Svk-godkännande. En aktiv relation kräver alla tre, och varje ändring av
-- ombudsstatus (aktivering, avaktivering eller ändrat mandat på en aktiv relation)
-- kräver ny AGT: bolagets AGT-beredskap sätts till omtest och en
-- ombud_status_change registreras i samma transaktion.
-- Tabellen är fortsatt bara åtkomlig för service_role (RLS utan policy för
-- inloggade). Alla funktioner kräver company_id och körs bara av service_role.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE public.tenant_counterparty_relations
  ADD COLUMN IF NOT EXISTS edi_agreement_reference text,
  ADD COLUMN IF NOT EXISTS edi_agreement_signed_on date,
  ADD COLUMN IF NOT EXISTS mandate_roles text[] NOT NULL DEFAULT ARRAY[]::text[],
  ADD COLUMN IF NOT EXISTS mandate_scope text,
  ADD COLUMN IF NOT EXISTS svk_approved_on date,
  ADD COLUMN IF NOT EXISTS svk_approval_reference text,
  ADD COLUMN IF NOT EXISTS agreement_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS agreement_updated_by uuid;

DO $do$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conname = 'tenant_counterparty_relations_agreement_format_check') THEN
    ALTER TABLE public.tenant_counterparty_relations ADD CONSTRAINT tenant_counterparty_relations_agreement_format_check CHECK (
      (edi_agreement_reference IS NULL OR length(btrim(edi_agreement_reference)) BETWEEN 1 AND 200)
      AND (svk_approval_reference IS NULL OR length(btrim(svk_approval_reference)) BETWEEN 1 AND 200)
      AND (mandate_scope IS NULL OR length(btrim(mandate_scope)) BETWEEN 1 AND 1000)
      AND cardinality(mandate_roles) <= 20
      AND array_position(mandate_roles, NULL) IS NULL
    );
  END IF;
END
$do$;

-- En aktiv ombudsrelation kräver EDI-avtal, mandat per roll och Svk-godkännande.
-- Prövas när relationen aktiveras eller när avtalsfälten ändras på en aktiv relation.
CREATE OR REPLACE FUNCTION public.gridex_enforce_ediel_transport_agent_agreement_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog
AS $body$
BEGIN
  IF NEW.relation_type = 'ediel_transport_agent' AND NEW.is_enabled AND (
       TG_OP = 'INSERT' OR NOT OLD.is_enabled
       OR (OLD.edi_agreement_reference, OLD.edi_agreement_signed_on, OLD.mandate_roles, OLD.svk_approved_on)
          IS DISTINCT FROM (NEW.edi_agreement_reference, NEW.edi_agreement_signed_on, NEW.mandate_roles, NEW.svk_approved_on)
     ) AND (
       NEW.edi_agreement_reference IS NULL OR NEW.edi_agreement_signed_on IS NULL
       OR cardinality(NEW.mandate_roles) = 0 OR NEW.svk_approved_on IS NULL
     ) THEN
    RAISE EXCEPTION 'ediel_transport_agent_agreement_incomplete' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$body$;

DROP TRIGGER IF EXISTS tenant_counterparty_relations_transport_agent_agreement ON public.tenant_counterparty_relations;
CREATE TRIGGER tenant_counterparty_relations_transport_agent_agreement
  BEFORE INSERT OR UPDATE ON public.tenant_counterparty_relations
  FOR EACH ROW EXECUTE FUNCTION public.gridex_enforce_ediel_transport_agent_agreement_v1();

-- Ny AGT krävs: bolagets AGT-beredskap sätts till omtest och händelsen registreras.
CREATE OR REPLACE FUNCTION public.gridex_require_ediel_agt_for_ombud_change_v1(
  p_company_id uuid, p_relation_id uuid, p_reason text, p_actor_user_id uuid
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $body$
BEGIN
  IF p_company_id IS NULL OR p_relation_id IS NULL OR nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN
    RAISE EXCEPTION 'ediel_transport_agent_invalid_input' USING ERRCODE = '22023';
  END IF;
  UPDATE public.ediel_agt_readiness r
    SET needs_retest = true, retest_reason = p_reason, invalidated_at = now(), invalidated_by = p_actor_user_id,
        invalidation_source = 'ombud_status_change', updated_by = p_actor_user_id, updated_at = now()
    WHERE r.company_id = p_company_id;
  INSERT INTO public.ediel_retest_invalidations (company_id, source_type, source_id, reason, created_by)
    VALUES (p_company_id, 'ombud_status_change', p_relation_id, p_reason, p_actor_user_id);
END;
$body$;

CREATE OR REPLACE FUNCTION public.gridex_admin_create_ediel_transport_agent_v1(
  p_company_id uuid, p_environment text, p_counterparty_actor_id uuid, p_valid_from timestamptz, p_actor_user_id uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $body$
DECLARE
  created uuid;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'ediel_transport_agent_company_required' USING ERRCODE = '22023';
  END IF;
  IF p_environment IS NULL OR p_environment NOT IN ('test','production') OR p_counterparty_actor_id IS NULL OR p_valid_from IS NULL THEN
    RAISE EXCEPTION 'ediel_transport_agent_invalid_input' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.companies c WHERE c.id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_transport_agent_company_missing' USING ERRCODE = '23503'; END IF;
  PERFORM 1 FROM public.platform_actor_identifiers i
    WHERE i.actor_id = p_counterparty_actor_id AND i.identifier_type = 'EdielId';
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_transport_agent_actor_without_ediel_id' USING ERRCODE = '23503'; END IF;
  -- Ombudet ska vara en annan aktör än bolagets egen marknadsaktör.
  PERFORM 1 FROM public.tenant_actor_roles r
    WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.actor_id = p_counterparty_actor_id;
  IF FOUND THEN RAISE EXCEPTION 'ediel_transport_agent_not_distinct' USING ERRCODE = '23514'; END IF;
  INSERT INTO public.tenant_counterparty_relations (company_id, environment, counterparty_actor_id, relation_type, is_enabled, valid_from,
      agreement_updated_at, agreement_updated_by)
    VALUES (p_company_id, p_environment, p_counterparty_actor_id, 'ediel_transport_agent', false, p_valid_from, now(), p_actor_user_id)
    RETURNING id INTO created;
  RETURN created;
END;
$body$;

CREATE OR REPLACE FUNCTION public.gridex_admin_set_ediel_transport_agent_agreement_v1(
  p_company_id uuid, p_relation_id uuid, p_edi_agreement_reference text, p_edi_agreement_signed_on date,
  p_mandate_roles text[], p_mandate_scope text, p_svk_approved_on date, p_svk_approval_reference text, p_actor_user_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $body$
DECLARE
  relation public.tenant_counterparty_relations%ROWTYPE;
  roles text[];
  unknown_roles text[];
  mandate_changed boolean;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'ediel_transport_agent_company_required' USING ERRCODE = '22023';
  END IF;
  IF p_relation_id IS NULL THEN
    RAISE EXCEPTION 'ediel_transport_agent_invalid_input' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO relation FROM public.tenant_counterparty_relations r
    WHERE r.company_id = p_company_id AND r.id = p_relation_id AND r.relation_type = 'ediel_transport_agent'
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ediel_transport_agent_not_in_company' USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(array_agg(DISTINCT upper(btrim(x)) ORDER BY upper(btrim(x))), ARRAY[]::text[]) INTO roles
    FROM unnest(coalesce(p_mandate_roles, ARRAY[]::text[])) x WHERE nullif(btrim(x),'') IS NOT NULL;
  -- Mandatet gäller bara roller som bolaget har som marknadsaktör i miljön.
  SELECT array_agg(x) INTO unknown_roles FROM unnest(roles) x
    WHERE NOT EXISTS (SELECT FROM public.tenant_actor_roles r
      WHERE r.company_id = p_company_id AND r.environment = relation.environment AND upper(r.role_code) = x);
  IF unknown_roles IS NOT NULL THEN
    RAISE EXCEPTION 'ediel_transport_agent_mandate_role_unknown:%', array_to_string(unknown_roles, ',') USING ERRCODE = '22023';
  END IF;
  IF p_svk_approved_on IS NOT NULL AND nullif(btrim(coalesce(p_svk_approval_reference,'')),'') IS NULL THEN
    RAISE EXCEPTION 'ediel_transport_agent_svk_reference_required' USING ERRCODE = '22023';
  END IF;
  mandate_changed := relation.mandate_roles IS DISTINCT FROM roles;
  UPDATE public.tenant_counterparty_relations r
    SET edi_agreement_reference = nullif(btrim(coalesce(p_edi_agreement_reference,'')),''),
        edi_agreement_signed_on = p_edi_agreement_signed_on,
        mandate_roles = roles,
        mandate_scope = nullif(btrim(coalesce(p_mandate_scope,'')),''),
        svk_approved_on = p_svk_approved_on,
        svk_approval_reference = nullif(btrim(coalesce(p_svk_approval_reference,'')),''),
        agreement_updated_at = now(), agreement_updated_by = p_actor_user_id
    WHERE r.company_id = p_company_id AND r.id = relation.id;
  -- Ändrat mandat på en aktiv relation är en ändring av ombudsstatus: ny AGT.
  IF relation.is_enabled AND mandate_changed THEN
    PERFORM public.gridex_require_ediel_agt_for_ombud_change_v1(p_company_id, relation.id,
      format('Ombudets mandat ändrades (%s → %s). Ny AGT krävs.', array_to_string(relation.mandate_roles, ','), array_to_string(roles, ',')),
      p_actor_user_id);
  END IF;
  RETURN jsonb_build_object('relationId',relation.id,'mandateRoles',to_jsonb(roles),'agtRequired',relation.is_enabled AND mandate_changed);
END;
$body$;

CREATE OR REPLACE FUNCTION public.gridex_admin_set_ediel_transport_agent_status_v1(
  p_company_id uuid, p_relation_id uuid, p_enabled boolean, p_reason text, p_actor_user_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $body$
DECLARE
  relation public.tenant_counterparty_relations%ROWTYPE;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'ediel_transport_agent_company_required' USING ERRCODE = '22023';
  END IF;
  IF p_relation_id IS NULL OR p_enabled IS NULL OR nullif(btrim(coalesce(p_reason,'')),'') IS NULL OR length(p_reason) > 1000 THEN
    RAISE EXCEPTION 'ediel_transport_agent_invalid_input' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO relation FROM public.tenant_counterparty_relations r
    WHERE r.company_id = p_company_id AND r.id = p_relation_id AND r.relation_type = 'ediel_transport_agent'
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ediel_transport_agent_not_in_company' USING ERRCODE = '42501';
  END IF;
  IF relation.is_enabled = p_enabled THEN
    RETURN jsonb_build_object('relationId',relation.id,'enabled',p_enabled,'changed',false,'agtRequired',false);
  END IF;
  IF p_enabled THEN
    -- Högst ett aktivt ombud per bolag och miljö. Låset serialiserar samtidiga
    -- aktiveringar i samma bolag och miljö så att kontrollen inte blir racig.
    -- Ett partiellt unikt index går inte att använda: giltigheten beror på
    -- valid_to mot now(), som inte får ingå i ett indexpredikat.
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('ediel_transport_agent:' || p_company_id::text || ':' || relation.environment));
    PERFORM 1 FROM public.tenant_counterparty_relations r
      WHERE r.company_id = p_company_id AND r.environment = relation.environment AND r.relation_type = 'ediel_transport_agent'
        AND r.is_enabled AND r.id <> relation.id AND (r.valid_to IS NULL OR r.valid_to > now());
    IF FOUND THEN RAISE EXCEPTION 'ediel_transport_agent_ambiguous' USING ERRCODE = '23505'; END IF;
  END IF;
  UPDATE public.tenant_counterparty_relations r
    SET is_enabled = p_enabled, agreement_updated_at = now(), agreement_updated_by = p_actor_user_id
    WHERE r.company_id = p_company_id AND r.id = relation.id;
  PERFORM public.gridex_require_ediel_agt_for_ombud_change_v1(p_company_id, relation.id,
    format('Ombudet %s (%s). Ny AGT krävs. Skäl: %s', CASE WHEN p_enabled THEN 'aktiverades' ELSE 'avaktiverades' END,
      relation.environment, btrim(p_reason)),
    p_actor_user_id);
  RETURN jsonb_build_object('relationId',relation.id,'enabled',p_enabled,'changed',true,'agtRequired',true);
END;
$body$;

REVOKE ALL ON FUNCTION public.gridex_enforce_ediel_transport_agent_agreement_v1() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_require_ediel_agt_for_ombud_change_v1(uuid,uuid,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_require_ediel_agt_for_ombud_change_v1(uuid,uuid,text,uuid) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_admin_create_ediel_transport_agent_v1(uuid,text,uuid,timestamptz,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_admin_create_ediel_transport_agent_v1(uuid,text,uuid,timestamptz,uuid) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_admin_set_ediel_transport_agent_agreement_v1(uuid,uuid,text,date,text[],text,date,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_admin_set_ediel_transport_agent_agreement_v1(uuid,uuid,text,date,text[],text,date,text,uuid) TO service_role;
REVOKE ALL ON FUNCTION public.gridex_admin_set_ediel_transport_agent_status_v1(uuid,uuid,boolean,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_admin_set_ediel_transport_agent_status_v1(uuid,uuid,boolean,text,uuid) TO service_role;

RESET statement_timeout;
RESET lock_timeout;
