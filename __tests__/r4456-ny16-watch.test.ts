// r4456: NY.16
import { describe, it, expect, vi } from 'vitest'
import { readMoveInWatch } from '@/lib/ediel/operations/moveInWatch'

const rows: Record<string, Record<string, unknown>[]> = {}
vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantSelect(company: string, table: string) {
    let matches = rows[table].filter(r => r.company_id === company)
    return {
      eq(field: string, value: string) { matches = matches.filter(r => r[field] === value); return this },
      maybeSingle() { return { data: matches[0] ?? null } },
    }
  },
}))

describe('NY.16 bevakning efter styrkt APERAK', () => {
  it.each(['kund-a', 'kund-b', 'eget'])('läser avtalet på nytt i %s', async company_id => {
    const request = { company_id, id: 'byte', customer_id: 'kund', metering_point_id: 'punkt', contract_id: 'avtal',
      request_type: 'move_in', status: 'submitted', requested_start_date: '2027-02-01', outbound_z03_message_id: 'z03' } as const
    const message = { company_id, id: 'z03', switch_request_id: 'byte', direction: 'outbound', message_family: 'PRODAT',
      message_code: 'Z03', intent_id: 'intent', aperak_status: 'received', status: 'acknowledged', ack_outcome: null as string | null }
    const contract = { company_id, id: 'avtal', customer_id: 'kund', metering_point_id: 'punkt', status: 'signed', signed_at: '2027-01-01', ends_at: '2027-02-13' }
    const intent = { company_id, id: 'intent', supplier_switch_request_id: 'byte', ediel_message_id: 'z03', payload: { transactionSubtype: 'LK' } }
    rows.ediel_messages = [message]
    rows.ediel_message_intents = [intent]
    rows.customer_contracts = [{ ...contract, company_id: 'annat', status: 'expired' }, contract]
    const read = () => readMoveInWatch(request, '2027-02-13')
    expect(await read()).toMatchObject({ status: 'watch', from: '2027-01-17', until: '2027-02-16' })
    expect(await readMoveInWatch(request, '2027-02-14')).toMatchObject({ status: 'cancel' })
    contract.ends_at = '2027-02-12T23:00:00Z'
    const stamped = { ...request, requested_start_date: '2027-01-31T23:00:00.000000+00:00' }
    expect(await readMoveInWatch(stamped, '2027-02-13')).toEqual(await read())
    expect(await readMoveInWatch(stamped, '2027-02-13')).toMatchObject({ status: 'watch', from: '2027-01-17', until: '2027-02-16' })
    contract.ends_at = '2027-02-31T00:00:00Z'
    expect(await read()).toMatchObject({ status: 'review' })
    contract.ends_at = '2027-02-13'
    message.status = 'sent'
    message.ack_outcome = 'positive'
    expect(await read()).toMatchObject({ status: 'watch' })
    message.ack_outcome = 'negative'
    expect(await read()).toBeNull()
    message.status = 'acknowledged'
    message.ack_outcome = null
    contract.status = 'terminated'
    expect(await read()).toMatchObject({ status: 'cancel' })
    contract.customer_id = 'annan'
    expect(await read()).toMatchObject({ status: 'review' })
    expect(await readMoveInWatch({ ...request, inbound_z04_message_id: 'z04' })).toBeNull()
    intent.payload.transactionSubtype = 'L'
    expect(await read()).toBeNull()
    intent.payload.transactionSubtype = 'LK'
    message.aperak_status = 'accepted'
    expect(await read()).toBeNull()
    message.aperak_status = 'received'
    message.company_id = 'annat'
    expect(await read()).toBeNull()
  })
})
