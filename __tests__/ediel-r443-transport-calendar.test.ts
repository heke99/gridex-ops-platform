import { expect, it, vi } from 'vitest'
import { createIdentityEvaluation } from '@/lib/ediel/tenant/tenantEdielIdentityEvidence'
import { resolveCanonicalTenantEdielIdentityWithEvidence } from '@/lib/ediel/tenant/tenantEdielIdentity'
import { supplierReceiverForPersistence as supplierReceiverProof } from '@/lib/ediel/sources/registeredReceiverEvidence'

const tables = vi.hoisted(() => ({} as Record<string, Record<string, unknown>[]>))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  const data = tables[table]
  const query = {
    select: () => query, eq: () => query, limit: () => query, abortSignal: () => query,
    then: (resolve: (result: unknown) => unknown) => Promise.resolve({ data, count: data.length, error: null }).then(resolve),
  }
  return query
} } }))

it.each([
  ['2027-07-02','2027-07-01T21:59:59.999999Z','2027-07-01T22:00:00Z'],
  ['2027-01-02','2027-01-01T22:59:59.999999Z','2027-01-01T23:00:00Z'],
])('E73 changes transport identifier at Swedish midnight %s', async (day,before,at) => {
  const input = { companyId: 'company', environment: 'production' as const, requireExactCounts: true }
  const scope = { company_id: input.companyId, environment: input.environment, valid_from: '2026-01-01T00:00:00Z', valid_to: null }
  tables.tenant_ediel_profiles = [{ ...scope, id: 'profile', market: 'electricity', is_enabled: true }]
  tables.tenant_actor_identifiers = [{ ...scope, id: 'identifier', actor_id: 'actor', identifier_type: 'EdielId', identifier_value: '12345' }]
  tables.tenant_actor_roles = [{ ...scope, id: 'role', actor_id: 'actor', role_code: 'electricity_supplier' }]
  tables.tenant_counterparty_relations = [{ ...scope, id: 'relation', counterparty_actor_id: 'agent', relation_type: 'ediel_transport_agent',
    is_enabled: true, edi_agreement_reference: 'EDI-2026-1', edi_agreement_signed_on: '2026-01-01',
    mandate_roles: ['electricity_supplier'], svk_approved_on: '2026-01-02' }]
  const agent = { actor_id: 'agent', identifier_type: 'EdielId', is_verified: true }
  tables.platform_actor_identifiers = [
    { ...agent, id: 'prior', identifier_value: '11111', valid_from: null, valid_to: day },
    { ...agent, id: 'next', identifier_value: '22222', valid_from: day, valid_to: null },
  ]
  for (const [asOf, expected] of [[before,'11111'],[at,'22222']] as const) {
    const { identity, evidence } = await resolveCanonicalTenantEdielIdentityWithEvidence({ ...input, asOf, transportCalendar: 'E73' })
    expect(identity.transportEdielId).toBe(expected)
    expect(evidence.records.transportIdentifiers).toHaveLength(2)
    expect(createIdentityEvaluation(asOf,true,true,'E73').active({valid_from:day,valid_to:day},true)).toBe(false)
  }
  const other = await resolveCanonicalTenantEdielIdentityWithEvidence({ ...input, asOf: at })
  expect(other.identity.transportEdielId).toBe('11111')
})
it('E73 keeps explicit timestamp bounds precise and rejects invalid calendar dates', () => {
  const evidence = createIdentityEvaluation('2027-07-01T22:00:00.000001Z',true,true,'E73')
  const bounds = {valid_from:'2027-07-01T22:00:00.000001Z',valid_to:'2027-07-01T22:00:00.000002Z'}
  for (const dates of [false,true]) {
    expect(evidence.active(bounds,dates)).toBe(true)
    expect(evidence.active({...bounds,valid_to:bounds.valid_from},dates)).toBe(false)
  }
  expect(evidence.active({...bounds,valid_from:'2027-07-02'},true)).toBe(true)
  expect(() => evidence.active({valid_from:'2027-02-29'},true)).toThrow('tenant_ediel_evidence_validity_invalid')
})

it.each(['electricity_supplier', 'energy_service_company'])('limits represented roles to the %s mandate without losing registry evidence', async role => {
  const scope = { company_id: 'company', environment: 'production', valid_from: '2026-01-01T00:00:00Z', valid_to: null }
  const input = { companyId: 'company', environment: 'production' as const, asOf: '2027-01-01T12:00:00Z', requireExactCounts: true }
  tables.tenant_ediel_profiles = [{ ...scope, id: 'profile', market: 'electricity', is_enabled: true }]
  tables.tenant_actor_identifiers = [{ ...scope, id: 'identifier', actor_id: 'actor', identifier_type: 'EdielId', identifier_value: '12345' }]
  const roles = ['electricity_supplier', 'energy_service_company']
  tables.tenant_actor_roles = roles.map(role_code => ({ ...scope, id: role_code, actor_id: 'actor', role_code }))
  tables.tenant_counterparty_relations = [{ ...scope, id: 'relation', counterparty_actor_id: 'agent', relation_type: 'ediel_transport_agent',
    is_enabled: true, edi_agreement_reference: 'EDI-2026-1', edi_agreement_signed_on: '2026-01-01',
    mandate_roles: [role], svk_approved_on: '2026-01-02' }]
  tables.platform_actor_identifiers = [{ is_verified: true, id: 'agent-id', actor_id: 'agent', identifier_type: 'EdielId', identifier_value: '22222', valid_from: null, valid_to: null }]
  const { identity, evidence } = await resolveCanonicalTenantEdielIdentityWithEvidence(input)
  expect(evidence.records.roles).toHaveLength(2)
  expect(identity.roleCodes).toEqual([role])
  if (role === 'electricity_supplier') {
    const proof = supplierReceiverProof({ identity, evidence })
    expect(proof.identity.roleCodes).toEqual(roles)
    expect(identity.roleCodes).toEqual([role])
    expect(proof.evidence.records.roles).toEqual(tables.tenant_actor_roles)
    expect(() => supplierReceiverProof({ identity, evidence: { ...evidence, completeness: undefined } })).toThrow()
    const prior = { ...scope, id: 'prior', actor_id: 'actor', role_code: 'former', valid_to: input.asOf }
    const future = { ...scope, id: 'future', actor_id: 'actor', role_code: 'later', valid_from: '2027-01-01T12:00:00.000001Z' }
    tables.tenant_actor_roles.push(prior, future)
    const timed = await resolveCanonicalTenantEdielIdentityWithEvidence(input)
    expect(supplierReceiverProof(timed).identity.roleCodes).toEqual(roles)
    expect(timed.evidence.records.roles).toHaveLength(4)
    expect(timed.identity.roleCodes).toEqual([role])
    tables.tenant_actor_roles.pop()
    tables.tenant_actor_roles.pop()
  } else {
    expect(() => supplierReceiverProof({ identity, evidence })).toThrow('tenant_ediel_evidence_incomplete')
  }
  tables.tenant_counterparty_relations = []
  const direct = await resolveCanonicalTenantEdielIdentityWithEvidence(input)
  expect(direct.identity.roleCodes.sort()).toEqual([...roles].sort())
})
