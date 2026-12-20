import { describe, expect, it } from 'vitest'
import { boundDay, boundTime, type ReviewEvent, type ReviewScope } from '@/lib/ediel/operations/deadlineEvidence'

const scope: ReviewScope = { companyId: 'company', environment: 'test', caseId: 'switch', objectId: 'point', legalPartyId: 'supplier' }
const event = (at: string): ReviewEvent => ({ ...scope, at, reference: 'proof' })

describe('R44.3 scoped statutory observations', () => {
  it('distinguishes neighbouring microseconds at the Swedish year boundary', () => {
    const first = event('2026-12-31T22:59:59.999999Z')
    const second = event('2026-12-31T23:00:00Z')
    expect(boundDay(scope, first)).toBe('2026-12-31')
    expect(boundDay(scope, second)).toBe('2027-01-01')
    expect(boundTime(scope, second) - boundTime(scope, first)).toBe(BigInt(1))
  })
  it.each(['companyId', 'environment', 'caseId', 'objectId', 'legalPartyId'])('rejects mismatched %s', key => {
    expect(() => boundTime(scope, { ...event('2027-01-02T00:00Z'), [key]: 'other' })).toThrow()
  })
  it.each(['2027-02-29T00:00:00Z', '2027-01-02T10:00', '2027-01-02', '2027-01-02T10:00:00.1234567Z'])('rejects uncertain time %s', at => {
    expect(() => boundTime(scope, event(at))).toThrow()
  })
})

import { reviewStatutoryDeadline as review, type StatutoryCase } from '@/lib/ediel/operations/statutoryDeadlines'

const switchEvent = { ...event('2027-03-08T10:00:00Z'), customer: 'user' }
const a3 = { rule: 'A03', trigger: { ...switchEvent, kind: 'notification', fixedPower: false, role: 'marketProcess' } } as const
const a4 = { rule: 'A04', trigger: { ...switchEvent, at: '2027-03-03T10:00:00Z', kind: 'request', role: 'DDQ' } } as const
const d12 = { rule: 'D12', trigger: { ...switchEvent, at: '2026-12-23T09:00:00Z', role: 'network', kind: 'userRegisterRequest', calendar: 'VE', calendarProof: 'review' } } as const
const proof = { ...switchEvent, reference: 'result', basis: 'proof', at: '2027-03-22T22:59:59Z' }
const available = { ...proof, kind: 'myPages', at: '2026-12-28T22:59:59Z', includesUnlicensedAccess: true } as const
const status = (input: StatutoryCase) => review(scope, input).status

it('A03 counts forward from notification and excludes fastkraft', () => {
  expect(review(scope, a3)).toMatchObject({ status: 'watch', date: '2027-03-22' })
  expect(status({ ...a3, trigger: { ...a3.trigger, fixedPower: true } })).toBe('outside')
  expect(status({ ...a3, result: { ...proof, kind: 'takeoverPossible' } })).toBe('observed')
  expect(status({ ...a3, result: { ...proof, kind: 'takeoverPossible', at: '2027-03-22T23:00:00Z' } })).toBe('late')
})
it('A04 counts three weeks from the request and separates desired start', () => {
  expect(review(scope, a4)).toMatchObject({ status: 'watch', date: '2027-03-24' })
  expect(status({ ...a4, result: { ...proof, kind: 'switchPossible' } })).toBe('observed')
  expect(status({ ...a4, result: { ...proof, kind: 'desiredStart' } } as unknown as StatutoryCase)).toBe('held')
  expect(status({ ...a4, result: { ...proof, kind: 'switchPossible', at: '2027-03-25T00:00:00Z' } })).toBe('late')
})
for (const input of [a3, a4]) {
  it(input.rule + ' selects LJAN using local trigger date', () => {
    const at = (at: string) => status({ ...input, trigger: { ...input.trigger, at } } as StatutoryCase)
    expect(at('2026-12-31T22:59:59Z')).toBe('outside')
    expect(at('2026-12-31T23:00:00Z')).toBe('watch')
  })
}
it('D12 applies a qualified network calendar and checks access including access without permission', () => {
  expect(review(scope, d12)).toMatchObject({ status: 'watch', date: '2026-12-28' })
  expect(status({ ...d12, result: available })).toBe('observed')
  expect(status({ ...d12, result: { ...available, at: '2026-12-28T23:00:00Z' } })).toBe('late')
  expect(status({ ...d12, result: { ...available, includesUnlicensedAccess: false } })).toBe('held')
})
it.each([{ role: 'DGI' }, { calendar: 'K08' }, { calendarProof: '' }, { at: '2030-12-31T00:00:00Z' }, { kind: 'sharing' }])('D12 holds %j', change => {
  expect(status({ ...d12, trigger: { ...d12.trigger, ...change } } as StatutoryCase)).toBe('held')
})
it.each([{ at: d12.trigger.at.replace('09:00:00','08:59:59') }, { reference: 'proof' }, { customer: 'other' },
  { basis: '' }, { companyId: 'other' }, { environment: 'production' }])('D12 rejects inconsistent delivery %j', change => {
  expect(status({ ...d12, result: { ...available, ...change } } as StatutoryCase)).toBe('held')
})
it('routes N01 and B07 and holds unrecognised input', () => {
  expect(status({ rule: 'N01', info: { ...scope, date: '2027-01-01', role: 'RE', reference: 'a', recipient: 'eSett', complete: true } })).toBe('watch')
  expect(status({ rule: 'B07', role: 'transmission', notices: [], trigger: { ...switchEvent, kind: 'section5_end_known',
    counterparty: 'brp', contractedBrp: 'brp', supplier: 'ddq', network: 'grid' } })).toBe('watch')
  for (const bad of [null, {}, { rule: 'G01' }, { rule: 'other' }, { ...a3, trigger: a4.trigger }]) {
    expect(status(bad as unknown as StatutoryCase)).toBe('held')
  }
})
