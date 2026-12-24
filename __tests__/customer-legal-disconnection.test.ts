// r4456: C04, C08
import { expect, it } from 'vitest'
import { reviewDisconnection, type ConsumerReview } from '@/lib/customer-legal/disconnection'

const scope = { company: 'A', customer: 'C', contract: 'K', point: 'P', matter: 'M', municipality: '0180' }
const day = '2027-01-05'
const notice = { municipalityCode: '0180', paymentDemandSentOn: '2026-12-09', notifiedOn: '2026-12-09',
  protectedCustomer: false, chosenMeasure: 'avbrott' as const }
const payment = { demand: 'D', noticeFor: 'D', notice, simultaneousDispatchVerified: true,
  servedOn: '2026-12-10', servedDemand: 'D', alternativesInTime: true, warning: true, unpaid: true,
  disputed: false, lastDayRule: 'shift' as const, municipalResponse: 'no_undertaking' as const, municipalResponseOn: '2026-12-11' }
const facts: ConsumerReview = {
  scope, source: 'verified record', assessedOn: day, applicableLawReviewed: true,
  complaint: 'none', resolution: 'none', material: true, requestedOn: '2026-11-01',
  remedyBy: '2026-12-08', individualPeriodVerified: true, remedied: false,
  seriousHarmRisk: false, firstWarning: false, cause: 'payment', payment,
}
function run(changes: Partial<ConsumerReview> = {}, on = day) {
  const result = reviewDisconnection(scope, on, { ...facts, assessedOn: on, ...changes })
  expect(result).toMatchObject({ canDisconnect: false, canSend: false })
  return result
}
it('C03/C07 starts on service, keeps the original clock across LJAN and separately assesses the last day', () => {
  expect(run()).toMatchObject({ status: 'manual_review', servedRule: 'C03', actionRule: 'C05',
    nominal: '2026-12-31', deadline: '2027-01-04' })
  expect(run({}, '2027-01-04').status).toBe('held')
  expect(run({ payment: { ...payment, lastDayRule: 'unchanged' } }, '2027-01-01')).toMatchObject({ deadline: '2026-12-31' })
  expect(run({ payment: { ...payment, servedOn: '2027-01-05' } }, '2027-01-27'))
    .toMatchObject({ servedRule: 'C07', deadline: '2027-01-26', status: 'manual_review' })
})
it.each(Object.keys(scope))('C01/C05 binds %s to the reviewed case', key => {
  expect(run({ scope: { ...scope, [key]: 'other' } }).status).toBe('held')
})
it.each([{ complaint: 'unanswered' }, { resolution: 'pending' }, { material: false }, { source: ' ' },
  { assessedOn: '2027-01-04' }, { applicableLawReviewed: false }, { individualPeriodVerified: false },
  { requestedOn: '2026-12-09' }, { remedyBy: '2026-12-10' }, { remedied: true }, { seriousHarmRisk: true },
  { seriousHarmRisk: true, complaintAbuseEstablished: true }, { complaint: 'unanswered', harmExceptionEstablished: true },
] as const)('C01/C02/C05/C06 keeps an independent hold %j', patch => {
  expect(run(patch).status).toBe('held')
})
it('C02 and C06 require the first warning for a breach other than nonpayment', () => {
  const other = { cause: 'other', payment: null } as const
  expect(run(other).status).toBe('held')
  expect(run({ ...other, firstWarning: true }, '2026-12-08').status).toBe('held')
  expect(run({ ...other, firstWarning: true }, '2026-12-09')).toMatchObject({ actionRule: 'C01', status: 'manual_review' })
  expect(run({ ...other, firstWarning: true, seriousHarmRisk: true, harmExceptionEstablished: true }).status).toBe('manual_review')
})
it.each([{ servedOn: '2026-12-08' }, { servedOn: '2026-11-31' }, { servedDemand: 'other' },
  { noticeFor: 'other' }, { simultaneousDispatchVerified: false }, { notice: { ...notice, municipalityCode: '0123' } },
  { notice: { ...notice, protectedCustomer: true } }, { notice: { ...notice, notifiedOn: '2026-12-08' } },
  { alternativesInTime: false }, { warning: false }, { disputed: true }, { unpaid: false },
  { municipalResponse: 'written_undertaking' }, { municipalResponse: 'unknown' }, { lastDayRule: 'unknown' },
] as const)('C03/C04/C07/C08 holds missing or adverse evidence %j', patch => {
  expect(run({ payment: { ...payment, ...patch } }).status).toBe('held')
})
it('C01/C05 requires independent exceptions for the complaint and dispute', () => {
  const active = { complaint: 'unanswered', resolution: 'pending', complaintAbuseEstablished: true } as const
  expect(run(active).status).toBe('held')
  expect(run({ ...active, resolutionAbuseEstablished: true }).status).toBe('manual_review')
  expect(run({ complaint: 'answered', resolution: 'closed', assessedOn: '2027-01-03' }).status).toBe('held')
})
it('C07 and C08 retain separate dispatch, service and review dates after transition', () => {
  const next = { ...payment, servedOn: '2027-03-07', municipalResponseOn: '2027-03-08',
    notice: { ...notice, paymentDemandSentOn: '2027-03-05', notifiedOn: '2027-03-05' } }
  const caseFacts = { requestedOn: '2027-01-31', remedyBy: '2027-03-04', payment: next }
  expect(run(caseFacts, '2027-03-29')).toMatchObject({
    status: 'held', servedRule: 'C07', noticeRule: 'C08', nominal: '2027-03-28', deadline: '2027-03-30',
  })
  expect(run(caseFacts, '2027-03-31').status).toBe('manual_review')
  expect(run({ ...caseFacts, payment: { ...next, unpaid: false } }, '2027-03-31').status).toBe('held')
})
it('K08 outside the calendar never assumes the nominal date', () => {
  expect(run({ payment: { ...payment, servedOn: '2030-12-20' } }, '2031-02-01'))
    .toMatchObject({ status: 'held', reason: 'K08', nominal: '2031-01-10' })
})

