// Rättningsplanen: V2-Z13-21D (rättningsplanen steg 11)
// En Z13 som elanvändaren inte godkänt får begäras på nytt först efter 21 dagar (TE-09).
import { describe, expect, it, vi } from 'vitest'

const rows = vi.hoisted(() => ({
  permissions: [] as Record<string, unknown>[],
  messages: [] as Record<string, unknown>[],
  filters: [] as string[],
}))
vi.mock('@/lib/supabase/service', () => {
  const query = (table: string) => {
    const filters: [string, string, unknown][] = []
    const chain = {
      select: () => chain,
      eq: (c: string, v: unknown) => { filters.push(['eq', c, v]); rows.filters.push(`${table}.${c}`); return chain },
      neq: (c: string, v: unknown) => { filters.push(['neq', c, v]); return chain },
      in: (c: string, v: unknown[]) => { filters.push(['in', c, v]); return chain },
      not: () => chain,
      then: (resolve: (value: { data: unknown; error: null }) => unknown) => {
        const source = table === 'metering_permissions' ? rows.permissions : rows.messages
        const data = source.filter(row => filters.every(([op, c, v]) => op === 'eq' ? row[c] === v : op === 'neq' ? row[c] !== v : (v as unknown[]).includes(row[c])))
        return Promise.resolve({ data, error: null }).then(resolve)
      },
    }
    return chain
  }
  return { supabaseService: { from: query } }
})

import { z13RepeatEarliestDate } from '@/lib/ediel/services/z13Repeat'
import { unapprovedZ13RepeatEarliestDate } from '@/lib/ediel/flows/prodatServicePermission'

describe('Spärr mot ny Z13 inom 21 dagar (V2-Z13-21D)', () => {
  it('spärrar till och med dag 20 och släpper dag 21 efter sändningen', () => {
    const sent = ['2026-12-01T10:00:00+01:00']
    expect(z13RepeatEarliestDate(sent, new Date('2026-12-21T12:00:00+01:00'))).toBe('2026-12-22')
    expect(z13RepeatEarliestDate(sent, new Date('2026-12-22T00:30:00+01:00'))).toBeNull()
  })
  it('utan tidigare ej godkänd begäran finns ingen spärr', () => {
    expect(z13RepeatEarliestDate([], new Date('2026-12-21T12:00:00+01:00'))).toBeNull()
  })
  it('läser bara samma bolag, kund och nätföretag och bara ej godkända statusar', async () => {
    rows.permissions = [
      { id: 'p-old', company_id: 'c1', customer_id: 'k1', status: 'rejected_passive_timeout', outbound_z13_message_id: 'm-old' },
      { id: 'p-approved', company_id: 'c1', customer_id: 'k1', status: 'approved', outbound_z13_message_id: 'm-ok' },
      { id: 'p-other', company_id: 'c2', customer_id: 'k1', status: 'z13_sent', outbound_z13_message_id: 'm-other' },
    ]
    const scope = { environment: 'test', direction: 'outbound', message_family: 'PRODAT', message_code: 'Z13', customer_id: 'k1' }
    rows.messages = [
      { ...scope, id: 'm-old', company_id: 'c1', receiver_ediel_id: '22222', message_sent_at: '2026-12-10T09:00:00+01:00' },
      { ...scope, id: 'm-ok', company_id: 'c1', receiver_ediel_id: '22222', message_sent_at: '2026-12-15T09:00:00+01:00' },
      { ...scope, id: 'm-other', company_id: 'c2', receiver_ediel_id: '22222', message_sent_at: '2026-12-15T09:00:00+01:00' },
    ]
    const now = new Date('2026-12-20T12:00:00+01:00')
    await expect(unapprovedZ13RepeatEarliestDate({ environment: 'test', companyId: 'c1', customerId: 'k1', permissionId: 'p-new', receiverEdielId: '22222' }, now)).resolves.toBe('2026-12-31')
    await expect(unapprovedZ13RepeatEarliestDate({ environment: 'test', companyId: 'c1', customerId: 'k1', permissionId: 'p-new', receiverEdielId: '33333' }, now)).resolves.toBeNull()
    expect(rows.filters).toContain('metering_permissions.company_id')
    expect(rows.filters).toContain('ediel_messages.company_id')
  })
  it.each(['test', 'production'] as const)('isolerar Z13 i %s från andra miljöer och ovidkommande meddelanden', async environment => {
    const input = { environment, companyId: 'c1', customerId: 'k1', permissionId: 'new', receiverEdielId: '22222' }
    const now = new Date('2026-12-20T12:00:00+01:00')
    const sent = { id: 'm', company_id: 'c1', customer_id: 'k1', receiver_ediel_id: '22222', environment,
      direction: 'outbound', message_family: 'PRODAT', message_code: 'Z13', message_sent_at: '2026-12-10T09:00:00+01:00' }
    rows.permissions = [{ id: 'prior', company_id: 'c1', customer_id: 'k1', status: 'z13_sent', outbound_z13_message_id: 'm' }]
    for (const change of [{ environment: environment === 'production' ? 'test' : 'production' }, { direction: 'inbound' },
      { message_family: 'UTILTS' }, { message_code: 'Z18' }, { customer_id: 'k2' }, { company_id: 'c2' }, { message_sent_at: null }]) {
      rows.messages = [{ ...sent, ...change }]
      await expect(unapprovedZ13RepeatEarliestDate(input, now)).resolves.toBeNull()
    }
    rows.messages = [sent]
    await expect(unapprovedZ13RepeatEarliestDate(input, now)).resolves.toBe('2026-12-31')
  })
})
