// Partner reads resolve any customer of the credential's company by public
// reference without a linked portal user or customer assertion. They must
// require dedicated partner_*.read scopes; customer portal scopes (including
// the default customer_portal.read bundle) must not reach them.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ scopes: [] as string[], requested: [] as string[][] }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiAuth', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/integrations/apiAuth')>()
  return {
    ...original,
    requireIntegrationApiAccess: async (_request: unknown, required: unknown) => {
      const list = Array.isArray(required) ? required as string[] : []
      io.requested.push(list)
      const client = { id: 'client-1', company_id: 'company-1', name: 'synthetic', status: 'active', metadata: {}, scopes: io.scopes }
      if (original.missingIntegrationApiScopes(io.scopes, list).length > 0) {
        return { ok: false, status: 403, errorCode: 'api_scope_missing', error: 'Missing scope.', client }
      }
      // Stop after authorization: the test proves the gate, not the data read.
      return { ok: false, status: 418, errorCode: 'synthetic_authorized', error: 'Authorized.', client }
    },
    logIntegrationApiRequest: async () => undefined,
    currentIntegrationApiResponseContext: () => null,
  }
})
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { from: () => { throw new Error('no data read expected before authorization') }, rpc: () => { throw new Error('no rpc expected') } },
}))

const { handleSimplePartnerApi } = await import('@/lib/partner-api/simple')
const { handleCanonicalPartnerApi } = await import('@/lib/partner-api/canonical')
const { handlePartnerApi } = await import('@/lib/partner-api/core')

const C = 'customer_a0a0a0a0a0a0a0a0a0a0a0a0'
const S = 'facility_a0a0a0a0a0a0a0a0a0a0a0a0'
const I = 'invoice_a0a0a0a0a0a0a0a0a0a0a0a0'
const K = 'contract_a0a0a0a0a0a0a0a0a0a0a0a0'

type Handler = (request: NextRequest, method: 'GET', path: string[]) => Promise<Response | null>
const reads: Array<[string, Handler, string[], string]> = [
  ['simple', handleSimplePartnerApi as Handler, ['customer', C], 'partner_customers.read'],
  ['simple', handleSimplePartnerApi as Handler, ['customer', C, 'site', S], 'partner_sites.read'],
  ['simple', handleSimplePartnerApi as Handler, ['customer', C, 'site', S, 'powerofattorney'], 'partner_power_of_attorney.read'],
  ['simple', handleSimplePartnerApi as Handler, ['customer', C, 'site', S, 'invoice'], 'partner_invoices.read'],
  ['simple', handleSimplePartnerApi as Handler, ['customer', C, 'site', S, 'measurement'], 'partner_metering.read'],
  ['simple', handleSimplePartnerApi as Handler, ['invoice', I], 'partner_invoices.read'],
  ['simple', handleSimplePartnerApi as Handler, ['invoice', I, 'pdf'], 'partner_invoices.read'],
  ['simple', handleSimplePartnerApi as Handler, ['contract', K, 'state'], 'partner_contracts.read'],
  ['canonical', handleCanonicalPartnerApi as Handler, ['contract', K], 'partner_contracts.read'],
  ['core', handlePartnerApi as Handler, ['customers', C], 'partner_customers.read'],
  ['core', handlePartnerApi as Handler, ['sites', S], 'partner_sites.read'],
  ['core', handlePartnerApi as Handler, ['sites', S, 'measurements'], 'partner_metering.read'],
  ['core', handlePartnerApi as Handler, ['contracts', K], 'partner_contracts.read'],
  ['core', handlePartnerApi as Handler, ['powers-of-attorney', 'poa_a0a0a0a0a0a0a0a0a0a0a0a0'], 'partner_power_of_attorney.read'],
  ['core', handlePartnerApi as Handler, ['invoices', I], 'partner_invoices.read'],
  ['core', handlePartnerApi as Handler, ['customers', C, 'invoices'], 'partner_invoices.read'],
]

async function call(handler: Handler, path: string[]) {
  const response = await handler(new NextRequest(`https://ops.example.test/api/partner/v1/${path.join('/')}`), 'GET', path)
  if (!response) throw new Error(`path not handled: ${path.join('/')}`)
  return response.status
}

beforeEach(() => { io.requested = [] })

describe.each(reads)('%s GET /%s', (_layer, handler, path, scope) => {
  it('is refused for a default customer portal credential', async () => {
    io.scopes = ['customer_portal.read', 'customer_portal.write', 'website_events.write', 'events.read']
    expect(await call(handler, path)).toBe(403)
  })

  it(`is authorized by ${scope}`, async () => {
    io.scopes = [scope]
    expect(await call(handler, path)).toBe(418)
    expect(io.requested.flat()).toContain(scope)
    expect(io.requested.flat().some((requested) => requested.startsWith('customer_'))).toBe(false)
  })
})
