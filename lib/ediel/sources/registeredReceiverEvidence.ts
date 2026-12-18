import type { CanonicalTenantEdielIdentity } from '@/lib/ediel/tenant/tenantEdielIdentity'
import { createIdentityEvaluation, type TenantIdentityEvidence } from '@/lib/ediel/tenant/tenantEdielIdentityEvidence'

type Receiver = { identity: CanonicalTenantEdielIdentity; evidence: TenantIdentityEvidence }

/**
 * SQL compares the complete active registry with the persisted party snapshot.
 * Project only after the supplier check. Never use this copy for authorization.
 */
export function supplierReceiverForPersistence({ identity, evidence }: Receiver) {
  if (!identity.roleCodes.includes('electricity_supplier') || evidence.completeness !== 'exact_count') {
    throw new Error('tenant_ediel_evidence_incomplete')
  }
  const evaluation = createIdentityEvaluation(evidence.evaluatedAt, true, true)
  const registered = new Set<string>()
  for (const row of evidence.records.roles) {
    if (row.company_id !== identity.companyId || row.environment !== identity.environment ||
      row.actor_id !== identity.legalActorId) throw new Error('tenant_ediel_evidence_scope_invalid')
    const role = typeof row.role_code === 'string' ? row.role_code.trim() : ''
    if (role && evaluation.active(row)) registered.add(role)
  }
  if (!identity.roleCodes.every(role => registered.has(role))) throw new Error('tenant_ediel_evidence_incomplete')
  return { identity: { ...identity, roleCodes: Object.freeze([...registered]) }, evidence }
}