it('C01 requires separate complaint and dispute exceptions and a fresh assessment before LJAN', () => {
  const on = '2026-12-09'
  const open = { cause: 'other', payment: null, firstWarning: true, complaint: 'unanswered', resolution: 'pending' } as const
  const hold = { actionRule: 'C01', reason: 'C01', status: 'held' }
  expect(run({ ...open, complaintAbuseEstablished: true }, on)).toMatchObject(hold)
  expect(run({ ...open, resolutionAbuseEstablished: true }, on)).toMatchObject(hold)
  const reviewed = { ...open, complaintAbuseEstablished: true, resolutionAbuseEstablished: true }
  expect(run(reviewed, on)).toMatchObject({ actionRule: 'C01', status: 'manual_review' })
  expect(run({ ...reviewed, assessedOn: on }, '2026-12-10')).toMatchObject({ reason: 'basis', status: 'held' })
})

it('C06 checks the first warning, individual remedy period and risk for a 2027 breach unrelated to payment', () => {
  const other = { cause: 'other', payment: null, requestedOn: '2027-01-31', remedyBy: '2027-03-04', firstWarning: true } as const
  const hold = { reason: 'C06', status: 'held' }
  expect(run(other, other.remedyBy)).toMatchObject(hold)
  for (const patch of [{ firstWarning: false }, { individualPeriodVerified: false }, { remedied: true }, { seriousHarmRisk: true }]) {
    expect(run({ ...other, ...patch }, '2027-03-05')).toMatchObject(hold)
  }
  expect(run(other, '2027-03-05')).toMatchObject({ reason: 'C06', status: 'manual_review' })
})

it('C08 holds a written municipal undertaking or unverified simultaneous dispatch even after the 2027 deadline', () => {
  const next = { ...payment, servedOn: '2027-03-07', municipalResponseOn: '2027-03-08',
    notice: { ...notice, paymentDemandSentOn: '2027-03-05', notifiedOn: '2027-03-05' } }
  const check = (patch: Partial<NonNullable<ConsumerReview['payment']>>) => run({
    requestedOn: '2027-01-31', remedyBy: '2027-03-04', payment: { ...next, ...patch },
  }, '2027-03-31')
  const hold = { reason: 'C08', noticeRule: 'C08', status: 'held', deadline: '2027-03-30' }
  expect(check({ municipalResponse: 'written_undertaking' })).toMatchObject(hold)
  expect(check({ municipalResponse: 'unknown' })).toMatchObject(hold)
  expect(check({ simultaneousDispatchVerified: false })).toMatchObject(hold)
  expect(check({ notice: { ...next.notice, notifiedOn: '2027-03-06' } })).toMatchObject(hold)
  expect(check({})).toMatchObject({ noticeRule: 'C08', status: 'manual_review' })
})

it.each([
  ['C04', '2026-12-09', '2027-01-05'],
  ['C08', '2027-01-05', '2027-02-01'],
])('%s kräver en verklig svarsdag mellan utskicket och prövningen', (rule, sent, on) => {
  const check = (municipalResponseOn?: string) => {
    const evidence = { ...payment, servedOn: sent, municipalResponseOn,
      notice: { ...notice, paymentDemandSentOn: sent, notifiedOn: sent } }
    return run({ payment: evidence }, on)
  }
  for (const date of [undefined, '2026-11-31', '2026-12-08', '2027-02-02']) {
    expect(check(date)).toMatchObject({ status: 'held', reason: rule })
  }
  for (const date of [sent, on]) expect(check(date)).toMatchObject({ status: 'manual_review', noticeRule: rule })
})

it.each([
  ['C04', '2026-12-10', '2027-01-04', '2027-01-05'],
  ['C08', '2027-01-05', '2027-01-26', '2027-01-27'],
])('%s håller tystnad till och med sista dagen och kräver sedan manuell prövning', (rule, servedOn, last, after) => {
  const silent = { ...payment, servedOn, municipalResponse: 'no_response_in_time' as const, municipalResponseOn: undefined,
    notice: { ...notice, paymentDemandSentOn: servedOn, notifiedOn: servedOn } }
  expect(run({ payment: silent }, last)).toMatchObject({ status: 'held', deadline: last })
  expect(run({ payment: silent }, after)).toMatchObject({ status: 'manual_review', noticeRule: rule })
  expect(run({ payment: { ...silent, municipalResponseOn: last } }, after)).toMatchObject({ status: 'held' })
  expect(run({ payment: { ...silent, municipalResponse: 'written_undertaking', municipalResponseOn: last } }, after))
    .toMatchObject({ status: 'held', reason: rule })
})
