import { createHash, randomUUID } from 'node:crypto'

const literal = (value: string) => `'${value.replaceAll("'", "''")}'`

/**
 * An enabled Ediel transport agent requires that the company has chosen its
 * grid areas and has a registered balance responsible party for both
 * directions. SYNTHETIC registry input; every name, code and id is made up.
 */
export function supplierAreasReadySql(companyId: string, actorUserId: string, environment: 'test' | 'production'): string {
  const dso = randomUUID(), brp = randomUUID()
  const area = 'S' + createHash('sha256').update(companyId).digest('hex').slice(0, 5).toUpperCase()
  const original = 'SYNTHETIC registry original ' + dso
  const sha256 = createHash('sha256').update(original).digest('hex')
  return `DO $areas$
DECLARE ids text[]; dir text; registration uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(214014);
  SELECT array_agg(value) INTO STRICT ids FROM (SELECT n::text value FROM generate_series(80000,99999)n
    WHERE NOT EXISTS(SELECT FROM public.platform_actor_identifiers WHERE identifier_value=n::text)
      AND NOT EXISTS(SELECT FROM public.tenant_actor_identifiers WHERE identifier_value=n::text) ORDER BY n LIMIT 2) free;
  INSERT INTO public.platform_market_actors(id,name,status,match_status,visible_to_tenants) VALUES
    (${literal(dso)},'SYNTHETIC grid owner','active','verified',true),(${literal(brp)},'SYNTHETIC balance responsible','active','verified',true);
  INSERT INTO public.platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) VALUES
    (${literal(dso)},'EdielId',ids[1],true),(${literal(brp)},'EdielId',ids[2],true);
  INSERT INTO public.platform_actor_roles(actor_id,actor_role,is_active) VALUES
    (${literal(dso)},'grid_owner',true),(${literal(brp)},'balance_responsible',true);
  FOREACH dir IN ARRAY ARRAY['consumption','production'] LOOP
    INSERT INTO gridex_brp_changes.registry_registrations(company_id,environment,grid_area_code,direction,dso_actor_id,brp_actor_id,dso_ediel_id,brp_ediel_id,
      valid_from,source_reference,source_version,source_mime_type,source_original,source_sha256,registered_by)
    VALUES(${literal(companyId)},${literal(environment)},${literal(area)},dir,${literal(dso)},${literal(brp)},ids[1],ids[2],'2020-01-01T00:00:00Z',
      'SYNTHETIC registry source','SYNTHETIC-1','application/pdf',convert_to(${literal(original)},'UTF8'),${literal(sha256)},${literal(actorUserId)}) RETURNING id INTO registration;
    INSERT INTO gridex_brp_changes.registry_grounds(company_id,environment,dso_actor_id,brp_actor_id,dso_ediel_id,brp_ediel_id,grid_area_code,registry_version,
      source_reference,source_sha256,registry_snapshot,approved_by,approved_at,valid_from,direction,registration_id)
    VALUES(${literal(companyId)},${literal(environment)},${literal(dso)},${literal(brp)},ids[1],ids[2],${literal(area)},'SYNTHETIC-1-'||dir,'SYNTHETIC registry source',
      ${literal(sha256)},gridex_brp_changes.registry_snapshot_v1(${literal(dso)},${literal(brp)}),${literal(actorUserId)},clock_timestamp(),'2020-01-01T00:00:00Z',dir,registration);
  END LOOP;
  INSERT INTO public.ediel_supplier_areas(company_id,environment,codes,updated_by) VALUES(${literal(companyId)},${literal(environment)},ARRAY[${literal(area)}],${literal(actorUserId)});
END $areas$;`
}

/**
 * Registers a transport agent the way the product requires: the assignment is
 * first saved inactive, then the agreements, the notice and the national
 * approval are recorded, and only then is it enabled. The start is a past working
 * day, since an assignment never starts on a holiday. SYNTHETIC evidence.
 */
export function enabledTransportAgentSql(input: { companyId: string; actorUserId: string; environment: 'test' | 'production'; transportActorId: string }): string {
  const company = literal(input.companyId), actor = literal(input.actorUserId), environment = literal(input.environment), agent = literal(input.transportActorId)
  return supplierAreasReadySql(input.companyId, input.actorUserId, input.environment) + `DO $agent$
DECLARE relation uuid; proof jsonb;
BEGIN
  INSERT INTO public.ediel_agent_evidence(actor_id,agent_edi_reference,agent_edi_signed_on,svk_approval_reference,svk_approved_on,updated_by)
  VALUES(${agent},'SYNTHETIC agent EDI agreement',DATE '2020-01-01','SYNTHETIC national approval',DATE '2020-01-01',${actor}) ON CONFLICT(actor_id) DO NOTHING;
  INSERT INTO public.tenant_counterparty_relations(company_id,environment,counterparty_actor_id,relation_type,is_enabled,valid_from,
    edi_agreement_reference,edi_agreement_signed_on,mandate_roles,mandate_scope,mandate_functions,agent_start_notice_on,notice_reference,
    assignment_reference,assignment_signed_on,processing_reference,processing_signed_on)
  VALUES(${company},${environment},${agent},'ediel_transport_agent',false,TIMESTAMPTZ '2026-09-14 00:00 Europe/Stockholm',
    'SYNTHETIC EDI agreement',DATE '2020-01-01',
    (SELECT array_agg(DISTINCT role_code) FROM public.tenant_actor_roles WHERE company_id=${company} AND environment=${environment}),
    'SYNTHETIC scope','SYNTHETIC functions',DATE '2020-01-01','SYNTHETIC notice','SYNTHETIC assignment',DATE '2020-01-01','SYNTHETIC processing',DATE '2020-01-01')
  RETURNING id INTO relation;
  proof := public.gridex_admin_agent_evidence_v1(${company},relation);
  IF proof->'gaps' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'SYNTHETIC agent evidence gaps: %', proof->'gaps'; END IF;
  UPDATE public.tenant_counterparty_relations SET is_enabled=true WHERE company_id=${company} AND id=relation;
END $agent$;`
}
