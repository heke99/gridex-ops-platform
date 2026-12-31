// PROD-103: avstämningen av webbplatsen får inte slå på en funktion som någon uttryckligen har stängt av.
import { expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const h = vi.hoisted(() => ({ rows: [] as Row[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => {
  const from = (table: string) => {
    const filters: Array<(row: Row) => boolean> = []
    let write: ((rows: Row[]) => void) | null = null
    const target: Record<string, unknown> = {
      eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return query },
      neq: (key: string, value: unknown) => { filters.push(row => row[key] !== value); return query },
      upsert: (values: Row[], options: { ignoreDuplicates?: boolean }) => {
        if (table === 'company_capabilities') for (const value of values) {
          const found = h.rows.find(row => row.capability_code === value.capability_code)
          if (!found) h.rows.push({ ...value })
          else if (!options.ignoreDuplicates) Object.assign(found, value)
        }
        return query
      },
      update: (values: Row) => { write = rows => rows.forEach(row => Object.assign(row, values)); return query },
      maybeSingle: async () => ({ data: null, error: null }), single: async () => ({ data: null, error: null }),
      then: (resolve: (result: unknown) => unknown) => {
        if (write && table === 'company_capabilities') write(h.rows.filter(row => filters.every(test => test(row))))
        return Promise.resolve({ data: [], count: 0, error: null }).then(resolve)
      },
    }
    const query: unknown = new Proxy(target, { get: (object, key) => key in object ? object[key as string] : () => query })
    return query
  }
  return { supabaseService: { from, rpc: async () => ({ data: null, error: null }) } }
})
import { reconcileTenantWebsiteCapabilities } from '@/lib/integrations/tenantWebsiteReadiness'

it('en avstängd rad ligger kvar, övriga räknas om', async () => {
  const off = { company_id: 'c', capability_code: 'webhook_delivery_enabled', enabled: false, readiness_status: 'disabled' }
  h.rows = [{ ...off }, { ...off, capability_code: 'email_outbound' }, { ...off, capability_code: 'api_sales', enabled: true, readiness_status: 'ready' }]
  await reconcileTenantWebsiteCapabilities({ companyId: 'c', actorUserId: 'u', client: { id: 'k', company_id: 'c', scopes: [], allowed_origins: [], metadata: {} } as never })
  const by = (code: string) => h.rows.find(row => row.capability_code === code)
  expect(by('webhook_delivery_enabled')).toEqual(off)
  expect(by('email_outbound')).toMatchObject({ readiness_status: 'disabled' })
  expect(by('api_sales')).toMatchObject({ enabled: false, readiness_status: 'blocked' })
  expect(by('customer_automation')).toMatchObject({ readiness_status: expect.stringMatching(/ready|blocked/) })
})
