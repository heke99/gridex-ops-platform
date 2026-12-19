import { reviewStatutoryDeadline } from '@/lib/ediel/operations/statutoryDeadlines'
import { expect, it } from 'vitest'
import { reviewAgreementEvent, type AgreementEvent } from '@/lib/ediel/operations/agreements166'

const scope = { companyId:'company', caseId:'case', legalPartyId:'principal', objectId:'point', environment:'test' } as const
const trigger = { ...scope, reference:'event', at:'2027-03-31T22:00:00Z' }
const proof = { ...scope, reference:'record', basis:'event', at:'2027-04-14T21:59:59Z' }
function check(input:AgreementEvent) {
  const result = reviewAgreementEvent(scope,input)
  expect(result).toMatchObject({ canSend:false, canCharge:false, canTerminate:false, externalApproval:false })
  const observation = reviewStatutoryDeadline(scope, input)
  expect(observation).toMatchObject(result)
  expect(observation.reason.trim()).not.toBe('')
  return result
}
it('A02 separates immediate DDQ notification and prior fastkraft recipients at LJAN', () => {
  const pointOperator = { ...trigger, reference:'assignment', kind:'pointSystemOperator', verified:true, operator:'SO' } as const
  const input = { rule:'A02', trigger, role:'DDQ', kind:'takeover', pointOperator, brp:'B', fixedPower:false } as const
  const receipt = { ...proof, brp:'B', recipient:'SO' }
  expect(check(input)).toMatchObject({ status:'watch', immediate:true, date:null })
  expect(check({ ...input, trigger:{ ...trigger, at:'2026-12-31T22:59:59Z' } }).status).toBe('outside')
  expect(check({ ...input, receipt })).toMatchObject({ status:'observed', immediate:true, observedAt:receipt.at })
  for (const patch of [{ companyId:'other' }, { brp:'other' }, { recipient:'other' }, { basis:'other' }]) {
    expect(check({ ...input, receipt:{ ...receipt, ...patch } }).status).toBe('held')
  }
  const generic = { ...input, pointOperator:undefined, network:'N', receipt:{ ...receipt, recipient:'N' } }
  expect(check(generic).status).toBe('held')
  for (const patch of [{ objectId:'anotherPoint' }, { companyId:'other' }, { operator:'N' },
    { verified:false }, { at:'2027-04-01T22:00:00Z' }, { reference:'' }]) {
    expect(check({ ...input, receipt, pointOperator:{ ...pointOperator, ...patch } }).status).toBe('held')
  }
  const supplier = { ...proof, at:'2027-03-31T21:59:59.999999Z', recipient:'S' }
  const balance = { ...supplier, recipient:'B', reference:'second' }
  const fixed = { ...input, fixedPower:true, obligatedSupplier:'S', supplier, balance } as const
  expect(check(fixed).status).toBe('observed')
  expect(check({ ...fixed, balance:{ ...balance, at:trigger.at } }).status).toBe('held')
  expect(check({ ...fixed, supplier:undefined }).status).toBe('held')
})
it('V26 distinguishes introduction, explicit SvK exception and matching version approval', () => {
  const input = { rule:'V26', trigger, edition:'A26', format:'PRODAT', version:'E2SE7A', affected:true, scopeDecision:'d' } as const
  const approval = { ...proof, format:input.format, version:input.version, approved:true }
  expect(check(input)).toMatchObject({ date:'2027-04-15', status:'watch' })
  expect(check({ ...input, approval }).status).toBe('observed')
  expect(check({ ...input, approval:{ ...approval, at:'2027-04-15T22:00:00Z' } }).status).toBe('late')
  expect(check({ ...input, approval:{ ...approval, version:'E2SE6A' } }).status).toBe('held')
  expect(check({ ...input, approval:{ ...approval, legalPartyId:'other' } }).status).toBe('held')
  expect(check({ ...input, affected:false }).status).toBe('outside')
  const exception = { ...proof, issuer:'SvK', format:input.format, version:input.version, deadline:'2027-05-01' } as const
  expect(check({ ...input, exception }).date).toBe('2027-05-01')
  expect(check({ ...input, exception:{ ...exception, version:'foreign' } }).status).toBe('held')
})
it('V30 separates publication, retest, penalty review and termination without default sanctions', () => {
  const input = { rule:'V30', trigger, edition:'A26', kind:'publication', reason:'case', decision:'d', svkObstacle:false } as const
  expect(check(input).date).toBe('2027-06-30')
  for (const kind of ['retest','correction','termination','wrongAgent'] as const) {
    expect(check({ ...input, kind })).toMatchObject({ status:'held', date:null })
  }
  const penalty = { ...input, kind:'formatPenalty', order:{ ...proof, clause:'3.7', deadline:'2027-05-17' } } as const
  expect(check(penalty)).toMatchObject({ status:'watch', date:'2027-05-17' })
  expect(check({ ...penalty, order:undefined }).status).toBe('held')
  expect(check({ ...penalty, svkObstacle:true }).status).toBe('held')
  expect(check({ ...penalty, order:{ ...penalty.order, objectId:'foreign' } }).status).toBe('held')
})
it('V32 scopes April sharing test evidence to participant, DGI process, point and both versions', () => {
  const input = { rule:'V32', trigger, participant:true, process:'measurementAccess', pointFunction:'consumption',
    scopeDecision:'required' } as const
  const report = { ...proof, prodat:'E2SE7A', aperak:'E2SE7A', role:'DGI', purpose:'S19', minutes:15,
    process:input.process, pointFunction:input.pointFunction, decision:'result' }
  expect(check({ ...input, participant:false }).status).toBe('outside')
  expect(check({ ...input, trigger:{ ...trigger, at:'2027-03-31T21:59:59Z' } }).status).toBe('outside')
  expect(check(input).status).toBe('watch')
  expect(check({ ...input, report }).status).toBe('observed')
  for (const patch of [{ prodat:'E2SE6A' }, { aperak:'E2SE6A' }, { minutes:60 }, { role:'DDQ' },
    { purpose:'S17' }, { pointFunction:'production' }, { caseId:'other' }, { environment:'production' as const }]) {
    expect(check({ ...input, report:{ ...report, ...patch } }).status).toBe('held')
  }
})

it.each(['companyId','legalPartyId','environment','caseId','objectId'])('V26 holds a mismatched %s in the shared review', key => {
  const observation = reviewStatutoryDeadline(scope, {
    rule:'V26', trigger:{ ...trigger, [key]:'foreign' }, edition:'A26', format:'PRODAT',
    version:'E2SE7A', affected:true, scopeDecision:'d',
  })
  expect(observation).toMatchObject({
    rule:'V26', status:'held', date:null, observedAt:null, immediate:false,
    canSend:false, canCharge:false, canTerminate:false, externalApproval:false,
  })
})

it.each(['companyId','legalPartyId','environment','caseId','objectId'])('A02 suppresses urgency for an unrelated %s', key => {
  const input = {
    rule: 'A02', trigger: { ...trigger, [key]: 'foreign' }, role: 'DDQ',
    kind: 'takeover', brp: 'B', fixedPower: false,
  } as const
  expect(check(input)).toMatchObject({ status: 'held', immediate: false })
})
