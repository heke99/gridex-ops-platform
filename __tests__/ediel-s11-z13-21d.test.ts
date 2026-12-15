// Rättningsplanen: V2-Z13-21D (rättningsplanen steg 11)
// En Z13 som elanvändaren inte godkänt får begäras på nytt först efter 21 dagar (TE-09).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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

const ports = vi.hoisted(() => ({ basis: vi.fn(), route: vi.fn() }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: vi.fn() }))
vi.mock('@/lib/ediel/services/commands', () => ({
  resolveEdielServicePermissionCommand: async () => ({ status: 'permission_required' }),
}))
vi.mock('@/lib/ediel/services/permissionOrigin', () => ({ readServicePermissionOrigin: ports.basis }))
vi.mock('@/lib/ediel/core/kernel', () => ({ resolveCanonicalOutboundContext: ports.route }))

import { z13RepeatEarliestDate } from '@/lib/ediel/services/z13Repeat'
import { prepareAndQueueServicePermissionZ13, unapprovedZ13RepeatEarliestDate } from '@/lib/ediel/flows/prodatServicePermission'

const input = { companyId: 'c1', customerId: 'k1', permissionId: 'p-new', receiverEdielId: '22222', environment: 'test' } as const
const now = new Date('2026-12-20T12:00:00+01:00')
const outbound = { direction: 'outbound', message_family: 'PRODAT', message_code: 'Z13', environment: 'test' }
const sent = { ...outbound, id: 'm-old', company_id: 'c1', receiver_ediel_id: '22222', message_sent_at: '2026-12-10T09:00:00+01:00' }
const prior = { id: 'p-old', company_id: 'c1', customer_id: 'k1', status: 'rejected_passive_timeout', outbound_z13_message_id: 'm-old' }

beforeEach(() => {
  rows.permissions = [prior]
  rows.messages = [sent]
  rows.filters = []
  vi.clearAllMocks()
})
afterEach(() => { vi.useRealTimers() })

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
      prior,
      { id: 'p-approved', company_id: 'c1', customer_id: 'k1', status: 'approved', outbound_z13_message_id: 'm-ok' },
      { id: 'p-other', company_id: 'c2', customer_id: 'k1', status: 'z13_sent', outbound_z13_message_id: 'm-other' },
    ]
    rows.messages = [
      sent,
      { ...outbound, id: 'm-ok', company_id: 'c1', receiver_ediel_id: '22222', message_sent_at: '2026-12-15T09:00:00+01:00' },
      { ...outbound, id: 'm-other', company_id: 'c2', receiver_ediel_id: '22222', message_sent_at: '2026-12-15T09:00:00+01:00' },
    ]
    await expect(unapprovedZ13RepeatEarliestDate(input, now)).resolves.toBe('2026-12-31')
    await expect(unapprovedZ13RepeatEarliestDate({ ...input, receiverEdielId: '33333' }, now)).resolves.toBeNull()
    expect(rows.filters).toContain('metering_permissions.company_id')
    expect(rows.filters).toContain('ediel_messages.company_id')
  })
  it.each(['test', 'production'] as const)('väljer endast skickade begäranden i %s för rätt uppdrag', async (environment) => {
    const other = environment === 'production' ? 'test' : 'production'
    const scope = { ...input, environment }
    rows.messages = [{ ...sent, environment: other }]
    await expect(unapprovedZ13RepeatEarliestDate(scope, now)).resolves.toBeNull()
    rows.permissions.push({ ...prior, id: 'p2', status: 'z13_sent', outbound_z13_message_id: 'm2' })
    rows.messages.push({ ...sent, id: 'm2', environment, message_sent_at: '2026-12-01T22:00:00Z' })
    await expect(unapprovedZ13RepeatEarliestDate(scope, now)).resolves.toBe('2026-12-22')
    await expect(unapprovedZ13RepeatEarliestDate(scope, new Date('2026-12-21T23:00:00Z'))).resolves.toBeNull()
  })
  it.each([
    { direction: 'inbound' }, { message_family: 'UTILTS' }, { message_code: 'Z18' },
    { environment: null }, { company_id: 'other' }, { message_sent_at: null },
  ])('ignorerar en främmande eller osänd meddelanderad %j', async (change) => {
    rows.messages = [{ ...sent, ...change }]
    await expect(unapprovedZ13RepeatEarliestDate(input, now)).resolves.toBeNull()
  })
  it.each([{ customer_id: 'other' }, { id: input.permissionId }])('ignorerar andra kunder och egen återstart %j', async (change) => {
    rows.permissions = [{ ...prior, ...change }]
    await expect(unapprovedZ13RepeatEarliestDate(input, now)).resolves.toBeNull()
  })
  it.each(['test', 'production'] as const)('använder källans miljö %s före ruttval och köläggning', async (environment) => {
    vi.useFakeTimers()
    vi.setSystemTime(now)
    const command = { providerCompanyId: 'c1', permissionId: 'p-new', assignmentId: 'a1', actorUserId: 'u1', expectedVersion: 1 }
    ports.basis.mockResolvedValue({ ...input, environment, status: 'authorized', legalReceiverId: '22222' })
    ports.route.mockRejectedValue(new Error('stop_before_dispatch'))
    rows.messages = [{ ...sent, environment }]
    await expect(prepareAndQueueServicePermissionZ13(command)).resolves.toMatchObject({
      status: 'held', missing: ['z13_repeat_within_21_days'], earliestRepeatDate: '2026-12-31',
    })
    expect(ports.route).not.toHaveBeenCalled()
    rows.messages = [{ ...sent, environment: environment === 'test' ? 'production' : 'test' }]
    await expect(prepareAndQueueServicePermissionZ13(command)).rejects.toThrow('stop_before_dispatch')
    expect(ports.route).toHaveBeenCalledWith(expect.objectContaining({ environment, companyId: 'c1', receiverEdielId: '22222' }))
  })
})
