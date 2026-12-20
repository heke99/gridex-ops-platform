// R44.3 P6. The persisted supplier decision includes the whole active registry.
import { expect, it } from 'vitest'
import { supplierReceiverForPersistence } from '@/lib/ediel/sources/registeredReceiverEvidence'
import { createIdentityEvaluation } from '@/lib/ediel/tenant/tenantEdielIdentityEvidence'

const supplier = 'electricity_supplier'
const energy = 'energy_service_company'
const at = '2026-12-10T09:00:00.000500Z'
function snapshot() {
  const identity = {
    companyId: 'company', environment: 'test' as const, legalActorId: 'actor', legalEdielId: '62110',
    transportActorId: 'agent', transportEdielId: '82150', roleCodes: [supplier],
    representedByTransportAgent: true, transportRelationId: 'mandate',
  }
  const { evidence } = createIdentityEvaluation(at, true, true)
  evidence.completeness = 'exact_count'
  const scope = { company_id: 'company', environment: 'test', actor_id: 'actor', valid_from: at, valid_to: null }
  evidence.records.roles = [
    { ...scope, id: 's', role_code: supplier },
    { ...scope, id: 'e', role_code: energy, valid_to: '2026-12-10T09:00:00.000501Z' },
    { ...scope, id: 'expired', role_code: 'old', valid_from: '2025-01-01T00:00:00Z', valid_to: at },
    { ...scope, id: 'future', role_code: 'future', valid_from: '2026-12-10T09:00:00.000501Z' },
    { ...scope, id: 'repeat', role_code: supplier },
  ]
  return { identity, evidence }
}

it('serializes every distinct active role while leaving delegated authority supplier-only', () => {
  const receiver = snapshot()
  const original = structuredClone(receiver)
  const party = JSON.parse(JSON.stringify({ receiver: supplierReceiverForPersistence(receiver) }))
  expect(party.receiver.identity).toEqual({ ...original.identity, roleCodes: [supplier, energy] })
  expect(party.receiver.evidence).toEqual(original.evidence)
  expect(receiver).toEqual(original)
})

it.each(['company_id', 'environment', 'actor_id'])('rejects a role record from another %s', key => {
  const receiver = snapshot()
  receiver.evidence.records.roles[1][key] = 'other'
  expect(() => supplierReceiverForPersistence(receiver)).toThrow()
})

it('does not turn a registered supplier role into a delegated supplier decision', () => {
  const receiver = snapshot()
  receiver.identity.roleCodes = [energy]
  expect(() => supplierReceiverForPersistence(receiver)).toThrow()
})

it('requires complete evidence and an active registration for the authorized role', () => {
  const receiver = snapshot()
  delete receiver.evidence.completeness
  expect(() => supplierReceiverForPersistence(receiver)).toThrow()
  receiver.evidence.completeness = 'exact_count'
  receiver.evidence.records.roles = receiver.evidence.records.roles.filter(row => row.role_code !== supplier)
  expect(() => supplierReceiverForPersistence(receiver)).toThrow()
})
