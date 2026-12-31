// r4456: KUND-1, G2-ANGERFUNKTION
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import Page from '@/app/portal/avtal/page'
import { submitPortalWithdrawal } from '@/lib/customer-legal/portalWithdrawal'

const contract = {
  id: 'contract', company_id: 'a', customer_id: 'owner', contract_type: 'variable_monthly',
  starts_at: '2027-04-15', status: 'active', withdrawal_deadline_at: '2027-03-28T21:59:59.999Z',
}
const event = vi.hoisted(() => vi.fn())
const open = vi.hoisted(() => vi.fn())
vi.mock('@/lib/customer-legal/db', () => ({
  scopedSelect: (company: string) => ({
    eq() { return this }, is() { return this },
    maybeSingle: () => ({ data: company === contract.company_id ? contract : null }),
    limit: () => ({ data: open() }),
  }),
}))
vi.mock('@/lib/customer-legal/records', () => ({ recordCustomerLegalEvent: event }))
vi.mock('@/app/portal/avtal/actions', () => ({ submitPortalWithdrawalAction: vi.fn() }))
vi.mock('@/lib/customer-portal/db', () => ({
  getCustomerPortalContext: async () => ({ companyId: 'a', customerIds: ['owner','viewer'], requestResponseCustomerIds: ['owner'] }),
  getPortalSelectedSite: async () => null,
  listPortalSites: async () => [],
  listPortalContractHistory: async () => ({ contracts: [contract, { ...contract, id: 'second', customer_id: 'viewer' }] }),
}))
vi.mock('@/lib/customer-portal/contractNoticeDates', () => ({ listPortalContractNoticeDates: async () => new Map() }))
vi.mock('@/lib/customer-portal/contractDeliveryEnds', () => ({ listPortalContractDeliveryEnds: async () => new Map() }))

const submit = (instant: string, companyId = 'a') => submitPortalWithdrawal({
  companyId, customerIds: ['owner'], contractId: contract.id, actorUserId: 'user', now: new Date(instant),
})

it('visar tisdagen efter påsk för både ägare och läsare', async () => {
  const page = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }))
  expect(page.match(/Ångerrätt till och med 2027-03-30/g)).toHaveLength(2)
})
it('räknar hela tisdagen och bevarar mottagningsdagen vid nytt tryck', async () => {
  const first = await submit('2027-03-30T21:59:59.999Z')
  expect(first.withinDeadline).toBe(true)
  expect(event).toHaveBeenCalledWith(expect.objectContaining({ details: expect.objectContaining({ withinDeadline: true }) }))
  open.mockReturnValueOnce([{ occurred_on: first.receivedOn, details: { receiptReference: first.reference } }])
  expect(await submit('2027-03-30T22:00:00Z')).toEqual(first)
})
it('tar fortfarande emot sen ånger för manuell prövning', async () => {
  expect((await submit('2027-03-30T22:00:00Z')).withinDeadline).toBe(false)
})
it.each(['b', 'gridex'])('nekar annat bolag %s', async company => {
  await expect(submit('2027-03-30T21:00:00Z', company)).rejects.toThrow('portal_withdrawal_contract_not_found')
})

it('flyttar även midsommarafton till nästa vardag', async () => {
  const previous = contract.withdrawal_deadline_at
  try {
    contract.withdrawal_deadline_at = '2027-06-25'
    expect((await submit('2027-06-28T21:59:59Z')).withinDeadline).toBe(true)
    expect((await submit('2027-06-28T22:00:00Z')).withinDeadline).toBe(false)
  } finally {
    contract.withdrawal_deadline_at = previous
  }
})

it('ger alltid samma besked på samma kvitto, även när avtalets frist ändras efteråt', async () => {
  const previous = contract.withdrawal_deadline_at
  const first = await submit('2027-03-29T10:00:00Z')
  const saved = event.mock.calls.at(-1)![0].details
  try {
    contract.withdrawal_deadline_at = '2027-03-20T22:59:59.999Z'
    open.mockReturnValueOnce([{ occurred_on: first.receivedOn, details: saved }])
    expect(await submit('2027-04-02T10:00:00Z')).toEqual(first)
    const late = await submit('2027-04-02T10:00:00Z')
    contract.withdrawal_deadline_at = '2027-05-20T21:59:59.999Z'
    open.mockReturnValueOnce([{ occurred_on: late.receivedOn, details: event.mock.calls.at(-1)![0].details }])
    expect(await submit('2027-04-03T10:00:00Z')).toEqual(late)
  } finally { contract.withdrawal_deadline_at = previous }
})
