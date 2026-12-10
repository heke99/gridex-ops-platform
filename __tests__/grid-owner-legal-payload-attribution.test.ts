// ediel-defect: D-NATAGARE-BEVISPAKET (steg 9, dataattribution)
// Nätägarens bevispaket väljer en giltig, ej återkallad fullmakt för exakt
// samma anläggning och ett dokument som hör till den. Ett dokument ensamt räcker inte.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ tables: {} as Record<string, Array<Record<string, unknown>>>, filters: [] as string[] }))

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from(table: string) {
      const builder: Record<string, unknown> = {}
      for (const method of ['select', 'order', 'limit', 'in']) builder[method] = () => builder
      builder.eq = (column: string, value: unknown) => { state.filters.push(`${table}.${column}=${String(value)}`); return builder }
      builder.is = (column: string, value: unknown) => { state.filters.push(`${table}.${column} is ${String(value)}`); return builder }
      const rows = () => state.tables[table] ?? []
      builder.maybeSingle = async () => ({ data: rows()[0] ?? null, error: null })
      builder.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
        Promise.resolve({ data: rows(), error: null }).then(resolve, reject)
      return builder
    },
  },
}))

import { prepareLegalPayloadForGridOwner } from '@/lib/legal/gridOwnerLegalPayload'

const SITE = 'site-a'
const OTHER_SITE = 'site-b'
const poa = (id: string, extra: Record<string, unknown> = {}) => ({
  id, status: 'signed', revoked_at: null, customer_site_id: SITE, site_id: null, valid_from: '2026-01-01', valid_to: null, ...extra,
})

describe('nätägarens bevispaket väljer giltig fullmakt och dokument från samma anläggning', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-10T12:00:00Z'), toFake: ['Date'] })
    state.filters = []
    state.tables = { customer_legal_acceptances: [{ id: 'acc-1' }], customer_contracts: [] }
  })
  afterEach(() => { vi.useRealTimers() })

  it('frågar bara efter ej återkallade fullmakter i bolaget', async () => {
    state.tables.powers_of_attorney = [poa('p1')]
    await prepareLegalPayloadForGridOwner({ companyId: 'c1', customerId: 'k1', siteId: SITE })
    expect(state.filters).toEqual(expect.arrayContaining(['powers_of_attorney.company_id=c1', 'powers_of_attorney.revoked_at is null']))
  })

  it('hoppar över en fullmakt för en annan anläggning och en som har gått ut', async () => {
    state.tables.powers_of_attorney = [poa('annan', { customer_site_id: OTHER_SITE }), poa('utgangen', { valid_to: '2026-12-09' }), poa('ratt')]
    const result = await prepareLegalPayloadForGridOwner({ companyId: 'c1', customerId: 'k1', siteId: SITE })
    expect(result.powerOfAttorney?.id).toBe('ratt')
    expect(result.ok).toBe(true)
  })

  it('godtar inte en fullmakt som börjar gälla i framtiden eller en utan anläggning när anläggning krävs', async () => {
    state.tables.powers_of_attorney = [poa('framtid', { valid_from: '2026-12-11' }), poa('utan', { customer_site_id: null })]
    const result = await prepareLegalPayloadForGridOwner({ companyId: 'c1', customerId: 'k1', siteId: SITE })
    expect(result.powerOfAttorney).toBeNull()
    expect(result.missing).toContain('fullmakt')
  })

  it('ett dokument ensamt räcker inte', async () => {
    state.tables.powers_of_attorney = []
    state.tables.customer_documents = [{ id: 'd1', customer_site_id: null, power_of_attorney_id: null }]
    const result = await prepareLegalPayloadForGridOwner({ companyId: 'c1', customerId: 'k1', siteId: SITE })
    expect(result.ok).toBe(false)
    expect(result.document).toBeNull()
  })

  it('väljer dokumentet som hör till fullmakten, inte ett från en annan anläggning', async () => {
    state.tables.powers_of_attorney = [poa('p1')]
    state.tables.customer_documents = [
      { id: 'fel-anlaggning', customer_site_id: OTHER_SITE, power_of_attorney_id: null },
      { id: 'utan-anlaggning', customer_site_id: null, power_of_attorney_id: null },
      { id: 'kopplat', customer_site_id: SITE, power_of_attorney_id: 'p1' },
    ]
    const result = await prepareLegalPayloadForGridOwner({ companyId: 'c1', customerId: 'k1', siteId: SITE })
    expect(result.document?.id).toBe('kopplat')
  })
})
