import { afterEach, expect, it, vi } from 'vitest'
import { createIdentityEvaluation } from '@/lib/ediel/tenant/tenantEdielIdentityEvidence'

afterEach(() => { vi.useRealTimers() })

it.each([
  ['2027-07-02','2027-07-01T21:59:59.999999Z','2027-07-01T22:00:00Z'],
  ['2027-01-02','2027-01-01T22:59:59.999999Z','2027-01-01T23:00:00Z'],
])('E73 transport identifiers change at Swedish midnight %s for evidence and ordinary routing', (day,before,at) => {
  const prior = {valid_from:null,valid_to:day}
  const next = {valid_from:day,valid_to:null}
  vi.useFakeTimers()
  for (const [time,expected] of [[before,prior],[at,next]] as const) {
    vi.setSystemTime(new Date(time))
    for (const evaluation of [createIdentityEvaluation(time,true,true), createIdentityEvaluation(undefined,false)]) {
      expect([prior,next].filter(row => evaluation.active(row,true))).toEqual([expected])
      expect(evaluation.active({valid_from:day,valid_to:day},true)).toBe(false)
    }
  }
})

it('E73 keeps explicit timestamp bounds precise and rejects invalid calendar dates', () => {
  const evidence = createIdentityEvaluation('2027-07-01T22:00:00.000001Z',true,true)
  const bounds = {valid_from:'2027-07-01T22:00:00.000001Z',valid_to:'2027-07-01T22:00:00.000002Z'}
  for (const dates of [false,true]) {
    expect(evidence.active(bounds,dates)).toBe(true)
    expect(evidence.active({...bounds,valid_to:bounds.valid_from},dates)).toBe(false)
  }
  expect(evidence.active({...bounds,valid_from:'2027-07-02'},true)).toBe(true)
  expect(() => evidence.active({valid_from:'2027-02-29'},true)).toThrow('tenant_ediel_evidence_validity_invalid')
})
