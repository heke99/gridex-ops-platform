const literal = (value: string) => `'${value.replaceAll("'", "''")}'`

/**
 * An assignment that was already enabled before the current activation rules.
 * New assignments cannot be enabled yet, so the row is placed with the
 * activation triggers off for this one insert. SYNTHETIC evidence only.
 */
export function enabledTransportAgentSql(input: { companyId: string; actorUserId: string; environment: 'test' | 'production'; transportActorId: string }): string {
  const company = literal(input.companyId), actor = literal(input.actorUserId), environment = literal(input.environment), agent = literal(input.transportActorId)
  return `DO $agent$
BEGIN
  INSERT INTO public.ediel_agent_evidence(actor_id,agent_edi_reference,agent_edi_signed_on,svk_approval_reference,svk_approved_on,updated_by)
  VALUES(${agent},'SYNTHETIC agent EDI agreement',DATE '2020-01-01','SYNTHETIC national approval',DATE '2020-01-01',${actor}) ON CONFLICT(actor_id) DO NOTHING;
  SET LOCAL session_replication_role=replica;
  INSERT INTO public.tenant_counterparty_relations(company_id,environment,counterparty_actor_id,relation_type,is_enabled,valid_from,
    edi_agreement_reference,edi_agreement_signed_on,mandate_roles,mandate_scope,mandate_functions,agent_start_notice_on,notice_reference,
    assignment_reference,assignment_signed_on,processing_reference,processing_signed_on,svk_approval_reference,svk_approved_on)
  VALUES(${company},${environment},${agent},'ediel_transport_agent',true,TIMESTAMPTZ '2026-09-14 00:00 Europe/Stockholm',
    'SYNTHETIC EDI agreement',DATE '2020-01-01',
    (SELECT array_agg(DISTINCT role_code) FROM public.tenant_actor_roles WHERE company_id=${company} AND environment=${environment}),
    'SYNTHETIC scope','SYNTHETIC functions',DATE '2020-01-01','SYNTHETIC notice','SYNTHETIC assignment',DATE '2020-01-01','SYNTHETIC processing',DATE '2020-01-01',
    'SYNTHETIC national approval',DATE '2020-01-01');
  SET LOCAL session_replication_role=origin;
END $agent$;`
}
