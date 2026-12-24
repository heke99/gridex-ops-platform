// r4456: R5.21, T15
import { expect, it } from 'vitest'
import { observeSwitch, type SwitchEvent } from '@/lib/ediel/operations/switchDeadlines'

const scope = { companyId: 'A', environment: 'test', switchRequestId: 'S', pointId: 'P',
  legalSenderId: 'D', legalReceiverId: 'N', originalMessageId: 'M', li: 'LI', role: 'DDQ' } as const
const registered: SwitchEvent = { ...scope, at: '2027-03-24T23:15:00Z', reference: 'registration' }
const evidence = { ...registered, at: '2027-03-23T12:15:00Z', reference: 'case' }
const closed = { rule: 'T15', state: 'closed', registered } as const
const breach = { evidence, systemSupport: false }
it('uses the Stockholm date unless the exception is established', () => {
  expect(observeSwitch(scope, closed)).toMatchObject({ date: '2027-03-25', message: 'Z06F' })
  expect(observeSwitch(scope, { ...closed, supplierBreach: { evidence, systemSupport: true } }))
    .toMatchObject({ immediate: true, date: '2027-03-25' })
  expect(observeSwitch(scope, { ...closed, supplierBreach: { evidence, systemSupport: null } }))
    .toMatchObject({ status: 'investigate', date: null })
})
it('keeps immediate handling and calculates the outer limit across Easter and DST', () => {
  expect(observeSwitch(scope, { ...closed, supplierBreach: breach })).toMatchObject({
    date: '2027-03-31', immediate: true, message: 'Z06F', canSend: false, grantAccess: false })
})
it.each([{ companyId: 'B' }, { environment: 'production' as const }, { pointId: 'Q' },
  { reference: ' ' }, { at: '2027-03-25T01:00:00Z' }])('requires supporting evidence %o', patch => {
  expect(observeSwitch(scope, { ...closed, supplierBreach: { ...breach, evidence: { ...evidence, ...patch } } }))
    .toMatchObject({ status: 'investigate', date: null })
})
it('separates physical restoration from registration and message', () => {
  const active = { ...closed, state: 'active' as const, supplierBreach: { ...breach, reconnected: registered } }
  expect(observeSwitch(scope, { ...active, registered: { ...registered, at: '2027-03-30T12:00:00Z' } }))
    .toMatchObject({ registrationDue: '2027-03-31', date: '2027-03-30', message: 'Z06F' })
  expect(observeSwitch(scope, { ...active, registered: evidence })).toMatchObject({ status: 'investigate' })
})
it('isolates two principals and own trade even when the message identifiers coincide', () => {
  const identities = ['40001', '40002', '21660'].map(legalSenderId =>
    ({ ...scope, companyId: 'company-' + legalSenderId, legalSenderId }))
  for (const owner of identities) {
    for (const source of identities) {
      const result = observeSwitch(owner, { ...closed, registered: { ...registered, ...owner },
        supplierBreach: { ...breach, evidence: { ...evidence, ...source } } })
      expect(result.date).toBe(owner === source ? '2027-03-31' : null)
    }
  }
})
