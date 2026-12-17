import { expect, it } from 'vitest'
import { reviewStatutoryDeadline, type StatutoryCase } from '@/lib/ediel/operations/statutoryDeadlines'

const scope = { companyId:'c', environment:'test', caseId:'request', objectId:'point', legalPartyId:'network' } as const
const identity = { customer:'user', network:'network', beneficiary:'dgi', permission:'p' }
const trigger = { ...scope, ...identity, at:'2027-03-28T00:00:00Z', reference:'start' }
const action = { ...trigger, basis:'start', reference:'action', at:'2027-03-28T22:00:00Z' }
function check(input: StatutoryCase) { return reviewStatutoryDeadline(scope, input) }
const request = { ...trigger, kind:'Z13V' } as const
const approval = { ...trigger, kind:'approved', methodChange:false, start:'2027-03-28', through:'2027-06-01', calendarProof:'VE-1' } as const

it('D04 separates invalidity from customer refusal and partial approval', () => {
  const input = { rule:'D04', trigger:request } as const
  const result = { ...action, kind:'noApproval', at:'2027-04-18T22:00:00Z', approvedCount:0 } as const
  expect(check(input)).toMatchObject({ status:'watch', date:'2027-04-18' })
  expect(check({ ...input, result }).status).toBe('observed')
  expect(check({ ...input, result:{ ...result, at:'2027-04-18T21:59:59Z' } }).status).toBe('held')
  expect(check({ ...input, result:{ ...result, approvedCount:1 } }).status).toBe('held')
})
it('D06 takes later start without a new week and checks permit period', () => {
  const input = { rule:'D06', trigger:approval } as const
  expect(check(input)).toMatchObject({ status:'watch', date:'2027-04-04' })
  const later = { ...approval, start:'2027-03-30' }
  expect(check({ ...input, trigger:later }).date).toBe(later.start)
  const result = { ...action, kind:'reportingStarted' } as const
  expect(check({ ...input, trigger:later, result }).status).toBe('held')
  expect(check({ ...input, trigger:later, result:{ ...result, at:'2027-03-31T12:00:00Z' } }).status).toBe('late')
  expect(check({ ...input, trigger:{ ...later, through:'2027-03-29' } }).status).toBe('held')
})
it('D07 preserves immediate duty and forty days from the applicable start', () => {
  const input = { rule:'D07', trigger:{ ...approval, methodChange:true, start:'2027-04-01' } } as const
  expect(check(input)).toMatchObject({ status:'watch', date:'2027-05-11', reason:expect.stringMatching(/omedelbart/i) })
  expect(check({ ...input, trigger:approval }).status).toBe('held')
  expect(check({ ...input, result:{ ...action, kind:'reportingStarted', at:'2027-05-11T22:00:00Z' } }).status).toBe('late')
})
it('D08 ties Z18V to the beneficiary contract end without a minute limit', () => {
  const event = { ...trigger, kind:'customerContractEnded', legalPartyId:'dgi' } as const
  const result = { ...action, kind:'Z18V', legalPartyId:'dgi' } as const
  const input = { rule:'D08', trigger:event, result } as const
  expect(reviewStatutoryDeadline({ ...scope, legalPartyId:'dgi' }, input)).toMatchObject({ status:'observed', date:null })
  expect(check(input).status).toBe('held')
})
it('D09 requires actual stop at the next Swedish midnight across DST', () => {
  const input = { rule:'D09', trigger:{ ...trigger, kind:'permissionEnded' } } as const
  const result = { ...action, kind:'reportingStopped' } as const
  expect(check({ ...input, result })).toMatchObject({ status:'observed', date:'2027-03-29' })
  expect(check({ ...input, result:{ ...result, at:'2027-03-28T22:00:00.000001Z' } }).status).toBe('late')
  expect(check({ ...input, result:{ ...result, at:'2027-03-28T21:59:59Z' } }).status).toBe('held')
})
it('D10 follows actual stop and rejects an unrelated message', () => {
  const input = { rule:'D10', trigger:{ ...trigger, kind:'reportingStopped', subtype:'VH' } } as const
  const result = { ...action, kind:'Z15VH' } as const
  expect(check({ ...input, result })).toMatchObject({ status:'observed', date:null })
  expect(check({ ...input, result:{ ...result, kind:'Z15V' } }).status).toBe('held')
  expect(check({ ...input, result:{ ...result, basis:'other' } }).status).toBe('held')
})
it('D11 rejects a bare recycled Z15V reference even for a correlated Z15C', () => {
  const previous = { ...trigger, kind:'Z15V', at:'2027-03-27T12:00:00Z', reference:'original' } as const
  const legacy = { rule:'D11', trigger:{ ...trigger, kind:'terminationReversed', previous, permissionEvidence:'original' },
    result:{ ...action, kind:'Z15C', previousReference:'original' } }
  expect(check(legacy as unknown as StatutoryCase).status).toBe('held')
})
it('D11 links Z15C to an earlier notice with independent permission evidence', () => {
  const previous = { ...trigger, kind:'Z15V', at:'2027-03-27T12:00:00Z', reference:'original' } as const
  const proof = { ...trigger, reference:'proof' }
  const input = { rule:'D11', trigger:{ ...trigger, kind:'terminationReversed', previous, permissionEvidence:proof },
    result:{ ...action, kind:'Z15C', previousReference:'original' } } as const
  expect(check(input).status).toBe('observed')
  for (const reference of ['', previous.reference, trigger.reference, action.reference]) {
    expect(check({ ...input, trigger:{ ...input.trigger, permissionEvidence:{ ...proof, reference } } }).status).toBe('held')
  }
  for (const key of ['companyId','environment','customer','objectId','caseId','beneficiary','network','permission','legalPartyId']) {
    expect(check({ ...input, trigger:{ ...input.trigger, permissionEvidence:{ ...proof, [key]:'other' } } }).status).toBe('held')
  }
  expect(check({ ...input, trigger:{ ...input.trigger, permissionEvidence:{ ...proof, at:'2027-03-29T00:00:00Z' } } }).status).toBe('held')
  expect(check({ ...input, result:{ ...input.result, previousReference:'other' } }).status).toBe('held')
})
it('D13 correlates A13 to no additional installation without inferring refusal', () => {
  const input = { rule:'D13', trigger:{ ...request, ongoingPeriod:true, additionalCount:0 },
    result:{ ...action, kind:'Z14N', code:'A13' } } as const
  expect(check(input)).toMatchObject({ status:'observed', date:null })
  expect(check({ ...input, trigger:{ ...input.trigger, additionalCount:1 } }).status).toBe('held')
  for (const key of ['companyId','customer','objectId','caseId','beneficiary','network','permission','legalPartyId']) {
    expect(check({ ...input, result:{ ...input.result, [key]:'other' } }).status).toBe('held')
  }
})

