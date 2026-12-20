// R44.3 J10, D43.1, R21. The physical transaction can only tighten a hold.
import { expect, it, vi } from 'vitest'
import { resolveCanonicalMessagePolicy } from '@/lib/ediel/core/messagePolicy'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { validateRulebookMessage } from '@/lib/ediel/rulebook/validator'
import { alphabets, permissionAckMessage, permissionAckObject } from './fixtures/prodat-permission-ack'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))

const midnight = '2027-03-31T22:00:00Z'
const held = 'ediel_energy_sharing_activation_held:activation_evidence_missing'
function message(code: string, environment: 'test' | 'production', alphabet: readonly string[], reasons: string[], at = midnight) {
  const end = code === 'Z15' || code === 'Z18' ? 'B79' : null
  const objects = reasons.flatMap((reason, i) =>
    permissionAckObject(code, reason, 'A74', end, String(i + 1), i === 0 ? 'FIRST' : 'S19'))
  const row = permissionAckMessage(code, reasons[0], null, end, alphabet, objects)
  const direction = code === 'Z13' || code === 'Z18' ? 'outbound' as const : 'inbound' as const
  const raw = row.raw_payload!.replace('E2SE6A', at === midnight ? 'E2SE7A' : 'E2SE6A')
    .replaceAll('20260917', '20270331').replaceAll('20261001', '20270501').replace('260917', '270331')
  return { ...row, raw_payload: raw, direction, environment, test_flag: environment === 'test' ? 1 as const : 0 as const,
    created_at: at, message_received_at: at, parsed_payload: { dgiRoleVerified: true } }
}

it.each(['Z13', 'Z14', 'Z15', 'Z18'])('%s holds S19 in either object across both environments and UNA variants', code => {
  for (const environment of ['test', 'production'] as const) {
    for (const alphabet of alphabets) {
      for (const reasons of [['S17','S19'], ['S19','S17']]) {
        const row = message(code, environment, alphabet, reasons)
        expect(() => resolveCanonicalMessagePolicy(row, undefined, { admissionAt: midnight })).toThrow(held)
        const result = validateRulebookMessage({ family: 'PRODAT', code, admissionAt: midnight, environment,
          mode: row.direction === 'outbound' ? 'send' : 'parse', direction: row.direction,
          rawPayload: row.raw_payload, parsedPayload: row.parsed_payload, messageRow: row })
        expect(result.blocking).toBe(true)
        expect(result.issues).toContainEqual(expect.objectContaining({ code: 'CANONICAL_POLICY_VALIDATION_FAILED', description: held }))
      }
    }
  }
})

it('routes mixed P27 inbound to internal review without national APERAK', () => {
  const row = message('Z14', 'production', alphabets[0], ['S17','S19'])
  const result = resolveCanonicalRuntimeDecision(row)
  expect(result).toMatchObject({ syntaxDecision: 'accepted', applicationDecision: 'manual_review',
    functionalDecision: 'not_applicable', validationReport: { failureDisposition: { kind: 'unsupported_capability' } } })
  expect(result.sourceRules).toContain('GOV-07:LOCAL_CONTEXT')
  expect(result.responsePlan.some(r => r.family === 'APERAK')).toBe(false)
})

it('distinguishes a preceding P26 transaction, S19 inside F226 and explicit energy sharing', () => {
  const before = '2027-03-31T21:59:59Z'
  const first = message('Z13', 'test', alphabets[0], ['S17','S19'], before)
  const second = message('Z13', 'test', alphabets[0], ['S17','S17'])
  const prior = () => resolveCanonicalMessagePolicy(first, undefined, { admissionAt: before })
  expect(prior).not.toThrow(held)
  expect(() => resolveCanonicalMessagePolicy(second, undefined, { admissionAt: midnight })).not.toThrow(held)
  expect(() => resolveCanonicalMessagePolicy({ ...second, message_intent: 'energy_sharing' }, undefined,
    { admissionAt: midnight })).toThrow(held)
})

it.each([{ reasons: ['S17','S19'] }, { reasons: ['S19','S17'] }, { reasons: ['S19'] }])(
  'keeps legacy Z14 $reasons under its original F223 check in the overlap', ({ reasons }) => {
  const prior = message('Z14', 'test', alphabets[0], reasons, '2027-03-31T21:59:59Z')
  const row = { ...prior, message_received_at: midnight }
  const decision = resolveCanonicalRuntimeDecision(row)
  expect(decision.sourceRules).not.toContain('GOV-07:LOCAL_CONTEXT')
  expect(decision.issues).toContainEqual(expect.objectContaining({ code: 'PRODAT_TRANSACTION_REASON_INVALID' }))
  const validation = validateRulebookMessage({ family: 'PRODAT', code: 'Z14', admissionAt: midnight,
    mode: 'parse', direction: 'inbound', rawPayload: row.raw_payload, messageRow: row, version: 'E2SE6A' })
  expect(validation.issues).toContainEqual(expect.objectContaining({ code: 'PRODAT_TRANSACTION_REASON_INVALID' }))
})
