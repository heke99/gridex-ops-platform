// R44.3 P6. One legal actor, separate mandates for each transaction.
import { expect, it, vi } from 'vitest'
import { resolveCanonicalTenantEdielIdentityWithEvidence } from '@/lib/ediel/tenant/tenantEdielIdentity'
import { resolveInboundTenantFromIdentifiers } from '@/lib/ediel/tenant/resolveInboundTenant'

const rows = vi.hoisted(() => ({} as Record<string, Record<string, unknown>[]>))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  let data = rows[table]
  const query = {
    select: () => query, limit: () => query, abortSignal: () => query,
    eq(key: string, value: unknown) {
      data = data.filter(row => row[key] === value)
      return query
    },
    then(resolve: (result: unknown) => unknown) {
      return Promise.resolve({ data, count: data.length, error: null }).then(resolve)
    },
  }
  return query
} } }))

const supplier = 'electricity_supplier'
const service = 'energy_service_company'
const input = { companyId: 'company', environment: 'test' as const, requireExactCounts: true }
function seed(mandates: string[] | null) {
  const scope = { company_id: input.companyId, environment: input.environment, valid_from: '2025-01-01T00:00:00Z', valid_to: null }
  const actor = { ...scope, actor_id: 'actor' }
  rows.ediel_actor_settings = []
  rows.ediel_route_profiles = []
  rows.communication_routes = []
  rows.tenant_ediel_profiles = [{ ...scope, id: 'profile', market: 'electricity', is_enabled: true }]
  rows.tenant_actor_identifiers = [{ ...actor, id: 'identifier', identifier_type: 'EdielId', identifier_value: '62110' }]
  rows.tenant_actor_roles = [supplier, service].map(role_code => ({ ...actor, id: role_code, role_code }))
  rows.tenant_counterparty_relations = mandates ? [{
    ...scope, id: 'mandate', counterparty_actor_id: 'agent', relation_type: 'ediel_transport_agent',
    is_enabled: true, edi_agreement_reference: 'AG1', edi_agreement_signed_on: '2025-01-01',
    mandate_roles: mandates, svk_approved_on: '2025-01-02',
  }] : []
  rows.platform_actor_identifiers = [{ id: 'transport', actor_id: 'agent', identifier_type: 'EdielId',
    identifier_value: '82150', valid_from: scope.valid_from, valid_to: null }]
}

it.each([supplier, service])('limits delegated roles to %s without losing registry evidence', async role => {
  seed([role.toUpperCase()])
  const { identity, evidence } = await resolveCanonicalTenantEdielIdentityWithEvidence(input)
  expect(identity.roleCodes).toEqual([role])
  expect(evidence.records.roles).toHaveLength(2)
})

it.each([null, [supplier, service]].map(mandates => ({ mandates })))('preserves both direct or fully mandated roles ($mandates)', async ({ mandates }) => {
  seed(mandates)
  const { identity } = await resolveCanonicalTenantEdielIdentityWithEvidence(input)
  expect(identity.roleCodes.toSorted()).toEqual([supplier, service].sort())
  expect(identity.representedByTransportAgent).toBe(Boolean(mandates))
})

it.each([
  { messageFamily: 'PRODAT', role: supplier, messageCode: 'Z04', allowed: true },
  { messageFamily: 'PRODAT', role: service, messageCode: 'Z04', allowed: false },
  { messageFamily: 'PRODAT', role: supplier, messageCode: 'Z14', allowed: false },
  { messageFamily: 'PRODAT', role: service, messageCode: 'Z14', allowed: true },
  { messageFamily: 'UTILTS', role: supplier, messageCode: 'S02', allowed: true },
  { messageFamily: 'UTILTS', role: service, messageCode: 'S02', allowed: false },
])('resolves $messageCode with only $role mandate iff authorized', async ({ messageFamily, role, messageCode, allowed }) => {
  seed([role])
  const result = await resolveInboundTenantFromIdentifiers({ environment: 'test', receiverEdielId: '82150',
    marketActorEdielId: '62110', messageFamily, messageCode })
  expect(result.status).toBe(allowed ? 'resolved' : 'unresolved')
  expect(result.companyId).toBe(allowed ? input.companyId : null)
  if (!allowed) expect(result.evidence.filter(row => row.source === 'verified_legal_identity')).toEqual([])
})
