// r4456: NY.63, PM.03–05, PM.16
import { expect, it } from 'vitest'
import { planProductionNotice, type ProductionScope } from '@/lib/production/noticePlan'

const scope = { companyId: 'gridex', customerId: 'one', productionId: 'P' }
const start = { ...scope, kind: 'start', date: '2027-04-15', source: 'other', productionBrp: 'B' } as const
function plan(event: Parameters<typeof planProductionNotice>[1], owner: ProductionScope = scope) {
  return planProductionNotice(owner, event)
}
it.each(['gridex','client1','client2'])('plans by recipient within %s', companyId => {
  const local = { ...scope, companyId }
  const event = { ...start, companyId }
  expect(plan(event, local)).toEqual([{ code:'Z03L', point:'P', brp:'B', date:start.date, deadline:'2027-04-01' }])
  expect(plan({ ...event, source:'obligation' },local)).toEqual([{ code:'Z09D', point:'P', brp:'B', start:start.date }])
  expect(() => plan({ ...event, companyId:'foreign' },local)).toThrow()
})
it('keeps new connection and simultaneous move separate', () => {
  const event = { ...start, source:'connection' } as const
  expect(plan(event)).toEqual([{ code:'Z03LK', point:'P', date:start.date, brp:'B' }])
  const withdrawal = { ...scope, point:'C', brp:'C-BRP' }
  expect(plan({ ...event, source:'move', withdrawal })).toEqual([
    { code:'Z03LK', point:'P', date:start.date, brp:'B' },
    { code:'Z03LK', point:'C', date:start.date, brp:'C-BRP' },
  ])
  for (const patch of [{point:'P'},{companyId:'other'},{customerId:'other'},{productionId:'Q'}]) {
    expect(() => plan({ ...event, withdrawal:{ ...withdrawal,...patch } })).toThrow()
  }
})
it.each([{customerId:'other'},{productionId:'Q'},{productionBrp:' '},{date:'2027-02-29'}])('rejects invalid facts %j', patch => {
  expect(() => plan({...start,...patch})).toThrow()
})
it.each([['Z03L','2027-04-11'],['Z03LK','2027-04-15']] as const)('withdraws %s using the original reference', (code,target) => {
  const original = { ...scope, kind:'withdraw', date:start.date, code, reference:'ABC' } as const
  expect(plan(original)).toEqual([{code:'Z03C',point:'P',reference:'ABC',target}])
  expect(() => plan({...original, reference:' '})).toThrow()
})
it('reverses a notified start without a cancellation', () => {
  expect(plan({...scope,kind:'withdraw',code:'Z09D',date:start.date,productionBrp:'B'}))
    .toEqual([{code:'Z09D',point:'P',brp:'B',reverseStart:start.date}])
})
it.each(['Z03L','Z03LK','Z09D'] as const)('ends an agreement begun via %s', origin => {
  const end = { ...scope, kind:'end', origin, date:'2027-05-31', productionBrp:'B', receivedZ05L:false } as const
  expect(plan(end)).toEqual([{code:'Z09D', point:'P', brp:'B', lastDay:end.date}])
  expect(plan({...end,receivedZ05L:true})).toEqual([])
})
