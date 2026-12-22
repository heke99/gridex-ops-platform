// Ångerresan före bytet: kunden ångrar genom länken i mejlet om ångerrätten, utan inloggning. Efter leveransstarten:
// kundresan-anger-efter-start.e2e.test.ts. Samma motor, rättigheter och simuleringar som kundresan.e2e.test.ts (listan står överst där).
import { describe, expect, it } from 'vitest'
import { contractStatus, poa, signedCustomer, staffDecides, subjects } from './helpers/kundresan/anger'
import { runCustomerCron, startJourney } from './helpers/kundresan/resa'
import { sendQueuedMail, START, withdrawByLink } from './helpers/kundresan/stationer'

describe('ånger före bytet', () => {
  it('avslutar avtalet, stoppar bytet, återkallar fullmakten och ger kunden kvitto och besked', async () => {
    const j = await startJourney('2027-01-04T08:00:00Z'), signed = await signedCustomer(j, START, false), { company, target } = signed
    await j.stack.setClock('2027-01-07T10:00:00Z')
    expect(await withdrawByLink(j)).toContain('utfall=mottagen')
    await sendQueuedMail()
    expect(subjects(j).at(-1)).toMatch(/^Kvitto: vi har tagit emot att du ångrar avtalet/)
    expect(await poa(j, company.companyId)).toEqual([{ status: 'revoked' }])

    expect(await staffDecides(j, signed, { intent: 'decide', decision: 'valid', reason: 'Ångern kom i tid' })).toMatchObject({ status: 'done' })
    expect(subjects(j).at(-1)).toBe('Besked: ångern gäller')
    expect(await contractStatus(j, target.customer_contract_id)).toBe('cancelled')

    // Dagen då bytet annars skulle ha skickats händer ingenting.
    await j.stack.setClock('2027-01-20T08:00:00Z')
    await runCustomerCron()
    const switches = await j.stack.query<{ status: string; outbound_z03_message_id: string | null }>('select status, outbound_z03_message_id from public.supplier_switch_requests where company_id = $1', [company.companyId])
    expect(switches).toEqual([{ status: 'cancelled_before_start', outbound_z03_message_id: null }])
    expect(await j.stack.query('select id from public.ediel_messages where company_id = $1', [company.companyId])).toEqual([])
    expect(await j.stack.query('select id from public.customer_invoices where company_id = $1', [company.companyId])).toEqual([])
  }, 200_000)
})