it.each(['D04','D06','D07','D09'] as const)('%s uses the Swedish VE boundary, not the UTC date', rule => {
  function run(at: string) {
    if (rule === 'D04') return check({ rule, trigger:{ ...request, at } })
    if (rule === 'D09') return check({ rule, trigger:{ ...trigger, kind:'permissionEnded', at } })
    return check({ rule, trigger:{ ...approval, at, methodChange:rule === 'D07', start:'2025-06-01' } })
  }
  expect(run('2025-05-31T21:59:59.999999Z')).toMatchObject({ status:'outside', date:null })
  expect(run('2025-05-31T22:00:00Z').status).toBe('watch')
})
it.each(['D06','D07'] as const)('%s holds a period crossing the VE transition for separate review', rule => {
  const historical = { ...approval, methodChange:rule === 'D07', start:'2025-05-31' }
  expect(check({ rule, trigger:historical })).toMatchObject({ status:'held', date:null })
})
it.each(['D06','D07'] as const)('%s requires separate scoped evidence for an open-ended permission', rule => {
  const indefinite = { ...approval, methodChange:rule === 'D07', through:'untilFurtherNotice' }
  const proof = { ...trigger, kind:'openEndedTerm', reference:'period', basis:'start', start:approval.start } as const
  const run = (termEvidence?: Omit<typeof proof,'reference' | 'companyId'> & { reference:string, companyId:string }) =>
    check({ rule, trigger:{ ...indefinite, termEvidence } })
  expect(run(proof).status).toBe('watch')
  expect(run().status).toBe('held')
  expect(run({ ...proof, reference:trigger.reference }).status).toBe('held')
  expect(run({ ...proof, companyId:'other' }).status).toBe('held')
  expect(check({ rule, trigger:{ ...indefinite, through:'unknown', termEvidence:proof } }).status).toBe('held')
  expect(check({ rule, trigger:{ ...indefinite, through:approval.through, termEvidence:proof } }).status).toBe('held')
})
