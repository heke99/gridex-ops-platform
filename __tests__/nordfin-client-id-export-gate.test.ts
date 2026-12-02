// Port of #1205: a malformed stored Nordfin ClientId must not reach the invoice file.
// The producer (lib/billing/invoiceFileExport.ts) reads the ClientId through
// loadNordfinClientId before any archive write, so the gate is proved there.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const port = vi.hoisted(() => ({
  rows: [] as Array<{ company_id: string; provider: string; environment: string; settings: unknown }>,
  filters: [] as Array<[string, unknown]>,
}))

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/supabase/tenantDb', () => ({
  tenantDb: (companyId: string) => ({
    unscoped: () => ({
      from(table: string) {
        expect(table).toBe('billing_provider_connections')
        const filters: Array<[string, unknown]> = []
        const query = {
          select: (columns: string) => { expect(columns).toBe('settings'); return query },
          eq: (column: string, value: unknown) => { filters.push([column, value]); port.filters.push([column, value]); return query },
          maybeSingle: async () => {
            expect(filters).toContainEqual(['company_id', companyId])
            const match = port.rows.filter(row => filters.every(([column, value]) => (row as Record<string, unknown>)[column] === value))
            return { data: match[0] ? { settings: match[0].settings } : null, error: null }
          },
        }
        return query
      },
    }),
  }),
}))

import { loadNordfinClientId } from '@/lib/billing/providers/registry'

const companyId = '00000000-0000-4000-8000-000000000001'
const otherCompanyId = '00000000-0000-4000-8000-000000000006'
const save = (company: string, environment: string, clientId: unknown) =>
  port.rows.push({ company_id: company, provider: 'nordfin', environment, settings: { client_id: clientId } })

beforeEach(() => { port.rows = []; port.filters = [] })

describe('Nordfin ClientId before invoice-file archive (#1205)', () => {
  it.each(['Historic id with spaces', 'A'.repeat(41), 'bad;id', 'åäö'])('rejects a malformed stored ClientId (%s)', async clientId => {
    save(companyId, 'test', clientId)
    await expect(loadNordfinClientId(companyId, 'test')).rejects.toMatchObject({ code: 'nordfin_client_id_invalid' })
  })

  it.each([undefined, null, 123, '', '  '])('keeps the missing-configuration result for %s', async clientId => {
    if (clientId !== undefined) save(companyId, 'test', clientId)
    await expect(loadNordfinClientId(companyId, 'test')).resolves.toBeNull()
  })

  it.each(['test', 'production'] as const)('returns the trimmed valid ClientId of its own company and %s environment', async environment => {
    const clientId = `LoCal_${'A'.repeat(31)}-Id`
    save(otherCompanyId, environment, 'other company')
    save(companyId, environment === 'test' ? 'production' : 'test', 'other environment')
    save(companyId, environment, `  ${clientId}  `)
    await expect(loadNordfinClientId(companyId, environment)).resolves.toBe(clientId)
    expect(port.filters).toEqual([['company_id', companyId], ['provider', 'nordfin'], ['environment', environment]])
  })
})
